// 3D scenes for the Serenade build book. Used live on the page (turnable) and headless to render the stills.
import * as THREE from 'three';
import { STLLoader } from './vendor/STLLoader.js';
import { OrbitControls } from './vendor/OrbitControls.js';

// case numbers from cad/case.cjs (parts.json)
const L = 113.5, D = 77.9, H = 24.6, F = 2, S = 6, W = 2.4, C = 1;
export const BOARDS = [
  { g: 'G1', organ: 'lights', color: '#ffd27a' }, { g: 'G2', organ: 'heart', color: '#ff4d6d' },
  { g: 'G3', organ: 'pulse', color: '#ff9f1c' }, { g: 'G4', organ: 'voice', color: '#3dff8a' },
  { g: 'G5', organ: 'eyes', color: '#2ec4ff' }, { g: 'G6', organ: 'ears', color: '#f8bbd0' },
  { g: 'G7', organ: 'memory', color: '#c45bff' },
];
const TRAY = '#5d5866', PCB = '#1d3f8f';
const loader = new STLLoader();
const cache = {};
function stl(name) { return cache[name] || (cache[name] = new Promise((ok, no) => loader.load('stl/' + name + '.stl', ok, undefined, no))); }
function mat(color, extra = {}) { return new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05, ...extra }); }
async function part(name, color, pos = [0, 0, 0], extra) {
  const m = new THREE.Mesh(await stl(name), mat(color, extra)); m.position.set(...pos); m.castShadow = m.receiveShadow = true; return m;
}
function cube(sx, sy, sz, x, y, z, color, extra) { // corner-based box, z up
  const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat(color, extra)); m.position.set(x + sx / 2, y + sy / 2, z + sz / 2); m.castShadow = m.receiveShadow = true; return m;
}
// stand-in Galileo: PCB, headers, Ethernet, jacks, chip (so the case reads as holding a real board)
function board(x0, y0, z0) {
  const g = new THREE.Group(), t = 1.6;
  g.add(cube(106.7, 71.1, t, 0, 0, 0, PCB));
  g.add(cube(50, 2.6, 8.5, 56, 59, t, '#111')); g.add(cube(40, 2.6, 8.5, 66, 8.5, t, '#111'));
  g.add(cube(21, 16, 13.5, 11.5, 61, t, '#bfc3c8', { metalness: 0.6, roughness: 0.3 }));
  g.add(cube(8.5, 6, 5, 35.5, 66, t, '#111')); g.add(cube(8, 5.5, 3, 48.5, 67, t, '#c0c0c0', { metalness: 0.6 })); g.add(cube(8, 5.5, 3, 62.5, 67, t, '#c0c0c0', { metalness: 0.6 }));
  g.add(cube(14, 9, 11, -6, 27.5, t, '#111')); g.add(cube(13, 12, 2, 1, 12, t, '#999'));
  g.add(cube(15, 15, 1.5, 45, 25, t, '#333')); g.add(cube(9, 9, 1.2, 48, 28, t + 1.5, '#888', { metalness: 0.7 }));
  g.position.set(x0, y0, z0); return g;
}
async function caseGroup(b, opts = {}) {
  const g = new THREE.Group(), lift = opts.explode ? 70 : 0, blift = opts.explode ? 30 : 0;
  g.add(await part('tray', TRAY));
  g.add(board(W + C, W + C, F + S + blift));
  g.add(await part(`lid-${b.g}-${b.organ}`, b.color, [0, 0, H + lift]));
  if (opts.glow) { // light inside, so the lid pattern reads
    const p = new THREE.PointLight(b.color, 400, 90); p.position.set(L / 2, D / 2, H - 3); g.add(p);
  }
  if (opts.explode) for (const [x, y] of [[4.8, 3.5], [102.5, 3.5], [4.8, 67.6], [102.5, 67.6]]) {
    g.add(cube(1.2, 1.2, blift + 6, W + C + x - 0.6, W + C + y - 0.6, F + S + 1.6, '#aab'));
  }
  return g;
}
async function musicBox(x, y) {
  const g = new THREE.Group();
  g.add(cube(120, 85, 55, 0, 0, 6, '#6b4226'));
  g.add(cube(124, 89, 6, -2, -2, 61, '#7a4d2e'));
  g.add(cube(118, 83, 6, 1, 1, 0, '#3b2414'));
  const dancer = new THREE.Mesh(new THREE.ConeGeometry(7, 26, 24), mat('#f2e6d8')); dancer.rotation.x = Math.PI / 2; dancer.position.set(60, 42, 80); g.add(dancer);
  const head = new THREE.Mesh(new THREE.SphereGeometry(4, 20, 16), mat('#f2e6d8')); head.position.set(60, 42, 96); g.add(head);
  g.position.set(x, y, 0); return g;
}
async function pod(x, y, z, rotZ = 0) {
  const g = new THREE.Group();
  g.add(await part('sensor-pod', '#ff4d6d'));
  g.add(cube(25, 10.7, 1.6, 3.5, 2.6, 0.2, '#6a2c91'));
  // stand on its long edge, window looking sideways
  g.rotation.x = Math.PI / 2; g.rotation.z = rotZ; g.position.set(x, y, z); return g;
}

export const SCENES = {
  row: { title: 'The row: seven cases behind the music box', cam: [430, -640, 360], target: [430, 70, 10], async build(root) {
    for (let i = 0; i < 7; i++) { const c = await caseGroup(BOARDS[i], { glow: true }); c.position.set(i * 128, 120, 0); root.add(c); }
    root.add(await musicBox(340, -60));
    root.add(await pod(312, -40, 8.4, 0));
    // G1 strip along the front of the shelf
    for (let k = 0; k < 75; k++) { const led = new THREE.Mesh(new THREE.SphereGeometry(1.6, 8, 8), new THREE.MeshBasicMaterial({ color: '#ffd27a' })); led.position.set(-10 + k * 12.2, 100, 1.5); root.add(led); }
    root.add(cube(920, 3, 1, -14, 98.5, 0, '#ddd'));
  } },
  ...Object.fromEntries(BOARDS.map(b => [`case-${b.g}`, { title: `${b.g} ${b.organ}: case, assembled`, cam: [175, -170, 160], target: [L / 2, D / 2, 10], async build(root) { root.add(await caseGroup(b, { glow: true })); } }])),
  ...Object.fromEntries(BOARDS.map(b => [`explode-${b.g}`, { title: `${b.g} ${b.organ}: tray, board, lid`, cam: [200, -190, 210], target: [L / 2, D / 2, 40], async build(root) { root.add(await caseGroup(b, { explode: true })); } }])),
  tray: { title: 'Tray: ports on the back and left, standoffs, floor vents', cam: [-60, 170, 150], target: [L / 2, D / 2, 5], async build(root) { root.add(await part('tray', TRAY)); } },
  pod: { title: 'Sensor pod: VL53L0X stands on edge, eye looks sideways', cam: [70, -80, 60], target: [16, 0, 8], async build(root) { root.add(await pod(0, 0, 10.4, 0)); } },
  fit: { title: 'Fit-check plate: lay the board on it before printing the cases', cam: [60, -110, 120], target: [53, 35, 0], async build(root) { root.add(await part('fit-check', '#e8e4da')); const b = board(0, 0, 1); b.traverse(o => { if (o.material) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.35; } }); root.add(b); } },
};

export async function mount(el, sceneName, { interactive = true, w, h } = {}) {
  const sc = SCENES[sceneName];
  const W0 = w || el.clientWidth, H0 = h || el.clientHeight;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: !interactive });
  renderer.setPixelRatio(interactive ? Math.min(devicePixelRatio, 2) : 1);
  renderer.setSize(W0, H0); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;
  el.appendChild(renderer.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#141318');
  const root = new THREE.Group(); root.rotation.x = -Math.PI / 2; scene.add(root); // our models are z-up
  scene.add(new THREE.HemisphereLight('#cfd6ff', '#2a2020', 1.2));
  const sun = new THREE.DirectionalLight('#fff3e0', 2.2); sun.position.set(-300, 600, 400); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -700, right: 700, top: 700, bottom: -700, far: 2500 }); scene.add(sun);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshStandardMaterial({ color: '#1c1b21', roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -0.05; floor.receiveShadow = true; scene.add(floor);
  await sc.build(root);
  const toY = ([x, y, z]) => new THREE.Vector3(x, z, -y); // z-up -> three's y-up
  const cam = new THREE.PerspectiveCamera(35, W0 / H0, 1, 8000); cam.position.copy(toY(sc.cam));
  const target = toY(sc.target); cam.lookAt(target);
  let controls;
  if (interactive) { controls = new OrbitControls(cam, renderer.domElement); controls.target.copy(target); controls.enableDamping = true; controls.update(); }
  let alive = true;
  const loop = () => { if (!alive) return; controls && controls.update(); renderer.render(scene, cam); requestAnimationFrame(loop); };
  if (interactive) loop(); else renderer.render(scene, cam);
  const onResize = () => { const a = el.clientWidth, b = el.clientHeight; renderer.setSize(a, b); cam.aspect = a / b; cam.updateProjectionMatrix(); };
  if (interactive) addEventListener('resize', onResize);
  return { title: sc.title, dispose() { alive = false; removeEventListener('resize', onResize); renderer.dispose(); el.innerHTML = ''; } };
}
