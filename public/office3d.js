// Oficina 3D de ELIOT: maqueta isométrica (diorama) con muebles redondeados, luz de estudio,
// modo día/noche y personajes con estilo propio. Todo lo que pasa refleja el estado REAL del servidor.
import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { RoundedBoxGeometry } from './vendor/RoundedBoxGeometry.js';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';

export const STATUS = {
  working: { label: 'Trabajando', color: '#22c55e' },
  thinking: { label: 'Pensando', color: '#3b82f6' },
  collaborating: { label: 'Colaborando', color: '#8b5cf6' },
  reviewing: { label: 'Revisando', color: '#eab308' },
  needs_approval: { label: 'Te necesita', color: '#ef4444' },
  error: { label: 'Error', color: '#f97316' },
  paused: { label: 'En pausa', color: '#94a3b8' },
  offline: { label: 'Desconectado', color: '#64748b' },
  idle: { label: 'Disponible', color: '#94a3b8' },
};
const BUSY = new Set(['working', 'thinking', 'collaborating', 'reviewing']);
const SKIN = [0xf3d2b3, 0xe8b58f, 0xc98e63, 0x8d5a3b, 0xf8dcc4, 0xd8a47c];
const HAIR = [0x2b1d14, 0x5a3825, 0x9a6a3d, 0xd9a640, 0x161616, 0x8a3b1f, 0xb7b0a8];
const PANTS = [0x2f3b52, 0x3f4a5c, 0x4b3b33, 0x1f2937, 0x5b6b7f];
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const pastel = (hex, k = 0.62) => new THREE.Color(hex || '#94a3b8').lerp(new THREE.Color('#ffffff'), k);

// ---------- materiales y piezas ----------
const M = {};
function mat(key, color, opts = {}) {
  if (!M[key]) M[key] = new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0, ...opts });
  return M[key];
}
const RB = {};
function rbox(w, h, d, r, material, x = 0, y = 0, z = 0) {
  const k = `${w}|${h}|${d}|${r}`;
  if (!RB[k]) RB[k] = new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2, h / 2, d / 2));
  const m = new THREE.Mesh(RB[k], material);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; return m;
}
function cyl(rt, rb, h, material, x = 0, y = 0, z = 0, seg = 20) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), material);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; return m;
}
function sphere(r, material, x = 0, y = 0, z = 0, seg = 18) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, seg, Math.round(seg * 0.75)), material);
  m.position.set(x, y, z); m.castShadow = true; return m;
}
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.userData.canvas = c; return t;
}
function roundedRect(w, d, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -d / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + d - r);
  s.quadraticCurveTo(x + w, y + d, x + w - r, y + d); s.lineTo(x + r, y + d); s.quadraticCurveTo(x, y + d, x, y + d - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y); return s;
}
const shadowTex = canvasTex(128, 128, (c, w, h) => {
  const g = c.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w / 2);
  g.addColorStop(0, 'rgba(0,0,0,0.45)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(0, 0, w, h);
});
function blob(w, d, op = 0.6) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: op, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.y = 0.02; m.renderOrder = 1; return m;
}
const codeTex = canvasTex(256, 160, (c, w, h) => {
  c.fillStyle = '#0d1526'; c.fillRect(0, 0, w, h);
  const cols = ['#4ade80', '#60a5fa', '#f472b6', '#facc15', '#a78bfa', '#cbd5e1'];
  for (let y = 12; y < h - 6; y += 13) { let x = 12 + Math.random() * 24; while (x < w - 30) { const len = 10 + Math.random() * 46; c.fillStyle = pick(cols); c.fillRect(x, y, len, 5); x += len + 8; if (Math.random() < 0.3) break; } }
});

function plant(kind = 0, s = 1) {
  const g = new THREE.Group();
  g.add(cyl(0.2 * s, 0.15 * s, 0.36 * s, mat('pot' + kind, [0xe8e2d8, 0x2f3542, 0xc9a27a][kind % 3]), 0, 0.18 * s, 0));
  g.add(cyl(0.18 * s, 0.18 * s, 0.03 * s, mat('soil', 0x3b2a1e), 0, 0.36 * s, 0));
  const greens = [0x4f9a6a, 0x3e8a5a, 0x6aae7d];
  if (kind % 2 === 0) {
    for (let i = 0; i < 6; i++) { const l = sphere((0.22 - i * 0.015) * s, mat('leaf' + (i % 3), greens[i % 3], { roughness: 0.9 }), rnd(-0.12, 0.12) * s, (0.55 + i * 0.12) * s, rnd(-0.12, 0.12) * s, 10); g.add(l); }
  } else {
    for (let i = 0; i < 5; i++) { const l = new THREE.Mesh(new THREE.ConeGeometry(0.07 * s, 0.9 * s, 6), mat('leaf' + (i % 3), greens[i % 3], { roughness: 0.9 })); l.position.set(0, 0.75 * s, 0); l.rotation.set(rnd(-0.45, 0.45), 0, rnd(-0.45, 0.45)); l.castShadow = true; g.add(l); }
  }
  g.add(blob(0.8 * s, 0.8 * s, 0.5));
  return g;
}
function chair(color = 0x2b3140) {
  const g = new THREE.Group(), m = mat('chair' + color, color, { roughness: 0.6 });
  g.add(rbox(0.5, 0.09, 0.48, 0.04, m, 0, 0.47, 0));
  g.add(rbox(0.48, 0.5, 0.08, 0.04, m, 0, 0.78, 0.22));
  g.add(cyl(0.025, 0.025, 0.4, mat('steel', 0xb8bec8, { metalness: 0.6, roughness: 0.35 }), 0, 0.24, 0, 10));
  for (let i = 0; i < 5; i++) { const leg = rbox(0.3, 0.03, 0.05, 0.01, mat('steel', 0xb8bec8), 0, 0.05, 0); leg.rotation.y = i * Math.PI * 2 / 5; leg.position.set(Math.cos(i * 1.2566) * 0.13, 0.05, Math.sin(i * 1.2566) * 0.13); g.add(leg); }
  return g;
}
function desk(top = 0xf6f5f1, legs = 0xc9a77c) {
  const g = new THREE.Group();
  g.add(rbox(1.5, 0.05, 0.76, 0.02, mat('desktop' + top, top, { roughness: 0.5 }), 0, 0.75, 0));
  for (const x of [-0.7, 0.7]) g.add(rbox(0.05, 0.73, 0.68, 0.02, mat('desklegs' + legs, legs, { roughness: 0.7 }), x, 0.365, 0));
  g.add(rbox(0.6, 0.38, 0.03, 0.02, mat('monitorBody', 0x1d2330, { roughness: 0.4 }), 0, 1.12, -0.24));
  g.add(cyl(0.02, 0.02, 0.18, mat('monitorBody', 0x1d2330), 0, 0.87, -0.26, 8));
  g.add(rbox(0.22, 0.015, 0.14, 0.006, mat('monitorBody', 0x1d2330), 0, 0.78, -0.26));
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.32), new THREE.MeshStandardMaterial({ color: 0x0b1220, emissive: 0xffffff, emissiveMap: codeTex, emissiveIntensity: 0, roughness: 0.3 }));
  screen.position.set(0, 1.12, -0.223); g.add(screen);
  g.add(rbox(0.42, 0.02, 0.13, 0.008, mat('kbd', 0xe9eaee), 0, 0.785, 0.06));
  g.add(rbox(0.07, 0.025, 0.1, 0.012, mat('kbd', 0xe9eaee), 0.3, 0.785, 0.08));
  g.add(blob(1.9, 1.1, 0.45));
  g.userData.screen = screen;
  return g;
}
function floorLabel(text, color, w = 5, h = 0.8) {
  const tex = canvasTex(1024, 160, (c, W, H) => {
    c.clearRect(0, 0, W, H);
    c.fillStyle = '#' + new THREE.Color(color).lerp(new THREE.Color('#000000'), 0.35).getHexString(); c.globalAlpha = 0.9; c.font = '800 92px "Bricolage Grotesque", "Instrument Sans", Arial, sans-serif'; c.textBaseline = 'middle';
    let t = text; while (c.measureText(t).width > W - 30 && t.length > 4) t = t.slice(0, -2) + '…';
    c.fillText(t, 10, H / 2 + 4);
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.y = 0.025; m.renderOrder = 2; return m;
}
function wallSign(text, sub, color, w = 3.6, h = 1.1) {
  const tex = canvasTex(720, 220, (c, W, H) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, W, H);
    c.fillStyle = color; c.fillRect(0, 0, 14, H);
    c.fillStyle = '#18202c'; c.font = '800 70px "Bricolage Grotesque", Arial, sans-serif'; c.textBaseline = 'alphabetic'; c.fillText(text, 44, 110);
    if (sub) { c.fillStyle = '#6b7487'; c.font = '500 38px "Instrument Sans", Arial, sans-serif'; c.fillText(sub, 46, 170); }
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 }));
}

// ---------- personaje ----------
class Agent {
  constructor(emp, world) {
    this.id = emp.id; this.world = world; this.emp = emp;
    const g = this.g = new THREE.Group();
    const shirt = new THREE.MeshStandardMaterial({ color: new THREE.Color(emp.color || '#64748b'), roughness: 0.7 });
    const skin = new THREE.MeshStandardMaterial({ color: SKIN[emp.id % SKIN.length], roughness: 0.65 });
    const pants = new THREE.MeshStandardMaterial({ color: emp.is_director ? 0x1b2230 : PANTS[emp.id % PANTS.length], roughness: 0.8 });
    const hairM = new THREE.MeshStandardMaterial({ color: HAIR[(emp.id * 7) % HAIR.length], roughness: 0.85 });
    const shoe = mat('shoe', 0x1a1d24, { roughness: 0.5 });
    this.mats = [shirt, skin, pants, hairM];
    // piernas
    this.legs = [-0.09, 0.09].map(x => {
      const p = new THREE.Group(); p.position.set(x, 0.6, 0);
      const l = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.38, 4, 10), pants); l.position.y = -0.27; l.castShadow = true; p.add(l);
      p.add(rbox(0.13, 0.08, 0.22, 0.035, shoe, 0, -0.56, 0.04)); g.add(p); return p;
    });
    this.body = new THREE.Group(); g.add(this.body);
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.3, 6, 14), shirt); torso.position.y = 0.88; torso.scale.set(1, 1, 0.78); torso.castShadow = true; this.body.add(torso);
    if (emp.is_director) { this.body.add(rbox(0.06, 0.26, 0.02, 0.01, mat('gold', 0xd4a017, { metalness: 0.5, roughness: 0.3 }), 0, 0.92, 0.16)); }
    else if (emp.is_head) { this.body.add(rbox(0.05, 0.24, 0.02, 0.01, mat('headtie', 0x1f2937), 0, 0.92, 0.155)); }
    if (emp.is_temp) { this.body.add(rbox(0.11, 0.07, 0.02, 0.01, mat('badge', 0xfbbf24), 0.1, 1.0, 0.16)); }
    // cabeza (estilo propio: cabeza grande)
    this.head = new THREE.Group(); this.head.position.y = 1.42; this.body.add(this.head);
    this.head.add(sphere(0.27, skin, 0, 0, 0, 24));
    const style = emp.id % 4;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.285, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), hairM); cap.rotation.x = -0.35; cap.position.y = 0.02; cap.castShadow = true; this.head.add(cap);
    if (style === 1) { const back = rbox(0.42, 0.36, 0.14, 0.07, hairM, 0, -0.12, -0.18); this.head.add(back); }
    if (style === 2) this.head.add(sphere(0.11, hairM, 0, 0.27, -0.12, 12));
    for (const x of [-0.09, 0.09]) { const e = sphere(0.032, mat('eye', 0x141821, { roughness: 0.3 }), x, -0.01, 0.25, 10); e.castShadow = false; this.head.add(e); }
    for (const x of [-0.15, 0.15]) { const ch = sphere(0.035, mat('cheek', 0xf2a6a0, { roughness: 0.9 }), x, -0.07, 0.22, 8); ch.castShadow = false; this.head.add(ch); }
    if (emp.is_director) {
      const crown = new THREE.Group(); crown.position.y = 0.3;
      crown.add(cyl(0.12, 0.13, 0.07, mat('gold', 0xd4a017), 0, 0, 0, 12));
      for (let i = 0; i < 5; i++) { const p = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.08, 6), mat('gold', 0xd4a017)); p.position.set(Math.cos(i * 1.2566) * 0.11, 0.07, Math.sin(i * 1.2566) * 0.11); crown.add(p); }
      this.head.add(crown);
    }
    // brazos
    this.arms = [-0.27, 0.27].map(x => {
      const p = new THREE.Group(); p.position.set(x, 1.1, 0);
      const a = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.3, 4, 8), shirt); a.position.y = -0.2; a.castShadow = true; p.add(a);
      p.add(sphere(0.065, skin, 0, -0.42, 0, 10)); this.body.add(p); return p;
    });
    this.mug = cyl(0.045, 0.04, 0.1, mat('mug', 0xffffff, { roughness: 0.4 }), 0, -0.46, 0.06, 12); this.mug.visible = false; this.arms[1].add(this.mug);
    this.paddle = new THREE.Group(); const pad = cyl(0.1, 0.1, 0.02, mat('paddle', 0xdc2626), 0, -0.55, 0.06, 16); pad.rotation.x = Math.PI / 2; this.paddle.add(pad); this.paddle.visible = false; this.arms[1].add(this.paddle);
    // sombra y anillo de estado
    g.add(blob(0.95, 0.95, 0.55));
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.38, 0.47, 40), new THREE.MeshBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }));
    this.ring.rotation.x = -Math.PI / 2; this.ring.position.y = 0.03; this.ring.renderOrder = 3; g.add(this.ring);
    this.sel = new THREE.Mesh(new THREE.RingGeometry(0.52, 0.58, 40), new THREE.MeshBasicMaterial({ color: 0xb98a1e, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
    this.sel.rotation.x = -Math.PI / 2; this.sel.position.y = 0.03; g.add(this.sel);
    this.beacon = sphere(0.09, new THREE.MeshBasicMaterial({ color: 0xef4444 }), 0, 2.05, 0, 12); this.beacon.visible = false; g.add(this.beacon);
    g.traverse(o => { o.userData.agentId = emp.id; });
    world.scene.add(g);
    this.path = []; this.spot = null; this.activity = null; this.pose = 'stand'; this.t = Math.random() * 10; this.nextThink = 0; this.speed = rnd(1.3, 1.6); this.opacity = 1; this.leaving = false;
    this.label = document.createElement('div'); this.label.className = 'o3-label'; world.labels.append(this.label);
  }
  setVisualOpacity(o) {
    if (Math.abs(o - this.opacity) < 0.01) return;
    this.opacity = o; for (const m of this.mats) { m.transparent = o < 1; m.opacity = o; }
  }
  goTo(spot) {
    if (this.spot === spot) return;
    if (this.spot && this.spot.taken === this) this.spot.taken = null;
    const from = this.spot; this.spot = spot; if (spot) spot.taken = this;
    this.path = this.world.route(from, spot, this.g.position); this.pose = 'walk';
  }
  update(dt) {
    this.t += dt;
    const g = this.g;
    if (this.path.length) {
      const target = this.path[0], d = target.clone().sub(g.position); d.y = 0;
      const dist = d.length(), step = this.speed * dt;
      if (dist <= step) { g.position.copy(target); this.path.shift(); }
      else { g.position.addScaledVector(d.normalize(), step); g.rotation.y = lerpAngle(g.rotation.y, Math.atan2(d.x, d.z), Math.min(1, dt * 10)); }
      this.pose = 'walk';
      if (!this.path.length) this.arrive();
    }
    this.animate(dt);
  }
  arrive() {
    const s = this.spot; if (!s) return;
    this.pose = s.sit ? 'sit' : 'stand'; this.faceTo = s.face;
    if (this.leaving && s.kind === 'exit') this.gone = true;
  }
  animate(dt) {
    const t = this.t, g = this.g, L = this.legs, A = this.arms, act = this.activity;
    if (this.faceTo != null && this.pose !== 'walk') g.rotation.y = lerpAngle(g.rotation.y, this.faceTo, Math.min(1, dt * 6));
    this.mug.visible = act === 'coffee' || act === 'sofa-coffee';
    this.paddle.visible = act === 'pingpong' && this.pose !== 'walk';
    let bodyY = 0, armL = 0, armR = 0, head = 0, legY = 0.6;
    if (this.pose === 'walk') {
      const s = Math.sin(t * 10);
      L[0].rotation.x = s * 0.55; L[1].rotation.x = -s * 0.55; armL = -s * 0.45; armR = s * 0.45; bodyY = Math.abs(Math.cos(t * 10)) * 0.035;
    } else if (this.pose === 'sit') {
      bodyY = -0.16; legY = 0.44; L[0].rotation.x = L[1].rotation.x = -Math.PI / 2;
      if (act === 'typing') { armL = -1.2 + Math.sin(t * 16) * 0.09; armR = -1.2 + Math.sin(t * 16 + 1.5) * 0.09; head = 0.12; }
      else if (act === 'thinking') { armL = -0.3; armR = -2.3; head = -0.12 + Math.sin(t * 1.5) * 0.05; }
      else if (act === 'sofa-coffee') { armR = -1.5 + Math.max(0, Math.sin(t * 0.8)) * 0.6; armL = -0.2; }
      else { armL = -0.5; armR = -0.5; head = Math.sin(t * 0.5) * 0.08; }
    } else {
      L[0].rotation.x = L[1].rotation.x = 0; bodyY = Math.sin(t * 2) * 0.008;
      if (act === 'coffee') { armR = -1.4 + Math.max(0, Math.sin(t * 0.9)) * 0.7; armL = -0.1; }
      else if (act === 'pingpong') { armR = -1.0 + Math.sin(t * 5) * 0.7; armL = -0.3; bodyY = Math.abs(Math.sin(t * 5)) * 0.04; }
      else if (act === 'chat') { armR = -0.4 + Math.sin(t * 3) * 0.3; armL = -0.2; head = Math.sin(t * 2) * 0.1; }
      else if (act === 'arcade') { armL = -1.25 + Math.sin(t * 14) * 0.15; armR = -1.25 + Math.cos(t * 13) * 0.15; }
      else if (act === 'wave') { armR = -2.7 + Math.sin(t * 8) * 0.4; armL = -0.1; }
      else if (act === 'review') { armL = -0.6; armR = -0.9; head = 0.25; }
      else { armL = Math.sin(t * 1.2) * 0.05; armR = -Math.sin(t * 1.2) * 0.05; }
    }
    this.body.position.y = bodyY; L[0].position.y = L[1].position.y = legY + (this.pose === 'walk' ? bodyY : 0);
    A[0].rotation.x = armL; A[1].rotation.x = armR; this.head.rotation.x = head;
    this.beacon.visible = this.emp.status === 'needs_approval';
    if (this.beacon.visible) { const p = (Math.sin(t * 6) + 1) / 2; this.beacon.scale.setScalar(0.8 + p * 0.5); this.beacon.position.y = 2.05 + p * 0.08; }
    const st = this.emp.status || 'idle', col = (STATUS[st] || STATUS.idle).color;
    if (this._col !== col) { this._col = col; this.ring.material.color.set(col); }
    this.ring.material.opacity = st === 'idle' ? 0.35 : 0.75 + Math.sin(t * 4) * 0.2;
    const sel = this.world.selected === this.id, hov = this.world.hover === this.id;
    this.sel.material.opacity = sel ? 1 : hov ? 0.55 : 0;
  }
  dispose() { this.world.scene.remove(this.g); this.label.remove(); if (this.spot && this.spot.taken === this) this.spot.taken = null; }
}
function lerpAngle(a, b, t) { let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI; if (d < -Math.PI) d += Math.PI * 2; return a + d * t; }

// ---------- la oficina ----------
export class Office3D {
  constructor(canvas, { onSelect, onSelectDirector } = {}) {
    this.c = canvas; this.onSelect = onSelect; this.onSelectDirector = onSelectDirector;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.0;
    this.scene = new THREE.Scene();
    const pm = new THREE.PMREMGenerator(r);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.H = 40;
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -300, 600);
    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.09, minPolarAngle: 0.45, maxPolarAngle: 1.2, minZoom: 0.5, maxZoom: 6, screenSpacePanning: true, zoomToCursor: true });
    this.labels = document.createElement('div'); this.labels.className = 'o3-labels'; canvas.parentElement.append(this.labels);
    this.agents = new Map(); this.state = null; this.layoutKey = ''; this.selected = null; this.hover = null; this.focusProject = null;
    this.clock = new THREE.Clock(); this.fitted = false; this.flash = new Map(); this.lamps = [];
    this._lights(); this._bind();
    this.setTheme(document.documentElement.dataset.resolvedTheme === 'dark');
    new ResizeObserver(() => this._resize()).observe(canvas); this._resize();
    const loop = () => { requestAnimationFrame(loop); this._frame(); };
    loop();
  }

  _lights() {
    this.hemi = new THREE.HemisphereLight(0xffffff, 0xd9cbb6, 1.0); this.scene.add(this.hemi);
    const sun = this.sun = new THREE.DirectionalLight(0xfff4e2, 2.0);
    sun.position.set(-30, 45, 22); sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.025; sun.shadow.radius = 4;
    Object.assign(sun.shadow.camera, { left: -50, right: 50, top: 45, bottom: -45, near: 1, far: 150 });
    this.scene.add(sun); this.scene.add(sun.target);
  }
  setTheme(dark) {
    this.dark = !!dark;
    this.scene.background = new THREE.Color(dark ? 0x0e131b : 0xe6ebf1);
    this.scene.environmentIntensity = dark ? 0.32 : 0.55;
    this.hemi.intensity = dark ? 0.75 : 1.0; this.hemi.color.set(dark ? 0x9fb0d0 : 0xffffff);
    this.sun.intensity = dark ? 0.8 : 2.0; this.sun.color.set(dark ? 0x9fb4ff : 0xfff4e2);
    for (const l of this.lamps) { l.light.intensity = dark ? 9 : 0; l.bulb.material.emissiveIntensity = dark ? 2.2 : 0.3; }
    if (this.windowMat) { this.windowMat.emissive.set(dark ? 0x1c2c4a : 0x9cc9ee); this.windowMat.emissiveIntensity = dark ? 0.6 : 0.35; }
  }
  _resize() {
    const w = this.c.clientWidth, h = this.c.clientHeight; if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    const a = w / h, H = this.H;
    Object.assign(this.camera, { left: -H * a / 2, right: H * a / 2, top: H / 2, bottom: -H / 2 });
    this.camera.updateProjectionMatrix();
    if (this.state && !this.fitted) { this.fit(); this.fitted = true; }
  }
  setState(s) {
    this.state = s;
    const key = s.departments.map(d => d.id + d.key + d.color).join(',') + '|' + s.employees.filter(e => e.is_temp !== 2).map(e => e.id + ':' + e.department_id + ':' + (e.is_head ? 1 : 0)).join(',') + '|' + s.office.name;
    if (key !== this.layoutKey) { this.layoutKey = key; this._build(); if (!this.fitted && this.c.clientWidth) { this.fit(); this.fitted = true; } }
    this._syncAgents(); this._updateScreen();
  }
  pulse(id) { this.flash.set(id, performance.now()); }

  // ---------- planta ----------
  _build() {
    const s = this.state;
    if (this.world) this.scene.remove(this.world);
    for (const l of this.lamps) this.scene.remove(l.light);
    this.lamps = [];
    const W0 = this.world = new THREE.Group(); this.scene.add(W0);
    for (const a of this.agents.values()) { if (a.spot) a.spot.taken = null; a.spot = null; a.path = []; a.nextThink = 0; }
    if (this.ball) this.scene.remove(this.ball);
    this.spots = { desk: new Map(), coffee: [], sofa: [], water: [], arcade: [], window: [], meeting: [], bossWindow: [], tempDesks: [], visit: new Map(), exit: null, paused: [] };
    const depts = s.departments.filter(d => !['direccion', 'apoyo'].includes(d.key));
    const temps = s.employees.filter(e => e.is_temp === 1 && s.departments.find(d => d.id === e.department_id)?.key === 'apoyo');
    const perRow = Math.max(2, Math.min(4, depts.length || 2));
    const podW = 9, podD = 8.4, gap = 2.6;
    const rows = Math.max(1, Math.ceil(depts.length / perRow));
    const W = Math.max(44, perRow * (podW + gap) + gap);
    const zTop = 9.4, rowZ = r => 10.8 + r * (podD + 2.8), zBottom = rowZ(rows - 1) + podD + 1.4, zS0 = zBottom + 1.4, D = zS0 + 10.5;
    this.bounds = { W, D };
    const off = this.off = new THREE.Vector3(0, 0, -D / 2);
    W0.position.copy(off);
    const P = (x, z, y = 0) => new THREE.Vector3(x, y, z).add(off);
    const spot = (kind, x, z, face, sit = false, extra = {}) => ({ kind, pos: P(x, z), face, sit, ...extra });

    // losa y suelo
    W0.add(rbox(W + 1.2, 0.8, D + 1.2, 0.25, mat('slab', 0x3a4150, { roughness: 0.9 }), 0, -0.41, D / 2));
    const floorTex = canvasTex(1024, 1024, (c, w, h) => {
      c.fillStyle = '#e2cfae'; c.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 32) for (let x = ((y / 32) % 3) * -85; x < w; x += 256) {
        c.fillStyle = `hsl(${33 + Math.random() * 4}, ${34 + Math.random() * 8}%, ${70 + Math.random() * 7}%)`; c.fillRect(x + 1, y + 1, 254, 30);
        c.fillStyle = 'rgba(120,90,50,.06)'; for (let k = 0; k < 4; k++) c.fillRect(x + Math.random() * 250, y + 4 + Math.random() * 22, 30 + Math.random() * 60, 1);
      }
    });
    floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping; floorTex.repeat.set(W / 14, D / 14);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.62 }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0, D / 2); floor.receiveShadow = true; W0.add(floor);
    // paredes de fondo (las del frente están "cortadas" para ver el interior)
    const wallM = mat('wall', 0xf4f2ee, { roughness: 0.9 });
    W0.add(rbox(W + 0.6, 3.4, 0.3, 0.05, wallM, 0, 1.7, -0.15));
    W0.add(rbox(0.3, 3.4, D + 0.6, 0.05, wallM, -W / 2 - 0.15, 1.7, D / 2));
    W0.add(rbox(W + 0.6, 0.12, 0.34, 0.03, mat('skirting', 0xd9d4cc), 0, 0.06, 0.02));
    this.windowMat = new THREE.MeshStandardMaterial({ color: 0xbfdcf5, emissive: 0x9cc9ee, emissiveIntensity: 0.35, roughness: 0.15, metalness: 0.1 });
    for (let x = -W / 2 + 2.4; x < W / 2 - 1.5; x += 3.4) {
      W0.add(rbox(2.7, 1.9, 0.06, 0.02, this.windowMat, x + 1.2, 1.85, 0.03));
      W0.add(rbox(0.06, 1.9, 0.08, 0.01, mat('frame', 0x3b4252), x + 1.2, 1.85, 0.05));
    }
    const rug = (x, z, w, d, color, k = 0.62, r = 0.6) => { const m = new THREE.Mesh(new THREE.ShapeGeometry(roundedRect(w, d, r)), new THREE.MeshStandardMaterial({ color: pastel(color, k), roughness: 1 })); m.rotation.x = -Math.PI / 2; m.position.set(x, 0.012, z); m.receiveShadow = true; W0.add(m); return m; };
    const glassM = new THREE.MeshPhysicalMaterial({ color: 0xe6f1fb, transparent: true, opacity: 0.22, roughness: 0.05, metalness: 0, depthWrite: false });
    const frameM = mat('frame', 0x3b4252, { roughness: 0.4 });
    const glassWall = (x0, x1, z, door) => {
      const segs = door != null ? [[x0, door - 0.95], [door + 0.95, x1]] : [[x0, x1]];
      for (const [a, b] of segs) if (b - a > 0.1) {
        const g = new THREE.Mesh(new THREE.BoxGeometry(b - a, 2.5, 0.04), glassM); g.position.set((a + b) / 2, 1.25, z); W0.add(g);
        W0.add(rbox(b - a, 0.06, 0.08, 0.02, frameM, (a + b) / 2, 2.52, z)); W0.add(rbox(b - a, 0.06, 0.08, 0.02, frameM, (a + b) / 2, 0.03, z));
      }
    };
    const sideWall = (x, z0, z1) => W0.add(rbox(0.16, 2.6, z1 - z0, 0.04, wallM, x, 1.3, (z0 + z1) / 2));
    const lamp = (x, z) => {
      const g = new THREE.Group(); g.position.set(x, 0, z);
      g.add(cyl(0.18, 0.2, 0.04, mat('steelDark', 0x2b3140, { metalness: 0.4 }), 0, 0.02, 0, 16));
      g.add(cyl(0.02, 0.02, 1.6, mat('steelDark', 0x2b3140), 0, 0.82, 0, 8));
      const shade = cyl(0.16, 0.26, 0.3, mat('lampShade', 0xf5efe2, { roughness: 0.8 }), 0, 1.7, 0, 20); g.add(shade);
      const bulb = sphere(0.09, new THREE.MeshStandardMaterial({ color: 0xfff1c9, emissive: 0xffd58a, emissiveIntensity: 0.3 }), 0, 1.6, 0, 10); g.add(bulb);
      W0.add(g);
      const light = new THREE.PointLight(0xffc98a, 0, 7, 1.6); light.position.copy(P(x, z, 1.5)); this.scene.add(light);
      this.lamps.push({ light, bulb });
    };

    // grafo de pasillos
    const corridorZ = [zTop, ...Array.from({ length: rows - 1 }, (_, r) => rowZ(r) + podD + 1.4), zBottom];
    const podX = i => -((perRow - 1) * (podW + gap)) / 2 + i * (podW + gap);
    const aisleX = [-W / 2 + 1.3, W / 2 - 1.3, ...Array.from({ length: perRow + 1 }, (_, i) => podX(i) - (podW + gap) / 2).filter(x => x > -W / 2 + 1 && x < W / 2 - 1)];
    const nodeX = new Set([...aisleX, ...Array.from({ length: perRow }, (_, i) => podX(i))]);
    const podLanes = [];

    // ----- fila del fondo: reuniones · despacho · café -----
    const roomW = 13;
    const meet = { x0: -W / 2, x1: -W / 2 + roomW }, boss = { x0: -6.5, x1: 6.5 }, cafe = { x0: W / 2 - roomW, x1: W / 2 };
    const doorX = { meet: (meet.x0 + meet.x1) / 2, boss: 0, cafe: (cafe.x0 + cafe.x1) / 2 };
    Object.values(doorX).forEach(x => nodeX.add(x));
    // sala de reuniones
    rug(doorX.meet, 4.2, roomW - 1.4, 7.2, '#94a3b8', 0.75);
    glassWall(meet.x0, meet.x1, 8.3, doorX.meet); sideWall(meet.x1, 0, 8.3);
    W0.add(rbox(6, 0.07, 2.3, 0.3, mat('meetTable', 0xf7f6f2, { roughness: 0.45 }), doorX.meet, 0.76, 4));
    W0.add(rbox(0.5, 0.72, 0.5, 0.08, mat('desklegs', 0xc9a77c), doorX.meet - 1.8, 0.36, 4)); W0.add(rbox(0.5, 0.72, 0.5, 0.08, mat('desklegs', 0xc9a77c), doorX.meet + 1.8, 0.36, 4));
    { const b = blob(7, 3.2, 0.4); b.position.set(doorX.meet, 0.02, 4); W0.add(b); }
    for (let i = 0; i < 4; i++) for (const side of [-1, 1]) {
      const cx = doorX.meet - 2.25 + i * 1.5, cz = 4 + side * 1.6;
      const ch = chair(0x485266); ch.position.set(cx, 0, cz); ch.rotation.y = side > 0 ? 0 : Math.PI; W0.add(ch);
      this.spots.meeting.push(spot('meeting', cx, cz, side > 0 ? Math.PI : 0, true, { via: [P(doorX.meet, 7.5)], node: `${doorX.meet},${zTop}` }));
    }
    this.screenTex = canvasTex(1024, 512, () => {});
    W0.add(rbox(5.4, 2.9, 0.1, 0.06, mat('tvBody', 0x1b2030, { roughness: 0.35 }), doorX.meet, 1.9, 0.26));
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(5.1, 2.6), new THREE.MeshBasicMaterial({ map: this.screenTex })); scr.position.set(doorX.meet, 1.9, 0.32); W0.add(scr);
    // despacho de ELIOT
    rug(0, 4.2, 11.4, 7.2, '#d4a017', 0.55, 0.8);
    glassWall(boss.x0, boss.x1, 8.3, 0); sideWall(boss.x0, 0, 8.3); sideWall(boss.x1, 0, 8.3);
    const bd = desk(0x3b2a20, 0x2b211a); bd.scale.set(1.35, 1, 1.2); bd.position.set(0, 0, 3.4); bd.rotation.y = Math.PI; W0.add(bd);
    const bch = chair(0x111827); bch.position.set(0, 0, 2.45); bch.rotation.y = Math.PI; W0.add(bch);
    this.spots.bossDesk = spot('desk', 0, 2.5, 0, true, { via: [P(0, 7.5)], node: `0,${zTop}`, screen: bd.userData.screen });
    this.spots.bossWindow.push(spot('window', -4.5, 1, Math.PI, false, { via: [P(0, 7.5)], node: `0,${zTop}` }), spot('window', 4.5, 1, Math.PI, false, { via: [P(0, 7.5)], node: `0,${zTop}` }));
    W0.add(rbox(3.2, 1.4, 0.5, 0.08, mat('shelf', 0xc9a77c), -4.4, 0.7, 7.6));
    for (let i = 0; i < 9; i++) W0.add(rbox(0.16, 0.36 + Math.random() * 0.12, 0.3, 0.02, mat('book' + (i % 5), [0x2f6fe4, 0xd93b3b, 0xb98a1e, 0x1f9d55, 0x7c5ce0][i % 5]), -5.7 + i * 0.32, 1.6, 7.6));
    [[-5.6, 1.2], [5.6, 7.4]].forEach(([x, z], i) => { const p = plant(i, 1.4); p.position.set(x, 0, z); W0.add(p); });
    const bossSign = wallSign('ELIOT', 'Jefe de la oficina', '#d4a017', 3.2, 0.98); bossSign.position.set(3.6, 2.4, 0.32); W0.add(bossSign);
    // café
    rug(doorX.cafe, 4.2, roomW - 1.4, 7.2, '#b45309', 0.7, 0.6); sideWall(cafe.x0, 0, 8.3);
    W0.add(rbox(6.4, 0.95, 0.8, 0.06, mat('counter', 0x2f3542, { roughness: 0.5 }), doorX.cafe - 1, 0.475, 0.75));
    W0.add(rbox(6.5, 0.06, 0.9, 0.03, mat('countertop', 0xf2efe9, { roughness: 0.35 }), doorX.cafe - 1, 0.98, 0.75));
    W0.add(rbox(0.6, 0.75, 0.48, 0.08, mat('coffeeMachine', 0x1d1f25, { metalness: 0.4, roughness: 0.35 }), doorX.cafe - 2.4, 1.38, 0.68));
    W0.add(rbox(0.16, 0.06, 0.04, 0.02, mat('led', 0x22c55e, { emissive: 0x22c55e, emissiveIntensity: 1.5 }), doorX.cafe - 2.4, 1.56, 0.93));
    for (let i = 0; i < 4; i++) W0.add(cyl(0.05, 0.045, 0.11, mat('mug', 0xffffff), doorX.cafe - 0.6 + i * 0.18, 1.07, 0.6, 12));
    for (let i = 0; i < 3; i++) this.spots.coffee.push(spot('coffee', doorX.cafe - 3.2 + i * 1.4, 1.75, Math.PI, false, { via: [], node: `${doorX.cafe},${zTop}` }));
    const sofaM = mat('sofa', 0x5b6b8c, { roughness: 0.85 });
    W0.add(rbox(4.4, 0.42, 1.05, 0.15, sofaM, doorX.cafe, 0.32, 6.4)); W0.add(rbox(4.4, 0.75, 0.3, 0.14, sofaM, doorX.cafe, 0.72, 6.85));
    W0.add(rbox(0.3, 0.6, 1.05, 0.12, sofaM, doorX.cafe - 2.2, 0.45, 6.4)); W0.add(rbox(0.3, 0.6, 1.05, 0.12, sofaM, doorX.cafe + 2.2, 0.45, 6.4));
    for (let i = 0; i < 3; i++) W0.add(rbox(1.25, 0.14, 0.9, 0.07, mat('cushion', 0x6e7fa1), doorX.cafe - 1.35 + i * 1.35, 0.6, 6.35));
    W0.add(cyl(0.65, 0.65, 0.05, mat('woodTop', 0xc9a77c, { roughness: 0.5 }), doorX.cafe, 0.45, 4.9, 28)); W0.add(cyl(0.05, 0.05, 0.43, mat('steelDark', 0x2b3140), doorX.cafe, 0.22, 4.9, 8));
    for (let i = 0; i < 3; i++) this.spots.sofa.push(spot('sofa', doorX.cafe - 1.35 + i * 1.35, 6.3, Math.PI, true, { via: [], node: `${doorX.cafe},${zTop}` }));
    this.spots.window.push(spot('window', cafe.x1 - 1.2, 1.3, Math.PI, false, { via: [], node: `${doorX.cafe},${zTop}` }));
    [[cafe.x1 - 0.9, 7.6, 0], [cafe.x0 + 0.9, 1.0, 1]].forEach(([x, z, k]) => { const p = plant(k, 1.3); p.position.set(x, 0, z); W0.add(p); });
    lamp(cafe.x1 - 0.9, 5.2);
    const cafeSign = wallSign('Café', 'y descanso', '#b45309', 2.6, 0.8); cafeSign.position.set(doorX.cafe + 3.2, 2.5, 0.32); W0.add(cafeSign);
    const meetSign = wallSign('Reuniones', '', '#64748b', 2.6, 0.8); meetSign.position.set(meet.x0 + 1.8, 2.9, 0.32); meetSign.scale.setScalar(0.85); W0.add(meetSign);

    // ----- departamentos -----
    depts.forEach((d, i) => {
      const r = Math.floor(i / perRow), col = i % perRow;
      const nInRow = Math.min(perRow, depts.length - r * perRow);
      const cx = podX(col) + ((perRow - nInRow) * (podW + gap)) / 2, z0 = rowZ(r);
      nodeX.add(cx);
      rug(cx, z0 + podD / 2, podW, podD, d.color || '#64748b', 0.6, 0.9);
      const lbl = floorLabel(d.name, d.color || '#64748b', 6.4, 1.0); lbl.position.set(cx - podW / 2 + 0.4 + 3.2, 0.03, z0 - 0.55); W0.add(lbl);
      const all = s.employees.filter(e => e.department_id === d.id && !e.is_director && e.is_temp !== 2);
      const head = all.find(e => e.is_head), emps = all.filter(e => e !== head);
      if (head) {
        const hz = z0 + podD - 1.25;
        const hd = desk(0xf6f5f1, 0x2f3542); hd.scale.set(1.2, 1, 1.05); hd.position.set(cx, 0, hz); W0.add(hd);
        const hc = chair(0x111827); hc.position.set(cx, 0, hz + 0.85); W0.add(hc);
        this.spots.desk.set(head.id, spot('desk', cx, hz + 0.85, Math.PI, true, { via: [P(cx + 1.3, hz + 0.85)], node: `${cx},${corridorZ[r + 1]}`, screen: hd.userData.screen }));
        this.spots.visit.set(head.id, spot('visit', cx - 1.3, hz + 0.3, Math.PI / 2, false, { via: [P(cx - 1.3, hz + 0.95)], node: `${cx},${corridorZ[r + 1]}` }));
      }
      const slots = Math.max(2, Math.min(6, emps.length));
      for (let k = 0; k < slots; k++) {
        const side = k % 2 === 0 ? -1 : 1, row = Math.floor(k / 2);
        const dx = cx + side * 2.25, dz = z0 + 1.5 + row * (slots > 4 ? 1.75 : 2.15);
        const dk = desk(); dk.position.set(dx, 0, dz); dk.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2; W0.add(dk);
        const ch = chair(); ch.position.set(cx + side * 1.4, 0, dz); ch.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2; W0.add(ch);
        if (emps[k]) {
          this.spots.desk.set(emps[k].id, spot('desk', cx + side * 1.35, dz, side < 0 ? -Math.PI / 2 : Math.PI / 2, true,
            { via: [P(cx, dz)], node: `${cx},${corridorZ[r]}`, alt: `${cx},${corridorZ[r + 1]}`, screen: dk.userData.screen }));
          this.spots.visit.set(emps[k].id, spot('visit', cx + side * 0.45, dz + 0.65, side < 0 ? -Math.PI / 2 : Math.PI / 2, false, { via: [P(cx, dz + 0.65)], node: `${cx},${corridorZ[r]}` }));
        }
        if (k % 3 === 1) { const p = plant(k % 2, 0.45); p.position.set(dx + (side < 0 ? -0.5 : 0.5), 0.78, dz - 0.25); W0.add(p); }
      }
      const pl = plant(i % 2, 1.2); pl.position.set(cx + podW / 2 - 0.6, 0, z0 + 0.6); W0.add(pl);
      podLanes.push({ x: cx, za: corridorZ[r], zb: corridorZ[r + 1] });
    });

    // ----- fila delantera: recepción · juegos · equipo temporal -----
    const zc = zS0 + 4.8;
    const rec = { x0: -W / 2, x1: -W / 2 + 13 }, temp = { x0: W / 2 - 13, x1: W / 2 };
    const southX = { rec: (rec.x0 + rec.x1) / 2, games: 0, temp: (temp.x0 + temp.x1) / 2 };
    Object.values(southX).forEach(x => nodeX.add(x));
    rug(southX.rec, zc, 12, 8.6, '#cbd5e1', 0.5);
    W0.add(rbox(3.4, 1.05, 0.9, 0.2, mat('reception', 0xf7f6f2, { roughness: 0.4 }), southX.rec + 1, 0.53, zc - 1.2));
    W0.add(rbox(3.5, 0.06, 1.0, 0.05, mat('desklegs', 0xc9a77c), southX.rec + 1, 1.08, zc - 1.2));
    W0.add(rbox(4.6, 2.8, 0.2, 0.06, mat('logoWall', 0x1f2533, { roughness: 0.6 }), southX.rec + 1, 1.4, zS0 + 0.1));
    const logo = wallSign(s.office.name || 'ELIOT', 'Oficina de ELIOT', '#d4a017', 4.2, 1.28); logo.position.set(southX.rec + 1, 1.7, zS0 + 0.21); W0.add(logo);
    W0.add(rbox(0.25, 2.8, 2.6, 0.05, mat('elevFrame', 0x8b93a3, { metalness: 0.5, roughness: 0.3 }), -W / 2 + 0.15, 1.4, zc + 2));
    W0.add(rbox(0.27, 2.3, 2.0, 0.04, mat('elevDoor', 0xd9dde4, { metalness: 0.75, roughness: 0.2 }), -W / 2 + 0.18, 1.15, zc + 2));
    this.spots.exit = spot('exit', -W / 2 + 1.1, zc + 2, -Math.PI / 2, false, { via: [], node: `${southX.rec},${zBottom}` });
    this.spots.water.push(spot('water', southX.rec - 3.6, zc + 2.5, Math.PI / 2, false, { via: [], node: `${southX.rec},${zBottom}` }), spot('water', southX.rec - 2.4, zc + 2.5, -Math.PI / 2, false, { via: [], node: `${southX.rec},${zBottom}` }));
    W0.add(rbox(0.4, 1.0, 0.4, 0.08, mat('cooler', 0xf1f5f9), southX.rec - 3, 0.5, zc + 3.4)); W0.add(cyl(0.16, 0.16, 0.42, mat('water', 0x7cc0f5, { transparent: true, opacity: 0.7, roughness: 0.1 }), southX.rec - 3, 1.22, zc + 3.4));
    const sofa2 = mat('sofa2', 0x2f7d73, { roughness: 0.85 });
    W0.add(rbox(2.8, 0.42, 0.95, 0.15, sofa2, southX.rec + 2.6, 0.3, zc + 3.3)); W0.add(rbox(2.8, 0.65, 0.26, 0.12, sofa2, southX.rec + 2.6, 0.68, zc + 3.7));
    [[rec.x0 + 0.9, zS0 + 1.0, 1], [rec.x1 - 0.8, zS0 + 8.8, 0]].forEach(([x, z, k]) => { const p = plant(k, 1.4); p.position.set(x, 0, z); W0.add(p); });
    lamp(southX.rec + 4.6, zc + 3.4);
    // juegos
    rug(0, zc, 12, 8.6, '#16a34a', 0.72);
    const tt = new THREE.Group(); tt.position.set(0, 0, zc);
    tt.add(rbox(2.74, 0.05, 1.52, 0.02, mat('ttTop', 0x1b5e9a, { roughness: 0.45 }), 0, 0.76, 0));
    tt.add(rbox(2.74, 0.004, 0.025, 0.001, mat('ttLine', 0xffffff), 0, 0.79, 0)); tt.add(rbox(0.02, 0.15, 1.6, 0.005, mat('ttNet', 0xeef1f5, { transparent: true, opacity: 0.85 }), 0, 0.86, 0));
    for (const [x, z] of [[-1.15, -0.6], [1.15, -0.6], [-1.15, 0.6], [1.15, 0.6]]) tt.add(rbox(0.06, 0.74, 0.06, 0.02, mat('steelDark', 0x2b3140), x, 0.37, z));
    tt.add(blob(3.4, 2.2, 0.5)); W0.add(tt);
    this.ball = sphere(0.035, mat('ball', 0xfff7e6, { emissive: 0xfff7e6, emissiveIntensity: 0.3 }), 0, 0, 0, 10); this.ball.visible = false; this.scene.add(this.ball);
    this.pingpong = { a: spot('pingpong', -1.85, zc, Math.PI / 2, false, { via: [], node: `0,${zBottom}` }), b: spot('pingpong', 1.85, zc, -Math.PI / 2, false, { via: [], node: `0,${zBottom}` }), center: P(0, zc, 0.95), until: 0 };
    const arc = new THREE.Group(); arc.position.set(4.4, 0, zS0 + 1.1);
    arc.add(rbox(0.95, 1.85, 0.8, 0.08, mat('arcade', 0x6d28d9, { roughness: 0.45 }), 0, 0.93, 0));
    arc.add(rbox(0.72, 0.52, 0.05, 0.03, mat('arcadeScreen', 0x38bdf8, { emissive: 0x38bdf8, emissiveIntensity: 0.9 }), 0, 1.42, 0.41));
    arc.add(rbox(0.8, 0.08, 0.35, 0.03, mat('arcadePanel', 0x111827), 0, 1.02, 0.5)); arc.add(blob(1.3, 1.2, 0.5)); W0.add(arc);
    this.spots.arcade.push(spot('arcade', 4.4, zS0 + 2.05, Math.PI, false, { via: [], node: `0,${zBottom}` }));
    [[-4.5, zc + 3, 0xef4444], [-3.3, zc + 3.4, 0xf59e0b], [-4.2, zc + 1.8, 0x3b82f6]].forEach(([x, z, c]) => { const b = sphere(0.48, mat('puf' + c, c, { roughness: 0.9 }), x, 0.26, z, 20); b.scale.y = 0.55; W0.add(b); });
    const gl = floorLabel('Zona de juegos', '#15803d', 5, 0.8); gl.position.set(-2.6, 0.03, zS0 + 0.4); W0.add(gl);
    // equipo temporal
    rug(southX.temp, zc, 12, 8.6, '#64748b', 0.72);
    const tl = floorLabel('Equipo temporal', '#475569', 5.4, 0.85); tl.position.set(southX.temp - 2.6, 0.03, zS0 + 0.4); W0.add(tl);
    for (let k = 0; k < 4; k++) {
      const side = k % 2 === 0 ? -1 : 1, row = Math.floor(k / 2);
      const dx = southX.temp + side * 2.25, dz = zS0 + 2.7 + row * 2.6;
      const dk = desk(); dk.position.set(dx, 0, dz); dk.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2; W0.add(dk);
      const ch = chair(); ch.position.set(southX.temp + side * 1.4, 0, dz); ch.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2; W0.add(ch);
      this.spots.tempDesks.push(spot('desk', southX.temp + side * 1.35, dz, side < 0 ? -Math.PI / 2 : Math.PI / 2, true, { via: [P(southX.temp, dz)], node: `${southX.temp},${zBottom}`, screen: dk.userData.screen }));
    }
    temps.forEach((e, i) => { if (this.spots.tempDesks[i]) this.spots.desk.set(e.id, this.spots.tempDesks[i]); });
    lamp(temp.x1 - 0.9, zS0 + 1.0);
    this.spots.paused = [0, 1].map(i => spot('sofa', southX.rec + 2 + i * 1.2, zc + 3.25, Math.PI, true, { via: [], node: `${southX.rec},${zBottom}` }));
    this.spots.window.push(spot('window', meet.x0 + 1.2, 1.3, Math.PI, false, { via: [P(doorX.meet, 7.5)], node: `${doorX.meet},${zTop}` }));
    // lámparas en las islas (de noche dan calidez)
    depts.forEach((d, i) => { const r = Math.floor(i / perRow), col = i % perRow, nInRow = Math.min(perRow, depts.length - r * perRow); const cx = podX(col) + ((perRow - nInRow) * (podW + gap)) / 2; lamp(cx - podW / 2 + 0.6, rowZ(r) + podD - 0.7); });

    // grafo
    const nodes = new Map(), addNode = (x, z) => { const k = `${x},${z}`; if (!nodes.has(k)) nodes.set(k, { k, p: P(x, z), e: [] }); return nodes.get(k); };
    const link = (a, b) => { const d = a.p.distanceTo(b.p); a.e.push([b, d]); b.e.push([a, d]); };
    const xs = [...nodeX].sort((a, b) => a - b);
    for (const z of corridorZ) { const row = xs.map(x => addNode(x, z)); for (let i = 1; i < row.length; i++) link(row[i - 1], row[i]); }
    for (const x of aisleX) for (let i = 1; i < corridorZ.length; i++) link(addNode(x, corridorZ[i - 1]), addNode(x, corridorZ[i]));
    for (const l of podLanes) link(addNode(l.x, l.za), addNode(l.x, l.zb));
    this.graph = nodes;
    this.setTheme(this.dark);
  }

  route(from, to, curPos) {
    if (!to) return [];
    const pts = [];
    const fromNode = from ? this._nodeOf(from) : this._nearestNode(curPos);
    if (from) for (let i = (from.via || []).length - 1; i >= 0; i--) pts.push(from.via[i].clone());
    const toNode = this._nodeOf(to);
    if (!(from && from.node === to.node && (from.via || []).length && (to.via || []).length && from.via[0].distanceTo(to.via[0]) < 0.01)) pts.push(...this._dijkstra(fromNode, toNode));
    for (const v of to.via || []) pts.push(v.clone());
    pts.push(to.pos.clone());
    return pts;
  }
  _nodeOf(s) { const a = this.graph.get(s.node), b = s.alt && this.graph.get(s.alt); return a || b || this._nearestNode(s.pos); }
  _nearestNode(p) { let best = null, bd = 1e9; for (const n of this.graph.values()) { const d = n.p.distanceTo(p); if (d < bd) { bd = d; best = n; } } return best; }
  _dijkstra(a, b) {
    if (!a || !b) return [];
    if (a === b) return [a.p.clone()];
    const dist = new Map([[a, 0]]), prev = new Map(), q = new Set([a]);
    while (q.size) {
      let u = null, ud = Infinity; for (const n of q) { const d = dist.get(n); if (d < ud) { ud = d; u = n; } }
      q.delete(u); if (u === b) break;
      for (const [v, w] of u.e) { const nd = ud + w; if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); prev.set(v, u); q.add(v); } }
    }
    const out = []; let n = b; while (n) { out.unshift(n.p.clone()); n = prev.get(n); }
    return out;
  }

  // ---------- comportamiento ----------
  _syncAgents() {
    const s = this.state, ids = new Set();
    for (const e of s.employees) {
      let a = this.agents.get(e.id);
      if (e.is_temp === 2) { if (a && !a.leaving) { a.leaving = true; a.activity = 'walk'; a.goTo(this.spots.exit); } continue; }
      ids.add(e.id);
      if (!a) {
        a = new Agent(e, this); this.agents.set(e.id, a);
        const home = e.is_director ? this.spots.bossDesk : this.spots.desk.get(e.id);
        if (e.is_temp && this.started) { a.g.position.copy(this.spots.exit.pos); a.spot = this.spots.exit; }
        else if (home) { a.g.position.copy(home.pos); a.spot = home; home.taken = a; a.arrive(); }
      }
      const prev = a.emp.status; a.emp = e;
      if (prev !== e.status || a.emp.status_detail !== a._detail) { a._detail = e.status_detail; a.nextThink = 0; }
    }
    for (const [id, a] of this.agents) if (!ids.has(id) && !a.leaving) { a.dispose(); this.agents.delete(id); }
    this.started = true;
  }
  _decide(a, now) {
    const e = a.emp, st = e.status || 'idle';
    const home = e.is_director ? this.spots.bossDesk : this.spots.desk.get(e.id);
    if (a.leaving || !home) return;
    if (BUSY.has(st) || st === 'error') {
      if (st === 'reviewing' && (e.is_director || e.is_head)) {
        const who = [...this.agents.values()].find(o => !o.emp.is_director && e.status_detail && e.status_detail.includes(o.emp.name));
        const v = who && this.spots.visit.get(who.id);
        if (v) { a.activity = 'review'; return a.goTo(v); }
      }
      if (st === 'collaborating') {
        if (!a._visited) {
          const who = [...this.agents.values()].find(o => o !== a && e.status_detail && e.status_detail.includes(o.emp.name));
          const v = who && this.spots.visit.get(who.id);
          a._visited = true;
          if (v) { a._visitUntil = now + 9; a.activity = 'chat'; return a.goTo(v); }
        } else if (now < (a._visitUntil || 0)) return;
      } else a._visited = false;
      a.activity = st === 'thinking' || st === 'reviewing' ? 'thinking' : 'typing';
      return a.goTo(home);
    }
    a._visited = false;
    if (st === 'needs_approval') { a.activity = 'wave'; return a.goTo(home.standSpot || (home.standSpot = { ...home, sit: false, taken: null })); }
    if (st === 'paused') { const p = this.spots.paused.find(x => !x.taken || x.taken === a); a.activity = 'rest'; return a.goTo(p || home); }
    if (st === 'offline') { a.activity = 'rest'; return a.goTo(home); }
    if (now < a.nextThink) return;
    a.nextThink = now + rnd(14, 32);
    if (e.is_director) {
      const r = Math.random();
      if (r < 0.6) { a.activity = 'idle'; return a.goTo(home); }
      if (r < 0.8) { a.activity = 'idle'; return a.goTo(pick(this.spots.bossWindow)); }
      const c = this.spots.coffee.find(x => !x.taken); if (c) { a.activity = 'coffee'; return a.goTo(c); }
      return a.goTo(home);
    }
    const free = list => list.filter(x => !x.taken || x.taken === a);
    const options = [['desk', 3], ['coffee', 2.5], ['sofa', 1.5], ['pingpong', 2], ['water', 1.2], ['arcade', 0.6], ['window', 0.6]];
    let r = Math.random() * options.reduce((s, o) => s + o[1], 0), choice = 'desk';
    for (const [k, w] of options) { if ((r -= w) <= 0) { choice = k; break; } }
    if (choice === 'pingpong') {
      const pp = this.pingpong;
      const partner = [...this.agents.values()].find(o => o !== a && !o.leaving && (o.emp.status || 'idle') === 'idle' && !o.emp.is_director && o.activity !== 'pingpong');
      if (partner && !pp.a.taken && !pp.b.taken) {
        const dur = rnd(20, 40);
        a.activity = partner.activity = 'pingpong'; a.nextThink = partner.nextThink = now + dur; pp.until = now + dur;
        a.goTo(pp.a); partner.goTo(pp.b); return;
      }
      choice = 'coffee';
    }
    if (choice === 'desk') { a.activity = 'idle'; return a.goTo(home); }
    if (choice === 'sofa') { const f = free(this.spots.sofa); if (f.length) { a.activity = 'sofa-coffee'; return a.goTo(pick(f)); } }
    if (choice === 'water') { const f = free(this.spots.water); if (f.length) { a.activity = 'chat'; return a.goTo(f[0]); } }
    if (choice === 'arcade') { const f = free(this.spots.arcade); if (f.length) { a.activity = 'arcade'; return a.goTo(f[0]); } }
    if (choice === 'window') { const f = free(this.spots.window); if (f.length) { a.activity = 'idle'; return a.goTo(pick(f)); } }
    const c = free(this.spots.coffee);
    if (c.length) { a.activity = 'coffee'; return a.goTo(pick(c)); }
    a.activity = 'idle'; a.goTo(home);
  }

  // ---------- pantalla de reuniones, etiquetas, bola ----------
  _updateScreen() {
    if (!this.screenTex) return;
    const s = this.state, c = this.screenTex.userData.canvas, x = c.getContext('2d');
    const running = s.goals.filter(g => ['running', 'planning', 'reporting'].includes(g.status));
    const gr = x.createLinearGradient(0, 0, 0, c.height); gr.addColorStop(0, '#152033'); gr.addColorStop(1, '#0c1322');
    x.fillStyle = gr; x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#e8c35a'; x.font = '800 46px "Bricolage Grotesque", Arial, sans-serif'; x.fillText('En curso', 44, 78);
    x.font = '30px "Instrument Sans", Arial, sans-serif';
    if (!running.length) { x.fillStyle = '#94a3b8'; x.fillText('Nada en marcha. El equipo está disponible.', 44, 150); }
    running.slice(0, 5).forEach((g, i) => {
      const ts = s.tasks.filter(t => t.goal_id === g.id && !t.parent_id), done = ts.filter(t => ['done', 'failed', 'cancelled'].includes(t.status)).length;
      const y = 150 + i * 72;
      x.fillStyle = '#f3f4f6'; let t = g.text; while (x.measureText(t).width > 760 && t.length > 6) t = t.slice(0, -2) + '…'; x.fillText(t, 44, y);
      x.fillStyle = '#26324a'; x.fillRect(44, y + 16, 760, 10);
      x.fillStyle = '#e8c35a'; x.fillRect(44, y + 16, ts.length ? 760 * done / ts.length : 30, 10);
      x.fillStyle = '#94a3b8'; x.fillText(ts.length ? `${done}/${ts.length}` : '…', 830, y + 10);
    });
    this.screenTex.needsUpdate = true;
  }
  _frame() {
    const dt = Math.min(0.05, this.clock.getDelta()), now = performance.now() / 1000;
    this.controls.update();
    if (!this.state || !this.graph) { this.renderer.render(this.scene, this.camera); return; }
    for (const [id, a] of this.agents) {
      this._decide(a, now); a.update(dt);
      if (a.gone) { a.dispose(); this.agents.delete(id); continue; }
      const st = a.emp.status;
      a.setVisualOpacity(st === 'offline' ? 0.45 : (this.focusProject && !this._onProject(a.emp) ? 0.3 : 1));
      const sp = a.spot;
      if (sp?.screen) {
        const on = !a.path.length && (BUSY.has(st) || a.activity === 'idle');
        sp.screen.material.emissiveIntensity = on ? (BUSY.has(st) ? 0.95 + Math.sin(now * 8 + id) * 0.08 : 0.3) : 0;
        sp.screen.material.emissive.set(st === 'reviewing' ? 0xffd27a : st === 'error' ? 0xff9a4a : st === 'collaborating' ? 0xc4b5fd : 0xffffff);
      }
    }
    const pp = this.pingpong, A = pp?.a.taken, B = pp?.b.taken;
    if (A && B && !A.path.length && !B.path.length && A.activity === 'pingpong' && B.activity === 'pingpong' && now < pp.until) {
      const ph = (now * 0.9) % 2, f = ph < 1 ? ph : 2 - ph;
      this.ball.position.set(THREE.MathUtils.lerp(pp.a.pos.x + 0.35, pp.b.pos.x - 0.35, f), 0.95 + Math.sin(f * Math.PI * 2) ** 2 * 0.35, pp.center.z + Math.sin(now * 2.3) * 0.25); this.ball.visible = true;
    } else { this.ball.visible = false; if (A && B && now > pp.until && A.activity === 'pingpong') A.nextThink = B.nextThink = 0; }
    this.renderer.render(this.scene, this.camera);
    this._labels(now);
  }
  _labels(now) {
    const w = this.c.clientWidth, h = this.c.clientHeight, v = new THREE.Vector3();
    const ppu = h / ((this.camera.top - this.camera.bottom) / this.camera.zoom); // píxeles por metro
    const scale = THREE.MathUtils.clamp(ppu / 24, 0.72, 1.15), showIdle = ppu > 13;
    for (const a of this.agents.values()) {
      const e = a.emp, st = e.status || 'idle', info = STATUS[st] || STATUS.idle;
      v.copy(a.g.position); v.y += a.pose === 'sit' ? 1.95 : 2.2; v.project(this.camera);
      const important = st !== 'idle' || this.selected === a.id || this.hover === a.id || e.is_director || e.is_head;
      if (v.z > 1 || (!showIdle && !important)) { a.label.style.display = 'none'; continue; }
      a.label.style.display = '';
      a.label.style.transform = `translate(${(v.x + 1) / 2 * w}px, ${(1 - v.y) / 2 * h}px) translate(-50%, -100%) scale(${scale})`;
      a.label.style.zIndex = String(Math.round((1 - v.y) * 1000));
      let bubble = '';
      const actIcon = { coffee: '☕', 'sofa-coffee': '☕', pingpong: '🏓', arcade: '🕹️', chat: '💬' }[a.activity];
      const t = BUSY.has(st) ? elapsed(this.state, e.id) : '';
      if (st === 'working') bubble = `${toolIcon(e.status_detail)} ${esc(clip(e.status_detail, 32))}${t ? ` <em>${t}</em>` : ''}`;
      else if (st === 'thinking') bubble = `💭 Pensando${'.'.repeat(1 + Math.floor(now * 2.5) % 3)}${t ? ` <em>${t}</em>` : ''}`;
      else if (st === 'collaborating') bubble = `🤝 ${esc(clip(e.status_detail, 32))}`;
      else if (st === 'reviewing') bubble = `🔍 ${esc(clip(e.status_detail, 32))}`;
      else if (st === 'needs_approval') bubble = `❗ ${esc(clip(e.status_detail || 'Te necesita', 30))}`;
      else if (st === 'error') bubble = `⚠️ ${esc(clip(e.status_detail || 'Error', 30))}`;
      else if (st === 'paused') bubble = '⏸ En pausa';
      else if (a.leaving) bubble = '👋 Hasta luego';
      else if (actIcon && !a.path.length && showIdle) bubble = actIcon;
      const f = this.flash.get(a.id), flashing = f && performance.now() - f < 900;
      const html = `${bubble ? `<div class="o3-bubble s-${st}">${bubble}</div>` : ''}<div class="o3-name ${this.selected === a.id ? 'sel' : ''} ${flashing ? 'flash' : ''}"><i style="background:${info.color}"></i>${esc(e.name)}${e.is_head ? ' <span>jefe</span>' : ''}${e.is_temp ? ' <span>temporal</span>' : ''}</div>`;
      if (a._html !== html) { a.label.innerHTML = html; a._html = html; }
    }
  }
  _onProject(e) { return e.is_director || this.state.tasks.some(t => t.employee_id === e.id && t.project_id === this.focusProject && !['done', 'failed', 'cancelled'].includes(t.status)); }

  // ---------- cámara e interacción ----------
  fit() {
    if (!this.bounds) return;
    const { W, D } = this.bounds;
    const dir = new THREE.Vector3(0.62, 1.05, 1.0).normalize();
    this.controls.target.set(0, 0, 0.5);
    this.camera.position.copy(this.controls.target).addScaledVector(dir, 120);
    this.camera.zoom = 1; this.camera.lookAt(this.controls.target); this.camera.updateProjectionMatrix(); this.camera.updateMatrixWorld();
    const inv = this.camera.matrixWorldInverse, p = new THREE.Vector3();
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const x of [-W / 2 - 0.6, W / 2 + 0.6]) for (const z of [-D / 2 - 0.6, D / 2 + 0.6]) for (const y of [-0.8, 3.4]) {
      p.set(x, y, z).applyMatrix4(inv); minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
    const vw = this.camera.right - this.camera.left, vh = this.camera.top - this.camera.bottom;
    this.camera.zoom = Math.min(vw / (maxX - minX), vh / (maxY - minY)) * 0.94;
    // centrar: mover cámara y objetivo según el desplazamiento en pantalla
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
    const delta = right.multiplyScalar(cx).add(up.multiplyScalar(cy));
    this.camera.position.add(delta); this.controls.target.add(delta);
    this.camera.updateProjectionMatrix(); this.controls.update();
  }
  zoom(f) { this.camera.zoom = THREE.MathUtils.clamp(this.camera.zoom * f, this.controls.minZoom, this.controls.maxZoom); this.camera.updateProjectionMatrix(); }
  focusOn(id) {
    const a = this.agents.get(id); if (!a) return;
    const delta = a.g.position.clone().sub(this.controls.target); delta.y = 0;
    this.controls.target.add(delta); this.camera.position.add(delta);
    if (this.camera.zoom < 1.6) { this.camera.zoom = 1.6; this.camera.updateProjectionMatrix(); }
  }
  _bind() {
    const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
    let down = null;
    const hit = ev => {
      const r = this.c.getBoundingClientRect();
      ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      const objs = []; for (const a of this.agents.values()) objs.push(a.g);
      const h = ray.intersectObjects(objs, true)[0];
      return h ? this.agents.get(h.object.userData.agentId) : null;
    };
    this.c.addEventListener('pointerdown', ev => { down = { x: ev.clientX, y: ev.clientY }; });
    this.c.addEventListener('pointermove', ev => { const a = hit(ev); this.hover = a?.id ?? null; this.c.style.cursor = a ? 'pointer' : 'grab'; });
    this.c.addEventListener('pointerup', ev => {
      if (!down || Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 5) return;
      const a = hit(ev); if (!a) return;
      this.selected = a.id; a.emp.is_director ? this.onSelectDirector?.(a.emp) : this.onSelect?.(a.emp);
    });
    this.labels.addEventListener('click', ev => {
      const el = ev.target.closest('.o3-label'); if (!el) return;
      for (const a of this.agents.values()) if (a.label === el) { this.selected = a.id; a.emp.is_director ? this.onSelectDirector?.(a.emp) : this.onSelect?.(a.emp); }
    });
  }
}

// tiempo que lleva en su tarea actual
export function elapsed(state, empId) {
  const t = state.tasks.find(x => x.employee_id === empId && x.status === 'running' && x.started_at);
  if (!t) return '';
  const s = Math.max(0, (Date.now() - new Date(t.started_at.includes('T') ? t.started_at : t.started_at.replace(' ', 'T') + 'Z')) / 1000);
  return s < 60 ? `${Math.floor(s)} s` : s < 3600 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : `${Math.floor(s / 3600)} h ${Math.floor(s % 3600 / 60)} min`;
}
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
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
