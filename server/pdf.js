// Informes completos en HTML y PDF (usa el Chrome/Edge/Chromium que ya tenga el ordenador).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { all, get, update, parseJSON, DATA_DIR } from './db.js';

export const REPORTS_DIR = path.join(DATA_DIR, 'informes');
fs.mkdirSync(REPORTS_DIR, { recursive: true });
export const baseUrl = () => `http://localhost:${process.env.ELIOT_PORT || 4700}`;
export const pdfLink = goalId => `${baseUrl()}/informe/${goalId}.pdf`;

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function md(src = '') {
  let h = esc(src);
  h = h.replace(/```([\s\S]*?)```/g, (_, c) => `<pre>${c}</pre>`);
  h = h.replace(/^#### (.*)$/gm, '<h4>$1</h4>').replace(/^### (.*)$/gm, '<h4>$1</h4>').replace(/^## (.*)$/gm, '<h3>$1</h3>').replace(/^# (.*)$/gm, '<h3>$1</h3>');
  h = h.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>').replace(/(^|\s)_([^_\n]+)_(?=\s|$)/gm, '$1<i>$2</i>').replace(/`([^`\n]+)`/g, '<code>$1</code>');
  h = h.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>');
  h = h.replace(/^(\|.*\|)\n\|[-:| ]+\|\n((?:\|.*\|\n?)*)/gm, (_, head, rows) => {
    const cells = r => r.split('|').slice(1, -1).map(c => c.trim());
    return `<table><tr>${cells(head).map(c => `<th>${c}</th>`).join('')}</tr>${rows.trim().split('\n').map(r => `<tr>${cells(r).map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`;
  });
  h = h.replace(/^(?:\s*[-*•] .*(?:\n|$))+/gm, m => '<ul>' + m.trim().split('\n').map(l => `<li>${l.replace(/^\s*[-*•] /, '')}</li>`).join('') + '</ul>');
  h = h.replace(/^(?:\s*\d+\. .*(?:\n|$))+/gm, m => '<ol>' + m.trim().split('\n').map(l => `<li>${l.replace(/^\s*\d+\. /, '')}</li>`).join('') + '</ol>');
  return h.replace(/\n{2,}/g, '<br><br>').replace(/(?<!>)\n(?!<)/g, '<br>');
}
const fmtDate = s => { if (!s) return ''; const d = new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z'); return d.toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' }); };
const ST = { pending: 'En cola', delegated: 'Repartida al equipo', running: 'En marcha', reviewing: 'En revisión', done: 'Hecha', failed: 'Fallida', cancelled: 'Cancelada', awaiting_approval: 'Esperando aprobación' };

export function reportHTML(goalId, { forPrint = false } = {}) {
  const g = get('SELECT * FROM goals WHERE id=?', goalId);
  if (!g) return null;
  const office = get('SELECT * FROM offices WHERE id=?', g.office_id);
  const project = g.project_id ? get('SELECT * FROM projects WHERE id=?', g.project_id) : null;
  const tasks = all(`SELECT t.*, e.name emp, e.role, d.name dept FROM tasks t LEFT JOIN employees e ON e.id=t.employee_id LEFT JOIN departments d ON d.id=e.department_id WHERE t.goal_id=? ORDER BY t.id`, goalId);
  const top = tasks.filter(t => !t.parent_id);
  const msgs = all('SELECT * FROM messages WHERE goal_id=? ORDER BY id', goalId);
  const acts = all('SELECT * FROM activity WHERE goal_id=? OR task_id IN (SELECT id FROM tasks WHERE goal_id=?) ORDER BY id', goalId, goalId);
  const usage = all('SELECT engine, model, COUNT(*) n, SUM(cost_usd) c, SUM(tokens_in) ti, SUM(tokens_out) tou FROM usage WHERE task_id IN (SELECT id FROM tasks WHERE goal_id=?) GROUP BY engine, model', goalId);
  const cost = tasks.reduce((s, t) => s + (t.cost_usd || 0), 0);
  const people = [...new Set(tasks.map(t => t.emp).filter(Boolean))];
  const taskBlock = (t, child = false) => `
    <div class="task ${child ? 'child' : ''}">
      <div class="th"><b>${esc(t.title)}</b><span class="st st-${t.status}">${ST[t.status] || t.status}</span></div>
      <div class="meta">👤 ${esc(t.emp || '—')}${t.role ? ' · ' + esc(t.role) : ''}${t.dept ? ' · ' + esc(t.dept) : ''}${t.engine ? ` · 🤖 ${esc(t.engine)} ${esc(t.model || '')}` : ''} · ${(t.cost_usd || 0).toFixed(3)} $${t.attempts > 1 ? ` · ${t.attempts} intentos` : ''}</div>
      <details ${forPrint ? 'open' : ''}><summary>Instrucciones</summary><div class="box">${md(t.description || '')}</div></details>
      ${t.review ? `<div class="review">🔍 ${esc(t.review)}</div>` : ''}
      ${t.error && t.status !== 'done' ? `<div class="err">⚠️ ${esc(t.error)}</div>` : ''}
      ${t.result ? `<div class="result">${md(t.result)}</div>` : ''}
      ${parseJSON(t.files, []).map(f => `<div class="file">📄 ${esc(f)}</div>`).join('')}
      ${tasks.filter(c => c.parent_id === t.id).map(c => taskBlock(c, true)).join('')}
    </div>`;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Informe ${goalId} · ${esc(office?.name)}</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  body { font: 13px/1.55 -apple-system, "Segoe UI", Inter, Arial, sans-serif; color: #111827; max-width: 900px; margin: 0 auto; padding: 24px; background: #fff; }
  header { border-bottom: 3px solid #e8c547; padding-bottom: 12px; margin-bottom: 18px; display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; }
  .logo { font: 800 26px/1 Arial, sans-serif; letter-spacing: 3px; color: #b8962b; }
  h1 { font-size: 20px; margin: 6px 0 0; } h2 { font-size: 15px; margin: 26px 0 8px; color: #92700f; text-transform: uppercase; letter-spacing: 1px; border-bottom: 1px solid #eee; padding-bottom: 4px; }
  h3 { font-size: 14px; margin: 14px 0 6px; } h4 { font-size: 13px; margin: 10px 0 4px; }
  .muted { color: #6b7280; } .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  .kpi { border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px 10px; } .kpi b { font-size: 17px; display: block; }
  .quote { background: #fffbeb; border-left: 4px solid #e8c547; padding: 10px 12px; border-radius: 6px; }
  .msg { margin: 6px 0; padding: 8px 10px; border-radius: 8px; background: #f3f4f6; } .msg.owner { background: #fef3c7; }
  .task { border: 1px solid #e5e7eb; border-radius: 10px; padding: 10px 12px; margin: 10px 0; page-break-inside: avoid; }
  .task.child { margin-left: 18px; border-left: 4px solid #c7d2fe; background: #fafafa; }
  .th { display: flex; justify-content: space-between; gap: 10px; } .meta { color: #6b7280; font-size: 12px; margin: 2px 0 6px; }
  .st { font-size: 11px; border: 1px solid; border-radius: 10px; padding: 0 8px; white-space: nowrap; height: fit-content; } .st-done { color: #15803d; } .st-failed { color: #c2410c; } .st-cancelled { color: #6b7280; }
  .result { border-top: 1px dashed #e5e7eb; margin-top: 6px; padding-top: 6px; } .review { font-size: 12px; color: #92400e; } .err { color: #c2410c; font-size: 12px; } .file { font-size: 11.5px; color: #6b7280; word-break: break-all; }
  .box { background: #f9fafb; padding: 6px 10px; border-radius: 6px; font-size: 12px; }
  table { border-collapse: collapse; width: 100%; margin: 8px 0; font-size: 12px; } th, td { border: 1px solid #e5e7eb; padding: 4px 6px; text-align: left; vertical-align: top; } th { background: #f9fafb; }
  pre { background: #f3f4f6; padding: 8px; border-radius: 6px; white-space: pre-wrap; font-size: 11.5px; } code { background: #f3f4f6; padding: 0 4px; border-radius: 3px; }
  .timeline div { font-size: 11.5px; padding: 2px 0; border-bottom: 1px dotted #eee; } .timeline time { color: #9ca3af; margin-right: 6px; }
  .bar { position: sticky; top: 0; background: #fff; padding: 8px 0; display: flex; gap: 8px; } .bar a, .bar button { background: #e8c547; color: #1a1405; border: 0; padding: 8px 14px; border-radius: 8px; font-weight: 600; text-decoration: none; cursor: pointer; font-size: 13px; }
  @media print { .bar { display: none; } body { padding: 0; } details summary { display: none; } }
</style></head><body>
${forPrint ? '' : `<div class="bar"><a href="/informe/${goalId}.pdf">📄 Descargar PDF</a><button onclick="print()">🖨️ Imprimir</button></div>`}
<header><div><div class="logo">ELIOT</div><h1>Informe del encargo nº ${goalId}</h1><div class="muted">${esc(office?.name)}${project ? ' · 📁 ' + esc(project.name) : ''}</div></div>
<div class="muted" style="text-align:right">${fmtDate(g.created_at)}${g.finished_at ? '<br>Terminado: ' + fmtDate(g.finished_at) : ''}</div></header>
<div class="grid">
  <div class="kpi"><span class="muted">Estado</span><b>${esc({ done: 'Terminado', failed: 'Con problemas', running: 'En marcha', cancelled: 'Cancelado', reporting: 'Preparando informe', planning: 'Planificando', needs_info: 'Esperando respuesta' }[g.status] || g.status)}</b></div>
  <div class="kpi"><span class="muted">Tareas</span><b>${top.length} principales · ${tasks.length - top.length} del equipo</b></div>
  <div class="kpi"><span class="muted">Personas</span><b>${people.length}</b></div>
  <div class="kpi"><span class="muted">Coste equivalente</span><b>${cost.toFixed(3)} $</b></div>
</div>
<h2>Lo que pediste</h2><div class="quote">${md(g.text)}</div>
${g.report ? `<h2>Informe de ELIOT</h2><div>${md(g.report)}</div>` : ''}
${msgs.length ? `<h2>Conversación</h2>${msgs.map(m => `<div class="msg ${m.role}"><b>${m.role === 'owner' ? 'Tú' : 'ELIOT'}</b> · <span class="muted">${fmtDate(m.created_at)}</span><br>${md(m.text)}</div>`).join('')}` : ''}
${top.length ? `<h2>Trabajo realizado (${people.join(', ')})</h2>${top.map(t => taskBlock(t)).join('')}` : ''}
${usage.length ? `<h2>Consumo</h2><table><tr><th>IA</th><th>Modelo</th><th>Llamadas</th><th>Tokens</th><th>Coste equivalente</th></tr>${usage.map(u => `<tr><td>${esc(u.engine)}</td><td>${esc(u.model)}</td><td>${u.n}</td><td>${(u.ti || 0) + (u.tou || 0)}</td><td>${(u.c || 0).toFixed(3)} $</td></tr>`).join('')}</table><div class="muted" style="font-size:11px">Con suscripción no se cobra aparte: es la parte del límite de tu plan que se ha usado.</div>` : ''}
${acts.length ? `<h2>Cronología</h2><div class="timeline">${acts.map(a => `<div><time>${fmtDate(a.created_at)}</time>${esc(a.text)}</div>`).join('')}</div>` : ''}
<p class="muted" style="margin-top:30px;font-size:11px">Generado por ELIOT el ${new Date().toLocaleString('es-ES')}.</p>
</body></html>`;
}

function findBrowser() {
  const c = process.platform === 'darwin' ? [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'] :
    process.platform === 'win32' ? [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      path.join(os.homedir(), 'AppData\\Local\\Google\\Chrome\\Application\\chrome.exe')] :
    ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/microsoft-edge'];
  return c.find(p => fs.existsSync(p)) || null;
}

const pending = new Map();
export function makePDF(goalId) {
  if (pending.has(goalId)) return pending.get(goalId);
  const job = new Promise(resolve => {
    const html = reportHTML(goalId, { forPrint: true });
    const browser = findBrowser();
    if (!html || !browser) return resolve(null);
    const g = get('SELECT office_id FROM goals WHERE id=?', goalId);
    const htmlFile = path.join(REPORTS_DIR, `informe-${goalId}.html`);
    const out = path.join(REPORTS_DIR, `informe-${goalId}.pdf`);
    fs.writeFileSync(htmlFile, html);
    const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'eliot-pdf-'));
    execFile(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${prof}`, '--no-pdf-header-footer', `--print-to-pdf=${out}`, 'file://' + htmlFile.replace(/\\/g, '/')],
      { timeout: 60000 }, () => {
        fs.rmSync(prof, { recursive: true, force: true });
        if (!fs.existsSync(out)) return resolve(null);
        // copia en la carpeta del proyecto
        try {
          const goal = get('SELECT * FROM goals WHERE id=?', goalId);
          const tf = all('SELECT files FROM tasks WHERE goal_id=?', goalId).flatMap(t => parseJSON(t.files, [])).find(f => f.includes('ELIOT-entregables'));
          if (tf) fs.copyFileSync(out, path.join(path.dirname(tf), `INFORME-${goalId}.pdf`));
          update('goals', goalId, { pdf: out });
        } catch {}
        resolve(out);
      });
  }).finally(() => setTimeout(() => pending.delete(goalId), 1000));
  pending.set(goalId, job);
  return job;
}
