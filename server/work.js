// Motor de trabajo de ELIOT: planificación del director, cola de tareas, ejecución,
// revisión, informes, chat directo y automatizaciones. Todo lo que se ve en la oficina sale de aquí.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { all, get, run, insert, update, getSetting, setSetting, parseJSON } from './db.js';
import { emit, changed, log, notify } from './bus.js';
import { makePDF, pdfLink } from './pdf.js';
import { engines, choose, TIER_LABEL } from './engines/index.js';
import { TOOLS, ALWAYS_DENY, CATASTROPHIC_DENY, TEMP_PROFILES, parseBlueprint } from './seed.js';

const RANK = { low: 0, normal: 1, critical: 2 };
const maxTier = (a, b) => (RANK[a] ?? 1) >= (RANK[b] ?? 1) ? a : b;
const now = () => new Date().toISOString();
const controllers = new Map(); // taskId -> AbortController
const chatControllers = new Map(); // employeeId -> AbortController
let ticking = false;

// ---------- utilidades ----------
export function workspaceFor(officeId, project) {
  if (project?.folder) return project.folder;
  const office = get('SELECT name FROM offices WHERE id=?', officeId);
  const dir = path.join(os.homedir(), 'ELIOT-proyectos', slug(office?.name || 'oficina'), slug(project?.name || 'general'));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
const slug = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'x';

function extractJSON(text) {
  if (!text) return null;
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fence ? fence[1] : text;
  const a = raw.indexOf('{'), b = raw.lastIndexOf('}');
  if (a < 0 || b < a) return null;
  try { return JSON.parse(raw.slice(a, b + 1)); } catch { return null; }
}

function setEmp(id, status, detail = null) {
  if (!id) return;
  update('employees', id, { status, status_detail: detail });
  emit('employee', { id, status, detail });
  changed();
}

function director(officeId) {
  return get('SELECT * FROM employees WHERE office_id=? AND is_director=1', officeId);
}

function toolsFor(emp) {
  const keys = parseJSON(emp.tools, []);
  const claudeTools = new Set(), allow = new Set();
  for (const k of keys) {
    const t = TOOLS[k]; if (!t) continue;
    t.claude.forEach(x => claudeTools.add(x));
    t.allow.forEach(x => allow.add(x));
  }
  return { tools: [...claudeTools], allow: [...allow], deny: keys.includes('sistema') ? CATASTROPHIC_DENY : ALWAYS_DENY, keys };
}

function systemFor(officeId, emp, project) {
  const global = getSetting(officeId, 'global_instructions', '');
  const dept = emp.department_id ? get('SELECT name FROM departments WHERE id=?', emp.department_id) : null;
  const know = all('SELECT title, content FROM knowledge WHERE office_id=? AND (employee_id=? OR (project_id=? AND employee_id IS NULL)) ORDER BY id DESC LIMIT 12',
    officeId, emp.id, project?.id ?? -1);
  const { keys } = toolsFor(emp);
  return [
    `# Quién eres\nTe llamas ${emp.name}. Cargo: ${emp.role || '-'}${dept ? ` (departamento de ${dept.name})` : ''}. Especialidad: ${emp.specialty || '-'}.`,
    emp.personality && `Personalidad profesional: ${emp.personality}`,
    emp.functions && `Tus funciones: ${emp.functions}`,
    `# Instrucciones generales de la oficina\n${global}`,
    emp.instructions && `# Tus instrucciones particulares\n${emp.instructions}`,
    emp.objectives && `# Tus objetivos\n${emp.objectives}`,
    project && `# Proyecto: ${project.name}\n${project.description || ''}\n${project.objectives ? 'Objetivos: ' + project.objectives : ''}\n${project.instructions || ''}`,
    know.length && `# Conocimientos y documentación\n${know.map(k => `## ${k.title}\n${k.content}`).join('\n\n').slice(0, 12000)}`,
    `# Tus permisos\nHerramientas autorizadas: ${keys.map(k => TOOLS[k]?.label).filter(Boolean).join(', ') || 'ninguna (solo texto)'}. Si necesitas algo que no tienes autorizado, explícalo en tu respuesta en vez de intentarlo.`,
  ].filter(Boolean).join('\n\n');
}

// Ejecuta una llamada a una IA eligiendo motor/modelo y registrando el gasto real.
// ---------- archivos que crea el equipo ----------
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const FILE_EXT = 'png|jpe?g|gif|webp|svg|ico|pdf|html?|css|js|ts|json|csv|xlsx?|docx?|pptx?|odt|ods|mp4|mov|webm|mp3|wav|m4a|txt|md|zip|ai|psd|eps';
function resolveHome(p) { return p.startsWith('~/') || p.startsWith('~\\') ? path.join(os.homedir(), p.slice(2)) : p; }
export function extractPaths(text, cwd) {
  if (!text) return [];
  const out = new Set();
  const abs = new RegExp(String.raw`(?:[A-Za-z]:\\|/|~/)[^\s\`'"<>()|*?\]\[]+\.(?:${FILE_EXT})\b`, 'gi');
  const rel = new RegExp(String.raw`(?<![\w/\\:.-])(?:\.{0,2}/)?[\w\-áéíóúñÁÉÍÓÚÑ ]*?[\w\-/\\áéíóúñ]+\.(?:${FILE_EXT})\b`, 'gi');
  for (const m of text.match(abs) || []) out.add(resolveHome(m));
  if (cwd) for (const m of text.match(rel) || []) { const t = m.trim(); if (t && !t.startsWith('http')) out.add(path.resolve(cwd, t)); }
  return [...out].filter(f => { try { return fs.statSync(f).isFile(); } catch { return false; } }).slice(0, 40);
}
function mergeFiles(...lists) { return [...new Set(lists.flat().filter(Boolean))].slice(0, 60); }

// Modo ahorro: baja el nivel de las tareas de organización (planificar, repartir, revisar, redactar) y, en ahorro máximo, todo lo no crítico.
const DOWN = { critical: 'normal', normal: 'low', low: 'low' };
function savingTier(officeId, tier, purpose, task) {
  const mode = getSetting(officeId, 'saving', 'ahorro');
  if (mode === 'ahorro' && ['plan', 'reparto', 'revision', 'documento', 'informe'].includes(purpose) && tier === 'normal') return 'low';
  if (mode === 'maximo' && tier !== 'critical' && !(task?.attempts > 1)) return 'low'; // si se está repitiendo por falta de calidad, se respeta la subida
  return tier;
}
async function callAI(officeId, { emp, tier, needsTools, prompt, system, cwd, task, goalId, projectId, signal, onEvent, resume, addDirs, purpose = 'trabajo' }) {
  tier = savingTier(officeId, tier, purpose, task);
  const exclude = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    const pick = choose(officeId, { tier, needsTools, enginePref: emp?.engine_pref, modelOverride: emp?.model_override, exclude });
    if (!pick) return { ok: false, error: needsTools
      ? 'No hay ninguna IA con herramientas disponible (instala/inicia sesión en Claude Code o Codex, o espera a que se renueve el límite de tu plan).'
      : 'No hay ninguna IA disponible en este ordenador.' };
    if (task?.id && ['trabajo', 'unir', 'reparto'].includes(purpose)) update('tasks', task.id, { engine: pick.engine, model: pick.model || 'por defecto' });
    if (emp?.id) emit('employee_model', { id: emp.id, engine: pick.engine, model: pick.model || 'por defecto', purpose });
    const t = toolsFor(emp || { tools: '[]' });
    const timeoutMs = getSetting(officeId, 'task_timeout_min', 20) * 60000;
    const touched = new Set(), userOnEvent = onEvent;
    onEvent = ev => { if (ev.kind === 'tool' && WRITE_TOOLS.has(ev.name) && ev.path) touched.add(resolveHome(ev.path)); userOnEvent?.(ev); };
    const res = await engines[pick.engine].run({
      prompt, system, model: pick.model, cwd, signal, onEvent, timeoutMs, tier,
      tools: needsTools ? t.tools : [], allow: needsTools ? t.allow : [], deny: t.deny,
      resume: pick.engine === 'claude' ? resume : null, addDirs: [...(addDirs || []), ...(needsTools && t.keys.includes('sistema') ? [os.homedir()] : [])],
    });
    res.engine = pick.engine; res.model = res.model || pick.model || 'por defecto'; res.reason = pick.reason;
    res.files = mergeFiles([...touched].filter(f => { try { return fs.statSync(f).isFile(); } catch { return false; } }), extractPaths(res.text, cwd));
    if (res.tokens_in || res.tokens_out || res.cost_usd) {
      insert('usage', { office_id: officeId, employee_id: emp?.id ?? null, task_id: task?.id ?? null, project_id: projectId ?? task?.project_id ?? null,
        engine: pick.engine, model: pick.engine === 'codex' ? `${res.model} (${{ low: 'rápido', normal: 'medio', critical: 'a fondo' }[tier] || 'medio'})` : res.model, billing: res.billing || 'subscription', cost_usd: res.cost_usd || 0, purpose, goal_id: goalId ?? task?.goal_id ?? null,
        tokens_in: res.tokens_in || 0, tokens_out: res.tokens_out || 0 });
    }
    if (pick.engine === 'claude') setSetting(0, 'claude_limits', engines.claude.limits);
    if (pick.engine === 'codex') setSetting(0, 'codex_limits', engines.codex.limits);
    if (res.rateLimited && !signal?.aborted) {
      log(officeId, { employee_id: emp?.id, task_id: task?.id, goal_id: goalId, kind: 'warning', text: `${pick.engine} ha llegado al límite del plan. Paso el trabajo a otra IA.` });
      exclude.push(pick.engine);
      continue;
    }
    return res;
  }
  return { ok: false, error: 'Todas las IAs disponibles están en su límite de uso.' };
}

// Lo que ELIOT sabe de la oficina y del ordenador: proyectos, carpetas y qué hay dentro.
function listDir(dir, n = 40) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter(d => !d.name.startsWith('.') && d.name !== 'node_modules')
      .slice(0, n).map(d => d.name + (d.isDirectory() ? '/' : '')).join(', ');
  } catch (e) { return '(no se puede leer: ' + e.code + ')'; }
}
export const DEFAULT_ROOTS = () => [os.homedir(), ...['Desktop', 'Escritorio', 'Documents', 'Documentos', 'Downloads', 'Descargas'].map(n => path.join(os.homedir(), n))].filter(d => fs.existsSync(d));
export function roots(officeId) {
  return [...new Set([...DEFAULT_ROOTS(), ...getSetting(officeId, 'roots', [])])].filter(d => fs.existsSync(d));
}
function officeContext(officeId, project) {
  const projects = all('SELECT * FROM projects WHERE office_id=? ORDER BY id', officeId);
  const active = all("SELECT t.title, t.status, e.name FROM tasks t LEFT JOIN employees e ON e.id=t.employee_id WHERE t.office_id=? AND t.status NOT IN ('done','failed','cancelled') LIMIT 15", officeId);
  return [
    `Proyectos de la oficina (${projects.length}):`,
    projects.length ? projects.map(p => `- "${p.name}"${p.folder ? ` — carpeta: ${p.folder}` : ''}${p.description ? ` — ${p.description.slice(0, 120)}` : ''}${project && p.id === project.id && p.folder ? `\n  Contenido: ${listDir(p.folder, 25)}` : ''}`).join('\n') : '- (ninguno todavía)',
    `\nPuedes mirar cualquier carpeta del ordenador (${roots(officeId).map(r => path.basename(r) || r).join(', ')}…) con tus herramientas si lo necesitas.`,
    project ? `\nEl propietario ha elegido el proyecto "${project.name}".` : '',
    active.length ? `\nTrabajo en curso ahora mismo:\n${active.map(t => `- ${t.title} (${t.name}, ${t.status})`).join('\n')}` : '',
  ].join('\n');
}

function findProject(officeId, name) {
  if (!name) return null;
  const ps = all('SELECT * FROM projects WHERE office_id=?', officeId);
  const n = slug(name);
  return ps.find(p => p.name === name) || ps.find(p => slug(p.name) === n) || ps.find(p => p.folder && slug(path.basename(p.folder)) === n) || null;
}
function createProjectFolder(officeId, name) {
  const existing = findProject(officeId, name);
  if (existing) return existing;
  const base = getSetting(officeId, 'new_projects_dir', roots(officeId)[0] || path.join(os.homedir(), 'ELIOT-proyectos'));
  const folder = path.join(base, String(name).replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 60) || 'Proyecto nuevo');
  fs.mkdirSync(folder, { recursive: true });
  const id = insert('projects', { office_id: officeId, name, folder, description: 'Creado por ELIOT' });
  log(officeId, { kind: 'info', text: `📁 ELIOT ha creado el proyecto "${name}" en ${folder}` });
  return get('SELECT * FROM projects WHERE id=?', id);
}
function hireTemp(officeId, goalId, profileKey, name, deptId = null) {
  const prof = TEMP_PROFILES[profileKey] || TEMP_PROFILES.asistente;
  const dept = (deptId && { id: deptId }) || get("SELECT id FROM departments WHERE office_id=? AND key='apoyo'", officeId)
    || { id: insert('departments', { office_id: officeId, key: 'apoyo', name: 'Equipo temporal', color: '#64748b', description: 'Ayudantes temporales', sort: 99 }) };
  const id = insert('employees', { office_id: officeId, department_id: dept.id, is_temp: 1, goal_id: goalId,
    name: String(name || prof.role.split(' (')[0]).slice(0, 24), role: prof.role, specialty: prof.specialty,
    personality: 'Eficiente y concreto.', functions: prof.specialty, tools: prof.tools, approval_tools: [], tier: 'auto', color: prof.color, instructions: '', objectives: '' });
  log(officeId, { employee_id: id, goal_id: goalId, kind: 'info', text: `🧑‍💻 ELIOT contrata a un ayudante temporal: ${name || prof.role}` });
  return id;
}
function retireTemps(officeId, goalId) {
  const temps = all('SELECT id, name FROM employees WHERE goal_id=? AND is_temp=1', goalId);
  for (const t of temps) {
    if (get("SELECT COUNT(*) n FROM tasks WHERE employee_id=? AND status NOT IN ('done','failed','cancelled')", t.id).n) continue;
    update('employees', t.id, { is_temp: 2, status: 'offline', status_detail: 'Trabajo terminado' });
    log(officeId, { employee_id: t.id, goal_id: goalId, kind: 'info', text: `👋 ${t.name} termina su trabajo temporal y se va` });
  }
}

const EMP_UPDATE_FIELDS = { cargo: 'role', especialidad: 'specialty', funciones: 'functions', instrucciones: 'instructions', objetivos: 'objectives' };
function applyEmployeeUpdates(officeId, goalId, list, staff) {
  const done = [];
  for (const u of Array.isArray(list) ? list.slice(0, 20) : []) {
    const emp = staff.find(s => s.id === Number(u.empleado_id)) && get('SELECT * FROM employees WHERE id=? AND office_id=?', Number(u.empleado_id), officeId);
    if (!emp) continue;
    const patch = {};
    for (const [k, col] of Object.entries(EMP_UPDATE_FIELDS)) {
      const v = typeof u[k] === 'string' ? u[k].trim().slice(0, 4000) : '';
      if (v && v !== emp[col]) patch[col] = v;
    }
    if (!Object.keys(patch).length) continue;
    for (const [col, v] of Object.entries(patch)) insert('changes', { office_id: officeId, entity: 'employee', entity_id: emp.id, field: col, old_value: emp[col], new_value: v });
    update('employees', emp.id, { ...patch, session_id: null });
    log(officeId, { employee_id: emp.id, goal_id: goalId, kind: 'info', text: `🎓 ELIOT actualiza la ficha de ${emp.name}: ${Object.keys(patch).map(c => Object.keys(EMP_UPDATE_FIELDS).find(k => EMP_UPDATE_FIELDS[k] === c)).join(', ')}` });
    done.push(emp.name);
  }
  return done;
}

function orgChart(staff) {
  const heads = staff.filter(s => s.is_head);
  const lines = heads.map(h => {
    const team = staff.filter(s => !s.is_head && s.department_id === h.department_id);
    return `- id ${h.id}: ${h.name}, JEFE de ${h.dept}${h.paused ? ' [EN PAUSA]' : ''}. Equipo: ${team.map(m => `${m.name} (${m.role}${m.is_temp ? ', temporal' : ''})`).join(', ') || 'nadie'}`;
  });
  const loose = staff.filter(s => !s.is_head && !heads.some(h => h.department_id === s.department_id));
  for (const s of loose) lines.push(`- id ${s.id}: ${s.name}, ${s.role} (${s.dept || 'sin departamento'}${s.is_temp ? ', temporal' : ''})`);
  return lines.join('\n');
}

// ---------- 1. El jefe recibe un mensaje ----------
export function newThread(officeId, { project_id = null, title = null } = {}) {
  return insert('threads', { office_id: officeId, project_id, title });
}
export async function createGoal(officeId, { text, project_id = null, importance = 'normal', source = 'owner', thread_id = null }) {
  let th = thread_id ? get('SELECT * FROM threads WHERE id=? AND office_id=?', thread_id, officeId) : null;
  if (!th) th = get('SELECT * FROM threads WHERE id=?', newThread(officeId, { project_id }));
  project_id = th.project_id ?? project_id;
  if (!th.title) update('threads', th.id, { title: text.replace(/\s+/g, ' ').slice(0, 60) + (text.length > 60 ? '…' : '') });
  update('threads', th.id, { updated_at: now(), archived: 0 });
  const goalId = insert('goals', { office_id: officeId, project_id, text, importance, source, status: 'planning', thread_id: th.id });
  insert('messages', { office_id: officeId, employee_id: director(officeId)?.id, goal_id: goalId, role: 'owner', text });
  log(officeId, { goal_id: goalId, kind: 'goal', text: `Le dices a ELIOT: ${text.slice(0, 200)}` });
  planGoal(officeId, goalId).catch(e => log(officeId, { goal_id: goalId, kind: 'error', text: 'Error planificando: ' + e.message }));
  return goalId;
}

export async function planGoal(officeId, goalId) {
  const goal = get('SELECT * FROM goals WHERE id=?', goalId);
  const dir = director(officeId);
  const project = goal.project_id ? get('SELECT * FROM projects WHERE id=?', goal.project_id) : null;
  const staff = all(`SELECT e.id, e.name, e.role, e.specialty, e.functions, e.tools, e.paused, e.is_temp, e.is_head, e.department_id, d.name AS dept FROM employees e
    LEFT JOIN departments d ON d.id=e.department_id WHERE e.office_id=? AND e.is_director=0 AND e.is_temp<2`, officeId);
  const maxTasks = getSetting(officeId, 'max_tasks_per_goal', 8);
  const maxTemps = getSetting(officeId, 'max_temps', 3);
  const history = all('SELECT role, text FROM messages WHERE goal_id=? ORDER BY id', goalId).map(m => `${m.role === 'owner' ? 'Propietario' : 'ELIOT'}: ${m.text}`).join('\n');
  const thread = goal.thread_id ? get('SELECT * FROM threads WHERE id=?', goal.thread_id) : null;
  const prevGoals = goal.thread_id ? all('SELECT * FROM goals WHERE thread_id=? AND id<? ORDER BY id DESC LIMIT 6', goal.thread_id, goalId).reverse() : [];
  const prevFiles = g => [...new Set([...parseJSON(g.files, []), ...all('SELECT outputs FROM tasks WHERE goal_id=?', g.id).flatMap(t => parseJSON(t.outputs, []))])];
  const threadCtx = prevGoals.map(g => {
    const last = get("SELECT text FROM messages WHERE goal_id=? AND role='employee' ORDER BY id DESC LIMIT 1", g.id)?.text || g.report || '';
    const f = prevFiles(g);
    return `Propietario: ${g.text.slice(0, 500)}\nELIOT (${g.status}): ${last.slice(0, 900)}${f.length ? `\nArchivos: ${f.join(', ')}` : ''}`;
  }).join('\n---\n');

  const asked = all("SELECT COUNT(*) n FROM approvals WHERE goal_id=? AND kind='question'", goalId)[0].n;
  setEmp(dir.id, 'thinking', 'Pensando: ' + goal.text.slice(0, 60));
  const prompt = `Eres ELIOT, el jefe de esta oficina. El propietario solo habla contigo y tú diriges todo. Te ha escrito:

"""${goal.text}"""
${thread?.memory ? `\nLo que debes recordar de esta conversación:\n${thread.memory}\n` : ''}${threadCtx ? `\nEsta es la conversación que lleváis (solo esta; las demás conversaciones no tienen nada que ver). Si el mensaje se refiere a algo de aquí ("eso", "cámbialo", "el anterior"), es esto:\n${threadCtx}\n` : ''}${history.split('\n').length > 1 ? `\nPreguntas y respuestas sobre este mismo mensaje:\n${history}\n` : ''}
${officeContext(officeId, project)}

Sé eficiente: céntrate en hacer lo que se pide, sin pasos ni archivos innecesarios.
Tu organización. Tú hablas con los JEFES DE DEPARTAMENTO: asígnales el trabajo de su área (empleado_id del jefe) y ellos lo reparten entre su equipo, lo revisan y te entregan un resultado unido.
${orgChart(staff)}

Puedes contratar AYUDANTES TEMPORALES (subagentes) cuando un trabajo no encaje con nadie del equipo o para hacer cosas en paralelo (máximo ${maxTemps} por mensaje). Perfiles: ${Object.entries(TEMP_PROFILES).map(([k, v]) => `"${k}" (${v.specialty})`).join(', ')}. Por ejemplo, para hacer o modificar una web contrata un "desarrollador".

Decide qué hacer:
Tienes CONTROL TOTAL del ordenador del propietario: puedes leer cualquier archivo o carpeta (también PDFs, Descargas, etc.) y ejecutar comandos. Úsalo para responder con datos reales en vez de decir que no puedes.
A) Si es una pregunta, un saludo o algo que puedes resolver tú en pocos pasos (leyendo archivos, mirando el ordenador o ejecutando algo rápido), hazlo y contesta en "respuesta" con "tareas" vacío.
B) Si es trabajo, crea tareas. El propietario puede pedir VARIAS cosas en un mismo mensaje ("investiga X y mientras hazme Y"): crea tareas para todas y, si no dependen unas de otras, NO pongas "depende_de" para que se hagan A LA VEZ.
- Cada tarea: "empleado_id" del JEFE del departamento que corresponda (lo normal), de un empleado concreto si es algo muy pequeño, o "temporal" si no encaja en ningún departamento.
- "proyecto": el nombre EXACTO de un proyecto de la lista si la tarea es sobre él. Si hay que crear algo nuevo (una web nueva, por ejemplo), pon "nuevo_proyecto" con un nombre corto y se creará su carpeta.
- Máximo ${maxTasks} tareas. Una sola si basta.
- "importancia" decide el modelo y el gasto. AHORRA: usa "low" (modelo barato, Haiku) por defecto: buscar en internet, recopilar datos, listas, resúmenes, textos cortos o medianos, emails, posts, imágenes/SVG, cambios sencillos en archivos o webs. "normal" (Sonnet) SOLO si exige razonamiento complejo, código difícil o un documento largo de mucha calidad. "critical" (Opus) solo cuando TÚ veas que de verdad lo necesita: decisiones de negocio caras, código en producción, contratos o dinero. El propietario no elige la calidad: la decides tú en cada tarea. Si un resultado barato no es suficiente, el sistema lo repetirá con un modelo mejor automáticamente, así que empieza barato.
- "necesita_herramientas": true si debe buscar en internet o leer/crear archivos.
- "requiere_aprobacion": true SOLO si la tarea va a hacer algo real e irreversible: publicar o enviar de verdad, contactar a terceros, gastar dinero o tocar algo en producción. Redactar borradores, textos, posts o emails (sin enviarlos) NO necesita aprobación.
- En "respuesta" puedes además decirle al propietario en una frase cómo lo has repartido.
C) Puedes ESPECIALIZAR o reconfigurar a tu equipo si el propietario lo pide (o si claramente ayuda): usa "actualizar_empleados" con el id y los campos que cambian ("especialidad", "funciones", "instrucciones", "objetivos", "cargo"). Escríbelos completos y concretos para su sector. Se aplican de verdad y quedan registrados.
D) Pregunta ("preguntas", máximo 2) solo si falta algo imprescindible.${asked ? ' Ya preguntaste antes: NO vuelvas a preguntar; avanza con suposiciones razonables y dilas.' : ' Prefiere avanzar con suposiciones razonables (y decirlas).'}

- "recordar": datos de ESTA conversación que convenga recordar la próxima vez (decisiones, lo que se está haciendo, rutas). Frases cortas. Vacío si no hay nada nuevo.
- "recordar_proyecto": datos estables de TODO el proyecto que deben saber todas las conversaciones y todos los empleados (marca, colores, tipografías, público, tono, servicios, precios, URLs). Solo si hay un proyecto. Vacío si no hay nada nuevo.
- "informe": true SOLO si el resultado es mucha información que conviene explicar en un documento (investigaciones, análisis, comparativas, estrategias, planes). false si es algo concreto: una imagen, un archivo, un texto corto, un cambio en una web, una tarea sencilla. Los informes gastan bastante: no los pidas si no aportan.

Responde SOLO con JSON:
{"respuesta":"","resumen":"","informe":false,"recordar":[],"recordar_proyecto":[],"preguntas":[],"actualizar_empleados":[{"empleado_id":0,"cargo":"","especialidad":"","funciones":"","instrucciones":"","objetivos":""}],"tareas":[{"ref":"t1","titulo":"","descripcion":"instrucciones claras y completas","empleado_id":0,"temporal":"","nombre_temporal":"","proyecto":"","nuevo_proyecto":"","depende_de":[],"importancia":"normal","necesita_herramientas":true,"requiere_aprobacion":false,"resultado_esperado":""}]}`;

  const readable = [...new Set([...all('SELECT folder FROM projects WHERE office_id=? AND folder IS NOT NULL', officeId).map(r => r.folder), ...roots(officeId)])].filter(d => fs.existsSync(d));
  const cwd = project?.folder && fs.existsSync(project.folder) ? project.folder : (readable[0] || workspaceFor(officeId, null));
  const res = await callAI(officeId, { emp: dir, tier: maxTier('normal', goal.importance), needsTools: true, purpose: 'plan',
    prompt, system: systemFor(officeId, dir, project), cwd, addDirs: readable.filter(d => d !== cwd), goalId, projectId: goal.project_id,
    onEvent: ev => { if (ev.kind === 'tool') setEmp(dir.id, 'working', `${ev.name}${ev.detail ? ': ' + ev.detail : ''}`); } });
  setEmp(dir.id, 'idle');
  if (!res.ok) {
    update('goals', goalId, { status: 'failed', report: 'No se pudo planificar: ' + res.error });
    insert('messages', { office_id: officeId, employee_id: dir.id, goal_id: goalId, role: 'employee', text: '⚠️ No he podido ponerme con esto: ' + res.error });
    log(officeId, { goal_id: goalId, employee_id: dir.id, kind: 'error', text: 'No se pudo planificar: ' + res.error });
    return;
  }
  const plan = extractJSON(res.text);
  if (!plan) {
    update('goals', goalId, { status: 'done', report: res.text, finished_at: now() });
    insert('messages', { office_id: officeId, employee_id: dir.id, goal_id: goalId, role: 'employee', text: res.text });
    return;
  }
  const tasks = (plan.tareas || []).filter(t => t && (t.titulo || t.descripcion)).slice(0, maxTasks);
  if (thread && Array.isArray(plan.recordar) && plan.recordar.length) {
    const mem = [thread.memory || '', ...plan.recordar.map(x => '- ' + String(x).slice(0, 200))].filter(Boolean).join('\n');
    update('threads', thread.id, { memory: mem.slice(-3000) });
  }
  if (project && Array.isArray(plan.recordar_proyecto) && plan.recordar_proyecto.length) {
    const cur = get('SELECT instructions FROM projects WHERE id=?', project.id)?.instructions || '';
    const add = plan.recordar_proyecto.map(x => '- ' + String(x).slice(0, 200)).filter(x => !cur.includes(x.slice(2)));
    if (add.length) {
      update('projects', project.id, { instructions: [cur, ...add].filter(Boolean).join('\n').slice(-4000) });
      log(officeId, { goal_id: goalId, kind: 'info', text: `🧠 ELIOT guarda en el proyecto "${project.name}": ${add.join(' ').slice(0, 200)}` });
    }
  }
  const updated = applyEmployeeUpdates(officeId, goalId, plan.actualizar_empleados, staff);
  if (updated.length) plan.respuesta = `${plan.respuesta || ''}\n\n✅ He actualizado la ficha de: ${updated.join(', ')}.`.trim();
  if (plan.respuesta && !tasks.length) {
    update('goals', goalId, { status: 'done', plan: JSON.stringify(plan), report: plan.respuesta, finished_at: now(), files: mergeFiles(res.files || [], extractPaths(plan.respuesta, cwd)) });
    insert('messages', { office_id: officeId, employee_id: dir.id, goal_id: goalId, role: 'employee', text: plan.respuesta });
    log(officeId, { goal_id: goalId, employee_id: dir.id, kind: 'plan', text: 'ELIOT te ha respondido' });
    notify(officeId, { kind: 'reply', title: 'ELIOT te ha respondido', text: plan.respuesta, employee_id: dir.id, goal_id: goalId });
    return;
  }
  update('goals', goalId, { plan: JSON.stringify(plan), needs_report: plan.informe === true || goal.importance === 'critical' ? 1 : 0 });
  if (!tasks.length) {
    update('goals', goalId, { status: 'needs_info' });
    const q = (plan.preguntas || []).map(x => '• ' + x).join('\n');
    insert('messages', { office_id: officeId, employee_id: dir.id, goal_id: goalId, role: 'employee', text: `${plan.resumen || ''}\n\nAntes de empezar necesito saber:\n${q}` });
    insert('approvals', { office_id: officeId, goal_id: goalId, employee_id: dir.id, kind: 'question', title: 'ELIOT necesita información', detail: q });
    setEmp(dir.id, 'needs_approval', 'Tiene preguntas para ti');
    notify(officeId, { kind: 'question', title: 'ELIOT te pregunta algo', text: q, employee_id: dir.id, goal_id: goalId });
    log(officeId, { goal_id: goalId, employee_id: dir.id, kind: 'question', text: 'ELIOT necesita más información antes de empezar' });
    return;
  }
  const staffIds = new Set(staff.map(s => s.id));
  const fallback = (staff.find(s => s.is_head) || staff.find(s => !s.is_temp))?.id;
  const refToId = {}, who = [];
  let temps = 0;
  for (const t of tasks) {
    let empId = staffIds.has(Number(t.empleado_id)) ? Number(t.empleado_id) : null;
    if (!empId && t.temporal && temps < maxTemps) { empId = hireTemp(officeId, goalId, t.temporal, t.nombre_temporal); temps++; }
    if (!empId) empId = fallback;
    let proj = project;
    try {
      if (t.nuevo_proyecto) proj = createProjectFolder(officeId, t.nuevo_proyecto);
      else if (t.proyecto) proj = findProject(officeId, t.proyecto) || project;
    } catch (e) { log(officeId, { goal_id: goalId, kind: 'warning', text: 'No pude crear la carpeta del proyecto: ' + e.message }); }
    const importance = ['low', 'normal', 'critical'].includes(t.importancia) ? t.importancia : 'normal';
    const isHead = staff.find(x => x.id === empId)?.is_head;
    refToId[t.ref] = insert('tasks', { office_id: officeId, goal_id: goalId, project_id: proj?.id ?? null, ref: t.ref, kind: isHead ? 'dept' : 'work',
      title: String(t.titulo || 'Tarea').slice(0, 200), description: t.descripcion || t.titulo || '', expected: t.resultado_esperado || '',
      employee_id: empId, importance: goal.importance === 'critical' ? maxTier(importance, 'normal') : importance,
      needs_tools: t.necesita_herramientas !== false, requires_approval: !!t.requiere_aprobacion, status: 'pending' });
    who.push(`• ${get('SELECT name FROM employees WHERE id=?', empId)?.name}: ${t.titulo}${proj ? ` (📁 ${proj.name})` : ''}`);
  }
  for (const t of tasks) {
    const deps = (t.depende_de || []).map(r => refToId[r]).filter(Boolean);
    if (deps.length) update('tasks', refToId[t.ref], { depends_on: deps });
  }
  update('goals', goalId, { status: 'running' });
  insert('messages', { office_id: officeId, employee_id: dir.id, goal_id: goalId, role: 'employee',
    text: `${plan.respuesta || plan.resumen || 'Entendido, me pongo.'}\n\n${who.join('\n')}${plan.informe === true ? '\n\n📄 Cuando terminen prepararé un informe en PDF.' : ''}${(plan.preguntas || []).length ? '\n\nDudas que convendría aclarar: ' + plan.preguntas.join(' / ') : ''}` });
  notify(officeId, { kind: 'plan', title: `ELIOT ha repartido ${tasks.length} tarea(s)`, text: who.join(' · '), employee_id: dir.id, goal_id: goalId });
  log(officeId, { goal_id: goalId, employee_id: dir.id, kind: 'plan', text: `ELIOT reparte ${tasks.length} tarea(s)${temps ? ` y contrata ${temps} ayudante(s)` : ''} (${res.reason})` });
  tick();
}

// El propietario responde a las preguntas del director → se vuelve a planificar
export function answerGoal(officeId, goalId, text) {
  insert('messages', { office_id: officeId, employee_id: director(officeId)?.id, goal_id: goalId, role: 'owner', text });
  run("UPDATE approvals SET status='answered', decided_at=? WHERE goal_id=? AND kind='question' AND status='pending'", now(), goalId);
  update('goals', goalId, { status: 'planning' });
  planGoal(officeId, goalId).catch(e => log(officeId, { goal_id: goalId, kind: 'error', text: e.message }));
}

// ---------- 2. Cola de tareas ----------
export function tick() {
  if (ticking) return;
  ticking = true;
  try {
    for (const office of all('SELECT id FROM offices')) scheduleOffice(office.id);
  } finally { ticking = false; }
}

function spentToday(officeId, billing) {
  return get("SELECT COALESCE(SUM(cost_usd),0) AS c FROM usage WHERE office_id=? AND date(created_at)=date('now') AND billing=?", officeId, billing).c;
}

function scheduleOffice(officeId) {
  if (getSetting(officeId, 'emergency_stop', false)) return;
  const concurrency = getSetting(officeId, 'concurrency', 2);
  let running = get("SELECT COUNT(*) AS n FROM tasks WHERE office_id=? AND status IN ('running','reviewing')", officeId).n;
  if (running >= concurrency) return;
  const budget = getSetting(officeId, 'daily_budget_usd', 0);
  if (budget > 0 && spentToday(officeId, 'subscription') + spentToday(officeId, 'api') >= budget) {
    if (!getSetting(officeId, 'budget_warned_' + new Date().toDateString())) {
      setSetting(officeId, 'budget_warned_' + new Date().toDateString(), true);
      log(officeId, { kind: 'warning', text: `Límite diario de ${budget} $ alcanzado. Las tareas esperan a mañana o a que subas el límite.` });
    }
    return;
  }
  const busy = new Set(all("SELECT employee_id FROM tasks WHERE office_id=? AND status='running'", officeId).map(r => r.employee_id));
  for (const id of chatControllers.keys()) busy.add(id);
  const pending = all(`SELECT t.*, e.paused AS emp_paused, e.approval_tools AS emp_appr, e.tools AS emp_tools FROM tasks t LEFT JOIN employees e ON e.id=t.employee_id
    WHERE t.office_id=? AND t.status='pending' ORDER BY t.priority, t.id`, officeId);
  for (const t of pending) {
    if (running >= concurrency) break;
    const deps = parseJSON(t.depends_on, []);
    if (deps.length) {
      const st = all(`SELECT status FROM tasks WHERE id IN (${deps.map(() => '?').join(',')})`, ...deps).map(r => r.status);
      if (st.some(s => s === 'failed' || s === 'cancelled')) {
        update('tasks', t.id, { status: 'failed', error: 'Una tarea de la que dependía no se completó', finished_at: now() });
        log(officeId, { task_id: t.id, goal_id: t.goal_id, kind: 'error', text: `"${t.title}" no puede hacerse: falló una tarea previa` });
        (t.parent_id ? checkParent(officeId, t.parent_id) : checkGoal(officeId, t.goal_id));
        continue;
      }
      if (!st.every(s => s === 'done')) continue;
    }
    if (t.emp_paused || busy.has(t.employee_id)) continue;
    // herramientas del empleado que el propietario quiere autorizar tarea a tarea
    const apprTools = parseJSON(t.emp_appr, []).filter(k => parseJSON(t.emp_tools, []).includes(k));
    const needsOk = t.requires_approval || (t.needs_tools && apprTools.length > 0);
    if (needsOk && !t.approved) {
      if (!t.requires_approval) t.description = `${t.description}\n\n(Usará: ${apprTools.map(k => TOOLS[k]?.label).join(', ')})`;
      update('tasks', t.id, { status: 'awaiting_approval' });
      const emp = get('SELECT name FROM employees WHERE id=?', t.employee_id);
      insert('approvals', { office_id: officeId, task_id: t.id, goal_id: t.goal_id, employee_id: t.employee_id, kind: 'task',
        title: `${emp?.name || 'Un empleado'} quiere empezar: ${t.title}`, detail: t.description });
      setEmp(t.employee_id, 'needs_approval', 'Esperando tu autorización');
      notify(officeId, { kind: 'approval', title: `${emp?.name || 'Un empleado'} necesita tu autorización`, text: t.title, employee_id: t.employee_id, goal_id: t.goal_id, task_id: t.id });
      log(officeId, { task_id: t.id, employee_id: t.employee_id, kind: 'approval', text: `Necesita tu aprobación: ${t.title}` });
      continue;
    }
    // si no hay ninguna IA disponible ahora (límite del plan), la tarea espera en vez de fallar
    const emp = get('SELECT tier, engine_pref, model_override FROM employees WHERE id=?', t.employee_id);
    const tier = emp?.tier && emp.tier !== 'auto' ? maxTier(emp.tier, t.importance === 'critical' ? 'critical' : 'low') : t.importance;
    if (!choose(officeId, { tier, needsTools: !!t.needs_tools, enginePref: emp?.engine_pref, modelOverride: emp?.model_override })) {
      const key = 'waiting_ai_' + t.id;
      if (!getSetting(officeId, key)) { setSetting(officeId, key, true); log(officeId, { task_id: t.id, employee_id: t.employee_id, kind: 'warning', text: `"${t.title}" espera: ninguna IA disponible ahora mismo (límite del plan o no instalada)` }); }
      continue;
    }
    busy.add(t.employee_id);
    running++;
    if (t.kind === 'dept' && !t.phase && t.importance === 'low') { update('tasks', t.id, { phase: 'solo' }); t.phase = 'solo'; log(officeId, { task_id: t.id, employee_id: t.employee_id, kind: 'plan', text: `Tarea sencilla: la hace el jefe directamente, sin repartir` }); }
    const job = t.kind === 'dept' && !t.phase ? runDelegation(officeId, t.id) : runTask(officeId, t.id);
    job.catch(e => {
      update('tasks', t.id, { status: 'failed', error: e.message, finished_at: now() });
      log(officeId, { task_id: t.id, kind: 'error', text: 'Error interno: ' + e.message });
    });
  }
}

// ---------- 3. Ejecutar una tarea ----------
async function runTask(officeId, taskId) {
  const t = get('SELECT * FROM tasks WHERE id=?', taskId);
  const emp = get('SELECT * FROM employees WHERE id=?', t.employee_id);
  const project = t.project_id ? get('SELECT * FROM projects WHERE id=?', t.project_id) : null;
  const goal = t.goal_id ? get('SELECT * FROM goals WHERE id=?', t.goal_id) : null;
  const cwd = workspaceFor(officeId, project);
  const ctrl = new AbortController();
  controllers.set(taskId, ctrl);
  update('tasks', taskId, { status: 'running', started_at: now(), attempts: t.attempts + 1, error: null });
  setEmp(emp.id, 'working', t.title);
  log(officeId, { employee_id: emp.id, task_id: taskId, goal_id: t.goal_id, kind: 'start', text: `${emp.name} empieza: ${t.title}` });

  const children = t.phase === 'consolidate' ? all(`SELECT c.title, c.result, c.status, c.error, c.review, e.name FROM tasks c LEFT JOIN employees e ON e.id=c.employee_id WHERE c.parent_id=? ORDER BY c.id`, taskId) : [];
  if (children.length) setEmp(emp.id, 'working', 'Uniendo el trabajo del equipo');
  const deps = parseJSON(t.depends_on, []);
  const depWork = deps.length ? all(`SELECT t.title, t.result, e.name FROM tasks t LEFT JOIN employees e ON e.id=t.employee_id WHERE t.id IN (${deps.map(() => '?').join(',')})`, ...deps) : [];
  for (const d of depWork) log(officeId, { employee_id: emp.id, task_id: taskId, kind: 'collab', text: `${emp.name} recibe el trabajo de ${d.name}: ${d.title}` });
  if (depWork.length) setEmp(emp.id, 'collaborating', 'Leyendo el trabajo de ' + depWork.map(d => d.name).join(', '));

  const prompt = [
    goal && `Contexto (lo que pidió el propietario, puede incluir cosas que hacen otros compañeros): ${goal.text}`,
    `# Tu tarea (haz SOLO esto, no lo que corresponde a otros): ${t.title}\n${t.description}`,
    t.expected && `Resultado esperado: ${t.expected}`,
    depWork.length && `# Trabajo previo de tus compañeros (úsalo)\n${depWork.map(d => `## ${d.name} — ${d.title}\n${(d.result || '').slice(0, 8000)}`).join('\n\n')}`,
    children.length && `# Trabajo de tu equipo\nEres el jefe de este departamento. Tu equipo ha terminado sus partes: revísalas, corrige o completa lo que haga falta y entrega a ELIOT UN resultado final completo y unido. Usa herramientas solo si de verdad necesitas comprobar algo. LO MÁS IMPORTANTE: tu respuesta final debe contener el entregable entero escrito (el texto del email, la tabla, el informe...), no una descripción de lo que has hecho.\n\n${children.map(c => `## ${c.name} — ${c.title} (${c.status})${c.review ? `\nRevisión: ${c.review}` : ''}\n${(c.result || c.error || '').slice(0, 9000)}`).join('\n\n')}`,
    t.feedback && t.result && `# Tu entrega anterior\n${t.result.slice(0, 10000)}`,
    t.feedback && `# Correcciones pedidas por el director tras el intento anterior\n${t.feedback}\n\nEntrega la versión COMPLETA corregida (todo lo pedido en la tarea, no solo la parte corregida).`,
    `Carpeta de trabajo: ${cwd}`,
    `IMPORTANTE: tu respuesta final debe contener el entregable completo (el texto, la tabla, el código o los datos), no solo un resumen, aunque también lo guardes en un archivo. ELIOT y tus compañeros solo verán lo que pongas en tu respuesta.`,
  ].filter(Boolean).join('\n\n');

  let lastLog = 0;
  let tier = emp.tier && emp.tier !== 'auto' ? maxTier(emp.tier, t.importance === 'critical' ? 'critical' : 'low') : t.importance;
  if (children.length && t.importance !== 'critical') tier = 'low';
  const res = await callAI(officeId, {
    emp, tier, needsTools: !!t.needs_tools, prompt, system: systemFor(officeId, emp, project), cwd, task: t, goalId: t.goal_id, signal: ctrl.signal, purpose: children.length ? 'unir' : 'trabajo',
    onEvent: ev => {
      if (ev.kind === 'tool') {
        setEmp(emp.id, 'working', `${ev.name}${ev.detail ? ': ' + ev.detail : ''}`);
        if (Date.now() - lastLog > 1500) { lastLog = Date.now(); log(officeId, { employee_id: emp.id, task_id: taskId, kind: 'tool', text: `${emp.name} · ${ev.name} ${ev.detail || ''}` }); }
      } else if (ev.kind === 'thinking') setEmp(emp.id, 'thinking', t.title);
    },
  });
  controllers.delete(taskId);
  const cur = get('SELECT status, attempts, max_attempts FROM tasks WHERE id=?', taskId);
  update('tasks', taskId, { engine: res.engine, model: res.model, cost_usd: (t.cost_usd || 0) + (res.cost_usd || 0) });
  if (cur.status === 'cancelled' || res.aborted) { setEmp(emp.id, emp.paused ? 'paused' : 'idle'); t.parent_id ? checkParent(officeId, t.parent_id) : checkGoal(officeId, t.goal_id); return; }

  if (!res.ok) {
    if (cur.attempts < cur.max_attempts) {
      const up = res.rateLimited ? null : escalate(officeId, t, 'el intento anterior falló');
      update('tasks', taskId, { status: 'pending', error: res.error, feedback: `El intento anterior falló con este error: ${res.error}`, ...(up ? { importance: up } : {}) });
      setEmp(emp.id, 'error', res.error?.slice(0, 80));
      log(officeId, { employee_id: emp.id, task_id: taskId, kind: 'error', text: `${emp.name} tuvo un error (se reintentará): ${res.error}` });
    } else {
      update('tasks', taskId, { status: 'failed', error: res.error, finished_at: now() });
      setEmp(emp.id, 'error', res.error?.slice(0, 80));
      log(officeId, { employee_id: emp.id, task_id: taskId, kind: 'error', text: `"${t.title}" ha fallado: ${res.error}` });
      notify(officeId, { kind: 'error', title: `${emp.name} no pudo terminar: ${t.title}`, text: res.error, employee_id: emp.id, goal_id: t.goal_id, task_id: taskId });
      t.parent_id ? checkParent(officeId, t.parent_id) : checkGoal(officeId, t.goal_id);
    }
    setTimeout(tick, 1000);
    return;
  }

  const files = [];
  update('tasks', taskId, { status: 'reviewing', result: res.text, files, outputs: mergeFiles(parseJSON(t.outputs, []), res.files || []) });
  setEmp(emp.id, 'idle');
  log(officeId, { employee_id: emp.id, task_id: taskId, kind: 'done', text: `${emp.name} entrega "${t.title}" (${res.reason})` });
  if (t.importance === 'low' && t.attempts === 0 && t.phase !== 'consolidate') {
    // tarea sencilla: no se gasta otra llamada en revisarla
    update('tasks', taskId, { status: 'done', review: 'Sin revisión (tarea sencilla)', finished_at: now() });
    if (!t.parent_id) notify(officeId, { kind: 'done', title: `${emp.name} ha terminado: ${t.title}`, text: (res.text || '').slice(0, 400), employee_id: emp.id, goal_id: t.goal_id, task_id: taskId });
    if (t.parent_id) checkParent(officeId, t.parent_id); else checkGoal(officeId, t.goal_id);
  } else await reviewTask(officeId, taskId);
  setTimeout(tick, 300);
}

// ---------- 4. Revisión del director ----------
async function reviewTask(officeId, taskId) {
  const t = get('SELECT * FROM tasks WHERE id=?', taskId);
  const parent = t.parent_id ? get('SELECT employee_id FROM tasks WHERE id=?', t.parent_id) : null;
  const dir = (parent && get('SELECT * FROM employees WHERE id=?', parent.employee_id)) || director(officeId);
  const emp = get('SELECT name FROM employees WHERE id=?', t.employee_id);
  setEmp(dir.id, 'reviewing', `Revisando a ${emp?.name}: ${t.title}`);
  const res = await callAI(officeId, { emp: { ...dir, tools: '[]', engine_pref: 'auto' }, tier: t.importance === 'critical' ? 'normal' : 'low', needsTools: false, purpose: 'revision',
    system: 'Eres el director de una oficina. Revisas entregables con criterio y sin ser quisquilloso. Responde solo JSON.',
    prompt: `Tarea encargada: ${t.title}\nInstrucciones: ${t.description}\nResultado esperado: ${t.expected || '-'}\n\nEntregable:\n"""\n${(t.result || '').slice(0, 12000)}\n"""\n\n¿Cumple lo pedido? Si le falta algo importante o tiene errores claros, recházalo explicando qué corregir.\nResponde SOLO: {"aprobado":true,"comentario":"una o dos frases"}`,
    task: t, goalId: t.goal_id });
  setEmp(dir.id, parent ? 'collaborating' : 'idle', parent ? 'Supervisando a su equipo' : null);
  const verdict = res.ok ? extractJSON(res.text) : null;
  const quiet = !!t.parent_id; // las subtareas no llenan la bandeja: avisa el jefe al entregar
  if (!verdict) {
    update('tasks', taskId, { status: 'done', review: 'Sin revisión automática (' + (res.error || 'respuesta no válida') + ')', finished_at: now() });
    if (!quiet) notify(officeId, { kind: 'done', title: `${emp?.name} ha terminado: ${t.title}`, text: (t.result || '').slice(0, 400), employee_id: t.employee_id, goal_id: t.goal_id, task_id: taskId });
    detectBlueprint(officeId, t.result, { taskId, goalId: t.goal_id, employeeId: t.employee_id });
  } else if (verdict.aprobado === false && t.attempts < t.max_attempts) {
    const up = escalate(officeId, t, 'la revisión pidió más calidad');
    update('tasks', taskId, { status: 'pending', review: verdict.comentario, feedback: verdict.comentario, ...(up ? { importance: up } : {}) });
    log(officeId, { employee_id: dir.id, task_id: taskId, kind: 'review', text: `${dir.name} pide correcciones a ${emp?.name}: ${verdict.comentario}` });
    return;
  } else {
    update('tasks', taskId, { status: 'done', review: (verdict.aprobado === false ? '⚠️ Aceptada con reservas: ' : '✅ ') + (verdict.comentario || ''), finished_at: now() });
    if (!quiet) detectBlueprint(officeId, t.result, { taskId, goalId: t.goal_id, employeeId: t.employee_id });
    log(officeId, { employee_id: dir.id, task_id: taskId, kind: 'review', text: `${dir.name} revisa "${t.title}": ${verdict.comentario || 'OK'}` });
    if (!quiet) notify(officeId, { kind: 'done', title: `${emp?.name} ha terminado: ${t.title}`, text: (t.result || '').slice(0, 400), employee_id: t.employee_id, goal_id: t.goal_id, task_id: taskId });
  }
  if (t.parent_id) checkParent(officeId, t.parent_id); else checkGoal(officeId, t.goal_id);
}

// Subir de modelo cuando lo barato no basta: Haiku → Sonnet → (solo si es crítico) Opus
function escalate(officeId, t, why) {
  const goal = t.goal_id ? get('SELECT importance FROM goals WHERE id=?', t.goal_id) : null;
  const next = t.importance === 'low' ? 'normal' : t.importance === 'normal' && (goal?.importance === 'critical' || t.attempts >= 2) ? 'critical' : null;
  if (!next) return null;
  const name = { normal: 'Sonnet', critical: 'Opus' }[next];
  log(officeId, { task_id: t.id, employee_id: t.employee_id, goal_id: t.goal_id, kind: 'review', text: `⬆️ "${t.title}" se repite con ${name} porque ${why}` });
  return next;
}

// ---------- 4b. Jefes de departamento: repartir y unir ----------
async function runDelegation(officeId, taskId) {
  const t = get('SELECT * FROM tasks WHERE id=?', taskId);
  const head = get('SELECT * FROM employees WHERE id=?', t.employee_id);
  const project = t.project_id ? get('SELECT * FROM projects WHERE id=?', t.project_id) : null;
  const goal = t.goal_id ? get('SELECT * FROM goals WHERE id=?', t.goal_id) : null;
  const dept = get('SELECT * FROM departments WHERE id=?', head.department_id);
  update('tasks', taskId, { status: 'running', started_at: now(), max_attempts: Math.max(3, t.max_attempts || 0) });
  setEmp(head.id, 'thinking', 'Repartiendo: ' + t.title);
  log(officeId, { employee_id: head.id, task_id: taskId, goal_id: t.goal_id, kind: 'start', text: `${head.name} (jefe de ${dept?.name}) recibe: ${t.title}` });
  const team = all('SELECT * FROM employees WHERE office_id=? AND department_id=? AND is_head=0 AND is_director=0 AND is_temp<2', officeId, head.department_id);
  const load = id => get("SELECT COUNT(*) n FROM tasks WHERE employee_id=? AND status IN ('pending','running','reviewing')", id).n;
  const maxSub = getSetting(officeId, 'max_subtasks', 4), maxTemps = getSetting(officeId, 'max_temps_dept', 2);
  const deps = parseJSON(t.depends_on, []);
  const depWork = deps.length ? all(`SELECT t.title, t.result, e.name FROM tasks t LEFT JOIN employees e ON e.id=t.employee_id WHERE t.id IN (${deps.map(() => '?').join(',')})`, ...deps) : [];
  const prompt = `Eres ${head.name}, jefe del departamento de ${dept?.name}. ELIOT (el jefe general) te encarga:

# ${t.title}
${t.description}
${t.expected ? 'Resultado esperado: ' + t.expected : ''}
${goal ? 'Contexto (lo que pidió el propietario; otras partes las hacen otros departamentos, tú solo lo tuyo): ' + goal.text : ''}
${depWork.length ? `\nTrabajo previo de otros departamentos que debéis usar:\n${depWork.map(d => `## ${d.name} — ${d.title}\n${(d.result || '').slice(0, 4000)}`).join('\n\n')}` : ''}

Tu equipo:
${team.map(m => `- id ${m.id}: ${m.name}, ${m.role}. ${m.specialty || ''}. Herramientas: ${parseJSON(m.tools, []).join(', ')}${m.paused ? ' [EN PAUSA]' : ''} · tareas en cola: ${load(m.id)}`).join('\n') || '- (nadie todavía)'}

Decide cuánta gente hace falta DE VERDAD (cada persona gasta). Si se puede hacer en un paso por una sola persona (un texto, un post, una imagen, una búsqueda sencilla), pon "lo_hago_yo": true o asígnala a UNA persona. Reparte entre varias solo si son partes grandes e independientes. Contrata ayudantes temporales solo si tu equipo está ocupado o no sabe hacerlo ("temporal" con un perfil: ${Object.keys(TEMP_PROFILES).join(', ')}; máximo ${maxTemps}). Si es tan pequeño que lo haces tú en un paso, pon "lo_hago_yo": true.
Reglas: máximo ${maxSub} subtareas; instrucciones claras y completas; si una parte necesita otra, usa "depende_de". "importancia" decide el modelo: usa "low" (barato) por defecto y "normal" solo si la parte exige razonamiento complejo, código difícil o un texto largo de mucha calidad. Si la tarea es pequeña, mejor "lo_hago_yo" o una sola subtarea: cada persona extra gasta.

Responde SOLO JSON:
{"lo_hago_yo":false,"resumen":"","subtareas":[{"ref":"s1","titulo":"","descripcion":"","empleado_id":0,"temporal":"","nombre_temporal":"","depende_de":[],"importancia":"normal","necesita_herramientas":true,"resultado_esperado":""}]}`;
  const res = await callAI(officeId, { emp: { ...head, tools: '[]' }, tier: t.importance === 'critical' ? 'normal' : 'low', needsTools: false, prompt, purpose: 'reparto',
    system: systemFor(officeId, head, project), cwd: workspaceFor(officeId, project), task: t, goalId: t.goal_id, projectId: t.project_id });
  if (get('SELECT status FROM tasks WHERE id=?', taskId).status === 'cancelled') { setEmp(head.id, 'idle'); return; }
  const plan = res.ok ? extractJSON(res.text) : null;
  const subs = (plan?.subtareas || []).filter(x => x && (x.titulo || x.descripcion)).slice(0, maxSub);
  if (!plan || plan.lo_hago_yo || !subs.length) {
    update('tasks', taskId, { status: 'pending', phase: 'solo' });
    log(officeId, { employee_id: head.id, task_id: taskId, kind: 'plan', text: `${head.name} se encarga personalmente de "${t.title}"${res.ok ? '' : ' (no pudo repartir: ' + res.error + ')'}` });
    setEmp(head.id, 'idle'); setTimeout(tick, 200); return;
  }
  const teamIds = new Set(team.map(m => m.id));
  const refToId = {}, names = [];
  let temps = 0;
  for (const st of subs) {
    let empId = teamIds.has(Number(st.empleado_id)) ? Number(st.empleado_id) : null;
    if (!empId && st.temporal && temps < maxTemps) { empId = hireTemp(officeId, t.goal_id, st.temporal, st.nombre_temporal, head.department_id); temps++; }
    if (!empId) empId = [...team].filter(m => !m.paused).sort((a, b) => load(a.id) - load(b.id))[0]?.id || head.id;
    const importance = ['low', 'normal', 'critical'].includes(st.importancia) ? st.importancia : 'normal';
    refToId[st.ref] = insert('tasks', { office_id: officeId, goal_id: t.goal_id, project_id: t.project_id, parent_id: taskId, kind: 'work', ref: st.ref,
      title: String(st.titulo || 'Parte del trabajo').slice(0, 200), description: st.descripcion || st.titulo || '', expected: st.resultado_esperado || '',
      employee_id: empId, importance: t.importance === 'critical' ? maxTier(importance, 'normal') : importance, needs_tools: st.necesita_herramientas !== false, status: 'pending' });
    names.push(get('SELECT name FROM employees WHERE id=?', empId)?.name);
  }
  for (const st of subs) { const d = (st.depende_de || []).map(r => refToId[r]).filter(Boolean); if (d.length) update('tasks', refToId[st.ref], { depends_on: d }); }
  update('tasks', taskId, { status: 'delegated', engine: res.engine, model: res.model, cost_usd: (t.cost_usd || 0) + (res.cost_usd || 0) });
  setEmp(head.id, 'collaborating', 'Supervisando a ' + [...new Set(names)].join(', '));
  log(officeId, { employee_id: head.id, task_id: taskId, goal_id: t.goal_id, kind: 'plan', text: `${head.name} reparte "${t.title}" entre ${[...new Set(names)].join(', ')}${temps ? ` (contrata ${temps} ayudante/s)` : ''}` });
  tick();
}

// Cuando el equipo termina, el jefe une el trabajo y se lo entrega a ELIOT
function checkParent(officeId, parentId) {
  const p = get('SELECT * FROM tasks WHERE id=?', parentId);
  if (!p || p.status !== 'delegated') return;
  const kids = all('SELECT status FROM tasks WHERE parent_id=?', parentId);
  if (kids.some(k => !['done', 'failed', 'cancelled'].includes(k.status))) return;
  if (kids.every(k => k.status === 'cancelled')) { update('tasks', parentId, { status: 'cancelled', finished_at: now() }); return checkGoal(officeId, p.goal_id); }
  update('tasks', parentId, { status: 'pending', phase: 'consolidate' });
  const head = get('SELECT name FROM employees WHERE id=?', p.employee_id);
  log(officeId, { employee_id: p.employee_id, task_id: parentId, kind: 'collab', text: `El equipo de ${head?.name} ha terminado. ${head?.name} une el trabajo para ELIOT.` });
  setTimeout(tick, 200);
}

// ---------- Elliot Manager: detectar oficinas diseñadas ----------
export function detectBlueprint(officeId, text, { taskId = null, goalId = null, employeeId = null } = {}) {
  if (!text || !/empleados/.test(text)) return null;
  const blocks = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map(m => m[1]);
  for (const b of blocks) {
    let obj; try { obj = JSON.parse(b); } catch { continue; }
    const bp = parseBlueprint(obj);
    if (!bp) continue;
    const id = insert('blueprints', { office_id: officeId, task_id: taskId, name: bp.nombre, client: bp.cliente, json: JSON.stringify(bp) });
    insert('approvals', { office_id: officeId, task_id: taskId, goal_id: goalId, employee_id: employeeId, kind: 'blueprint',
      title: `Álex ha diseñado: ${bp.nombre}`, detail: `${bp.empleados.length} empleados en ${bp.departamentos.length} departamentos${bp.presupuesto?.instalacion_eur ? ` · instalación ${bp.presupuesto.instalacion_eur} € · ${bp.presupuesto.mensual_eur || 0} €/mes` : ''}. ¿Crear la oficina? |bp:${id}` });
    log(officeId, { employee_id: employeeId, task_id: taskId, kind: 'approval', text: `🏢 Nueva oficina diseñada lista para crear: ${bp.nombre}` });
    notify(officeId, { kind: 'blueprint', title: `Álex ha diseñado: ${bp.nombre}`, text: 'Puedes crearla con un clic o descargar el archivo para el cliente', employee_id: employeeId, goal_id: goalId, task_id: taskId });
    return id;
  }
  return null;
}

// ---------- 5b. Documento para humanos (lo que va en el PDF) ----------
const docJobs = new Map();
export function ensureDoc(officeId, goalId) {
  const g = get('SELECT * FROM goals WHERE id=?', goalId);
  if (!g || g.doc || !['done', 'failed'].includes(g.status)) return Promise.resolve(g?.doc || null);
  if (docJobs.has(goalId)) return docJobs.get(goalId);
  const job = writeDoc(officeId, goalId).finally(() => docJobs.delete(goalId));
  docJobs.set(goalId, job);
  return job;
}
async function writeDoc(officeId, goalId) {
  const g = get('SELECT * FROM goals WHERE id=?', goalId);
  const tasks = all('SELECT title, result, status FROM tasks WHERE goal_id=? AND parent_id IS NULL ORDER BY id', goalId);
  const material = tasks.length
    ? tasks.filter(t => t.result).map(t => `## ${t.title}\n${t.result.slice(0, 14000)}`).join('\n\n')
    : (g.report || '');
  const dir = director(officeId);
  const res = await callAI(officeId, { emp: { ...dir, tools: '[]' }, tier: 'normal', needsTools: false, goalId, purpose: 'documento',
    system: 'Eres un editor que convierte trabajo de investigación en documentos claros, bonitos y fáciles de entender para una persona de negocio. Escribes en español natural.',
    prompt: `El propietario pidió:
«${g.text}»

Este es el trabajo que ha hecho el equipo:
${material.slice(0, 24000)}



Convierte esto en un DOCUMENTO para leer y entender, como el que entregaría una buena consultora.
- Solo la información útil: lo que se ha investigado, descubierto, propuesto o creado. Ordénalo por temas con títulos claros (sin numerarlos).
- NO menciones costes, modelos de IA, comandos, herramientas, archivos, carpetas, revisiones internas, intentos, ni quién del equipo hizo qué. Nada del proceso interno.
- Explica con frases sencillas. Usa tablas en markdown cuando compares cosas, y listas cuando ayuden.
- Si algo es una suposición o no está confirmado, dilo con naturalidad ("no consta", "aproximado").
- Si el trabajo incluye un texto final (un email, un guion, un post…), inclúyelo completo en su propia sección.
- No inventes nada que no esté en el material.

Responde SOLO con JSON:
{"titulo":"título corto y claro","subtitulo":"una frase que explica de qué va","en_resumen":["3 a 5 ideas clave, una frase cada una"],"secciones":[{"titulo":"","texto":"markdown"}],"recomendaciones":["..."],"siguientes_pasos":["..."],"fuentes":[{"nombre":"","url":""}]}` });
  let doc = res.ok ? extractJSON(res.text) : null;
  if (!doc || !Array.isArray(doc.secciones)) doc = { titulo: g.text.slice(0, 90), subtitulo: '', en_resumen: [], secciones: [{ titulo: 'Resultado', texto: g.report || material }], recomendaciones: [], siguientes_pasos: [], fuentes: [] };
  update('goals', goalId, { doc: JSON.stringify(doc) });
  return JSON.stringify(doc);
}

// ---------- 5. Informe final ----------
function checkGoal(officeId, goalId) {
  if (!goalId) return;
  const goal = get('SELECT * FROM goals WHERE id=?', goalId);
  if (!goal || !['running'].includes(goal.status)) return;
  const tasks = all('SELECT status FROM tasks WHERE goal_id=? AND parent_id IS NULL', goalId);
  if (!tasks.length || tasks.some(t => !['done', 'failed', 'cancelled'].includes(t.status))) return;
  if (!goal.needs_report) return finishQuick(officeId, goalId);
  update('goals', goalId, { status: 'reporting' });
  reportGoal(officeId, goalId).catch(e => log(officeId, { goal_id: goalId, kind: 'error', text: 'Error en informe: ' + e.message }));
}

// Cierre sin informe: resumen breve sin gastar IA
function finishQuick(officeId, goalId) {
  const goal = get('SELECT * FROM goals WHERE id=?', goalId);
  const dir = director(officeId);
  const tasks = all(`SELECT t.*, e.name AS emp FROM tasks t LEFT JOIN employees e ON e.id=t.employee_id WHERE t.goal_id=? AND t.parent_id IS NULL ORDER BY t.id`, goalId);
  const failed = tasks.filter(t => t.status !== 'done');
  const files = [...new Set(all('SELECT outputs FROM tasks WHERE goal_id=?', goalId).flatMap(t => parseJSON(t.outputs, [])))];
  const clip = (x, n) => { x = String(x || '').trim(); return x.length > n ? x.slice(0, n).replace(/\s+\S*$/, '') + '…' : x; };
  const text = [
    failed.length ? `Terminado con ${failed.length} problema(s).` : 'Hecho.',
    ...tasks.map(t => `**${t.title}** (${t.emp})${t.status === 'done' ? '' : ' — ' + (t.error || 'no se completó')}\n${clip(t.result, tasks.length > 1 ? 700 : 1600)}`),
    files.length ? `Archivos: ${files.map(f => path.basename(f)).join(', ')}` : '',
  ].filter(Boolean).join('\n\n');
  update('goals', goalId, { status: failed.length && failed.length === tasks.length ? 'failed' : 'done', report: text, finished_at: now() });
  insert('messages', { office_id: officeId, employee_id: dir.id, goal_id: goalId, role: 'employee', text });
  retireTemps(officeId, goalId);
  log(officeId, { goal_id: goalId, employee_id: dir.id, kind: 'report', text: `Encargo terminado: ${goal.text.slice(0, 100)}` });
  notify(officeId, { kind: 'done', title: failed.length ? 'Encargo terminado (con problemas)' : 'Encargo terminado', text: goal.text, employee_id: dir.id, goal_id: goalId });
}

async function reportGoal(officeId, goalId) {
  const goal = get('SELECT * FROM goals WHERE id=?', goalId);
  const dir = director(officeId);
  const tasks = all('SELECT status FROM tasks WHERE goal_id=? AND parent_id IS NULL', goalId);
  setEmp(dir.id, 'thinking', 'Preparando el informe');
  // Una sola llamada: el documento del PDF. El resumen del chat sale de él, sin gastar otra vez.
  update('goals', goalId, { doc: null });
  await writeDoc(officeId, goalId).catch(() => null);
  const doc = parseJSON(get('SELECT doc FROM goals WHERE id=?', goalId).doc, null);
  const failed = tasks.some(t => t.status === 'failed');
  const report = doc ? [
    `**${doc.titulo || goal.text}**`,
    doc.subtitulo || '',
    (doc.en_resumen || []).length ? (doc.en_resumen || []).map(x => '- ' + x).join('\n') : '',
    (doc.recomendaciones || []).length ? '**Recomendaciones**\n' + doc.recomendaciones.map(x => '- ' + x).join('\n') : '',
    (doc.siguientes_pasos || []).length ? '**Siguientes pasos**\n' + doc.siguientes_pasos.map(x => '- ' + x).join('\n') : '',
  ].filter(Boolean).join('\n\n') : 'Terminado. El informe no se pudo redactar; tienes el trabajo de cada uno en "Ver detalle".';
  update('goals', goalId, { status: failed ? 'failed' : 'done', report, finished_at: now() });
  const pdf = await makePDF(goalId).catch(() => null);
  insert('messages', { office_id: officeId, employee_id: dir.id, goal_id: goalId, role: 'employee', text: `${report}\n\n📄 [Abrir el informe en PDF](${pdfLink(goalId)})${pdf ? '' : ' (sin Chrome/Edge se abre la versión web, que puedes guardar como PDF)'}` });
  retireTemps(officeId, goalId);
  setEmp(dir.id, 'idle');
  log(officeId, { goal_id: goalId, employee_id: dir.id, kind: 'report', text: `Informe listo: ${goal.text.slice(0, 100)}` });
  notify(officeId, { kind: 'report', title: failed ? 'Informe listo (con problemas)' : 'Informe listo', text: doc?.titulo || goal.text, employee_id: dir.id, goal_id: goalId });
}

// ---------- 6. Chat directo con un empleado ----------
export async function chat(officeId, employeeId, text, projectId = null) {
  const emp = get('SELECT * FROM employees WHERE id=?', employeeId);
  if (chatControllers.has(employeeId)) throw new Error(`${emp.name} todavía está respondiendo`);
  const project = projectId ? get('SELECT * FROM projects WHERE id=?', projectId) : null;
  insert('messages', { office_id: officeId, employee_id: employeeId, role: 'owner', text, project_id: projectId });
  const pkey = projectId || 0;
  const sess = get('SELECT session_id FROM chat_sessions WHERE employee_id=? AND project_key=?', employeeId, pkey)?.session_id || null;
  changed();
  const ctrl = new AbortController();
  chatControllers.set(employeeId, ctrl);
  const prevStatus = emp.status;
  setEmp(employeeId, 'thinking', 'Hablando contigo');
  const history = all(`SELECT role, text FROM messages WHERE employee_id=? AND goal_id IS NULL AND ${projectId ? 'project_id=?' : 'project_id IS NULL'} ORDER BY id DESC LIMIT 12`, ...[employeeId, ...(projectId ? [projectId] : [])]).reverse();
  const needsTools = parseJSON(emp.tools, []).length > 0;
  try {
    const res = await callAI(officeId, { emp, tier: emp.tier === 'auto' ? 'normal' : emp.tier, needsTools, purpose: 'chat',
      system: systemFor(officeId, emp, project) + '\n\nAhora estás hablando directamente con el propietario en tu despacho. Sé conversacional y breve.',
      prompt: sess ? text : `Conversación reciente:\n${history.slice(0, -1).map(m => `${m.role === 'owner' ? 'Propietario' : emp.name}: ${m.text}`).join('\n')}\n\nPropietario: ${text}`,
      resume: sess, cwd: workspaceFor(officeId, project), projectId, signal: ctrl.signal,
      onEvent: ev => { if (ev.kind === 'tool') setEmp(employeeId, 'working', `${ev.name}${ev.detail ? ': ' + ev.detail : ''}`); } });
    if (res.session_id && res.engine === 'claude') run('INSERT INTO chat_sessions (employee_id, project_key, session_id) VALUES (?,?,?) ON CONFLICT(employee_id, project_key) DO UPDATE SET session_id=excluded.session_id', employeeId, pkey, res.session_id);
    const reply = res.ok ? res.text : `⚠️ No he podido responder: ${res.error}`;
    insert('messages', { office_id: officeId, employee_id: employeeId, role: 'employee', text: reply, files: res.files || [], project_id: projectId });
    if (res.ok) detectBlueprint(officeId, reply, { employeeId });
    notify(officeId, { kind: res.ok ? 'chat' : 'error', title: res.ok ? `${emp.name} te ha respondido` : `${emp.name} no pudo responderte`, text: reply, employee_id: employeeId });
    if (!res.ok && sess) run('DELETE FROM chat_sessions WHERE employee_id=? AND project_key=?', employeeId, pkey);
    return { reply, engine: res.engine, model: res.model };
  } finally {
    chatControllers.delete(employeeId);
    const fresh = get('SELECT status, paused FROM employees WHERE id=?', employeeId);
    setEmp(employeeId, fresh.paused ? 'paused' : (prevStatus === 'needs_approval' ? 'needs_approval' : 'idle'));
    setTimeout(tick, 200);
  }
}

// ---------- 7. Control: aprobar, parar, pausar ----------
export function decideApproval(officeId, approvalId, approve, note = '') {
  const a = get('SELECT * FROM approvals WHERE id=? AND office_id=?', approvalId, officeId);
  if (!a) throw new Error('Aprobación no encontrada');
  update('approvals', approvalId, { status: approve ? 'approved' : 'rejected', decided_at: now() });
  if (a.kind === 'task' && a.task_id) {
    if (approve) update('tasks', a.task_id, { approved: 1, status: 'pending' });
    else { update('tasks', a.task_id, { status: 'cancelled', error: 'Rechazada por el propietario' + (note ? ': ' + note : ''), finished_at: now() }); }
    const t = get('SELECT employee_id, goal_id, parent_id, title FROM tasks WHERE id=?', a.task_id);
    setEmp(t.employee_id, 'idle');
    log(officeId, { task_id: a.task_id, kind: 'approval', text: `${approve ? 'Aprobada' : 'Rechazada'}: ${t.title}` });
    if (!approve) (t.parent_id ? checkParent(officeId, t.parent_id) : checkGoal(officeId, t.goal_id));
  }
  if (a.kind === 'report') {
    if (note) createGoal(officeId, { text: `Correcciones al informe "${get('SELECT text FROM goals WHERE id=?', a.goal_id)?.text}": ${note}`, project_id: get('SELECT project_id FROM goals WHERE id=?', a.goal_id)?.project_id });
    const pend = get("SELECT COUNT(*) n FROM approvals WHERE office_id=? AND employee_id=? AND status='pending'", officeId, a.employee_id).n;
    if (!pend) setEmp(a.employee_id, 'idle');
  }
  tick();
}

export function cancelTask(officeId, taskId) {
  const t = get('SELECT * FROM tasks WHERE id=? AND office_id=?', taskId, officeId);
  if (!t) return;
  update('tasks', taskId, { status: 'cancelled', error: 'Detenida por el propietario', finished_at: now() });
  controllers.get(taskId)?.abort();
  for (const c of all("SELECT id FROM tasks WHERE parent_id=? AND status NOT IN ('done','failed','cancelled')", taskId)) cancelTask(officeId, c.id);
  setEmp(t.employee_id, 'idle');
  log(officeId, { task_id: taskId, employee_id: t.employee_id, kind: 'stop', text: `Tarea detenida: ${t.title}` });
  (t.parent_id ? checkParent(officeId, t.parent_id) : checkGoal(officeId, t.goal_id));
}

export function retryTask(officeId, taskId) {
  const old = get('SELECT kind FROM tasks WHERE id=?', taskId);
  if (old?.kind === 'dept') run("UPDATE tasks SET status='cancelled' WHERE parent_id=? AND status NOT IN ('done','failed','cancelled')", taskId);
  update('tasks', taskId, { status: 'pending', attempts: 0, error: null, finished_at: null, ...(old?.kind === 'dept' ? { phase: null } : {}) });
  const t = get('SELECT goal_id FROM tasks WHERE id=?', taskId);
  if (t.goal_id) update('goals', t.goal_id, { status: 'running' });
  tick();
}

export function cancelGoal(officeId, goalId) {
  for (const t of all("SELECT id FROM tasks WHERE goal_id=? AND status NOT IN ('done','failed','cancelled')", goalId)) cancelTask(officeId, t.id);
  update('goals', goalId, { status: 'cancelled', finished_at: now() });
  retireTemps(officeId, goalId);
  run("UPDATE approvals SET status='cancelled', decided_at=? WHERE goal_id=? AND status='pending'", now(), goalId);
  setEmp(director(officeId)?.id, 'idle');
  changed();
}

export function stopEmployee(officeId, employeeId) {
  for (const t of all("SELECT id FROM tasks WHERE employee_id=? AND status='running'", employeeId)) cancelTask(officeId, t.id);
  chatControllers.get(employeeId)?.abort();
}

export function setPaused(officeId, employeeId, paused) {
  update('employees', employeeId, { paused: paused ? 1 : 0 });
  if (paused) stopEmployee(officeId, employeeId);
  setEmp(employeeId, paused ? 'paused' : 'idle');
  tick();
}

export function emergencyStop(officeId, on) {
  setSetting(officeId, 'emergency_stop', !!on);
  if (on) {
    for (const t of all("SELECT id FROM tasks WHERE office_id=? AND status IN ('running','reviewing')", officeId)) {
      controllers.get(t.id)?.abort();
      update('tasks', t.id, { status: 'pending' });
    }
    for (const [, c] of chatControllers) c.abort();
    run("UPDATE employees SET status='offline', status_detail='Oficina detenida' WHERE office_id=?", officeId);
    log(officeId, { kind: 'stop', text: '🛑 Parada de emergencia: toda la actividad detenida' });
  } else {
    run("UPDATE employees SET status=CASE WHEN paused=1 THEN 'paused' ELSE 'idle' END, status_detail=NULL WHERE office_id=?", officeId);
    log(officeId, { kind: 'info', text: '▶️ Oficina reanudada' });
    tick();
  }
  changed();
}

// ---------- 8. Automatizaciones ----------
export function nextRun(a, from = new Date()) {
  const d = new Date(from);
  if (a.schedule_kind === 'every') return new Date(d.getTime() + Math.max(5, a.every_minutes || 60) * 60000).toISOString();
  const [h, m] = String(a.at_time || '09:00').split(':').map(Number);
  const n = new Date(d); n.setHours(h, m || 0, 0, 0);
  if (a.schedule_kind === 'weekly') {
    const wd = Number(a.weekday ?? 1);
    let add = (wd - n.getDay() + 7) % 7;
    if (add === 0 && n <= d) add = 7;
    n.setDate(n.getDate() + add);
    return n.toISOString();
  }
  if (n <= d) n.setDate(n.getDate() + 1);
  return n.toISOString();
}

function automationTick() {
  const due = all("SELECT * FROM automations WHERE enabled=1 AND next_run IS NOT NULL AND next_run <= ?", now());
  for (const a of due) {
    update('automations', a.id, { last_run: now(), next_run: nextRun(a) });
    if (getSetting(a.office_id, 'emergency_stop', false)) continue;
    const emp = a.employee_id ? get('SELECT * FROM employees WHERE id=?', a.employee_id) : null;
    log(a.office_id, { kind: 'automation', text: `⏰ Automatización: ${a.name}` });
    if (!emp || emp.is_director) {
      const title = '⏰ ' + a.name;
      const th = get('SELECT id FROM threads WHERE office_id=? AND title=?', a.office_id, title)?.id || newThread(a.office_id, { project_id: a.project_id, title });
      createGoal(a.office_id, { text: a.prompt, project_id: a.project_id, source: 'automation', thread_id: th });
    }
    else {
      insert('tasks', { office_id: a.office_id, project_id: a.project_id, title: a.name, description: a.prompt, employee_id: emp.id, importance: 'low', needs_tools: true, status: 'pending' });
      tick();
    }
  }
}

// ---------- arranque ----------
export function recover() {
  run("UPDATE approvals SET status='cancelled' WHERE status='pending' AND goal_id IN (SELECT id FROM goals WHERE status IN ('cancelled','done','failed')) AND kind='question'");
  const n = run("UPDATE tasks SET status='pending' WHERE status IN ('running','reviewing')").changes;
  run("UPDATE employees SET status=CASE WHEN paused=1 THEN 'paused' ELSE 'idle' END, status_detail=NULL WHERE status NOT IN ('needs_approval')");
  for (const g of all("SELECT id, office_id FROM goals WHERE status IN ('planning','reporting')")) {
    const st = get('SELECT status FROM goals WHERE id=?', g.id).status;
    if (st === 'planning') planGoal(g.office_id, g.id).catch(() => {});
    else { update('goals', g.id, { status: 'running' }); checkGoal(g.office_id, g.id); }
  }
  run("UPDATE employees SET status='idle', status_detail=NULL WHERE status='needs_approval' AND id NOT IN (SELECT employee_id FROM approvals WHERE status='pending' AND employee_id IS NOT NULL)");
  for (const a of all('SELECT * FROM automations WHERE enabled=1 AND next_run IS NULL')) update('automations', a.id, { next_run: nextRun(a) });
  if (n) console.log(`  ${n} tarea(s) interrumpidas vuelven a la cola`);
}

export function start() {
  recover();
  setInterval(tick, 2500).unref();
  setInterval(automationTick, 30000).unref();
  automationTick();
}
