// Oficina pixel-art de ELIOT (canvas 2D). Dibuja el estado REAL que manda el servidor.
// Sprites: Claude Office Visualizer (MIT, Paul Robello) — ver sprites/LICENSE-claude-office.txt
const SPRITES = ['desk', 'chair', 'monitor_back', 'keyboard_back', 'headset_small', 'sunglasses', 'floor-tile', 'plant', 'watercooler',
  'coffee-machine', 'old-printer', 'boss-rug', 'elevator_frame', 'elevator_door', 'employee-of-month', 'coffee-mug', 'desk-lamp',
  'pen-holder', 'rubber-duck', 'rubiks-cube', 'stapler', 'thermos', 'magic-8-ball', 'phone', 'wall-outlet'];
const ACCESSORIES = ['coffee-mug', 'desk-lamp', 'pen-holder', 'rubber-duck', 'rubiks-cube', 'stapler', 'thermos', 'magic-8-ball', 'phone'];
const img = {};
const loaded = Promise.all(SPRITES.map(n => new Promise(r => { const i = new Image(); i.onload = () => r(); i.onerror = () => r(); i.src = `sprites/${n}.png`; img[n] = i; })));

const CELL_W = 170, CELL_H = 150, WALL = 64, PAD = 26, GAP = 22, DESK_W = 124;
const STATUS = {
  working: { label: 'Trabajando', color: '#22c55e' },
  thinking: { label: 'Pensando', color: '#60a5fa' },
  collaborating: { label: 'Colaborando', color: '#a78bfa' },
  reviewing: { label: 'Revisando', color: '#fbbf24' },
  needs_approval: { label: 'Te necesita', color: '#ef4444' },
  error: { label: 'Error', color: '#f97316' },
  paused: { label: 'En pausa', color: '#94a3b8' },
  offline: { label: 'Desconectado', color: '#475569' },
  idle: { label: 'Disponible', color: '#64748b' },
};
export { STATUS };

export class Office {
  constructor(canvas, { onSelect, onSelectDirector } = {}) {
    this.c = canvas; this.ctx = canvas.getContext('2d');
    this.onSelect = onSelect; this.onSelectDirector = onSelectDirector;
    this.state = null; this.layout = { rooms: [], seats: new Map(), w: 1000, h: 800 };
    this.cam = { x: 0, y: 0, z: 0.8 }; this.hover = null; this.focusProject = null; this.selected = null;
    this.t = 0; this.fitted = false; this.flash = new Map();
    this._bind();
    loaded.then(() => { this.ready = true; });
    const loop = (ts) => { this.t = ts / 1000; this.draw(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  setState(full) {
    const s = { ...full, employees: full.employees.filter(e => e.is_temp !== 2) };
    const prevKey = this.state ? this._layoutKey(this.state) : '';
    this.state = s;
    if (this._layoutKey(s) !== prevKey) { this._computeLayout(); if (!this.fitted) { this.fit(); this.fitted = true; } }
  }
  pulse(empId) { this.flash.set(empId, performance.now()); }
  _layoutKey(s) { return s.departments.map(d => d.id).join(',') + '|' + s.employees.map(e => e.id + ':' + e.department_id).join(','); }

  // ---------- distribución de salas ----------
  _computeLayout() {
    const s = this.state;
    const rooms = [], seats = new Map();
    const director = s.employees.find(e => e.is_director);
    const depts = s.departments.filter(d => d.key !== 'direccion');
    const byDept = d => s.employees.filter(e => e.department_id === d.id && !e.is_director);
    // Fila superior: recepción + despacho de dirección
    const topH = WALL + CELL_H + 100;
    const reception = { kind: 'reception', name: 'Recepción', color: '#64748b', x: 0, y: 0, w: 2 * CELL_W + PAD * 2, h: topH };
    const dirRoom = { kind: 'director', name: 'Dirección · ELIOT', color: '#d4a017', x: reception.w + GAP, y: 0, w: 3 * CELL_W + PAD * 2, h: topH };
    rooms.push(reception, dirRoom);
    if (director) seats.set(director.id, { x: dirRoom.x + dirRoom.w / 2, y: dirRoom.y + WALL + 60 + CELL_H / 2, room: dirRoom, director: true, acc: 'phone' });
    const meeting = { kind: 'meeting', name: 'Sala de reuniones', color: '#475569', x: dirRoom.x + dirRoom.w + GAP, y: 0, w: 2 * CELL_W + PAD * 2, h: topH };
    rooms.push(meeting);
    // Departamentos en cuadrícula
    const COLS = 3;
    let y = topH + GAP, col = 0, rowH = 0, x = 0;
    const totalW = meeting.x + meeting.w;
    const colW = (totalW - GAP * (COLS - 1)) / COLS;
    depts.forEach((d, i) => {
      const emps = byDept(d).sort((a, b) => (b.is_head || 0) - (a.is_head || 0));
      const perRow = Math.max(1, Math.floor((colW - PAD * 2) / CELL_W));
      const rows = Math.max(1, Math.ceil(Math.max(emps.length, 1) / perRow));
      const h = WALL + rows * CELL_H + 60;
      const room = { kind: 'dept', dept: d, name: d.name, color: d.color || '#64748b', x, y, w: colW, h };
      rooms.push(room);
      const usedW = Math.min(emps.length || 1, perRow) * CELL_W;
      const ox = x + (colW - usedW) / 2;
      emps.forEach((e, j) => {
        const r = Math.floor(j / perRow), c = j % perRow;
        seats.set(e.id, { x: ox + c * CELL_W + CELL_W / 2, y: y + WALL + 48 + r * CELL_H + CELL_H / 2, room, acc: ACCESSORIES[e.id % ACCESSORIES.length] });
      });
      rowH = Math.max(rowH, h);
      col++; x += colW + GAP;
      if (col === COLS) { col = 0; x = 0; y += rowH + GAP; rowH = 0; }
    });
    // misma altura para las salas de una misma fila
    const deptRooms = rooms.filter(r => r.kind === 'dept');
    for (const r of deptRooms) r.h = Math.max(...deptRooms.filter(o => o.y === r.y).map(o => o.h));
    // Empleados sin departamento → recepción
    s.employees.filter(e => !e.is_director && !seats.has(e.id)).forEach((e, j) => {
      seats.set(e.id, { x: reception.x + PAD + CELL_W / 2 + (j % 2) * CELL_W, y: reception.y + WALL + 30 + CELL_H / 2, room: reception, acc: 'coffee-mug' });
    });
    this.layout = { rooms, seats, w: totalW, h: y + rowH };
  }

  fit() {
    const { w, h } = this.layout, cw = this.c.clientWidth, ch = this.c.clientHeight;
    if (!cw || !ch) return;
    this.cam.z = Math.min(cw / (w + 80), (ch - 70) / (h + 60), 1.3);
    this.cam.x = (cw - w * this.cam.z) / 2; this.cam.y = Math.max(66, (ch - h * this.cam.z) / 2 + 30);
  }
  zoom(f, cx = this.c.clientWidth / 2, cy = this.c.clientHeight / 2) {
    const z = Math.min(2.5, Math.max(0.25, this.cam.z * f));
    this.cam.x = cx - (cx - this.cam.x) * (z / this.cam.z); this.cam.y = cy - (cy - this.cam.y) * (z / this.cam.z); this.cam.z = z;
  }
  focusOn(empId) {
    const s = this.layout.seats.get(empId); if (!s) return;
    const z = Math.max(this.cam.z, 1.1);
    this.cam.z = z; this.cam.x = this.c.clientWidth / 2 - s.x * z; this.cam.y = this.c.clientHeight / 2 - s.y * z;
  }

  _bind() {
    let drag = null, moved = false;
    const pos = e => { const r = this.c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    this.c.addEventListener('pointerdown', e => { drag = { ...pos(e), cx: this.cam.x, cy: this.cam.y }; moved = false; this.c.setPointerCapture(e.pointerId); });
    this.c.addEventListener('pointermove', e => {
      const p = pos(e);
      if (drag) { const dx = p.x - drag.x, dy = p.y - drag.y; if (Math.abs(dx) + Math.abs(dy) > 4) moved = true; this.cam.x = drag.cx + dx; this.cam.y = drag.cy + dy; }
      this.hover = this._hit(p); this.c.style.cursor = this.hover ? 'pointer' : drag ? 'grabbing' : 'grab';
    });
    this.c.addEventListener('pointerup', e => {
      if (!moved) { const h = this._hit(pos(e)); if (h) { this.selected = h.id; h.is_director ? this.onSelectDirector?.(h) : this.onSelect?.(h); } }
      drag = null;
    });
    this.c.addEventListener('wheel', e => { e.preventDefault(); const p = pos(e); this.zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1, p.x, p.y); }, { passive: false });
    new ResizeObserver(() => { this._resize(); }).observe(this.c);
  }
  _resize() {
    const dpr = window.devicePixelRatio || 1;
    this.c.width = this.c.clientWidth * dpr; this.c.height = this.c.clientHeight * dpr;
    if (this.state && !this.fitted) { this.fit(); this.fitted = true; }
  }
  _hit(p) {
    if (!this.state) return null;
    const wx = (p.x - this.cam.x) / this.cam.z, wy = (p.y - this.cam.y) / this.cam.z;
    for (const e of this.state.employees) {
      const s = this.layout.seats.get(e.id); if (!s) continue;
      if (Math.abs(wx - s.x) < 60 && wy > s.y - 95 && wy < s.y + 45) return e;
    }
    return null;
  }

  // ---------- dibujo ----------
  draw() {
    const ctx = this.ctx, dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--office-bg') || '#0b0d12';
    ctx.fillRect(0, 0, this.c.width, this.c.height);
    if (!this.state || !this.ready) return;
    ctx.setTransform(dpr * this.cam.z, 0, 0, dpr * this.cam.z, dpr * this.cam.x, dpr * this.cam.y);
    ctx.imageSmoothingEnabled = false;
    for (const r of this.layout.rooms) this._room(r);
    this._collabLines();
    const emps = [...this.state.employees].sort((a, b) => (this.layout.seats.get(a.id)?.y || 0) - (this.layout.seats.get(b.id)?.y || 0));
    for (const e of emps) this._employee(e);
    for (const e of emps) this._bubble(e);
  }

  _room(r) {
    const ctx = this.ctx;
    // suelo
    ctx.save();
    ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
    const tile = img['floor-tile'];
    ctx.globalAlpha = 0.55;
    for (let x = r.x; x < r.x + r.w; x += 50) for (let y = r.y + WALL; y < r.y + r.h; y += 50) ctx.drawImage(tile, x, y, 50, 50);
    ctx.globalAlpha = 1;
    ctx.fillStyle = r.kind === 'director' ? 'rgba(80,60,10,.35)' : 'rgba(15,18,26,.55)';
    ctx.fillRect(r.x, r.y + WALL, r.w, r.h - WALL);
    // pared
    const g = ctx.createLinearGradient(0, r.y, 0, r.y + WALL);
    g.addColorStop(0, '#2a2f3d'); g.addColorStop(1, '#1d212c');
    ctx.fillStyle = g; ctx.fillRect(r.x, r.y, r.w, WALL);
    ctx.fillStyle = r.color; ctx.fillRect(r.x, r.y + WALL - 5, r.w, 5);
    // cartel
    ctx.font = '600 15px "Silkscreen", ui-monospace, monospace';
    const tw = ctx.measureText(r.name).width + 26;
    ctx.fillStyle = '#0d1017'; roundRect(ctx, r.x + 14, r.y + 14, tw, 28, 4); ctx.fill();
    ctx.strokeStyle = r.color; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = r.color; ctx.fillRect(r.x + 22, r.y + 24, 7, 7);
    ctx.fillStyle = '#e5e7eb'; ctx.textBaseline = 'middle'; ctx.fillText(r.name, r.x + 34, r.y + 29);
    // mobiliario según sala
    if (r.kind === 'reception') {
      draw(ctx, 'elevator_frame', r.x + r.w - 92, r.y + 4, 74); draw(ctx, 'elevator_door', r.x + r.w - 86, r.y + 10, 62);
      draw(ctx, 'watercooler', r.x + 24, r.y + WALL + 8, 26); draw(ctx, 'coffee-machine', r.x + 64, r.y + WALL + 30, 48);
      draw(ctx, 'plant', r.x + r.w - 60, r.y + r.h - 82, 44); draw(ctx, 'old-printer', r.x + 130, r.y + r.h - 70, 60);
      const s = this.state;
      const working = s.employees.filter(e => ['working', 'thinking', 'collaborating', 'reviewing'].includes(e.status)).length;
      ctx.font = '12px ui-monospace, monospace'; ctx.fillStyle = '#9ca3af';
      ctx.fillText(`${s.employees.length} empleados · ${working} trabajando`, r.x + 130, r.y + WALL + 40);
      ctx.fillText(`${s.projects.length} proyectos · ${s.approvals.length} avisos`, r.x + 130, r.y + WALL + 58);
    }
    if (r.kind === 'director') {
      draw(ctx, 'boss-rug', r.x + r.w / 2 - 150, r.y + WALL + 52, 300);
      draw(ctx, 'employee-of-month', r.x + r.w - 82, r.y + 4, 56);
      draw(ctx, 'plant', r.x + 20, r.y + r.h - 86, 44);
    }
    if (r.kind === 'meeting') {
      ctx.fillStyle = '#3b2f22'; roundRect(ctx, r.x + 50, r.y + WALL + 50, r.w - 100, 70, 30); ctx.fill();
      ctx.strokeStyle = '#5b4632'; ctx.lineWidth = 3; ctx.stroke();
      const active = this.state.tasks.filter(t => t.status === 'running' && t.goal_id).map(t => t.goal_id);
      const goals = this.state.goals.filter(g => active.includes(g.id));
      ctx.font = '12px ui-monospace, monospace'; ctx.fillStyle = '#d1d5db';
      ctx.fillText(goals.length ? `En curso: ${clip(goals[0].text, 34)}` : 'Libre', r.x + 64, r.y + WALL + 86);
      draw(ctx, 'plant', r.x + r.w - 56, r.y + r.h - 82, 40);
    }
    if (r.kind === 'dept') {
      draw(ctx, 'wall-outlet', r.x + r.w - 30, r.y + 30, 12);
      if (!this.state.employees.some(e => e.department_id === r.dept.id)) {
        ctx.font = '12px ui-monospace, monospace'; ctx.fillStyle = '#6b7280'; ctx.textAlign = 'center';
        ctx.fillText(r.dept.key === 'apoyo' ? 'ELIOT contrata ayudantes aquí cuando hacen falta' : 'Sin empleados', r.x + r.w / 2, r.y + WALL + 80);
        ctx.textAlign = 'left';
        draw(ctx, 'coffee-machine', r.x + r.w / 2 - 20, r.y + WALL + 100, 40);
      }
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.lineWidth = 2; ctx.strokeRect(r.x, r.y, r.w, r.h);
  }

  _employee(e) {
    const ctx = this.ctx, s = this.layout.seats.get(e.id); if (!s) return;
    const st = e.status || 'idle';
    const busy = ['working', 'thinking', 'collaborating', 'reviewing'].includes(st);
    const dim = (this.focusProject && !this._onProject(e)) || st === 'offline' || st === 'paused';
    ctx.save();
    if (dim) ctx.globalAlpha = 0.4;
    const x = s.x, y = s.y;
    const bob = busy ? Math.sin(this.t * (st === 'working' ? 9 : 3) + e.id) * 1.6 : 0;
    // selección / hover
    if (this.hover?.id === e.id || this.selected === e.id) {
      ctx.fillStyle = 'rgba(232,197,71,.12)'; roundRect(ctx, x - 70, y - 100, 140, 150, 12); ctx.fill();
    }
    // alerta roja (te necesita)
    if (st === 'needs_approval') {
      const p = (Math.sin(this.t * 5) + 1) / 2;
      ctx.fillStyle = `rgba(239,68,68,${0.12 + p * 0.18})`; ctx.beginPath(); ctx.ellipse(x, y + 10, 70, 30, 0, 0, 7); ctx.fill();
    }
    // disco de estado en el suelo
    const stc = (STATUS[st] || STATUS.idle).color;
    ctx.fillStyle = stc; ctx.globalAlpha = (dim ? 0.15 : st === 'idle' ? 0.18 : 0.38); ctx.beginPath(); ctx.ellipse(x, y + 22, 58, 18, 0, 0, 7); ctx.fill(); ctx.globalAlpha = dim ? 0.4 : 1;
    draw(ctx, 'chair', x - 22, y - 62, 44);
    // personaje (cápsula)
    const col = e.color || '#64748b';
    const bw = 40, bh = 64, by = y - 72 + bob;
    ctx.fillStyle = shade(col, -25); roundRect(ctx, x - bw / 2 + 2, by + 2, bw, bh, bw / 2); ctx.fill();
    ctx.fillStyle = col; roundRect(ctx, x - bw / 2, by, bw, bh, bw / 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.25)'; roundRect(ctx, x - bw / 2 + 6, by + 6, 8, 20, 4); ctx.fill();
    draw(ctx, 'sunglasses', x - 19, by + 14, 38);
    if (busy || s.director) draw(ctx, 'headset_small', x - 25, by - 4, 50);
    if (e.is_head && !e.is_director) { star(ctx, x + 16, by - 4, 7, '#facc15'); }
    if (e.is_director) { ctx.fillStyle = '#fbbf24'; ctx.beginPath(); ctx.moveTo(x - 12, by - 2); ctx.lineTo(x - 8, by - 14); ctx.lineTo(x, by - 6); ctx.lineTo(x + 8, by - 14); ctx.lineTo(x + 12, by - 2); ctx.closePath(); ctx.fill(); }
    // escritorio delante
    draw(ctx, 'desk', x - DESK_W / 2, y - 12, DESK_W);
    draw(ctx, 'monitor_back', x - 50, y - 36, 46);
    draw(ctx, 'keyboard_back', x - 4, y - 8, 40);
    draw(ctx, s.acc, x + 38, y - 22, 18);
    // pantalla encendida
    if (busy) { ctx.fillStyle = `rgba(74,222,128,${0.35 + 0.25 * Math.sin(this.t * 6 + e.id)})`; ctx.fillRect(x - 46, y - 33, 38, 4); }
    // placa con estado
    const lab = STATUS[st] || STATUS.idle;
    ctx.font = '600 12px ui-monospace, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const nameW = ctx.measureText(e.name).width + 22;
    ctx.fillStyle = 'rgba(10,12,18,.88)'; roundRect(ctx, x - nameW / 2, y + 30, nameW, 18, 9); ctx.fill();
    ctx.fillStyle = lab.color; ctx.beginPath(); ctx.arc(x - nameW / 2 + 9, y + 39, 3.5, 0, 7); ctx.fill();
    ctx.fillStyle = '#f3f4f6'; ctx.fillText(e.name, x + 4, y + 39.5);
    ctx.font = '10px ui-monospace, monospace'; ctx.fillStyle = e.is_temp ? '#fbbf24' : '#9ca3af';
    ctx.fillText(clip((e.is_head ? '★ ' : '') + (e.role || ''), 28), x, y + 56);
    // destello al recibir actividad
    const f = this.flash.get(e.id);
    if (f && performance.now() - f < 900) { const a = 1 - (performance.now() - f) / 900; ctx.strokeStyle = `rgba(232,197,71,${a})`; ctx.lineWidth = 3; roundRect(ctx, x - 66, y - 96, 132, 160, 14); ctx.stroke(); }
    ctx.restore();
  }

  _bubble(e) {
    const ctx = this.ctx, s = this.layout.seats.get(e.id); if (!s) return;
    const st = e.status || 'idle';
    let icon = null, text = null, border = '#e5e7eb';
    const dots = '.'.repeat(1 + Math.floor(this.t * 2.5) % 3);
    if (st === 'working') { icon = toolIcon(e.status_detail); text = e.status_detail; }
    else if (st === 'thinking') { icon = '💭'; text = 'Pensando' + dots; }
    else if (st === 'collaborating') { icon = '🤝'; text = e.status_detail; border = '#a78bfa'; }
    else if (st === 'reviewing') { icon = '🔍'; text = e.status_detail; border = '#fbbf24'; }
    else if (st === 'needs_approval') { icon = '❗'; text = e.status_detail || 'Te necesita'; border = '#ef4444'; }
    else if (st === 'error') { icon = '⚠️'; text = e.status_detail || 'Error'; border = '#f97316'; }
    else if (st === 'paused') { icon = '⏸'; text = 'En pausa'; border = '#94a3b8'; }
    else if (st === 'offline') { icon = '💤'; text = 'Desconectado'; border = '#475569'; }
    if (!icon) return;
    const x = s.x, y = s.y - 112;
    ctx.save();
    ctx.font = '12px ui-monospace, monospace'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    const tx = clip(text || '', 30);
    const w = Math.max(44, ctx.measureText(tx).width + 46), h = 30;
    const float = Math.sin(this.t * 2 + e.id) * 1.5;
    ctx.fillStyle = '#fff'; ctx.strokeStyle = border; ctx.lineWidth = 2;
    roundRect(ctx, x - w / 2, y - h / 2 + float, w, h, 15); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - 6, y + h / 2 - 1 + float); ctx.lineTo(x, y + h / 2 + 8 + float); ctx.lineTo(x + 6, y + h / 2 - 1 + float); ctx.closePath(); ctx.fill();
    ctx.font = '14px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif'; ctx.fillText(icon, x - w / 2 + 10, y + float + 1);
    ctx.font = '12px ui-monospace, monospace'; ctx.fillStyle = '#111827'; ctx.fillText(tx, x - w / 2 + 32, y + float + 1);
    if (st === 'needs_approval') { // baliza
      const p = (Math.sin(this.t * 6) + 1) / 2;
      ctx.fillStyle = `rgba(239,68,68,${0.5 + p * 0.5})`; ctx.beginPath(); ctx.arc(x + w / 2 - 2, y - h / 2 + float, 6 + p * 2, 0, 7); ctx.fill();
    }
    ctx.restore();
  }

  _collabLines() {
    const ctx = this.ctx, s = this.state;
    const running = s.tasks.filter(t => t.status === 'running' && t.depends_on?.length);
    ctx.save(); ctx.setLineDash([6, 6]); ctx.lineDashOffset = -this.t * 30; ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(167,139,250,.7)';
    for (const t of running) {
      const a = this.layout.seats.get(t.employee_id); if (!a) continue;
      for (const d of t.depends_on) {
        const dt = s.tasks.find(x => x.id === d); const b = dt && this.layout.seats.get(dt.employee_id);
        if (!b || b === a) continue;
        ctx.beginPath(); ctx.moveTo(b.x, b.y - 40); ctx.quadraticCurveTo((a.x + b.x) / 2, Math.min(a.y, b.y) - 120, a.x, a.y - 40); ctx.stroke();
      }
    }
    ctx.restore();
  }

  _onProject(e) {
    return this.state.tasks.some(t => t.employee_id === e.id && t.project_id === this.focusProject && !['done', 'failed', 'cancelled'].includes(t.status)) || e.is_director;
  }
}

function star(ctx, cx, cy, r, color) {
  ctx.save(); ctx.fillStyle = color; ctx.strokeStyle = '#7a5a00'; ctx.lineWidth = 1.5; ctx.beginPath();
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r; ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); }
  ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
}
function draw(ctx, name, x, y, w) {
  const i = img[name]; if (!i || !i.naturalWidth) return;
  ctx.drawImage(i, x, y, w, w * i.naturalHeight / i.naturalWidth);
}
function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function shade(hex, amt) {
  const n = parseInt(hex.replace('#', ''), 16);
  const c = v => Math.max(0, Math.min(255, v + amt));
  return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
}
function clip(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
function toolIcon(d = '') {
  d = String(d);
  if (/^Web(Search|Fetch)/.test(d)) return '🌐';
  if (/^(Write|Edit|Edición)/.test(d)) return '✏️';
  if (/^(Read|Glob|Grep)/.test(d)) return '📄';
  if (/^(Bash|Comando)/.test(d)) return '⌨️';
  if (/^Hablando/.test(d)) return '💬';
  return '⚙️';
}
