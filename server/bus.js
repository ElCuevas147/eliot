// Bus de eventos: avisa al navegador (SSE) de cualquier cambio real.
import { insert, get } from './db.js';

const clients = new Set();
let pending = null;

export function addClient(res) {
  clients.add(res);
  res.on('close', () => clients.delete(res));
}

export function emit(type, data = {}) {
  const payload = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients) c.write(payload);
}

// Agrupa avisos de "algo ha cambiado" para no saturar al navegador.
export function changed() {
  if (pending) return;
  pending = setTimeout(() => { pending = null; emit('changed', { t: Date.now() }); }, 150);
}

export function log(officeId, { employee_id = null, task_id = null, goal_id = null, kind = 'info', text }) {
  insert('activity', { office_id: officeId, employee_id, task_id, goal_id, kind, text: String(text).slice(0, 2000) });
  emit('activity', { office_id: officeId, employee_id, task_id, kind, text: String(text).slice(0, 300) });
  changed();
}

setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 25000).unref();

// Aviso permanente (bandeja 🔔): queda guardado aunque cambies de oficina.
export function notify(officeId, { kind = 'info', title, text = '', employee_id = null, goal_id = null, task_id = null }) {
  const id = insert('notifications', { office_id: officeId, kind, title: String(title).slice(0, 200), text: String(text).slice(0, 600), employee_id, goal_id, task_id });
  const office = get('SELECT name FROM offices WHERE id=?', officeId);
  emit('notification', { id, office_id: officeId, office: office?.name, kind, title, text: String(text).slice(0, 300), employee_id, goal_id, task_id });
}
