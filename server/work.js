// Motor de trabajo de ELIOT: planificación del director, cola de tareas, ejecución,
// revisión, informes, chat directo y automatizaciones. Todo lo que se ve en la oficina sale de aquí.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { all, get, run, insert, update, getSetting, setSetting, parseJSON } from './db.js';
import { emit, changed, log, notify } from './bus.js';
import { engines, choose, TIER_LABEL } from './engines/index.js';
import { TOOLS, ALWAYS_DENY, TEMP_PROFILES, parseBlueprint } from './seed.js';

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
  return { tools: [...claudeTools], allow: [...allow], deny: ALWAYS_DENY, keys };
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
async function callAI(officeId, { emp, tier, needsTools, prompt, system, cwd, task, goalId, projectId, signal, onEvent, resume, addDirs }) {
  const exclude = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    const pick = choose(officeId, { tier, needsTools, enginePref: emp?.engine_pref, modelOverride: emp?.model_override, exclude });
    if (!pick) return { ok: false, error: needsTools
      ? 'No hay ninguna IA con herramientas disponible (instala/inicia sesión en Claude Code o Codex, o espera a que se renueve el límite de tu plan).'
      : 'No hay ninguna IA disponible en este ordenador.' };
    const t = toolsFor(emp || { tools: '[]' });
    const timeoutMs = getSetting(officeId, 'task_timeout_min', 20) * 60000;
    const res = await engines[pick.engine].run({
      prompt, system, model: pick.model, cwd, signal, onEvent, timeoutMs,
      tools: needsTools ? t.tools : [], allow: needsTools ? t.allow : [], deny: t.deny,
      resume: pick.engine === 'claude' ? resume : null, addDirs,
    });
    res.engine = pick.engine; res.model = res.model || pick.model || 'por defecto'; res.reason = pick.reason;
    if (res.tokens_in || res.tokens_out || res.cost_usd) {
      insert('usage', { office_id: officeId, employee_id: emp?.id ?? null, task_id: task?.id ?? null, project_id: projectId ?? task?.project_id ?? null,
        engine: pick.engine, model: res.model, billing: res.billing || 'subscription', cost_usd: res.cost_usd || 0,
        tokens_in: res.tokens_in || 0, tokens_out: res.tokens_out || 0 });
    }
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
export function roots(officeId) {
  const def = ['Desktop', 'Escritorio', 'Documents', 'Documentos'].map(n => path.join(os.homedir(), n)).filter(d => fs.existsSync(d));
  return getSetting(officeId, 'roots', def).filter(d => fs.existsSync(d));
}
function officeContext(officeId, project) {
  const projects = all('SELECT * FROM projects WHERE office_id=? ORDER BY id', officeId);
  const active = all("SELECT t.title, t.status, e.name FROM tasks t LEFT JOIN employees e ON e.id=t.employee_id WHERE t.office_id=? AND t.status NOT IN ('done','failed','cancelled') LIMIT 15", officeId);
  return [
    `Proyectos de la oficina (${projects.length}):`,
    projects.length ? projects.map(p => `- "${p.name}"${p.folder ? ` — carpeta: ${p.folder}` : ''}${p.description ? ` — ${p.description}` : ''}${p.folder ? `\n  Contenido: ${listDir(p.folder)}` : ''}`).join('\n') : '- (ninguno todavía)',
    `\nCarpetas del ordenador a las que tienes acceso de lectura: ${roots(officeId).map(r => `${r} (contiene: ${listDir(r, 60)})`).join('\n')}`,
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
function hireTemp(officeId, goalId, profileKey, name) {
  const prof = TEMP_PROFILES[profileKey] || TEMP_PROFILES.asistente;
  const dept = get("SELECT id FROM departments WHERE office_id=? AND key='apoyo'", officeId)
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

// ---------- 1. El jefe recibe un mensaje ----------
export async function createGoal(officeId, { text, project_id = null, importance = 'normal', source = 'owner' }) {
  const goalId = insert('goals', { office_id: officeId, project_id, text, importance, source, status: 'planning' });
  insert('messages', { office_id: officeId, employee_id: director(officeId)?.id, goal_id: goalId, role: 'owner', text });
  log(officeId, { goal_id: goalId, kind: 'goal', text: `Le dices a ELIOT: ${text.slice(0, 200)}` });
  planGoal(officeId, goalId).catch(e => log(officeId, { goal_id: goalId, kind: 'error', text: 'Error planificando: ' + e.message }));
  return goalId;
}

export async function planGoal(officeId, goalId) {
  const goal = get('SELECT * FROM goals WHERE id=?', goalId);
  const dir = director(officeId);
  const project = goal.project_id ? get('SELECT * FROM projects WHERE id=?', goal.project_id) : null;
  const staff = all(`SELECT e.id, e.name, e.role, e.specialty, e.functions, e.tools, e.paused, e.is_temp, d.name AS dept FROM employees e
    LEFT JOIN departments d ON d.id=e.department_id WHERE e.office_id=? AND e.is_director=0 AND e.is_temp<2`, officeId);
  const maxTasks = getSetting(officeId, 'max_tasks_per_goal', 8);
  const maxTemps = getSetting(officeId, 'max_temps', 3);
  const history = all('SELECT role, text FROM messages WHERE goal_id=? ORDER BY id', goalId).map(m => `${m.role === 'owner' ? 'Propietario' : 'ELIOT'}: ${m.text}`).join('\n');
  const recent = all("SELECT text, report FROM goals WHERE office_id=? AND id<? AND status IN ('done','failed') ORDER BY id DESC LIMIT 3", officeId, goalId);

  const asked = all("SELECT COUNT(*) n FROM approvals WHERE goal_id=? AND kind='question'", goalId)[0].n;
  setEmp(dir.id, 'thinking', 'Pensando: ' + goal.text.slice(0, 60));
  const prompt = `Eres ELIOT, el jefe de esta oficina. El propietario solo habla contigo y tú diriges todo. Te ha escrito:

"""${goal.text}"""
${history.split('\n').length > 1 ? `\nConversación previa sobre esto:\n${history}\n` : ''}${recent.length ? `\nÚltimas cosas que te pidió (por contexto):\n${recent.map(r => `- ${r.text.slice(0, 150)}`).join('\n')}\n` : ''}
${officeContext(officeId, project)}

Tu equipo fijo y ayudantes activos (no te incluyas):
${staff.map(s => `- id ${s.id}: ${s.name}, ${s.role} (${s.dept}). ${s.specialty}. Herramientas: ${parseJSON(s.tools, []).join(', ')}${s.paused ? ' [EN PAUSA]' : ''}`).join('\n')}

Puedes contratar AYUDANTES TEMPORALES (subagentes) cuando un trabajo no encaje con nadie del equipo o para hacer cosas en paralelo (máximo ${maxTemps} por mensaje). Perfiles: ${Object.entries(TEMP_PROFILES).map(([k, v]) => `"${k}" (${v.specialty})`).join(', ')}. Por ejemplo, para hacer o modificar una web contrata un "desarrollador".

Decide qué hacer:
A) Si es una pregunta, un saludo o algo que puedes contestar tú (con la información de arriba o leyendo archivos), contesta en "respuesta" y deja "tareas" vacío.
B) Si es trabajo, crea tareas. El propietario puede pedir VARIAS cosas en un mismo mensaje ("investiga X y mientras hazme Y"): crea tareas para todas y, si no dependen unas de otras, NO pongas "depende_de" para que se hagan A LA VEZ.
- Cada tarea: "empleado_id" de alguien del equipo, o "temporal" con el perfil del ayudante a contratar (y "nombre_temporal", un nombre de pila).
- "proyecto": el nombre EXACTO de un proyecto de la lista si la tarea es sobre él. Si hay que crear algo nuevo (una web nueva, por ejemplo), pon "nuevo_proyecto" con un nombre corto y se creará su carpeta.
- Máximo ${maxTasks} tareas. Una sola si basta.
- "importancia": "low" para cosas simples, "normal" para la mayoría, "critical" SOLO si un error sería caro (dinero, producción, decisiones importantes). Decide qué modelo se usa y cuánto cuesta.
- "necesita_herramientas": true si debe buscar en internet o leer/crear archivos.
- "requiere_aprobacion": true si implica publicar, contactar a terceros, gastar dinero o tocar algo en producción.
- En "respuesta" puedes además decirle al propietario en una frase cómo lo has repartido.
C) Puedes ESPECIALIZAR o reconfigurar a tu equipo si el propietario lo pide (o si claramente ayuda): usa "actualizar_empleados" con el id y los campos que cambian ("especialidad", "funciones", "instrucciones", "objetivos", "cargo"). Escríbelos completos y concretos para su sector. Se aplican de verdad y quedan registrados.
D) Pregunta ("preguntas", máximo 2) solo si falta algo imprescindible.${asked ? ' Ya preguntaste antes: NO vuelvas a preguntar; avanza con suposiciones razonables y dilas.' : ' Prefiere avanzar con suposiciones razonables (y decirlas).'}

Responde SOLO con JSON:
{"respuesta":"","resumen":"","preguntas":[],"actualizar_empleados":[{"empleado_id":0,"cargo":"","especialidad":"","funciones":"","instrucciones":"","objetivos":""}],"tareas":[{"ref":"t1","titulo":"","descripcion":"instrucciones claras y completas","empleado_id":0,"temporal":"","nombre_temporal":"","proyecto":"","nuevo_proyecto":"","depende_de":[],"importancia":"normal","necesita_herramientas":true,"requiere_aprobacion":false,"resultado_esperado":""}]}`;

  const readable = [...new Set([...all('SELECT folder FROM projects WHERE office_id=? AND folder IS NOT NULL', officeId).map(r => r.folder), ...roots(officeId)])].filter(d => fs.existsSync(d));
  const cwd = project?.folder && fs.existsSync(project.folder) ? project.folder : (readable[0] || workspaceFor(officeId, null));
  const res = await callAI(officeId, { emp: { ...dir, tools: JSON.stringify(['leer']) }, tier: maxTier('normal', goal.importance), needsTools: readable.length > 0,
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
  const updated = applyEmployeeUpdates(officeId, goalId, plan.actualizar_empleados, staff);
  if (updated.length) plan.respuesta = `${plan.respuesta || ''}\n\n✅ He actualizado la ficha de: ${updated.join(', ')}.`.trim();
  if (plan.respuesta && !tasks.length) {
    update('goals', goalId, { status: 'done', plan: JSON.stringify(plan), report: plan.respuesta, finished_at: now() });
    insert('messages', { office_id: officeId, employee_id: dir.id, goal_id: goalId, role: 'employee', text: plan.respuesta });
    log(officeId, { goal_id: goalId, employee_id: dir.id, kind: 'plan', text: 'ELIOT te ha respondido' });
    notify(officeId, { kind: 'reply', title: 'ELIOT te ha respondido', text: plan.respuesta, employee_id: dir.id, goal_id: goalId });
    return;
  }
  update('goals', goalId, { plan: JSON.stringify(plan) });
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
  const fallback = staff.find(s => !s.is_temp)?.id;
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
    refToId[t.ref] = insert('tasks', { office_id: officeId, goal_id: goalId, project_id: proj?.id ?? null, ref: t.ref,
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
    text: `${plan.respuesta || plan.resumen || 'Entendido, me pongo.'}\n\n${who.join('\n')}${(plan.preguntas || []).length ? '\n\nDudas que convendría aclarar: ' + plan.preguntas.join(' / ') : ''}` });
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
        checkGoal(officeId, t.goal_id);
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
    runTask(officeId, t.id).catch(e => {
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

  const deps = parseJSON(t.depends_on, []);
  const depWork = deps.length ? all(`SELECT t.title, t.result, e.name FROM tasks t LEFT JOIN employees e ON e.id=t.employee_id WHERE t.id IN (${deps.map(() => '?').join(',')})`, ...deps) : [];
  for (const d of depWork) log(officeId, { employee_id: emp.id, task_id: taskId, kind: 'collab', text: `${emp.name} recibe el trabajo de ${d.name}: ${d.title}` });
  if (depWork.length) setEmp(emp.id, 'collaborating', 'Leyendo el trabajo de ' + depWork.map(d => d.name).join(', '));

  const prompt = [
    goal && `Encargo general del propietario: ${goal.text}`,
    `# Tu tarea: ${t.title}\n${t.description}`,
    t.expected && `Resultado esperado: ${t.expected}`,
    depWork.length && `# Trabajo previo de tus compañeros (úsalo)\n${depWork.map(d => `## ${d.name} — ${d.title}\n${(d.result || '').slice(0, 8000)}`).join('\n\n')}`,
    t.feedback && t.result && `# Tu entrega anterior\n${t.result.slice(0, 10000)}`,
    t.feedback && `# Correcciones pedidas por el director tras el intento anterior\n${t.feedback}\n\nEntrega la versión COMPLETA corregida (todo lo pedido en la tarea, no solo la parte corregida).`,
    `Carpeta de trabajo: ${cwd}`,
    `IMPORTANTE: tu respuesta final debe contener el entregable completo (el texto, la tabla, el código o los datos), no solo un resumen, aunque también lo guardes en un archivo. ELIOT y tus compañeros solo verán lo que pongas en tu respuesta.`,
  ].filter(Boolean).join('\n\n');

  let lastLog = 0;
  const tier = emp.tier && emp.tier !== 'auto' ? maxTier(emp.tier, t.importance === 'critical' ? 'critical' : 'low') : t.importance;
  const res = await callAI(officeId, {
    emp, tier, needsTools: !!t.needs_tools, prompt, system: systemFor(officeId, emp, project), cwd, task: t, goalId: t.goal_id, signal: ctrl.signal,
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
  if (cur.status === 'cancelled' || res.aborted) { setEmp(emp.id, emp.paused ? 'paused' : 'idle'); checkGoal(officeId, t.goal_id); return; }

  if (!res.ok) {
    if (cur.attempts < cur.max_attempts) {
      update('tasks', taskId, { status: 'pending', error: res.error, feedback: `El intento anterior falló con este error: ${res.error}` });
      setEmp(emp.id, 'error', res.error?.slice(0, 80));
      log(officeId, { employee_id: emp.id, task_id: taskId, kind: 'error', text: `${emp.name} tuvo un error (se reintentará): ${res.error}` });
    } else {
      update('tasks', taskId, { status: 'failed', error: res.error, finished_at: now() });
      setEmp(emp.id, 'error', res.error?.slice(0, 80));
      log(officeId, { employee_id: emp.id, task_id: taskId, kind: 'error', text: `"${t.title}" ha fallado: ${res.error}` });
      notify(officeId, { kind: 'error', title: `${emp.name} no pudo terminar: ${t.title}`, text: res.error, employee_id: emp.id, goal_id: t.goal_id, task_id: taskId });
      checkGoal(officeId, t.goal_id);
    }
    setTimeout(tick, 1000);
    return;
  }

  // Guardar el entregable como archivo real
  const files = [];
  try {
    const outDir = path.join(cwd, 'ELIOT-entregables', `${t.goal_id || 'sueltas'}-${slug(goal?.text || 'tareas').slice(0, 30)}`);
    fs.mkdirSync(outDir, { recursive: true });
    const f = path.join(outDir, `${t.ref || t.id}-${slug(t.title)}.md`);
    fs.writeFileSync(f, `# ${t.title}\n\n_Hecho por ${emp.name} · ${res.engine} ${res.model} · ${new Date().toLocaleString('es-ES')}_\n\n${res.text}\n`);
    files.push(f);
  } catch (e) { log(officeId, { task_id: taskId, kind: 'warning', text: 'No se pudo guardar el archivo: ' + e.message }); }

  update('tasks', taskId, { status: 'reviewing', result: res.text, files });
  setEmp(emp.id, 'idle');
  log(officeId, { employee_id: emp.id, task_id: taskId, kind: 'done', text: `${emp.name} entrega "${t.title}" (${res.reason})` });
  await reviewTask(officeId, taskId);
  setTimeout(tick, 300);
}

// ---------- 4. Revisión del director ----------
async function reviewTask(officeId, taskId) {
  const t = get('SELECT * FROM tasks WHERE id=?', taskId);
  const dir = director(officeId);
  const emp = get('SELECT name FROM employees WHERE id=?', t.employee_id);
  setEmp(dir.id, 'reviewing', `Revisando a ${emp?.name}: ${t.title}`);
  const res = await callAI(officeId, { emp: { ...dir, tools: '[]', engine_pref: 'auto' }, tier: t.importance === 'critical' ? 'normal' : 'low', needsTools: false,
    system: 'Eres el director de una oficina. Revisas entregables con criterio y sin ser quisquilloso. Responde solo JSON.',
    prompt: `Tarea encargada: ${t.title}\nInstrucciones: ${t.description}\nResultado esperado: ${t.expected || '-'}\n\nEntregable:\n"""\n${(t.result || '').slice(0, 12000)}\n"""\n\n¿Cumple lo pedido? Si le falta algo importante o tiene errores claros, recházalo explicando qué corregir.\nResponde SOLO: {"aprobado":true,"comentario":"una o dos frases"}`,
    task: t, goalId: t.goal_id });
  setEmp(dir.id, 'idle');
  const verdict = res.ok ? extractJSON(res.text) : null;
  if (!verdict) {
    update('tasks', taskId, { status: 'done', review: 'Sin revisión automática (' + (res.error || 'respuesta no válida') + ')', finished_at: now() });
    notify(officeId, { kind: 'done', title: `${emp?.name} ha terminado: ${t.title}`, text: (t.result || '').slice(0, 400), employee_id: t.employee_id, goal_id: t.goal_id, task_id: taskId });
    detectBlueprint(officeId, t.result, { taskId, goalId: t.goal_id, employeeId: t.employee_id });
  } else if (verdict.aprobado === false && t.attempts < t.max_attempts) {
    update('tasks', taskId, { status: 'pending', review: verdict.comentario, feedback: verdict.comentario });
    log(officeId, { employee_id: dir.id, task_id: taskId, kind: 'review', text: `ELIOT pide correcciones a ${emp?.name}: ${verdict.comentario}` });
    return;
  } else {
    update('tasks', taskId, { status: 'done', review: (verdict.aprobado === false ? '⚠️ Aceptada con reservas: ' : '✅ ') + (verdict.comentario || ''), finished_at: now() });
    detectBlueprint(officeId, t.result, { taskId, goalId: t.goal_id, employeeId: t.employee_id });
    log(officeId, { employee_id: dir.id, task_id: taskId, kind: 'review', text: `ELIOT revisa "${t.title}": ${verdict.comentario || 'OK'}` });
    notify(officeId, { kind: 'done', title: `${emp?.name} ha terminado: ${t.title}`, text: (t.result || '').slice(0, 400), employee_id: t.employee_id, goal_id: t.goal_id, task_id: taskId });
  }
  checkGoal(officeId, t.goal_id);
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

// ---------- 5. Informe final ----------
function checkGoal(officeId, goalId) {
  if (!goalId) return;
  const goal = get('SELECT * FROM goals WHERE id=?', goalId);
  if (!goal || !['running'].includes(goal.status)) return;
  const tasks = all('SELECT status FROM tasks WHERE goal_id=?', goalId);
  if (!tasks.length || tasks.some(t => !['done', 'failed', 'cancelled'].includes(t.status))) return;
  update('goals', goalId, { status: 'reporting' });
  reportGoal(officeId, goalId).catch(e => log(officeId, { goal_id: goalId, kind: 'error', text: 'Error en informe: ' + e.message }));
}

async function reportGoal(officeId, goalId) {
  const goal = get('SELECT * FROM goals WHERE id=?', goalId);
  const dir = director(officeId);
  const tasks = all(`SELECT t.*, e.name AS emp FROM tasks t LEFT JOIN employees e ON e.id=t.employee_id WHERE t.goal_id=? ORDER BY t.id`, goalId);
  const cost = tasks.reduce((s, t) => s + (t.cost_usd || 0), 0);
  setEmp(dir.id, 'thinking', 'Preparando el informe final');
  const res = await callAI(officeId, { emp: { ...dir, tools: '[]' }, tier: goal.importance === 'critical' ? 'critical' : 'normal', needsTools: false,
    system: systemFor(officeId, dir, null),
    prompt: `Prepara el informe final para el propietario sobre este encargo: "${goal.text}"

Trabajo realizado:
${tasks.map(t => `## ${t.title} — ${t.emp} — estado: ${t.status}${t.review ? ' — revisión: ' + t.review : ''}${t.error ? ' — error: ' + t.error : ''}
Archivos: ${parseJSON(t.files, []).join(', ') || 'ninguno'}
${(t.result || '').slice(0, 5000)}`).join('\n\n')}

Escribe en markdown, claro y sin relleno, con estas secciones:
## Resultado
(la propuesta o conclusión final, integrando el trabajo de todos: esto es lo más importante)
## Qué se ha hecho y quién
## Archivos generados
## Problemas encontrados
## Pendiente / próximos pasos
## ¿Necesita tu aprobación?
No inventes nada que no esté en el trabajo realizado.`, goalId });
  const header = `_Coste equivalente registrado: ${cost.toFixed(3)} $ · ${tasks.length} tareas_\n\n`;
  const report = res.ok ? header + res.text : header + 'No se pudo generar el informe automático (' + res.error + '). Resultados:\n\n' + tasks.map(t => `### ${t.title} (${t.emp}, ${t.status})\n${t.result || t.error || ''}`).join('\n\n');
  const failed = tasks.some(t => t.status === 'failed');
  update('goals', goalId, { status: failed ? 'failed' : 'done', report, finished_at: now() });
  insert('messages', { office_id: officeId, employee_id: dir.id, goal_id: goalId, role: 'employee', text: `📋 Informe listo: ${goal.text.slice(0, 80)}` });
  insert('approvals', { office_id: officeId, goal_id: goalId, employee_id: dir.id, kind: 'report', title: `Informe para revisar: ${goal.text.slice(0, 80)}`, detail: '' });
  try {
    const project = goal.project_id ? get('SELECT * FROM projects WHERE id=?', goal.project_id) : null;
    const outDir = path.join(workspaceFor(officeId, project), 'ELIOT-entregables', `${goalId}-${slug(goal.text).slice(0, 30)}`);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, '00-INFORME.md'), `# Informe: ${goal.text}\n\n${report}\n`);
  } catch {}
  retireTemps(officeId, goalId);
  setEmp(dir.id, 'needs_approval', 'Tiene un informe para ti');
  log(officeId, { goal_id: goalId, employee_id: dir.id, kind: 'report', text: `Informe final listo: ${goal.text.slice(0, 100)}` });
  notify(officeId, { kind: 'report', title: failed ? 'Informe listo (con problemas)' : 'Informe listo', text: goal.text, employee_id: dir.id, goal_id: goalId });
}

// ---------- 6. Chat directo con un empleado ----------
export async function chat(officeId, employeeId, text, projectId = null) {
  const emp = get('SELECT * FROM employees WHERE id=?', employeeId);
  if (chatControllers.has(employeeId)) throw new Error(`${emp.name} todavía está respondiendo`);
  const project = projectId ? get('SELECT * FROM projects WHERE id=?', projectId) : null;
  insert('messages', { office_id: officeId, employee_id: employeeId, role: 'owner', text });
  changed();
  const ctrl = new AbortController();
  chatControllers.set(employeeId, ctrl);
  const prevStatus = emp.status;
  setEmp(employeeId, 'thinking', 'Hablando contigo');
  const history = all('SELECT role, text FROM messages WHERE employee_id=? AND goal_id IS NULL ORDER BY id DESC LIMIT 12', employeeId).reverse();
  const needsTools = parseJSON(emp.tools, []).length > 0;
  try {
    const res = await callAI(officeId, { emp, tier: emp.tier === 'auto' ? 'normal' : emp.tier, needsTools,
      system: systemFor(officeId, emp, project) + '\n\nAhora estás hablando directamente con el propietario en tu despacho. Sé conversacional y breve.',
      prompt: emp.session_id ? text : `Conversación reciente:\n${history.slice(0, -1).map(m => `${m.role === 'owner' ? 'Propietario' : emp.name}: ${m.text}`).join('\n')}\n\nPropietario: ${text}`,
      resume: emp.session_id, cwd: workspaceFor(officeId, project), projectId, signal: ctrl.signal,
      onEvent: ev => { if (ev.kind === 'tool') setEmp(employeeId, 'working', `${ev.name}${ev.detail ? ': ' + ev.detail : ''}`); } });
    if (res.session_id && res.engine === 'claude') update('employees', employeeId, { session_id: res.session_id });
    const reply = res.ok ? res.text : `⚠️ No he podido responder: ${res.error}`;
    insert('messages', { office_id: officeId, employee_id: employeeId, role: 'employee', text: reply });
    if (res.ok) detectBlueprint(officeId, reply, { employeeId });
    notify(officeId, { kind: res.ok ? 'chat' : 'error', title: res.ok ? `${emp.name} te ha respondido` : `${emp.name} no pudo responderte`, text: reply, employee_id: employeeId });
    if (!res.ok && emp.session_id) update('employees', employeeId, { session_id: null });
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
    const t = get('SELECT employee_id, goal_id, title FROM tasks WHERE id=?', a.task_id);
    setEmp(t.employee_id, 'idle');
    log(officeId, { task_id: a.task_id, kind: 'approval', text: `${approve ? 'Aprobada' : 'Rechazada'}: ${t.title}` });
    if (!approve) checkGoal(officeId, t.goal_id);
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
  setEmp(t.employee_id, 'idle');
  log(officeId, { task_id: taskId, employee_id: t.employee_id, kind: 'stop', text: `Tarea detenida: ${t.title}` });
  checkGoal(officeId, t.goal_id);
}

export function retryTask(officeId, taskId) {
  update('tasks', taskId, { status: 'pending', attempts: 0, error: null, finished_at: null });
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
    if (!emp || emp.is_director) createGoal(a.office_id, { text: a.prompt, project_id: a.project_id, source: 'automation' });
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
