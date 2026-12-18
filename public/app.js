// Interfaz de ELIOT. Todo lo que se muestra viene del servidor (datos reales).
import { Office, STATUS } from './office.js';
import { elapsed } from './office3d.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => (n || 0) < 0.01 && n > 0 ? '<0,01 $' : (n || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' $';
const when = s => { if (!s) return ''; const d = new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z'); return d.toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };
const hhmm = s => { const d = new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z'); return d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }); };
const TASK_ST = { delegated: 'Repartida al equipo', pending: 'En cola', awaiting_approval: 'Esperando tu OK', running: 'En marcha', reviewing: 'En revisión', done: 'Hecha', failed: 'Fallida', cancelled: 'Cancelada', paused: 'Pausada' };
const GOAL_ST = { planning: 'Planificando', needs_info: 'ELIOT pregunta', running: 'En marcha', reporting: 'Preparando informe', done: 'Terminado', failed: 'Con problemas', cancelled: 'Cancelado' };
const TIER = { auto: 'Automático (según la tarea)', low: 'Sencillo (lo más barato)', normal: 'Normal', critical: 'Importante (el mejor modelo)' };
const IMPORTANCE = { low: 'Sencilla', normal: 'Normal', critical: 'Importante' };

function readOffice() {
  const q = Number(new URLSearchParams(location.search).get('oficina') || 0);
  if (q) return q;
  try { return Number(localStorage.getItem('eliot.office') || 0); } catch { return 0; }
}
let officeId = readOffice();
// ---------- tema claro / oscuro ----------
const THEME_ICON = {
  auto: '<svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M12 3a9 9 0 1 0 0 18V3Z"/><circle cx="12" cy="12" r="8.2" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  light: '<svg viewBox="0 0 24 24" width="18" height="18"><circle cx="12" cy="12" r="4.2" fill="currentColor"/><g stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></g></svg>',
  dark: '<svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"/></svg>',
};
const THEME_LABEL = { auto: 'automático (como el Mac)', light: 'claro', dark: 'oscuro' };
const mq = window.matchMedia('(prefers-color-scheme: dark)');
function themePref() { try { return localStorage.getItem('eliot.theme') || 'auto'; } catch { return 'auto'; } }
function applyTheme() {
  const pref = themePref(), dark = pref === 'dark' || (pref === 'auto' && mq.matches);
  const root = document.documentElement;
  if (pref === 'auto') delete root.dataset.theme; else root.dataset.theme = pref;
  root.dataset.resolvedTheme = dark ? 'dark' : 'light';
  const b = document.getElementById('themeBtn');
  if (b) { b.innerHTML = THEME_ICON[pref]; b.title = 'Tema: ' + THEME_LABEL[pref] + '. Pulsa para cambiar'; }
  try { office?.setTheme?.(dark); } catch {}
}
mq.addEventListener?.('change', applyTheme);
applyTheme();
// Cambiar de oficina: se guarda en la dirección de la página y en el navegador
function goOffice(id, abrir) {
  try { localStorage.setItem('eliot.office', id); } catch {}
  const u = new URL(location.href); u.searchParams.set('oficina', id);
  if (abrir) u.searchParams.set('abrir', abrir); else u.searchParams.delete('abrir');
  location.href = u.toString();
}
let S = null;            // estado actual
let tab = 'director';
let drawerEmp = null, drawerTab = 'chat', drawerData = null, drawerProject = 0;
let office;

// ---------- API ----------
async function api(path, opts = {}) {
  const sep = path.includes('?') ? '&' : '?';
  const r = await fetch(`/api/${path}${officeId ? sep + 'office=' + officeId : ''}`, {
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Error');
  return j;
}
const post = (p, body = {}) => api(p, { method: 'POST', body });
const patch = (p, body) => api(p, { method: 'PATCH', body });
const del = p => api(p, { method: 'DELETE' });

function toast(text, err = false, onClick) {
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : ''); t.innerHTML = text;
  t.onclick = () => { onClick?.(); t.remove(); };
  $('#toasts').append(t); setTimeout(() => t.remove(), 6000);
}
function ding() {
  try { const a = new AudioContext(), o = a.createOscillator(), g = a.createGain(); o.connect(g); g.connect(a.destination);
    o.frequency.value = 880; g.gain.setValueAtTime(.08, a.currentTime); g.gain.exponentialRampToValueAtTime(.0001, a.currentTime + .5); o.start(); o.stop(a.currentTime + .5); } catch {}
}

// ---------- markdown mínimo ----------
function md(src = '') {
  let h = esc(src);
  h = h.replace(/```([\s\S]*?)```/g, (_, c) => `<pre><code>${c}</code></pre>`);
  h = h.replace(/^### (.*)$/gm, '<h3>$1</h3>').replace(/^## (.*)$/gm, '<h2>$1</h2>').replace(/^# (.*)$/gm, '<h1>$1</h1>');
  h = h.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>').replace(/_([^_\n]+)_/g, '<i>$1</i>');
  h = h.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  h = h.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  h = h.replace(/^(?:\s*[-*•] .*(?:\n|$))+/gm, m => '<ul>' + m.trim().split('\n').map(l => `<li>${l.replace(/^\s*[-*•] /, '')}</li>`).join('') + '</ul>');
  h = h.replace(/^(?:\s*\d+\. .*(?:\n|$))+/gm, m => '<ol>' + m.trim().split('\n').map(l => `<li>${l.replace(/^\s*\d+\. /, '')}</li>`).join('') + '</ol>');
  h = h.replace(/^(\|.*\|)\n\|[-:| ]+\|\n((?:\|.*\|\n?)*)/gm, (_, head, rows) => {
    const cells = r => r.split('|').slice(1, -1).map(c => c.trim());
    return `<table><tr>${cells(head).map(c => `<th>${c}</th>`).join('')}</tr>${rows.trim().split('\n').map(r => `<tr>${cells(r).map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`;
  });
  return h.replace(/\n{2,}/g, '<br><br>').replace(/(?<!>)\n(?!<)/g, '<br>');
}

// ---------- arranque ----------
async function boot() {
  const handlers = { onSelect: e => openDrawer(e.id), onSelectDirector: e => { switchTab('director'); openDrawer(e.id); } };
  let view = localStorage.getItem('eliot.view') || '3d';
  if (view === '3d') {
    try {
      const { Office3D } = await import('./office3d.js');
      office = new Office3D($('#office'), handlers);
    } catch (e) { console.error('3D no disponible, uso 2D', e); view = '2d'; }
  }
  if (!office) office = new Office($('#office'), handlers);
  $('#viewToggle').textContent = view === '3d' ? '2D' : '3D';
  applyTheme();
  try { if (localStorage.getItem('eliot.wide')) document.body.classList.add('wide-chat'); } catch {}
  const b = await api('bootstrap');
  if (!b.offices.length) return wizard(b);
  if (!b.offices.find(o => o.id === officeId)) officeId = b.offices[0].id;
  try { localStorage.setItem('eliot.office', officeId); } catch {}
  if (new URLSearchParams(location.search).get('oficina') != officeId) { const u = new URL(location.href); u.searchParams.set('oficina', officeId); history.replaceState(null, '', u); }
  const os = $('#officeSelect');
  os.innerHTML = b.offices.map(o => `<option value="${o.id}" ${o.id === officeId ? 'selected' : ''}>🏢 ${esc(o.name)}</option>`).join('') + '<option value="new">＋ Nueva oficina…</option>';
  os.onchange = async () => {
    if (os.value === 'new') { os.value = String(officeId); W = { allowClose: true, started: false }; return wizard(await api('bootstrap')); }
    goOffice(Number(os.value));
  };
  threadId = loadThreadId();
  await refresh();
  connect();
  loadNotifs();
  const abrir = new URLSearchParams(location.search).get('abrir');
  if (abrir) { const u = new URL(location.href); u.searchParams.delete('abrir'); history.replaceState(null, '', u); openTarget(abrir); }
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
}

let refreshing = null, again = false;
async function refresh() {
  if (refreshing) { again = true; return refreshing; }
  refreshing = (async () => {
    try { S = await api('state'); render(); } catch (e) { console.error(e); }
    refreshing = null;
    if (again) { again = false; refresh(); }
  })();
  return refreshing;
}

function connect() {
  const es = new EventSource('/api/events');
  es.addEventListener('changed', () => refresh());
  es.addEventListener('activity', ev => {
    const a = JSON.parse(ev.data);
    if (a.office_id !== officeId) return;
    if (a.employee_id) office.pulse(a.employee_id);

  });
  es.addEventListener('notification', ev => {
    const n = JSON.parse(ev.data);
    const other = n.office_id !== officeId;
    toast(`${NICON[n.kind] || '🔔'} ${other ? `<span class="office-tag">${esc(n.office)}</span>` : ''}<b>${esc(n.title)}</b>${n.text ? `<br><span class="small muted">${esc(n.text.slice(0, 140))}</span>` : ''}`, n.kind === 'error' || n.kind === 'approval' || n.kind === 'question', () => openNotif(n));
    ding();
    try { if (Notification.permission === 'granted') new Notification(`ELIOT · ${other ? n.office + ' · ' : ''}${n.title}`, { body: (n.text || '').slice(0, 160) }); } catch {}
    loadNotifs();
    if (tab === 'control') LIVE.control();
  });
  es.onopen = () => loadNotifs();
  es.addEventListener('employee', ev => {
    const e = JSON.parse(ev.data);
    const emp = S?.employees.find(x => x.id === e.id);
    if (emp) { emp.status = e.status; emp.status_detail = e.detail; office.setState(S); }
    if (drawerEmp === e.id) renderDrawerHeader();
  });
}

// ---------- render general ----------
function render() {
  if (!S) return;
  $('#officeName').textContent = S.office.name;
  office.setState(S);
  const working = S.employees.filter(e => ['working', 'thinking', 'collaborating', 'reviewing'].includes(e.status)).length;
  const queued = S.tasks.filter(t => t.status === 'pending').length;
  const need = S.approvals.length;
  const today = S.usage.today.reduce((s, u) => s + (u.cost || 0), 0);
  const claude = S.engines.find(e => e.id === 'claude');
  const plan = claude?.limits?.utilization;
  $('#chips').innerHTML = `
    <button class="st-pill ${working ? 'live' : ''}" data-action="tab" data-tab="costs" title="Ver consumo"><span class="dot"></span><span><b>${working}</b> trabajando</span>${queued ? `<span class="sep"></span><span><b>${queued}</b> en cola</span>` : ''}${plan != null ? `<span class="sep"></span><span>5 h <b>${Math.round(plan * 100)}%</b></span>` : ''}${claude?.limits?.week?.utilization != null ? `<span>semana <b>${Math.round(claude.limits.week.utilization * 100)}%</b></span>` : ''}</button>
    ${need ? `<button class="st-pill need" data-action="tab" data-tab="control"><b>${need}</b> ${need === 1 ? 'te necesita' : 'te necesitan'}</button>` : ''}`;
  $('#badgeControl').textContent = need || '';
  const stopped = !!S.settings.emergency_stop;
  $('#emergencyBanner').classList.toggle('hidden', !stopped);
  $('#stopAll').classList.toggle('hidden', stopped);
  const sel = $('#projectFocus'), cur = sel.value;
  sel.innerHTML = '<option value="">Todos los proyectos</option>' + S.projects.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
  sel.value = cur;
  $('#legend').innerHTML = Object.entries(STATUS).filter(([k]) => k !== 'offline').map(([, v]) => `<span><i style="background:${v.color}"></i>${v.label}</span>`).join('');
  renderPanel(false);
  if (drawerEmp) { renderDrawerHeader(); if (['chat', 'work'].includes(drawerTab)) loadDrawer(false); }
}

// Los paneles tienen partes fijas (formularios) y partes vivas (listas) para no borrar lo que escribes.
const MORE = { costs: 'Consumo', automations: 'Automatizar', activity: 'Actividad', settings: 'Ajustes' };
function switchTab(t) {
  tab = t;
  document.querySelectorAll('#tabs [data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === t));
  $('#moreBtn').classList.toggle('active', !!MORE[t]);
  $('#moreBtn').textContent = (MORE[t] || 'Más') + ' ▾';
  $('#moreMenu').classList.add('hidden');
  renderPanel(true);
}
function renderPanel(full) {
  const P = $('#panel');
  if (full || !P.dataset.tab || P.dataset.tab !== tab) { P.dataset.tab = tab; P.classList.toggle('chat-mode', tab === 'director'); P.innerHTML = (SKELETON[tab] || (() => ''))(); if (tab === 'director') bindComposer(); }
  LIVE[tab]?.();
}

const projectOptions = (sel = '', none = 'Sin proyecto concreto') => `<option value="">${none}</option>` + (S?.projects || []).map(p => `<option value="${p.id}" ${String(sel) === String(p.id) ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
const empOptions = (sel = '', withDirector = true) => (S?.employees || []).filter(e => e.is_temp !== 2 && (withDirector || !e.is_director)).map(e => `<option value="${e.id}" ${String(sel) === String(e.id) ? 'selected' : ''}>${esc(e.name)} · ${esc(e.role || '')}</option>`).join('');
const empName = id => S?.employees.find(e => e.id === id)?.name || '—';

const SKELETON = {
  director: () => `
    <div class="th-head" id="thHead"></div>
    <div class="th-list hidden" id="thList"><input type="text" id="thSearch" placeholder="Buscar conversación o proyecto"><div class="th-items"></div></div>
    ${S.projects.length ? '' : '<div class="notice">ELIOT todavía no ve tus carpetas. <button class="btn sm primary" data-action="import-folders">Importar mis carpetas</button></div>'}
    <div class="feed" id="goalList"></div>
    <div class="composer" id="composer">
      <div class="att-list hidden" id="attachList"></div>
      <textarea id="goalText" placeholder="Escribe a ELIOT… (Enter envía · Mayús+Enter salto de línea)"></textarea>
      <div class="row">
        <select id="goalProject" class="grow" title="Proyecto de la nueva conversación"><option value="">Proyecto: ninguno</option>${(S.projects || []).map(p => `<option value="${p.id}">Proyecto: ${esc(p.name)}</option>`).join('')}</select>
        <label class="icon-btn" title="Adjuntar archivos" aria-label="Adjuntar archivos">📎<input type="file" id="attachInput" multiple hidden></label>
        <select id="goalImportance" title="ELIOT decide qué modelo usar en cada tarea. Máxima calidad fuerza el mejor modelo y gasta mucho más."><option value="normal">Calidad: decide ELIOT</option><option value="critical">Máxima calidad</option></select>
        <button class="btn primary" data-action="send-goal">Enviar</button>
      </div>
    </div>`,
  team: () => `<div id="orgChart"></div>`,
  control: () => `
    <div id="approvalList"></div>
    <div class="row between"><h2>Avisos</h2><button class="btn sm ghost" data-action="notif-read-all-office">Marcar leídos</button></div>
    <div class="card" id="inboxList" style="max-height:380px;overflow:auto;padding:4px"></div>
    <h2>Tareas</h2>
    <div class="row between" style="margin-bottom:8px">
      <div class="pill-row" id="taskFilter">
        <button data-f="active" class="on">Activas</button><button data-f="done">Terminadas</button><button data-f="failed">Con problemas</button><button data-f="all">Todas</button>
      </div>
      <button class="btn sm" data-action="new-task">Tarea directa</button>
    </div>
    <div class="card" id="taskList"></div>`,
  activity: () => `<h2>Actividad</h2><div class="log" id="activityLog"></div>`,
  costs: () => `<div id="costView"></div>`,
  projects: () => `<div class="row between"><h2>Proyectos</h2><div class="row"><button class="btn sm" data-action="import-folders">Importar carpetas</button><button class="btn sm primary" data-action="new-project">Nuevo proyecto</button></div></div>
    <p class="muted small">Cada proyecto puede apuntar a una carpeta real de este ordenador. Los empleados trabajan dentro de ella y dejan sus entregables en <code>ELIOT-entregables/</code>.</p><div id="projectList"></div>`,
  automations: () => `<div class="row between"><h2>Automatizaciones</h2><button class="btn sm primary" data-action="new-automation">Nueva automatización</button></div>
    <p class="muted small">Trabajo programado (informes, revisiones, recordatorios). <b>Solo se ejecutan mientras ELIOT está abierto</b> en este ordenador; si estaba apagado, se hacen al volver a abrirlo.</p><div id="autoList"></div>`,
  settings: () => settingsSkeleton(),
};

const LIVE = {
  director() {
    if (!$('#thHead')) return;
    refreshThread();
  },
  team() {
    const O = $('#orgChart'); if (!O) return;
    const emps = S.employees.filter(e => e.is_temp !== 2);
    const dir = emps.find(e => e.is_director);
    const stc = e => (STATUS[e.status] || STATUS.idle).color;
    const busy = e => { const t = elapsed(S, e.id); return (e.status_detail && !['idle', 'offline'].includes(e.status) ? esc(e.status_detail) : (STATUS[e.status] || STATUS.idle).label) + (t ? ` · ${t}` : ''); };
    const face = e => `<div class="face" style="background:${esc(e.color || '#64748b')};--st:${stc(e)}">${esc((e.name || '?')[0])}</div>`;
    const person = (e, sub) => `<div class="person ${sub ? 'sub' : ''}" data-action="open-emp" data-id="${e.id}">${face(e)}<div><div class="nm">${esc(e.name)}${e.is_head ? '<span class="tag">jefe</span>' : ''}${e.is_temp ? '<span class="tag">temporal</span>' : ''}</div><div class="rl">${esc(e.role || '')}</div></div><div class="sd" title="${busy(e)}">${busy(e)}</div></div>`;
    O.innerHTML = `${dir ? `<div class="org-top" data-action="open-emp" data-id="${dir.id}">${face(dir)}<div class="grow"><div class="nm"><b>${esc(dir.name)}</b></div><div class="small muted">Jefe de la oficina · es con quien hablas</div></div><div class="small muted">${busy(dir)}</div></div>` : ''}
      ${S.departments.filter(d => d.key !== 'direccion').map(d => {
        const members = emps.filter(e => e.department_id === d.id && !e.is_director);
        if (!members.length && d.key === 'apoyo') return '';
        const head = members.find(e => e.is_head), rest = members.filter(e => e !== head);
        const active = members.filter(e => ['working', 'thinking', 'collaborating', 'reviewing'].includes(e.status)).length;
        return `<div class="dept"><div class="dept-h"><i style="background:${esc(d.color || '#64748b')}"></i>${esc(d.name)}<span>${active ? `${active} trabajando` : `${members.length} personas`}</span></div>
          ${head ? person(head) : ''}${rest.map(e => person(e, !!head)).join('')}${!members.length ? '<div class="person faint small">Sin personas todavía</div>' : ''}</div>`;
      }).join('')}
      <div class="row"><button class="btn sm" data-action="new-employee">Contratar empleado</button><button class="btn sm" data-action="ensure-teams">Completar equipos</button></div>`;
  },
  control() {
    const A = $('#approvalList'); if (!A) return;
    const box = $('#inboxList'); if (box) box.innerHTML = notifItems(NOTIFS.list.filter(n => n.office_id === officeId).slice(0, 40));
    A.innerHTML = S.approvals.length ? `<h2>Te necesitan (${S.approvals.length})</h2>` + S.approvals.map(a => `
      <div class="card alert">
        <div class="row between"><b>${esc(a.title)}</b><span class="faint small">${when(a.created_at)}</span></div>
        ${a.detail ? `<div class="small muted" style="margin:6px 0;white-space:pre-wrap">${esc(a.detail.replace(/\s*\|bp:\d+$/, '')).slice(0, 600)}</div>` : ''}
        ${a.kind === 'task' ? `<div class="row"><input type="text" class="grow" id="note${a.id}" placeholder="Nota opcional"><button class="btn gold sm" data-action="approve" data-id="${a.id}">✔ Autorizar</button><button class="btn sm danger" data-action="reject" data-id="${a.id}">✖ Rechazar</button></div>` : ''}
        ${a.kind === 'blueprint' ? (() => { const bid = (a.detail.match(/\|bp:(\d+)/) || [])[1]; return `<div class="row"><button class="btn sm gold" data-action="bp-create" data-id="${bid}">🏢 Crear oficina</button><button class="btn sm" data-action="bp-view" data-id="${bid}">👁 Ver diseño</button><a class="btn sm" href="/api/blueprints/${bid}/download?office=${officeId}">⬇️ Archivo para el cliente</a><button class="btn sm ghost" data-action="reject" data-id="${a.id}">Descartar</button></div>`; })() : ''}
        ${a.kind === 'question' ? `<button class="btn sm gold" data-action="tab" data-tab="director">Responder a ELIOT</button>` : ''}
        ${a.kind === 'report' ? `<div class="row"><button class="btn sm gold" data-action="view-goal" data-id="${a.goal_id}">📋 Ver informe</button><button class="btn sm" data-action="approve" data-id="${a.id}">✔ Visto, está bien</button><button class="btn sm" data-action="report-changes" data-id="${a.id}">✏️ Pedir cambios</button></div>` : ''}
      </div>`).join('') : '';
    const f = document.querySelector('#taskFilter .on')?.dataset.f || 'active';
    const ordered = [];
    for (const t of S.tasks.filter(x => !x.parent_id)) { ordered.push(t); ordered.push(...S.tasks.filter(c => c.parent_id === t.id).sort((a, b) => a.id - b.id)); }
    for (const t of S.tasks) if (!ordered.includes(t)) ordered.push(t);
    const list = ordered.filter(t => f === 'all' || (f === 'active' && !['done', 'failed', 'cancelled'].includes(t.status)) || (f === 'done' && t.status === 'done') || (f === 'failed' && ['failed', 'cancelled'].includes(t.status)));
    $('#taskList').innerHTML = list.length ? list.map(taskRow).join('') : `<div class="empty">Nada por aquí.</div>`;
  },
  activity() {
    const L = $('#activityLog'); if (!L) return;
    L.innerHTML = S.activity.map(a => `<div class="k-${a.kind}"><time>${hhmm(a.created_at)}</time><span>${esc(a.text)}</span></div>`).join('') || '<div class="empty">Sin actividad todavía.</div>';
  },
  costs() { const C = $('#costView'); if (C) C.innerHTML = costsView(); },
  projects() {
    const L = $('#projectList'); if (!L) return;
    L.innerHTML = S.projects.map(p => {
      const active = S.tasks.filter(t => t.project_id === p.id && !['done', 'failed', 'cancelled'].includes(t.status)).length;
      const cost = S.usage.byProject.find(x => x.project_id === p.id)?.cost || 0;
      return `<div class="card"><div class="row between"><b>📁 ${esc(p.name)}</b><span class="small muted">${active} activas · ${money(cost)} este mes</span></div>
        <div class="small muted" style="margin:4px 0">${esc(p.description || '')}</div>
        <div class="small faint">${p.folder ? esc(p.folder) : 'Carpeta automática en ~/ELIOT-proyectos'}</div>
        <div class="row" style="margin-top:8px"><button class="btn sm gold" data-action="goal-for-project" data-id="${p.id}">Encargar algo</button><button class="btn sm" data-action="open-project" data-id="${p.id}">Abrir carpeta</button><button class="btn sm" data-action="edit-project" data-id="${p.id}">Editar</button><button class="btn sm ghost" data-action="focus-project" data-id="${p.id}">Ver en la oficina</button></div></div>`;
    }).join('') || '<div class="empty">Aún no hay proyectos.<br><br><button class="btn gold" data-action="import-folders">📂 Importar mis carpetas</button></div>';
  },
  automations() {
    const L = $('#autoList'); if (!L) return;
    const sched = a => a.schedule_kind === 'every' ? `Cada ${a.every_minutes} min` : a.schedule_kind === 'weekly' ? `Cada ${['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][a.weekday ?? 1]} a las ${a.at_time}` : `Cada día a las ${a.at_time}`;
    L.innerHTML = S.automations.map(a => `<div class="card"><div class="row between"><b>${a.enabled ? '🟢' : '⚪'} ${esc(a.name)}</b><span class="small muted">${sched(a)}</span></div>
      <div class="small muted" style="margin:4px 0">${a.employee_id ? empName(a.employee_id) : 'ELIOT'} · ${esc(a.prompt).slice(0, 160)}</div>
      <div class="small faint">Próxima: ${a.next_run ? when(a.next_run) : '—'}${a.last_run ? ' · Última: ' + when(a.last_run) : ''}</div>
      <div class="row" style="margin-top:8px"><button class="btn sm" data-action="toggle-auto" data-id="${a.id}">${a.enabled ? 'Pausar' : 'Activar'}</button><button class="btn sm" data-action="run-auto" data-id="${a.id}">Ejecutar ahora</button><button class="btn sm" data-action="edit-auto" data-id="${a.id}">Editar</button><button class="btn sm ghost" data-action="del-auto" data-id="${a.id}">Eliminar</button></div></div>`).join('') || '<div class="empty">No hay automatizaciones.</div>';
  },
  settings() { const E = $('#engineList'); if (E) E.innerHTML = enginesView(); },
};

function taskRow(t) {
  return `<div class="task" ${t.parent_id ? 'style="margin-left:18px;border-left:3px solid var(--line2);padding-left:8px"' : ''}>
    <div class="t">${t.kind === 'dept' ? '🏢 ' : t.parent_id ? '↳ ' : ''}${esc(t.title)}</div><span class="badge s-${t.status}">${TASK_ST[t.status] || t.status}</span>
    <div class="meta"><span>👤 ${esc(empName(t.employee_id))}</span><span>${IMPORTANCE[t.importance] || ''}</span>${t.engine ? `<span>🤖 ${esc(t.engine)} ${esc(t.model || '')}</span>` : ''}${t.cost_usd ? `<span>${money(t.cost_usd)}</span>` : ''}${t.attempts > 1 ? `<span>intento ${t.attempts}</span>` : ''}<span>${when(t.created_at)}</span></div>
    ${t.error && t.status !== 'done' ? `<div class="meta k-error">${esc(t.error).slice(0, 200)}</div>` : ''}
    <div class="meta">
      <a href="#" data-action="view-task" data-id="${t.id}">Ver</a>
      ${['pending', 'running', 'awaiting_approval', 'reviewing'].includes(t.status) ? `<a href="#" data-action="cancel-task" data-id="${t.id}">Detener</a>` : ''}
      ${['failed', 'cancelled'].includes(t.status) ? `<a href="#" data-action="retry-task" data-id="${t.id}">Reintentar</a>` : ''}
    </div></div>`;
}

// ---------- consumo ----------
function modelBadge(models = '') {
  const m = String(models || '');
  return m.includes('opus') ? 'Opus' : m.includes('sonnet') && m.includes('haiku') ? 'Haiku + Sonnet' : m.includes('sonnet') ? 'Sonnet' : m.includes('haiku') ? 'Haiku' : m.split(',')[0] || 'IA';
}
const PURPOSE = { plan: 'ELIOT pensando y repartiendo', reparto: 'Jefes repartiendo', trabajo: 'Trabajo de los agentes', unir: 'Jefes uniendo resultados', revision: 'Revisiones', informe: 'Informes finales', documento: 'Redactar los PDF', chat: 'Chats directos' };
const MODEL_NAME = m => ({ haiku: 'Haiku (barato)', sonnet: 'Sonnet (normal)', opus: 'Opus (el mejor, caro)', '': 'por defecto' }[m] ?? m);
function resetText(ts) {
  if (!ts) return '';
  const d = new Date(ts * 1000), today = new Date();
  const hm = d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === today.toDateString() ? `se renueva hoy a las ${hm}` : `se renueva el ${d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric' })} a las ${hm}`;
}
function meter(label, w) {
  if (!w || w.utilization == null) return `<div class="small faint">${label}: aún sin datos (aparece tras la primera tarea)</div>`;
  const used = Math.round(w.utilization * 100), left = Math.max(0, 100 - used);
  return `<div style="margin-top:8px"><div class="row between small"><span><b>${label}</b></span><span>${left}% libre · ${resetText(w.resetsAt)}</span></div><div class="meter ${used > 80 ? 'high' : ''}"><i style="width:${Math.min(100, used)}%"></i></div></div>`;
}
function costsView() {
  const sum = arr => arr.reduce((s, u) => s + (u.cost || 0), 0);
  const U = S.usage, saving = S.settings.saving || 'ahorro';
  const totalP = sum(U.byPurpose) || 1, totalM = sum(U.byModelToday) || 1;
  const org = U.byPurpose.filter(p => ['plan', 'reparto', 'revision', 'documento', 'informe', 'unir'].includes(p.purpose)).reduce((s, p) => s + (p.cost || 0), 0);
  const tips = [];
  if (org / totalP > 0.45 && saving === 'normal') tips.push('Más de la mitad del gasto se va en organizar (planificar, repartir, revisar, redactar). Con el <b>modo ahorro</b> esas partes las hace el modelo barato.');
  if (U.byModelToday.some(m => m.model === 'opus')) tips.push('Hoy se ha usado <b>Opus</b>, el modelo más caro. ELIOT solo lo usa cuando lo considera necesario o cuando eliges "Máxima calidad".');
  const claude = S.engines.find(e => e.id === 'claude');
  return `
    <h2>Tus IAs</h2>
    ${S.engines.map(e => `<div class="card">
      <div class="row between"><b>${e.available ? '🟢' : '⚪'} ${esc(e.label)}</b><span class="small muted">${e.billing === 'free' ? 'Gratis' : e.available ? 'Con tu plan' : 'No instalada'}</span></div>
      ${e.id === 'claude' && e.available ? meter('Límite de 5 horas', e.limits?.five || (e.limits?.utilization != null ? { utilization: e.limits.utilization, resetsAt: e.limits.resetsAt } : null)) + meter('Límite semanal', e.limits?.week) : ''}
      ${e.id === 'codex' && e.available ? '<div class="small faint">Codex no informa de cuánto queda de tu plan de ChatGPT.</div>' : ''}
      ${!e.available ? `<div class="small faint">${esc(e.note)}</div>` : ''}
    </div>`).join('')}
    <h2>Ahora mismo</h2>
    ${S.usingNow.length ? `<div class="card">${S.usingNow.map(u => `<div class="row between small" style="padding:4px 0"><span><b>${esc(u.name)}</b> · ${esc(u.title).slice(0, 50)}</span><span class="badge">${esc(u.engine || '…')} ${esc(MODEL_NAME(u.model || ''))}</span></div>`).join('')}</div>` : '<div class="card small muted">Nadie está usando IA en este momento.</div>'}
    <h2>Modo de gasto</h2>
    <div class="pill-row" style="margin-bottom:6px">${[['normal', 'Normal'], ['ahorro', 'Ahorro'], ['maximo', 'Ahorro máximo']].map(([k, l]) => `<button class="${saving === k ? 'on' : ''}" data-action="set-saving" data-v="${k}">${l}</button>`).join('')}</div>
    <div class="small muted">${{ normal: 'ELIOT y los jefes piensan con Sonnet. Las tareas usan Haiku salvo las complejas (Sonnet). Opus solo cuando ELIOT lo ve necesario.', ahorro: 'Recomendado. Organizar (planificar, repartir, revisar, unir, redactar) lo hace Haiku. Las tareas empiezan con Haiku; si el resultado no basta, ELIOT las repite con Sonnet y, si es crítico, con Opus.', maximo: 'Todo con Haiku salvo lo crítico. Gasta lo mínimo, pero la calidad baja.' }[saving]}</div>
    ${tips.map(t => `<div class="notice" style="margin:10px 0 0">${t}</div>`).join('')}
    <h2>En qué se gasta <span class="small muted">(últimos 7 días)</span></h2>
    ${U.byPurpose.length ? U.byPurpose.map(p => `<div style="margin-bottom:8px"><div class="row between small"><span>${esc(PURPOSE[p.purpose] || p.purpose)}</span><span>${Math.round((p.cost || 0) / totalP * 100)}% · ${p.calls} llamadas</span></div><div class="meter"><i style="width:${(p.cost || 0) / totalP * 100}%;background:var(--gold)"></i></div></div>`).join('') : '<div class="small faint">Todavía no hay datos.</div>'}
    ${U.byGoal?.length ? `<h2>Encargos que más han gastado <span class="small muted">(7 días)</span></h2>${U.byGoal.map(g => `<div class="row between small" style="padding:6px 0;border-bottom:1px solid var(--line)"><a href="#" data-action="view-goal" data-id="${g.id}" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text)">${esc(g.text)}</a><span class="muted">${g.calls} llamadas · ${money(g.cost)}</span></div>`).join('')}` : ''}
    <h2>Hoy por modelo</h2>
    <table><tr><th>IA y modelo</th><th class="num">Llamadas</th><th class="num">Tokens</th><th class="num">Parte</th></tr>
    ${U.byModelToday.map(m => `<tr><td>${esc(m.engine)} · ${esc(MODEL_NAME(m.model))}</td><td class="num">${m.calls}</td><td class="num">${Math.round((m.tokens || 0) / 1000)} mil</td><td class="num">${Math.round((m.cost || 0) / totalM * 100)}%</td></tr>`).join('') || '<tr><td colspan=4 class="faint">Sin uso hoy</td></tr>'}</table>
    <div class="small faint" style="margin-top:6px">Coste equivalente de hoy: ${money(sum(U.today))} en esta oficina · ${money(U.allOfficesToday?.cost)} en todas. Con suscripción no se cobra aparte: lo que importa es el % de límite de arriba.</div>
    <details style="margin-top:16px"><summary class="small muted">Más detalle (por persona, proyecto y tarea)</summary>
      <h3>Por persona (este mes)</h3><table>${U.byEmployee.map(u => `<tr><td>${esc(u.name || 'Sistema')}</td><td class="num">${u.calls} llamadas</td><td class="num">${money(u.cost)}</td></tr>`).join('') || '<tr><td class="faint">Sin datos</td></tr>'}</table>
      <h3>Por proyecto (este mes)</h3><table>${U.byProject.map(u => `<tr><td>${esc(u.name || 'Sin proyecto')}</td><td class="num">${u.calls} llamadas</td><td class="num">${money(u.cost)}</td></tr>`).join('') || '<tr><td class="faint">Sin datos</td></tr>'}</table>
      <h3>Últimas tareas</h3><table>${U.byTask.map(t => `<tr><td>${esc(t.title).slice(0, 48)}</td><td>${esc(t.emp || '')}</td><td>${esc(MODEL_NAME(t.model || ''))}</td><td class="num">${money(t.cost)}</td></tr>`).join('') || '<tr><td class="faint">Sin datos</td></tr>'}</table>
    </details>`;
}

// ---------- ajustes ----------
function enginesView() {
  const HOW = {
    claude: 'Instala Claude Code desde <b>claude.com/claude-code</b>, abre una terminal, escribe <code>claude</code> e inicia sesión con tu cuenta.',
    codex: 'Para usar tu cuenta de <b>ChatGPT</b>: instala Codex (<code>npm i -g @openai/codex</code>) y ejecuta <code>codex login</code>.',
    ollama: 'Modelos gratis en tu ordenador: instala <b>ollama.com</b> y descarga un modelo, por ejemplo <code>ollama pull qwen2.5:7b</code>. Solo redactan texto; no navegan ni tocan archivos.',
  };
  return S.engines.map(e => `<div class="card engine-card"><span style="font-size:20px">${e.available ? '🟢' : '⚪'}</span>
    <div><b>${esc(e.label)}</b> <span class="small faint">${esc(e.version || '')}</span><div class="small muted">${e.available ? esc(e.note) : HOW[e.id] || esc(e.note)}</div>
    ${e.available && e.models?.length ? `<div class="small faint">Modelos: ${e.models.map(m => esc(m.label)).join(', ')}</div>` : ''}</div>
    <span class="small muted">${e.billing === 'free' ? 'Gratis' : 'Tu plan'}</span></div>`).join('');
}
function settingsSkeleton() {
  const st = S.settings, r = st.routing || S.defaults.routing;
  return `
    <h2>Inteligencias artificiales</h2>
    <p class="muted small">ELIOT usa las IA que tenga <b>este ordenador</b>, cada una con su propia cuenta. Nada se comparte con otros ordenadores.</p>
    <div id="engineList"></div><button class="btn sm" data-action="refresh-engines">🔄 Volver a detectar</button>
    <h2>Ahorro: qué IA usa cada tipo de tarea</h2>
    <p class="muted small">Orden de preferencia (la primera disponible gana). Formato: <code>motor:modelo</code>. Motores: <code>claude</code> (haiku, sonnet, opus), <code>codex</code>, <code>ollama</code>.</p>
    ${['low', 'normal', 'critical'].map(k => `<div class="field"><label>${IMPORTANCE[k]}</label><input type="text" id="route_${k}" value="${esc((r[k] || []).join(', '))}"></div>`).join('')}
    <div class="row"><div class="field grow"><label>Cambiar de IA al llegar al % del plan</label><input type="number" id="set_limit" min="50" max="100" value="${Math.round((st.limit_threshold || .92) * 100)}"></div>
    <div class="field grow"><label>Empleados trabajando a la vez</label><input type="number" id="set_conc" min="1" max="10" value="${st.concurrency || 2}"></div></div>
    <div class="row"><div class="field grow"><label>Tiempo máximo por tarea (min)</label><input type="number" id="set_timeout" min="2" max="180" value="${st.task_timeout_min || 20}"></div>
    <div class="field grow"><label>Máx. tareas por encargo</label><input type="number" id="set_maxtasks" min="1" max="20" value="${st.max_tasks_per_goal || 8}"></div></div>
    <div class="field"><label>Límite de coste equivalente al día ($, 0 = sin límite)</label><input type="number" id="set_budget" min="0" step="0.5" value="${st.daily_budget_usd || 0}"><small>Al alcanzarlo, las tareas esperan. Útil para no agotar el plan.</small></div>
    <h2>Carpetas que ELIOT puede ver</h2>
    <p class="muted small">ELIOT y los jefes pueden leer estas carpetas además de las de tus proyectos (y los jefes de departamento tienen control total del ordenador).</p>
    <div class="card" id="rootList" style="padding:6px 12px"></div>
    <div class="row"><input type="text" id="rootNew" class="grow" placeholder="Ruta de otra carpeta"><button class="btn sm" data-action="pick-folder" data-target="rootNew">Elegir…</button><button class="btn sm primary" data-action="add-root">Añadir</button><button class="btn sm" data-action="add-home">Todo mi usuario</button></div>
    <div id="folderPicker"></div>
    <h2>Instrucciones generales</h2>
    <div class="field"><textarea id="set_global" rows="8">${esc(st.global_instructions || '')}</textarea><small>Se aplican a todos los empleados. Los cambios quedan registrados.</small></div>
    <div class="field"><label>Nombre de la oficina</label><input type="text" id="set_name" value="${esc(S.office.name)}"></div>
    <button class="btn gold" data-action="save-settings">Guardar ajustes</button>
    <h2>Equipo</h2>
    <div class="row"><button class="btn sm gold" data-action="new-employee">＋ Contratar empleado</button><button class="btn sm" data-action="new-department">＋ Nuevo departamento</button><button class="btn sm" data-action="apply-jefe">♻️ Reorganizar: jefe + 4</button><button class="btn sm gold" data-action="ensure-teams">👥 Completar equipos (jefe + 2 por departamento)</button></div>
    <div class="field" style="margin-top:10px"><label>Ayudantes temporales máximos por encargo</label><input type="number" id="set_temps" min="0" max="6" value="${st.max_temps ?? 3}"></div>
    <h2>Conexiones externas</h2>
    ${S.integrations.map(i => `<div class="card small"><b>${esc(i.label)}</b> <span class="badge ${i.state === 'bloqueado' ? 's-failed' : 's-pending'}">${i.state === 'bloqueado' ? 'Bloqueado' : 'Pendiente de configurar'}</span><div class="muted">${esc(i.note)}</div></div>`).join('')}
    <h2>Seguridad y datos</h2>
    <div class="small muted">Datos guardados en <code>${esc(S.dataDir)}</code>. Copia automática diaria (se guardan 14).</div>
    <div class="row" style="margin-top:8px"><button class="btn sm" data-action="backup">Hacer copia ahora</button><button class="btn sm" data-action="restore-list">Recuperar una copia</button><button class="btn sm" data-action="changes">Historial de cambios</button></div>
    <h2>Oficinas</h2>
    <p class="muted small">Puedes tener varias oficinas separadas en este ordenador (por ejemplo, una para cada cliente de Elliot Manager). Sus datos no se mezclan.</p>
    <div class="row"><select id="officeSwitch"></select><button class="btn sm" data-action="switch-office">Cambiar</button><button class="btn sm" data-action="new-office">＋ Nueva oficina</button>
      <label class="btn sm">📥 Importar oficina desde archivo<input type="file" accept=".json" hidden id="importOffice"></label></div>
    <h2>Oficinas diseñadas por Álex</h2>
    <p class="muted small">Pídele a ELIOT: «Que Álex diseñe una oficina para [cliente] que necesita [...]». Cuando Álex termine, la oficina aparece aquí lista para crearla o para descargar el archivo y entregárselo al cliente, que lo importa en su ELIOT.</p>
    <div id="bpList"></div>`;
}

// ---------- ficha del empleado ----------
async function openDrawer(id, t) {
  drawerEmp = id; if (t) drawerTab = t; else if (!drawerTab) drawerTab = 'chat';
  office.selected = id;
  $('#drawer').classList.remove('hidden');
  $('#drawer').innerHTML = `<header id="dHead"></header><nav class="tabs" id="dTabs">
    ${[['chat', '💬 Hablar'], ['work', '📋 Trabajo'], ['profile', '🪪 Ficha'], ['ai', '🤖 IA y permisos'], ['knowledge', '📚 Conocimientos'], ['history', '🕓 Historial']].map(([k, l]) => `<button data-dtab="${k}" class="${k === drawerTab ? 'active' : ''}">${l}</button>`).join('')}
    </nav><div class="body" id="dBody"></div>`;
  renderDrawerHeader();
  await loadDrawer(true);
}
function nowCard(e) {
  const t = S.tasks.find(x => x.employee_id === e.id && ['running', 'reviewing'].includes(x.status));
  const queued = S.tasks.filter(x => x.employee_id === e.id && ['pending', 'awaiting_approval'].includes(x.status)).length;
  const d = drawerData && drawerData.id === e.id ? drawerData : null;
  const today = d?.today ? `<div class="mini-stats"><span>Hoy: <b>${d.today.done}</b> tareas terminadas</span><span><b>${fmtDur(d.today.seconds)}</b> trabajando</span>${queued ? `<span><b>${queued}</b> en cola</span>` : ''}</div>` : (queued ? `<div class="mini-stats"><span><b>${queued}</b> en cola</span></div>` : '');
  if (!t) return `<div class="now-card idle"><div class="lbl">${e.status === 'thinking' ? 'Pensando o hablando contigo' : e.status === 'needs_approval' ? 'Esperando tu respuesta' : 'Sin tarea en marcha'}</div>${today}</div>`;
  const proj = S.projects.find(p => p.id === t.project_id);
  const parent = t.parent_id ? S.tasks.find(x => x.id === t.parent_id) : null;
  return `<div class="now-card"><div class="row between"><div class="lbl">${t.status === 'reviewing' ? 'Entregado, en revisión' : 'Trabajando en'}</div><div class="big" id="dTimer" data-emp="${e.id}">${elapsed(S, e.id) || '0 s'}</div></div>
    <div style="font-weight:600">${esc(t.title)}</div>
    <div class="small muted">${proj ? esc(proj.name) + ' · ' : ''}${parent ? 'parte de «' + esc(parent.title) + '» · ' : ''}${t.engine ? esc(t.engine) + ' ' + esc(t.model || '') + ' · ' : ''}intento ${t.attempts || 1}</div>
    <div class="row" style="margin-top:8px"><button class="btn sm" data-action="view-task" data-id="${t.id}">Ver tarea</button><button class="btn sm danger" data-action="cancel-task" data-id="${t.id}">Detener esta tarea</button></div>${today}</div>`;
}
function fmtDur(sec = 0) { sec = Math.round(sec); return sec < 60 ? `${sec} s` : sec < 3600 ? `${Math.round(sec / 60)} min` : `${Math.floor(sec / 3600)} h ${Math.round(sec % 3600 / 60)} min`; }
setInterval(() => { const el = document.getElementById('dTimer'); if (el && S) el.textContent = elapsed(S, Number(el.dataset.emp)) || el.textContent; }, 1000);
document.addEventListener('change', ev => { if (ev.target.id === 'chatProject') { drawerProject = Number(ev.target.value) || 0; loadDrawer(true); } });
function closeDrawer() { drawerEmp = null; office.selected = null; $('#drawer').classList.add('hidden'); }
function renderDrawerHeader() {
  const e = S.employees.find(x => x.id === drawerEmp); if (!e) return closeDrawer();
  const st = STATUS[e.status] || STATUS.idle;
  const dept = S.departments.find(d => d.id === e.department_id);
  $('#dHead').innerHTML = `<div class="avatar" style="background:${esc(e.color || '#64748b')}"></div>
    <div class="grow"><div style="font-weight:700;font-size:16px">${esc(e.name)} ${e.is_director ? '👑' : ''}</div>
    <div class="small muted">${e.is_head ? '⭐ Jefe de departamento · ' : ''}${esc(e.role || '')}${dept ? ' · ' + esc(dept.name) : ''}</div>
    ${e.is_head ? `<div class="small faint">Equipo: ${S.employees.filter(x => x.department_id === e.department_id && !x.is_head && x.is_temp !== 2).map(x => esc(x.name)).join(', ') || '—'}</div>` : ''}
    ${nowCard(e)}
    <div class="small" style="color:${st.color}">● ${st.label}${e.status_detail ? ' — ' + esc(e.status_detail).slice(0, 70) : ''}</div></div>
    <div class="row" style="flex-direction:column;align-items:flex-end;gap:4px">
      <div class="row"><button class="btn sm" data-action="emp-task">＋ Tarea</button>
      <button class="btn sm" data-action="emp-pause">${e.paused ? '▶ Reanudar' : '⏸ Pausar'}</button>
      <button class="btn sm danger" data-action="emp-stop" title="Detiene lo que esté haciendo ahora">■ Detener</button></div>
      <button class="btn sm ghost" data-action="close-drawer">Cerrar ✕</button></div>`;
}
async function loadDrawer(full) {
  if (!drawerEmp) return;
  drawerData = await api(`employees/${drawerEmp}?project=${drawerProject || 0}`);
  renderDrawerHeader();
  const B = $('#dBody'); if (!B) return;
  const d = drawerData;
  if (drawerTab === 'chat') {
    if (full || !$('#chatLog')) {
      B.innerHTML = `<div class="chat" id="chatLog"></div>
        <div class="card compose" style="margin-top:12px"><textarea id="chatText" placeholder="Escribe a ${esc(d.name)}… (Enter envía)"></textarea>
        <div class="row" style="margin-top:6px"><select id="chatProject" class="grow" title="Cada proyecto tiene su propia conversación con ${esc(d.name)}">${projectOptions(drawerProject || '', 'Chat general (sin proyecto)')}</select><button class="btn sm ghost" data-action="reset-chat">Borrar esta conversación</button><button class="btn gold" data-action="send-chat">Enviar</button></div>
        <div class="small faint" style="margin-top:6px">Hablar directamente usa la IA que le toque según su nivel (${TIER[d.tier] || d.tier}). Para trabajos de varios pasos, mejor encárgaselo a ELIOT o dale una tarea.</div></div>`;
    }
    const busy = ['thinking', 'working'].includes(S.employees.find(e => e.id === d.id)?.status) && d.messages.at(-1)?.role === 'owner';
    $('#chatLog').innerHTML = (d.messages.length ? d.messages.map(m => `<div class="msg ${m.role}"><div class="who">${m.role === 'owner' ? 'Tú' : esc(d.name)} · ${hhmm(m.created_at)}</div><div class="md">${md(m.text)}</div>${fileChips(m.files, 'Archivos')}</div>`).join('')
      : `<div class="empty">Saluda a ${esc(d.name)}. ${esc(d.functions || '')}</div>`) + (busy ? `<div class="typing">${esc(d.name)} está escribiendo…</div>` : '');
    B.scrollTop = B.scrollHeight;
  } else if (drawerTab === 'work') {
    B.innerHTML = `<div class="stats"><div class="stat"><div class="v">${d.stats.done || 0}</div><div class="l">Tareas hechas</div></div><div class="stat"><div class="v">${d.stats.failed || 0}</div><div class="l">Con problemas</div></div><div class="stat"><div class="v">${money(d.cost.c)}</div><div class="l">Coste este mes</div></div></div>
      <div class="card">${d.tasks.length ? d.tasks.map(t => taskRow({ ...t, employee_id: d.id })).join('') : '<div class="empty">Sin tareas todavía.</div>'}</div>`;
  } else if (full) {
    if (drawerTab === 'profile') {
      B.innerHTML = `${[['name', 'Nombre'], ['role', 'Cargo'], ['specialty', 'Especialidad']].map(([k, l]) => `<div class="field"><label>${l}</label><input type="text" id="e_${k}" value="${esc(d[k] || '')}"></div>`).join('')}
        <div class="field"><label>Departamento</label><select id="e_department_id">${S.departments.map(x => `<option value="${x.id}" ${x.id === d.department_id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
        ${[['personality', 'Personalidad profesional'], ['functions', 'Funciones'], ['instructions', 'Instrucciones particulares'], ['objectives', 'Objetivos']].map(([k, l]) => `<div class="field"><label>${l}</label><textarea id="e_${k}" rows="3">${esc(d[k] || '')}</textarea></div>`).join('')}
        <div class="field"><label>Color</label><input type="color" id="e_color" value="${esc(d.color || '#64748b')}"></div>
        <div class="row"><button class="btn gold" data-action="save-emp">Guardar ficha</button>${d.is_director ? '' : '<button class="btn sm danger" data-action="del-emp">Despedir</button>'}</div>
        <p class="small faint">Los cambios en instrucciones quedan registrados en el historial.</p>`;
    } else if (drawerTab === 'ai') {
      B.innerHTML = `<div class="field"><label>Nivel de IA</label><select id="e_tier">${Object.entries(TIER).map(([k, l]) => `<option value="${k}" ${k === d.tier ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <small>Automático: ELIOT decide según lo importante que sea cada tarea. Así solo se usa el mejor modelo cuando hace falta.</small></div>
        <div class="field"><label>IA preferida</label><select id="e_engine_pref"><option value="auto">La que diga el plan de ahorro</option>${S.engines.map(e => `<option value="${e.id}" ${e.id === d.engine_pref ? 'selected' : ''} ${e.available ? '' : 'disabled'}>${esc(e.label)}${e.available ? '' : ' (no instalada)'}</option>`).join('')}</select></div>
        <div class="field"><label>Modelo concreto (opcional)</label><input type="text" id="e_model_override" value="${esc(d.model_override || '')}" placeholder="p. ej. sonnet, opus, qwen2.5:7b"></div>
        <h3>Herramientas autorizadas</h3><div class="checks">${S.tools.map(t => `<label><input type="checkbox" class="e_tool" value="${t.key}" ${d.tools.includes(t.key) ? 'checked' : ''}><span>${esc(t.label)}</span></label>`).join('')}</div>
        <h3>Requieren tu aprobación antes de cada tarea</h3><div class="checks">${S.tools.map(t => `<label><input type="checkbox" class="e_appr" value="${t.key}" ${d.approval_tools.includes(t.key) ? 'checked' : ''}><span>${esc(t.label)}</span></label>`).join('')}</div>
        <p class="small faint">Siempre bloqueado: borrar archivos, publicar, subir a internet (git push, deploy), comprar o contratar. Los empleados solo pueden escribir dentro de la carpeta del proyecto.</p>
        <button class="btn gold" data-action="save-emp-ai">Guardar</button>`;
    } else if (drawerTab === 'knowledge') {
      B.innerHTML = `<p class="small muted">Documentación, procedimientos, ejemplos o datos que ${esc(d.name)} debe conocer. Se le añaden a todas sus tareas.</p>
        <div class="card"><div class="field"><input type="text" id="k_title" placeholder="Título (p. ej. Tarifas 2026)"></div><div class="field"><textarea id="k_content" rows="5" placeholder="Pega aquí el texto…"></textarea></div>
        <div class="row"><label class="btn sm">📎 Cargar archivo de texto<input type="file" id="k_file" accept=".txt,.md,.csv,.json,.html" hidden></label><div class="grow"></div><button class="btn gold sm" data-action="add-knowledge">Añadir</button></div></div>
        ${d.knowledge.map(k => `<div class="card"><div class="row between"><b>${esc(k.title)}</b><button class="btn sm ghost" data-action="del-knowledge" data-id="${k.id}">Eliminar</button></div><div class="small muted">${esc(k.content).slice(0, 300)}${k.content.length > 300 ? '…' : ''}</div></div>`).join('')}`;
      $('#k_file').onchange = async ev => { const f = ev.target.files[0]; if (!f) return; $('#k_title').value ||= f.name; $('#k_content').value = await f.text(); };
    } else if (drawerTab === 'history') {
      const F = { name: 'Nombre', role: 'Cargo', instructions: 'Instrucciones', personality: 'Personalidad', functions: 'Funciones', objectives: 'Objetivos', tools: 'Herramientas', tier: 'Nivel de IA', engine_pref: 'IA preferida', specialty: 'Especialidad', approval_tools: 'Aprobaciones', model_override: 'Modelo', department_id: 'Departamento', color: 'Color' };
      B.innerHTML = `<h3>Cambios en su configuración</h3>${d.changes.map(c => `<div class="card small"><b>${F[c.field] || c.field}</b> · <span class="faint">${when(c.created_at)}</span><div class="muted">Antes: ${esc(c.old_value || '—').slice(0, 300)}</div><div>Ahora: ${esc(c.new_value || '—').slice(0, 300)}</div></div>`).join('') || '<div class="empty">Sin cambios.</div>'}
        <h3>Actividad</h3><div class="log">${d.activity.map(a => `<div class="k-${a.kind}"><time>${hhmm(a.created_at)}</time><span>${esc(a.text)}</span></div>`).join('')}</div>`;
    }
  }
}

// ---------- modales ----------
function modal(html, wide = false) { $('#modalBox').className = 'modal-box' + (wide ? ' wide' : ''); $('#modalBox').innerHTML = html; $('#modal').classList.remove('hidden'); }
function closeModal() { if (!$('#modal').dataset.locked) $('#modal').classList.add('hidden'); }

async function viewGoal(id) {
  const g = await api(`goals/${id}`);
  modal(`<div class="row between"><h1>Encargo</h1><button class="btn ghost" data-action="close-modal">✕</button></div>
    <p>${esc(g.text)}</p><span class="badge s-${g.status}">${GOAL_ST[g.status]}</span> <a class="btn sm gold" href="/informe/${g.id}.pdf" target="_blank" rel="noopener">📄 Informe completo en PDF</a> <a class="btn sm" href="/informe/${g.id}" target="_blank" rel="noopener">🌐 Verlo en el navegador</a>
    ${g.report ? `<h2>Informe de ELIOT</h2><div class="card md">${md(g.report)}</div>` : ''}
    <h2>Conversación</h2>${g.messages.map(m => `<div class="msg ${m.role}" style="margin-bottom:6px"><div class="who">${m.role === 'owner' ? 'Tú' : 'ELIOT'}</div><div class="md">${md(m.text)}</div></div>`).join('')}
    <h2>Tareas (${g.tasks.length})</h2>
    ${g.tasks.map(t => `<div class="card" ${t.parent_id ? 'style="margin-left:22px;border-left:3px solid var(--line2)"' : ''}><div class="row between"><b>${t.kind === 'dept' ? '🏢 ' : t.parent_id ? '↳ ' : ''}${esc(t.title)}</b><span class="badge s-${t.status}">${TASK_ST[t.status]}</span></div>
      <div class="small muted">👤 ${esc(t.emp)} · ${IMPORTANCE[t.importance]}${t.engine ? ` · 🤖 ${esc(t.engine)} ${esc(t.model || '')}` : ''} · ${money(t.cost_usd)}${t.depends_on.length ? ' · usa el trabajo de: ' + t.depends_on.map(d => esc(g.tasks.find(x => x.id === d)?.emp || '')).join(', ') : ''}</div>
      ${t.review ? `<div class="small" style="margin-top:6px">🔍 ${esc(t.review)}</div>` : ''}
      ${t.error ? `<div class="small k-error">${esc(t.error)}</div>` : ''}
      ${t.result ? `<details style="margin-top:6px"><summary class="small">Ver entregable</summary><div class="md" style="margin-top:6px">${md(t.result)}</div></details>` : ''}
      ${fileChips(t.outputs, 'Archivos de esta tarea')}</div>`).join('')}
    ${fileChips([...new Set([...(g.goalFiles || []), ...g.tasks.flatMap(t => t.outputs || [])])], 'Archivos creados en este encargo')}
    ${g.tasks[0]?.files?.[0] ? `<button class="btn" data-action="open-path" data-path="${esc(g.tasks[0].files[0].replace(/[\\/][^\\/]+$/, ''))}">📂 Abrir carpeta de entregables</button>` : ''}`, true);
}
async function viewTask(id) {
  const t = await api(`tasks/${id}`);
  modal(`<div class="row between"><h1>Tarea</h1><button class="btn ghost" data-action="close-modal">✕</button></div>
    <h3>${esc(t.title)}</h3><span class="badge s-${t.status}">${TASK_ST[t.status]}</span> <span class="small muted">👤 ${esc(empName(t.employee_id))}${t.engine ? ` · 🤖 ${esc(t.engine)} ${esc(t.model || '')}` : ''} · ${money(t.cost_usd)}</span>
    <h2>Instrucciones</h2><div class="md card">${md(t.description || '')}</div>
    ${t.review ? `<h2>Revisión</h2><div class="card">${esc(t.review)}</div>` : ''}
    ${t.error ? `<h2>Error</h2><div class="card k-error">${esc(t.error)}</div>` : ''}
    ${t.result ? `<h2>Resultado</h2><div class="md card">${md(t.result)}</div>` : ''}
    ${fileChips(t.outputs, 'Archivos creados')}`, true);
}

function taskForm(empId = '') {
  modal(`<div class="row between"><h1>Tarea directa</h1><button class="btn ghost" data-action="close-modal">✕</button></div>
    <p class="muted small">Asigna una tarea a un empleado concreto sin pasar por ELIOT.</p>
    <div class="field"><label>Para</label><select id="t_emp">${empOptions(empId, false)}</select></div>
    <div class="field"><label>Título</label><input type="text" id="t_title"></div>
    <div class="field"><label>Instrucciones</label><textarea id="t_desc" rows="5"></textarea></div>
    <div class="row"><div class="field grow"><label>Proyecto</label><select id="t_proj">${projectOptions()}</select></div>
    <div class="field grow"><label>Importancia</label><select id="t_imp"><option value="low">Sencilla (lo más barato)</option><option value="normal" selected>Normal</option><option value="critical">Importante (mejor modelo)</option></select></div></div>
    <label class="row small"><input type="checkbox" id="t_appr"> Pedirme aprobación antes de empezar</label>
    <div class="row" style="margin-top:12px"><button class="btn gold" data-action="create-task">Asignar</button></div>`);
}

function projectForm(p = {}) {
  modal(`<div class="row between"><h1>${p.id ? 'Editar' : 'Nuevo'} proyecto</h1><button class="btn ghost" data-action="close-modal">✕</button></div>
    <div class="field"><label>Nombre</label><input type="text" id="p_name" value="${esc(p.name || '')}"></div>
    <div class="field"><label>Descripción</label><textarea id="p_desc" rows="2">${esc(p.description || '')}</textarea></div>
    <div class="field"><label>Objetivos</label><textarea id="p_obj" rows="2">${esc(p.objectives || '')}</textarea></div>
    <div class="field"><label>Memoria del proyecto: lo que todos deben saber (ELIOT la va completando)</label><textarea id="p_inst" rows="3">${esc(p.instructions || '')}</textarea></div>
    <div class="field"><label>Carpeta en este ordenador</label><div class="row"><input type="text" id="p_folder" class="grow" value="${esc(p.folder || '')}" placeholder="Vacío = carpeta automática"><button class="btn sm" data-action="pick-folder" data-target="p_folder">Elegir…</button></div>
      <small>Si eliges la carpeta de un proyecto que ya tienes (una web, una app…), los empleados trabajarán sobre ella.</small></div>
    <div id="folderPicker"></div>
    <div id="projErr" class="card alert hidden"></div>
    <div class="row" style="margin-top:12px"><button class="btn gold" data-action="save-project" data-id="${p.id || ''}">Guardar</button>${p.id ? `<button class="btn sm danger" data-action="del-project" data-id="${p.id}">Quitar proyecto</button>` : ''}</div>`);
}

async function folderPicker(target, dir) {
  const f = await api('folders' + (dir ? '?dir=' + encodeURIComponent(dir) : ''));
  $('#folderPicker').innerHTML = `<div class="card"><div class="row between small"><b>📂 ${esc(f.dir)}</b><button class="btn sm gold" data-action="choose-folder" data-target="${target}" data-path="${esc(f.dir)}">Usar esta carpeta</button></div>
    <div class="pill-row" style="margin:8px 0">${f.shortcuts.map(s => `<button data-action="browse" data-target="${target}" data-path="${esc(s)}">${esc(s.split(/[\\/]/).pop())}</button>`).join('')}</div>
    <div class="folder-list"><div data-action="browse" data-target="${target}" data-path="${esc(f.parent)}">⬆️ ..</div>${f.items.map(i => `<div data-action="browse" data-target="${target}" data-path="${esc(i.path)}">📁 ${esc(i.name)}</div>`).join('')}</div></div>`;
}

function automationForm(a = {}) {
  modal(`<div class="row between"><h1>${a.id ? 'Editar' : 'Nueva'} automatización</h1><button class="btn ghost" data-action="close-modal">✕</button></div>
    <div class="field"><label>Nombre</label><input type="text" id="a_name" value="${esc(a.name || '')}" placeholder="Informe semanal de competencia"></div>
    <div class="field"><label>Quién lo hace</label><select id="a_emp"><option value="">ELIOT (organiza al equipo)</option>${empOptions(a.employee_id, false)}</select></div>
    <div class="field"><label>Qué tiene que hacer</label><textarea id="a_prompt" rows="4">${esc(a.prompt || '')}</textarea></div>
    <div class="field"><label>Proyecto</label><select id="a_proj">${projectOptions(a.project_id)}</select></div>
    <div class="row"><div class="field"><label>Frecuencia</label><select id="a_kind"><option value="daily" ${a.schedule_kind === 'daily' ? 'selected' : ''}>Cada día</option><option value="weekly" ${a.schedule_kind === 'weekly' ? 'selected' : ''}>Cada semana</option><option value="every" ${a.schedule_kind === 'every' ? 'selected' : ''}>Cada X minutos</option></select></div>
    <div class="field"><label>Hora</label><input type="time" id="a_time" value="${esc(a.at_time || '09:00')}"></div>
    <div class="field"><label>Día</label><select id="a_wd">${['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'].map((d, i) => `<option value="${i}" ${(a.weekday ?? 1) === i ? 'selected' : ''}>${d}</option>`).join('')}</select></div>
    <div class="field"><label>Minutos</label><input type="number" id="a_every" min="5" value="${a.every_minutes || 60}"></div></div>
    <button class="btn gold" data-action="save-auto" data-id="${a.id || ''}">Guardar</button>`);
}

function employeeForm() {
  modal(`<div class="row between"><h1>Contratar empleado</h1><button class="btn ghost" data-action="close-modal">✕</button></div>
    <div class="row"><div class="field grow"><label>Nombre</label><input type="text" id="n_name"></div><div class="field grow"><label>Cargo</label><input type="text" id="n_role"></div></div>
    <div class="field"><label>Departamento</label><select id="n_dept">${S.departments.map(d => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select></div>
    <div class="field"><label>Especialidad</label><input type="text" id="n_spec"></div>
    <div class="field"><label>Funciones</label><textarea id="n_func" rows="3"></textarea></div>
    <div class="field"><label>Color</label><input type="color" id="n_color" value="#${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0')}"></div>
    <button class="btn gold" data-action="create-employee">Contratar</button>`);
}

// ---------- asistente de primera instalación ----------
let W = {};
async function wizard(b, step = 1) {
  $('#modal').dataset.locked = W.allowClose ? '' : '1';
  if (!W.started) W = { started: true, owner: b?.user || '', name: '', template: 'jefe', projects: [], engines: b?.engines, allowClose: W.allowClose, backups: b?.backups || 0 };
  if (b?.engines) W.engines = b.engines;
  const steps = `<div class="steps">${[1, 2, 3, 4].map(i => `<i class="${i <= step ? 'on' : ''}"></i>`).join('')}</div>`;
  if (step === 1) modal(`<h1>Bienvenido a ELIOT</h1><p class="muted">Tu oficina virtual de inteligencia artificial. Vamos a prepararla para este ordenador en 4 pasos.</p>${steps}
    <div class="field"><label>¿Cómo te llamas?</label><input type="text" id="w_owner" value="${esc(W.owner)}"></div>
    <div class="field"><label>Nombre de tu oficina / empresa</label><input type="text" id="w_name" value="${esc(W.name || '')}" placeholder="Bestep, Tarjeta Local, …"></div>
    <div class="card small hidden" id="wizRestore" style="border-color:var(--gold-line);background:var(--gold-soft)"><b>Hay copias de seguridad de oficinas anteriores en este ordenador.</b> Si has perdido tu oficina, recupérala en vez de empezar de cero. <button class="btn sm primary" data-action="restore-list" style="margin-left:6px">Recuperar mi oficina</button></div>
    <div class="card small">¿Te han entregado un <b>archivo de oficina</b> (.eliot.json)? <label class="btn sm gold" style="margin-left:6px">📥 Importarlo<input type="file" accept=".json" hidden id="wizImport"></label><div class="faint">Se crea la oficina completa con su equipo. Luego solo tienes que añadir tus proyectos.</div></div>
    <div class="row"><div class="grow"></div>${W.allowClose ? '<button class="btn ghost" data-action="wiz-cancel">Cancelar</button>' : ''}<button class="btn gold" data-action="wiz" data-step="2">Siguiente →</button></div>`);
  if (step === 1 && W.backups) $('#wizRestore')?.classList.remove('hidden');
  if (step === 1) $('#wizImport').onchange = ev => importOfficeFile(ev.target.files[0], val('w_owner'));
  if (step === 2) modal(`<h1>Tus inteligencias artificiales</h1><p class="muted">Esto es lo que he encontrado en este ordenador. Cada IA usa tu propia cuenta.</p>${steps}
    <div id="wizEngines">${W.engines.map(e => `<div class="card engine-card"><span style="font-size:20px">${e.available ? '🟢' : '⚪'}</span><div><b>${esc(e.label)}</b><div class="small muted">${esc(e.note)}</div></div><span></span></div>`).join('')}</div>
    <p class="small muted">Con una sola IA ya funciona. Puedes añadir más cuando quieras (Ajustes → Inteligencias artificiales).</p>
    <div class="row"><button class="btn ghost" data-action="wiz" data-step="1">← Atrás</button><button class="btn sm" data-action="wiz-detect">🔄 Volver a detectar</button><div class="grow"></div><button class="btn gold" data-action="wiz" data-step="3">Siguiente →</button></div>`);
  if (step === 3) modal(`<h1>Tu equipo</h1><p class="muted">Elige con qué plantilla empezar. Luego puedes contratar, editar o despedir a quien quieras.</p>${steps}
    <label class="card row" style="cursor:pointer"><input type="radio" name="w_tpl" value="jefe" ${W.template === 'jefe' ? 'checked' : ''}><div><b>Un jefe + 4 empleados (recomendado)</b><div class="small muted">ELIOT es el jefe con el que hablas. Dirige a Valeria (diseño y marketing), Carla (ventas), Lucía (investigación comercial) y Álex (crea oficinas para clientes). Contrata ayudantes temporales cuando hace falta (por ejemplo, un desarrollador para hacer una web).</div></div></label>
    <label class="card row" style="cursor:pointer"><input type="radio" name="w_tpl" value="empresa" ${W.template === 'empresa' ? 'checked' : ''}><div><b>Empresa completa</b><div class="small muted">ELIOT + 12 empleados: investigación, desarrollo, marketing y ventas, diseño y audiovisual, administración y finanzas, calidad y creación de oficinas (Elliot Manager).</div></div></label>
    <label class="card row" style="cursor:pointer"><input type="radio" name="w_tpl" value="desarrollo" ${W.template === 'desarrollo' ? 'checked' : ''}><div><b>Solo desarrollo</b><div class="small muted">ELIOT + desarrolladores + calidad. Ideal para gestionar webs y apps.</div></div></label>
    <div class="row"><button class="btn ghost" data-action="wiz" data-step="2">← Atrás</button><div class="grow"></div><button class="btn gold" data-action="wiz" data-step="4">Siguiente →</button></div>`);
  if (step === 4) {
    modal(`<h1>Tus proyectos</h1><p class="muted">Añade los proyectos con los que quieres que trabaje la oficina. Puedes apuntar a carpetas que ya tienes en este ordenador.</p>${steps}
      <div id="wizProjects">${W.projects.map((p, i) => `<div class="card row between"><div><b>📁 ${esc(p.name)}</b><div class="small faint">${esc(p.folder || 'Carpeta automática')}</div></div><button class="btn sm ghost" data-action="wiz-del-proj" data-i="${i}">Quitar</button></div>`).join('') || '<div class="empty">Ninguno todavía (puedes añadirlos luego).</div>'}</div>
      <div class="card"><div class="row"><input type="text" id="w_pname" class="grow" placeholder="Nombre del proyecto"><input type="text" id="w_pfolder" class="grow" placeholder="Carpeta (opcional)"><button class="btn sm" data-action="pick-folder" data-target="w_pfolder">Elegir…</button><button class="btn sm gold" data-action="wiz-add-proj">Añadir</button></div><div id="folderPicker"></div></div>
      <div class="row"><button class="btn ghost" data-action="wiz" data-step="3">← Atrás</button><div class="grow"></div><button class="btn gold" data-action="wiz-finish">Abrir mi oficina 🚀</button></div>`, true);
  }
}

// ---------- acciones ----------
const val = id => $('#' + id)?.value?.trim() ?? '';
async function importFolders(dir) {
  const f = await api('folders?dir=' + encodeURIComponent(dir || ''));
  const have = new Set(S.projects.map(p => p.folder));
  modal(`<div class="row between"><h1>Importar carpetas</h1><button class="btn ghost" data-action="close-modal">✕</button></div>
    <p class="muted small">Marca las carpetas de tus proyectos y pulsa Importar. Cada una se convierte en un proyecto y los empleados trabajarán dentro de ella. No se mueve ni se borra nada.</p>
    <div class="pill-row" style="margin-bottom:8px">${f.shortcuts.map(s => `<button data-action="import-browse" data-path="${esc(s)}">${esc(s.split(/[\\/]/).pop())}</button>`).join('')}<button data-action="import-browse" data-path="${esc(f.parent)}">⬆️ Subir</button></div>
    <div class="small faint" style="margin-bottom:6px">📂 ${esc(f.dir)}</div>
    <div class="folder-list checks" style="max-height:420px">${f.items.map(i => `<label style="padding:6px 10px;border-bottom:1px solid var(--line)"><input type="checkbox" class="imp" value="${esc(i.path)}" ${have.has(i.path) ? 'disabled checked' : ''}> <span class="grow">📁 ${esc(i.name)}${have.has(i.path) ? ' <span class="faint">(ya añadido)</span>' : ''}</span><a href="#" data-action="import-browse" data-path="${esc(i.path)}" class="small">abrir ›</a></label>`).join('')}</div>
    <div class="row" style="margin-top:12px"><div class="grow"></div><button class="btn gold" data-action="import-do">Importar seleccionadas</button></div>`, true);
}

function renderRoots() {
  const L = $('#rootList'); if (!L) return;
  const custom = S.settings.roots || [];
  L.innerHTML = S.roots.map(r => `<div class="row between" style="padding:5px 0;border-bottom:1px solid var(--line)"><span class="small">📁 ${esc(r)}</span>${custom.includes(r) ? `<button class="btn sm ghost" data-action="del-root" data-path="${esc(r)}">Quitar</button>` : '<span class="faint small">siempre</span>'}</div>`).join('') || '<div class="empty">Ninguna</div>';
}
async function saveRoots(list) { await patch('settings', { roots: [...new Set(list)] }); await refresh(); renderRoots(); }
async function renderBlueprints() {
  const L = $('#bpList'); if (!L) return;
  const list = await api('blueprints');
  L.innerHTML = list.map(b => `<div class="card"><div class="row between"><b>🏢 ${esc(b.name)}</b><span class="small faint">${when(b.created_at)}</span></div>
    <div class="small muted">${esc(b.client || '')}${b.created_office_id ? ' · ✅ oficina creada' : ''}</div>
    <div class="row" style="margin-top:8px"><button class="btn sm gold" data-action="bp-create" data-id="${b.id}">${b.created_office_id ? 'Crear otra copia' : 'Crear oficina'}</button><button class="btn sm" data-action="bp-view" data-id="${b.id}">Ver diseño</button><a class="btn sm" href="/api/blueprints/${b.id}/download?office=${officeId}">⬇️ Descargar archivo</a><button class="btn sm ghost" data-action="bp-del" data-id="${b.id}">Eliminar</button></div></div>`).join('') || '<div class="empty">Todavía ninguna.</div>';
}
async function importOfficeFile(file, owner) {
  if (!file) return;
  let json; try { json = JSON.parse(await file.text()); } catch { return toast('Ese archivo no es válido', true); }
  try {
    const r = await api('offices/import', { method: 'POST', body: { blueprint: json, owner } });
    goOffice(r.id);
  } catch (e) { toast(esc(e.message), true); }
}

// ---------- archivos creados ----------
const IMG = /\.(png|jpe?g|gif|webp|svg|ico)$/i, VIEW = /\.(png|jpe?g|gif|webp|svg|ico|pdf|html?|txt|md|csv|mp4|webm|mp3|wav)$/i;
const FICON = f => /\.(png|jpe?g|gif|webp|ico)$/i.test(f) ? '🖼️' : /\.svg$/i.test(f) ? '🎨' : /\.pdf$/i.test(f) ? '📄' : /\.html?$/i.test(f) ? '🌐' : /\.(xlsx?|csv|ods)$/i.test(f) ? '📊' : /\.(docx?|odt|md|txt)$/i.test(f) ? '📝' : /\.(mp4|mov|webm)$/i.test(f) ? '🎬' : /\.(mp3|wav|m4a)$/i.test(f) ? '🎵' : '📁';
const fileUrl = f => '/archivo?path=' + encodeURIComponent(f);
function fileChips(files = [], title = 'Archivos') {
  files = (files || []).filter(Boolean);
  if (!files.length) return '';
  const imgs = files.filter(f => IMG.test(f));
  return `<div class="files-box"><div class="files-h">${esc(title)} <span>${files.length}</span></div>
    ${imgs.length ? `<div class="thumbs">${imgs.slice(0, 8).map(f => `<a href="${fileUrl(f)}" target="_blank" rel="noopener" title="${esc(f)}"><img src="${fileUrl(f)}" alt="${esc(f.split(/[\\/]/).pop())}" loading="lazy"></a>`).join('')}</div>` : ''}
    ${files.map(f => { const name = f.split(/[\\/]/).pop(); return `<div class="file-row"><span class="fi">${FICON(f)}</span><span class="fn" title="${esc(f)}">${esc(name)}</span>
      ${VIEW.test(f) ? `<a class="btn sm" href="${fileUrl(f)}" target="_blank" rel="noopener">Abrir</a>` : `<button class="btn sm" data-action="open-file" data-path="${esc(f)}">Abrir</button>`}
      <button class="btn sm ghost" data-action="reveal-file" data-path="${esc(f)}" title="Abrir la carpeta que lo contiene">Carpeta</button></div>`; }).join('')}</div>`;
}

// ---------- conversaciones con ELIOT ----------
let threadId = null, TH = null, THREADS = [], threadFilter = '', attachments = [];
const thKey = () => 'eliot.thread.' + officeId;
function loadThreadId() { try { return Number(localStorage.getItem(thKey()) || 0) || null; } catch { return null; } }
function saveThreadId(id) { threadId = id; try { id ? localStorage.setItem(thKey(), id) : localStorage.removeItem(thKey()); } catch {} }
async function loadThreads() { try { THREADS = await api('threads'); } catch { THREADS = []; } return THREADS; }
async function openThread(id, { scrollTo } = {}) {
  saveThreadId(id); TH = null; attachments = [];
  if (tab !== 'director') switchTab('director'); else renderPanel(true);
  await refreshThread(true, scrollTo);
}
let thBusy = false, thAgain = false;
async function refreshThread(scroll = false, scrollTo = null) {
  if (tab !== 'director') return;
  if (thBusy) { thAgain = true; return; }
  thBusy = true;
  try {
    await loadThreads();
    if (threadId && !THREADS.find(t => t.id === threadId)) saveThreadId(null);
    TH = threadId ? await api(`threads/${threadId}`) : null;
    drawThreadHeader(); drawThreadList(); drawFeed(scroll, scrollTo);
  } catch (e) { console.error(e); }
  thBusy = false;
  if (thAgain) { thAgain = false; refreshThread(); }
}
function drawThreadHeader() {
  const H = $('#thHead'); if (!H) return;
  const proj = TH?.project?.name || (TH ? 'Sin proyecto' : null);
  H.innerHTML = `<button class="th-pick" data-action="toggle-threads" title="Ver conversaciones">
      <span class="th-title">${TH ? esc(TH.title || 'Conversación') : 'Nueva conversación'}</span>
      <span class="th-proj">${TH ? esc(proj) : 'Elige el proyecto abajo'} ▾</span></button>
    <button class="icon-btn" data-action="new-thread" title="Nueva conversación" aria-label="Nueva conversación">＋</button>
    <button class="icon-btn" data-action="toggle-wide" title="Ampliar el chat" aria-label="Ampliar el chat">${document.body.classList.contains('wide-chat') ? '⇥' : '⇤'}</button>`;
  const C = $('#goalProject');
  if (C) C.classList.toggle('hidden', !!TH);
}
function drawThreadList() {
  const L = $('#thList'); if (!L || L.classList.contains('hidden')) return;
  const q = threadFilter.toLowerCase();
  const visible = THREADS.filter(t => !t.archived && (!q || (t.title || '').toLowerCase().includes(q) || (t.project || '').toLowerCase().includes(q) || (t.last || '').toLowerCase().includes(q)));
  const groups = {};
  for (const t of visible) (groups[t.project || 'Sin proyecto'] ||= []).push(t);
  L.querySelector('.th-items').innerHTML = Object.entries(groups).map(([g, list]) => `<div class="th-group">${esc(g)}</div>${list.map(t => `
    <div class="th-item ${t.id === threadId ? 'on' : ''}" data-action="open-thread" data-id="${t.id}">
      <div class="row between"><b>${t.pinned ? '📌 ' : ''}${esc(t.title || 'Conversación')}</b>${t.active ? '<span class="badge s-running">en marcha</span>' : `<span class="faint small">${when(t.updated_at)}</span>`}</div>
      <div class="small muted th-last">${esc(t.last || 'Sin mensajes')}</div>
      <div class="th-tools"><a href="#" data-action="rename-thread" data-id="${t.id}">Renombrar</a><a href="#" data-action="pin-thread" data-id="${t.id}">${t.pinned ? 'Desfijar' : 'Fijar'}</a><a href="#" data-action="archive-thread" data-id="${t.id}">Archivar</a></div>
    </div>`).join('')}`).join('') || '<div class="empty">No hay conversaciones todavía.</div>';
}
function drawFeed(scroll = false, scrollTo = null) {
  const F = $('#goalList'); if (!F) return;
  if (!TH || !TH.goals.length) {
    F.innerHTML = `<div class="hello"><b>${TH ? esc(TH.title || 'Conversación nueva') : 'Hola, soy ELIOT'}</b>${TH?.project ? `Hablamos del proyecto <b style="display:inline;font:inherit">${esc(TH.project.name)}</b>. ` : ''}Pídeme lo que necesites. Si es una pregunta te contesto yo; si es trabajo, lo reparto y te aviso cuando esté. Puedes pedir varias cosas a la vez y arrastrar archivos aquí.
      <div class="pill-row">${['¿Qué hay en este proyecto?', 'Investiga a mi competencia', 'Prepara un email de venta'].map(x => `<button data-action="suggest" data-text="${esc(x)}">${esc(x)}</button>`).join('')}</div></div>`;
    return;
  }
  const near = F.scrollHeight - F.scrollTop - F.clientHeight < 90;
  const sig = JSON.stringify(TH.goals.map(g => [g.id, g.status, g.messages.length, g.tasks.done, g.files.length, g.spend?.n]));
  if (F.dataset.sig === sig && !scroll) return;
  F.dataset.sig = sig;
  if (TH.memory) F.dataset.mem = TH.memory;
  F.innerHTML = (TH.memory ? `<details class="memory"><summary>Lo que ELIOT recuerda de esta conversación</summary><div class="small" style="white-space:pre-wrap">${esc(TH.memory)}</div><button class="btn sm ghost" data-action="edit-memory">Editar</button></details>` : '') +
    TH.goals.map(g => {
      const out = g.messages.filter(m => m.role !== 'owner');
      const owners = g.messages.filter(m => m.role === 'owner');
      const live = ['planning', 'running', 'reporting'].includes(g.status);
      const parts = [];
      // el primer mensaje del propietario y, si hubo preguntas, la conversación intercalada
      for (const m of g.messages) {
        if (m.role === 'owner') parts.push(`<div class="bubble me" id="${m === owners[0] ? 'goal-' + g.id : ''}"><div class="who">${when(m.created_at)}${g.importance === 'critical' && m === owners[0] ? ' · máxima calidad' : ''}${g.source === 'automation' ? ' · automático' : ''}</div>${esc(m.text)}</div>`);
        else parts.push(`<div class="bubble eliot"><div class="who">ELIOT · ${hhmm(m.created_at)}</div><div class="md">${md(m.text)}</div></div>`);
      }
      const running = g.tasks.running.length ? `<div class="small muted">${g.tasks.running.map(r => `${esc(r.who || '')} trabajando en «${esc(r.title)}»`).join('<br>')}</div>` : '';
      parts.push(`<div class="goal-foot">
        <span class="badge s-${g.status}">${GOAL_ST[g.status] || g.status}</span>
        ${g.tasks.total ? `<span class="small muted">${g.tasks.done} de ${g.tasks.total} tareas</span>` : ''}
        ${live && !out.length ? '<span class="typing">ELIOT está pensando…</span>' : ''}
        ${g.spend?.n ? `<span class="spend" title="Modelos: ${esc((g.spend.models || '').replace(/,/g, ', '))}">${modelBadge(g.spend.models)} · ${money(g.spend.c)}</span>` : ''}
      </div>
      ${g.tasks.total && g.status === 'running' ? `<div class="progress"><i style="width:${Math.round(g.tasks.done / g.tasks.total * 100)}%"></i></div>${running}` : ''}
      ${g.status === 'needs_info' ? `<div class="row" style="margin-top:6px"><input type="text" class="grow" id="ans${g.id}" placeholder="Responde a ELIOT"><button class="btn primary sm" data-action="answer-goal" data-id="${g.id}">Responder</button></div>` : ''}
      ${fileChips(g.files, 'Archivos creados')}
      <div class="acts">
        ${g.tasks.total ? `<button class="btn sm" data-action="view-goal" data-id="${g.id}">Ver detalle</button>` : ''}
        ${g.needs_report || g.pdf ? `<a class="btn sm" href="/informe/${g.id}.pdf" target="_blank" rel="noopener">Informe PDF</a>` : ['done', 'failed'].includes(g.status) && g.tasks.total ? `<a class="btn sm ghost" href="/informe/${g.id}.pdf" target="_blank" rel="noopener" title="ELIOT no lo creyó necesario. Crearlo usa un poco de tu plan.">Crear informe</a>` : ''}
        ${live || g.status === 'needs_info' ? `<button class="btn sm ghost" data-action="cancel-goal" data-id="${g.id}">Cancelar</button>` : ''}
      </div>`);
      return `<div class="goal ${live ? 'live' : ''}">${parts.join('')}</div>`;
    }).join('');
  if (scrollTo && document.getElementById('goal-' + scrollTo)) document.getElementById('goal-' + scrollTo).scrollIntoView({ block: 'start' });
  else if (near || scroll) F.scrollTop = F.scrollHeight;
}
function bindComposer() {
  const C = $('#composer'), inp = $('#attachInput');
  if (inp) inp.onchange = e => { uploadFiles([...e.target.files]); e.target.value = ''; };
  if (C) {
    C.addEventListener('dragover', e => { e.preventDefault(); C.classList.add('drop'); });
    C.addEventListener('dragleave', () => C.classList.remove('drop'));
    C.addEventListener('drop', e => { e.preventDefault(); C.classList.remove('drop'); uploadFiles([...e.dataTransfer.files]); });
  }
  const sr = $('#thSearch'); if (sr) sr.oninput = () => { threadFilter = sr.value; drawThreadList(); };
}
function drawAttachments() {
  const A = $('#attachList'); if (!A) return;
  A.innerHTML = attachments.map((a, i) => `<span class="att">${FICON(a.name)} ${esc(a.name)}<button data-action="unattach" data-i="${i}" aria-label="Quitar">×</button></span>`).join('');
  A.classList.toggle('hidden', !attachments.length);
}
async function uploadFiles(files) {
  if (!threadId) {
    // primera vez: crear la conversación para saber en qué carpeta guardar
    const r = await post('threads', { project_id: Number(val('goalProject')) || null });
    saveThreadId(r.id); await refreshThread();
  }
  for (const f of files) {
    try {
      const r = await fetch(`/api/upload?office=${officeId}&thread=${threadId}`, { method: 'POST', headers: { 'x-filename': encodeURIComponent(f.name) }, body: f }).then(r => r.json());
      if (r.error) throw new Error(r.error);
      attachments.push(r); drawAttachments();
    } catch (e) { toast('No se pudo adjuntar ' + esc(f.name) + ': ' + esc(e.message), true); }
  }
}

// ---------- bandeja de avisos (todas las oficinas, guardada) ----------
const NICON = { done: '✅', chat: '💬', reply: '👔', report: '📋', plan: '🗂️', approval: '🔴', question: '❓', error: '⚠️', blueprint: '🏢', info: '🔔' };
let NOTIFS = { list: [], unread: [] }, notifFilter = 'all';
async function loadNotifs() {
  try { NOTIFS = await api('notifications'); } catch { return; }
  const total = NOTIFS.unread.reduce((s, u) => s + u.n, 0);
  $('#bellCount').textContent = total ? (total > 99 ? '99+' : total) : '';
  const os = $('#officeSelect');
  if (os) for (const o of os.options) { const u = NOTIFS.unread.find(x => String(x.office_id) === o.value); const base = o.textContent.replace(/ \(\d+\)$/, ''); o.textContent = u && Number(o.value) !== officeId ? `${base} (${u.n})` : base; }
  if (!$('#notifPanel').classList.contains('hidden')) renderNotifPanel();
  const box = $('#inboxList'); if (box) box.innerHTML = notifItems(NOTIFS.list.filter(n => n.office_id === officeId).slice(0, 40));
}
function notifItems(list) {
  return list.map(n => `<div class="notif ${n.read ? '' : 'unread'}" data-action="open-notif" data-id="${n.id}">
    <div class="ni">${NICON[n.kind] || '🔔'}</div>
    <div><div class="nt">${esc(n.title)}</div>${n.text ? `<div class="nx">${esc(n.text)}</div>` : ''}
    <div class="nm">${n.office_id !== officeId ? `<span class="office-tag">${esc(n.office)}</span>` : ''}${when(n.created_at)}</div></div></div>`).join('') || '<div class="empty">No hay avisos.</div>';
}
function renderNotifPanel() {
  const list = notifFilter === 'all' ? NOTIFS.list : NOTIFS.list.filter(n => n.office_id === officeId);
  $('#notifPanel').innerHTML = `<div class="row between" style="margin-bottom:8px"><b>🔔 Avisos</b>
    <div class="row"><div class="pill-row"><button data-action="notif-filter" data-f="all" class="${notifFilter === 'all' ? 'on' : ''}">Todas las oficinas</button><button data-action="notif-filter" data-f="this" class="${notifFilter === 'this' ? 'on' : ''}">Esta oficina</button></div>
    <button class="btn sm ghost" data-action="notif-read-all">Marcar leídos</button></div></div>${notifItems(list)}`;
}
function openNotif(n) {
  if (!n.read) post('notifications', { ids: [n.id] }).then(loadNotifs);
  const target = n.kind === 'chat' ? `emp:${n.employee_id}` : n.task_id && !n.goal_id ? `task:${n.task_id}` : n.goal_id ? `goal:${n.goal_id}` : n.kind === 'blueprint' || n.kind === 'approval' ? 'control' : n.employee_id ? `emp:${n.employee_id}` : 'control';
  $('#notifPanel').classList.add('hidden');
  if (n.office_id !== officeId) return goOffice(n.office_id, target);
  openTarget(target);
}
function openTarget(t) {
  const [k, id] = t.split(':');
  if (k === 'goal') { const g = S.goals.find(x => x.id === Number(id)); if (g?.thread_id) openThread(g.thread_id, { scrollTo: Number(id) }); else { switchTab('director'); viewGoal(id); } }
  else if (k === 'task') { switchTab('control'); viewTask(id); }
  else if (k === 'emp') openDrawer(Number(id), 'chat');
  else switchTab('control');
}

const ACTIONS = {
  'open-file': async el => { try { await post('open-file', { path: el.dataset.path }); toast('Abriendo ' + esc(el.dataset.path.split(/[\\/]/).pop())); } catch (e) { toast(esc(e.message), true); } },
  'reveal-file': async el => { try { await post('open-file', { path: el.dataset.path, reveal: true }); } catch (e) { toast(esc(e.message), true); } },
  'restore-list': async () => {
    const list = await api('backups');
    const wasLocked = $('#modal').dataset.locked;
    modal(`<div class="row between"><h1>Recuperar una copia</h1><button class="btn ghost" data-action="${wasLocked ? 'wiz-back' : 'close-modal'}">✕</button></div>
      <p class="muted small">ELIOT guarda una copia al arrancar, cada día y antes de cambios grandes. Al recuperar una, ELIOT se reinicia y vuelve a ese momento. La situación actual también se guarda como copia, por si te arrepientes.</p>
      ${list.map(b => `<div class="row between" style="padding:8px 0;border-bottom:1px solid var(--line)"><div><b>${new Date(b.mtime).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' })}</b><div class="small faint">${esc(b.file)} · ${Math.round(b.size / 1024)} KB</div></div><button class="btn sm primary" data-action="restore-do" data-file="${esc(b.file)}">Recuperar</button></div>`).join('') || '<div class="empty">No hay copias en este ordenador.</div>'}`, true);
  },
  'wiz-back': async () => wizard(await api('bootstrap'), 1),
  'restore-do': async el => {
    if (!confirm('ELIOT volverá a como estaba en esa copia y se reiniciará. ¿Seguir?')) return;
    await post('backups/restore', { file: el.dataset.file });
    $('#modalBox').innerHTML = '<h1>Recuperando…</h1><p class="muted">ELIOT se está reiniciando con tu copia. La página se recargará sola.</p>';
    const wait = async () => { try { const b = await fetch('/api/bootstrap').then(r => r.json()); if (b.offices) { location.href = location.pathname; return; } } catch {} setTimeout(wait, 1200); };
    setTimeout(wait, 2500);
  },
  'set-saving': async el => { await patch('settings', { saving: el.dataset.v }); toast('Modo de gasto: ' + el.textContent); refresh(); },
  'toggle-theme': () => { const order = ['auto', 'light', 'dark']; const next = order[(order.indexOf(themePref()) + 1) % 3]; try { localStorage.setItem('eliot.theme', next); } catch {} applyTheme(); toast('Tema ' + THEME_LABEL[next]); },
  'add-root': () => { const v = val('rootNew'); if (!v) return toast('Escribe o elige una carpeta', true); saveRoots([...(S.settings.roots || []), v]); $('#rootNew').value = ''; },
  'add-home': async () => { const b = await api('bootstrap'); if (confirm(`ELIOT podrá leer toda tu carpeta de usuario (${b.home}). ¿Seguir?`)) saveRoots([...(S.settings.roots || []), b.home]); },
  'del-root': el => saveRoots((S.settings.roots || []).filter(r => r !== el.dataset.path)),
  'toggle-more': () => $('#moreMenu').classList.toggle('hidden'),
  'suggest': el => { $('#goalText').value = el.dataset.text; $('#goalText').focus(); },
  'open-emp': el => { const id = Number(el.dataset.id); const e = S.employees.find(x => x.id === id); office.focusOn?.(id); openDrawer(id); },
  'notif-read-all-office': async () => { await post('notifications', { all: true, office_id: officeId }); loadNotifs(); },
  'toggle-notifs': () => { const p = $('#notifPanel'); p.classList.toggle('hidden'); if (!p.classList.contains('hidden')) { renderNotifPanel(); loadNotifs(); } },
  'notif-filter': el => { notifFilter = el.dataset.f; renderNotifPanel(); },
  'notif-read-all': async () => { await post('notifications', { all: true, ...(notifFilter === 'this' ? { office_id: officeId } : {}) }); loadNotifs(); },
  'open-notif': el => { const n = NOTIFS.list.find(x => x.id === Number(el.dataset.id)); if (n) openNotif(n); },
  'bp-view': async el => {
    const b = await api(`blueprints/${el.dataset.id}`); const j = b.json;
    modal(`<div class="row between"><h1>${esc(j.nombre)}</h1><button class="btn ghost" data-action="close-modal">✕</button></div>
      <p class="muted">${esc(j.cliente)}${j.sector ? ' · ' + esc(j.sector) : ''}</p><p>${esc(j.descripcion)}</p>
      <h2>Jefe</h2><div class="card"><b>👑 ${esc(j.jefe.nombre)}</b><div class="small muted">${esc(j.jefe.funciones)}</div></div>
      <h2>Equipo (${j.empleados.length})</h2>
      ${j.departamentos.map(d => `<h3 style="color:${esc(d.color)}">■ ${esc(d.nombre)}</h3>${j.empleados.filter(e => e.departamento === d.nombre).map(e => `<div class="card"><b>${esc(e.nombre)}</b> · ${esc(e.cargo)}<div class="small muted">${esc(e.funciones)}</div><div class="small faint">Herramientas: ${e.herramientas.join(', ') || 'ninguna'}</div></div>`).join('')}`).join('')}
      ${j.proyectos.length ? `<h2>Proyectos iniciales</h2>${j.proyectos.map(p => `<div class="small">📁 <b>${esc(p.nombre)}</b> ${esc(p.descripcion)}</div>`).join('')}` : ''}
      ${j.instrucciones_generales ? `<h2>Reglas de la empresa</h2><div class="card small">${esc(j.instrucciones_generales)}</div>` : ''}
      ${j.presupuesto ? `<h2>Presupuesto</h2><div class="card">Instalación: <b>${esc(j.presupuesto.instalacion_eur ?? '—')} €</b> · Mensual: <b>${esc(j.presupuesto.mensual_eur ?? '—')} €</b><div class="small muted">${esc(j.presupuesto.notas || '')}</div></div>` : ''}
      <div class="row" style="margin-top:14px"><button class="btn gold" data-action="bp-create" data-id="${b.id}">🏢 Crear oficina</button><a class="btn" href="/api/blueprints/${b.id}/download?office=${officeId}">⬇️ Archivo para el cliente</a></div>`, true);
  },
  'bp-create': async el => {
    if (!confirm('¿Crear esta oficina? Será una oficina nueva y separada en este ordenador (tu oficina actual no cambia).')) return;
    const r = await post(`blueprints/${el.dataset.id}/create`);
    closeModal(); refresh();
    if (confirm('Oficina creada. ¿Quieres entrar ahora en ella? (Puedes volver con el selector de oficina de arriba)')) goOffice(r.id);
  },
  'bp-del': async el => { if (confirm('¿Eliminar este diseño?')) { await del(`blueprints/${el.dataset.id}`); renderBlueprints(); } },
  'import-folders': () => importFolders(S.dataDir ? '' : ''),
  'import-browse': el => importFolders(el.dataset.path),
  'import-do': async () => {
    const sel = [...document.querySelectorAll('.imp:checked:not(:disabled)')].map(x => x.value);
    if (!sel.length) return toast('Marca al menos una carpeta', true);
    for (const folder of sel) await post('projects', { name: folder.split(/[\\/]/).pop(), folder });
    closeModal(); toast(`✅ ${sel.length} proyecto(s) importado(s)`); refresh();
  },
  'tab': el => switchTab(el.dataset.tab),
  'new-goal': () => { switchTab('director'); setTimeout(() => $('#goalText')?.focus(), 50); },
  'send-goal': async () => {
    let text = val('goalText'); if (!text && !attachments.length) return toast('Escribe qué necesitas', true);
    if (attachments.length) text = `${text || 'Mira estos archivos'}\n\nArchivos adjuntos:\n${attachments.map(a => '- ' + a.path).join('\n')}`;
    $('#goalText').value = '';
    const r = await post('goals', { text, thread_id: threadId, project_id: Number(val('goalProject')) || null, importance: val('goalImportance') });
    attachments = []; drawAttachments(); $('#goalImportance').value = 'normal';
    saveThreadId(r.thread_id); await refreshThread(true);
  },
  'toggle-threads': () => { const L = $('#thList'); L.classList.toggle('hidden'); if (!L.classList.contains('hidden')) { drawThreadList(); $('#thSearch').focus(); } },
  'open-thread': el => { $('#thList')?.classList.add('hidden'); openThread(Number(el.dataset.id)); },
  'new-thread': () => { saveThreadId(null); TH = null; attachments = []; $('#thList')?.classList.add('hidden'); renderPanel(true); bindComposer(); refreshThread(); setTimeout(() => $('#goalText')?.focus(), 50); },
  'toggle-wide': () => { document.body.classList.toggle('wide-chat'); try { localStorage.setItem('eliot.wide', document.body.classList.contains('wide-chat') ? '1' : ''); } catch {} drawThreadHeader(); office?._resize?.(); window.dispatchEvent(new Event('resize')); },
  'rename-thread': async el => { const t = THREADS.find(x => x.id === Number(el.dataset.id)); const n = prompt('Nombre de la conversación', t?.title || ''); if (n) { await patch(`threads/${el.dataset.id}`, { title: n }); refreshThread(); } },
  'pin-thread': async el => { const t = THREADS.find(x => x.id === Number(el.dataset.id)); await patch(`threads/${el.dataset.id}`, { pinned: t?.pinned ? 0 : 1 }); refreshThread(); },
  'archive-thread': async el => { if (!confirm('¿Archivar esta conversación? No se borra nada.')) return; await patch(`threads/${el.dataset.id}`, { archived: 1 }); if (Number(el.dataset.id) === threadId) saveThreadId(null); refreshThread(); },
  'unattach': el => { attachments.splice(Number(el.dataset.i), 1); drawAttachments(); },
  'edit-memory': async () => { const n = prompt('Lo que ELIOT recuerda de esta conversación (una cosa por línea):', TH?.memory || ''); if (n !== null) { await patch(`threads/${threadId}`, { memory: n }); refreshThread(true); } },
  'answer-goal': async el => { const t = val('ans' + el.dataset.id); if (!t) return; await post(`goals/${el.dataset.id}/answer`, { text: t }); refreshThread(true); },
  'cancel-goal': async el => { if (confirm('¿Cancelar este encargo y detener sus tareas?')) { await post(`goals/${el.dataset.id}/cancel`); refreshThread(); } },
  'view-goal': el => viewGoal(el.dataset.id),
  'view-task': el => viewTask(el.dataset.id),
  'cancel-task': async el => { await post(`tasks/${el.dataset.id}/cancel`); refresh(); },
  'retry-task': async el => { await post(`tasks/${el.dataset.id}/retry`); refresh(); },
  'approve': async el => { await post(`approvals/${el.dataset.id}`, { approve: true, note: val('note' + el.dataset.id) }); refresh(); },
  'reject': async el => { await post(`approvals/${el.dataset.id}`, { approve: false, note: val('note' + el.dataset.id) }); refresh(); },
  'report-changes': async el => { const n = prompt('¿Qué quieres que cambie ELIOT?'); if (n) { await post(`approvals/${el.dataset.id}`, { approve: true, note: n }); toast('ELIOT prepara las correcciones'); refresh(); } },
  'emergency': async () => { if (confirm('¿Detener TODA la actividad de la oficina ahora?')) { await post('emergency', { on: true }); refresh(); } },
  'resume': async () => { await post('emergency', { on: false }); refresh(); },
  'toggle-view': () => { localStorage.setItem('eliot.view', (localStorage.getItem('eliot.view') || '3d') === '3d' ? '2d' : '3d'); location.reload(); },
  'zoom-in': () => office.zoom(1.2), 'zoom-out': () => office.zoom(1 / 1.2), 'zoom-fit': () => office.fit(),
  'close-drawer': closeDrawer, 'close-modal': () => { delete $('#modal').dataset.locked; closeModal(); },
  'send-chat': async () => {
    const text = val('chatText'); if (!text) return;
    $('#chatText').value = '';
    try { await post(`employees/${drawerEmp}/chat`, { text, project_id: Number(val('chatProject')) || null }); } catch (e) { toast(e.message, true); }
    setTimeout(() => loadDrawer(false), 300);
  },
  'reset-chat': async () => { if (confirm('¿Borrar esta conversación con este empleado (solo la de este proyecto)?')) { await post(`employees/${drawerEmp}/reset-chat`, { project_id: drawerProject || 0 }); loadDrawer(true); } },
  'emp-task': () => taskForm(drawerEmp),
  'emp-pause': async () => { const e = S.employees.find(x => x.id === drawerEmp); await post(`employees/${drawerEmp}/pause`, { paused: !e.paused }); refresh(); },
  'emp-stop': async () => { await post(`employees/${drawerEmp}/stop`); toast('Detenido'); refresh(); },
  'save-emp': async () => {
    const b = {}; ['name', 'role', 'specialty', 'personality', 'functions', 'instructions', 'objectives', 'color'].forEach(k => b[k] = $('#e_' + k).value);
    b.department_id = Number($('#e_department_id').value);
    await patch(`employees/${drawerEmp}`, b); toast('Ficha guardada'); refresh();
  },
  'save-emp-ai': async () => {
    await patch(`employees/${drawerEmp}`, { tier: val('e_tier'), engine_pref: val('e_engine_pref'), model_override: val('e_model_override') || null,
      tools: [...document.querySelectorAll('.e_tool:checked')].map(x => x.value), approval_tools: [...document.querySelectorAll('.e_appr:checked')].map(x => x.value) });
    toast('Guardado'); refresh();
  },
  'del-emp': async () => { if (confirm('¿Despedir a este empleado? Sus tareas pendientes se cancelan.')) { await del(`employees/${drawerEmp}`); closeDrawer(); refresh(); } },
  'add-knowledge': async () => { if (!val('k_content')) return; await post(`employees/${drawerEmp}/knowledge`, { title: val('k_title'), content: $('#k_content').value }); loadDrawer(true); },
  'del-knowledge': async el => { await del(`knowledge/${el.dataset.id}`); loadDrawer(true); },
  'new-task': () => taskForm(),
  'create-task': async () => {
    if (!val('t_title')) return toast('Pon un título', true);
    await post('tasks', { employee_id: Number(val('t_emp')), title: val('t_title'), description: $('#t_desc').value || val('t_title'), project_id: Number(val('t_proj')) || null, importance: val('t_imp'), requires_approval: $('#t_appr').checked });
    closeModal(); toast('Tarea asignada'); refresh();
  },
  'new-project': () => projectForm(),
  'edit-project': el => projectForm(S.projects.find(p => p.id === Number(el.dataset.id))),
  'save-project': async el => {
    const b = { name: val('p_name'), description: $('#p_desc').value, objectives: $('#p_obj').value, instructions: $('#p_inst').value, folder: val('p_folder') || null };
    if (!b.name) return toast('Pon un nombre', true);
    try { el.dataset.id ? await patch(`projects/${el.dataset.id}`, b) : await post('projects', b); closeModal(); toast('✅ Proyecto guardado: ' + esc(b.name)); refresh(); }
    catch (e) { $('#projErr').classList.remove('hidden'); $('#projErr').innerHTML = `⚠️ ${esc(e.message)}<br><span class="small muted">Pulsa «Elegir…» para seleccionar la carpeta en vez de escribirla.</span>`; }
  },
  'del-project': async el => { if (confirm('¿Quitar el proyecto de ELIOT? (No se borra ningún archivo)')) { await del(`projects/${el.dataset.id}`); closeModal(); refresh(); } },
  'open-project': el => post(`projects/${el.dataset.id}/open`),
  'open-path': el => post('open-folder', { path: el.dataset.path }),
  'goal-for-project': el => { switchTab('director'); setTimeout(() => { $('#goalProject').value = el.dataset.id; $('#goalText').focus(); }, 50); },
  'focus-project': el => { $('#projectFocus').value = el.dataset.id; office.focusProject = Number(el.dataset.id); },
  'pick-folder': el => folderPicker(el.dataset.target),
  'browse': el => folderPicker(el.dataset.target, el.dataset.path),
  'choose-folder': el => { $('#' + el.dataset.target).value = el.dataset.path; $('#folderPicker').innerHTML = ''; if (el.dataset.target === 'w_pfolder' && !val('w_pname')) $('#w_pname').value = el.dataset.path.split(/[\\/]/).pop(); },
  'new-automation': () => automationForm(),
  'edit-auto': el => automationForm(S.automations.find(a => a.id === Number(el.dataset.id))),
  'save-auto': async el => {
    const b = { name: val('a_name'), prompt: $('#a_prompt').value, employee_id: Number(val('a_emp')) || null, project_id: Number(val('a_proj')) || null,
      schedule_kind: val('a_kind'), at_time: val('a_time'), weekday: Number(val('a_wd')), every_minutes: Number(val('a_every')), enabled: 1 };
    if (!b.name || !b.prompt) return toast('Pon nombre y qué tiene que hacer', true);
    el.dataset.id ? await patch(`automations/${el.dataset.id}`, b) : await post('automations', b); closeModal(); refresh();
  },
  'toggle-auto': async el => { const a = S.automations.find(x => x.id === Number(el.dataset.id)); await patch(`automations/${a.id}`, { enabled: a.enabled ? 0 : 1 }); refresh(); },
  'run-auto': async el => { await post(`automations/${el.dataset.id}/run`); toast('Se ejecutará en unos segundos'); },
  'del-auto': async el => { if (confirm('¿Eliminar automatización?')) { await del(`automations/${el.dataset.id}`); refresh(); } },
  'refresh-engines': async () => { await post('engines/refresh'); toast('IA detectadas de nuevo'); refresh(); },
  'save-settings': async () => {
    const routing = {}; ['low', 'normal', 'critical'].forEach(k => routing[k] = val('route_' + k).split(',').map(s => s.trim()).filter(Boolean));
    await patch('settings', { routing, limit_threshold: Number(val('set_limit')) / 100, concurrency: Number(val('set_conc')), task_timeout_min: Number(val('set_timeout')),
      max_tasks_per_goal: Number(val('set_maxtasks')), max_temps: Number(val('set_temps')), daily_budget_usd: Number(val('set_budget')), global_instructions: $('#set_global').value, office_name: val('set_name') });
    toast('Ajustes guardados'); refresh();
  },
  'new-employee': () => employeeForm(),
  'create-employee': async () => {
    if (!val('n_name')) return toast('Pon un nombre', true);
    const r = await post('employees', { name: val('n_name'), role: val('n_role'), department_id: Number(val('n_dept')), specialty: val('n_spec'), functions: $('#n_func').value, color: $('#n_color').value });
    closeModal(); await refresh(); openDrawer(r.id, 'profile');
  },
  'apply-jefe': async () => { if (confirm('Esto sustituye a todo el equipo actual por: ELIOT (jefe) + Valeria, Carla, Lucía y Álex. Los proyectos, encargos e historial se conservan. ¿Seguir?')) { await post('apply-template', { template: 'jefe' }); toast('Oficina reorganizada'); location.reload(); } },
  'ensure-teams': async () => { const r = await post('ensure-teams'); toast(r.added.length ? '👥 Contratados: ' + esc(r.added.join(', ')) : 'Los equipos ya estaban completos'); refresh(); },
  'new-department': async () => { const n = prompt('Nombre del departamento'); if (n) { await post('departments', { name: n }); refresh(); } },
  'backup': async () => { const r = await post('backup'); toast('Copia guardada: ' + esc(r.file)); },
  'changes': async () => {
    const c = await api('changes');
    modal(`<div class="row between"><h1>Historial de cambios</h1><button class="btn ghost" data-action="close-modal">✕</button></div>${c.map(x => `<div class="card small"><b>${esc(x.entity)} #${x.entity_id} · ${esc(x.field)}</b> <span class="faint">${when(x.created_at)}</span><div class="muted">Antes: ${esc(x.old_value || '—').slice(0, 200)}</div><div>Ahora: ${esc(x.new_value || '—').slice(0, 200)}</div></div>`).join('') || '<div class="empty">Sin cambios</div>'}`, true);
  },
  'switch-office': () => { const v = Number($('#officeSwitch').value); if (v) goOffice(v); },
  'new-office': async () => { W = { allowClose: true, started: false }; const b = await api('bootstrap'); wizard(b); },
  'wiz-cancel': () => { delete $('#modal').dataset.locked; closeModal(); },
  'wiz': el => {
    const step = Number(el.dataset.step);
    if ($('#w_owner')) { W.owner = val('w_owner'); W.name = val('w_name'); if (step === 2 && !W.name) return toast('Ponle nombre a tu oficina', true); }
    const tpl = document.querySelector('input[name=w_tpl]:checked'); if (tpl) W.template = tpl.value;
    wizard(null, step);
  },
  'wiz-detect': async () => { await post('engines/refresh').catch(() => {}); const b = await api('bootstrap'); W.engines = b.engines; wizard(null, 2); },
  'wiz-add-proj': () => { if (!val('w_pname') && val('w_pfolder')) $('#w_pname').value = val('w_pfolder').split(/[\\/]/).pop(); if (!val('w_pname')) return toast('Escribe un nombre o elige una carpeta', true); W.projects.push({ name: val('w_pname'), folder: val('w_pfolder') || null }); wizard(null, 4); },
  'wiz-del-proj': el => { W.projects.splice(Number(el.dataset.i), 1); wizard(null, 4); },
  'wiz-finish': async () => {
    if (val('w_pname')) W.projects.push({ name: val('w_pname'), folder: val('w_pfolder') || null });
    const r = await api('offices', { method: 'POST', body: { name: W.name || 'Mi oficina', owner: W.owner, template: W.template, projects: W.projects } });
    goOffice(r.id);
  },
};

document.addEventListener('click', async ev => {
  const t = ev.target.closest('[data-tab]');
  if (t && t.closest('#tabs')) return switchTab(t.dataset.tab);
  const dt = ev.target.closest('[data-dtab]');
  if (dt) { drawerTab = dt.dataset.dtab; document.querySelectorAll('#dTabs button').forEach(b => b.classList.toggle('active', b === dt)); return loadDrawer(true); }
  const f = ev.target.closest('#taskFilter button');
  if (f) { document.querySelectorAll('#taskFilter button').forEach(b => b.classList.toggle('on', b === f)); return LIVE.control(); }
  const a = ev.target.closest('[data-action]');
  if (!ev.target.closest('#notifPanel') && a?.dataset.action !== 'toggle-notifs') $('#notifPanel').classList.add('hidden');
  if (!ev.target.closest('.more')) $('#moreMenu').classList.add('hidden');
  if (!a) { if (ev.target.id === 'modal') closeModal(); return; }
  ev.preventDefault();
  try { await ACTIONS[a.dataset.action]?.(a); } catch (e) { toast(esc(e.message), true); }
});
document.addEventListener('keydown', ev => {
  if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) {
    if (ev.target.id === 'goalText') ACTIONS['send-goal']();
    if (ev.target.id === 'chatText') ACTIONS['send-chat']();
  }
  if (ev.key === 'Enter' && !ev.shiftKey && !ev.metaKey && !ev.ctrlKey && ['goalText', 'chatText'].includes(ev.target.id) && !ev.isComposing) { ev.preventDefault(); ACTIONS[ev.target.id === 'goalText' ? 'send-goal' : 'send-chat'](); return; }
  if (ev.key === 'Enter' && ev.target.id?.startsWith('ans')) ACTIONS['answer-goal']({ dataset: { id: ev.target.id.slice(3) } });
  if (ev.key === 'Escape') { if (!$('#modal').classList.contains('hidden')) closeModal(); else closeDrawer(); }
});
$('#projectFocus').addEventListener('change', e => { office.focusProject = Number(e.target.value) || null; });

// selector de oficinas en ajustes
const _settings = LIVE.settings;
LIVE.settings = () => { _settings(); renderRoots(); renderBlueprints(); const inp = $('#importOffice'); if (inp && !inp.dataset.bound) { inp.dataset.bound = 1; inp.onchange = ev => importOfficeFile(ev.target.files[0]); } const sel = $('#officeSwitch'); if (sel && !sel.options.length) api('bootstrap').then(b => { sel.innerHTML = b.offices.map(o => `<option value="${o.id}" ${o.id === officeId ? 'selected' : ''}>${esc(o.name)}</option>`).join(''); }); };

boot();
