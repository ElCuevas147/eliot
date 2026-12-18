// Base de datos local de ELIOT (SQLite integrado en Node, sin dependencias nativas).
// Cada ordenador tiene la suya en ~/.eliot/eliot.db
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const DATA_DIR = process.env.ELIOT_DATA_DIR || path.join(os.homedir(), '.eliot');
fs.mkdirSync(DATA_DIR, { recursive: true });
export const DB_PATH = path.join(DATA_DIR, 'eliot.db');

// Restaurar una copia pedida desde Ajustes (se hace al arrancar, antes de abrir la base de datos)
const RESTORE = path.join(DATA_DIR, 'restaurar.db');
if (fs.existsSync(RESTORE)) {
  const keep = path.join(DATA_DIR, 'copias');
  fs.mkdirSync(keep, { recursive: true });
  if (fs.existsSync(DB_PATH)) fs.copyFileSync(DB_PATH, path.join(keep, `eliot-${new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16)}-antes-de-restaurar.db`));
  for (const ext of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + ext); } catch {} }
  fs.renameSync(RESTORE, DB_PATH);
  console.log('  Copia de seguridad restaurada');
}

export const db = new DatabaseSync(DB_PATH);
// synchronous=FULL: cada cambio queda escrito en disco al momento (también en Windows si se cierra la ventana de golpe)
db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

// Pasar los cambios al archivo principal de vez en cuando y al cerrar
export function checkpoint() { try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch {} }
setInterval(checkpoint, 60_000).unref();
let closed = false;
function shutdown(code = 0) {
  if (closed) return; closed = true;
  checkpoint();
  try { db.close(); } catch {}
  process.exit(code);
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) { try { process.on(sig, () => shutdown(0)); } catch {} }
process.on('exit', () => { if (!closed) { checkpoint(); } });

db.exec(`
CREATE TABLE IF NOT EXISTS offices (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, owner TEXT, slug TEXT UNIQUE,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS settings (
  office_id INTEGER, key TEXT, value TEXT, PRIMARY KEY (office_id, key)
);
CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY, office_id INTEGER NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
  key TEXT, name TEXT NOT NULL, color TEXT, description TEXT, sort INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY, office_id INTEGER NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
  department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
  is_director INTEGER DEFAULT 0,
  name TEXT NOT NULL, role TEXT, specialty TEXT, personality TEXT, functions TEXT,
  instructions TEXT, objectives TEXT, color TEXT, avatar TEXT,
  tools TEXT DEFAULT '[]',           -- herramientas autorizadas (JSON)
  approval_tools TEXT DEFAULT '[]',  -- herramientas que requieren aprobación (JSON)
  tier TEXT DEFAULT 'auto',          -- auto | low | normal | critical
  engine_pref TEXT DEFAULT 'auto',   -- auto | claude | codex | ollama
  model_override TEXT,
  status TEXT DEFAULT 'idle',        -- idle | working | thinking | collaborating | reviewing | needs_approval | error | offline | paused
  status_detail TEXT,
  paused INTEGER DEFAULT 0,
  session_id TEXT,                   -- sesión de chat directo (Claude Code)
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS knowledge (
  id INTEGER PRIMARY KEY, office_id INTEGER NOT NULL, employee_id INTEGER REFERENCES employees(id) ON DELETE CASCADE,
  project_id INTEGER, title TEXT, content TEXT, created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY, office_id INTEGER NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
  name TEXT NOT NULL, description TEXT, objectives TEXT, instructions TEXT,
  folder TEXT,                       -- carpeta real del proyecto en este PC
  budget_usd REAL DEFAULT 0, status TEXT DEFAULT 'active', color TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS goals (
  id INTEGER PRIMARY KEY, office_id INTEGER NOT NULL, project_id INTEGER,
  text TEXT NOT NULL, importance TEXT DEFAULT 'normal',
  status TEXT DEFAULT 'planning',    -- planning | needs_info | running | reporting | done | failed | cancelled
  plan TEXT, report TEXT, source TEXT DEFAULT 'owner',
  created_at TEXT DEFAULT (datetime('now')), finished_at TEXT
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY, office_id INTEGER NOT NULL, goal_id INTEGER, project_id INTEGER,
  ref TEXT, title TEXT NOT NULL, description TEXT, expected TEXT,
  employee_id INTEGER, collaborators TEXT DEFAULT '[]', depends_on TEXT DEFAULT '[]',
  priority INTEGER DEFAULT 2, importance TEXT DEFAULT 'normal', needs_tools INTEGER DEFAULT 1,
  requires_approval INTEGER DEFAULT 0, approved INTEGER DEFAULT 0,
  status TEXT DEFAULT 'pending',     -- pending | awaiting_approval | running | reviewing | done | failed | cancelled | paused
  result TEXT, review TEXT, feedback TEXT, error TEXT, files TEXT DEFAULT '[]',
  attempts INTEGER DEFAULT 0, max_attempts INTEGER DEFAULT 2,
  engine TEXT, model TEXT, cost_usd REAL DEFAULT 0, deadline TEXT,
  created_at TEXT DEFAULT (datetime('now')), started_at TEXT, finished_at TEXT
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, office_id INTEGER NOT NULL, employee_id INTEGER, goal_id INTEGER,
  role TEXT, text TEXT, created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS approvals (
  id INTEGER PRIMARY KEY, office_id INTEGER NOT NULL, task_id INTEGER, goal_id INTEGER, employee_id INTEGER,
  kind TEXT, title TEXT, detail TEXT, status TEXT DEFAULT 'pending',
  created_at TEXT DEFAULT (datetime('now')), decided_at TEXT
);
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY, office_id INTEGER NOT NULL, employee_id INTEGER, task_id INTEGER, goal_id INTEGER,
  kind TEXT, text TEXT, created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS usage (
  id INTEGER PRIMARY KEY, office_id INTEGER NOT NULL, employee_id INTEGER, task_id INTEGER, project_id INTEGER,
  engine TEXT, model TEXT, billing TEXT, cost_usd REAL DEFAULT 0, tokens_in INTEGER DEFAULT 0, tokens_out INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS automations (
  id INTEGER PRIMARY KEY, office_id INTEGER NOT NULL, name TEXT, prompt TEXT,
  employee_id INTEGER, project_id INTEGER,
  schedule_kind TEXT DEFAULT 'daily', -- every | daily | weekly
  every_minutes INTEGER, at_time TEXT, weekday INTEGER,
  enabled INTEGER DEFAULT 1, last_run TEXT, next_run TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS changes (
  id INTEGER PRIMARY KEY, office_id INTEGER NOT NULL, entity TEXT, entity_id INTEGER,
  field TEXT, old_value TEXT, new_value TEXT, created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(office_id, status);
CREATE INDEX IF NOT EXISTS idx_activity ON activity(office_id, id);
CREATE INDEX IF NOT EXISTS idx_usage ON usage(office_id, created_at);
`);

// migraciones sencillas (añadir columnas nuevas a bases de datos ya creadas)
function addColumn(table, col, def) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
addColumn('employees', 'is_temp', 'INTEGER DEFAULT 0');   // 0 fijo · 1 temporal activo · 2 temporal ya terminado
addColumn('employees', 'goal_id', 'INTEGER');
addColumn('employees', 'is_head', 'INTEGER DEFAULT 0');      // jefe de departamento
addColumn('tasks', 'parent_id', 'INTEGER');
addColumn('goals', 'pdf', 'TEXT');
addColumn('goals', 'doc', 'TEXT');
addColumn('usage', 'purpose', 'TEXT');
addColumn('goals', 'needs_report', 'INTEGER DEFAULT 0');
addColumn('usage', 'goal_id', 'INTEGER');
// Conversaciones: cada una con su proyecto y su propia memoria (no se mezclan entre sí)
db.exec(`CREATE TABLE IF NOT EXISTS threads (
  id INTEGER PRIMARY KEY, office_id INTEGER NOT NULL, project_id INTEGER, title TEXT,
  archived INTEGER DEFAULT 0, pinned INTEGER DEFAULT 0, memory TEXT,
  created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now'))
)`);
addColumn('goals', 'thread_id', 'INTEGER');
addColumn('messages', 'project_id', 'INTEGER');        // chats directos con empleados: separados por proyecto
db.exec(`CREATE TABLE IF NOT EXISTS chat_sessions (employee_id INTEGER, project_key INTEGER, session_id TEXT, PRIMARY KEY (employee_id, project_key))`);
// Migración: los encargos antiguos se agrupan en una conversación por proyecto
for (const g of db.prepare('SELECT DISTINCT office_id, project_id FROM goals WHERE thread_id IS NULL').all()) {
  const pname = g.project_id ? db.prepare('SELECT name FROM projects WHERE id=?').get(g.project_id)?.name : null;
  const r = db.prepare('INSERT INTO threads (office_id, project_id, title) VALUES (?,?,?)').run(g.office_id, g.project_id, pname ? `${pname} (anteriores)` : 'Conversaciones anteriores');
  db.prepare(`UPDATE goals SET thread_id=? WHERE office_id=? AND thread_id IS NULL AND ${g.project_id ? 'project_id=?' : 'project_id IS NULL'}`).run(...[r.lastInsertRowid, g.office_id, ...(g.project_id ? [g.project_id] : [])]);
  db.prepare("UPDATE threads SET updated_at=(SELECT MAX(created_at) FROM goals WHERE thread_id=?) WHERE id=?").run(r.lastInsertRowid, r.lastInsertRowid);
}   // el jefe decide si hace falta informe/PDF
addColumn('tasks', 'outputs', "TEXT DEFAULT '[]'");   // archivos creados o modificados por el empleado
addColumn('goals', 'files', "TEXT DEFAULT '[]'");    // archivos creados por ELIOT al responder
addColumn('messages', 'files', "TEXT DEFAULT '[]'"); // archivos creados en un chat directo   // para qué se usó: plan, reparto, trabajo, revision, informe, documento, chat   // documento para humanos (JSON) que va en el PDF                  // subtarea de un jefe de departamento
addColumn('tasks', 'kind', "TEXT DEFAULT 'work'");           // dept (encargo a un departamento) | work
addColumn('tasks', 'phase', 'TEXT');                         // null | solo | consolidate
db.exec(`CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY, office_id INTEGER NOT NULL, kind TEXT, title TEXT, text TEXT,
  employee_id INTEGER, goal_id INTEGER, task_id INTEGER, read INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
); CREATE INDEX IF NOT EXISTS idx_notif ON notifications(read, id);`);
db.exec(`CREATE TABLE IF NOT EXISTS blueprints (
  id INTEGER PRIMARY KEY, office_id INTEGER NOT NULL, task_id INTEGER, name TEXT, client TEXT,
  json TEXT NOT NULL, created_office_id INTEGER, created_at TEXT DEFAULT (datetime('now'))
)`);

export const all = (sql, ...p) => db.prepare(sql).all(...p);
export const get = (sql, ...p) => db.prepare(sql).get(...p);
export const run = (sql, ...p) => db.prepare(sql).run(...p);

export function insert(table, obj) {
  const keys = Object.keys(obj);
  const r = db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`)
    .run(...keys.map(k => norm(obj[k])));
  return Number(r.lastInsertRowid);
}

export function update(table, id, obj) {
  const keys = Object.keys(obj);
  if (!keys.length) return;
  db.prepare(`UPDATE ${table} SET ${keys.map(k => `${k}=?`).join(',')} WHERE id=?`)
    .run(...keys.map(k => norm(obj[k])), id);
}

function norm(v) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v !== null && typeof v === 'object') return JSON.stringify(v);
  return v;
}

export function getSetting(officeId, key, def = null) {
  const r = get('SELECT value FROM settings WHERE office_id=? AND key=?', officeId, key);
  if (!r) return def;
  try { return JSON.parse(r.value); } catch { return r.value; }
}
export function setSetting(officeId, key, value) {
  run('INSERT INTO settings (office_id,key,value) VALUES (?,?,?) ON CONFLICT(office_id,key) DO UPDATE SET value=excluded.value',
    officeId, key, JSON.stringify(value));
}

export function parseJSON(s, def) { try { return s ? JSON.parse(s) : def; } catch { return def; } }
