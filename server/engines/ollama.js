// Motor Ollama: modelos gratuitos que se ejecutan en el propio ordenador.
// Sin herramientas: sirve para redactar, resumir, clasificar y revisar texto.
export const id = 'ollama';
export const label = 'Modelos locales (Ollama)';
export let models = [];
export const limits = { status: 'allowed' };
const HOST = process.env.OLLAMA_HOST || 'http://127.0.0.1:11434';

export async function detect() {
  try {
    const r = await fetch(HOST + '/api/tags', { signal: AbortSignal.timeout(3000) });
    const j = await r.json();
    models = (j.models || []).map(m => ({ id: m.name, label: m.name, tier: 'low', size: m.size }));
    return { available: models.length > 0, version: `${models.length} modelos`, billing: 'free',
      note: models.length ? 'Gratis, funciona en este ordenador (sin herramientas)' : 'Ollama está abierto pero no tiene modelos. Ejecuta: ollama pull qwen2.5:7b' };
  } catch {
    models = [];
    return { available: false, version: null, billing: 'free', note: 'No detectado. Instálalo desde ollama.com (gratis)' };
  }
}

export async function run(opts) {
  const model = opts.model || models[0]?.id;
  if (!model) return { ok: false, error: 'No hay modelos locales instalados' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs || 10 * 60 * 1000);
  opts.signal?.addEventListener('abort', () => ctrl.abort());
  try {
    opts.onEvent?.({ kind: 'thinking' });
    const r = await fetch(HOST + '/api/chat', {
      method: 'POST', signal: ctrl.signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, stream: false, messages: [
        ...(opts.system ? [{ role: 'system', content: opts.system }] : []),
        ...(opts.history || []),
        { role: 'user', content: opts.prompt },
      ] }),
    });
    const j = await r.json();
    if (j.error) return { ok: false, error: j.error };
    return { ok: true, text: j.message?.content || '', cost_usd: 0, billing: 'free',
      tokens_in: j.prompt_eval_count || 0, tokens_out: j.eval_count || 0, model };
  } catch (e) {
    return { ok: false, error: opts.signal?.aborted ? 'Detenido por el propietario' : 'Ollama: ' + e.message, aborted: opts.signal?.aborted };
  } finally { clearTimeout(timer); }
}
