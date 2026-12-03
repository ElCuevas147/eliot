// Enrutador: decide qué IA y qué modelo usa cada tarea para gastar lo mínimo.
import * as claude from './claude.js';
import * as codex from './codex.js';
import * as ollama from './ollama.js';
import { getSetting } from '../db.js';

export const engines = { claude, codex, ollama };
export const status = {}; // id -> resultado de detect()

export async function detectAll() {
  await Promise.all(Object.values(engines).map(async e => {
    status[e.id] = { id: e.id, label: e.label, ...(await e.detect()), models: e.models };
  }));
  return status;
}

// Orden de preferencia por nivel de importancia. "motor:modelo"
export const DEFAULT_ROUTING = {
  low: ['ollama', 'claude:haiku', 'codex'],
  normal: ['claude:sonnet', 'codex', 'claude:haiku'],
  critical: ['claude:opus', 'codex', 'claude:sonnet'],
};

export const TIER_LABEL = { low: 'Sencilla', normal: 'Normal', critical: 'Importante' };

function limited(engineId, officeId) {
  const e = engines[engineId];
  if (e.limits.status === 'rejected') return true;
  const threshold = getSetting(officeId, 'limit_threshold', 0.92);
  if (engineId === 'codex' && ((e.limits.five?.utilization ?? 0) >= threshold || (e.limits.week?.utilization ?? 0) >= Math.max(threshold, 0.97))) return true;
  if (engineId === 'claude' && e.limits.week?.utilization != null && e.limits.week.utilization >= Math.max(threshold, 0.97)) {
    if (e.limits.week.resetsAt && Date.now() / 1000 > e.limits.week.resetsAt) e.limits.week.utilization = 0; else return true;
  }
  if (engineId === 'claude' && e.limits.utilization != null && e.limits.utilization >= threshold) {
    // si ya pasó la hora de reinicio, se vuelve a permitir
    if (e.limits.resetsAt && Date.now() / 1000 > e.limits.resetsAt) { e.limits.utilization = 0; e.limits.status = 'allowed'; return false; }
    return true;
  }
  return false;
}

/**
 * Elige motor y modelo.
 * @returns {{engine, model, reason}} o null si no hay ninguno disponible
 */
export function choose(officeId, { tier = 'normal', needsTools = true, enginePref = 'auto', modelOverride = null, exclude = [] }) {
  const routing = getSetting(officeId, 'routing', DEFAULT_ROUTING);
  let candidates = routing[tier] || DEFAULT_ROUTING.normal;
  if (enginePref && enginePref !== 'auto') {
    candidates = [modelOverride ? `${enginePref}:${modelOverride}` : enginePref, ...candidates];
  }
  const skipped = [];
  for (const c of candidates) {
    const [eid, model = ''] = c.split(':');
    if (!engines[eid] || exclude.includes(eid)) continue;
    if (!status[eid]?.available) { skipped.push(`${eid} no instalado`); continue; }
    if (needsTools && eid === 'ollama') { skipped.push('modelo local sin herramientas'); continue; }
    if (limited(eid, officeId)) { skipped.push(`${eid} en el límite del plan`); continue; }
    return { engine: eid, model, reason: `Tarea ${TIER_LABEL[tier] || tier} → ${eid}${model ? ' ' + model : ''}${skipped.length ? ' (' + skipped.join(', ') + ')' : ''}` };
  }
  return null;
}
