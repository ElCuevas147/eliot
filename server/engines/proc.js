// Lanzar programas de IA de forma que funcione igual en Mac, Linux y Windows.
import { spawn, execFile } from 'node:child_process';

const IS_WIN = process.platform === 'win32';

function quoteWin(a) {
  if (a === '') return '""';
  if (!/[\s"&|<>^()%!]/.test(a)) return a;
  return '"' + a.replace(/"/g, '""') + '"';
}

// En Windows los CLIs instalados con npm son .cmd y necesitan pasar por la shell.
export function spawnCli(cmd, args, opts = {}) {
  if (IS_WIN) {
    const line = [cmd, ...args].map(quoteWin).join(' ');
    return spawn(line, { ...opts, shell: true, windowsHide: true });
  }
  return spawn(cmd, args, opts);
}

export function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (IS_WIN) {
    execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  } else {
    try { child.kill('SIGTERM'); } catch {}
    setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 3000).unref();
  }
}

export function version(cmd, args = ['--version'], timeoutMs = 15000) {
  return new Promise(resolve => {
    let out = '';
    let child;
    try { child = spawnCli(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch { return resolve(null); }
    const t = setTimeout(() => { killTree(child); resolve(null); }, timeoutMs);
    child.stdout.on('data', d => out += d);
    child.on('error', () => { clearTimeout(t); resolve(null); });
    child.on('close', code => { clearTimeout(t); resolve(code === 0 ? out.trim().split('\n')[0] : null); });
  });
}

// Lee la salida línea a línea (JSONL).
export function onLines(stream, fn) {
  let buf = '';
  stream.on('data', d => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) fn(line);
    }
  });
  stream.on('end', () => { if (buf.trim()) fn(buf.trim()); });
}
