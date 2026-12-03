// Oficina 3D de ELIOT (Three.js). Original: planta abierta con departamentos, despacho, reuniones,
// café, juegos y equipo temporal. Cada movimiento refleja el estado REAL que manda el servidor.
import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';

export const STATUS = {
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
const BUSY = new Set(['working', 'thinking', 'collaborating', 'reviewing']);
const SKIN = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac, 0xd9a066];
const HAIR = [0x2b1d14, 0x4a3020, 0x8b5a2b, 0xd4a017, 0x111111, 0x7c2d12, 0x9ca3af];
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const V = (x, z, y = 0) => new THREE.Vector3(x, y, z);

// ---------- materiales y piezas ----------
const M = {};
function mat(key, color, opts = {}) {
  if (!M[key]) M[key] = new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0.05, ...opts });
  return M[key];
}
function box(w, h, d, material, x = 0, y = 0, z = 0, shadow = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z); m.castShadow = shadow; m.receiveShadow = true; return m;
}
function cyl(rt, rb, h, material, x = 0, y = 0, z = 0, seg = 16) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), material);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; return m;
}
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.userData.canvas = c; return t;
}
function plant(scale = 1) {
  const g = new THREE.Group();
  g.add(cyl(0.22 * scale, 0.17 * scale, 0.4 * scale, mat('pot', 0xe7e0d6), 0, 0.2 * scale, 0));
  const leaves = mat('leaf', 0x3f8f4f, { roughness: 0.9 });
  for (let i = 0; i < 5; i++) {
    const l = new THREE.Mesh(new THREE.IcosahedronGeometry(0.28 * scale, 0), leaves);
    l.position.set(rnd(-0.15, 0.15) * scale, (0.6 + i * 0.13) * scale, rnd(-0.15, 0.15) * scale);
    l.scale.setScalar(1 - i * 0.12); l.castShadow = true; g.add(l);
  }
  return g;
}
function chair(color = 0x2d3340) {
  const g = new THREE.Group();
  const m = mat('chair' + color, color);
  g.add(box(0.5, 0.08, 0.5, m, 0, 0.48, 0));
  g.add(box(0.5, 0.55, 0.07, m, 0, 0.8, 0.24));
  g.add(cyl(0.03, 0.03, 0.42, mat('steel', 0x9ca3af, { metalness: 0.6, roughness: 0.4 }), 0, 0.24, 0, 8));
  g.add(cyl(0.25, 0.25, 0.03, mat('steel', 0x9ca3af), 0, 0.03, 0, 10));
  return g;
}
const codeTex = canvasTex(256, 160, (c, w, h) => {
  c.fillStyle = '#0b1220'; c.fillRect(0, 0, w, h);
  const cols = ['#22c55e', '#60a5fa', '#f472b6', '#facc15', '#a78bfa', '#94a3b8'];
  for (let y = 10; y < h - 6; y += 12) { let x = 10 + Math.random() * 20; while (x < w - 30) { const len = 10 + Math.random() * 50; c.fillStyle = pick(cols); c.fillRect(x, y, len, 5); x += len + 8; if (Math.random() < 0.3) break; } }
});
function desk(withMonitor = true) {
  const g = new THREE.Group();
  const wood = mat('deskwood', 0xd9c2a0), leg = mat('desklegs', 0x374151);
  g.add(box(1.5, 0.06, 0.75, wood, 0, 0.75, 0));
  for (const [x, z] of [[-0.7, -0.33], [0.7, -0.33], [-0.7, 0.33], [0.7, 0.33]]) g.add(box(0.05, 0.75, 0.05, leg, x, 0.375, z));
  let screen = null;
  if (withMonitor) {
    g.add(box(0.06, 0.3, 0.06, leg, 0, 0.93, -0.22));
    g.add(box(0.75, 0.45, 0.04, mat('monitor', 0x111827), 0, 1.2, -0.25));
    screen = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.38), new THREE.MeshStandardMaterial({ color: 0x0b1220, emissive: 0x000000, emissiveMap: codeTex, emissiveIntensity: 0 }));
    screen.position.set(0, 1.2, -0.227); g.add(screen);
    g.add(box(0.45, 0.02, 0.15, mat('kbd', 0x1f2937), 0, 0.79, 0.05));
  }
  g.userData.screen = screen;
  return g;
}
function labelSign(text, color, w = 3, h = 0.7) {
  const tex = canvasTex(512, 120, (c, W, H) => {
    c.fillStyle = '#0f131b'; c.fillRect(0, 0, W, H);
    c.fillStyle = color; c.fillRect(0, H - 12, W, 12); c.fillRect(18, 34, 26, 26);
    c.fillStyle = '#f3f4f6'; c.font = '700 46px Inter, system-ui, sans-serif'; c.textBaseline = 'middle';
    let t = text; while (c.measureText(t).width > W - 80 && t.length > 4) t = t.slice(0, -2) + '…';
    c.fillText(t, 60, 50);
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
  return m;
}

// ---------- personaje ----------
class Agent {
  constructor(emp, world) {
    this.id = emp.id; this.world = world; this.emp = emp;
    const g = this.g = new THREE.Group();
    const shirt = new THREE.MeshStandardMaterial({ color: new THREE.Color(emp.color || '#64748b'), roughness: 0.75 });
    const skin = new THREE.MeshStandardMaterial({ color: SKIN[emp.id % SKIN.length], roughness: 0.7 });
    const pants = new THREE.MeshStandardMaterial({ color: emp.is_director ? 0x1f2937 : 0x334155, roughness: 0.8 });
    const hairM = new THREE.MeshStandardMaterial({ color: HAIR[(emp.id * 7) % HAIR.length], roughness: 0.9 });
    this.mats = [shirt, skin, pants, hairM];
    // piernas (pivote en la cadera)
    this.legs = [-0.1, 0.1].map(x => { const p = new THREE.Group(); p.position.set(x, 0.85, 0); const l = box(0.15, 0.82, 0.18, pants, 0, -0.41, 0); p.add(l); p.add(box(0.16, 0.08, 0.26, mat('shoe', 0x111111), 0, -0.82, 0.04)); g.add(p); return p; });
    this.body = new THREE.Group(); g.add(this.body);
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.38, 4, 10), shirt); torso.position.y = 1.2; torso.scale.z = 0.7; torso.castShadow = true; this.body.add(torso);
    if (emp.is_director) { this.body.add(box(0.06, 0.32, 0.02, mat('tie', 0xd4a017), 0, 1.28, 0.16)); }
    if (emp.is_temp) { this.body.add(box(0.12, 0.08, 0.02, mat('badge', 0xfbbf24), 0.1, 1.35, 0.16)); }
    if (emp.is_head) { this.body.add(box(0.06, 0.3, 0.02, mat('headtie', 0x111827), 0, 1.28, 0.16)); this.body.add(box(0.1, 0.06, 0.02, mat('star', 0xfacc15, { emissive: 0xfacc15, emissiveIntensity: 0.4 }), -0.12, 1.38, 0.16)); }
    this.head = new THREE.Group(); this.head.position.y = 1.68; this.body.add(this.head);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), skin); head.castShadow = true; this.head.add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.18, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), hairM); hair.position.y = 0.02; hair.rotation.x = -0.25; this.head.add(hair);
    for (const x of [-0.06, 0.06]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 6), mat('eye', 0x111111)); e.position.set(x, 0.02, 0.155); this.head.add(e); }
    if (emp.is_director) { const crown = cyl(0.11, 0.13, 0.08, mat('gold', 0xfbbf24, { metalness: 0.7, roughness: 0.3 }), 0, 0.2, 0, 8); this.head.add(crown); }
    // brazos (pivote en el hombro)
    this.arms = [-0.29, 0.29].map(x => { const p = new THREE.Group(); p.position.set(x, 1.42, 0); p.add(box(0.11, 0.6, 0.13, shirt, 0, -0.28, 0)); p.add(box(0.1, 0.1, 0.1, skin, 0, -0.62, 0)); this.body.add(p); return p; });
    // objeto en la mano (taza / pala)
    this.mug = cyl(0.045, 0.04, 0.1, mat('mugw', 0xffffff), 0, -0.68, 0.06, 10); this.mug.visible = false; this.arms[1].add(this.mug);
    this.paddle = new THREE.Group(); this.paddle.add(cyl(0.11, 0.11, 0.02, mat('paddle', 0xdc2626), 0, -0.8, 0.05, 14)); this.paddle.children[0].rotation.x = Math.PI / 2; this.paddle.visible = false; this.arms[1].add(this.paddle);
    // anillo de selección
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.52, 32), new THREE.MeshBasicMaterial({ color: 0xe8c547, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
    this.ring.rotation.x = -Math.PI / 2; this.ring.position.y = 0.02; g.add(this.ring);
    // disco de estado en el suelo (se entiende desde lejos)
    this.disc = new THREE.Mesh(new THREE.CircleGeometry(0.46, 32), new THREE.MeshBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.5, depthWrite: false }));
    this.disc.rotation.x = -Math.PI / 2; this.disc.position.y = 0.015; g.add(this.disc);
    // baliza (te necesita)
    this.beacon = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
    this.beacon.position.y = 2.25; this.beacon.visible = false; g.add(this.beacon);
    g.traverse(o => { o.userData.agentId = emp.id; });
    world.scene.add(g);
    this.path = []; this.spot = null; this.activity = null; this.pose = 'stand'; this.t = Math.random() * 10; this.nextThink = 0; this.speed = rnd(1.5, 1.9); this.opacity = 1; this.leaving = false;
    // etiqueta HTML
    this.label = document.createElement('div'); this.label.className = 'o3-label';
    world.labels.append(this.label);
  }
  setVisualOpacity(o) {
    if (Math.abs(o - this.opacity) < 0.01) return;
    this.opacity = o;
    for (const m of this.mats) { m.transparent = o < 1; m.opacity = o; }
  }
  goTo(spot) {
    if (this.spot === spot) return;
    if (this.spot) this.spot.taken = this.spot.taken === this ? null : this.spot.taken;
    const from = this.spot;
    this.spot = spot; if (spot) spot.taken = this;
    this.path = this.world.route(from, spot, this.g.position);
    this.pose = 'walk';
  }
  update(dt, now) {
    this.t += dt;
    const g = this.g;
    if (this.path.length) {
      const target = this.path[0];
      const d = target.clone().sub(g.position); d.y = 0;
      const dist = d.length();
      const step = this.speed * dt;
      if (dist <= step) { g.position.copy(target); this.path.shift(); }
      else {
        g.position.addScaledVector(d.normalize(), step);
        const ang = Math.atan2(d.x, d.z);
        g.rotation.y = lerpAngle(g.rotation.y, ang, Math.min(1, dt * 10));
      }
      this.pose = 'walk';
      if (!this.path.length) this.arrive();
    }
    this.animate(dt);
  }
  arrive() {
    const s = this.spot; if (!s) return;
    this.pose = s.sit ? 'sit' : 'stand';
    this.faceTo = s.face;
    if (this.leaving && s.kind === 'exit') { this.gone = true; }
  }
  animate(dt) {
    const t = this.t, g = this.g, L = this.legs, A = this.arms, act = this.activity;
    if (this.faceTo != null && this.pose !== 'walk') g.rotation.y = lerpAngle(g.rotation.y, this.faceTo, Math.min(1, dt * 6));
    this.mug.visible = act === 'coffee' || act === 'sofa-coffee';
    this.paddle.visible = act === 'pingpong' && this.pose !== 'walk';
    let bodyY = 0, legX = 0, armL = 0, armR = 0, headTilt = 0;
    if (this.pose === 'walk') {
      const s = Math.sin(t * 9);
      legX = s * 0.6; armL = -s * 0.5; armR = s * 0.5; bodyY = Math.abs(Math.cos(t * 9)) * 0.04;
      L[0].rotation.x = legX; L[1].rotation.x = -legX;
    } else if (this.pose === 'sit') {
      bodyY = -0.36; L[0].rotation.x = L[1].rotation.x = -Math.PI / 2;
      if (act === 'typing') { armL = -1.1 + Math.sin(t * 16) * 0.08; armR = -1.1 + Math.sin(t * 16 + 1.5) * 0.08; headTilt = 0.15; }
      else if (act === 'thinking') { armL = -0.3; armR = -2.2; headTilt = -0.1 + Math.sin(t * 1.5) * 0.05; }
      else if (act === 'sofa-coffee') { armR = -1.4 + Math.max(0, Math.sin(t * 0.8)) * 0.6; armL = -0.2; }
      else { armL = -0.5; armR = -0.5; headTilt = Math.sin(t * 0.5) * 0.08; }
    } else {
      L[0].rotation.x = L[1].rotation.x = 0;
      bodyY = Math.sin(t * 2) * 0.008;
      if (act === 'coffee') { armR = -1.3 + Math.max(0, Math.sin(t * 0.9)) * 0.7; armL = -0.1; }
      else if (act === 'pingpong') { armR = -1.0 + Math.sin(t * 5) * 0.7; armL = -0.3; bodyY = Math.abs(Math.sin(t * 5)) * 0.05; }
      else if (act === 'chat') { armR = -0.4 + Math.sin(t * 3) * 0.3; armL = -0.2; headTilt = Math.sin(t * 2) * 0.1; }
      else if (act === 'arcade') { armL = -1.2 + Math.sin(t * 14) * 0.15; armR = -1.2 + Math.cos(t * 13) * 0.15; }
      else if (act === 'wave') { armR = -2.6 + Math.sin(t * 8) * 0.4; armL = -0.1; }
      else if (act === 'review') { armL = -0.6; armR = -0.9; headTilt = 0.25; }
      else { armL = Math.sin(t * 1.2) * 0.05; armR = -Math.sin(t * 1.2) * 0.05; }
    }
    this.body.position.y = bodyY; L[0].position.y = L[1].position.y = 0.85 + (this.pose === 'sit' ? -0.36 : bodyY);
    if (this.pose === 'sit') { L[0].position.z = L[1].position.z = 0; }
    A[0].rotation.x = armL; A[1].rotation.x = armR; this.head.rotation.x = headTilt;
    // baliza
    this.beacon.visible = this.emp.status === 'needs_approval';
    if (this.beacon.visible) { const p = (Math.sin(t * 6) + 1) / 2; this.beacon.scale.setScalar(0.8 + p * 0.5); this.beacon.position.y = 2.25 + p * 0.08; }
    const stc = STATUS[this.emp.status]?.color || '#64748b';
    if (this._stc !== stc) { this._stc = stc; this.disc.material.color.set(stc); }
    this.disc.material.opacity = this.emp.status === 'idle' || !this.emp.status ? 0.22 : 0.45 + Math.sin(t * 3) * 0.1;
    const sel = this.world.selected === this.id, hov = this.world.hover === this.id;
    this.ring.material.opacity = sel ? 0.9 : hov ? 0.5 : 0;
  }
  dispose() {
    this.world.scene.remove(this.g); this.label.remove();
    if (this.spot && this.spot.taken === this) this.spot.taken = null;
  }
}
function lerpAngle(a, b, t) { let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI; if (d < -Math.PI) d += Math.PI * 2; return a + d * t; }

// ---------- la oficina ----------
export class Office3D {
  constructor(canvas, { onSelect, onSelectDirector } = {}) {
    this.c = canvas; this.onSelect = onSelect; this.onSelectDirector = onSelectDirector;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.05;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 400);
    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.08, maxPolarAngle: 1.32, minDistance: 6, maxDistance: 120, screenSpacePanning: false });
    this.labels = document.createElement('div'); this.labels.className = 'o3-labels'; canvas.parentElement.append(this.labels);
    this.agents = new Map(); this.state = null; this.layoutKey = ''; this.selected = null; this.hover = null; this.focusProject = null;
    this.clock = new THREE.Clock(); this.fitted = false; this.flash = new Map();
    this._lights(); this._bind();
    new ResizeObserver(() => this._resize()).observe(canvas); this._resize();
    const loop = () => { requestAnimationFrame(loop); this._frame(); };
    loop();
  }

  _lights() {
    const h = new Date().getHours(), night = h < 7 || h >= 20;
    this.scene.background = canvasTex(16, 256, (c, w, h) => {
      const g = c.getContext ? c : c; const gr = g.createLinearGradient(0, 0, 0, h);
      if (night) { gr.addColorStop(0, '#0a1020'); gr.addColorStop(1, '#1d2740'); } else { gr.addColorStop(0, '#9cc3ea'); gr.addColorStop(0.6, '#d8e8f6'); gr.addColorStop(1, '#eef3f8'); }
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    });
    this.scene.fog = new THREE.Fog(night ? 0x1d2740 : 0xe6eef6, 110, 230);
    this.night = night;
    this.scene.add(new THREE.HemisphereLight(night ? 0x8090c0 : 0xffffff, night ? 0x202030 : 0xb9a58a, night ? 0.9 : 1.25));
    const sun = this.sun = new THREE.DirectionalLight(night ? 0xffd9a8 : 0xfff3e0, night ? 1.1 : 2.2);
    sun.position.set(-25, 40, 18); sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
    Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 40, bottom: -40, near: 1, far: 120 });
    this.scene.add(sun);
  }

  _resize() {
    const w = this.c.clientWidth, h = this.c.clientHeight; if (!w || !h) return;
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    if (this.state && !this.fitted) { this.fit(); this.fitted = true; }
  }

  setState(s) {
    this.state = s;
    const deps = s.departments.map(d => d.id + d.key).join(',');
    const desks = s.employees.filter(e => e.is_temp !== 2).map(e => e.id + ':' + e.department_id).join(',');
    const key = deps + '|' + desks + '|' + s.office.name;
    if (key !== this.layoutKey) { this.layoutKey = key; this._build(); if (!this.fitted && this.c.clientWidth) { this.fit(); this.fitted = true; } }
    this._syncAgents();
    this._updateScreen();
  }
  pulse(id) { this.flash.set(id, performance.now()); }

  // ---------- construir la planta ----------
  _build() {
    const s = this.state;
    if (this.world) { this.scene.remove(this.world); }
    const W0 = this.world = new THREE.Group(); this.scene.add(W0);
    for (const a of this.agents.values()) { if (a.spot) a.spot.taken = null; a.spot = null; a.path = []; a.nextThink = 0; }
    if (this.ball) this.scene.remove(this.ball);
    this.spots = { desk: new Map(), coffee: [], sofa: [], pingpong: [], water: [], arcade: [], window: [], meeting: [], bossWindow: [], tempDesks: [], visit: new Map(), exit: null, paused: [] };
    const depts = s.departments.filter(d => !['direccion', 'apoyo'].includes(d.key));
    const temps = s.employees.filter(e => e.is_temp === 1);
    const perRow = Math.max(2, Math.min(4, depts.length || 2));
    const podW = 9, podD = 8, gap = 2.4;
    const rows = Math.max(1, Math.ceil(depts.length / perRow));
    const W = Math.max(42, perRow * (podW + gap) + gap);
    const zTop = 9.2, rowZ = r => 10.6 + r * (podD + 2.6), zBottom = rowZ(rows - 1) + podD + 1.3, zS0 = zBottom + 1.3, D = zS0 + 10;
    this.bounds = { W, D };
    const off = this.off = new THREE.Vector3(0, 0, -D / 2);
    W0.position.copy(off);
    const P = (x, z, y = 0) => new THREE.Vector3(x, y, z).add(off); // coordenada del mundo

    // suelo
    const floorTex = canvasTex(512, 512, (c, w, h) => {
      c.fillStyle = '#d6c1a1'; c.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 32) for (let x = (y / 32) % 2 ? -64 : 0; x < w; x += 128) { c.fillStyle = `hsl(34, 36%, ${66 + Math.random() * 7}%)`; c.fillRect(x + 1, y + 1, 126, 30); }
    });
    floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping; floorTex.repeat.set(W / 8, D / 8);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.85 }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0, D / 2); floor.receiveShadow = true; W0.add(floor);
    const base = new THREE.Mesh(new THREE.BoxGeometry(W + 1, 0.6, D + 1), mat('base', 0x2a2f3a)); base.position.set(0, -0.31, D / 2); base.receiveShadow = true; W0.add(base);
    // paredes exteriores (norte con ventanales, oeste/este bajas)
    const wallM = mat('wall', 0xf4f1ec), glassM = new THREE.MeshPhysicalMaterial({ color: 0xbfdbfe, transparent: true, opacity: 0.28, roughness: 0.05, metalness: 0, transmission: 0.2, depthWrite: false });
    W0.add(box(W, 3.2, 0.25, wallM, 0, 1.6, -0.12));
    for (let x = -W / 2 + 2; x < W / 2 - 1; x += 3.2) { const win = box(2.6, 1.7, 0.05, mat('window', 0x9cc9ee, { emissive: 0x6aa6d6, emissiveIntensity: 0.25, roughness: 0.1 }), x + 1.1, 1.75, 0.02, false); W0.add(win); }
    W0.add(box(0.25, 1.1, D, wallM, -W / 2 + 0.12, 0.55, D / 2)); W0.add(box(0.25, 1.1, D, wallM, W / 2 - 0.12, 0.55, D / 2));
    const rug = (x, z, w, d, color, op = 0.9) => { const r = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 1, transparent: op < 1, opacity: op })); r.rotation.x = -Math.PI / 2; r.position.set(x, 0.012, z); r.receiveShadow = true; W0.add(r); return r; };
    const spot = (kind, x, z, face, sit = false, extra = {}) => ({ kind, pos: P(x, z), face, sit, ...extra });

    // ----- grafo de pasillos -----
    const corridorZ = [zTop, ...Array.from({ length: rows - 1 }, (_, r) => rowZ(r) + podD + 1.3), zBottom];
    const podX = i => -((perRow - 1) * (podW + gap)) / 2 + i * (podW + gap);
    const aisleX = [-W / 2 + 1.3, W / 2 - 1.3, ...Array.from({ length: perRow + 1 }, (_, i) => podX(i) - (podW + gap) / 2).filter(x => x > -W / 2 + 1 && x < W / 2 - 1)];
    const nodeX = new Set([...aisleX, ...Array.from({ length: perRow }, (_, i) => podX(i))]);
    // ----- fila norte: reuniones · despacho · café -----
    const roomW = 13;
    const meet = { x0: -W / 2, x1: -W / 2 + roomW }, boss = { x0: -6.5, x1: 6.5 }, cafe = { x0: W / 2 - roomW, x1: W / 2 };
    const doorX = { meet: (meet.x0 + meet.x1) / 2, boss: 0, cafe: (cafe.x0 + cafe.x1) / 2 };
    Object.values(doorX).forEach(x => nodeX.add(x));
    const glassWall = (x0, x1, z, door) => {
      const segs = door != null ? [[x0, door - 0.9], [door + 0.9, x1]] : [[x0, x1]];
      for (const [a, b] of segs) if (b - a > 0.1) { const g = box(b - a, 2.6, 0.06, glassM, (a + b) / 2, 1.3, z, false); g.castShadow = false; W0.add(g); W0.add(box(b - a, 0.08, 0.1, mat('frame', 0x4b5563), (a + b) / 2, 2.62, z)); }
    };
    const sideWall = (x, z0, z1) => W0.add(box(0.15, 2.6, z1 - z0, wallM, x, 1.3, (z0 + z1) / 2));
    // sala de reuniones
    rug((meet.x0 + meet.x1) / 2, 4, roomW - 1, 7.4, '#cbd5e1');
    glassWall(meet.x0, meet.x1, 8, doorX.meet); sideWall(meet.x1, 0, 8);
    const tbl = box(6, 0.08, 2.2, mat('meetTable', 0xf8fafc), doorX.meet, 0.76, 3.8); W0.add(tbl);
    W0.add(box(0.3, 0.72, 0.3, mat('desklegs', 0x374151), doorX.meet, 0.36, 3.8));
    for (let i = 0; i < 4; i++) for (const side of [-1, 1]) {
      const cx = doorX.meet - 2.25 + i * 1.5, cz = 3.8 + side * 1.55;
      const ch = chair(0x334155); ch.position.set(cx, 0, cz); ch.rotation.y = side > 0 ? 0 : Math.PI; W0.add(ch);
      this.spots.meeting.push(spot('meeting', cx, cz, side > 0 ? Math.PI : 0, true, { via: [P(doorX.meet, 7.2)], node: `${doorX.meet},${zTop}` }));
    }
    this.screenTex = canvasTex(1024, 512, () => {});
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(5, 2.5), new THREE.MeshBasicMaterial({ map: this.screenTex })); scr.position.set(doorX.meet, 1.8, 0.2); W0.add(scr);
    W0.add(box(5.2, 2.7, 0.08, mat('monitor', 0x111827), doorX.meet, 1.8, 0.14));
    // despacho de ELIOT
    rug(0, 4, 12, 7.4, '#7f1d1d'); rug(0, 4, 11, 6.6, '#991b1b');
    glassWall(boss.x0, boss.x1, 8, 0); sideWall(boss.x0, 0, 8); sideWall(boss.x1, 0, 8);
    const bd = desk(true); bd.scale.set(1.35, 1, 1.2); bd.position.set(0, 0, 3.4); bd.rotation.y = Math.PI; W0.add(bd);
    const bch = chair(0x111827); bch.position.set(0, 0, 2.5); bch.rotation.y = Math.PI; W0.add(bch);
    const bossSpot = spot('desk', 0, 2.55, 0, true, { via: [P(0, 7.2)], node: `0,${zTop}`, screen: bd.userData.screen });
    this.spots.bossDesk = bossSpot;
    this.spots.bossWindow.push(spot('window', -4.5, 1, Math.PI, false, { via: [P(0, 7.2)], node: `0,${zTop}` }), spot('window', 4.5, 1, Math.PI, false, { via: [P(0, 7.2)], node: `0,${zTop}` }));
    [[-5.6, 7.2], [5.6, 7.2]].forEach(([x, z]) => { const p = plant(1.3); p.position.set(x, 0, z); W0.add(p); });
    const nameplate = labelSign('Despacho de ELIOT', '#d4a017', 4.4, 0.9); nameplate.position.set(0, 2.9, 8.05); W0.add(nameplate);
    // zona café
    rug((cafe.x0 + cafe.x1) / 2, 4, roomW - 1, 7.4, '#78350f', 0.55); sideWall(cafe.x0, 0, 8);
    W0.add(box(6, 0.95, 0.7, mat('counter', 0x3f3f46), doorX.cafe - 1, 0.475, 0.7));
    W0.add(box(6.1, 0.05, 0.8, mat('countertop', 0xe7e5e4), doorX.cafe - 1, 0.97, 0.7));
    const cm = box(0.55, 0.7, 0.45, mat('coffeeMachine', 0x18181b, { metalness: 0.4 }), doorX.cafe - 2.2, 1.35, 0.65); W0.add(cm);
    W0.add(box(0.2, 0.06, 0.1, mat('led', 0x22c55e, { emissive: 0x22c55e, emissiveIntensity: 1 }), doorX.cafe - 2.2, 1.55, 0.88));
    W0.add(cyl(0.12, 0.12, 0.25, mat('mugw', 0xffffff), doorX.cafe - 0.5, 1.1, 0.6, 10));
    for (let i = 0; i < 3; i++) this.spots.coffee.push(spot('coffee', doorX.cafe - 3 + i * 1.4, 1.65, Math.PI, false, { via: [], node: `${doorX.cafe},${zTop}` }));
    // sofá + mesita
    const sofaM = mat('sofa', 0x475569);
    W0.add(box(4.2, 0.45, 1, sofaM, doorX.cafe, 0.32, 6.3)); W0.add(box(4.2, 0.7, 0.25, sofaM, doorX.cafe, 0.75, 6.75));
    W0.add(box(0.25, 0.6, 1, sofaM, doorX.cafe - 2.1, 0.5, 6.3)); W0.add(box(0.25, 0.6, 1, sofaM, doorX.cafe + 2.1, 0.5, 6.3));
    W0.add(cyl(0.6, 0.6, 0.05, mat('glassTable', 0xe5e7eb), doorX.cafe, 0.45, 4.9)); W0.add(cyl(0.05, 0.05, 0.45, mat('steel', 0x9ca3af), doorX.cafe, 0.22, 4.9));
    for (let i = 0; i < 3; i++) this.spots.sofa.push(spot('sofa', doorX.cafe - 1.3 + i * 1.3, 6.25, Math.PI, true, { via: [], node: `${doorX.cafe},${zTop}` }));
    this.spots.window.push(spot('window', cafe.x1 - 1.2, 1.2, Math.PI, false, { via: [], node: `${doorX.cafe},${zTop}` }));
    [[cafe.x1 - 0.9, 7.2], [cafe.x0 + 0.9, 0.9]].forEach(([x, z]) => { const p = plant(1.2); p.position.set(x, 0, z); W0.add(p); });
    const cafeSign = labelSign('Café y descanso', '#b45309', 4.2, 0.9); cafeSign.position.set(doorX.cafe, 2.95, 8.05); W0.add(cafeSign);
    const meetSign = labelSign('Sala de reuniones', '#64748b', 4.4, 0.9); meetSign.position.set(doorX.meet, 2.9, 8.05); W0.add(meetSign);

    // ----- islas de departamentos -----
    depts.forEach((d, i) => {
      const r = Math.floor(i / perRow), col = i % perRow;
      const nInRow = Math.min(perRow, depts.length - r * perRow);
      const cx = podX(col) + ((perRow - nInRow) * (podW + gap)) / 2, z0 = rowZ(r), cz = z0 + podD / 2;
      nodeX.add(cx);
      rug(cx, cz, podW, podD, d.color || '#64748b', 0.35);
      const border = new THREE.Mesh(new THREE.PlaneGeometry(podW, 0.12), new THREE.MeshBasicMaterial({ color: new THREE.Color(d.color || '#64748b') })); border.rotation.x = -Math.PI / 2; border.position.set(cx, 0.015, z0 + 0.06); W0.add(border);
      const sign = labelSign(d.name, d.color || '#64748b', 5.6, 1.25); sign.position.set(cx, 3.4, z0 + 0.4); sign.rotation.x = -0.35; W0.add(sign);
      
      W0.add(box(0.02, 0.9, 0.02, mat('wire', 0x111111), cx - 2.4, 4.4, z0 + 0.4)); W0.add(box(0.02, 0.9, 0.02, mat('wire', 0x111111), cx + 2.4, 4.4, z0 + 0.4));
      const all = s.employees.filter(e => e.department_id === d.id && !e.is_director && e.is_temp !== 2);
      const head = all.find(e => e.is_head);
      const emps = all.filter(e => e !== head);
      if (head) {
        // mesa del jefe al frente de la isla, mirando a su equipo
        const hz = z0 + podD - 1.25;
        const hd = desk(true); hd.scale.set(1.25, 1, 1.1); hd.position.set(cx, 0, hz); W0.add(hd);
        const hc = chair(0x111827); hc.position.set(cx, 0, hz + 0.85); W0.add(hc);
        this.spots.desk.set(head.id, spot('desk', cx, hz + 0.85, Math.PI, true, { via: [P(cx + 1.2, hz + 0.85)], node: `${cx},${corridorZ[r + 1]}`, screen: hd.userData.screen }));
        this.spots.visit.set(head.id, spot('visit', cx - 1.2, hz + 0.3, Math.PI / 2, false, { via: [P(cx - 1.2, hz + 0.9)], node: `${cx},${corridorZ[r + 1]}` }));
      }
      const slots = Math.max(2, Math.min(6, emps.length));
      for (let k = 0; k < slots; k++) {
        const side = k % 2 === 0 ? -1 : 1, row = Math.floor(k / 2);
        const dx = cx + side * 2.2, dz = z0 + 1.5 + row * (slots > 4 ? 1.75 : 2.1);
        const dk = desk(true); dk.position.set(dx, 0, dz); dk.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2; W0.add(dk);
        const ch = chair(0x1f2937); ch.position.set(cx + side * 1.35, 0, dz); ch.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2; W0.add(ch);
        if (emps[k]) {
          const sp = spot('desk', cx + side * 1.3, dz, side < 0 ? -Math.PI / 2 : Math.PI / 2, true,
            { via: [P(cx, dz)], node: `${cx},${corridorZ[r]}`, alt: `${cx},${corridorZ[r + 1]}`, screen: dk.userData.screen });
          this.spots.desk.set(emps[k].id, sp);
          this.spots.visit.set(emps[k].id, spot('visit', cx + side * 0.4, dz + 0.6, side < 0 ? -Math.PI / 2 : Math.PI / 2, false, { via: [P(cx, dz + 0.6)], node: `${cx},${corridorZ[r]}` }));
        }
        if (Math.random() < 0.5) { const acc = cyl(0.04, 0.04, 0.1, mat('mugw', 0xffffff), dx + (side < 0 ? 0.3 : -0.3), 0.83, dz + 0.45, 8); W0.add(acc); }
      }
      const pl = plant(1); pl.position.set(cx + podW / 2 - 0.6, 0, z0 + podD - 0.6); W0.add(pl);
      for (const lz of [z0 + 2.4, z0 + 5.2]) {
        W0.add(box(0.015, 1.3, 0.015, mat('wire', 0x111111), cx, 4.55, lz, false));
        const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.36, 0.26, 24, 1, true), mat('lampShade', 0xf4efe4, { side: THREE.DoubleSide, emissive: 0xffe7b0, emissiveIntensity: 0.35 }));
        shade.position.set(cx, 3.75, lz); shade.castShadow = false; W0.add(shade);
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8), new THREE.MeshBasicMaterial({ color: 0xfff1c9 })); bulb.position.set(cx, 3.62, lz); W0.add(bulb);
      }
      // pasillo interior de la isla como tramo vertical
      this._podLanes = this._podLanes || []; this._podLanes.push({ x: cx, za: corridorZ[r], zb: corridorZ[r + 1] });
    });

    // ----- fila sur: recepción · juegos · equipo temporal -----
    const zc = zS0 + 4.5;
    const rec = { x0: -W / 2, x1: -W / 2 + 13 }, games = { x0: -6.5, x1: 6.5 }, temp = { x0: W / 2 - 13, x1: W / 2 };
    const southX = { rec: (rec.x0 + rec.x1) / 2, games: 0, temp: (temp.x0 + temp.x1) / 2 };
    Object.values(southX).forEach(x => nodeX.add(x));
    rug(southX.rec, zc, 12, 8.5, '#e2e8f0', 0.8);
    W0.add(box(3.2, 1.05, 0.8, mat('reception', 0xf8fafc), southX.rec + 1, 0.52, zc - 1));
    W0.add(box(3.3, 0.06, 0.9, mat('countertop', 0xe7e5e4), southX.rec + 1, 1.07, zc - 1));
    const logo = labelSign(s.office.name || 'ELIOT', '#e8c547', 4, 0.9); logo.position.set(southX.rec + 1, 2.3, zS0 + 0.05); W0.add(logo);
    W0.add(box(4.2, 2.8, 0.15, mat('recwall', 0x1f2937), southX.rec + 1, 1.4, zS0 - 0.1));
    // ascensor (oeste)
    W0.add(box(0.2, 2.6, 2.4, mat('elevFrame', 0x6b7280, { metalness: 0.5 }), -W / 2 + 0.3, 1.3, zc + 1.8));
    W0.add(box(0.22, 2.2, 1.9, mat('elevDoor', 0xcbd5e1, { metalness: 0.7, roughness: 0.25 }), -W / 2 + 0.32, 1.1, zc + 1.8));
    this.spots.exit = spot('exit', -W / 2 + 1.1, zc + 1.8, -Math.PI / 2, false, { via: [], node: `${southX.rec},${zBottom}` });
    this.spots.water.push(spot('water', southX.rec - 3.6, zc + 2.4, Math.PI / 2, false, { via: [], node: `${southX.rec},${zBottom}` }), spot('water', southX.rec - 2.4, zc + 2.4, -Math.PI / 2, false, { via: [], node: `${southX.rec},${zBottom}` }));
    W0.add(cyl(0.18, 0.18, 1, mat('cooler', 0xf1f5f9), southX.rec - 3, 0.5, zc + 3.2)); W0.add(cyl(0.16, 0.16, 0.45, mat('water', 0x60a5fa, { transparent: true, opacity: 0.7 }), southX.rec - 3, 1.22, zc + 3.2));
    // sofá de espera
    W0.add(box(2.6, 0.45, 0.9, mat('sofa2', 0x0f766e), southX.rec + 2.5, 0.3, zc + 3.2)); W0.add(box(2.6, 0.6, 0.22, mat('sofa2', 0x0f766e), southX.rec + 2.5, 0.7, zc + 3.6));
    [[rec.x0 + 0.9, zS0 + 0.9], [rec.x1 - 0.8, zS0 + 8.6]].forEach(([x, z]) => { const p = plant(1.3); p.position.set(x, 0, z); W0.add(p); });
    // juegos: ping-pong + recreativa + pufs
    rug(0, zc, 12, 8.5, '#14532d', 0.35);
    const tt = new THREE.Group(); tt.position.set(0, 0, zc);
    tt.add(box(2.74, 0.05, 1.52, mat('ttTop', 0x166534, { roughness: 0.5 }), 0, 0.76, 0));
    tt.add(box(2.74, 0.006, 0.03, mat('ttLine', 0xffffff), 0, 0.79, 0)); tt.add(box(0.02, 0.16, 1.6, mat('ttNet', 0xe5e7eb), 0, 0.86, 0));
    for (const [x, z] of [[-1.2, -0.6], [1.2, -0.6], [-1.2, 0.6], [1.2, 0.6]]) tt.add(box(0.06, 0.74, 0.06, mat('desklegs', 0x374151), x, 0.37, z));
    W0.add(tt);
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), mat('ball', 0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.3 })); this.ball.visible = false; this.ball.castShadow = true; this.scene.add(this.ball);
    this.pingpong = { a: spot('pingpong', -1.85, zc, Math.PI / 2, false, { via: [], node: `0,${zBottom}` }), b: spot('pingpong', 1.85, zc, -Math.PI / 2, false, { via: [], node: `0,${zBottom}` }), center: P(0, zc, 0.95), until: 0 };
    const arcade = new THREE.Group(); arcade.position.set(4.6, 0, zS0 + 1);
    arcade.add(box(0.9, 1.8, 0.8, mat('arcade', 0x7c3aed), 0, 0.9, 0));
    arcade.add(box(0.7, 0.5, 0.05, mat('arcadeScreen', 0x0ea5e9, { emissive: 0x0ea5e9, emissiveIntensity: 0.8 }), 0, 1.4, 0.41));
    W0.add(arcade);
    this.spots.arcade.push(spot('arcade', 4.6, zS0 + 1.9, Math.PI, false, { via: [], node: `0,${zBottom}` }));
    [[-4.5, zc + 3], [-3.4, zc + 3.4]].forEach(([x, z], i) => { const b = new THREE.Mesh(new THREE.SphereGeometry(0.45, 14, 10), mat('puf' + i, i ? 0xf59e0b : 0xef4444)); b.scale.y = 0.6; b.position.set(x, 0.27, z); b.castShadow = true; W0.add(b); });
    const gs = labelSign('Zona de juegos', '#16a34a', 4.2, 0.95); gs.position.set(0, 2.9, zS0 + 0.2); W0.add(gs);
    // equipo temporal
    rug(southX.temp, zc, 12, 8.5, '#64748b', 0.3);
    const ts = labelSign('Equipo temporal', '#94a3b8', 4.6, 1); ts.position.set(southX.temp, 3.2, zS0 + 0.4); ts.rotation.x = -0.35; W0.add(ts);
    for (let k = 0; k < 4; k++) {
      const side = k % 2 === 0 ? -1 : 1, row = Math.floor(k / 2);
      const dx = southX.temp + side * 2.2, dz = zS0 + 2.5 + row * 2.6;
      const dk = desk(true); dk.position.set(dx, 0, dz); dk.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2; W0.add(dk);
      const ch = chair(0x1f2937); ch.position.set(southX.temp + side * 1.35, 0, dz); ch.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2; W0.add(ch);
      this.spots.tempDesks.push(spot('desk', southX.temp + side * 1.3, dz, side < 0 ? -Math.PI / 2 : Math.PI / 2, true, { via: [P(southX.temp, dz)], node: `${southX.temp},${zBottom}`, screen: dk.userData.screen }));
    }
    temps.forEach((e, i) => { if (this.spots.tempDesks[i]) this.spots.desk.set(e.id, this.spots.tempDesks[i]); });
    // pausa: rincón del sofá de recepción
    this.spots.paused = [0, 1].map(i => spot('sofa', southX.rec + 1.9 + i * 1.2, zc + 3.15, Math.PI, true, { via: [], node: `${southX.rec},${zBottom}` }));
    // ventanas laterales de la sala de reuniones para pasear
    this.spots.window.push(spot('window', meet.x0 + 1.2, 1.2, Math.PI, false, { via: [P(doorX.meet, 7.2)], node: `${doorX.meet},${zTop}` }));

    // ----- grafo -----
    const nodes = new Map(), addNode = (x, z) => { const k = `${x},${z}`; if (!nodes.has(k)) nodes.set(k, { k, p: P(x, z), e: [] }); return nodes.get(k); };
    const link = (a, b) => { const d = a.p.distanceTo(b.p); a.e.push([b, d]); b.e.push([a, d]); };
    const xs = [...nodeX].sort((a, b) => a - b);
    for (const z of corridorZ) { const row = xs.map(x => addNode(x, z)); for (let i = 1; i < row.length; i++) link(row[i - 1], row[i]); }
    for (const x of aisleX) for (let i = 1; i < corridorZ.length; i++) link(addNode(x, corridorZ[i - 1]), addNode(x, corridorZ[i]));
    for (const l of this._podLanes || []) link(addNode(l.x, l.za), addNode(l.x, l.zb));
    this._podLanes = null;
    this.graph = nodes;
    this.spots.entry = this.spots.exit;
  }

  // ruta entre dos puntos de interés pasando por pasillos
  route(from, to, curPos) {
    if (!to) return [];
    const pts = [];
    const fromNode = from ? this._nodeOf(from) : this._nearestNode(curPos);
    if (from) for (let i = (from.via || []).length - 1; i >= 0; i--) pts.push(from.via[i].clone());
    const toNode = this._nodeOf(to);
    if (!(from && from.node === to.node && (from.via || []).length && (to.via || []).length && from.via[0].distanceTo(to.via[0]) < 0.01)) {
      pts.push(...this._dijkstra(fromNode, toNode));
    }
    for (const v of to.via || []) pts.push(v.clone());
    pts.push(to.pos.clone());
    return pts;
  }
  _nodeOf(s) {
    const a = this.graph.get(s.node), b = s.alt && this.graph.get(s.alt);
    return a || b || this._nearestNode(s.pos);
  }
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
      if (e.is_temp === 2) {
        if (a && !a.leaving) { a.leaving = true; a.activity = 'walk'; a.goTo(this.spots.exit); }
        continue;
      }
      ids.add(e.id);
      if (!a) {
        a = new Agent(e, this); this.agents.set(e.id, a);
        const home = e.is_director ? this.spots.bossDesk : this.spots.desk.get(e.id);
        if (e.is_temp && this.started) { a.g.position.copy(this.spots.exit.pos); a.spot = this.spots.exit; }
        else if (home) { a.g.position.copy(home.pos); a.spot = home; home.taken = a; a.arrive(); }
      }
      const prev = a.emp.status;
      a.emp = e;
      if (prev !== e.status || a.emp.status_detail !== a._detail) { a._detail = e.status_detail; a.nextThink = 0; }
    }
    for (const [id, a] of this.agents) if (!ids.has(id) && !a.leaving) { a.dispose(); this.agents.delete(id); }
    this.started = true;
  }

  _decide(a, now) {
    const e = a.emp, st = e.status || 'idle';
    const home = e.is_director ? this.spots.bossDesk : this.spots.desk.get(e.id);
    if (a.leaving) return;
    if (!home) return;
    if (BUSY.has(st) || st === 'error') {
      // ELIOT revisando: va a la mesa del empleado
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
    if (st === 'needs_approval') { a.activity = 'wave'; return a.goTo(home.standSpot || (home.standSpot = { ...home, sit: false })); }
    if (st === 'paused') { const p = this.spots.paused.find(x => !x.taken || x.taken === a); a.activity = 'rest'; return a.goTo(p || home); }
    if (st === 'offline') { a.activity = 'rest'; return a.goTo(home); }
    // libre: algo con sentido cada cierto tiempo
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
    let total = options.reduce((s, o) => s + o[1], 0), r = Math.random() * total, choice = 'desk';
    for (const [k, w] of options) { if ((r -= w) <= 0) { choice = k; break; } }
    if (choice === 'pingpong') {
      const pp = this.pingpong;
      if (pp.a.taken && pp.a.taken !== a && pp.b.taken) choice = 'coffee';
      else {
        const partner = [...this.agents.values()].find(o => o !== a && !o.leaving && (o.emp.status || 'idle') === 'idle' && !o.emp.is_director && o.activity !== 'pingpong');
        if (partner && !pp.a.taken && !pp.b.taken) {
          const dur = rnd(20, 40);
          a.activity = partner.activity = 'pingpong'; a.nextThink = partner.nextThink = now + dur; pp.until = now + dur;
          a.goTo(pp.a); partner.goTo(pp.b); return;
        }
        choice = 'coffee';
      }
    }
    if (choice === 'desk') { a.activity = 'idle'; return a.goTo(home); }
    if (choice === 'sofa') { const f = free(this.spots.sofa); if (f.length) { a.activity = 'sofa-coffee'; return a.goTo(pick(f)); } }
    if (choice === 'water') {
      const f = free(this.spots.water);
      if (f.length) { a.activity = 'chat'; return a.goTo(f[0]); }
    }
    if (choice === 'arcade') { const f = free(this.spots.arcade); if (f.length) { a.activity = 'arcade'; return a.goTo(f[0]); } }
    if (choice === 'window') { const f = free(this.spots.window); if (f.length) { a.activity = 'idle'; return a.goTo(pick(f)); } }
    const c = free(this.spots.coffee);
    if (c.length) { a.activity = 'coffee'; return a.goTo(pick(c)); }
    a.activity = 'idle'; a.goTo(home);
  }

  // ---------- pantallas, etiquetas, bola ----------
  _updateScreen() {
    if (!this.screenTex) return;
    const s = this.state, c = this.screenTex.userData.canvas, x = c.getContext('2d');
    const running = s.goals.filter(g => ['running', 'planning', 'reporting'].includes(g.status));
    x.fillStyle = '#0b1220'; x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#e8c547'; x.font = '700 44px Inter, system-ui, sans-serif'; x.fillText('ELIOT · Encargos en curso', 40, 70);
    x.font = '30px Inter, system-ui, sans-serif';
    if (!running.length) { x.fillStyle = '#94a3b8'; x.fillText('Nada en marcha. El equipo está disponible.', 40, 140); }
    running.slice(0, 5).forEach((g, i) => {
      const ts = s.tasks.filter(t => t.goal_id === g.id), done = ts.filter(t => ['done', 'failed', 'cancelled'].includes(t.status)).length;
      const y = 140 + i * 72;
      x.fillStyle = '#f3f4f6'; let t = g.text; while (x.measureText(t).width > 760 && t.length > 6) t = t.slice(0, -2) + '…'; x.fillText(t, 40, y);
      x.fillStyle = '#1f2937'; x.fillRect(40, y + 16, 760, 12);
      x.fillStyle = '#e8c547'; x.fillRect(40, y + 16, ts.length ? 760 * done / ts.length : 40, 12);
      x.fillStyle = '#94a3b8'; x.fillText(ts.length ? `${done}/${ts.length}` : '…', 830, y + 10);
    });
    this.screenTex.needsUpdate = true;
  }

  _frame() {
    const dt = Math.min(0.05, this.clock.getDelta()), now = performance.now() / 1000;
    this.controls.update();
    if (!this.state || !this.graph) { this.renderer.render(this.scene, this.camera); return; }
    for (const [id, a] of this.agents) {
      this._decide(a, now);
      a.update(dt, now);
      if (a.gone) { a.dispose(); this.agents.delete(id); continue; }
      const st = a.emp.status;
      a.setVisualOpacity(st === 'offline' ? 0.45 : (this.focusProject && !this._onProject(a.emp) ? 0.35 : 1));
      const sp = a.spot;
      if (sp?.screen) sp.screen.material.emissiveIntensity = a.path.length ? 0 : BUSY.has(st) ? 0.9 + Math.sin(now * 8 + id) * 0.1 : st === 'idle' && a.activity === 'idle' ? 0.25 : 0;
      if (sp?.screen) sp.screen.material.emissive.set(st === 'reviewing' ? 0xffd27a : st === 'error' ? 0xff9a4a : st === 'collaborating' ? 0xc4b5fd : BUSY.has(st) || a.activity === 'idle' ? 0xffffff : 0x000000);
    }
    // ping-pong: la bola vuela solo si los dos jugadores están en su sitio
    const pp = this.pingpong, A = pp?.a.taken, B = pp?.b.taken;
    if (A && B && !A.path.length && !B.path.length && A.activity === 'pingpong' && B.activity === 'pingpong' && now < pp.until) {
      const ph = (now * 0.9) % 2, f = ph < 1 ? ph : 2 - ph;
      const x = THREE.MathUtils.lerp(pp.a.pos.x + 0.35, pp.b.pos.x - 0.35, f);
      this.ball.position.set(x, 0.95 + Math.sin(f * Math.PI * 2) ** 2 * 0.35, pp.center.z + Math.sin(now * 2.3) * 0.25); this.ball.visible = true;
    } else {
      this.ball.visible = false;
      if (A && B && now > pp.until && A.activity === 'pingpong') { A.nextThink = B.nextThink = 0; }
    }
    this.renderer.render(this.scene, this.camera);
    this._labels(now);
  }

  _labels(now) {
    const w = this.c.clientWidth, h = this.c.clientHeight, v = new THREE.Vector3();
    for (const a of this.agents.values()) {
      const e = a.emp, st = e.status || 'idle', info = STATUS[st] || STATUS.idle;
      v.copy(a.g.position); v.y += a.pose === 'sit' ? 1.95 : 2.35; v.project(this.camera);
      if (v.z > 1) { a.label.style.display = 'none'; continue; }
      a.label.style.display = '';
      const dist = this.camera.position.distanceTo(a.g.position), scale = THREE.MathUtils.clamp(42 / dist, 0.75, 1.25);
      a.label.style.transform = `translate(${(v.x + 1) / 2 * w}px, ${(1 - v.y) / 2 * h}px) translate(-50%, -100%) scale(${scale})`;
      a.label.style.zIndex = String(1000 - Math.round(dist));
      let bubble = '';
      const actIcon = { coffee: '☕', 'sofa-coffee': '☕', pingpong: '🏓', arcade: '🕹️', chat: '💬' }[a.activity];
      if (st === 'working') bubble = `${toolIcon(e.status_detail)} ${esc(clip(e.status_detail, 34))}`;
      else if (st === 'thinking') bubble = `💭 Pensando${'.'.repeat(1 + Math.floor(now * 2.5) % 3)}`;
      else if (st === 'collaborating') bubble = `🤝 ${esc(clip(e.status_detail, 34))}`;
      else if (st === 'reviewing') bubble = `🔍 ${esc(clip(e.status_detail, 34))}`;
      else if (st === 'needs_approval') bubble = `❗ ${esc(clip(e.status_detail || 'Te necesita', 30))}`;
      else if (st === 'error') bubble = `⚠️ ${esc(clip(e.status_detail || 'Error', 30))}`;
      else if (st === 'paused') bubble = '⏸ En pausa';
      else if (a.leaving) bubble = '👋 Hasta luego';
      else if (actIcon && !a.path.length) bubble = actIcon;
      const f = this.flash.get(a.id), flashing = f && performance.now() - f < 900;
      const html = `${bubble ? `<div class="o3-bubble s-${st}">${bubble}</div>` : ''}<div class="o3-name ${this.selected === a.id ? 'sel' : ''} ${flashing ? 'flash' : ''}"><i style="background:${info.color}"></i>${esc(e.name)}${e.is_head ? ' <span>jefe</span>' : ''}${e.is_temp ? ' <span>temporal</span>' : ''}</div>`;
      if (a._html !== html) { a.label.innerHTML = html; a._html = html; }
    }
  }

  _onProject(e) {
    return e.is_director || this.state.tasks.some(t => t.employee_id === e.id && t.project_id === this.focusProject && !['done', 'failed', 'cancelled'].includes(t.status));
  }

  // ---------- cámara e interacción ----------
  fit() {
    if (!this.bounds) return;
    const { W, D } = this.bounds, aspect = this.camera.aspect || 1.6;
    const span = 2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const dist = Math.max((W * 1.04) / (span * aspect), (D * 1.02) / span);
    this.controls.target.set(0, 0, 1);
    this.camera.position.set(0, dist * 0.8, dist * 0.6);
    this.controls.update();
  }
  zoom(f) {
    const dir = this.camera.position.clone().sub(this.controls.target);
    dir.multiplyScalar(1 / f);
    if (dir.length() < this.controls.minDistance || dir.length() > this.controls.maxDistance) return;
    this.camera.position.copy(this.controls.target).add(dir);
  }
  focusOn(id) {
    const a = this.agents.get(id); if (!a) return;
    const delta = a.g.position.clone().sub(this.controls.target);
    this.controls.target.add(delta); this.camera.position.add(delta);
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
      this.selected = a.id;
      a.emp.is_director ? this.onSelectDirector?.(a.emp) : this.onSelect?.(a.emp);
    });
    this.labels.addEventListener('click', ev => {
      const el = ev.target.closest('.o3-label'); if (!el) return;
      for (const a of this.agents.values()) if (a.label === el) { this.selected = a.id; a.emp.is_director ? this.onSelectDirector?.(a.emp) : this.onSelect?.(a.emp); }
    });
  }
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
