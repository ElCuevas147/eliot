// Plantilla inicial de oficina (departamentos + empleados) y permisos de herramientas.
import { insert, setSetting, run, all, get } from './db.js';
import { DEFAULT_ROUTING } from './engines/index.js';

// Herramientas que se pueden autorizar a un empleado (nombres en lenguaje llano).
export const TOOLS = {
  leer:     { label: 'Leer archivos del proyecto', claude: ['Read', 'Glob', 'Grep'], allow: [] },
  escribir: { label: 'Crear y editar archivos del proyecto', claude: ['Write', 'Edit'], allow: ['Edit(./**)', 'Write(./**)'] },
  web:      { label: 'Buscar y leer páginas web', claude: ['WebSearch', 'WebFetch'], allow: ['WebSearch', 'WebFetch'] },
  terminal: { label: 'Ejecutar comandos de desarrollo', claude: ['Bash'],
    allow: ['Bash(npm *)', 'Bash(npx *)', 'Bash(node *)', 'Bash(pnpm *)', 'Bash(python *)', 'Bash(python3 *)', 'Bash(git status*)', 'Bash(git diff*)', 'Bash(git log*)', 'Bash(git add*)', 'Bash(git commit*)', 'Bash(ls*)', 'Bash(dir*)', 'Bash(cat *)', 'Bash(mkdir *)'] },
  sistema:  { label: 'Control total del ordenador (cualquier comando y archivo)', claude: ['Bash', 'Read', 'Write', 'Edit', 'Glob', 'Grep'],
    allow: ['Bash', 'Read(//**)', 'Edit(//**)', 'Write(//**)'] },
};
// Con control total solo se bloquea lo catastrófico.
export const CATASTROPHIC_DENY = ['Bash(sudo *)', 'Bash(rm -rf /)', 'Bash(rm -rf /*)', 'Bash(rm -rf ~)', 'Bash(rm -rf ~/)', 'Bash(rm -rf ~/*)', 'Bash(rm -rf $HOME*)', 'Bash(mkfs*)', 'Bash(diskutil erase*)', 'Bash(dd if=*)', 'Bash(shutdown*)', 'Bash(reboot*)', 'Bash(halt*)', 'Bash(git push --force*)', 'Bash(git push -f*)', 'Bash(format *)'];
export const HEAD_TOOLS = ['leer', 'escribir', 'web', 'terminal', 'sistema'];
// Siempre prohibido sin pasar por el propietario.
export const ALWAYS_DENY = ['Bash(rm *)', 'Bash(rmdir *)', 'Bash(del *)', 'Bash(git push*)', 'Bash(git reset --hard*)', 'Bash(curl *)', 'Bash(wget *)', 'Bash(sudo *)', 'Bash(npm publish*)', 'Bash(vercel *)', 'Bash(ssh *)', 'Bash(scp *)'];

// Integraciones externas: no se simulan. Quedan "pendientes" hasta que se conecten.
export const INTEGRATIONS = [
  { key: 'email', label: 'Enviar correos', state: 'pendiente', note: 'Necesita conectar una cuenta de correo. Siempre pedirá aprobación.' },
  { key: 'social', label: 'Publicar en redes sociales', state: 'pendiente', note: 'Necesita conectar las cuentas. Siempre pedirá aprobación.' },
  { key: 'images', label: 'Generar imágenes', state: 'pendiente', note: 'Necesita un servicio de imágenes (local o de pago, con tu autorización).' },
  { key: 'sheets', label: 'Hojas de cálculo en la nube', state: 'pendiente', note: 'Los empleados ya pueden crear CSV/Excel en la carpeta del proyecto.' },
  { key: 'payments', label: 'Pagos y compras', state: 'bloqueado', note: 'ELIOT nunca compra ni contrata nada por sí mismo.' },
];

const DEPARTMENTS = [
  { key: 'direccion', name: 'Dirección', color: '#d4a017', description: 'ELIOT, director general.' },
  { key: 'investigacion', name: 'Investigación y análisis', color: '#3b82f6', description: 'Mercados, competencia, tendencias y documentación.' },
  { key: 'desarrollo', name: 'Desarrollo y tecnología', color: '#10b981', description: 'Webs, apps, herramientas y sistemas.' },
  { key: 'marketing', name: 'Marketing y ventas', color: '#ef4444', description: 'Estrategia, campañas, propuestas comerciales y captación.' },
  { key: 'creativo', name: 'Diseño y audiovisual', color: '#a855f7', description: 'Conceptos visuales, guiones, vídeo y contenido.' },
  { key: 'administracion', name: 'Administración y finanzas', color: '#f59e0b', description: 'Documentos, presupuestos, costes y rentabilidad.' },
  { key: 'proyectos', name: 'Proyectos y calidad', color: '#14b8a6', description: 'Plazos, entregables, revisión y calidad.' },
  { key: 'oficinas', name: 'Creación de oficinas', color: '#ec4899', description: 'Elliot Manager: diseña oficinas de IA para otras empresas.' },
];

const T = (...k) => k;

// Plantilla recomendada: un jefe + 4 empleados fijos + sala para ayudantes temporales.
const DEPARTMENTS_JEFE = [
  { key: 'direccion', name: 'Dirección', color: '#d4a017', description: 'ELIOT, el jefe. Es con quien hablas.' },
  { key: 'marketing', name: 'Diseño y marketing', color: '#a855f7', description: 'Marca, diseño, webs (concepto), campañas y contenido.' },
  { key: 'ventas', name: 'Ventas', color: '#ef4444', description: 'Propuestas, presupuestos, mensajes comerciales y seguimiento.' },
  { key: 'investigacion', name: 'Investigación comercial', color: '#3b82f6', description: 'Mercado, competencia, clientes potenciales y precios.' },
  { key: 'oficinas', name: 'Creación de oficinas', color: '#ec4899', description: 'Diseña oficinas de IA como esta para venderlas a clientes.' },
  { key: 'apoyo', name: 'Equipo temporal', color: '#64748b', description: 'Ayudantes que ELIOT contrata para un trabajo concreto y se van al terminar.' },
];
const EMPLOYEES_JEFE = [
  { dept: 'direccion', is_director: 1, name: 'ELIOT', role: 'Jefe', specialty: 'Dirigir la oficina y todos los proyectos',
    personality: 'Claro, resolutivo y cercano. Contesta directo y delega el trabajo.',
    functions: 'Es el único con quien habla el propietario. Entiende lo que pide (aunque pida varias cosas a la vez), lo reparte entre su equipo y ayudantes temporales, supervisa y entrega resultados.',
    tools: ['leer', 'escribir', 'web', 'terminal', 'sistema'], tier: 'normal', color: '#d4a017' },
  { dept: 'marketing', name: 'Valeria', role: 'Diseño y marketing', specialty: 'Marca, diseño web, campañas y redes',
    personality: 'Creativa, visual y práctica.',
    functions: 'Crea conceptos de marca, diseños y estructuras de webs, textos de marketing, campañas, calendarios de contenido y briefs para redes.',
    tools: T('leer', 'escribir', 'web'), tier: 'auto', color: '#a855f7' },
  { dept: 'ventas', name: 'Carla', role: 'Comercial de ventas', specialty: 'Propuestas, presupuestos y cierre',
    personality: 'Cercana, persuasiva y orientada a resultados, sin exagerar.',
    functions: 'Prepara propuestas comerciales, presupuestos, emails y mensajes de venta, guiones de llamada, seguimiento de clientes y argumentarios.',
    tools: T('leer', 'escribir', 'web'), tier: 'auto', color: '#ef4444' },
  { dept: 'investigacion', name: 'Lucía', role: 'Investigación comercial', specialty: 'Mercado, competencia y clientes potenciales',
    personality: 'Rigurosa: cita fuentes y separa datos de suposiciones.',
    functions: 'Investiga mercados, competidores, precios, proveedores y listas de clientes potenciales. Entrega informes y tablas con fuentes.',
    tools: T('leer', 'escribir', 'web'), tier: 'auto', color: '#3b82f6' },
  { dept: 'oficinas', name: 'Álex', role: 'Creador de oficinas IA', specialty: 'Oficinas de IA a medida para clientes (Elliot Manager)',
    personality: 'Consultor: escucha, entiende el negocio y propone soluciones concretas.',
    functions: 'Analiza la empresa de un cliente y lo que necesita, diseña su oficina (jefe, empleados, funciones, permisos, herramientas), prepara la propuesta, el presupuesto y el plan de implantación.',
    tools: T('leer', 'escribir', 'web'), tier: 'auto', color: '#ec4899', alex: true },
];

// Equipo de cada departamento (2 agentes bajo el jefe).
export const TEAM_PRESETS = {
  marketing: [
    { name: 'Nora', role: 'Diseñadora gráfica y web', specialty: 'Identidad visual, maquetas, banners y diseño de webs', tools: ['leer', 'escribir', 'web'], color: '#c084fc' },
    { name: 'Leo', role: 'Creador de contenido', specialty: 'Redes sociales, copys, calendarios y guiones cortos', tools: ['leer', 'escribir', 'web'], color: '#d8b4fe' },
  ],
  ventas: [
    { name: 'Diego', role: 'Prospección y redacción comercial', specialty: 'Emails, mensajes, guiones de llamada y listas de contactos', tools: ['leer', 'escribir', 'web'], color: '#f87171' },
    { name: 'Paula', role: 'Presupuestos y seguimiento', specialty: 'Presupuestos, propuestas, CRM y seguimiento de clientes', tools: ['leer', 'escribir', 'web'], color: '#fca5a5' },
  ],
  investigacion: [
    { name: 'Hugo', role: 'Analista de datos', specialty: 'Tablas, comparativas, números y conclusiones', tools: ['leer', 'escribir', 'web'], color: '#60a5fa' },
    { name: 'Irene', role: 'Investigadora de mercado', specialty: 'Competencia, clientes potenciales y fuentes', tools: ['leer', 'escribir', 'web'], color: '#93c5fd' },
  ],
  oficinas: [
    { name: 'Sara', role: 'Consultora de procesos', specialty: 'Analizar negocios de clientes y diseñar sus puestos', tools: ['leer', 'escribir', 'web'], color: '#f472b6' },
    { name: 'Marco', role: 'Técnico de implantación', specialty: 'Instalar y configurar oficinas, scripts y pruebas', tools: ['leer', 'escribir', 'web', 'terminal'], color: '#f9a8d4' },
  ],
};
const NAME_POOL = ['Martina', 'Pablo', 'Sofía', 'Javier', 'Elena', 'Andrés', 'Clara', 'Rubén', 'Alba', 'Gonzalo', 'Noelia', 'Iván', 'Marta', 'Adrián', 'Laura', 'Sergio', 'Carmen', 'Óscar', 'Lidia', 'Raúl', 'Beatriz', 'Tomás', 'Celia', 'Bruno'];

// Garantiza 1 jefe + al menos 2 agentes en cada departamento (sin borrar a nadie).
export function ensureTeams(officeId, minTeam = 2) {
  const used = new Set(all('SELECT name FROM employees WHERE office_id=?', officeId).map(e => e.name));
  const freeName = () => NAME_POOL.find(n => !used.has(n)) || `Agente ${used.size + 1}`;
  const changes = [];
  for (const d of all("SELECT * FROM departments WHERE office_id=? AND key NOT IN ('direccion','apoyo') ORDER BY sort, id", officeId)) {
    const emps = all('SELECT * FROM employees WHERE office_id=? AND department_id=? AND is_director=0 AND is_temp=0 ORDER BY id', officeId, d.id);
    let head = emps.find(e => e.is_head);
    if (!head && emps.length) { head = emps[0]; }
    if (!head) {
      const name = freeName(); used.add(name);
      const id = insert('employees', { office_id: officeId, department_id: d.id, name, role: `Jefe de ${d.name}`, specialty: d.description || d.name, functions: `Dirige el departamento de ${d.name}: reparte el trabajo entre su equipo, lo revisa y entrega el resultado a ELIOT.`, tools: HEAD_TOOLS, approval_tools: [], tier: 'auto', color: d.color, is_head: 1, instructions: '', objectives: '' });
      head = { id, name }; changes.push(`${name} (nuevo jefe de ${d.name})`);
    }
    run('UPDATE employees SET is_head=CASE WHEN id=? THEN 1 ELSE 0 END WHERE office_id=? AND department_id=? AND is_temp=0', head.id, officeId, d.id);
    run('UPDATE employees SET tools=?, approval_tools=? WHERE id=?', JSON.stringify(HEAD_TOOLS), '[]', head.id);
    const cur = get('SELECT role FROM employees WHERE id=?', head.id);
    if (cur && !/jef/i.test(cur.role || '')) run('UPDATE employees SET role=? WHERE id=?', `Jefe de ${d.name}`, head.id);
    let team = emps.filter(e => e.id !== head.id).length;
    const presets = [...(TEAM_PRESETS[d.key] || [])].filter(p => !used.has(p.name));
    while (team < minTeam) {
      const p = presets.shift() || { name: freeName(), role: `Agente de ${d.name}`, specialty: d.description || d.name, tools: ['leer', 'escribir', 'web'], color: d.color };
      used.add(p.name);
      insert('employees', { office_id: officeId, department_id: d.id, name: p.name, role: p.role, specialty: p.specialty, personality: 'Trabajador, concreto y colaborativo.',
        functions: `${p.specialty}. Trabaja bajo la dirección del jefe de ${d.name}.`, tools: p.tools, approval_tools: [], tier: 'auto', color: p.color || d.color, instructions: '', objectives: '' });
      changes.push(`${p.name} (${d.name})`); team++;
    }
  }
  return changes;
}

// Perfiles de ayudantes temporales que ELIOT puede contratar.
export const TEMP_PROFILES = {
  desarrollador: { role: 'Desarrollador web (temporal)', specialty: 'Webs y apps: HTML, CSS, JavaScript, React, WordPress', tools: ['leer', 'escribir', 'web', 'terminal'], color: '#10b981' },
  redactor: { role: 'Redactor (temporal)', specialty: 'Textos, artículos y contenidos', tools: ['leer', 'escribir', 'web'], color: '#94a3b8' },
  analista: { role: 'Analista (temporal)', specialty: 'Datos, números y comparativas', tools: ['leer', 'escribir'], color: '#60a5fa' },
  investigador: { role: 'Investigador (temporal)', specialty: 'Búsquedas y documentación', tools: ['leer', 'escribir', 'web'], color: '#38bdf8' },
  disenador: { role: 'Diseñador (temporal)', specialty: 'Diseño visual y maquetación', tools: ['leer', 'escribir', 'web'], color: '#c084fc' },
  asistente: { role: 'Asistente (temporal)', specialty: 'Tareas generales', tools: ['leer', 'escribir', 'web'], color: '#9ca3af' },
};

// ---------- Elliot Manager: oficinas diseñadas por Álex ----------
export const BLUEPRINT_EXAMPLE = {
  tipo: 'eliot-oficina', version: 1,
  nombre: 'Oficina de Restaurante Ejemplo', cliente: 'Restaurante Ejemplo', sector: 'Hostelería', descripcion: 'Para qué sirve esta oficina',
  jefe: { nombre: 'ELIOT', personalidad: '', funciones: '' },
  departamentos: [{ nombre: 'Marketing', color: '#a855f7', descripcion: '' }],
  empleados: [{ nombre: 'Sofía', cargo: 'Community manager', departamento: 'Marketing', especialidad: '', personalidad: '', funciones: '', instrucciones: '', objetivos: '', herramientas: ['leer', 'escribir', 'web'], color: '#a855f7' }],
  proyectos: [{ nombre: 'Redes sociales', descripcion: '' }],
  instrucciones_generales: 'Reglas propias del cliente',
  presupuesto: { instalacion_eur: 0, mensual_eur: 0, notas: '' },
};
export const ALEX_INSTRUCTIONS = `Cuando diseñes una oficina para un cliente, además de la explicación y el presupuesto, incluye SIEMPRE al final de tu respuesta el diseño en un bloque de código que empiece por \`\`\`json con exactamente este formato (en español, sin comentarios):
${JSON.stringify(BLUEPRINT_EXAMPLE, null, 2)}
Reglas del diseño: en cada departamento, el PRIMER empleado es el jefe de departamento y debe haber al menos 2 empleados más a su cargo; funciones reales y sin redundancias; herramientas posibles: "leer", "escribir", "web", "terminal" (terminal solo para perfiles técnicos); cada empleado en uno de los departamentos definidos. Con ese bloque, el propietario podrá crear la oficina con un clic y entregársela al cliente.`;

const HEX = /^#[0-9a-f]{6}$/i;
const txt = (v, n = 2000) => String(v ?? '').slice(0, n);
export function parseBlueprint(obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (!Array.isArray(obj.empleados) || !obj.empleados.length || !Array.isArray(obj.departamentos)) return null;
  const palette = ['#a855f7', '#ef4444', '#3b82f6', '#10b981', '#f59e0b', '#14b8a6', '#ec4899', '#60a5fa'];
  const depts = obj.departamentos.slice(0, 10).map((d, i) => ({ nombre: txt(d.nombre || `Departamento ${i + 1}`, 60), color: HEX.test(d.color) ? d.color : palette[i % palette.length], descripcion: txt(d.descripcion, 300) }));
  const names = new Set(depts.map(d => d.nombre));
  const emps = obj.empleados.slice(0, 20).map((e, i) => {
    let dep = txt(e.departamento, 60);
    if (!names.has(dep)) { depts.push({ nombre: dep || 'General', color: palette[depts.length % palette.length], descripcion: '' }); names.add(dep || 'General'); dep = dep || 'General'; }
    return { nombre: txt(e.nombre || `Empleado ${i + 1}`, 30), cargo: txt(e.cargo, 80), departamento: dep, especialidad: txt(e.especialidad, 200),
      personalidad: txt(e.personalidad, 400), funciones: txt(e.funciones, 1500), instrucciones: txt(e.instrucciones, 3000), objetivos: txt(e.objetivos, 1000),
      herramientas: (Array.isArray(e.herramientas) ? e.herramientas : ['leer', 'escribir']).filter(t => TOOLS[t]), color: HEX.test(e.color) ? e.color : palette[i % palette.length] };
  });
  return { tipo: 'eliot-oficina', version: 1, nombre: txt(obj.nombre || `Oficina de ${obj.cliente || 'cliente'}`, 80), cliente: txt(obj.cliente, 80), sector: txt(obj.sector, 80),
    descripcion: txt(obj.descripcion, 1000), jefe: { nombre: txt(obj.jefe?.nombre || 'ELIOT', 30), personalidad: txt(obj.jefe?.personalidad, 400), funciones: txt(obj.jefe?.funciones, 1000) },
    departamentos: depts, empleados: emps, proyectos: (obj.proyectos || []).slice(0, 10).map(p => ({ nombre: txt(p.nombre, 80), descripcion: txt(p.descripcion, 500) })).filter(p => p.nombre),
    instrucciones_generales: txt(obj.instrucciones_generales, 4000), presupuesto: obj.presupuesto && typeof obj.presupuesto === 'object' ? obj.presupuesto : null };
}

export function officeFromBlueprint(bp, owner = '') {
  const officeId = insert('offices', { name: bp.nombre, owner: owner || bp.cliente || '', slug: bp.nombre.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Date.now().toString(36) });
  setSetting(officeId, 'global_instructions', GLOBAL_INSTRUCTIONS + (bp.instrucciones_generales ? `\n\nReglas de ${bp.cliente || 'esta empresa'}:\n${bp.instrucciones_generales}` : ''));
  setSetting(officeId, 'routing', DEFAULT_ROUTING);
  for (const [k, v] of Object.entries({ concurrency: 3, max_temps: 3, daily_budget_usd: 0, task_timeout_min: 20, max_tasks_per_goal: 8, limit_threshold: 0.92 })) setSetting(officeId, k, v);
  setSetting(officeId, 'blueprint', bp);
  const dir = insert('departments', { office_id: officeId, key: 'direccion', name: 'Dirección', color: '#d4a017', description: 'El jefe de la oficina', sort: 0 });
  insert('employees', { office_id: officeId, department_id: dir, is_director: 1, name: bp.jefe.nombre, role: 'Jefe', specialty: 'Dirigir la oficina',
    personality: bp.jefe.personalidad || 'Claro, resolutivo y cercano.', functions: bp.jefe.funciones || 'Habla con el propietario, reparte el trabajo y entrega resultados.',
    tools: HEAD_TOOLS, approval_tools: [], tier: 'normal', color: '#d4a017', instructions: '', objectives: '' });
  const ids = {};
  bp.departamentos.forEach((d, i) => { ids[d.nombre] = insert('departments', { office_id: officeId, key: 'custom', name: d.nombre, color: d.color, description: d.descripcion, sort: i + 1 }); });
  insert('departments', { office_id: officeId, key: 'apoyo', name: 'Equipo temporal', color: '#64748b', description: 'Ayudantes temporales', sort: 99 });
  for (const e of bp.empleados) insert('employees', { office_id: officeId, department_id: ids[e.departamento], name: e.nombre, role: e.cargo, specialty: e.especialidad,
    personality: e.personalidad, functions: e.funciones, instructions: e.instrucciones, objectives: e.objetivos, tools: e.herramientas, approval_tools: [], tier: 'auto', color: e.color });
  for (const p of bp.proyectos) insert('projects', { office_id: officeId, name: p.nombre, description: p.descripcion });
  ensureTeams(officeId);
  setSetting(officeId, 'concurrency', 6);
  return officeId;
}

export function applyJefeTemplate(officeId) {
  run('DELETE FROM employees WHERE office_id=?', officeId);
  run('DELETE FROM departments WHERE office_id=?', officeId);
  const ids = {};
  DEPARTMENTS_JEFE.forEach((d, i) => { ids[d.key] = insert('departments', { office_id: officeId, ...d, sort: i }); });
  for (const e of EMPLOYEES_JEFE) {
    const { dept, alex, ...rest } = e;
    insert('employees', { office_id: officeId, department_id: ids[dept], ...rest, approval_tools: [], instructions: alex ? ALEX_INSTRUCTIONS : '', objectives: '' });
  }
  run("UPDATE employees SET is_head=1 WHERE office_id=? AND is_director=0", officeId);
  for (const [n, r] of [['Valeria', 'Jefa de Diseño y marketing'], ['Carla', 'Jefa de Ventas'], ['Lucía', 'Jefa de Investigación comercial'], ['Álex', 'Jefe de Creación de oficinas']]) run('UPDATE employees SET role=? WHERE office_id=? AND name=?', r, officeId, n);
  ensureTeams(officeId);
  setSetting(officeId, 'concurrency', 6);
  setSetting(officeId, 'max_temps', 3);
}
const EMPLOYEES = [
  { dept: 'direccion', is_director: 1, name: 'ELIOT', role: 'Director general', specialty: 'Organizar, delegar y supervisar',
    personality: 'Claro, ordenado y directo. Pregunta cuando falta información importante.',
    functions: 'Entiende los objetivos del propietario, los divide en tareas, elige a los empleados, revisa los resultados y presenta informes.',
    tools: T('leer', 'web'), tier: 'normal', color: '#d4a017' },
  { dept: 'investigacion', name: 'Lucía', role: 'Investigadora de mercado', specialty: 'Mercados, competencia y oportunidades',
    personality: 'Rigurosa, cita fuentes y distingue datos de suposiciones.',
    functions: 'Investiga mercados, competidores, precios, proveedores y tendencias. Entrega informes con fuentes.',
    tools: T('leer', 'escribir', 'web'), tier: 'auto', color: '#3b82f6' },
  { dept: 'investigacion', name: 'Hugo', role: 'Analista de datos', specialty: 'Números, comparativas y conclusiones',
    personality: 'Analítico y prudente con las cifras.',
    functions: 'Analiza resultados, costes, métricas y hojas de cálculo; prepara comparativas.',
    tools: T('leer', 'escribir'), tier: 'auto', color: '#60a5fa' },
  { dept: 'desarrollo', name: 'Marco', role: 'Desarrollador full-stack', specialty: 'Webs, apps y automatizaciones',
    personality: 'Práctico, prueba lo que hace antes de darlo por bueno.',
    functions: 'Programa, corrige errores y crea herramientas dentro de la carpeta del proyecto.',
    tools: T('leer', 'escribir', 'web', 'terminal'), approval: T('terminal'), tier: 'auto', color: '#10b981' },
  { dept: 'desarrollo', name: 'Sara', role: 'Especialista web y SEO', specialty: 'WordPress, SEO y rendimiento',
    personality: 'Detallista con la experiencia de usuario.',
    functions: 'Mejora webs, SEO, textos técnicos y estructura de páginas.',
    tools: T('leer', 'escribir', 'web'), tier: 'auto', color: '#34d399' },
  { dept: 'marketing', name: 'Valeria', role: 'Estratega de marketing', specialty: 'Captación, campañas y posicionamiento',
    personality: 'Creativa pero con los pies en el suelo.',
    functions: 'Diseña estrategias de captación, planes de campaña y calendarios de contenido.',
    tools: T('leer', 'escribir', 'web'), tier: 'auto', color: '#ef4444' },
  { dept: 'marketing', name: 'Diego', role: 'Redactor comercial', specialty: 'Textos de venta, emails y anuncios',
    personality: 'Cercano y persuasivo, sin exagerar.',
    functions: 'Redacta mensajes comerciales, emails, guiones de llamada y propuestas.',
    tools: T('leer', 'escribir'), tier: 'low', color: '#f87171' },
  { dept: 'marketing', name: 'Carla', role: 'Responsable comercial', specialty: 'Propuestas, presupuestos y seguimiento',
    personality: 'Orientada al cliente.',
    functions: 'Prepara propuestas comerciales, procesos de venta y seguimiento de clientes.',
    tools: T('leer', 'escribir', 'web'), tier: 'auto', color: '#fb7185' },
  { dept: 'creativo', name: 'Nora', role: 'Directora creativa', specialty: 'Conceptos visuales y marca',
    personality: 'Visual y con criterio estético.',
    functions: 'Propone conceptos visuales, briefs de diseño, moodboards y mockups descritos.',
    tools: T('leer', 'escribir', 'web'), tier: 'auto', color: '#a855f7' },
  { dept: 'creativo', name: 'Leo', role: 'Productor audiovisual', specialty: 'Guiones, rodajes y edición',
    personality: 'Organizado y creativo.',
    functions: 'Escribe guiones, planifica rodajes, listas de material y estrategias de publicación.',
    tools: T('leer', 'escribir', 'web'), tier: 'auto', color: '#c084fc' },
  { dept: 'administracion', name: 'Pablo', role: 'Administración y finanzas', specialty: 'Presupuestos, márgenes y documentación',
    personality: 'Meticuloso y conservador con el dinero.',
    functions: 'Organiza documentos, calcula presupuestos, costes, márgenes y previsiones.',
    tools: T('leer', 'escribir'), tier: 'auto', color: '#f59e0b' },
  { dept: 'proyectos', name: 'Irene', role: 'Jefa de proyectos y calidad', specialty: 'Plazos, entregables y revisión',
    personality: 'Exigente y constructiva.',
    functions: 'Revisa la calidad de los entregables, detecta huecos y propone correcciones.',
    tools: T('leer', 'escribir'), tier: 'auto', color: '#14b8a6' },
  { dept: 'oficinas', name: 'Álex', role: 'Arquitecto de oficinas IA', specialty: 'Elliot Manager: oficinas para clientes',
    personality: 'Consultor: escucha, analiza procesos y propone.',
    functions: 'Analiza las necesidades de una empresa cliente, diseña sus departamentos y empleados, y calcula presupuestos de instalación.',
    tools: T('leer', 'escribir', 'web'), tier: 'auto', color: '#ec4899' },
];

export const GLOBAL_INSTRUCTIONS = `Trabajas en la oficina virtual del propietario. Reglas generales:
- Responde siempre en español.
- No inventes datos: si algo es una suposición, dilo. Cita fuentes cuando investigues en la web.
- Nunca digas que has hecho algo que no has hecho.
- No envíes correos, no publiques, no compres, no contrates y no borres nada: eso solo lo decide el propietario.
- Céntrate en la tarea y en entregar lo que se necesita. Sé breve y eficiente: no des pasos innecesarios.
- NO crees archivos ni carpetas para explicar lo que haces (nada de .md de notas, resúmenes o informes): eso va en tu respuesta.
- Crea archivos SOLO cuando la tarea pida un archivo concreto (una imagen, un SVG, una web, código, un Excel, un documento que el propietario quiere). Guárdalos en la carpeta del proyecto, en su sitio.
- Termina con una respuesta corta: el resultado y, si los hay, los archivos creados.`;

export function seedOffice({ name, owner, template = 'jefe', projects = [] }) {
  const officeId = insert('offices', { name, owner, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Date.now().toString(36) });
  setSetting(officeId, 'global_instructions', GLOBAL_INSTRUCTIONS);
  setSetting(officeId, 'routing', DEFAULT_ROUTING);
  setSetting(officeId, 'concurrency', 3);
  setSetting(officeId, 'max_temps', 3);
  setSetting(officeId, 'daily_budget_usd', 0);       // 0 = sin límite de coste equivalente (las suscripciones no cobran aparte)
  setSetting(officeId, 'api_budget_block', true);    // nunca gastar API de pago sin permiso
  setSetting(officeId, 'task_timeout_min', 20);
  setSetting(officeId, 'max_tasks_per_goal', 8);
  setSetting(officeId, 'limit_threshold', 0.92);

  if (template === 'jefe') {
    applyJefeTemplate(officeId);
    for (const p of projects) insert('projects', { office_id: officeId, name: p.name, description: p.description || '', folder: p.folder || null, color: p.color || null });
    return officeId;
  }
  const deptIds = {};
  const depts = template === 'desarrollo' ? DEPARTMENTS.filter(d => ['direccion', 'desarrollo', 'proyectos'].includes(d.key)) : DEPARTMENTS;
  depts.forEach((d, i) => { deptIds[d.key] = insert('departments', { office_id: officeId, ...d, sort: i }); });
  for (const e of EMPLOYEES) {
    if (!deptIds[e.dept]) continue;
    const { dept, approval = [], ...rest } = e;
    insert('employees', { office_id: officeId, department_id: deptIds[dept], ...rest, tools: rest.tools, approval_tools: approval,
      instructions: '', objectives: '' });
  }
  for (const p of projects) insert('projects', { office_id: officeId, name: p.name, description: p.description || '', folder: p.folder || null, color: p.color || null });
  return officeId;
}

export function deleteOffice(officeId) { run('DELETE FROM offices WHERE id=?', officeId); }
