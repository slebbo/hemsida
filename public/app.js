import * as THREE from '/vendor/three-0.188b.min.js';
// Samma ?v= som app.js har fått av servern, så att texterna inte fastnar i en cache.
const { TEXTS, DEFAULT_LANG } = await import('/i18n.js' + new URL(import.meta.url).search);

// ============================================================ RATTAR ATT VRIDA PÅ
// Längder i km, vinklar i grader.

// yaw: 0 = kameran bakom dig och tittar framåt, 180 = framför dig och tittar bakåt på spåret.
// pitch: hur högt kameran sitter, 90 = rakt ovanifrån. lift: höjer punkten kameran tittar på.
// Dra och scrolla på sidan för att prova. Värdena visas uppe till vänster.
const CAMERAS = {
  'bakåt':          { text: 'cam.back', yaw: 180, pitch: 14, dist: 4,     lift: 0 },
  'följ':           { text: 'cam.follow', yaw: 0,   pitch: 18, dist: 5,     lift: 0 },
  'snett ovanifrån':{ text: 'cam.tilted', yaw: 145, pitch: 38, dist: 40,    lift: 0 },
  'fågel':          { text: 'cam.bird', yaw: 0,   pitch: 89, dist: 150,   lift: 0 },
  'first-person':   { text: 'cam.first', yaw: 0,   pitch: 2,  dist: 0.01,  lift: 0.25 },
  'glob':           { text: 'cam.globe', yaw: 0,   pitch: 89, dist: 14000, lift: 0 },
};
const FOV = 60;

const TRAIL = {
  width: 0.06,    // halva bredden
  volume: 0.6,    // tjocklek i förhållande till bredden
  minPixels: 1.2, // halva bredden på skärmen, så att spår syns på håll
};

const GRID = {
  color: 0x8a8a8a,
  opacity: 0.55,
  backOpacity: 0.09, // baksidan av jorden, genom marken
  maxLevel: 12,      // finaste rutorna: 12 ≈ 300 m, 13 ≈ 150 m ...
  detail: 1.5,       // högre = tätare nät längre bort
};

const COAST = {
  color: 0xc8c8c8,
  opacity: 0.55,
  backOpacity: 0.09,
  detail: 1500, // km, så nära används den detaljerade kusten
};

// ============================================================ FYSIK (samma som hub.go)
const R = 6371;
const OMEGA = 2 * Math.PI / 86400, G = 9.81, CLIMB = 500, ROCKET = 5000, MAX_ALT = 513880;
const KAPPA = 15 * Math.PI / 180 / OMEGA; // 15 grader per sekund (path.go)
const MIN_SEG = 0.05 * OMEGA;

function step(t, dt) {
  t.th += OMEGA * dt;
  if (t.up) {
    t.alt = Math.min(MAX_ALT, t.alt + t.v * dt);
  } else if (t.alt > 0) {
    t.alt += t.v * dt - G * dt * dt / 2;
    t.v -= G * dt;
    if (t.alt <= 0) t.alt = t.v = 0;
  }
}

// ============================================================ SCEN
const $ = id => document.getElementById(id);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const rad = Math.PI / 180;

// ---------- språk
let lang = DEFAULT_LANG;
function tr(key, vars = {}) {
  const text = TEXTS[lang][key] ?? TEXTS[DEFAULT_LANG][key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, name) => vars[name]);
}
function translate() {
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = tr(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-title]')) {
    el.title = tr(el.dataset.i18nTitle);
    if (el.tagName === 'BUTTON') el.setAttribute('aria-label', el.title);
  }
  for (const b of document.querySelectorAll('.langs button')) b.setAttribute('aria-pressed', b.lang === lang);
}
function setLang(l) {
  lang = l;
  store.set('lang', l);
  course = -1;
  translate();
  drawMine();
}

// Ikoner, 24x24. Kamerorna hittas på sitt namn i CAMERAS.
const ICONS = {
  'bakåt': 'M9 14 4 9l5-5M4 9h10a5.5 5.5 0 0 1 0 11h-3',
  'följ': 'm6 12 6-6 6 6M6 19l6-6 6 6',
  'snett ovanifrån': 'M18 5 7 16M7 8v8h8M4 21h16',
  'fågel': 'M12 3v12M7 10l5 5 5-5M4 21h16',
  'first-person': 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  'glob': 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18',
  camera: 'M3 8h4l2-3h6l2 3h4v11H3zM15.5 13a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0z',
  person: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM4 21c0-4 3.500-6 8-6s8 2 8 6',
  people: 'M13 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM2 21c0-4 3-6 7-6s7 2 7 6M16 4a4 4 0 0 1 0 8M19 15.500c2 .8 3 2.500 3 5.500',
  sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M17 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM11 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0z',
  height: 'M12 21V8M7 12l5-5 5 5M5 3h14',
  route: 'M8 19a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM20 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM8 19h7a3.500 3.500 0 0 0 0-7H9a3.500 3.500 0 0 1 0-7h7',
  reset: 'M4 4v5h5M4.500 9a8 8 0 1 1-.5 5',
  gps: 'M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM12 2v5M12 17v5M2 12h5M17 12h5',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM12 11v6M12 7.500v.01',
  close: 'm6 6 12 12M18 6 6 18',
  rocket: 'M12 2c4 3.500 5 8 4 13H8C7 10 8 5.500 12 2zM8 12l-3 4v3l3.500-2M16 12l3 4v3l-3.500-2M12 18v4M9.500 18v2M14.500 18v2',
  up: 'm5 15 7-7 7 7', left: 'm15 5-7 7 7 7', right: 'm9 5 7 7-7 7',
};
function icon(name, svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')) {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name] || ICONS.camera);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.append(path);
  return svg;
}
for (const svg of document.querySelectorAll('svg[data-icon]')) icon(svg.dataset.icon, svg);
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
document.body.prepend(renderer.domElement);
const canvas = renderer.domElement;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 30000);

const shared = {
  camDir: { value: V(0, 0, 1) },   // kamerans riktning från jordens mitt
  camHorizon: { value: 0 },        // vinkel till horisonten
  pixel: { value: 0.001 },         // km per pixel på 1 km avstånd
  width: { value: store.get('width') || TRAIL.width },
  volume: { value: store.get('volume') ?? TRAIL.volume },
  minPixels: { value: TRAIL.minPixels },
};

// 1 = framför horisonten, 0 = skymd av jorden. Billigare och stabilare än en djupbuffert.
const HORIZON = `
  uniform vec3 camDir; uniform float camHorizon;
  float facing(vec3 world, float alt) {
    float h = alt / ${R}.0;
    float ang = 2.0 * asin(min(1.0, length(normalize(world) - camDir) * 0.5));
    float hor = camHorizon + atan(sqrt(h * (2.0 + h)));
    return 1.0 - smoothstep(hor, hor * 1.1 + 0.0005, ang);
  }`;

function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.fov = camera.aspect < 1 ? FOV + 15 : FOV;
  shared.pixel.value = 2 * Math.tan(camera.fov * rad / 2) / innerHeight;
}
addEventListener('resize', resize);
resize();

// ============================================================ GLOB
// Kub utblåst till en sfär, uppdelad i ett quadtree: rutor nära kameran delas i fyra,
// om och om igen (LOD, "level of detail"). Finare linjer tonas in med avståndet.
const CELLS = 8;
const FACES = [
  [V(1,0,0), V(0,1,0), V(0,0,1)], [V(-1,0,0), V(0,0,1), V(0,1,0)],
  [V(0,1,0), V(0,0,1), V(1,0,0)], [V(0,-1,0), V(1,0,0), V(0,0,1)],
  [V(0,0,1), V(1,0,0), V(0,1,0)], [V(0,0,-1), V(0,1,0), V(1,0,0)],
];
const sizeAt = level => R * Math.PI / 2 / 2 ** level;

function onSphere(face, u, v) { // u, v i 0..1
  const [n, a, b] = FACES[face];
  return n.clone()
    .addScaledVector(a, Math.tan((u * 2 - 1) * Math.PI / 4))
    .addScaledVector(b, Math.tan((v * 2 - 1) * Math.PI / 4))
    .setLength(R);
}

const lineMaterial = (look, defines) => new THREE.ShaderMaterial({
  defines,
  transparent: true, depthTest: false, depthWrite: false,
  uniforms: {
    ...shared,
    color: { value: new THREE.Color().setHex(look.color, THREE.LinearSRGBColorSpace) },
    front: { value: look.opacity }, back: { value: look.backOpacity },
  },
  vertexShader: `
    #ifdef FADE
    attribute float reach;
    #endif
    varying float a;
    uniform float front, back; ${HORIZON}
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      a = mix(back, front, facing((modelMatrix * vec4(position, 1.0)).xyz, 0.0));
      #ifdef FADE
      a *= 1.0 - smoothstep(0.4, 1.0, length(mv.xyz) / reach);
      #endif
    }`,
  fragmentShader: `
    uniform vec3 color; varying float a;
    void main() { gl_FragColor = vec4(color, a); }`,
});

const gridMaterial = lineMaterial(GRID, { FADE: 1 });

const nodes = new Map();
let frame = 0;

function gridNode(face, level, x, y) {
  const id = `${face}/${level}/${x}/${y}`;
  let n = nodes.get(id);
  if (!n) {
    const s = 1 / 2 ** level;
    n = { center: onSphere(face, (x + .5) * s, (y + .5) * s), mesh: null };
    nodes.set(id, n);
  }
  n.used = frame;
  return n;
}

function buildGrid(n, face, level, x, y) {
  const s = 1 / 2 ** level, segs = Math.max(CELLS, 64 >> level);
  const total = CELLS * 2 ** level, pos = [], reach = [];
  for (const flip of [false, true]) {
    const offset = (flip ? y : x) * CELLS;
    for (let i = 0; i <= CELLS; i++) {
      const g = offset + i;
      if (i === CELLS && g !== total) continue; // grannen ritar den kanten
      // Hur grov är den här linjen? Linjer som även finns i grövre nivåer syns längre bort.
      let coarse = level;
      for (let q = g; coarse > 0 && q % 2 === 0; q /= 2) coarse--;
      const r = coarse === 0 ? 1e9 : GRID.detail * sizeAt(coarse - 1);
      let prev = null;
      for (let j = 0; j <= segs; j++) {
        const a = g / total, b = ((flip ? x : y) + j / segs) * s;
        const p = (flip ? onSphere(face, b, a) : onSphere(face, a, b)).sub(n.center);
        if (prev) { pos.push(...prev, ...p); reach.push(r, r); }
        prev = p;
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('reach', new THREE.Float32BufferAttribute(reach, 1));
  n.mesh = new THREE.LineSegments(geo, gridMaterial);
  n.mesh.position.copy(n.center);
  scene.add(n.mesh);
}

function drawGrid(face, level, x, y) {
  const n = gridNode(face, level, x, y), size = sizeAt(level);
  const near = camera.position.distanceTo(n.center) - size * 0.75;
  if (level < GRID.maxLevel && near < GRID.detail * size) {
    for (let i = 0; i < 4; i++) drawGrid(face, level + 1, x * 2 + (i & 1), y * 2 + (i >> 1));
    return;
  }
  if (!n.mesh) buildGrid(n, face, level, x, y);
  n.drawn = frame;
}

function updateGrid() {
  for (let f = 0; f < 6; f++) drawGrid(f, 0, 0, 0);
  for (const [id, n] of nodes) {
    if (n.mesh) n.mesh.visible = n.drawn === frame;
    if (frame - n.used > 300) {
      if (n.mesh) { scene.remove(n.mesh); n.mesh.geometry.dispose(); }
      nodes.delete(id);
    }
  }
}

// ============================================================ KUSTER
// Två versioner, uppdelade i rutor om 20 grader: den detaljerade nära kameran, den grova annars.
const coastTiles = new Map();
let coastOn = store.get('coast') ?? true;

async function loadCoast(kind) {
  const res = await fetch(`/vendor/coast-${kind}.bin`);
  if (!res.ok) return;
  const buf = new Uint8Array(await res.arrayBuffer()); // formatet beskrivs i tools/README.md
  let i = 0, x = 0, y = 0;
  const num = () => { let v = 0, s = 0, b; do { b = buf[i++]; v |= (b & 127) << s; s += 7; } while (b & 128); return v >>> 0; };
  const diff = () => { const v = num(); return v & 1 ? -((v + 1) / 2) : v / 2; };
  const tiles = new Map();
  while (i < buf.length) {
    let prev = null, id = null;
    for (let n = num(); n > 0; n--) {
      x += diff(); y += diff();
      const lo = x / 1000 * rad, la = y / 1000 * rad;
      const p = [Math.cos(la) * Math.sin(lo) * R, Math.sin(la) * R, Math.cos(la) * Math.cos(lo) * R];
      if (prev) {
        if (!tiles.has(id)) tiles.set(id, []);
        tiles.get(id).push(...prev, ...p);
      }
      prev = p;
      id = Math.floor(x / 20000) + '/' + Math.floor(y / 20000);
    }
  }
  const box = new THREE.Box3();
  for (const [id, pos] of tiles) {
    let t = coastTiles.get(id);
    if (!t) {
      box.setFromArray(pos);
      coastTiles.set(id, t = { center: box.getCenter(V()), size: box.getSize(V()).length() / 2 });
    }
    // Relativt rutans mitt, annars räcker inte grafikkortets precision på nära håll.
    const { x: cx, y: cy, z: cz } = t.center, local = new Float32Array(pos.length);
    for (let j = 0; j < pos.length; j += 3) { local[j] = pos[j] - cx; local[j + 1] = pos[j + 1] - cy; local[j + 2] = pos[j + 2] - cz; }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(local, 3));
    t[kind] = new THREE.LineSegments(geo, coastMaterial);
    t[kind].position.copy(t.center);
    scene.add(t[kind]);
  }
}
const coastMaterial = lineMaterial(COAST);

function updateCoast() {
  for (const t of coastTiles.values()) {
    const near = t.near && (!t.far || camera.position.distanceTo(t.center) - t.size < COAST.detail);
    if (t.near) t.near.visible = coastOn && near;
    if (t.far) t.far.visible = coastOn && !near;
  }
}

// ============================================================ SPÅR
// Ett spår är en väg av cirkelbågar (segs) och en höjdkurva (k), båda över åkt vinkel (th).
// Färdiga bitar ligger i ett
// binärt träd med samma LOD-idé som globen, och spetsen byggs om varje bildruta.
const PIECE = 0.025, LEVELS = 8, SAMPLES = 32; // PIECE i radianer ≈ 160 km

const trailVertex = `
  attribute vec3 side; attribute float top; attribute float alt; attribute float shade;
  uniform float pixel, width, volume, minPixels; varying float a; varying float light; ${HORIZON}
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float w = max(width, minPixels * pixel * length(mv.xyz));
    mv.xyz += mat3(modelViewMatrix) * side * w * mix(1.0, volume, top);
    gl_Position = projectionMatrix * mv;
    a = mix(0.18, 1.0, facing((modelMatrix * vec4(position, 1.0)).xyz, alt));
    light = shade;
  }`;
const trailFragment = `
  uniform vec3 color; varying float a; varying float light;
  void main() { gl_FragColor = vec4(color * light, a); }`;

const travellers = new Map();
let me = null;

// En båge: konstant sväng från en startpunkt. Att åka framåt och svänga samtidigt är en
// rotation kring en fast axel, så allt går att räkna ut exakt (se path.go).
function makeSeg(th, turn, lat, lon, hdg) {
  const la = lat * rad, lo = lon * rad, h = hdg * rad;
  // y pekar mot nordpolen
  const p = V(Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo));
  const north = V(-Math.sin(la) * Math.sin(lo), Math.cos(la), -Math.sin(la) * Math.cos(lo));
  const f = north.multiplyScalar(Math.cos(h)).addScaledVector(V(Math.cos(lo), 0, -Math.sin(lo)), Math.sin(h));
  return finishSeg(th, turn, p, f, [th, turn, lat, lon, hdg]);
}
function finishSeg(th, turn, p, f, raw) {
  const axis = V().crossVectors(f, p).addScaledVector(p, KAPPA * turn).negate(), w = axis.length();
  return { th, turn, p, f, raw, w, axis: axis.divideScalar(w) };
}

function segAt(t, th) {
  let lo = 0, hi = t.segs.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (t.segs[m].th <= th) lo = m; else hi = m - 1; }
  return lo;
}

// Plats (enhetsvektor), framåt och höger.
const newPose = () => ({ p: V(), f: V(), r: V() });
function poseAt(t, th, out) {
  const s = t.segs[segAt(t, th)], a = s.w * (th - s.th);
  out.p.copy(s.p).applyAxisAngle(s.axis, a);
  out.f.copy(s.f).applyAxisAngle(s.axis, a);
  out.r.crossVectors(out.f, out.p);
  return out;
}
const tmpPose = newPose();
function pointAt(t, th, altM, out = V()) {
  return out.copy(poseAt(t, th, tmpPose).p).multiplyScalar(R + altM / 1000);
}
const firstTh = t => Math.max(t.k[0], t.segs[0].th);

// Servern bekräftar en båge. Egna svängar har vi redan ritat (segs efter t.sure), och de
// stämmer nästan alltid exakt. Annars gäller serverns, och resten räknas om.
function confirmSeg(t, raw) {
  const mine = t.segs.splice(t.sure);
  t.segs.push(makeSeg(...raw));
  t.sure++;
  const i = mine.findIndex(s => s.turn === raw[1]);
  if (i >= 0) for (const s of mine.slice(i + 1)) guessSeg(t, s.turn, s.th);
  t.stale = true;
}
function guessSeg(t, turn, at) {
  const last = t.segs[t.segs.length - 1];
  const th = Math.max(Math.round(at * 1e9) / 1e9, last.th + MIN_SEG);
  const a = last.w * (th - last.th);
  t.segs.push(finishSeg(th, turn, last.p.clone().applyAxisAngle(last.axis, a), last.f.clone().applyAxisAngle(last.axis, a)));
}

// Sista brytpunkten med vinkel <= th.
function keyBefore(t, th) {
  let lo = 0, hi = t.k.length / 2 - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (t.k[m * 2] <= th) lo = m; else hi = m - 1; }
  return lo;
}
function altAt(t, th) {
  const i = keyBefore(t, th) * 2;
  const a = t.k[i], b = t.k[i + 1];
  if (th <= a) return b;
  const next = i + 2 < t.k.length && t.k[i + 2] <= t.th;
  const c = next ? t.k[i + 2] : t.th, d = next ? t.k[i + 3] : t.alt;
  return c <= a ? d : b + (d - b) * Math.min(1, (th - a) / (c - a));
}

function buildTube(t, from, to, step, withKeys, mesh) {
  let ths = [from, to];
  for (let th = from + step; th < to; th += step) ths.push(th);
  if (withKeys) {
    for (let i = keyBefore(t, from) * 2; i < t.k.length && t.k[i] < to; i += 2) if (t.k[i] > from) ths.push(t.k[i]);
    for (let i = segAt(t, from); i < t.segs.length && t.segs[i].th < to; i++) {
      const s = t.segs[i], end = Math.min(to, t.segs[i + 1]?.th ?? to);
      if (s.th > from) ths.push(s.th);
      // Tätare punkter i svängar, var femte grad. Räknat från bågens start så att de ligger still.
      if (s.turn && step <= PIECE / SAMPLES) {
        const d = 5 * rad / KAPPA;
        for (let j = Math.max(1, Math.ceil((from - s.th) / d)); s.th + j * d < end; j++) if (s.th + j * d > from) ths.push(s.th + j * d);
      }
    }
  }
  ths.sort((a, b) => a - b);
  ths = ths.filter((th, i) => i === 0 || th > ths[i - 1]);
  const n = ths.length;
  let geo = mesh?.geometry;
  if (!geo || geo.attributes.alt.count < n * 4) {
    geo?.dispose();
    const cap = mesh ? n * 2 : n;
    geo = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['side', 3], ['top', 1], ['alt', 1], ['shade', 1]])
      geo.setAttribute(name, new THREE.BufferAttribute(new Float32Array(cap * 4 * size), size));
    const index = [];
    for (let s = 0; s < cap - 1; s++) for (let c = 0; c < 4; c++) {
      const a = s * 4 + c, b = s * 4 + (c + 1) % 4;
      index.push(a, b, a + 4, b, b + 4, a + 4);
    }
    geo.setIndex(index);
    geo.boundingSphere = new THREE.Sphere();
  }
  if (!mesh) {
    mesh = new THREE.Mesh(geo, t.material);
    mesh.renderOrder = 1;
    scene.add(mesh);
  }
  mesh.geometry = geo;
  const { position: P, side: S, top: T, alt: A, shade: L } = geo.attributes;
  const anchor = pointAt(t, to, altAt(t, to), mesh.position), p = V(), u = V(), pose = newPose();
  let reach = 0;
  for (let s = 0; s < n; s++) {
    const alt = altAt(t, ths[s]);
    poseAt(t, ths[s], pose);
    u.copy(pose.p);
    p.copy(u).multiplyScalar(R + alt / 1000).sub(anchor);
    reach = Math.max(reach, p.length());
    for (let c = 0; c < 4; c++) { // höger, upp, vänster, ner
      const v = s * 4 + c, d = c & 1 ? u : pose.r, sign = c < 2 ? 1 : -1;
      P.setXYZ(v, p.x, p.y, p.z);
      S.setXYZ(v, d.x * sign, d.y * sign, d.z * sign);
      T.setX(v, c & 1);
      A.setX(v, alt / 1000);
      L.setX(v, [0.6, 1, 0.75, 0.3][c]);
    }
  }
  for (const a of [P, S, T, A, L]) a.needsUpdate = true;
  geo.setDrawRange(0, (n - 1) * 24);
  // Marginal för minsta bredd i pixlar på långt håll.
  geo.boundingSphere.radius = reach + 100;
  return mesh;
}

function drawPiece(t, level, i, limit) {
  const len = PIECE * 2 ** level, from = Math.max(i * len, firstTh(t)), to = (i + 1) * len;
  if (i * len >= limit * PIECE - 1e-9 || to <= firstTh(t)) return;
  if (level > 0) {
    const mid = pointAt(t, (i + .5) * len, 0);
    const near = camera.position.distanceTo(mid) - Math.min(len / 2, 2) * R;
    if (to > limit * PIECE + 1e-9 || near < 2 * len * R) {
      drawPiece(t, level - 1, i * 2, limit);
      drawPiece(t, level - 1, i * 2 + 1, limit);
      return;
    }
  }
  const id = level + '/' + i;
  let piece = t.pieces.get(id);
  if (!piece) t.pieces.set(id, piece = { mesh: buildTube(t, from, to, len / SAMPLES, level < 3) });
  piece.drawn = frame;
}

function updateTrail(t) {
  // En bit är färdig först när serverns brytpunkter säkert hunnit fram (några sekunder).
  const limit = Math.max(0, Math.floor((t.th - 0.0004) / PIECE));
  const block = 2 ** LEVELS;
  for (let i = 0; i * block < limit; i++) drawPiece(t, LEVELS, i, limit);
  for (const [id, p] of t.pieces) {
    p.mesh.visible = p.drawn === frame;
    if (frame - p.drawn > 600) { drop(p.mesh); t.pieces.delete(id); }
  }
  const far = t.tip && camera.position.distanceTo(t.tip.position) > 500;
  if (!t.tip || (t.on && (!far || frame % 15 === 0)) || t.stale) {
    const from = Math.max(limit * PIECE, firstTh(t));
    t.tip = buildTube(t, from, Math.max(t.th, from + 1e-9), PIECE / SAMPLES, true, t.tip);
    t.stale = false;
  }
}

function drop(mesh) { scene.remove(mesh); mesh.geometry.dispose(); }

function removeTraveller(id) {
  const t = travellers.get(id);
  if (!t) return;
  for (const p of t.pieces.values()) drop(p.mesh);
  if (t.tip) drop(t.tip);
  t.material.dispose();
  travellers.delete(id);
}

function addTraveller(d) {
  removeTraveller(d.id);
  const t = { ...d, up: !!d.up, pieces: new Map(), tip: null, dth: 0, dalt: 0 };
  if (!t.k?.length) t.k = [t.th, t.alt];
  const s = d.s || [0, 0, d.lat, d.lon, d.hdg];
  t.segs = [];
  for (let i = 0; i < s.length; i += 5) t.segs.push(makeSeg(...s.slice(i, i + 5)));
  t.sure = t.segs.length;
  delete t.s;
  t.css = `hsl(${d.hue} 90% 60%)`;
  t.material = new THREE.ShaderMaterial({
    transparent: true, side: THREE.DoubleSide,
    uniforms: { ...shared, color: { value: new THREE.Color().setHSL(d.hue / 360, 0.9, 0.6, THREE.LinearSRGBColorSpace) } },
    vertexShader: trailVertex, fragmentShader: trailFragment,
  });
  travellers.set(d.id, t);
  return t;
}

// ============================================================ SERVER
// En webbläsare kan ha flera gubbar, en per IP den varit inne från. Servern väljer rätt när sidan
// laddas. Därefter behåller fliken sin gubbe (token), även om IP:n byts mitt i.
const MAX_TOKENS = 50;
const myTokens = () => store.get('tokens') || [];
// En gubbe man valt själv i listan gäller i fliken även efter omladdning.
let chosen = null;
try { chosen = sessionStorage.getItem('chosen'); } catch {}
function choose(t) {
  chosen = t;
  try { t ? sessionStorage.setItem('chosen', t) : sessionStorage.removeItem('chosen'); } catch {}
}
let es = null, token = chosen, live = false, retry = 0, lastTick = 0;

function setMe(t) {
  me = t;
  document.documentElement.style.setProperty('--me', t.css);
}

function connect() {
  clearTimeout(retry);
  if (es || document.hidden) return;
  const query = token ? { token } : { tokens: myTokens().join(',') };
  es = new EventSource('/api/stream?' + new URLSearchParams(query));
  es.addEventListener('hello', e => {
    const d = JSON.parse(e.data);
    token = d.token;
    store.set('tokens', [token, ...myTokens().filter(x => x !== token)].slice(0, MAX_TOKENS));
    for (const id of [...travellers.keys()]) removeTraveller(id);
    for (const t of d.all) addTraveller(t);
    setMe(travellers.get(d.you));
    live = true;
    lastTick = performance.now();
    if (chosen && chosen !== token) choose(null); // servern kände inte igen den
    sendInput();
    loadMine();
  });
  es.addEventListener('join', e => {
    const t = addTraveller(JSON.parse(e.data));
    if (me?.id === t.id) setMe(t);
  });
  es.addEventListener('leave', e => {
    const d = JSON.parse(e.data), t = travellers.get(d.id);
    if (t) Object.assign(t, { on: false, th: d.th, alt: d.alt, stale: true });
  });
  es.addEventListener('tick', e => {
    const d = JSON.parse(e.data);
    lastTick = performance.now();
    for (const [id, th, alt] of d.k || []) travellers.get(id)?.k.push(th, alt);
    for (const [id, ...raw] of d.s || []) { const t = travellers.get(id); if (t) confirmSeg(t, raw); }
    for (const [id, th, alt, v, up] of d.t) {
      const t = travellers.get(id);
      if (!t) continue;
      // Rätta mjukt mot servern, hoppa bara om det skiljer mycket.
      t.dth = th - t.th;
      if (Math.abs(t.dth) > 0.0005) { t.th = th; t.dth = 0; }
      if (t === me && t.up !== !!up) continue; // servern har inte hört knappen än
      if (t !== me || !up) t.v = v; // egen stigfart vet vi redan
      t.up = !!up; t.dalt = alt - t.alt;
      if (Math.abs(t.dalt) > 8000) { t.alt = alt; t.dalt = 0; }
    }
  });
  es.onerror = () => { disconnect(); retry = setTimeout(connect, 1500); };
}

function disconnect() {
  es?.close();
  es = null;
  live = false;
  saveLocal();
}

function saveLocal() {
  if (!me) return;
  const { id, hue, th, alt, v } = me;
  let i = segAt(me, th);
  while (!me.segs[i].raw) i--;
  store.set('me', { id, hue, th, alt, v, s: me.segs[i].raw });
}

function post(path, body) {
  return fetch(path, { method: 'POST', body: JSON.stringify({ token, ...body }), keepalive: true });
}

// Bara den som tittar åker: byt flik och spåret stannar.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { letGo(); clearTimeout(retry); disconnect(); } else connect();
});
addEventListener('pagehide', saveLocal);
addEventListener('pageshow', e => { if (e.persisted) { disconnect(); connect(); } });
setInterval(saveLocal, 5000);

// ============================================================ KONTROLLER
// Pilarna gäller det man ser: tittar kameran bakåt är höger på skärmen gubbens vänster.
const SCREEN_STEERING = true;
const held = { up: false, left: false, right: false };
let turn = 0, seq = 0;

// Påskägg: tryck snabbt tio gånger och håll kvar, så tänds raketen.
const TAPS = 10, TAP_GAP = 400; // ms mellan släpp och nästa tryck
let taps = 0, released = 0, burn = false;
function countTap() {
  taps = performance.now() - released < TAP_GAP ? taps + 1 : 1;
  setBurn(taps >= TAPS);
}
function setBurn(on) {
  if (burn === on) return;
  burn = on;
  $('up').classList.toggle('burn', on);
  $('up').replaceChildren(icon(on ? 'rocket' : 'up'));
}

function sendInput() {
  if (!token || !me) return;
  seq = Math.max(Date.now(), seq + 1);
  const last = me.segs[me.segs.length - 1];
  if (last.turn !== turn) guessSeg(me, turn, me.th);
  post('/api/input', { up: held.up, burn, turn, th: me.segs[me.segs.length - 1].th, seq }).catch(() => {});
}
function press(what, on) {
  if (held[what] === on) return;
  held[what] = on;
  $(what).classList.toggle('on', on);
  if (what === 'up') {
    if (on) countTap();
    else { released = performance.now(); setBurn(false); }
    if (me) { me.up = on; me.v = on ? (burn ? ROCKET : CLIMB) : 0; me.dalt = 0; }
  } else {
    const flip = SCREEN_STEERING && Math.cos(views[cam].yaw * rad) < -0.01 ? -1 : 1;
    // Håller man båda går det rakt fram.
    turn = (held.right - held.left) * flip;
  }
  if (live) sendInput();
}
function letGo() { for (const what in held) press(what, false); }

const KEYS = {
  Space: 'up', ArrowUp: 'up', KeyW: 'up',
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
};
for (const what in held) {
  const b = $(what);
  b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); press(what, true); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, () => press(what, false));
}
addEventListener('contextmenu', e => e.preventDefault());
addEventListener('blur', letGo);

addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if ($('info-dialog').open) return; // piltangenter och mellanslag scrollar texten
  if (e.key === 'Escape') return showMenu(null);
  if (e.target.type === 'range' && e.code.startsWith('Arrow')) return;
  if (KEYS[e.code]) { e.preventDefault(); press(KEYS[e.code], true); }
  else if (e.key >= '1' && e.key <= '9') setCamera(Object.keys(CAMERAS)[e.key - 1]);
  else if (e.key === 'c') {
    const names = Object.keys(CAMERAS);
    setCamera(names[(names.indexOf(cam) + 1) % names.length]);
  }
  else if (e.key === '0') resetCamera();
  else if (e.key === '+' || e.key === '-') {
    setWidth(shared.width.value * (e.key === '+' ? 1.25 : 0.8));
  }
});
addEventListener('keyup', e => { if (KEYS[e.code]) { e.preventDefault(); press(KEYS[e.code], false); } });

// ---------- kamera
const views = {};
for (const [name, c] of Object.entries(CAMERAS)) views[name] = { ...c, ...store.get('cam:' + name) };
let cam = store.get('cam');
if (!views[cam]) cam = Object.keys(CAMERAS)[0];
const now = { ...views[cam] };

// ---------- menyer
const MENUS = { mineToggle: 'minePanel', camToggle: 'camPanel', setToggle: 'setPanel' };
let openMenu = null;
function showMenu(id) {
  openMenu = id;
  for (const m in MENUS) {
    $(MENUS[m]).hidden = m !== id;
    $(m).setAttribute('aria-expanded', m === id);
  }
  if (id === 'mineToggle') { drawMine(); loadMine(); }
}
for (const m in MENUS) $(m).onclick = () => { $(m).blur(); showMenu(openMenu === m ? null : m); };
canvas.addEventListener('pointerdown', () => showMenu(null));

const dialog = $('info-dialog');
$('infoToggle').onclick = () => {
  $('infoToggle').blur();
  showMenu(null);
  letGo();
  dialog.showModal();
  $('info-body').scrollTop = 0;
  $('info-body').focus();
};
$('infoClose').onclick = () => dialog.close();
dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); }); // klick utanför
dialog.addEventListener('close', () => document.activeElement?.blur()); // så att mellanslag stiger igen

const camButtons = {};
Object.keys(CAMERAS).forEach((name, i) => {
  const b = camButtons[name] = document.createElement('button'), key = document.createElement('small');
  key.textContent = i + 1;
  const label = document.createElement('span');
  label.dataset.i18n = CAMERAS[name].text;
  b.append(icon(name), label, key);
  b.onclick = () => { b.blur(); setCamera(name); };
  $('cams').append(b);
});
$('camReset').onclick = () => { $('camReset').blur(); resetCamera(); };

function setWidth(w) {
  shared.width.value = w;
  store.set('width', w);
  $('width').value = Math.log2(w / TRAIL.width);
}
setWidth(shared.width.value);
$('width').oninput = e => setWidth(TRAIL.width * 2 ** e.target.value);
$('volume').value = shared.volume.value;
$('volume').oninput = e => store.set('volume', shared.volume.value = +e.target.value);

$('coast').checked = coastOn;
$('coast').onchange = e => { store.set('coast', coastOn = e.target.checked); e.target.blur(); };

$('gps').onclick = () => {
  $('gps').blur();
  navigator.geolocation.getCurrentPosition(
    // Avrundas till ~1 km innan den lämnar webbläsaren.
    p => post('/api/origin', { lat: +p.coords.latitude.toFixed(2), lon: +p.coords.longitude.toFixed(2) })
      .then(() => showMenu(null), () => {}),
    () => { $('gps').lastElementChild.dataset.i18n = 'set.nogps'; translate(); });
};

function setCamera(name) {
  if (!views[name]) return;
  cam = name;
  store.set('cam', name);
  for (const n in camButtons) camButtons[n].setAttribute('aria-current', n === name);
  $('camToggle').replaceChildren(icon(name));
}
setCamera(cam);
function resetCamera() { Object.assign(views[cam], CAMERAS[cam]); store.set('cam:' + cam, null); }

const pointers = new Map();
let pinch = 0;
const zoom = f => { views[cam].dist = Math.min(40000, Math.max(0.01, views[cam].dist * f)); };
const saveCam = () => store.set('cam:' + cam, views[cam]);
canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, e); pinch = 0; });
canvas.addEventListener('pointermove', e => {
  const last = pointers.get(e.pointerId);
  if (!last) return;
  pointers.set(e.pointerId, e);
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    if (pinch) zoom(pinch / d);
    pinch = d;
    return;
  }
  const c = views[cam];
  c.yaw -= (e.clientX - last.clientX) * 0.25;
  c.pitch = Math.min(89.5, Math.max(c.dist < 0.1 ? -60 : 1, c.pitch + (e.clientY - last.clientY) * 0.25));
});
for (const ev of ['pointerup', 'pointercancel'])
  canvas.addEventListener(ev, e => { pointers.delete(e.pointerId); pinch = 0; saveCam(); });
canvas.addEventListener('dblclick', resetCamera);
canvas.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0015)); saveCam(); }, { passive: false });

const head = V(), up = V(), fwd = V(), back = V(), camPose = newPose();
function updateCamera(dt) {
  const to = views[cam], k = 1 - Math.exp(-dt * 5);
  now.yaw += (((to.yaw - now.yaw) % 360 + 540) % 360 - 180) * k;
  now.pitch += (to.pitch - now.pitch) * k;
  now.lift += (to.lift - now.lift) * k;
  now.dist *= (to.dist / now.dist) ** k;

  pointAt(me, me.th, me.alt, head);
  up.copy(head).normalize();
  const pose = poseAt(me, me.th, camPose);
  fwd.copy(pose.f);
  const y = now.yaw * rad, p = now.pitch * rad;
  back.copy(fwd).multiplyScalar(-Math.cos(y)).addScaledVector(pose.r, Math.sin(y)); // vågrätt från dig till kameran
  head.addScaledVector(up, now.lift);
  camera.position.copy(head)
    .addScaledVector(back, now.dist * Math.cos(p)).addScaledVector(up, now.dist * Math.sin(p));
  camera.up.copy(up).multiplyScalar(Math.cos(p)).addScaledVector(back, -Math.sin(p));
  camera.lookAt(head);

  const height = Math.max(0.001, camera.position.length() - R), h = height / R;
  camera.near = Math.min(500, Math.max(0.002, Math.min(height, now.dist + now.lift) * 0.1));
  camera.far = height + 2 * R + 100 + MAX_ALT / 1000; // även spår högt ovanför andra sidan
  camera.updateProjectionMatrix();
  shared.camDir.value.copy(camera.position).normalize();
  shared.camHorizon.value = Math.atan(Math.sqrt(h * (2 + h)));
}

// ---------- mina gubbar
let mine = [];

async function loadMine() {
  try {
    const res = await post('/api/mine', { tokens: myTokens() });
    if (!res.ok) return;
    mine = (await res.json()).sort((a, b) => a.id - b.id);
  } catch { return; }
  drawMine();
}

function drawMine() {
  $('mineToggle').hidden = mine.length < 2;
  $('minePanel').replaceChildren(...mine.map(m => {
    const b = document.createElement('button'), dot = document.createElement('span'), km = document.createElement('small');
    dot.className = 'dot';
    dot.style.background = `hsl(${m.hue} 90% 60%)`;
    km.textContent = `${fmt((me?.id === m.id ? me.th : m.th) * R)} km`;
    b.append(dot, tr('mine.name', { id: m.id }), km);
    b.setAttribute('aria-current', m.token === token);
    b.onclick = () => { b.blur(); ride(m.token); };
    return b;
  }));
}

function ride(next) {
  showMenu(null);
  if (next === token) return;
  letGo();
  disconnect();
  choose(token = next);
  connect();
}

// ---------- kompass
const POINTS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
let course = -1;
function updateCompass() {
  const { p, f } = camPose; // norr är +y
  const deg = (Math.atan2(f.x * p.z - f.z * p.x, f.y) / rad + 360) % 360;
  if (Math.abs(deg - course) < 0.2) return;
  course = deg;
  $('needle').setAttribute('transform', `rotate(${deg.toFixed(1)} 24 24)`);
  $('course').textContent = `${Math.round(deg) % 360}° ${tr('compass.' + POINTS[Math.round(deg / 45) % 8])}`;
}

// ============================================================ LOOP
const fmt = (n, d = 0) => n.toLocaleString(tr('lang.locale'), { minimumFractionDigits: d, maximumFractionDigits: d });
let last = performance.now();

function loop(time) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.25, Math.max(0, (time - last) / 1000));
  last = time;
  if (!me) return;
  frame++;

  if (live && performance.now() - lastTick < 3000) {
    const k = 1 - Math.exp(-dt * 3);
    for (const t of travellers.values()) {
      if (!t.on) continue;
      step(t, dt);
      const a = t.dth * k, b = t.dalt * k;
      t.th += a; t.dth -= a;
      t.alt = Math.min(MAX_ALT, Math.max(0, t.alt + b)); t.dalt -= b;
    }
  }
  updateCamera(dt);
  updateGrid();
  updateCoast();
  updateCompass();
  for (const t of travellers.values()) updateTrail(t);
  renderer.render(scene, camera);

  if (frame % 6 === 0) {
    let online = 0;
    for (const t of travellers.values()) if (t.on) online++;
    const c = views[cam];
    $('alt').textContent = live ? `${fmt(me.alt)} m` : tr('stats.connecting');
    $('km').textContent = `${fmt(me.th * R, 1)} km`;
    $('online').textContent = live ? tr('online', { n: fmt(online) }) : '–';
    if (openMenu === 'camToggle') $('camValues').textContent =
      `yaw ${fmt(((c.yaw % 360) + 360) % 360)}° pitch ${fmt(c.pitch)}° ${fmt(c.dist, c.dist < 10 ? 2 : 0)} km`;
    $('gps').hidden = !(live && navigator.geolocation && me.th < 0.02);
  }
}

for (const box of document.querySelectorAll('.langs')) {
  box.setAttribute('role', 'group');
  for (const l in TEXTS) {
    const b = document.createElement('button');
    b.lang = l;
    b.textContent = TEXTS[l]['lang.name'];
    b.onclick = () => setLang(l);
    box.append(b);
  }
}
if (TEXTS[store.get('lang')]) lang = store.get('lang');
translate();
$('alt').textContent = tr('stats.connecting');

// Rita direkt från localStorage, servern tar över när den svarar.
const saved = store.get('me');
if (saved) setMe(addTraveller({ ...saved, on: false, k: null }));
connect();
requestAnimationFrame(loop);
loadCoast('far').then(() => loadCoast('near')).catch(() => {}); // sist, så att inget annat väntar på kusten
