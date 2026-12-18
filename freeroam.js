/* ============================================================
 * 武理自由城 · 武汉理工大学 3D 校园开放世界（第一人称）
 * 布局：gis.whut.edu.cn 边界 / 功能区 / 真实建筑点位
 * 楼都能进，3 层以上有二楼和楼梯；支持真人联机
 * ============================================================ */
(function () {
'use strict';

const GEO = window.CAMPUS_GEO;
if (!GEO) {
  document.getElementById('loading-txt').textContent = '校园数据没加载上';
  return;
}

// ---------------- 工具 ----------------
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;
const isMobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || innerWidth < 820;
const normAng = (a) => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function inRing(ring, x, z) {
  let c = false; const n = ring.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi + 1e-12) + xi)) c = !c;
  }
  return c;
}
function segDist(px, pz, r) {
  const dx = r.x2 - r.x1, dz = r.z2 - r.z1, L = dx * dx + dz * dz || 1;
  let t = ((px - r.x1) * dx + (pz - r.z1) * dz) / L; t = clamp(t, 0, 1);
  return Math.hypot(px - (r.x1 + dx * t), pz - (r.z1 + dz * t));
}
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
// 矩形 [x0,x1,z0,z1]
const rectsOverlap = (a, b) => a[0] < b[1] && a[1] > b[0] && a[2] < b[3] && a[3] > b[2];
const inRect2 = (r, x, z) => x > r[0] && x < r[1] && z > r[2] && z < r[3];

// ---------------- 全局状态 ----------------
const S = {
  campusKey: 'nanhu', running: false, night: false, time: 0, frame: 0,
  money: 320, rep: 0, done: 0, stamps: 0, coins: 0,
  wanted: 0, wantedT: 0, copCd: 0, caught: 0, lastHit: -9, shake: 0,
  msn: null, mode: 'walk', // walk | drive | bike | sit
  buff: 0, sitting: null, bike: null, ebike: null, ebikePower: 100, rideVel: 0, rideSteer: 0, rideLean: 0, fade: 0,
  ledger: [], classing: null, run: null, ppCd: 0, sleeps: 0, task: null,
  view: 0, outfit: null, bag: {}, owned: {}, review: 0, exams: 0, credits: 0, papers: 0,
  res: { prog: 0, topic: 0, papers: 0 }, awards: [], rom: null, date: null, quiz: null, fuelWarned: 0, _day: 0,
  clock: 9.2, timeRate: 1, clockAcc: 0, sunOff: null,
  bball: null, ppg: null, contest: null, ev: null, evT: 30, evCd: 50,
  online: 1, roomCode: '', desiredRoom: '', customRoom: false, playerName: ''
};
const P = { x: 0, z: 0, yaw: 0, pitch: 0, bob: 0, jumpY: 0, vy: 0, feetY: 0 };
const keys = {};
const joy = { x: 0, y: 0 };
const touch = { gas: false, brake: false };

// ---------------- 音效（WebAudio 合成） ----------------
const Snd = (() => {
  let ctx = null, master = null, engOsc = null, engGain = null, sirOsc = null, sirGain = null, sirT = 0;
  function ensure() {
    if (ctx) return true;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      master = ctx.createGain(); master.gain.value = 0.5; master.connect(ctx.destination);
      engOsc = ctx.createOscillator(); engOsc.type = 'sawtooth'; engOsc.frequency.value = 55;
      engGain = ctx.createGain(); engGain.gain.value = 0;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
      engOsc.connect(lp); lp.connect(engGain); engGain.connect(master); engOsc.start();
      sirOsc = ctx.createOscillator(); sirOsc.type = 'square'; sirOsc.frequency.value = 700;
      sirGain = ctx.createGain(); sirGain.gain.value = 0;
      sirOsc.connect(sirGain); sirGain.connect(master); sirOsc.start();
      return true;
    } catch (e) { ctx = null; return false; }
  }
  function resume() { if (ensure() && ctx.state === 'suspended') ctx.resume().catch(() => {}); }
  function engine(speed, on) {
    if (!ctx) return;
    const sp = Math.abs(speed);
    engOsc.frequency.value = 52 + sp * 6.2;
    engGain.gain.value = on ? 0.045 + Math.min(1, sp / 20) * 0.05 : 0;
  }
  function siren(on, dt) {
    if (!ctx) return;
    sirT += dt;
    sirOsc.frequency.value = Math.floor(sirT * 3) % 2 ? 680 : 910;
    sirGain.gain.value = on ? 0.032 : 0;
  }
  function beep(freq, dur, type, vol) {
    if (!ctx) return;
    try {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type || 'square'; o.frequency.value = freq;
      g.gain.value = vol || 0.08;
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + (dur || 0.15));
      o.connect(g); g.connect(master);
      o.start(); o.stop(ctx.currentTime + (dur || 0.15) + 0.03);
    } catch (e) {}
  }
  return {
    resume, engine, siren, beep,
    horn() { beep(392, 0.16, 'square', 0.09); setTimeout(() => beep(523, 0.2, 'square', 0.06), 60); },
    chime() { beep(660, 0.12, 'sine', 0.09); setTimeout(() => beep(880, 0.18, 'sine', 0.09), 110); },
    stamp() { beep(784, 0.1, 'sine', 0.08); setTimeout(() => beep(1046, 0.16, 'sine', 0.08), 90); },
    coin() { beep(1046, 0.07, 'triangle', 0.06); },
    bell() { beep(1568, 0.09, 'sine', 0.07); setTimeout(() => beep(1568, 0.12, 'sine', 0.06), 110); },
    thud() { beep(90, 0.12, 'sawtooth', 0.07); },
    ebStart() { beep(440, 0.08, 'sine', 0.05); setTimeout(() => beep(660, 0.1, 'triangle', 0.05), 70); },
    door() { beep(180, 0.08, 'sine', 0.05); },
    msg() { beep(980, 0.06, 'sine', 0.035); }
  };
})();

let renderer, scene, camera, sun, hemi, amb, clock;
let skyMesh = null, skyDuskMesh = null, skyNightMesh = null, sunSprite = null, skyDay = null, skyNight = null, headlight = null, innerLight = null;
let W = null;       // 当前校区的世界
let car = null;     // 正在开的车
let hood = null;
let bikeBar = null;
let fovCur = 74;

// ---------------- Three 基础 ----------------
function initThree() {
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.4 : 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  $('app').appendChild(renderer.domElement);

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9fc3d6);
  scene.fog = new THREE.FogExp2(0xb9cdd6, 0.0009);

  camera = new THREE.PerspectiveCamera(74, innerWidth / innerHeight, 0.1, 2600);
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  hood = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.12, 1.6), new THREE.MeshStandardMaterial({ color: 0xb1483f, roughness: 0.4, metalness: 0.5 }));
  hood.position.set(0, -0.46, -1.25);
  hood.visible = false;
  camera.add(hood);

  // 单车 / 电瓶车 第一人称车把（挂在相机上，随视角一起动）
  bikeBar = new THREE.Group();
  {
    const metal = new THREE.MeshStandardMaterial({ color: 0x2c3238, roughness: 0.42, metalness: 0.62 });
    const rubber = new THREE.MeshStandardMaterial({ color: 0x17191c, roughness: 0.92 });
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.6, 8), metal); bar.rotation.z = Math.PI / 2; bikeBar.add(bar);
    for (const sx of [-1, 1]) {
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.13, 8), rubber);
      grip.rotation.z = Math.PI / 2; grip.position.set(sx * 0.265, 0, 0); bikeBar.add(grip);
    }
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.34, 6), metal); stem.position.set(0, -0.17, 0.01); bikeBar.add(stem);
    const bell = new THREE.Mesh(new THREE.SphereGeometry(0.026, 8, 6), new THREE.MeshStandardMaterial({ color: 0xe8bf7a, roughness: 0.35, metalness: 0.7 }));
    bell.position.set(0.165, 0.036, 0); bikeBar.add(bell);
    const dash = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.09, 0.035), new THREE.MeshStandardMaterial({ color: 0x1a2228, emissive: 0x113344, emissiveIntensity: 0.9 }));
    dash.position.set(0, 0.055, 0.015); dash.rotation.x = 0.4; dash.visible = false; bikeBar.add(dash);
    bikeBar.userData.dash = dash;
    bikeBar.position.set(0, -0.3, -0.56);
    bikeBar.scale.setScalar(0.9);
    bikeBar.visible = false;
    camera.add(bikeBar);
  }

  const makeSky = (top, mid, bottom, mode) => canvasTex(512, 256, (g) => {
    const gr = g.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, top); gr.addColorStop(0.55, mid); gr.addColorStop(1, bottom);
    g.fillStyle = gr; g.fillRect(0, 0, 512, 256);
    const r = rng(9);
    if (mode === 'clouds') {
      // 一朵朵由多个圆团叠出来的积云：云顶亮、云底压一点灰
      for (let c = 0; c < 11; c++) {
        const cx = r() * 512, cy = 30 + r() * 104, sc = 0.7 + r() * 0.9;
        const n = 5 + Math.floor(r() * 4);
        for (let i = 0; i < n; i++) {
          const ox = cx + (i - n / 2) * 15 * sc + (r() - 0.5) * 10, oy = cy + (r() - 0.5) * 9 * sc;
          const rw = (20 + r() * 24) * sc, rh = rw * (0.42 + r() * 0.18);
          const shade = g.createRadialGradient(ox, oy - rh * 0.3, 1, ox, oy, rw);
          shade.addColorStop(0, 'rgba(255,255,255,' + (0.42 + r() * 0.22) + ')');
          shade.addColorStop(0.55, 'rgba(246,248,252,' + (0.24 + r() * 0.12) + ')');
          shade.addColorStop(1, 'rgba(230,236,244,0)');
          g.fillStyle = shade; g.beginPath(); g.ellipse(ox, oy, rw, rh, 0, 0, TAU); g.fill();
          g.fillStyle = 'rgba(120,140,165,' + (0.05 + r() * 0.06) + ')';
          g.beginPath(); g.ellipse(ox, oy + rh * 0.55, rw * 0.8, rh * 0.4, 0, 0, TAU); g.fill();
        }
      }
    } else if (mode === 'stars') {
      for (let i = 0; i < 130; i++) {
        const a = 0.25 + r() * 0.65;
        g.fillStyle = 'rgba(222,232,255,' + a + ')';
        const sz = r() < 0.12 ? 2.2 : 1.5;
        g.fillRect(r() * 512, r() * 120, sz, sz);
      }
      const mx = 388, my = 52;
      const mg = g.createRadialGradient(mx, my, 2, mx, my, 34);
      mg.addColorStop(0, 'rgba(240,238,220,.95)'); mg.addColorStop(0.35, 'rgba(230,228,210,.55)'); mg.addColorStop(1, 'rgba(220,220,210,0)');
      g.fillStyle = mg; g.beginPath(); g.arc(mx, my, 34, 0, TAU); g.fill();
      g.fillStyle = 'rgba(235,233,215,.95)'; g.beginPath(); g.arc(mx, my, 11, 0, TAU); g.fill();
    }
  });
  const skyDusk = makeSky('#263a6a', '#c96a4a', '#f2b374', 'clouds');
  skyDay = makeSky('#3f7fb8', '#9cc6dd', '#e8e5d4', 'clouds');
  skyNight = makeSky('#050a16', '#0d1a2e', '#1c2c44', 'stars');
  skyMesh = new THREE.Mesh(new THREE.SphereGeometry(1900, 24, 12),
    new THREE.MeshBasicMaterial({ map: skyDay, side: THREE.BackSide, fog: false, depthWrite: false }));
  skyMesh.renderOrder = -3;
  scene.add(skyMesh);
  skyDuskMesh = new THREE.Mesh(new THREE.SphereGeometry(1902, 24, 12),
    new THREE.MeshBasicMaterial({ map: skyDusk, side: THREE.BackSide, fog: false, depthWrite: false, transparent: true, opacity: 0 }));
  skyDuskMesh.renderOrder = -2; scene.add(skyDuskMesh);
  skyNightMesh = new THREE.Mesh(new THREE.SphereGeometry(1904, 24, 12),
    new THREE.MeshBasicMaterial({ map: skyNight, side: THREE.BackSide, fog: false, depthWrite: false, transparent: true, opacity: 0 }));
  skyNightMesh.renderOrder = -1; scene.add(skyNightMesh);
  const sunTex = canvasTex(128, 128, (g) => {
    const gr = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    gr.addColorStop(0, 'rgba(255,248,226,1)'); gr.addColorStop(0.22, 'rgba(255,226,168,.75)'); gr.addColorStop(1, 'rgba(255,220,160,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  });
  sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: sunTex, transparent: true, depthWrite: false, fog: false }));
  sunSprite.scale.set(320, 320, 1);
  scene.add(sunSprite);
  headlight = new THREE.SpotLight(0xffe8b8, 0, 90, 0.55, 0.6, 1);
  headlight.position.set(0, 0.15, 0);
  headlight.target.position.set(0, -0.5, -30);
  camera.add(headlight); camera.add(headlight.target);
  innerLight = new THREE.PointLight(0xffe4bd, 0, 46, 1.1);
  scene.add(innerLight);

  clock = new THREE.Clock();
  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    if (PANO.cam) { PANO.cam.aspect = innerWidth / innerHeight; PANO.cam.updateProjectionMatrix(); }
  });

  amb = new THREE.AmbientLight(0xffffff, 0.5); scene.add(amb);
  hemi = new THREE.HemisphereLight(0xbdd7ee, 0x5f6b4c, 0.85); scene.add(hemi);
  sun = new THREE.DirectionalLight(0xffd9b0, 2.0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(isMobile ? 1024 : 1536, isMobile ? 1024 : 1536);
  sun.shadow.camera.left = -70; sun.shadow.camera.right = 70;
  sun.shadow.camera.top = 70; sun.shadow.camera.bottom = -70;
  sun.shadow.camera.near = 1; sun.shadow.camera.far = 320;
  sun.shadow.bias = -0.0006;
  scene.add(sun); scene.add(sun.target);
}

// ---------------- 贴图与材质 ----------------
function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  return t;
}

const FACADE_STYLE = {
  plaster: { wall: '#d6d1c4', win: '#4e6d82' },
  brick: { wall: '#9a5c46', win: '#3d5566' },
  glass: { wall: '#62808f', win: '#8fb9cc' },
  soviet: { wall: '#c9ae79', win: '#40525c' },
  dorm: { wall: '#e0d8c6', win: '#4a6274' },
  library: { wall: '#d9d3c4', win: '#6d95ad' },
  xinzhi: { wall: '#d6d3cb', win: '#7fa9c2' },
  yellow: { wall: '#d8a53e', win: '#3f5560' },
  greenroof: { wall: '#eae7df', win: '#46647a' },
  modern: { wall: '#e6eaee', win: '#6a91ab' }
};
const FACADE = {};
function facadeOf(style) {
  if (FACADE[style]) return FACADE[style];
  const c = FACADE_STYLE[style] || FACADE_STYLE.plaster;
  const drawWall = (g) => {
    g.fillStyle = c.wall; g.fillRect(0, 0, 128, 128);
    const r = rng(hashStr(style) + 5);
    if (style === 'brick') {
      g.fillStyle = 'rgba(0,0,0,.10)';
      for (let yy = 0; yy < 128; yy += 8) g.fillRect(0, yy, 128, 1);
      for (let yy = 0; yy < 128; yy += 8) for (let xx = (yy % 16 ? 8 : 0); xx < 128; xx += 16) g.fillRect(xx, yy, 1, 8);
      g.fillStyle = 'rgba(255,240,220,.06)';
      for (let i = 0; i < 26; i++) g.fillRect(r() * 128, r() * 128, 6 + r() * 8, 3);
    } else if (style === 'glass' || style === 'xinzhi') {
      for (let xx = 0; xx < 128; xx += 16) { g.fillStyle = 'rgba(255,255,255,.07)'; g.fillRect(xx, 0, 2, 128); g.fillStyle = 'rgba(0,0,0,.10)'; g.fillRect(xx + 14, 0, 2, 128); }
      for (let i = 0; i < 12; i++) { g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,.06)' : 'rgba(20,40,60,.08)'; g.fillRect(Math.floor(r() * 8) * 16, Math.floor(r() * 8) * 16, 16, 16); }
    } else {
      // 抹灰/苏式/宿舍：墙板分缝 + 水渍
      g.fillStyle = 'rgba(0,0,0,.06)';
      g.fillRect(0, 64, 128, 1); g.fillRect(64, 0, 1, 128);
      for (let i = 0; i < 18; i++) { g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,.05)' : 'rgba(60,50,40,.05)'; g.fillRect(r() * 128, r() * 128, 10 + r() * 20, 4 + r() * 8); }
      if (style === 'soviet') { g.fillStyle = 'rgba(90,60,20,.12)'; g.fillRect(0, 112, 128, 4); g.fillRect(0, 12, 128, 3); }
      if (style === 'yellow') { g.fillStyle = 'rgba(255,255,255,.36)'; g.fillRect(0, 0, 128, 5); g.fillRect(0, 58, 128, 3); g.fillStyle = 'rgba(120,70,20,.12)'; g.fillRect(0, 122, 128, 6); }
      if (style === 'greenroof' || style === 'modern') { g.fillStyle = 'rgba(255,255,255,.24)'; g.fillRect(0, 0, 128, 4); g.fillRect(0, 117, 128, 6); }
      if (style === 'xinzhi') { g.fillStyle = 'rgba(160,116,66,.32)'; g.fillRect(0, 0, 11, 128); g.fillRect(117, 0, 11, 128); g.fillStyle = 'rgba(255,255,255,.5)'; g.fillRect(0, 94, 128, 7); }
    }
    // 楼层线
    g.fillStyle = 'rgba(0,0,0,.16)'; g.fillRect(0, 118, 128, 10);
    g.fillStyle = 'rgba(255,255,255,.10)'; g.fillRect(0, 0, 128, 3);
    // 窗台
    g.fillStyle = 'rgba(0,0,0,.20)'; g.fillRect(18, 104, 92, 5);
    g.fillStyle = 'rgba(255,255,255,.28)'; g.fillRect(16, 101, 96, 4);
    // 窗框
    g.fillStyle = style === 'soviet' ? '#d8d2c2' : ((style === 'glass' || style === 'xinzhi') ? '#2f404c' : '#8b8f8b');
    g.fillRect(20, 24, 88, 78);
    // 玻璃
    const grd = g.createLinearGradient(0, 28, 0, 98);
    grd.addColorStop(0, (style === 'glass' || style === 'xinzhi') ? '#b3d5e6' : c.win);
    grd.addColorStop(1, '#243441');
    g.fillStyle = grd; g.fillRect(24, 28, 80, 70);
    // 反光斜条
    g.fillStyle = 'rgba(255,255,255,.15)';
    g.beginPath(); g.moveTo(24, 28); g.lineTo(52, 28); g.lineTo(32, 98); g.lineTo(24, 98); g.closePath(); g.fill();
    g.fillStyle = 'rgba(255,255,255,.08)';
    g.beginPath(); g.moveTo(62, 28); g.lineTo(72, 28); g.lineTo(52, 98); g.lineTo(42, 98); g.closePath(); g.fill();
    // 窗棂
    g.fillStyle = style === 'soviet' ? '#e2dccb' : '#6e7672';
    g.fillRect(63, 28, 3, 70); g.fillRect(24, 58, 80, 3);
    if (style === 'soviet') { g.fillRect(42, 28, 2, 70); g.fillRect(84, 28, 2, 70); }
    // 窗帘/百叶暗示
    g.fillStyle = 'rgba(235,225,205,.22)';
    if (style === 'dorm' || style === 'plaster') { g.fillRect(25, 29, 18, 66); g.fillStyle = 'rgba(30,40,50,.18)'; g.fillRect(46, 29, 8, 66); }
  };
  const map = canvasTex(128, 128, (g) => drawWall(g), true);
  const emis = canvasTex(128, 128, (g) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, 128, 128);
    const gr = g.createLinearGradient(0, 28, 0, 98);
    gr.addColorStop(0, '#ffd58c'); gr.addColorStop(1, '#e89a4a');
    g.fillStyle = gr; g.fillRect(24, 28, 80, 70);
    g.fillStyle = 'rgba(40,22,6,.55)'; g.fillRect(63, 28, 3, 70); g.fillRect(24, 58, 80, 3);
    g.fillStyle = 'rgba(40,22,6,.35)'; g.fillRect(25, 29, 16, 66);
  }, true);
  FACADE[style] = { map, emis };
  return FACADE[style];
}
const FMAT = {};
function facadeMat(style) {
  if (!FMAT[style]) {
    const f = facadeOf(style);
    FMAT[style] = new THREE.MeshStandardMaterial({
      map: f.map, emissiveMap: f.emis, emissive: 0xffffff, emissiveIntensity: 0,
      roughness: 0.86, metalness: 0.05
    });
  }
  return FMAT[style];
}
const ROOF_COLOR = { plaster: 0x5c646c, brick: 0x7a4a3c, glass: 0x4d6570, soviet: 0x4b7a60, dorm: 0x6a6e72, library: 0x55636d, xinzhi: 0x8f99a0, yellow: 0x6d7378, greenroof: 0x3f7f5c, modern: 0x8b959c };
const RMAT = {};
function roofMat(style) {
  if (!RMAT[style]) RMAT[style] = new THREE.MeshStandardMaterial({ color: ROOF_COLOR[style] || 0x5c646c, roughness: 0.85 });
  return RMAT[style];
}
const MAT = {};
function initMaterials() {
  MAT.grass = new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#5f7a4f'; g.fillRect(0, 0, w, h);
    const r = rng(7);
    for (let i = 0; i < 500; i++) {
      g.fillStyle = r() < 0.5 ? 'rgba(78,110,62,.5)' : 'rgba(122,148,88,.4)';
      g.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 2);
    }
  }, true), roughness: 1 });
  MAT.grass.map.repeat.set(140, 140);
  MAT.stone = new THREE.MeshStandardMaterial({ color: 0xcfc7b3, roughness: 0.92 });
  MAT.stoneDark = new THREE.MeshStandardMaterial({ color: 0x8d8a80, roughness: 0.95 });
  MAT.gold = new THREE.MeshStandardMaterial({ color: 0xd7b46a, roughness: 0.32, metalness: 0.75, emissive: 0x2a1f08 });
  MAT.bronze = new THREE.MeshStandardMaterial({ color: 0x8a6a3c, roughness: 0.45, metalness: 0.72, emissive: 0x120c04 });
  MAT.bronzeDark = new THREE.MeshStandardMaterial({ color: 0x5f4a2c, roughness: 0.5, metalness: 0.7 });
  MAT.water = new THREE.MeshStandardMaterial({ color: 0x3f7f93, roughness: 0.12, metalness: 0.35, transparent: true, opacity: 0.88 });
  MAT.jet = new THREE.MeshBasicMaterial({ color: 0xcfeaf5, transparent: true, opacity: 0.5, depthWrite: false });
  MAT.stand = new THREE.MeshStandardMaterial({ color: 0xb9b2a1, roughness: 0.9 });
  MAT.seat = new THREE.MeshStandardMaterial({ color: 0x3f6f95, roughness: 0.8 });
  // 树皮：纵向纹理 + 结疤，树干和枝条共用
  const _bark = canvasTex(64, 128, (g, w, h) => {
    g.fillStyle = '#6a513c'; g.fillRect(0, 0, w, h);
    const r = rng(19);
    for (let i = 0; i < 110; i++) {
      const x = r() * w, y0 = r() * h, len = 16 + r() * 66, lw = 0.8 + r() * 2.6;
      g.strokeStyle = 'rgba(' + (44 + Math.floor(r() * 28)) + ',' + (33 + Math.floor(r() * 20)) + ',' + (24 + Math.floor(r() * 14)) + ',' + (0.22 + r() * 0.38) + ')';
      g.lineWidth = lw; g.beginPath(); g.moveTo(x, y0);
      g.bezierCurveTo(x + (r() - 0.5) * 7, y0 + len * 0.35, x + (r() - 0.5) * 7, y0 + len * 0.7, x + (r() - 0.5) * 4, y0 + len);
      g.stroke();
    }
    for (let i = 0; i < 6; i++) {
      const x = r() * w, y = r() * h;
      g.strokeStyle = 'rgba(38,26,18,0.5)'; g.lineWidth = 1.4;
      g.beginPath(); g.ellipse(x, y, 2.5 + r() * 3, 4.5 + r() * 4, 0, 0, 6.28); g.stroke();
      g.fillStyle = 'rgba(48,34,24,0.35)'; g.beginPath(); g.ellipse(x, y, 1.6, 3, 0, 0, 6.28); g.fill();
    }
  });
  MAT.trunk = new THREE.MeshStandardMaterial({ map: _bark, bumpMap: _bark, bumpScale: 0.06, roughness: 0.95, color: 0xffffff });
  MAT.crown = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, vertexColors: true });
  // 草：细叶密簇贴图，底色深、叶尖亮，根部自带阴影层次
  // 草：细密柔软的叶片，颜色接近地面草坪，不再一根根刺出来抢眼
  MAT.grassBlade = new THREE.MeshStandardMaterial({
    map: canvasTex(128, 128, (g, w, h) => {
      g.clearRect(0, 0, w, h);
      const r = rng(41);
      for (let i = 0; i < 170; i++) {
        const bx = 2 + r() * 124, bw = 1.0 + r() * 1.7, top = 14 + r() * 40 + r() * 22, lean = (r() - 0.5) * 26;
        const g0 = 86 + Math.floor(r() * 30), g1 = 122 + Math.floor(r() * 34), b0 = 62 + Math.floor(r() * 20);
        const grad = g.createLinearGradient(0, h, 0, top);
        grad.addColorStop(0, 'rgba(' + (g0 - 8) + ',' + (g1 - 16) + ',' + b0 + ',0.35)');
        grad.addColorStop(0.45, 'rgba(' + g0 + ',' + g1 + ',' + (b0 + 8) + ',0.82)');
        grad.addColorStop(1, 'rgba(' + (g0 + 18) + ',' + (g1 + 16) + ',' + (b0 + 16) + ',0.55)');
        g.fillStyle = grad;
        g.beginPath(); g.moveTo(bx - bw / 2, h); g.quadraticCurveTo(bx + lean * 0.3, (h + top) / 2, bx + lean, top);
        g.quadraticCurveTo(bx + lean * 0.3 + bw * 0.3, (h + top) / 2, bx + bw / 2, h); g.closePath(); g.fill();
      }
    }), transparent: true, alphaTest: 0.08, side: THREE.DoubleSide, roughness: 1, depthWrite: false });
  // 草叶随风摆动：按实例位置做相位；离镜头太近的草自己压低，不挡视线
  MAT.grassBlade.onBeforeCompile = (shader) => {
    shader.uniforms.uWind = { value: 0 };
    shader.vertexShader = 'uniform float uWind;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      ['#include <begin_vertex>',
       '#ifdef USE_INSTANCING',
       '  vec4 gw = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);',
       '  float gph = gw.x * 0.31 + gw.z * 0.27;',
       '  float gsw = sin(uWind * 1.35 + gph) * 0.55 + sin(uWind * 2.2 + gph * 2.1) * 0.22 + sin(uWind * 0.5 + gph * 0.3) * 0.23;',
       '  float gk = clamp(position.y / 0.38, 0.0, 1.0);',
       '  transformed.x += gsw * 0.042 * gk * gk;',
       '  transformed.z += gsw * 0.032 * gk * gk;',
       '  float gcam = distance(gw.xz, cameraPosition.xz);',
       '  float gnear = smoothstep(1.2, 3.8, gcam);',
       '  transformed.y *= mix(0.34, 1.0, gnear);',
       '  transformed.xz *= mix(0.82, 1.0, gnear);',
       '#endif'].join('\n'));
    MAT.grassBlade.userData.shader = shader;
  };
  MAT.bulb = new THREE.MeshStandardMaterial({ color: 0xfff2cc, emissive: 0xffd9a0, emissiveIntensity: 0.25, roughness: 0.3 });
  MAT.pole = new THREE.MeshStandardMaterial({ color: 0x5a6068, roughness: 0.5, metalness: 0.5 });
  MAT.hedge = new THREE.MeshStandardMaterial({ color: 0x3f633f, roughness: 1 });
  MAT.tire = new THREE.MeshStandardMaterial({ color: 0x1c2126, roughness: 0.9 });
  MAT.carGlass = new THREE.MeshStandardMaterial({ color: 0x86a9bd, roughness: 0.12, metalness: 0.55, transparent: true, opacity: 0.8, side: THREE.DoubleSide });
  MAT.plinth = new THREE.MeshStandardMaterial({ color: 0x8f8c82, roughness: 0.95 });
  MAT.canopy = new THREE.MeshStandardMaterial({ color: 0x7a828a, roughness: 0.6, metalness: 0.3 });
  MAT.stamp = new THREE.MeshStandardMaterial({ color: 0x7fd8ff, emissive: 0x3fb0e0, emissiveIntensity: 1.1, roughness: 0.3, metalness: 0.2 });
  MAT.coin = new THREE.MeshStandardMaterial({ color: 0xffd35a, emissive: 0xa87818, emissiveIntensity: 0.9, roughness: 0.3, metalness: 0.7 });
  MAT.matInner = new THREE.MeshStandardMaterial({ color: 0xe9e3d6, roughness: 0.95, side: THREE.DoubleSide, emissive: 0x9f988a, emissiveIntensity: 0.52 });
  MAT.matFloor = new THREE.MeshStandardMaterial({ color: 0x9a9080, roughness: 0.85 });
  MAT.matSlab = new THREE.MeshStandardMaterial({ color: 0xb5ac9c, roughness: 0.9, emissive: 0x55504a, emissiveIntensity: 0.22 });
  MAT.matDoor = new THREE.MeshStandardMaterial({ color: 0x8a5a3c, roughness: 0.7 });
  MAT.matFrame = new THREE.MeshStandardMaterial({ color: 0x5f564a, roughness: 0.7, metalness: 0.2 });
  MAT.matDesk = new THREE.MeshStandardMaterial({ color: 0xb08a5c, roughness: 0.8 });
  MAT.matChair = new THREE.MeshStandardMaterial({ color: 0x3a444e, roughness: 0.8 });
  MAT.matCounter = new THREE.MeshStandardMaterial({ color: 0x8a8f94, roughness: 0.75 });
  MAT.matSofa = new THREE.MeshStandardMaterial({ color: 0x5d6f87, roughness: 0.95 });
  MAT.matShelf = new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#8a6a44'; g.fillRect(0, 0, w, h);
    const r = rng(19), cols = ['#b5483f', '#3f6f9c', '#d8b04a', '#4f8a5c', '#8a5a9a', '#e0d8c4', '#c9783f'];
    for (let row = 0; row < 4; row++) {
      const y0 = 8 + row * 30;
      g.fillStyle = '#5f452a'; g.fillRect(0, y0 + 24, w, 4);
      let x = 4;
      while (x < w - 6) {
        const bw = 4 + Math.floor(r() * 7), bh = 15 + r() * 8;
        g.fillStyle = cols[Math.floor(r() * cols.length)];
        g.fillRect(x, y0 + 24 - bh, bw - 1, bh);
        x += bw + 1;
      }
    }
    g.strokeStyle = '#6b4f2f'; g.lineWidth = 5; g.strokeRect(2, 2, w - 4, h - 4);
  }), roughness: 0.85 });
  MAT.matBed = new THREE.MeshStandardMaterial({ color: 0x8ea3b5, roughness: 0.95 });
  MAT.matRail = new THREE.MeshStandardMaterial({ color: 0x4a4f55, roughness: 0.5, metalness: 0.55 });
  MAT.matWood = new THREE.MeshStandardMaterial({ color: 0x8a6a46, roughness: 0.9 });
  MAT.matWhite = new THREE.MeshStandardMaterial({ color: 0xf2f0ea, roughness: 0.6 });
  MAT.matRed = new THREE.MeshStandardMaterial({ color: 0xa8322a, roughness: 0.6 });
  MAT.matGreenRoof = new THREE.MeshStandardMaterial({ color: 0x3f6e58, roughness: 0.7 });
  MAT.matFlag = new THREE.MeshStandardMaterial({ color: 0xd8332a, roughness: 0.85, side: THREE.DoubleSide });
  MAT.matBike = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0.4 });
  MAT.matBikeDark = new THREE.MeshStandardMaterial({ color: 0x22262a, roughness: 0.82, metalness: 0.25 });
  MAT.matRim = new THREE.MeshStandardMaterial({ color: 0xd6d9dc, roughness: 0.3, metalness: 0.82 });
  MAT.matChrome = new THREE.MeshStandardMaterial({ color: 0xe2e5e8, roughness: 0.22, metalness: 0.9 });
  MAT.matSeat = new THREE.MeshStandardMaterial({ color: 0x1c1f22, roughness: 0.9 });
  MAT.matEbikeDark = new THREE.MeshStandardMaterial({ color: 0x24282c, roughness: 0.8, metalness: 0.3 });
  MAT.matSmoke = new THREE.MeshBasicMaterial({ color: 0xd8d4cc, transparent: true, opacity: 0.34, depthWrite: false });
  MAT.matPetal = new THREE.MeshBasicMaterial({ color: 0xf6c2d4, side: THREE.DoubleSide, transparent: true, opacity: 0.92 });
  MAT.matBird = new THREE.MeshBasicMaterial({ color: 0x2e3238, side: THREE.DoubleSide });
  MAT.matTrash = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, metalness: 0.2 });
  MAT.matLampPole = new THREE.MeshStandardMaterial({ color: 0x3a4148, roughness: 0.5, metalness: 0.55 });
  MAT.matNet = new THREE.MeshBasicMaterial({ color: 0xdfe4e6, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false });
  MAT.matEbikeLamp = new THREE.MeshStandardMaterial({ color: 0xfff2cc, emissive: 0xffca66, emissiveIntensity: 1.4, roughness: 0.4 });
  MAT.matHydrant = new THREE.MeshStandardMaterial({ color: 0xb5382b, roughness: 0.6, metalness: 0.2 });
  MAT.matWoodPergola = new THREE.MeshStandardMaterial({ color: 0x7a5a3c, roughness: 0.85 });
  MAT.matSkin = new THREE.MeshStandardMaterial({ color: 0xe8c9a8, roughness: 0.8 });
  MAT.matHair = new THREE.MeshStandardMaterial({ color: 0x231c18, roughness: 0.9 });
  MAT.matPlant = new THREE.MeshStandardMaterial({ color: 0x3f7a4a, roughness: 0.95 });
  MAT.matLamp = new THREE.MeshStandardMaterial({ color: 0xfff3d6, emissive: 0xffe4b0, emissiveIntensity: 1.3, roughness: 0.4 });
  MAT.matBench = new THREE.MeshStandardMaterial({ color: 0x8a6a44, roughness: 0.85 });
  MAT.matBush = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true });
  MAT.matBoard = new THREE.MeshStandardMaterial({ map: canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = '#22402f'; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,255,255,.7)'; g.fillStyle = 'rgba(255,255,255,.82)';
    g.font = 'bold 20px "PingFang SC","Microsoft YaHei",sans-serif'; g.fillText('高等数学', 16, 32);
    g.font = '14px "PingFang SC","Microsoft YaHei",sans-serif';
    g.fillText('第三章  极限与连续', 16, 58);
    g.fillText('lim f(x) = A', 26, 84); g.fillText('x→x0', 30, 104);
    g.strokeStyle = 'rgba(255,255,255,.45)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(158, 34); g.lineTo(238, 34); g.moveTo(158, 50); g.lineTo(220, 50); g.stroke();
  }), roughness: 0.92 });
  MAT.matPoster = new THREE.MeshStandardMaterial({ map: canvasTex(128, 96, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#2e4a63'); gr.addColorStop(1, '#6f8fa6');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,236,200,.9)'; g.beginPath(); g.arc(92, 26, 12, 0, TAU); g.fill();
    g.fillStyle = '#26443a'; g.beginPath(); g.moveTo(0, h); g.lineTo(34, 58); g.lineTo(62, h); g.fill();
    g.fillStyle = '#33584a'; g.beginPath(); g.moveTo(40, h); g.lineTo(78, 48); g.lineTo(128, h); g.fill();
    g.fillStyle = 'rgba(247,226,183,.95)'; g.font = 'bold 20px "PingFang SC","Microsoft YaHei",sans-serif'; g.fillText('武理', 8, 30);
    g.strokeStyle = '#e8bf7a'; g.lineWidth = 5; g.strokeRect(3, 3, w - 6, h - 6);
  }), roughness: 0.8 });
  MAT.matPot = new THREE.MeshStandardMaterial({ color: 0xb98a62, roughness: 0.85 });
  MAT.matPingPong = new THREE.MeshStandardMaterial({ color: 0x2e6f63, roughness: 0.7 });
  MAT.matTrim = new THREE.MeshStandardMaterial({ color: 0xd9d4c8, roughness: 0.9 });
  MAT.matBanner = new THREE.MeshStandardMaterial({ map: canvasTex(512, 64, (g, w, h) => {
    g.fillStyle = '#8f2a1f'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#e8bf7a'; g.lineWidth = 3; g.strokeRect(3, 3, w - 6, h - 6);
    g.fillStyle = '#f6e2b0'; g.font = 'bold 34px "STKaiti","KaiTi","PingFang SC","Microsoft YaHei",serif';
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('厚德博学 · 追求卓越', w / 2, h / 2 + 2);
  }), roughness: 0.8, side: THREE.DoubleSide });
  MAT.matFrameDark = new THREE.MeshStandardMaterial({ color: 0x39434c, roughness: 0.45, metalness: 0.55 });
  for (const k in FACADE_STYLE) facadeMat(k);
  // 人物配色
  MAT.skins = [0xe8c9a8, 0xdcb696, 0xf0d3b6];
}

// ---------------- 小车 / 行人 / 自行车 / 电瓶车 ----------------
const VEH_TYPES = {
  sedan: { name: '轿车', w: 1.94, len: 4.42, wy: 0.36, wb: 2.7, max: 30, acc: 9.5, steer: 1.9 },
  hatch: { name: '两厢车', w: 1.8, len: 3.82, wy: 0.34, wb: 2.42, max: 27, acc: 11.2, steer: 2.1 },
  suv: { name: 'SUV', w: 2.04, len: 4.66, wy: 0.42, wb: 2.86, max: 28, acc: 9.0, steer: 1.7 },
  van: { name: '面包车', w: 2.04, len: 4.9, wy: 0.4, wb: 3.0, max: 24, acc: 8.0, steer: 1.5 },
  sport: { name: '跑车', w: 2.0, len: 4.56, wy: 0.35, wb: 2.66, max: 40, acc: 14.0, steer: 2.2 },
  pickup: { name: '皮卡', w: 2.06, len: 5.15, wy: 0.43, wb: 3.2, max: 26, acc: 8.6, steer: 1.6 },
  police: { name: '警车', w: 1.98, len: 4.52, wy: 0.37, wb: 2.76, max: 36, acc: 12.5, steer: 2.05 }
};
// 侧面轮廓 [车长比例, 绝对高度]：车头下沿→车头上沿→引擎盖→挡风底→挡风顶→车顶后沿→后窗底→车尾→车尾下沿
const VEH_PROFILE = {
  // 前悬缩短到 0.46L，车头圆弧过渡更饱满，不再像突出的一截长鼻子
  sedan: [[0.46, 0.33], [0.445, 0.6], [0.28, 0.78], [0.1, 0.84], [0.0, 1.24], [-0.19, 1.31], [-0.39, 1.28], [-0.48, 0.9], [-0.49, 0.8], [-0.47, 0.34]],
  hatch: [[0.47, 0.33], [0.45, 0.6], [0.28, 0.77], [0.11, 0.84], [0.01, 1.24], [-0.21, 1.32], [-0.4, 1.27], [-0.47, 0.98], [-0.48, 0.64], [-0.46, 0.34]],
  suv: [[0.47, 0.41], [0.45, 0.78], [0.28, 0.95], [0.12, 1.0], [0.02, 1.46], [-0.17, 1.57], [-0.41, 1.54], [-0.47, 1.15], [-0.48, 0.74], [-0.46, 0.41]],
  van: [[0.47, 0.4], [0.45, 0.88], [0.33, 1.02], [0.24, 1.1], [0.16, 1.72], [-0.14, 1.86], [-0.44, 1.82], [-0.48, 1.4], [-0.48, 0.74], [-0.46, 0.4]],
  sport: [[0.46, 0.26], [0.44, 0.48], [0.25, 0.61], [0.06, 0.66], [-0.04, 0.98], [-0.2, 1.06], [-0.36, 1.0], [-0.47, 0.78], [-0.48, 0.62], [-0.46, 0.28]],
  pickup: [[0.47, 0.36], [0.45, 0.78], [0.3, 0.94], [0.14, 0.98], [0.06, 1.44], [-0.14, 1.52], [-0.24, 1.48], [-0.26, 1.0], [-0.48, 1.0], [-0.46, 0.38]],
  police: [[0.46, 0.33], [0.445, 0.6], [0.28, 0.78], [0.1, 0.84], [0.0, 1.24], [-0.19, 1.31], [-0.39, 1.28], [-0.48, 0.9], [-0.49, 0.8], [-0.47, 0.34]]
};
function mat4(x, y, z, rx, ry, rz) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)),
    new THREE.Vector3(1, 1, 1));
}
let _plateTex = null;
function plateTex() {
  if (_plateTex) return _plateTex;
  _plateTex = canvasTex(128, 40, (g, w, h) => {
    g.fillStyle = '#1f4fa0'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#e9eef5'; g.lineWidth = 2; g.strokeRect(2, 2, w - 4, h - 4);
    g.fillStyle = '#f2f6fb'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = 'bold 22px "PingFang SC","Microsoft YaHei",sans-serif';
    g.fillText('鄂A·WHUT', w / 2, h / 2 + 1, w - 14);
  });
  return _plateTex;
}
// ---------- 车辆模型：按车型缓存几何，细节件一次建好反复用 ----------
function mergeGeosColored(parts) {
  const pos = [], nor = [], uv = [], col = [], idx = [];
  let off = 0;
  const nm = new THREE.Matrix3(), v = new THREE.Vector3(), c = new THREE.Color();
  for (const p of parts) {
    const g = p.geo, pa = g.attributes.position, na = g.attributes.normal, ua = g.attributes.uv;
    nm.getNormalMatrix(p.matrix);
    c.setHex(p.color == null ? 0xffffff : p.color);
    for (let i = 0; i < pa.count; i++) {
      v.fromBufferAttribute(pa, i).applyMatrix4(p.matrix); pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(na, i).applyMatrix3(nm).normalize(); nor.push(v.x, v.y, v.z);
      if (ua) uv.push(ua.getX(i), ua.getY(i)); else uv.push(0, 0);
      col.push(c.r, c.g, c.b);
    }
    const ia = g.index;
    if (ia) for (let i = 0; i < ia.count; i++) idx.push(ia.getX(i) + off);
    else for (let i = 0; i < pa.count; i++) idx.push(i + off);
    off += pa.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  out.setIndex(idx);
  return out;
}
const VEH_CACHE = {};
const PAINT_CACHE = {};
function paintFor(color) {
  const hex = new THREE.Color(color).getHex();
  if (!PAINT_CACHE[hex]) PAINT_CACHE[hex] = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.24, metalness: 0.55 });
  return PAINT_CACHE[hex];
}
function vehMats() {
  if (MAT.vHead) return MAT;
  MAT.vHead = new THREE.MeshStandardMaterial({ color: 0xfff8e4, emissive: 0xffe2a6, emissiveIntensity: 0.9, roughness: 0.18 });
  MAT.vTail = new THREE.MeshStandardMaterial({ color: 0x9a1712, emissive: 0xd9201a, emissiveIntensity: 0.6, roughness: 0.3 });
  MAT.vAmber = new THREE.MeshStandardMaterial({ color: 0xffb24a, emissive: 0xd97a10, emissiveIntensity: 0.45, roughness: 0.3 });
  MAT.vInterior = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, vertexColors: true });
  MAT.vWheel = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.56, metalness: 0.32, vertexColors: true });
  MAT.vPlate = new THREE.MeshStandardMaterial({ map: plateTex(), roughness: 0.5, side: THREE.DoubleSide });
  MAT.vPolice = new THREE.MeshStandardMaterial({
    map: canvasTex(256, 64, (g, w, h) => {
      g.fillStyle = '#1f4fa0'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#f4f7fb'; g.font = 'bold 34px "PingFang SC","Microsoft YaHei",sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('校园巡逻', w / 2, h / 2 + 1);
      g.fillStyle = '#e8bf7a'; g.fillRect(0, 0, w, 5); g.fillRect(0, h - 5, w, 5);
    }), roughness: 0.45
  });
  return MAT;
}
function wheelGeoFor(wy) {
  const parts = [];
  const tire = new THREE.CylinderGeometry(wy, wy, 0.25, 20); tire.rotateZ(Math.PI / 2);
  parts.push({ geo: tire, matrix: new THREE.Matrix4(), color: 0x16181c });
  const sh = new THREE.CylinderGeometry(wy * 0.72, wy * 0.72, 0.262, 18); sh.rotateZ(Math.PI / 2);
  parts.push({ geo: sh, matrix: new THREE.Matrix4(), color: 0x23262b });
  const disc = new THREE.CylinderGeometry(wy * 0.58, wy * 0.58, 0.2, 16); disc.rotateZ(Math.PI / 2);
  parts.push({ geo: disc, matrix: new THREE.Matrix4(), color: 0x767b82 });
  // 双五辐轮毂
  for (let i = 0; i < 5; i++) for (const off of [-0.05, 0.05]) {
    const sp = new THREE.BoxGeometry(0.268, wy * 0.2, wy * 0.82);
    parts.push({ geo: sp, matrix: new THREE.Matrix4().makeRotationX(i / 5 * TAU + off), color: 0xcdd1d6 });
  }
  const hub = new THREE.CylinderGeometry(wy * 0.28, wy * 0.28, 0.275, 12); hub.rotateZ(Math.PI / 2);
  parts.push({ geo: hub, matrix: new THREE.Matrix4(), color: 0xc9cdd2 });
  const cap = new THREE.CylinderGeometry(wy * 0.13, wy * 0.13, 0.286, 8); cap.rotateZ(Math.PI / 2);
  parts.push({ geo: cap, matrix: new THREE.Matrix4(), color: 0xe8eaec });
  const g = mergeGeosColored(parts);
  parts.forEach((p) => p.geo.dispose());
  g.userData.keep = true;
  return g;
}
function buildVehicleGeo(type) {
  const cfg = VEH_TYPES[type] || VEH_TYPES.sedan;
  const L = cfg.len, Wd = cfg.w, wy = cfg.wy, wz = cfg.wb / 2;
  const prof = VEH_PROFILE[type] || VEH_PROFILE.sedan;
  // ---- 车身：下车身挤压 + 倒角；座舱单独放样（车顶比腰线窄，有 A/B/C 柱和倾斜的前后挡）----
  const lowPts = [
    [0.5, prof[9][1] + 0.02], [0.5, prof[1][1] - 0.03], [0.46, prof[2][1] - 0.01], [prof[3][0], prof[3][1]],
    [prof[7][0], prof[7][1]], [prof[8][0], prof[8][1]], [-0.5, prof[9][1] + 0.02]
  ];
  const shape = new THREE.Shape();
  lowPts.forEach((p, i) => { const X = p[0] * L, Y = p[1]; if (i) shape.lineTo(X, Y); else shape.moveTo(X, Y); });
  shape.closePath();
  const bw = Wd - 0.2;
  const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: bw, bevelEnabled: true, bevelThickness: 0.055, bevelSize: 0.05, bevelSegments: 3, curveSegments: 3 });
  bodyGeo.translate(0, 0, -bw / 2);
  bodyGeo.rotateY(Math.PI / 2);
  bodyGeo.userData.keep = true;

  // 座舱 8 个角点
  const cabBaseF = -prof[3][0] * L, cabBaseR = -prof[7][0] * L;
  const cabTopF = -prof[4][0] * L, cabTopR = -prof[6][0] * L;
  const zWS0 = cabBaseF, zWS1 = cabTopF, zRW0 = cabTopR, zRW1 = cabBaseR; // 挡风/后窗基准位置（供后视镜、雨刮、内饰复用）
  const cabYB = prof[3][1] + 0.015, cabYT = Math.max(prof[4][1], prof[5][1], prof[6][1]) + 0.01;
  const cabWB = Wd / 2 - 0.115, cabWT = Wd / 2 - 0.285;
  const BFL = [-cabWB, cabYB, cabBaseF], BFR = [cabWB, cabYB, cabBaseF];
  const BRL = [-cabWB, cabYB, cabBaseR], BRR = [cabWB, cabYB, cabBaseR];
  const TFL = [-cabWT, cabYT, cabTopF], TFR = [cabWT, cabYT, cabTopF];
  const TRL = [-cabWT, cabYT, cabTopR], TRR = [cabWT, cabYT, cabTopR];
  const quadGeo = (a, b, c, d) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]], 3));
    g.computeVertexNormals(); return g;
  };
  const cabParts = [];
  const pushQ = (arr, a, b, c, d) => arr.push({ geo: quadGeo(a, b, c, d), matrix: new THREE.Matrix4() });
  pushQ(cabParts, BFL, TFL, TFR, BFR);   // 前挡
  pushQ(cabParts, BRR, TRR, TRL, BRL);   // 后挡
  pushQ(cabParts, TFL, TRL, TRR, TFR);   // 车顶（法线朝上）
  pushQ(cabParts, BFR, TFR, TRR, BRR);   // 右侧
  pushQ(cabParts, BFL, BRL, TRL, TFL);   // 左侧
  const cabinGeo = mergeGeos(cabParts);
  cabinGeo.userData.keep = true;
  cabParts.forEach((p) => p.geo.dispose());

  const frame = [], chrome = [], glass = [], hl = [], tl = [], amber = [], interior = [];
  const D = (bw_, bh_, bd_, x_, y_, z_, rx_, ry_, rz_) => frame.push({ geo: new THREE.BoxGeometry(bw_, bh_, bd_), matrix: mat4(x_, y_, z_, rx_, ry_, rz_) });
  const C = (bw_, bh_, bd_, x_, y_, z_, rx_, ry_, rz_) => chrome.push({ geo: new THREE.BoxGeometry(bw_, bh_, bd_), matrix: mat4(x_, y_, z_, rx_, ry_, rz_) });
  const HI = (bw_, bh_, bd_, x_, y_, z_, rx_, ry_, rz_, col) => interior.push({ geo: new THREE.BoxGeometry(bw_, bh_, bd_), matrix: mat4(x_, y_, z_, rx_, ry_, rz_), color: col });

  // 贴在座舱面上的玻璃（留出车柱，稍微外凸一点避免闪面）
  const facePatch = (bl, br, tr, tl, u0, u1, v0, v1, off) => {
    const P2 = (u, v) => {
      const bx = bl[0] + (br[0] - bl[0]) * u, bz = bl[2] + (br[2] - bl[2]) * u;
      const tx = tl[0] + (tr[0] - tl[0]) * u, tz = tl[2] + (tr[2] - tl[2]) * u;
      return [bx + (tx - bx) * v, bl[1] + (tl[1] - bl[1]) * v, bz + (tz - bz) * v];
    };
    const a = P2(u0, v0), b = P2(u1, v0), c = P2(u1, v1), d = P2(u0, v1);
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    let nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
    const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    const cx = (a[0] + b[0] + c[0] + d[0]) / 4, cy = (a[1] + b[1] + c[1] + d[1]) / 4 - cabYB, cz = (a[2] + b[2] + c[2] + d[2]) / 4 - (cabBaseF + cabBaseR) / 2;
    if (nx * cx + ny * cy + nz * cz < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const S2 = (p) => [p[0] + nx * off, p[1] + ny * off, p[2] + nz * off];
    glass.push({ geo: quadGeo(S2(a), S2(b), S2(c), S2(d)), matrix: new THREE.Matrix4() });
  };
  // 前挡（留出左右 A 柱和上沿）
  facePatch(BFL, BFR, TFR, TFL, 0.075, 0.925, 0.07, 0.95, 0.012);
  // 后窗
  facePatch(BRL, BRR, TRR, TRL, 0.11, 0.89, type === 'van' || type === 'hatch' || type === 'pickup' ? 0.16 : 0.12, 0.93, 0.012);
  // 侧窗：前门窗 + 后门窗，中间留 B 柱（更靠后的 C 柱留白）
  for (const [bl2, br2, tr2, tl2] of [[BFL, BRL, TRL, TFL], [BFR, BRR, TRR, TFR]]) {
    facePatch(bl2, br2, tr2, tl2, 0.085, 0.45, 0.12, 0.92, 0.012);
    facePatch(bl2, br2, tr2, tl2, 0.51, 0.9, 0.12, 0.92, 0.012);
  }
  // 腰线亮条（窗下沿）
  for (const sx of [-1, 1]) {
    C(0.024, 0.03, Math.abs(cabBaseR - cabBaseF) * 0.97, sx * (Wd / 2 - 0.072), cabYB - 0.025, (cabBaseF + cabBaseR) / 2);
  }
  // ---- 后视镜（带支臂和镜片）----
  for (const sx of [-1, 1]) {
    D(0.16, 0.045, 0.06, sx * (Wd / 2 + 0.03), prof[3][1] + 0.25, zWS1 - 0.08);
    D(0.2, 0.11, 0.1, sx * (Wd / 2 + 0.13), prof[3][1] + 0.27, zWS1 - 0.08);
    C(0.02, 0.085, 0.08, sx * (Wd / 2 + 0.235), prof[3][1] + 0.27, zWS1 - 0.08);
  }
  // ---- 前脸：保险杠、进气格栅、下唇、雾灯 ----
  const bumpY = wy + 0.16;
  D(Wd + 0.03, 0.22, 0.14, 0, bumpY, -(L / 2 - 0.045));
  D(Wd * 0.54, 0.16, 0.06, 0, wy + 0.43, -(L / 2 - 0.085));
  for (let i = 0; i < 4; i++) C(Wd * 0.5, 0.02, 0.075, 0, wy + 0.365 + i * 0.042, -(L / 2 - 0.08));
  C(0.11, 0.06, 0.08, 0, wy + 0.45, -(L / 2 - 0.07));
  D(Wd * 0.62, 0.07, 0.05, 0, wy + 0.05, -(L / 2 - 0.03));
  // 后脸：保险杠、扩散器、排气
  D(Wd + 0.03, 0.24, 0.22, 0, bumpY, L / 2 + 0.06);
  D(Wd * 0.6, 0.08, 0.05, 0, wy + 0.03, L / 2 + 0.05);
  const exZ = L / 2 + 0.14, exY = wy * 0.6;
  for (const sx of type === 'sport' ? [-0.34, -0.22, 0.22, 0.34] : [-0.32, 0.32]) {
    const ex = new THREE.CylinderGeometry(0.042, 0.05, 0.16, 10); ex.rotateX(Math.PI / 2);
    chrome.push({ geo: ex, matrix: mat4(sx * Wd * 0.46, exY, exZ) });
    const exIn = new THREE.CylinderGeometry(0.03, 0.03, 0.02, 8); exIn.rotateX(Math.PI / 2);
    frame.push({ geo: exIn, matrix: mat4(sx * Wd * 0.46, exY, exZ + 0.07) });
  }
  // 大灯 / 日行灯 / 雾灯 / 尾灯 / 转向灯
  const hy = prof[1][1] - 0.065, ty = prof[8][1] + 0.04;
  for (const sx of [-1, 1]) {
    hl.push({ geo: new THREE.BoxGeometry(0.42, 0.14, 0.09), matrix: mat4(sx * Wd * 0.31, hy, -(L / 2 - 0.06)) });
    D(0.44, 0.032, 0.06, sx * Wd * 0.31, hy + 0.08, -(L / 2 - 0.065)); // 灯眉
    hl.push({ geo: new THREE.BoxGeometry(0.34, 0.026, 0.03), matrix: mat4(sx * Wd * 0.31, hy - 0.08, -(L / 2 - 0.05)) });
    hl.push({ geo: new THREE.BoxGeometry(0.14, 0.065, 0.04), matrix: mat4(sx * Wd * 0.37, wy + 0.12, -(L / 2 - 0.02)) });
    tl.push({ geo: new THREE.BoxGeometry(0.42, 0.14, 0.09), matrix: mat4(sx * Wd * 0.31, ty, L / 2 - 0.015) });
    amber.push({ geo: new THREE.BoxGeometry(0.09, 0.075, 0.09), matrix: mat4(sx * Wd * 0.45, ty, L / 2 - 0.02) });
    amber.push({ geo: new THREE.BoxGeometry(0.08, 0.07, 0.05), matrix: mat4(sx * Wd * 0.42, hy - 0.01, -(L / 2 - 0.005)) });
  }
  // 贯穿式尾灯条（轿车/跑车/SUV）
  if (type !== 'van' && type !== 'pickup') tl.push({ geo: new THREE.BoxGeometry(Wd * 0.34, 0.045, 0.06), matrix: mat4(0, ty + 0.01, L / 2 - 0.01) });
  // 车标 / 侧裙 / 门把手 / 轮拱 / 挡泥板
  for (const sx of [-1, 1]) {
    D(0.06, 0.1, L * 0.42, sx * (Wd / 2 - 0.085), wy + 0.0, 0.04);
    for (const hz of [0.12, 0.98 - L * 0.18]) C(0.032, 0.036, 0.19, sx * (Wd / 2 - 0.02), prof[3][1] + 0.13, hz);
    D(0.3, 0.16, 0.035, sx * (Wd / 2 - 0.11), wy * 0.64, -wz - wy * 0.86);
    D(0.3, 0.16, 0.035, sx * (Wd / 2 - 0.11), wy * 0.64, wz + wy * 0.86);
  }
  {
    const archG = new THREE.TorusGeometry(wy + 0.055, 0.05, 6, 14, Math.PI);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      frame.push({ geo: archG, matrix: mat4(sx * (Wd / 2 - 0.04), wy + 0.02, sz * wz, 0, Math.PI / 2, 0), shared: true });
    }
  }
  // 雨刮器 / 车顶天线
  for (const sx of [-0.32, 0.28]) D(0.52, 0.018, 0.028, sx, prof[3][1] + 0.075, zWS0 - 0.015, 0.45, 0, sx > 0 ? -0.28 : 0.28);
  {
    const ant = new THREE.CylinderGeometry(0.006, 0.012, 0.3, 5);
    frame.push({ geo: ant, matrix: mat4(0, prof[5][1] + 0.15, L * 0.32, 0.3, 0, 0) });
  }
  // 车型专属件
  if (type === 'suv' || type === 'van') {
    const rz0 = (prof[4][0] + prof[6][0]) / -2 * L;
    for (const sx of [-0.58, 0.58]) {
      D(0.055, 0.06, Math.abs(cabTopR - cabTopF) * 0.86, sx, cabYT + 0.045, (cabTopF + cabTopR) / 2);
      for (const oz of [-Math.abs(cabTopR - cabTopF) * 0.34, Math.abs(cabTopR - cabTopF) * 0.34]) D(0.055, 0.08, 0.07, sx, cabYT + 0.0, (cabTopF + cabTopR) / 2 + oz);
    }
  }
  if (type === 'van') {
    for (const sx of [-1, 1]) D(0.03, 0.035, L * 0.3, sx * (Wd / 2 - 0.035), prof[3][1] + 0.24, L * 0.05);
    D(Wd * 0.72, 0.05, 0.06, 0, prof[7][1] + 0.05, L / 2 - 0.04);
  }
  if (type === 'hatch') {
    D(0.5, 0.02, 0.025, 0, prof[7][1] + 0.06, zRW1 + 0.04);
  }
  if (type === 'sport') {
    // 大尾翼 + 扩散器鳍片 + 引擎盖散热口
    D(Wd * 0.84, 0.04, 0.28, 0, prof[6][1] + 0.15, L * 0.42);
    for (const sx of [-1, 1]) {
      D(0.06, 0.14, 0.1, sx * Wd * 0.32, prof[6][1] + 0.07, L * 0.42);
      D(0.03, 0.1, 0.3, sx * Wd * 0.35, hy + 0.03, -(L / 2 - 0.55), 0.25, 0, 0);
    }
    for (const sx of [-0.3, -0.1, 0.1, 0.3]) D(0.035, 0.09, 0.22, sx, wy + 0.05, L / 2 + 0.02);
    C(Wd * 0.42, 0.02, 0.02, 0, prof[6][1] + 0.13, L * 0.42);
  }
  if (type === 'pickup') {
    D(Wd - 0.3, 0.055, L * 0.27, 0, prof[7][1] + 0.02, L * 0.37);
    for (const sx of [-1, 1]) D(0.09, 0.3, L * 0.29, sx * (Wd / 2 - 0.13), prof[8][1] + 0.16, L * 0.37);
    D(Wd - 0.3, 0.3, 0.09, 0, prof[8][1] + 0.16, L * 0.505);
    C(0.5, 0.035, 0.05, 0, prof[8][1] + 0.23, L * 0.555);
    D(Wd - 0.34, 0.06, 0.06, 0, prof[8][1] + 0.3, L * 0.25);
    for (const sx of [-1, 1]) {
      const bar = new THREE.CylinderGeometry(0.035, 0.035, 0.5, 6);
      frame.push({ geo: bar, matrix: mat4(sx * (Wd / 2 - 0.16), prof[8][1] + 0.5, L * 0.25) });
    }
  }
  if (type === 'police') {
    // 前防撞杠
    const pb = new THREE.CylinderGeometry(0.035, 0.035, Wd * 0.72, 8); pb.rotateZ(Math.PI / 2);
    chrome.push({ geo: pb, matrix: mat4(0, wy + 0.28, -(L / 2 + 0.2)) });
    for (const sx of [-1, 1]) C(0.045, 0.24, 0.045, sx * Wd * 0.28, wy + 0.26, -(L / 2 + 0.2));
  }
  // ---- 内饰：座椅、靠背、仪表台、方向盘、中控（高度按车顶收着来，不顶穿车顶）----
  const roofY = Math.min(prof[5][1], prof[6][1]) - 0.08;
  const cabZ = (zWS1 + 0.35 + zRW0) / 2 + 0.1;
  const seatBase = clamp(prof[3][1] - 0.2, 0.36, 0.68);
  const seatTop = Math.min(seatBase + 0.32, roofY - 0.12);
  const cushH = Math.max(0.12, seatTop - seatBase);
  for (const sx of [-0.42, 0.42]) {
    HI(0.5, cushH, 0.5, sx, (seatTop + seatBase) / 2, cabZ + 0.02, 0, 0, 0, 0x23272d);
    const bh = clamp(roofY - seatTop - 0.04, 0.1, 0.36);
    HI(0.5, bh, 0.14, sx, seatTop + bh / 2 - 0.02, cabZ + 0.26, 0.12, 0, 0, 0x2c3138);
  }
  if (type !== 'sport' && type !== 'pickup') {
    HI(Wd - 0.56, cushH, 0.46, 0, (seatTop + seatBase) / 2, cabZ + 0.92, 0, 0, 0, 0x23272d);
    if (roofY - seatTop > 0.34) {
      const bh2 = clamp(roofY - seatTop - 0.4, 0.08, 0.3);
      HI(Wd - 0.56, bh2, 0.12, 0, roofY - bh2 / 2 - 0.06, cabZ + 1.08, 0.1, 0, 0, 0x2c3138);
    }
  }
  HI(Wd - 0.36, 0.2, 0.3, 0, Math.min(prof[3][1] + 0.14, roofY - 0.16), zWS1 + 0.22, 0, 0, 0, 0x1b1e22);
  HI(0.28, 0.3, 0.46, 0, seatBase + 0.14, cabZ - 0.3, 0, 0, 0, 0x1b1e22);
  {
    const swy = Math.min(seatBase + 0.3, roofY - 0.12);
    const swz = zWS1 + 0.44;
    const sw = new THREE.TorusGeometry(0.14, 0.022, 6, 14);
    interior.push({ geo: sw, matrix: mat4(-0.42, swy, swz, 1.25, 0, 0), color: 0x15181c });
    const swc = new THREE.CylinderGeometry(0.038, 0.038, 0.03, 8);
    interior.push({ geo: swc, matrix: mat4(-0.42, swy, swz, 1.25, 0, 0), color: 0x9aa1a8 });
  }
  // ---- 车牌（前后各一块）----
  {
    const pl1 = new THREE.PlaneGeometry(0.46, 0.14); pl1.rotateY(Math.PI); pl1.translate(0, bumpY + 0.02, -(L / 2 + 0.176));
    const pl2 = new THREE.PlaneGeometry(0.46, 0.14); pl2.translate(0, bumpY + 0.02, L / 2 + 0.176);
    const pg = mergeGeos([{ geo: pl1, matrix: new THREE.Matrix4() }, { geo: pl2, matrix: new THREE.Matrix4() }]);
    pl1.dispose(); pl2.dispose();
    pg.userData.keep = true;
    var plateGeo = pg;
  }
  // 警车涂装贴片
  let decalGeo = null;
  if (type === 'police') {
    const dp = [];
    for (const sx of [-1, 1]) {
      const pl = new THREE.PlaneGeometry(2.0, 0.42);
      dp.push({ geo: pl, matrix: mat4(sx * (Wd / 2 + 0.058), 0.78, 0.1, 0, sx * Math.PI / 2, 0) });
    }
    decalGeo = mergeGeos(dp); dp.forEach((p) => p.geo.dispose());
    decalGeo.userData.keep = true;
  }
  const mk = (arr, colored) => {
    if (!arr.length) return null;
    const g = colored ? mergeGeosColored(arr) : mergeGeos(arr);
    g.userData.keep = true;
    arr.forEach((p) => { if (!p.shared) p.geo.dispose(); });
    return g;
  };
  const wheelGeo = wheelGeoFor(wy);
  const wheelPos = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) wheelPos.push([sx * (Wd / 2 - 0.13), wy, sz * wz]);
  return {
    bodyGeo, cabinGeo, frameGeo: mk(frame), chromeGeo: mk(chrome), glassGeo: mk(glass),
    hlGeo: mk(hl), tlGeo: mk(tl), amberGeo: mk(amber), interiorGeo: mk(interior, true),
    plateGeo, decalGeo, wheelGeo, wheelPos, dims: { L, Wd, wy, wz }
  };
}
function makeVehicle(type, color, cop) {
  const cfg = VEH_TYPES[type] || VEH_TYPES.sedan;
  const M = vehMats();
  let K = VEH_CACHE[type];
  if (!K) { K = buildVehicleGeo(type); VEH_CACHE[type] = K; }
  const g = new THREE.Group();
  const paint = paintFor(cop ? 0xf1f3f5 : color);
  const body = new THREE.Mesh(K.bodyGeo, paint);
  body.castShadow = true; body.receiveShadow = true; g.add(body);
  const cabin = new THREE.Mesh(K.cabinGeo, paint);
  cabin.castShadow = true; cabin.receiveShadow = true; g.add(cabin);
  const add = (geo, mat, cast) => { if (!geo) return null; const m = new THREE.Mesh(geo, mat); if (cast) m.castShadow = true; g.add(m); return m; };
  add(K.frameGeo, MAT.matFrameDark, true);
  add(K.chromeGeo, MAT.matRim, false);
  add(K.glassGeo, MAT.carGlass, false);
  add(K.interiorGeo, M.vInterior, false);
  add(K.hlGeo, M.vHead, false);
  const tlM = M.vTail.clone();
  add(K.tlGeo, tlM, false);
  add(K.amberGeo, M.vAmber, false);
  add(K.plateGeo, M.vPlate, false);
  if (cop && K.decalGeo) add(K.decalGeo, M.vPolice, false);
  const wheels = [];
  for (let i = 0; i < 4; i++) {
    const w = new THREE.Group();
    const tm = new THREE.Mesh(K.wheelGeo, M.vWheel); tm.castShadow = true;
    w.add(tm);
    w.position.set(K.wheelPos[i][0], K.wheelPos[i][1], K.wheelPos[i][2]);
    g.add(w); wheels.push(w);
  }
  if (cop || type === 'police') {
    const prof = VEH_PROFILE.police;
    const barY = prof[5][1] + 0.2;
    const bz = (prof[4][0] + prof[6][0]) / -2 * cfg.len;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.11, 0.32), MAT.matFrameDark);
    bar.position.set(0, barY, bz); g.add(bar);
    const redM = new THREE.MeshStandardMaterial({ color: 0xff4040, emissive: 0xff1010, emissiveIntensity: 1.4 });
    const blueM = new THREE.MeshStandardMaterial({ color: 0x3f6cff, emissive: 0x1a3cff, emissiveIntensity: 1.4 });
    const red = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.15, 0.34), redM);
    red.position.set(-0.33, barY + 0.12, bz); g.add(red);
    const blue = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.15, 0.34), blueM);
    blue.position.set(0.33, barY + 0.12, bz); g.add(blue);
    g.userData.lights = [red, blue];
  }
  g.userData.wheels = wheels;
  g.userData.vehicle = type;
  g.userData.tailMat = tlM;
  g.userData.bodyMat = paint;
  return g;
}
function makeCar(color, cop) { return makeVehicle(cop ? 'police' : 'sedan', color, cop); }

// 人物：圆润身形 + 五官 + 发型 + 各种穿搭；按「躯干/头/上臂/前臂/大腿/小腿」合并成 10 个顶点色网格，省 draw call
const _pedGeoCache = {};
// 圆角盒：木条、坐凳、扶手之类的小件都带弧度，不再是硬邦邦的方块
function rboxGeo(w, h, d, r) {
  r = Math.min(r == null ? 0.06 : r, w / 2 - 0.002, h / 2 - 0.002, d / 2 - 0.002);
  const x0 = -w / 2, x1 = w / 2, y0 = -h / 2, y1 = h / 2;
  const sh = new THREE.Shape();
  sh.moveTo(x0 + r, y0); sh.lineTo(x1 - r, y0); sh.quadraticCurveTo(x1, y0, x1, y0 + r);
  sh.lineTo(x1, y1 - r); sh.quadraticCurveTo(x1, y1, x1 - r, y1);
  sh.lineTo(x0 + r, y1); sh.quadraticCurveTo(x0, y1, x0, y1 - r);
  sh.lineTo(x0, y0 + r); sh.quadraticCurveTo(x0, y0, x0 + r, y0);
  const g = new THREE.ExtrudeGeometry(sh, { depth: Math.max(0.01, d - r * 2), bevelEnabled: true, bevelThickness: r, bevelSize: r * 0.9, bevelSegments: 2, curveSegments: 4 });
  g.translate(0, 0, -(d - r * 2) / 2);
  g.computeVertexNormals();
  return g;
}
function _pedShared(key, make) {
  if (!_pedGeoCache[key]) { const g = make(); g.userData.keep = true; _pedGeoCache[key] = g; }
  return _pedGeoCache[key];
}
function _pedPart(list, geo, col, x, y, z, rx, ry, rz, sx, sy, sz) {
  list.push({ geo, color: col, matrix: new THREE.Matrix4().compose(
    new THREE.Vector3(x || 0, y || 0, z || 0),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)),
    new THREE.Vector3(sx || 1, sy || 1, sz || 1)) });
}
function _pedMesh(parts, cast) {
  if (!parts.length) return null;
  const g = mergeGeosColored(parts);
  parts.forEach((p) => { if (!p.shared) p.geo.dispose(); });
  const m = new THREE.Mesh(g, MAT.pedVC);
  if (cast) m.castShadow = true;
  return m;
}
function makePed(color, opts) {
  opts = opts || {};
  if (!MAT.pedVC) MAT.pedVC = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0.02, vertexColors: true });
  const simple = !!opts.simple;
  const seed = opts.seed != null ? opts.seed : Math.floor(Math.random() * 1e6);
  const rnd = rng(seed + 7);
  const seg = simple ? 6 : 8;
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const CB = new THREE.Color(color);
  const shirt = CB.getHex(), shirtD = CB.clone().multiplyScalar(0.72).getHex();
  const pants = opts.pants != null ? opts.pants : pick([0x2c3540, 0x39424f, 0x4a5a6a, 0x2f3b33, 0x54504a, 0x394a63, 0x6b6558]);
  const skin = opts.skinColor || pick([0xe8c9a8, 0xdfb690, 0xf0d4b8, 0xcf9d78, 0xe4be9c]);
  const shoe = pick([0xe8e4da, 0x2a2e34, 0xbf4a3c, 0x44618a, 0xd8d2c4, 0x3f7a5c]);
  const hair = opts.hairColor || pick([0x231c18, 0x1b1613, 0x3a2a1e, 0x2c2420, 0x14100e, 0x5a4030]);
  const dark = 0x1d2126, white = 0xf2f0ea;
  const style = opts.style || pick(['tee', 'tee', 'hoodie', 'jacket', 'shirt']);
  const longSleeve = style === 'hoodie' || style === 'jacket' || style === 'shirt' || rnd() < 0.3;
  const isSkirt = !simple && (opts.skirt || rnd() < 0.15);
  const shorts = !isSkirt && rnd() < 0.2;
  const height = (0.94 + rnd() * 0.12) * (opts.scale || 1);
  const build = 0.93 + rnd() * 0.13;
  const g = new THREE.Group();
  const front = -0.145 * build;

  // ---- 躯干（含腰、胸、肩、衣领、口袋、挂绳、背包、裙子、脖子）----
  const TP = [];
  _pedPart(TP, new THREE.CylinderGeometry(0.195 * build, 0.175 * build, 0.26, seg + 2), shirt, 0, 1.0, 0, 0, 0, 0, 1, 1, 0.64);
  _pedPart(TP, new THREE.CylinderGeometry(0.25 * build, 0.2 * build, 0.38, seg + 2), shirt, 0, 1.27, 0, 0, 0, 0, 1, 1, 0.64);
  _pedPart(TP, new THREE.SphereGeometry(0.235 * build, seg + 2, 5, 0, TAU, 0, Math.PI * 0.5), shirt, 0, 1.4, 0, 0, 0, 0, 1.06, 0.5, 0.68);
  _pedPart(TP, new THREE.CylinderGeometry(0.058, 0.07, 0.14, seg), skin, 0, 1.47, 0);
  if (!simple) {
    if (style === 'hoodie') {
      _pedPart(TP, new THREE.SphereGeometry(0.2, 8, 5, 0, TAU, 0, Math.PI * 0.62), shirtD, 0, 1.43, 0.1, 0, 0, 0, 1.05, 0.7, 0.8);
      _pedPart(TP, new THREE.BoxGeometry(0.3, 0.13, 0.03), shirtD, 0, 1.06, front + 0.012);
      for (const sx of [-0.05, 0.05]) _pedPart(TP, new THREE.CylinderGeometry(0.008, 0.008, 0.22, 4), white, sx, 1.3, front - 0.02);
    } else if (style === 'jacket') {
      _pedPart(TP, new THREE.BoxGeometry(0.028, 0.5, 0.02), 0xc9ccd0, 0, 1.2, front - 0.005);
      for (const sx of [-1, 1]) _pedPart(TP, new THREE.BoxGeometry(0.1, 0.16, 0.03), shirtD, sx * 0.075, 1.37, front - 0.008, 0, 0, sx * 0.3);
      _pedPart(TP, new THREE.CylinderGeometry(0.185 * build, 0.185 * build, 0.06, seg + 2), shirtD, 0, 0.94, 0, 0, 0, 0, 1, 1, 0.64);
    } else if (style === 'shirt') {
      for (const sx of [-1, 1]) _pedPart(TP, new THREE.BoxGeometry(0.1, 0.075, 0.03), shirt, sx * 0.06, 1.405, front - 0.01, 0, 0, sx * -0.5);
      for (let i = 0; i < 4; i++) _pedPart(TP, new THREE.SphereGeometry(0.012, 4, 4), dark, 0, 1.33 - i * 0.09, front - 0.012);
    } else {
      _pedPart(TP, new THREE.TorusGeometry(0.1, 0.024, 5, 10), shirtD, 0, 1.43, 0, Math.PI / 2, 0, 0, 1, 0.75, 1);
      if (rnd() < 0.5) _pedPart(TP, new THREE.BoxGeometry(0.16, 0.12, 0.012), shirtD, 0, 1.24, front - 0.004);
    }
    if (rnd() < 0.45) {
      _pedPart(TP, new THREE.BoxGeometry(0.012, 0.24, 0.012), 0x244a7a, 0, 1.28, front - 0.02);
      _pedPart(TP, new THREE.BoxGeometry(0.075, 0.105, 0.012), white, 0, 1.11, front - 0.03);
    }
  }
  if (isSkirt) {
    _pedPart(TP, new THREE.CylinderGeometry(0.2 * build, 0.33 * build, 0.42, seg + 2, 1, true), opts.skirtColor || pants, 0, 0.84, 0, 0, 0, 0, 1, 1, 0.78);
  }
  // 背包
  if (opts.pack !== false && rnd() < 0.78) {
    const pc = opts.packColor || pick([0x3b4a5a, 0x5a3b3b, 0x3b5a4a, 0x55506a, 0x2c3a4a, 0x7a6a4a]);
    const pcd = new THREE.Color(pc).multiplyScalar(0.78).getHex();
    _pedPart(TP, new THREE.SphereGeometry(0.24, seg, 6), pc, 0, 1.15, 0.24, 0, 0, 0, 0.82, 1.05, 0.55);
    _pedPart(TP, new THREE.BoxGeometry(0.24, 0.15, 0.07), pcd, 0, 1.04, 0.38);
    for (const sx of [-1, 1]) _pedPart(TP, new THREE.BoxGeometry(0.045, 0.42, 0.025), pc, sx * 0.135, 1.26, front - 0.025, -0.06, 0, 0);
  }
  const torsoMesh = _pedMesh(TP, true); g.add(torsoMesh);

  // ---- 头（脸、耳朵、五官、眼镜、耳机、发型）----
  const HP = [];
  _pedPart(HP, new THREE.SphereGeometry(0.185, simple ? 9 : 13, simple ? 7 : 10), skin, 0, 0, 0, 0, 0, 0, 0.93, 1.06, 0.97);
  if (!simple) {
    _pedPart(HP, new THREE.SphereGeometry(0.135, 9, 6), skin, 0, -0.085, -0.035, 0, 0, 0, 0.95, 0.8, 0.95);
    for (const sx of [-1, 1]) {
      _pedPart(HP, new THREE.SphereGeometry(0.036, 6, 5), skin, sx * 0.176, -0.005, 0.01, 0, 0, 0, 0.55, 1, 0.8);
      _pedPart(HP, new THREE.SphereGeometry(0.021, 6, 5), dark, sx * 0.066, 0.025, -0.166);
      _pedPart(HP, new THREE.BoxGeometry(0.062, 0.012, 0.016), hair, sx * 0.066, 0.075, -0.17, 0, 0, sx * -0.08);
    }
    _pedPart(HP, new THREE.ConeGeometry(0.024, 0.06, 5), skin, 0, -0.02, -0.185, -Math.PI / 2, 0, 0);
    _pedPart(HP, new THREE.BoxGeometry(0.058, 0.011, 0.02), 0xa9605a, 0, -0.082, -0.168);
    // 眼白、虹膜、高光、腮红、上扬嘴角：脸不再只有两个黑点
    const irisCol = pick([0x3a2a1e, 0x33475e, 0x3d5a3c, 0x573a28, 0x2b2b33]);
    for (const sx of [-1, 1]) {
      _pedPart(HP, new THREE.SphereGeometry(0.026, 6, 5), 0xf7f4ee, sx * 0.066, 0.026, -0.158, 0, 0, 0, 1, 0.84, 0.55);
      _pedPart(HP, new THREE.SphereGeometry(0.015, 5, 4), irisCol, sx * 0.064, 0.024, -0.174);
      _pedPart(HP, new THREE.SphereGeometry(0.0065, 4, 4), 0xffffff, sx * 0.059, 0.033, -0.183);
      if (rnd() < 0.42) _pedPart(HP, new THREE.SphereGeometry(0.03, 6, 4), 0xe79a8e, sx * 0.108, -0.052, -0.148, 0, 0, 0, 1, 0.55, 0.32);
      _pedPart(HP, new THREE.TorusGeometry(0.024, 0.006, 4, 8, Math.PI), 0xb05a54, sx * 0.034, -0.084, -0.171, 0.12, 0, sx * 0.22);
    }
    // 刘海与鬓角
    for (let k = 0; k < 4; k++) _pedPart(HP, new THREE.SphereGeometry(0.062, 6, 4), hair, (k - 1.5) * 0.07, 0.118 - Math.abs(k - 1.5) * 0.012, -0.152, 0.35, 0, (k - 1.5) * 0.2, 1.12, 0.62, 0.7);
    for (const sx of [-1, 1]) _pedPart(HP, new THREE.BoxGeometry(0.024, 0.1, 0.06), hair, sx * 0.168, 0.02, -0.06, 0, 0, sx * 0.12);
    if (rnd() < 0.22) {
      for (const sx of [-1, 1]) _pedPart(HP, new THREE.TorusGeometry(0.052, 0.009, 4, 9), 0x22262b, sx * 0.068, 0.025, -0.182);
      _pedPart(HP, new THREE.BoxGeometry(0.04, 0.012, 0.012), 0x22262b, 0, 0.03, -0.185);
    }
    if (rnd() < 0.14) {
      _pedPart(HP, new THREE.TorusGeometry(0.195, 0.018, 4, 12, Math.PI), dark, 0, 0.02, 0, 0, Math.PI / 2, 0);
      for (const sx of [-1, 1]) _pedPart(HP, new THREE.CylinderGeometry(0.06, 0.06, 0.045, 8), dark, sx * 0.195, -0.01, 0.01, 0, 0, Math.PI / 2);
    }
  }
  // 发型
  const hairStyle = opts.hair || pick(['short', 'short', 'long', 'pony', 'cap', 'bun', 'beanie']);
  _pedPart(HP, new THREE.SphereGeometry(0.198, simple ? 9 : 12, simple ? 6 : 8, 0, TAU, 0, Math.PI * 0.56), hair, 0, 0.02, 0.012, -0.14, 0, 0, 0.96, 1.05, 1.0);
  if (hairStyle === 'long') {
    _pedPart(HP, new THREE.CylinderGeometry(0.16, 0.19, 0.42, 8, 1, false, -Math.PI * 0.62, Math.PI * 1.24), hair, 0, -0.17, 0.075, 0, 0, 0, 1, 1, 0.72);
    for (const sx of [-1, 1]) _pedPart(HP, new THREE.BoxGeometry(0.07, 0.34, 0.12), hair, sx * 0.165, -0.12, -0.02);
  } else if (hairStyle === 'pony') {
    _pedPart(HP, new THREE.CylinderGeometry(0.062, 0.035, 0.34, 6), hair, 0, -0.06, 0.24, 0.42, 0, 0);
    _pedPart(HP, new THREE.TorusGeometry(0.055, 0.018, 4, 8), pick([0xc23a2e, 0xe8bf7a, 0x2f5fa8, 0x3f8a5a]), 0, 0.06, 0.19, 0.3, 0, 0);
  } else if (hairStyle === 'bun') {
    _pedPart(HP, new THREE.SphereGeometry(0.075, 8, 6), hair, 0, 0.14, 0.15);
  } else if (hairStyle === 'cap') {
    const cc = opts.capColor || pick([0xa8322a, 0x26436b, 0xe8e4da, 0x1f4a3a]);
    _pedPart(HP, new THREE.SphereGeometry(0.206, 11, 7, 0, TAU, 0, Math.PI * 0.44), cc, 0, 0.035, 0, 0, 0, 0, 0.97, 1.0, 1.02);
    _pedPart(HP, new THREE.CylinderGeometry(0.16, 0.18, 0.022, 12, 1, false, 0, Math.PI), cc, 0, 0.045, -0.19, 0.06, 0, 0, 1, 1, 1.35);
    _pedPart(HP, new THREE.SphereGeometry(0.028, 6, 4), cc, 0, 0.225, 0);
  } else if (hairStyle === 'beanie') {
    const bc = pick([0xb5523c, 0x3c6e9c, 0x4f8a63, 0xd8c76b, 0x55506a]);
    _pedPart(HP, new THREE.SphereGeometry(0.204, 11, 7, 0, TAU, 0, Math.PI * 0.5), bc, 0, 0.04, 0);
    _pedPart(HP, new THREE.TorusGeometry(0.185, 0.03, 5, 12), bc, 0, 0.02, 0, Math.PI / 2, 0, 0);
  } else {
    _pedPart(HP, new THREE.BoxGeometry(0.26, 0.07, 0.06), hair, 0, 0.12, -0.145, 0.25, 0, 0);
  }
  const headG = new THREE.Group(); headG.position.y = 1.635;
  headG.add(_pedMesh(HP, true)); g.add(headG);

  // ---- 四肢：每段一块网格 ----
  const mkLeg = (sx) => {
    const leg = new THREE.Group(); leg.position.set(sx * 0.105 * build, 0.9, 0);
    const thighCol = shorts ? skin : pants;
    const TP2 = [_pedPartInfo(new THREE.CylinderGeometry(0.088 * build, 0.076 * build, 0.45, seg), thighCol, 0, -0.225, 0, 0, 0, 0, 1, 1, 1.06)];
    if (shorts) TP2.push(_pedPartInfo(new THREE.CylinderGeometry(0.098 * build, 0.094 * build, 0.2, seg), pants, 0, -0.12, 0, 0, 0, 0, 1, 1, 1.06));
    leg.add(_pedMesh(TP2, true));
    const shin = new THREE.Group(); shin.position.y = -0.45; leg.add(shin);
    const SP = [];
    _pedPart(SP, new THREE.CylinderGeometry(0.074 * build, 0.058 * build, 0.4, seg), shorts ? skin : pants, 0, -0.2, 0, 0, 0, 0, 1, 1, 1.08);
    if (!shorts && !isSkirt) _pedPart(SP, new THREE.CylinderGeometry(0.064 * build, 0.064 * build, 0.05, seg), shirtD, 0, -0.37, 0);
    _pedPart(SP, new THREE.BoxGeometry(0.17, 0.095, 0.29), shoe, 0, -0.405, -0.055);
    _pedPart(SP, new THREE.SphereGeometry(0.082, seg, 5), shoe, 0, -0.405, -0.175, 0, 0, 0, 1.0, 0.58, 0.9);
    _pedPart(SP, new THREE.BoxGeometry(0.18, 0.032, 0.31), white, 0, -0.455, -0.06);
    shin.add(_pedMesh(SP, true));
    return { leg, shin };
  };
  function _pedPartInfo(geo, col, x, y, z, rx, ry, rz, sx, sy, sz) {
    return { geo, color: col, matrix: new THREE.Matrix4().compose(new THREE.Vector3(x || 0, y || 0, z || 0),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)), new THREE.Vector3(sx || 1, sy || 1, sz || 1)) };
  }
  const legs = new THREE.Group(); g.add(legs);
  const LL = mkLeg(-1), LR = mkLeg(1);
  legs.add(LL.leg); legs.add(LR.leg);

  const mkArm = (sx) => {
    const arm = new THREE.Group(); arm.position.set(sx * (0.27 * build + 0.02), 1.37, 0);
    const UP = [];
    _pedPart(UP, new THREE.CylinderGeometry(0.062, 0.052, 0.31, seg), shirt, 0, -0.155, 0);
    if (!longSleeve) _pedPart(UP, new THREE.CylinderGeometry(0.066, 0.066, 0.06, seg), shirtD, 0, -0.24, 0);
    arm.add(_pedMesh(UP, true));
    const fore = new THREE.Group(); fore.position.y = -0.31; arm.add(fore);
    const FP = [];
    _pedPart(FP, new THREE.CylinderGeometry(0.05, 0.042, 0.28, seg), longSleeve ? shirt : skin, 0, -0.14, 0);
    if (longSleeve) _pedPart(FP, new THREE.CylinderGeometry(0.046, 0.046, 0.04, seg), shirtD, 0, -0.27, 0);
    _pedPart(FP, new THREE.SphereGeometry(0.055, seg, 5), skin, 0, -0.305, 0, 0, 0, 0, 0.82, 1.05, 1.12);
    fore.add(_pedMesh(FP, !simple));
    g.add(arm);
    return { arm, fore };
  };
  const AL = mkArm(-1), AR = mkArm(1);

  g.scale.setScalar(height);
  g.userData.body = {
    legL: LL.leg, legR: LR.leg, shinL: LL.shin, shinR: LR.shin, legs,
    armL: AL.arm, armR: AR.arm, forearmL: AL.fore, forearmR: AR.fore,
    headG, torso: torsoMesh
  };
  return g;
}
// 人物动作：走路（摆臂+屈膝+起伏）/ 站立呼吸 / 坐下 / 挥手 / 鼓掌 / 跳舞（联机表情用）
function posePed(ped, moving, phase, dt, act, emote) {
  const ud = ped.userData.body; if (!ud) return;
  const k = Math.min(1, dt * 9);
  const L = (o, key, v) => { o[key] = lerp(o[key], v, k); };
  const sit = act === 'sit' || act === 'sleep';
  if (emote) {
    const t = phase;
    L(ud.armL, 'rotation.x', -0.2); L(ud.armR, 'rotation.x', -0.2);
    if (emote === 'wave') {
      ud.armR.rotation.z = lerp(ud.armR.rotation.z, -2.35, k);
      ud.armR.rotation.x = lerp(ud.armR.rotation.x, Math.PI - 0.15, k);
      ud.forearmR.rotation.z = Math.sin(t * 9) * 0.45; ud.forearmR.rotation.x = 0;
    } else if (emote === 'clap') {
      const c = Math.abs(Math.sin(t * 11));
      L(ud.armL, 'rotation.x', -1.05); L(ud.armR, 'rotation.x', -1.05);
      ud.armL.rotation.z = lerp(ud.armL.rotation.z, 0.55 - c * 0.45, k);
      ud.armR.rotation.z = lerp(ud.armR.rotation.z, -0.55 + c * 0.45, k);
      ud.forearmL.rotation.x = -0.7; ud.forearmR.rotation.x = -0.7;
    } else if (emote === 'dance') {
      const s = Math.sin(t * 5.2), s2 = Math.cos(t * 5.2);
      ped.rotation.z = s * 0.09;
      ped.position.y = Math.abs(s2) * 0.12;
      L(ud.armL, 'rotation.x', -1.6 + s * 0.7); L(ud.armR, 'rotation.x', -1.6 - s * 0.7);
      ud.armL.rotation.z = lerp(ud.armL.rotation.z, 0.9 + s2 * 0.3, k);
      ud.armR.rotation.z = lerp(ud.armR.rotation.z, -0.9 - s2 * 0.3, k);
      ud.forearmL.rotation.x = -0.5; ud.forearmR.rotation.x = -0.5;
      L(ud.legL, 'rotation.x', Math.max(0, s) * 0.35); L(ud.legR, 'rotation.x', Math.max(0, -s) * 0.35);
      ud.shinL.rotation.x = 0; ud.shinR.rotation.x = 0;
    } else if (emote === 'photo') {
      L(ud.armL, 'rotation.x', -1.45); L(ud.armR, 'rotation.x', -1.45);
      ud.armL.rotation.z = lerp(ud.armL.rotation.z, 0.35, k); ud.armR.rotation.z = lerp(ud.armR.rotation.z, -0.35, k);
      ud.forearmL.rotation.x = -0.9; ud.forearmR.rotation.x = -0.9;
      ud.headG.rotation.x = lerp(ud.headG.rotation.x, -0.08, k);
    } else if (emote === 'cheer') {
      L(ud.armL, 'rotation.x', -2.75); L(ud.armR, 'rotation.x', -2.75);
      ud.forearmL.rotation.x = -0.15; ud.forearmR.rotation.x = -0.15;
      ud.armL.rotation.z = 0.2 + Math.sin(t * 8) * 0.12; ud.armR.rotation.z = -0.2 - Math.sin(t * 8) * 0.12;
    }
    return;
  }
  if (sit) {
    L(ud.legL, 'rotation.x', -1.4); L(ud.legR, 'rotation.x', -1.4);
    L(ud.shinL, 'rotation.x', 1.3); L(ud.shinR, 'rotation.x', 1.3);
    L(ud.armL, 'rotation.x', -0.45); L(ud.armR, 'rotation.x', -0.45);
    L(ud.forearmL, 'rotation.x', -0.55); L(ud.forearmR, 'rotation.x', -0.55);
    ud.armL.rotation.z = lerp(ud.armL.rotation.z, 0.08, k); ud.armR.rotation.z = lerp(ud.armR.rotation.z, -0.08, k);
    ped.position.y = lerp(ped.position.y, -0.43, k); ped.rotation.z = 0;
    return;
  }
  if (moving) {
    const sw = Math.sin(phase) * 0.62;
    L(ud.legL, 'rotation.x', sw); L(ud.legR, 'rotation.x', -sw);
    L(ud.shinL, 'rotation.x', Math.max(0, -Math.cos(phase)) * 0.85);
    L(ud.shinR, 'rotation.x', Math.max(0, Math.cos(phase)) * 0.85);
    L(ud.armL, 'rotation.x', -sw * 0.72); L(ud.armR, 'rotation.x', sw * 0.72);
    ud.armL.rotation.z = lerp(ud.armL.rotation.z, 0.06, k); ud.armR.rotation.z = lerp(ud.armR.rotation.z, -0.06, k);
    L(ud.forearmL, 'rotation.x', -0.38 - Math.max(0, -sw) * 0.55);
    L(ud.forearmR, 'rotation.x', -0.38 - Math.max(0, sw) * 0.55);
    ped.position.y = Math.abs(Math.sin(phase)) * 0.034;
    ped.rotation.z = Math.sin(phase) * 0.02;
    ud.headG.rotation.x = lerp(ud.headG.rotation.x, 0.03, k);
    ud.headG.rotation.y = Math.sin(phase * 0.5) * 0.07;
    ud.headG.rotation.z = Math.sin(phase) * 0.025;
  } else {
    L(ud.legL, 'rotation.x', 0); L(ud.legR, 'rotation.x', 0);
    L(ud.shinL, 'rotation.x', 0); L(ud.shinR, 'rotation.x', 0);
    L(ud.armL, 'rotation.x', Math.sin(phase * 1.1) * 0.08); L(ud.armR, 'rotation.x', -Math.sin(phase * 1.1) * 0.08);
    ud.armL.rotation.z = lerp(ud.armL.rotation.z, 0.07, k); ud.armR.rotation.z = lerp(ud.armR.rotation.z, -0.07, k);
    L(ud.forearmL, 'rotation.x', -0.16); L(ud.forearmR, 'rotation.x', -0.16);
    ped.position.y = lerp(ped.position.y, Math.sin(phase * 1.4) * 0.008, k);
    ped.rotation.z = lerp(ped.rotation.z, 0, k);
    ud.headG.rotation.y = Math.sin(phase * 0.45) * 0.28;
    ud.headG.rotation.x = lerp(ud.headG.rotation.x, 0, k);
  }
}

// 共享单车 / 电瓶车：拆成「车架色」「深色件」「灯」几套几何，各自实例化渲染
const BIKE_COLORS = [0xf2c21b, 0x2f8fe0, 0x52c07a];
const EBIKE_COLORS = [0xe9e7e1, 0xc23a2e, 0x2f5fa8, 0x3f3f46, 0xd8b23a, 0x7fae6a];
function tubePart(parts, ax, ay, az, bx, by, bz, r) {
  const A = new THREE.Vector3(ax, ay, az), B = new THREE.Vector3(bx, by, bz);
  const dir = B.clone().sub(A), len = dir.length();
  const geo = new THREE.CylinderGeometry(r, r, len, 6);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  const m = new THREE.Matrix4().compose(A.clone().add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
  parts.push({ geo, matrix: m });
}
function makeBikePartGeo() {
  const frame = [], dark = [];
  // 车架：菱形管架
  tubePart(frame, 0, 0.32, 0.1, 0, 0.94, 0.28, 0.028);       // 立管
  tubePart(frame, 0, 0.94, 0.28, 0, 1.0, -0.36, 0.026);       // 上管
  tubePart(frame, 0, 0.32, 0.1, 0, 0.93, -0.38, 0.03);        // 下管
  tubePart(frame, 0, 1.0, -0.36, 0, 0.72, -0.46, 0.028);      // 头管
  tubePart(frame, 0, 1.0, -0.36, 0, 1.1, -0.42, 0.022);       // 把立
  tubePart(frame, -0.27, 1.1, -0.44, 0.27, 1.1, -0.44, 0.02); // 车把
  for (const sx of [-1, 1]) {
    tubePart(frame, 0, 0.94, 0.28, sx * 0.055, 0.34, 0.64, 0.016); // 后上叉
    tubePart(frame, 0, 0.32, 0.1, sx * 0.055, 0.34, 0.64, 0.018);  // 后下叉
    tubePart(frame, 0, 0.72, -0.46, sx * 0.06, 0.34, -0.62, 0.02);  // 前叉
  }
  // 车筐（网框）
  const basket = new THREE.BoxGeometry(0.34, 0.24, 0.26);
  frame.push({ geo: basket, matrix: mat4(0, 0.88, -0.68) });
  frame.push({ geo: new THREE.BoxGeometry(0.38, 0.03, 0.3), matrix: mat4(0, 1.005, -0.68) });
  // 挡泥板 + 后货架
  frame.push({ geo: new THREE.BoxGeometry(0.1, 0.025, 0.52), matrix: mat4(0, 0.7, -0.62, -0.1) });
  frame.push({ geo: new THREE.BoxGeometry(0.1, 0.025, 0.52), matrix: mat4(0, 0.7, 0.62, 0.1) });
  frame.push({ geo: new THREE.BoxGeometry(0.2, 0.03, 0.34), matrix: mat4(0, 0.7, 0.66) });
  // 深色件：轮胎、轮圈、辐条、座垫、握把、脚踏、链罩
  for (const sz of [-0.62, 0.62]) {
    const tire = new THREE.TorusGeometry(0.33, 0.045, 7, 18);
    dark.push({ geo: tire, matrix: mat4(0, 0.34, sz, 0, Math.PI / 2, 0) });
    const rim = new THREE.TorusGeometry(0.275, 0.018, 5, 16);
    dark.push({ geo: rim, matrix: mat4(0, 0.34, sz, 0, Math.PI / 2, 0) });
    for (let i = 0; i < 6; i++) {
      const sp = new THREE.BoxGeometry(0.014, 0.55, 0.014);
      dark.push({ geo: sp, matrix: mat4(0, 0.34, sz, i / 6 * Math.PI, 0, 0) });
    }
    const hub = new THREE.CylinderGeometry(0.04, 0.04, 0.12, 8); hub.rotateZ(Math.PI / 2);
    dark.push({ geo: hub, matrix: mat4(0, 0.34, sz) });
  }
  dark.push({ geo: new THREE.BoxGeometry(0.15, 0.06, 0.3), matrix: mat4(0, 1.0, 0.29) });
  dark.push({ geo: new THREE.BoxGeometry(0.11, 0.05, 0.14), matrix: mat4(0, 0.94, 0.29) });
  for (const sx of [-1, 1]) {
    const grip = new THREE.CylinderGeometry(0.032, 0.032, 0.11, 8); grip.rotateZ(Math.PI / 2);
    dark.push({ geo: grip, matrix: mat4(sx * 0.22, 1.1, -0.44) });
  }
  dark.push({ geo: new THREE.BoxGeometry(0.36, 0.035, 0.09), matrix: mat4(0, 0.3, 0.08) });
  dark.push({ geo: new THREE.BoxGeometry(0.045, 0.14, 0.52), matrix: mat4(0.13, 0.36, 0.36) });
  // 车铃、车灯
  frame.push({ geo: new THREE.SphereGeometry(0.045, 8, 6), matrix: mat4(0.16, 1.13, -0.44) });
  frame.push({ geo: new THREE.CylinderGeometry(0.07, 0.055, 0.12, 8), matrix: mat4(0, 0.8, -0.52, Math.PI / 2, 0, 0) });

  const mk = (parts) => { const g = mergeGeos(parts); parts.forEach((p) => p.geo.dispose()); return g; };
  return { frame: mk(frame), dark: mk(dark) };
}
function makeEbikePartGeo() {
  const body = [], dark = [], glow = [];
  // 车体（按实例色着色）
  body.push({ geo: new THREE.BoxGeometry(0.34, 0.08, 0.68), matrix: mat4(0, 0.3, 0.04) });                  // 踏板
  body.push({ geo: new THREE.BoxGeometry(0.42, 0.74, 0.1), matrix: mat4(0, 0.68, -0.33, -0.14) });          // 前挡板
  body.push({ geo: new THREE.BoxGeometry(0.36, 0.4, 0.2), matrix: mat4(0, 1.05, -0.4, 0.16) });              // 车头壳
  body.push({ geo: new THREE.BoxGeometry(0.05, 0.26, 0.56), matrix: mat4(0.185, 0.45, 0.08) });              // 侧裙
  body.push({ geo: new THREE.BoxGeometry(0.05, 0.26, 0.56), matrix: mat4(-0.185, 0.45, 0.08) });
  body.push({ geo: new THREE.BoxGeometry(0.3, 0.18, 0.56), matrix: mat4(0, 0.64, 0.2) });                    // 座下壳
  body.push({ geo: new THREE.BoxGeometry(0.42, 0.36, 0.36), matrix: mat4(0, 1.0, 0.62) });                   // 尾箱
  body.push({ geo: new THREE.BoxGeometry(0.44, 0.05, 0.38), matrix: mat4(0, 1.2, 0.62) });                   // 尾箱盖
  // 深色件
  dark.push({ geo: new THREE.BoxGeometry(0.33, 0.1, 0.52), matrix: mat4(0, 0.78, 0.15) });                   // 座垫
  dark.push({ geo: new THREE.BoxGeometry(0.3, 0.07, 0.3), matrix: mat4(0, 0.86, 0.5) });                     // 后座
  tubePart(dark, 0, 1.16, -0.42, 0, 1.44, -0.4, 0.03);                                                        // 把立管
  tubePart(dark, -0.3, 1.44, -0.4, 0.3, 1.44, -0.4, 0.024);                                                   // 车把
  for (const sx of [-1, 1]) {
    const grip = new THREE.CylinderGeometry(0.04, 0.04, 0.12, 8); grip.rotateZ(Math.PI / 2);
    dark.push({ geo: grip, matrix: mat4(sx * 0.26, 1.44, -0.4) });
    tubePart(dark, sx * 0.2, 1.46, -0.42, sx * 0.3, 1.64, -0.42, 0.012);
    dark.push({ geo: new THREE.BoxGeometry(0.11, 0.075, 0.035), matrix: mat4(sx * 0.32, 1.68, -0.42) });
    tubePart(dark, sx * 0.075, 0.72, -0.44, sx * 0.075, 0.3, -0.58, 0.024);                                   // 前叉
    tubePart(dark, sx * 0.08, 0.3, 0.1, sx * 0.08, 0.3, 0.56, 0.022);                                          // 后平叉
    const tire = new THREE.TorusGeometry(0.24, 0.06, 7, 16);
    const fz = sx < 0 ? 0 : 0;
    void fz;
  }
  for (const sz of [-0.58, 0.56]) {
    const tire = new THREE.TorusGeometry(0.235, 0.062, 7, 16);
    dark.push({ geo: tire, matrix: mat4(0, 0.3, sz, 0, Math.PI / 2, 0) });
    const hub = new THREE.CylinderGeometry(0.11, 0.11, 0.1, 10); hub.rotateZ(Math.PI / 2);
    dark.push({ geo: hub, matrix: mat4(0, 0.3, sz) });
    for (let i = 0; i < 4; i++) dark.push({ geo: new THREE.BoxGeometry(0.03, 0.38, 0.03), matrix: mat4(0, 0.3, sz, i / 4 * Math.PI, 0, 0) });
  }
  dark.push({ geo: new THREE.BoxGeometry(0.06, 0.34, 0.5), matrix: mat4(0.0, 0.62, 0.58, 0.28) });              // 后挡泥板
  dark.push({ geo: new THREE.BoxGeometry(0.2, 0.045, 0.16), matrix: mat4(0, 1.49, -0.38) });                  // 仪表
  tubePart(dark, 0.17, 0.34, 0.16, 0.26, 0.06, 0.3, 0.016);                                                   // 边撑
  // 灯
  glow.push({ geo: new THREE.BoxGeometry(0.2, 0.11, 0.05), matrix: mat4(0, 1.0, -0.5) });                     // 大灯
  glow.push({ geo: new THREE.BoxGeometry(0.13, 0.07, 0.04), matrix: mat4(0, 0.86, 0.815) });                   // 尾灯
  const mk = (parts) => { const g = mergeGeos(parts); parts.forEach((p) => p.geo.dispose()); return g; };
  return { body: mk(body), dark: mk(dark), glow: mk(glow) };
}

// 联机远端玩家：人物 + 一辆车（开车时显示）+ 名牌
function avatarPedOpts(look, name) {
  const o = { packColor: 0x4a3b2c, seed: hashStr(name || 'whut') % 9973, style: 'hoodie' };
  if (Array.isArray(look) && look.length === 4) {
    o.style = look[0] || 'hoodie'; o.pants = typeof look[2] === 'number' ? look[2] : 0x2c3540; o.hair = look[3] || 'short';
  }
  return o;
}
function makeAvatar(name, color, look) {
  const g = new THREE.Group();
  const ped = makePed(Array.isArray(look) && typeof look[1] === 'number' ? look[1] : color, avatarPedOpts(look, name));
  g.add(ped);
  const carM = makeCar(0xd8dde2, false);
  carM.visible = false; g.add(carM);
  // 名牌
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.font = 'bold 30px "PingFang SC","Microsoft YaHei",sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const tw = Math.min(236, ctx.measureText(name).width + 30);
  ctx.fillStyle = 'rgba(10,18,28,.62)';
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect((256 - tw) / 2, 12, tw, 40, 12); else ctx.rect((256 - tw) / 2, 12, tw, 40);
  ctx.fill();
  ctx.fillStyle = '#fff6e2';
  ctx.fillText(name, 128, 33, 224);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  tag.scale.set(2.6, 0.65, 1); tag.position.y = 2.25; g.add(tag);
  return { g, ped, car: carM, tag };
}

// ---------------- 地图绘制（地面贴图 / 小地图 / 大地图共用） ----------------
function paintMap(ctx, size, geo, roads) {
  const m = size / W.span;
  const m2p = (x, z) => [(x - W.minX) * m, (z - W.minZ) * m];
  ctx.fillStyle = '#5b774f'; ctx.fillRect(0, 0, size, size);
  if (size >= 600) {
    const r = rng(hashStr(W.key) + 3);
    for (let i = 0; i < 300; i++) {
      ctx.fillStyle = r() < 0.5 ? 'rgba(58,86,50,.30)' : 'rgba(118,144,86,.24)';
      const x = r() * size, y = r() * size, rr = (8 + r() * 26) * (size / 1024);
      ctx.beginPath(); ctx.arc(x, y, rr, 0, TAU); ctx.fill();
    }
  }
  ctx.beginPath();
  for (const ring of geo.outline) {
    ring.forEach((p, i) => { const q = m2p(p[0], p[1]); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); });
    ctx.closePath();
  }
  ctx.fillStyle = '#7d9a68'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.28)'; ctx.lineWidth = Math.max(1, 1.4 * m); ctx.stroke();
  // 草地细碎颗粒（近看别是一整块绿）
  if (size >= 1024) {
    ctx.save(); ctx.clip();
    const r3 = rng(hashStr(W.key) + 5);
    for (let i = 0; i < 1400; i++) {
      ctx.fillStyle = r3() < 0.5 ? 'rgba(44,72,38,.17)' : 'rgba(160,178,108,.15)';
      const x = r3() * size, y = r3() * size, w2 = 1 + r3() * 2.6;
      ctx.fillRect(x, y, w2, w2 * 2.4);
    }
    ctx.restore();
  }

  const TINT = {
    '教学科研区': 'rgba(226,220,200,.13)', '生活服务区': 'rgba(224,198,162,.12)',
    '文体活动区': 'rgba(214,162,134,.10)', '行政办公区': 'rgba(212,208,198,.13)', '科技孵化区': 'rgba(164,192,204,.12)'
  };
  for (const z of geo.zones) {
    ctx.beginPath();
    z.r.forEach((p, i) => { const q = m2p(p[0], p[1]); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); });
    ctx.closePath();
    ctx.fillStyle = TINT[z.t] || 'rgba(200,200,190,.2)'; ctx.fill();
  }
  if (size >= 512) paintPaths(ctx, size);

  for (const lm of geo.landmarks) {
    const q = m2p(lm.x, lm.z);
    if (lm.k === 'plaza') {
      const rr = 26 * m;
      ctx.fillStyle = '#d8d0bb'; ctx.beginPath(); ctx.arc(q[0], q[1], rr, 0, TAU); ctx.fill();
      // 广场铺装：同心圆 + 放射缝 + 砖面明暗
      ctx.save(); ctx.beginPath(); ctx.arc(q[0], q[1], rr, 0, TAU); ctx.clip();
      for (let k = 0; k < 18; k++) {
        const a = k / 18 * TAU;
        ctx.fillStyle = k % 2 ? 'rgba(255,250,238,.10)' : 'rgba(120,108,88,.07)';
        ctx.beginPath(); ctx.moveTo(q[0], q[1]); ctx.arc(q[0], q[1], rr, a, a + TAU / 18); ctx.closePath(); ctx.fill();
      }
      ctx.strokeStyle = 'rgba(148,136,114,.42)'; ctx.lineWidth = Math.max(1, 0.42 * m);
      for (let k = 3; k <= 25; k += 3.1) { ctx.beginPath(); ctx.arc(q[0], q[1], k * m, 0, TAU); ctx.stroke(); }
      for (let k = 0; k < 18; k++) { const a = k / 18 * TAU; ctx.beginPath(); ctx.moveTo(q[0] + Math.cos(a) * 6 * m, q[1] + Math.sin(a) * 6 * m); ctx.lineTo(q[0] + Math.cos(a) * rr, q[1] + Math.sin(a) * rr); ctx.stroke(); }
      ctx.restore();
      ctx.strokeStyle = '#b7ad97'; ctx.lineWidth = Math.max(1, 1.4 * m);
      ctx.beginPath(); ctx.arc(q[0], q[1], rr * 0.62, 0, TAU); ctx.stroke();
      ctx.beginPath(); ctx.arc(q[0], q[1], rr * 0.36, 0, TAU); ctx.stroke();
    } else if (lm.k === 'lake') {
      const rr = (lm.r || 60) * m;
      ctx.fillStyle = '#3c6f7d'; ctx.beginPath(); ctx.arc(q[0], q[1], rr, 0, TAU); ctx.fill();
      ctx.strokeStyle = '#ddd5c1'; ctx.lineWidth = Math.max(1, 2 * m);
      ctx.beginPath(); ctx.arc(q[0], q[1], rr, 0, TAU); ctx.stroke();
    } else if (lm.k === 'sport') {
      ctx.save(); ctx.translate(q[0], q[1]); ctx.scale(1, 0.64);
      ctx.fillStyle = '#b25340'; ctx.beginPath(); ctx.arc(0, 0, 58 * m, 0, TAU); ctx.fill();
      ctx.fillStyle = '#4e8a4f'; ctx.beginPath(); ctx.arc(0, 0, 42 * m, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = Math.max(1, 0.7 * m);
      for (const rr of [46, 51, 56]) { ctx.beginPath(); ctx.arc(0, 0, rr * m, 0, TAU); ctx.stroke(); }
      ctx.restore();
    }
  }

  ctx.lineCap = 'butt';
  for (const r of roads) {
    const a = m2p(r.x1, r.z1), b = m2p(r.x2, r.z2);
    // 人行道（道板砖色带）
    ctx.strokeStyle = '#b8b09e'; ctx.lineWidth = (r.w + 7.0) * m;
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,252,244,.16)'; ctx.lineWidth = (r.w + 6.0) * m;
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    // 路缘石
    ctx.strokeStyle = '#8f897c'; ctx.lineWidth = (r.w + 0.8) * m;
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    // 沥青路面
    ctx.strokeStyle = '#3b4046'; ctx.lineWidth = r.w * m;
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  }
  if (size >= 512) paintRoadMarks(ctx, size, roads);
  else {
    ctx.strokeStyle = 'rgba(235,228,204,.6)'; ctx.lineWidth = Math.max(1, 0.55 * m);
    for (const r of roads) {
      const a = m2p(r.x1, r.z1), b = m2p(r.x2, r.z2);
      ctx.setLineDash([5 * m, 6 * m]);
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    }
    ctx.setLineDash([]);
  }
}
// 路面标线：边线 / 双黄线 / 车道虚线 / 自行车道色带 / 斑马线 + 停止线 / 导向箭头（只画在地面贴图）
function paintRoadMarks(ctx, size, roads) {
  const m = size / W.span;
  const m2p = (x, z) => [(x - W.minX) * m, (z - W.minZ) * m];
  const line = (x0, y0, x1, y1, style, wM, dash) => {
    ctx.strokeStyle = style; ctx.lineWidth = Math.max(0.8, wM * m);
    ctx.setLineDash(dash ? dash.map((v) => v * m) : []);
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    ctx.setLineDash([]);
  };
  for (const r of roads) {
    const a = m2p(r.x1, r.z1), b = m2p(r.x2, r.z2);
    const dx = r.x2 - r.x1, dz = r.z2 - r.z1, L = Math.hypot(dx, dz);
    if (L < 34) continue;
    const ux = dx / L, uz = dz / L, nx = -uz, nz = ux; // nx,nz 为横向单位向量（世界坐标）
    const P = (off, t) => { // 沿路距离 t、横向偏移 off（米）对应的像素坐标
      const wx = r.x1 + ux * t + nx * off, wz = r.z1 + uz * t + nz * off;
      return m2p(wx, wz);
    };
    const thick = r.w >= 12;
    // 自行车道色带
    if (r.w >= 10.5) {
      for (const off of [-(r.w / 2 - 1.05), (r.w / 2 - 1.05)]) {
        const p0 = P(off, 1), p1 = P(off, L - 1);
        line(p0[0], p0[1], p1[0], p1[1], 'rgba(158,88,66,.34)', 1.5);
      }
    }
    // 路缘白边线
    for (const off of [-(r.w / 2 - 0.55), (r.w / 2 - 0.55)]) {
      const p0 = P(off, 0), p1 = P(off, L);
      line(p0[0], p0[1], p1[0], p1[1], 'rgba(232,230,222,.62)', 0.18);
    }
    // 中心线：主干道双黄实线，其余白虚线
    if (thick) {
      for (const off of [-0.24, 0.24]) { const p0 = P(off, 0), p1 = P(off, L); line(p0[0], p0[1], p1[0], p1[1], 'rgba(226,186,74,.85)', 0.17); }
      // 车道分隔虚线
      for (const off of [-(r.w / 4), (r.w / 4)]) {
        const p0 = P(off, 0), p1 = P(off, L);
        line(p0[0], p0[1], p1[0], p1[1], 'rgba(232,232,226,.62)', 0.15, [3, 4.6]);
      }
    } else {
      const p0 = P(0, 0), p1 = P(0, L);
      line(p0[0], p0[1], p1[0], p1[1], 'rgba(232,228,212,.66)', 0.16, [3.4, 4.4]);
    }
    // 导向箭头（每 ~72 米一个，双向各画）
    const nArrow = Math.floor(L / 72);
    for (let k = 0; k < nArrow; k++) {
      const t0 = 22 + k * 72;
      if (t0 > L - 16) break;
      for (const dir of [-1, 1]) {
        const laneOff = dir > 0 ? r.w / 4 : -r.w / 4;
        ctx.fillStyle = 'rgba(232,232,226,.66)';
        const head = P(laneOff, t0 + dir * 2.6), tail = P(laneOff, t0), wing1 = P(laneOff - 0.55, t0 + dir * 1.5), wing2 = P(laneOff + 0.55, t0 + dir * 1.5);
        ctx.beginPath(); ctx.moveTo(head[0], head[1]); ctx.lineTo(wing1[0], wing1[1]); ctx.lineTo(wing2[0], wing2[1]); ctx.closePath(); ctx.fill();
        const s0 = P(laneOff - 0.16, t0), s1 = P(laneOff + 0.16, t0), s2 = P(laneOff + 0.16, t0 + dir * 0.2), s3 = P(laneOff - 0.16, t0 + dir * 0.2);
        ctx.beginPath(); ctx.moveTo(s0[0], s0[1]); ctx.lineTo(s1[0], s1[1]); ctx.lineTo(s2[0], s2[1]); ctx.lineTo(s3[0], s3[1]); ctx.closePath(); ctx.fill();
      }
    }
    // 斑马线 + 停止线
    const n = Math.max(1, Math.floor(L / 88));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      if (t < 0.13 || t > 0.87) continue;
      const ct = t * L, half = 1.5;
      const stripes = clamp(Math.round(r.w / 1.5), 4, 12);
      ctx.fillStyle = 'rgba(240,238,230,.8)';
      for (let i = 0; i < stripes; i++) {
        const off = (i - (stripes - 0.5) / 2) * 1.32;
        const c0 = P(off - 0.34, ct - half), c1 = P(off + 0.34, ct + half);
        ctx.fillRect(Math.min(c0[0], c1[0]), Math.min(c0[1], c1[1]), Math.abs(c1[0] - c0[0]), Math.abs(c1[1] - c0[1]));
      }
      // 停止线：斑马线两侧各一条（只挡来车方向的两条车道）
      for (const dir of [-1, 1]) {
        ctx.fillStyle = 'rgba(240,238,230,.72)';
        const e0 = P(dir > 0 ? 0.5 : -r.w / 2 + 0.6, ct + dir * (half + 0.7));
        const e1 = P(dir > 0 ? r.w / 2 - 0.6 : -0.5, ct + dir * (half + 1.05));
        ctx.fillRect(Math.min(e0[0], e1[0]), Math.min(e0[1], e1[1]), Math.abs(e1[0] - e0[0]) + 0.7, Math.abs(e1[1] - e0[1]) + 0.7);
      }
    }
  }
}

// ---------------- 道路网络（校内网格 + 校外环路） ----------------
function makeRoads(geo) {
  const outline = geo.outline[0], bb = geo.bbox;
  const segs = [];
  const step = 200;
  function scan(vertical, fixed) {
    const lo = vertical ? bb[2] - 40 : bb[0] - 40;
    const hi = vertical ? bb[3] + 40 : bb[1] + 40;
    let start = null;
    for (let t = lo; t <= hi + 8; t += 8) {
      const x = vertical ? fixed : t, z = vertical ? t : fixed;
      const ok = t <= hi && inRing(outline, x, z);
      if (ok && start === null) start = t;
      if (!ok && start !== null) {
        const end = t - 8;
        if (end - start > 70) segs.push(vertical ? { x1: fixed, z1: start, x2: fixed, z2: end, w: 10 } : { x1: start, z1: fixed, x2: end, z2: fixed, w: 10 });
        start = null;
      }
    }
  }
  for (let i = -8; i <= 8; i++) {
    const x = W.cx + i * step;
    if (x > bb[0] + 30 && x < bb[1] - 30) scan(true, x);
    const z = W.cz + i * step;
    if (z > bb[2] + 30 && z < bb[3] - 30) scan(false, z);
  }
  let bestV = null, bestH = null;
  for (const s of segs) {
    const L = Math.hypot(s.x2 - s.x1, s.z2 - s.z1);
    if (s.x1 === s.x2) { if (!bestV || L > bestV.L) bestV = { s, L }; }
    else { if (!bestH || L > bestH.L) bestH = { s, L }; }
  }
  if (bestV) bestV.s.w = 15;
  if (bestH) bestH.s.w = 15;
  const pad = 122;
  const rx0 = bb[0] - pad, rx1 = bb[1] + pad, rz0 = bb[2] - pad, rz1 = bb[3] + pad;
  const ringW = 13;
  segs.push({ x1: rx0, z1: rz0, x2: rx0, z2: rz1, w: ringW, ring: true });
  segs.push({ x1: rx1, z1: rz0, x2: rx1, z2: rz1, w: ringW, ring: true });
  segs.push({ x1: rx0, z1: rz0, x2: rx1, z2: rz0, w: ringW, ring: true });
  segs.push({ x1: rx0, z1: rz1, x2: rx1, z2: rz1, w: ringW, ring: true });
  W.ringBox = { x0: rx0, x1: rx1, z0: rz0, z1: rz1 };
  // 广场范围内不通车：穿过广场的路段从广场两侧截断，雕塑/喷泉不再立在马路中间
  const plazaLm = geo.landmarks.find((l) => l.k === 'plaza');
  if (plazaLm) {
    const R = 31, keep = [];
    for (const sg of segs) {
      if (sg.ring) { keep.push(sg); continue; }
      const dx = sg.x2 - sg.x1, dz = sg.z2 - sg.z1, L = Math.hypot(dx, dz) || 1;
      const ux = dx / L, uz = dz / L;
      const t0 = Math.max(0, Math.min(L, (plazaLm.x - sg.x1) * ux + (plazaLm.z - sg.z1) * uz));
      const cx = sg.x1 + ux * t0, cz = sg.z1 + uz * t0;
      const d = Math.hypot(plazaLm.x - cx, plazaLm.z - cz);
      if (d > R) { keep.push(sg); continue; }
      const half = Math.sqrt(R * R - d * d);
      const a0 = t0 - half, a1 = t0 + half;
      if (a0 > 18) keep.push({ x1: sg.x1, z1: sg.z1, x2: sg.x1 + ux * a0, z2: sg.z1 + uz * a0, w: sg.w });
      if (L - a1 > 18) keep.push({ x1: sg.x1 + ux * a1, z1: sg.z1 + uz * a1, x2: sg.x2, z2: sg.z2, w: sg.w });
    }
    segs.length = 0; segs.push.apply(segs, keep);
  }
  return segs;
}

// ---------------- 世界清理 / 几何工具 ----------------
function clearWorld() {
  if (W && W.group) {
    W.group.traverse((o) => {
      if (o.geometry && !o.geometry.userData.keep) o.geometry.dispose();
      if (o.isSprite && o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); }
    });
    scene.remove(W.group);
  }
  W = null;
}
function mergeGeos(parts) {
  const pos = [], nor = [], uv = [], idx = [];
  let off = 0;
  const nm = new THREE.Matrix3(), v = new THREE.Vector3();
  for (const p of parts) {
    const g = p.geo, pa = g.attributes.position, na = g.attributes.normal, ua = g.attributes.uv;
    nm.getNormalMatrix(p.matrix);
    for (let i = 0; i < pa.count; i++) {
      v.fromBufferAttribute(pa, i).applyMatrix4(p.matrix); pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(na, i).applyMatrix3(nm).normalize(); nor.push(v.x, v.y, v.z);
      if (ua) uv.push(ua.getX(i), ua.getY(i)); else uv.push(0, 0);
    }
    const ia = g.index;
    if (ia) for (let i = 0; i < ia.count; i++) idx.push(ia.getX(i) + off);
    else for (let i = 0; i < pa.count; i++) idx.push(i + off);
    off += pa.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(idx);
  return out;
}

// ============================================================
// 楼：带门洞的墙 / 门 / 室内 / 二楼楼板 / 楼梯 / 家具
// ============================================================
const DOOR_W = 2.4, DOOR_H = 2.9, WALL_T = 0.5;
const FH = 3.3, SLAB = FH, CEIL = 7.25, STEP_UP = 0.55, WATER_Y = 0.14;

function facadeBoxGeo(w, h, d, cell) {
  cell = cell || 3.4;
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const wc = Math.max(1, Math.round(w / cell)), dc = Math.max(1, Math.round(d / cell)), rc = Math.max(1, Math.round(h / cell));
  const sizes = [[dc, rc], [dc, rc], [wc, 1], [wc, 1], [wc, rc], [wc, rc]];
  for (let f = 0; f < 6; f++) {
    const [cu, rv] = sizes[f];
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, uv.getX(i) * cu, uv.getY(i) * rv);
    }
  }
  uv.needsUpdate = true;
  return g;
}

// 室内墙面（朝内的单面，带门洞）
function innerShellGeo(w, d, h, side, dw, dh) {
  const P = [];
  const tri = (a, b, c) => P.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  const quad = (a, b, c, e) => { tri(a, b, c); tri(a, c, e); };
  const hw = w / 2, hd = d / 2;
  const backFull = () => quad([-hw, 0, -hd], [hw, 0, -hd], [hw, h, -hd], [-hw, h, -hd]);
  const backSeg = (xa, xb) => quad([xa, 0, -hd], [xb, 0, -hd], [xb, h, -hd], [xa, h, -hd]);
  const backTop = () => quad([-dw / 2, dh, -hd], [dw / 2, dh, -hd], [dw / 2, h, -hd], [-dw / 2, h, -hd]);
  const frontFull = () => quad([hw, 0, hd], [-hw, 0, hd], [-hw, h, hd], [hw, h, hd]);
  const frontSeg = (xa, xb) => quad([xb, 0, hd], [xa, 0, hd], [xa, h, hd], [xb, h, hd]);
  const frontTop = () => quad([dw / 2, dh, hd], [-dw / 2, dh, hd], [-dw / 2, h, hd], [dw / 2, h, hd]);
  const leftFull = () => quad([-hw, 0, hd], [-hw, 0, -hd], [-hw, h, -hd], [-hw, h, hd]);
  const leftSeg = (za, zb) => quad([-hw, 0, zb], [-hw, 0, za], [-hw, h, za], [-hw, h, zb]);
  const leftTop = () => quad([-hw, dh, dw / 2], [-hw, dh, -dw / 2], [-hw, h, -dw / 2], [-hw, h, dw / 2]);
  const rightFull = () => quad([hw, 0, -hd], [hw, 0, hd], [hw, h, hd], [hw, h, -hd]);
  const rightSeg = (za, zb) => quad([hw, 0, za], [hw, 0, zb], [hw, h, zb], [hw, h, za]);
  const rightTop = () => quad([hw, dh, -dw / 2], [hw, dh, dw / 2], [hw, h, dw / 2], [hw, h, -dw / 2]);
  quad([-hw, h, hd], [-hw, h, -hd], [hw, h, -hd], [hw, h, hd]);
  if (side === 'N') { backSeg(-hw, -dw / 2); backSeg(dw / 2, hw); backTop(); } else backFull();
  if (side === 'S') { frontSeg(-hw, -dw / 2); frontSeg(dw / 2, hw); frontTop(); } else frontFull();
  if (side === 'W') { leftSeg(-hd, -dw / 2); leftSeg(dw / 2, hd); leftTop(); } else leftFull();
  if (side === 'E') { rightSeg(-hd, -dw / 2); rightSeg(dw / 2, hd); rightTop(); } else rightFull();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.computeVertexNormals();
  return g;
}

let UNIT_BOX = null;
function boxPart(parts, bw, bh, bd, px, py, pz) {
  if (!UNIT_BOX) UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
  const m = new THREE.Matrix4().makeScale(bw, bh, bd); m.setPosition(px, py, pz);
  parts.push({ geo: UNIT_BOX, matrix: m, shared: true });
}
// 室内矩形挖掉楼梯洞，拆成最多 4 块
function minusRect(inner, hole) {
  const out = [];
  const ix0 = inner[0], ix1 = inner[1], iz0 = inner[2], iz1 = inner[3];
  const hx0 = Math.max(ix0, hole[0]), hx1 = Math.min(ix1, hole[1]);
  const hz0 = Math.max(iz0, hole[2]), hz1 = Math.min(iz1, hole[3]);
  if (hz0 > iz0) out.push([ix0, ix1, iz0, hz0]);
  if (hz1 < iz1) out.push([ix0, ix1, hz1, iz1]);
  if (hx0 > ix0) out.push([ix0, hx0, hz0, hz1]);
  if (hx1 < ix1) out.push([hx1, ix1, hz0, hz1]);
  return out;
}
function stairSupport(st, x, z, curY) {
  const along = st.axis === 'x' ? x : z;
  const cross = st.axis === 'x' ? z : x;
  if (along < st.lo || along > st.hi || cross < st.cross0 || cross > st.cross1) return null;
  const lane = cross < st.mid ? 0 : 1;
  if (along > st.a0 && along < st.a1) {
    // 梯段：在本道里找离脚最近、且不高于脚踝可跨的一跑
    let best = null, bestD = 1e9;
    for (let k = lane; k < st.flights; k += 2) {
      const t = lane === 0 ? (along - st.a0) / (st.a1 - st.a0) : (st.a1 - along) / (st.a1 - st.a0);
      const h = k * FH + clamp(t, 0, 1) * FH;
      if (h <= curY + STEP_UP) {
        const d = Math.abs(h - curY);
        if (d < bestD) { bestD = d; best = h; }
      }
    }
    if (best !== null && best >= curY - 1.2) return best;
    return -1;
  }
  // 两端休息平台
  const k = Math.round(curY / FH);
  if (k >= 1 && k < st.levels && curY > k * FH - 0.95) return k * FH;
  return 0;
}

// 双跑折返楼梯井：20 级一跑，楼板开洞，侧墙+中隔墙防跌落，两端平台每层都通向房间
function buildStairs(rec, st) {
  const solid = [], shell = [], rail = [];
  const N = 20, LR = st.a1 - st.a0, run = LR / N, rise = FH / N;
  const laneW = (st.cross1 - st.cross0) / 2 - 0.13;
  for (let k = 0; k < st.flights; k++) {
    const lane = k % 2, yb = k * FH;
    const laneC = lane === 0 ? (st.cross0 + st.mid) / 2 : (st.mid + st.cross1) / 2;
    for (let i = 0; i < N; i++) {
      const bh = (i + 1) * rise;
      const alongC = lane === 0 ? st.a0 + i * run + run / 2 : st.a1 - i * run - run / 2;
      if (st.axis === 'x') boxPart(solid, run + 0.02, bh, laneW, alongC, yb + bh / 2, laneC);
      else boxPart(solid, laneW, bh, run + 0.02, laneC, yb + bh / 2, alongC);
    }
  }
  for (let k = 1; k < st.levels; k++) {
    const hole = st.axis === 'x' ? [st.a0, st.a1, st.z0, st.z1] : [st.x0, st.x1, st.a0, st.a1];
    const rects = minusRect([rec.x0, rec.x1, rec.z0, rec.z1], hole);
    for (const r of rects) boxPart(solid, r[1] - r[0], 0.22, r[3] - r[2], (r[0] + r[1]) / 2, k * FH - 0.11, (r[2] + r[3]) / 2);
  }
  const H = st.levels * FH;
  if (st.axis === 'x') {
    boxPart(shell, LR, H, 0.12, (st.a0 + st.a1) / 2, H / 2, st.cross0 + 0.06);
    boxPart(shell, LR, H, 0.12, (st.a0 + st.a1) / 2, H / 2, st.cross1 - 0.06);
    boxPart(shell, LR, H, 0.1, (st.a0 + st.a1) / 2, H / 2, st.mid);
    W.colliders.push({ x0: st.a0, x1: st.a1, z0: st.cross0, z1: st.cross0 + 0.12 });
    W.colliders.push({ x0: st.a0, x1: st.a1, z0: st.cross1 - 0.12, z1: st.cross1 });
    W.colliders.push({ x0: st.a0, x1: st.a1, z0: st.mid - 0.06, z1: st.mid + 0.06 });
  } else {
    boxPart(shell, 0.12, H, LR, st.cross0 + 0.06, H / 2, (st.a0 + st.a1) / 2);
    boxPart(shell, 0.12, H, LR, st.cross1 - 0.06, H / 2, (st.a0 + st.a1) / 2);
    boxPart(shell, 0.1, H, LR, st.mid, H / 2, (st.a0 + st.a1) / 2);
    W.colliders.push({ x0: st.cross0, x1: st.cross0 + 0.12, z0: st.a0, z1: st.a1 });
    W.colliders.push({ x0: st.cross1 - 0.12, x1: st.cross1, z0: st.a0, z1: st.a1 });
    W.colliders.push({ x0: st.mid - 0.06, x1: st.mid + 0.06, z0: st.a0, z1: st.a1 });
  }
  // 各层平台边的小扶手柱
  for (let k = 1; k < st.levels; k++) {
    if (st.axis === 'x') {
      boxPart(rail, 0.1, 0.95, 0.1, st.a0, k * FH + 0.475, st.z0 + 0.35);
      boxPart(rail, 0.1, 0.95, 0.1, st.a0, k * FH + 0.475, st.z1 - 0.35);
    } else {
      boxPart(rail, 0.1, 0.95, 0.1, st.x0 + 0.35, k * FH + 0.475, st.a0);
      boxPart(rail, 0.1, 0.95, 0.1, st.x1 - 0.35, k * FH + 0.475, st.a0);
    }
  }
  // 每跑两侧的木质斜扶手 + 端柱（顺着台阶坡度）
  const hand = [];
  for (let k = 0; k < st.flights; k++) {
    const lane = k % 2, yb = k * FH;
    const laneC = lane === 0 ? (st.cross0 + st.mid) / 2 : (st.mid + st.cross1) / 2;
    const LR = st.a1 - st.a0, blen = Math.hypot(LR, FH);
    const slope = (lane === 0 ? 1 : -1) * Math.atan2(FH, LR);
    const cy = yb + FH / 2 + 1.0;
    const ca = (st.a0 + st.a1) / 2;
    for (const side of [-1, 1]) {
      const cc = laneC + side * (laneW / 2 - 0.07);
      if (st.axis === 'x') hand.push({ geo: new THREE.BoxGeometry(blen, 0.075, 0.085), matrix: mat4(ca, cy, cc, 0, 0, slope) });
      else hand.push({ geo: new THREE.BoxGeometry(0.085, 0.075, blen), matrix: mat4(cc, cy, ca, -slope, 0, 0) });
      const postAt = (ap, y0) => {
        if (st.axis === 'x') hand.push({ geo: new THREE.BoxGeometry(0.07, 0.96, 0.07), matrix: mat4(ap, y0 + 0.48, cc) });
        else hand.push({ geo: new THREE.BoxGeometry(0.07, 0.96, 0.07), matrix: mat4(cc, y0 + 0.48, ap) });
      };
      postAt(st.a0, lane === 0 ? yb : yb + FH);
      postAt(st.a1, lane === 0 ? yb + FH : yb);
    }
  }
  const shellMesh = new THREE.Mesh(mergeGeos(shell), MAT.matInner); shellMesh.receiveShadow = true; W.group.add(shellMesh);
  const railMesh = new THREE.Mesh(mergeGeos(rail), MAT.matRail); W.group.add(railMesh);
  if (hand.length) { const hm = new THREE.Mesh(mergeGeos(hand), MAT.matWood); hm.castShadow = true; W.group.add(hm); hand.forEach((p) => p.geo.dispose()); }
  const solidMesh = new THREE.Mesh(mergeGeos(solid), MAT.matSlab); solidMesh.castShadow = true; solidMesh.receiveShadow = true; W.group.add(solidMesh);
}

function addBuildingMesh(def) {
  const x = def.x, z = def.z, w = def.w, d = def.d, h = def.h, style = def.style;
  const side = def.doorSide || 'S';
  const T = WALL_T, DW = DOOR_W, DH = DOOR_H;
  const x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2;

  // ---- 外墙（带门洞）----
  const parts = [];
  const addBox = (bw, bh, bd, cx, cy, cz) => { parts.push({ geo: facadeBoxGeo(bw, bh, bd), matrix: new THREE.Matrix4().makeTranslation(cx, cy, cz) }); };
  if (side === 'N' || side === 'S') {
    for (const s of [-1, 1]) {
      const wz = s < 0 ? z0 - T / 2 : z1 + T / 2;
      const hasDoor = (s < 0 && side === 'N') || (s > 0 && side === 'S');
      const cz0 = s < 0 ? z0 - T : z1 - T, cz1 = s < 0 ? z0 + T : z1 + T;
      if (hasDoor) {
        const leftW = (x - DW / 2) - (x0 - T);
        addBox(leftW, h, T, (x0 - T) + leftW / 2, h / 2, wz);
        W.colliders.push({ x0: x0 - T, x1: x - DW / 2, z0: cz0, z1: cz1 });
        const rs = x + DW / 2, rightW = (x1 + T) - rs;
        addBox(rightW, h, T, rs + rightW / 2, h / 2, wz);
        W.colliders.push({ x0: rs, x1: x1 + T, z0: cz0, z1: cz1 });
        addBox(DW, h - DH, T, x, DH + (h - DH) / 2, wz);
      } else {
        addBox(w + 2 * T, h, T, x, h / 2, wz);
        W.colliders.push({ x0: x0 - T, x1: x1 + T, z0: cz0, z1: cz1 });
      }
    }
    addBox(T, h, d, x0 - T / 2, h / 2, z);
    W.colliders.push({ x0: x0 - T, x1: x0 + T, z0: z0 - T, z1: z1 + T });
    addBox(T, h, d, x1 + T / 2, h / 2, z);
    W.colliders.push({ x0: x1 - T, x1: x1 + T, z0: z0 - T, z1: z1 + T });
  } else {
    addBox(w + 2 * T, h, T, x, h / 2, z0 - T / 2);
    W.colliders.push({ x0: x0 - T, x1: x1 + T, z0: z0 - T, z1: z0 + T });
    addBox(w + 2 * T, h, T, x, h / 2, z1 + T / 2);
    W.colliders.push({ x0: x0 - T, x1: x1 + T, z0: z1 - T, z1: z1 + T });
    for (const s of [-1, 1]) {
      const wx = s < 0 ? x0 - T / 2 : x1 + T / 2;
      const hasDoor = (s < 0 && side === 'W') || (s > 0 && side === 'E');
      const cx0 = s < 0 ? x0 - T : x1 - T, cx1 = s < 0 ? x0 + T : x1 + T;
      if (hasDoor) {
        const leftD = (z - DW / 2) - (z0 - T);
        addBox(T, h, leftD, wx, h / 2, (z0 - T) + leftD / 2);
        W.colliders.push({ x0: cx0, x1: cx1, z0: z0 - T, z1: z - DW / 2 });
        const rs = z + DW / 2, rightD = (z1 + T) - rs;
        addBox(T, h, rightD, wx, h / 2, rs + rightD / 2);
        W.colliders.push({ x0: cx0, x1: cx1, z0: rs, z1: z1 + T });
        addBox(T, h - DH, DW, wx, DH + (h - DH) / 2, z);
      } else {
        addBox(T, h, d + 2 * T, wx, h / 2, z);
        W.colliders.push({ x0: cx0, x1: cx1, z0: z0 - T, z1: z1 + T });
      }
    }
  }
  const walls = new THREE.Mesh(mergeGeos(parts), facadeMat(style));
  walls.castShadow = true; walls.receiveShadow = true;
  W.group.add(walls);
  parts.forEach((p) => { if (!p.shared) p.geo.dispose(); });

  // ---- 屋顶 + 绿色四坡顶（苏式）/屋顶细节 ----
  const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 1.0, 0.5, d + 1.0), roofMat(style));
  roof.position.set(x, h + 0.25, z); roof.castShadow = true;
  W.group.add(roof);
  if (style === 'soviet' || style === 'greenroof') {
    const cap = new THREE.Mesh(new THREE.ConeGeometry(Math.min(w, d) * 0.42, 3.2, 4), MAT.matGreenRoof);
    cap.rotation.y = Math.PI / 4; cap.position.set(x, h + 2.0, z); cap.castShadow = true;
    cap.scale.set(w / Math.min(w, d), 1, d / Math.min(w, d));
    W.group.add(cap);
  }

  // ---- 外立面细节：女儿墙、腰线、屋顶机房、阳台、空调外机、幕墙竖梃 ----
  const trims = [];
  const tb = (bw, bh, bd, px, py, pz) => boxPart(trims, bw, bh, bd, px, py, pz);
  const wallTop = h + 0.5;
  tb(w + 1.2, 0.62, 0.5, x, wallTop + 0.31, z - d / 2 - 0.35);
  tb(w + 1.2, 0.62, 0.5, x, wallTop + 0.31, z + d / 2 + 0.35);
  tb(0.5, 0.62, d + 1.2, x - w / 2 - 0.35, wallTop + 0.31, z);
  tb(0.5, 0.62, d + 1.2, x + w / 2 + 0.35, wallTop + 0.31, z);
  for (let f = 1; f < (def.floors || 3); f++) {
    const yy = f * 3.3;
    if (yy > h - 1.1) break;
    tb(w + 0.34, 0.16, d + 0.34, x, yy, z);
  }
  if (style !== 'soviet') {
    const bw2 = Math.min(6, w * 0.22), bd2 = Math.min(4.5, d * 0.3);
    const sb = hashStr(def.name);
    const ox = (sb % 2 ? 1 : -1) * w * 0.16, oz = ((sb >> 2) % 2 ? 1 : -1) * d * 0.14;
    tb(bw2, 2.3, bd2, x + ox, h + 0.5 + 1.15, z + oz);
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 1.6, 10), MAT.matTrim);
    tank.position.set(x - ox * 0.85, h + 0.5 + 0.8, z - oz * 0.85); tank.castShadow = true; W.group.add(tank);
  }
  const trimMesh = new THREE.Mesh(mergeGeos(trims), MAT.matTrim);
  trimMesh.castShadow = true; trimMesh.receiveShadow = true;
  W.group.add(trimMesh);

  const seedB = hashStr(def.name + 'x');
  const sides4 = [['N', 0, -1], ['S', 0, 1], ['W', -1, 0], ['E', 1, 0]];
  if (style === 'dorm' || style === 'plaster' || style === 'brick') {
    for (let f = 2; f <= Math.min(def.floors || 4, 6); f++) {
      const yy = (f - 1) * 3.3 + 0.95;
      if (yy > h - 1.8) break;
      if (style === 'dorm') {
        for (const sd of [-1, 1]) for (const k of [-1, 1]) {
          const bx_ = x + k * w * 0.24;
          W.balconies.push({ x: bx_, y: yy - 0.95, z: z + sd * (d / 2 + 0.08), ry: sd > 0 ? 0 : Math.PI });
          W.frames.push({ x: bx_, y: yy + 0.25, z: z + sd * (d / 2 + 0.04), sx: 1.5, sy: 1.7, sz: 0.07, mat: 'dark' });
        }
      } else {
        for (const [sn, nx, nz] of sides4) {
          const span = nx ? d : w, cnt = Math.max(1, Math.floor(span / 10));
          for (let k = 0; k < cnt; k++) {
            if ((seedB >> ((f + k) % 20)) & 1) continue;
            const off = (k + 0.5) / cnt * span - span / 2 + ((seedB % 5) - 2) * 0.3;
            const ax = nx ? x + nx * (w / 2 + 0.3) : x + off;
            const az = nz ? z + nz * (d / 2 + 0.3) : z + off;
            W.acUnits.push({ x: ax, y: yy, z: az, ry: nx ? Math.PI / 2 : 0 });
          }
        }
      }
    }
  } else if (style === 'glass' || style === 'library' || style === 'xinzhi') {
    const ds = def.doorSide;
    for (let k = -Math.floor(w / 7); k <= Math.floor(w / 7); k++) {
      for (const sd of [-1, 1]) {
        if (Math.abs(k * 3.2) < 2.2 && ((sd > 0 && ds === 'S') || (sd < 0 && ds === 'N'))) continue;
        W.frames.push({ x: x + k * 3.2, y: h / 2 + 0.25, z: z + sd * (d / 2 + 0.1), sx: 0.16, sy: h + 0.3, sz: 0.24, mat: 'dark' });
      }
    }
    for (let k = -Math.floor(d / 7); k <= Math.floor(d / 7); k++) {
      for (const sd of [-1, 1]) {
        if (Math.abs(k * 3.2) < 2.2 && ((sd > 0 && ds === 'E') || (sd < 0 && ds === 'W'))) continue;
        W.frames.push({ x: x + sd * (w / 2 + 0.1), y: h / 2 + 0.25, z: z + k * 3.2, sx: 0.24, sy: h + 0.3, sz: 0.16, mat: 'dark' });
      }
    }
  }

  // ---- 室内尺寸与层数 ----
  const ix0 = x0 + T, ix1 = x1 - T, iz0 = z0 + T, iz1 = z1 - T;
  const iw = w - 2 * T, id = d - 2 * T;
  const bcx = (ix0 + ix1) / 2, bcz = (iz0 + iz1) / 2;
  // 层数和外观楼层对齐（2~5 层）：楼里楼外一个样，每栋都能层层往上走
  let levels = clamp(def.floors || Math.round((h - 0.9) / 3.3), 2, 5);
  while (levels > 2 && levels * FH - 0.45 > h - 0.25) levels--;
  if (levels * FH - 0.45 > h - 0.25) levels = 2;
  def.levels = levels;
  const shellH = levels * FH - 0.45;
  const shell = new THREE.Mesh(innerShellGeo(iw, id, shellH, side, DW, DH), MAT.matInner);
  shell.position.set(x, 0, z);
  W.group.add(shell);
  W.floors.push({ x, y: 0.06, z, sx: iw, sy: 0.12, sz: id });
  const rec = {
    x0: ix0, x1: ix1, z0: iz0, z1: iz1, cx: x, cz: z, h: shellH, w: iw, d: id,
    name: def.name, kind: def.kind, levels, cols: Array.from({ length: levels }, () => []), stair: null, slabY: FH
  };

  // ---- 楼梯井（沿门对面的墙）----
  let st = null;
  if (levels >= 2) {
    const L = 7.4, SW = 2.6, LAND = 1.15;
    if (side === 'S') st = { axis: 'x', x0: ix0 + 0.6, x1: ix0 + 0.6 + L, z0: iz0 + 0.02, z1: iz0 + 0.02 + SW };
    else if (side === 'N') st = { axis: 'x', x0: ix0 + 0.6, x1: ix0 + 0.6 + L, z0: iz1 - 0.02 - SW, z1: iz1 - 0.02 };
    else if (side === 'E') st = { axis: 'z', x0: ix0 + 0.02, x1: ix0 + 0.02 + SW, z0: iz0 + 0.6, z1: iz0 + 0.6 + L };
    else st = { axis: 'z', x0: ix1 - 0.02 - SW, x1: ix1 - 0.02, z0: iz0 + 0.6, z1: iz0 + 0.6 + L };
    if (st.axis === 'x' && st.x1 > ix1 - 0.4) { const ov = st.x1 - (ix1 - 0.4); st.x0 -= ov; st.x1 -= ov; }
    if (st.axis === 'z' && st.z1 > iz1 - 0.4) { const ov = st.z1 - (iz1 - 0.4); st.z0 -= ov; st.z1 -= ov; }
    st.lo = st.axis === 'x' ? st.x0 : st.z0; st.hi = st.axis === 'x' ? st.x1 : st.z1;
    st.cross0 = st.axis === 'x' ? st.z0 : st.x0; st.cross1 = st.axis === 'x' ? st.z1 : st.x1;
    st.mid = (st.cross0 + st.cross1) / 2;
    st.a0 = st.lo + LAND; st.a1 = st.hi - LAND;
    st.levels = levels; st.flights = levels - 1;
    rec.stair = st;
    buildStairs(rec, st);
    // 每层平台上方挂楼层牌（1F / 2F / 3F / 4F）
    const platA = (st.lo + st.a0) / 2;
    for (let k = 0; k < levels; k++) {
      const tx = st.axis === 'x' ? platA : st.mid;
      const tz = st.axis === 'x' ? st.mid : platA;
      addFloorTag(String(k + 1), tx, k * FH + 2.72, tz);
    }
  }

  // ---- 门 ----
  let hx, hz, base, openRot, dcx, dcz, gap;
  if (side === 'S') { hx = x - DW / 2; hz = z1 + T / 2; base = 0; openRot = -1.75; dcx = x; dcz = z1 + T / 2; gap = { x0: x - DW / 2, x1: x + DW / 2, z0: z1 - T - 0.1, z1: z1 + T + 0.1 }; }
  else if (side === 'N') { hx = x + DW / 2; hz = z0 - T / 2; base = Math.PI; openRot = -1.75; dcx = x; dcz = z0 - T / 2; gap = { x0: x - DW / 2, x1: x + DW / 2, z0: z0 - T - 0.1, z1: z0 + T + 0.1 }; }
  else if (side === 'E') { hx = x1 + T / 2; hz = z - DW / 2; base = -Math.PI / 2; openRot = 1.75; dcx = x1 + T / 2; dcz = z; gap = { x0: x1 - T - 0.1, x1: x1 + T + 0.1, z0: z - DW / 2, z1: z + DW / 2 }; }
  else { hx = x0 - T / 2; hz = z + DW / 2; base = Math.PI / 2; openRot = 1.75; dcx = x0 - T / 2; dcz = z; gap = { x0: x0 - T - 0.1, x1: x0 + T + 0.1, z0: z - DW / 2, z1: z + DW / 2 }; }
  const dgrp = new THREE.Group();
  dgrp.position.set(hx, 0, hz);
  dgrp.rotation.y = base;
  const panel = new THREE.Mesh(new THREE.BoxGeometry(DW, DH, 0.12), MAT.matDoor);
  panel.position.set(DW / 2, DH / 2, 0); dgrp.add(panel);
  const knob = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.3, 0.18), MAT.matFrame);
  knob.position.set(DW - 0.3, 1.15, 0.13); dgrp.add(knob);
  W.group.add(dgrp);
  W.doors.push({ g: dgrp, base, openRot, open: 0, cx: dcx, cz: dcz, gap, near: false });

  // 门框 / 雨棚 / 苏式门廊柱
  const isX = (side === 'N' || side === 'S');
  const frameZ = side === 'S' ? z1 + 0.15 : side === 'N' ? z0 - 0.15 : z;
  const frameX = side === 'E' ? x1 + 0.15 : side === 'W' ? x0 - 0.15 : x;
  for (const sg of [-1, 1]) {
    if (isX) W.frames.push({ x: x + sg * (DW / 2 + 0.14), y: DH / 2 + 0.1, z: frameZ, sx: 0.26, sy: DH + 0.2, sz: 0.34 });
    else W.frames.push({ x: frameX, y: DH / 2 + 0.1, z: z + sg * (DW / 2 + 0.14), sx: 0.34, sy: DH + 0.2, sz: 0.26 });
  }
  if (isX) W.frames.push({ x, y: DH + 0.15, z: frameZ, sx: DW + 0.8, sy: 0.26, sz: 0.34 });
  else W.frames.push({ x: frameX, y: DH + 0.15, z, sx: 0.34, sy: 0.26, sz: DW + 0.8 });
  const capOff = 0.95, fdirX = side === 'E' ? 1 : side === 'W' ? -1 : 0, fdirZ = side === 'S' ? 1 : side === 'N' ? -1 : 0;
  // 入口软装：迎宾地垫、两盏门灯、两盆绿植，远远就能认出大门
  {
    const latX = isX ? 1 : 0, latZ = isX ? 0 : 1;
    const ex0 = dcx + fdirX * (T / 2 + 1.05), ez0 = dcz + fdirZ * (T / 2 + 1.05);
    W.entranceMats.push({ x: ex0, y: 0.04, z: ez0, ry: isX ? 0 : Math.PI / 2, sx: 1, sy: 1, sz: 1 });
    for (const sg of [-1, 1]) {
      const px = ex0 + latX * sg * (DW / 2 + 1.0), pz = ez0 + latZ * sg * (DW / 2 + 1.0);
      W.furn.plantPot.push({ x: px, y: 0.25, z: pz, sx: 0.5, sy: 0.52, sz: 0.5 });
      W.furn.plantLeaf.push({ x: px, y: 0.8, z: pz, sx: 0.78, sy: 1.05, sz: 0.78 });
      W.doorLamps.push({ x: dcx + latX * sg * (DW / 2 + 0.32) + fdirX * 0.33, y: DH + 0.46, z: dcz + latZ * sg * (DW / 2 + 0.32) + fdirZ * 0.33 });
    }
  }
  if (isX) W.canopies.push({ x, y: DH + 0.5, z: z + fdirZ * (d / 2 + capOff), sx: DW + 2.4, sy: 0.14, sz: 2.0 });
  else W.canopies.push({ x: x + fdirX * (w / 2 + capOff), y: DH + 0.5, z, sx: 2.0, sy: 0.14, sz: DW + 2.4 });
  if (style === 'soviet' || style === 'greenroof') {
    for (const sg of [-1, 1]) {
      const px = isX ? x + sg * (DW / 2 + 0.75) : x + fdirX * (w / 2 + 1.1);
      const pz = isX ? z + fdirZ * (d / 2 + 1.1) : z + sg * (DW / 2 + 0.75);
      W.frames.push({ x: px, y: DH / 2 + 0.55, z: pz, sx: 0.5, sy: DH + 1.1, sz: 0.5, mat: 'gold' });
    }
  }
  // 门口两级踏步（纯视觉，很矮）
  if (fdirX || fdirZ) {
    for (let i = 0; i < 2; i++) {
      const off = (isX ? d / 2 : w / 2) + T + 0.45 + i * 0.55;
      W.canopies.push(isX
        ? { x, y: 0.06 + (1 - i) * 0.02, z: z + fdirZ * off, sx: DW + 1.8 - i * 0.4, sy: 0.12, sz: 0.62 }
        : { x: x + fdirX * off, y: 0.06 + (1 - i) * 0.02, z, sx: 0.62, sy: 0.12, sz: DW + 1.8 - i * 0.4 });
    }
  }

  if (side === 'S') { def.doorX = x; def.doorZ = z1 + 1.9; def.inX = x; def.inZ = z1 - T - 1.6; }
  else if (side === 'N') { def.doorX = x; def.doorZ = z0 - 1.9; def.inX = x; def.inZ = z0 + T + 1.6; }
  else if (side === 'E') { def.doorX = x1 + 1.9; def.doorZ = z; def.inX = x1 - T - 1.6; def.inZ = z; }
  else { def.doorX = x0 - 1.9; def.doorZ = z; def.inX = x0 + T + 1.6; def.inZ = z; }

  // ---- 室内布置系统 ----
  const placed = Array.from({ length: levels }, () => []);
  const corr = side === 'S' ? [x - DW / 2 - 0.55, x + DW / 2 + 0.55, iz1 - 3.5, iz1 + 0.6]
    : side === 'N' ? [x - DW / 2 - 0.55, x + DW / 2 + 0.55, iz0 - 0.6, iz0 + 3.5]
    : side === 'E' ? [ix1 - 3.5, ix1 + 0.6, z - DW / 2 - 0.55, z + DW / 2 + 0.55]
    : [ix0 - 0.6, ix0 + 3.5, z - DW / 2 - 0.55, z + DW / 2 + 0.55];
  const stairZone = st ? [st.x0 - 0.55, st.x1 + 0.55, st.z0 - 0.55, st.z1 + 0.55] : null;
  const fits = (fl, r) => {
    if (r[0] < ix0 + 0.55 || r[1] > ix1 - 0.55 || r[2] < iz0 + 0.55 || r[3] > iz1 - 0.55) return false;
    if (fl === 0 && rectsOverlap(r, corr)) return false;
    if (stairZone && rectsOverlap(r, stairZone)) return false;
    for (const q of placed[fl]) if (rectsOverlap(r, q)) return false;
    return true;
  };
  const putFurn = (fl, kind, fx, fz, sx, sy, sz, lift, solid) => {
    W.furn[kind].push({ x: fx, y: fl * FH + lift, z: fz, sx, sy, sz });
    if (solid) rec.cols[fl].push({ x0: fx - sx / 2, x1: fx + sx / 2, z0: fz - sz / 2, z1: fz + sz / 2 });
  };
  const tryPut = (fl, kind, fx, fz, sx, sy, sz, lift, solid) => {
    const r = [fx - sx / 2, fx + sx / 2, fz - sz / 2, fz + sz / 2];
    if (!fits(fl, r)) return false;
    putFurn(fl, kind, fx, fz, sx, sy, sz, lift, solid);
    placed[fl].push(r);
    return true;
  };
  const addChair = (fl, cx2, cz2) => {
    const r = [cx2 - 0.3, cx2 + 0.3, cz2 - 0.3, cz2 + 0.3];
    if (!fits(fl, r)) return;
    putFurn(fl, 'chair', cx2, cz2, 0.46, 0.82, 0.46, 0.41, true);
    placed[fl].push(r);
  };
  const tryDesk = (fl, gx, gz, sx, sy, sz, chairDir, deco) => {
    const pad = 0.95;
    let rx0 = gx - sx / 2, rx1 = gx + sx / 2, rz0 = gz - sz / 2, rz1 = gz + sz / 2;
    if (chairDir === 'z+') rz1 += pad; else if (chairDir === 'z-') rz0 -= pad;
    else if (chairDir === 'x+') rx1 += pad; else if (chairDir === 'x-') rx0 -= pad;
    else if (chairDir === 'both') { rz0 -= pad; rz1 += pad; }
    if (!fits(fl, [rx0, rx1, rz0, rz1])) return false;
    putFurn(fl, 'desk', gx, gz, sx, sy, sz, 0.42, true);
    placed[fl].push([gx - sx / 2, gx + sx / 2, gz - sz / 2, gz + sz / 2]);
    if (deco === 'pc') {
      const n = Math.max(1, Math.floor(sx / 1.3));
      for (let k = 0; k < n; k++) {
        const ox = n === 1 ? 0 : (k / (n - 1) - 0.5) * (sx - 0.85);
        const ry = chairDir === 'z+' ? Math.PI : chairDir === 'z-' ? 0 : chairDir === 'x+' ? Math.PI / 2 : chairDir === 'x-' ? -Math.PI / 2 : 0;
        W.furn.computer.push({ x: gx + ox, y: fl * FH + 0.805, z: gz, ry, sx: 1, sy: 1, sz: 1 });
      }
    } else if (deco === 'book') {
      const n = Math.max(1, Math.floor(sx / 1.15));
      for (let k = 0; k < n; k++) {
        const ox = n === 1 ? 0 : (k / (n - 1) - 0.5) * (sx - 0.8);
        W.furn.books.push({ x: gx + ox, y: fl * FH + 0.83, z: gz, ry: (hashStr(def.name + fl + k) % 10) / 30, sx: 0.34, sy: 0.05, sz: 0.24, c: (hashStr(def.name + k + fl) % 7) });
      }
    }
    if (chairDir === 'z+') addChair(fl, gx, gz + sz / 2 + 0.62);
    else if (chairDir === 'z-') addChair(fl, gx, gz - sz / 2 - 0.62);
    else if (chairDir === 'x+') addChair(fl, gx + sx / 2 + 0.62, gz);
    else if (chairDir === 'x-') addChair(fl, gx - sx / 2 - 0.62, gz);
    else if (chairDir === 'both') { addChair(fl, gx - sx * 0.25, gz + sz / 2 + 0.62); addChair(fl, gx + sx * 0.25, gz + sz / 2 + 0.62); addChair(fl, gx - sx * 0.25, gz - sz / 2 - 0.62); addChair(fl, gx + sx * 0.25, gz - sz / 2 - 0.62); }
    return true;
  };
  const wallShelves = (fl, sx, sy, sz, stride, lift) => {
    sx = sx || 1.5; sy = sy || 1.9; sz = sz || 0.5; stride = stride || 5.4; lift = lift === undefined ? 0.95 : lift;
    let n = 0;
    for (let t = ix0 + 2.2; t <= ix1 - 2.0; t += stride) {
      if (tryPut(fl, 'shelf', t, iz0 + 0.95, sx, sy, sz, lift, true)) n++;
      if (tryPut(fl, 'shelf', t, iz1 - 0.95, sx, sy, sz, lift, true)) n++;
    }
    for (let t = iz0 + 2.2; t <= iz1 - 2.0; t += stride) {
      if (tryPut(fl, 'shelf', ix0 + 0.95, t, sz, sy, sx, lift, true)) n++;
      if (tryPut(fl, 'shelf', ix1 - 0.95, t, sz, sy, sx, lift, true)) n++;
    }
    return n;
  };
  const addPlant = (fl, fx, fz) => {
    const r = [fx - 0.36, fx + 0.36, fz - 0.36, fz + 0.36];
    if (!fits(fl, r)) return false;
    W.furn.plantPot.push({ x: fx, y: fl * FH + 0.25, z: fz, sx: 0.46, sy: 0.5, sz: 0.46 });
    const s = 0.8 + (hashStr(def.name + fl + '|' + Math.round(fx)) % 32) / 100;
    W.furn.plantLeaf.push({ x: fx, y: fl * FH + 0.78, z: fz, sx: s, sy: s * 1.25, sz: s });
    placed[fl].push(r);
    return true;
  };
  const cornerPts = [[ix0 + 1.5, iz0 + 1.5], [ix1 - 1.5, iz0 + 1.5], [ix0 + 1.5, iz1 - 1.5], [ix1 - 1.5, iz1 - 1.5],
    [bcx + 2.6, iz1 - 2.3], [bcx - 2.6, iz1 - 2.3], [bcx + 2.6, iz0 + 2.3], [bcx - 2.6, iz0 + 2.3]];
  const addPlants = (fl, n) => { let c = 0; for (const [px, pz] of cornerPts) { if (c >= n) break; if (addPlant(fl, px, pz)) c++; } };
  const addCooler = (fl) => {
    for (const [px, pz] of cornerPts) if (tryPut(fl, 'cooler', px, pz, 0.55, 1.1, 0.5, 0.55, true)) return true;
    return false;
  };
  const addPosters = (fl, n) => {
    const pw = 1.2, ph = 0.82;
    const cands = [];
    for (let t = ix0 + 2.3; t <= ix1 - 2.3; t += 4.4) {
      cands.push({ x: t, z: iz0 + 0.07, sx: pw, sy: ph, sz: 0.05, rect: [t - pw / 2, t + pw / 2, iz0, iz0 + 0.35] });
      cands.push({ x: t, z: iz1 - 0.07, sx: pw, sy: ph, sz: 0.05, rect: [t - pw / 2, t + pw / 2, iz1 - 0.35, iz1] });
    }
    for (let t = iz0 + 2.3; t <= iz1 - 2.3; t += 4.4) {
      cands.push({ x: ix0 + 0.07, z: t, sx: 0.05, sy: ph, sz: pw, rect: [ix0, ix0 + 0.35, t - pw / 2, t + pw / 2] });
      cands.push({ x: ix1 - 0.07, z: t, sx: 0.05, sy: ph, sz: pw, rect: [ix1 - 0.35, ix1, t - pw / 2, t + pw / 2] });
    }
    const rp = rng(hashStr(def.name + 'poster' + fl) + 3);
    let c = 0;
    for (const cd of cands) {
      if (c >= n) break;
      if (stairZone && rectsOverlap(cd.rect, stairZone)) continue;
      if (boardRect && rectsOverlap(cd.rect, boardRect)) continue;
      if (rp() < 0.35) continue;
      W.furn.poster.push({ x: cd.x, y: fl * FH + 2.02, z: cd.z, sx: cd.sx, sy: cd.sy, sz: cd.sz });
      c++;
    }
  };

  // ---- 黑板（1F 必选；放在门对面墙，避开楼梯）----
  let boardInfo = null, boardRect = null;
  const bw = Math.min(4.2, Math.max(2.8, (isX ? iw : id) * 0.42));
  const candN = { wall: 'N', bx: bcx, bz: iz0 + 0.14, inx: 0, inz: 1, sx: bw, sz: 0.1, rect: [bcx - bw / 2, bcx + bw / 2, iz0, iz0 + 0.35] };
  const candS = { wall: 'S', bx: bcx, bz: iz1 - 0.14, inx: 0, inz: -1, sx: bw, sz: 0.1, rect: [bcx - bw / 2, bcx + bw / 2, iz1 - 0.35, iz1] };
  const candW = { wall: 'W', bx: ix0 + 0.14, bz: bcz, inx: 1, inz: 0, sx: 0.1, sz: bw, rect: [ix0, ix0 + 0.35, bcz - bw / 2, bcz + bw / 2] };
  const candE = { wall: 'E', bx: ix1 - 0.14, bz: bcz, inx: -1, inz: 0, sx: 0.1, sz: bw, rect: [ix1 - 0.35, ix1, bcz - bw / 2, bcz + bw / 2] };
  const boardCands = [];
  if (side === 'S') boardCands.push(candN); else if (side === 'N') boardCands.push(candS);
  else if (side === 'E') boardCands.push(candW); else boardCands.push(candE);
  boardCands.push(candN, candS, candW, candE);
  for (const c of boardCands) {
    const r = [c.rect[0] - 0.1, c.rect[1] + 0.1, c.rect[2] - 0.1, c.rect[3] + 0.1];
    const onXWall = c.wall === 'N' || c.wall === 'S';
    if (onXWall) { if (c.rect[0] < ix0 + 0.5 || c.rect[1] > ix1 - 0.5) continue; }
    else { if (c.rect[2] < iz0 + 0.5 || c.rect[3] > iz1 - 0.5) continue; }
    if (stairZone && rectsOverlap(r, stairZone)) continue;
    boardInfo = c; boardRect = r; break;
  }
  const addBoardAt = (fl) => {
    if (!boardInfo) return;
    W.furn.board.push({ x: boardInfo.bx, y: fl * FH + 1.85, z: boardInfo.bz, sx: boardInfo.sx, sy: 1.45, sz: boardInfo.sz });
    const horizontalBoard = Math.abs(boardInfo.sx) > Math.abs(boardInfo.sz);
    const bLen = Math.min(5.2, (horizontalBoard ? boardInfo.sx : boardInfo.sz) + 0.5);
    W.furn.banner.push({ x: boardInfo.bx, y: fl * FH + 2.95, z: boardInfo.bz, sx: bLen, sy: 0.34, sz: 1, ry: horizontalBoard ? 0 : Math.PI / 2 });
  };

  // ---- 室内采光窗：每层内墙挂一排，房间不再像闷盒子 ----
  for (let fl = 0; fl < levels; fl++) {
    const wy = fl * FH + 1.95;
    const okWin = (r) => {
      if (r[0] < ix0 + 0.9 || r[1] > ix1 - 0.9 || r[2] < iz0 - 0.01 || r[3] > iz1 + 0.01) return false;
      if (stairZone && rectsOverlap(r, stairZone)) return false;
      if (boardRect && rectsOverlap(r, boardRect)) return false;
      if (fl === 0 && rectsOverlap(r, corr)) return false;
      return true;
    };
    for (let t = ix0 + 2.6; t <= ix1 - 2.4; t += 4.4) {
      if (okWin([t - 1.15, t + 1.15, iz0, iz0 + 0.5])) W.furn.winPanel.push({ x: t, y: wy, z: iz0 + 0.03, sx: 2.1, sy: 1.35, sz: 1, ry: 0 });
      if (okWin([t - 1.15, t + 1.15, iz1 - 0.5, iz1])) W.furn.winPanel.push({ x: t, y: wy, z: iz1 - 0.03, sx: 2.1, sy: 1.35, sz: 1, ry: Math.PI });
    }
    for (let t = iz0 + 2.6; t <= iz1 - 2.4; t += 4.4) {
      if (okWin([ix0, ix0 + 0.5, t - 1.15, t + 1.15])) W.furn.winPanel.push({ x: ix0 + 0.03, y: wy, z: t, sx: 2.1, sy: 1.35, sz: 1, ry: Math.PI / 2 });
      if (okWin([ix1 - 0.5, ix1, t - 1.15, t + 1.15])) W.furn.winPanel.push({ x: ix1 - 0.03, y: wy, z: t, sx: 2.1, sy: 1.35, sz: 1, ry: -Math.PI / 2 });
    }
  }
  // 每层走廊挂一个红色灭火器箱
  for (let fl = 0; fl < levels; fl++) {
    let rx_ = x + DW / 2 + 0.85, rz_ = iz1 - 0.11;
    if (side === 'N') { rx_ = x + DW / 2 + 0.85; rz_ = iz0 + 0.11; }
    else if (side === 'E') { rx_ = ix1 - 0.11; rz_ = z + DW / 2 + 0.85; }
    else if (side === 'W') { rx_ = ix0 + 0.11; rz_ = z + DW / 2 + 0.85; }
    if (side === 'E' || side === 'W') W.furn.redbox.push({ x: rx_, y: fl * FH + 1.25, z: rz_, sx: 0.42, sy: 0.16, sz: 0.34 });
    else W.furn.redbox.push({ x: rx_, y: fl * FH + 1.25, z: rz_, sx: 0.34, sy: 0.16, sz: 0.42 });
  }

  // 楼上落脚点预留
  let rvx = clamp(bcx, ix0 + 2.2, ix1 - 2.2), rvz = clamp(bcz, iz0 + 2.2, iz1 - 2.2);
  if (st && rvx > st.x0 - 1.2 && rvx < st.x1 + 1.2 && rvz > st.z0 - 1.2 && rvz < st.z1 + 1.2) {
    if (st.axis === 'x') rvz = clamp((st.z1 + iz1) / 2, iz0 + 2.0, iz1 - 2.0);
    else rvx = clamp((st.x1 + ix1) / 2, ix0 + 2.0, ix1 - 2.0);
  }
  for (let fl = 1; fl < levels; fl++) placed[fl].push([rvx - 1.85, rvx + 1.85, rvz - 1.85, rvz + 1.85]);
  if (def.kind === 'study' && def.lectureX == null) { def.lectureX = rvx; def.lectureZ = rvz; }

  // ---- 通用：前台/沙发/绿植/海报 大厅布局 ----
  const lobbyLayout = (fl, withShelves) => {
    const ex = side === 'S' ? x : side === 'N' ? x : side === 'E' ? ix1 - 3.2 : ix0 + 3.2;
    const ez = side === 'S' ? iz1 - 3.2 : side === 'N' ? iz0 + 3.2 : z;
    for (const off of [3.1, -3.1, 4.0, -4.0]) {
      const cx_ = ex + (isX ? off : 0), cz_ = ez + (isX ? 0 : off);
      const sx_ = isX ? 1.9 : 0.78, sz_ = isX ? 0.78 : 1.9;
      if (tryPut(fl, 'counter', cx_, cz_, sx_, 1.08, sz_, 0.54, true)) { if (!def.counterPos) def.counterPos = { x: cx_, z: cz_ }; break; }
    }
    let sofas = 0;
    for (const [sx_, sz_] of [[ix0 + 2.2, iz0 + 2.2], [ix1 - 2.2, iz0 + 2.2], [ix0 + 2.2, iz1 - 2.2], [ix1 - 2.2, iz1 - 2.2]]) {
      if (tryPut(fl, 'sofa', sx_, sz_, 2.0, 0.8, 0.84, 0.4, true)) { sofas++; if (sofas >= 2) break; }
    }
    // 一排储物柜，走廊边还能挂灭火器
    let lk = 0;
    for (const [lx_, lz_] of [[ix0 + 2.1, iz0 + 0.82], [ix0 + 2.8, iz0 + 0.82], [ix0 + 3.5, iz0 + 0.82], [ix1 - 2.1, iz0 + 0.82], [ix1 - 2.8, iz0 + 0.82], [ix0 + 2.1, iz1 - 0.82], [ix1 - 2.1, iz1 - 0.82]]) {
      if (lk >= 4) break;
      if (tryPut(fl, 'locker', lx_, lz_, 0.62, 1.95, 0.5, 0.98, true)) lk++;
    }
    if (withShelves) wallShelves(fl, 1.5, 1.9, 0.5, 6.2);
    addCooler(fl); addPlants(fl, 2); addPosters(fl, 3);
  };

  // ---- 主题布局 ----
  const seed = hashStr(def.name);
  const kind = def.kind;
  for (let fl = 0; fl < levels; fl++) {
    const ly = fl * FH;
    if (kind === 'study') {
      let theme;
      if (fl === 0) theme = ['classroom', 'lab', 'seminar'][seed % 3];
      else theme = ['reading', 'seminar', 'lab', 'classroom'][(seed + fl * 7) % 4];
      if (theme === 'classroom') {
        addBoardAt(fl);
        if (boardInfo) {
          const px = boardInfo.bx + boardInfo.inx * 2.5, pz = boardInfo.bz + boardInfo.inz * 2.5;
          const ok = isX ? tryPut(fl, 'counter', px, pz, 1.35, 0.95, 0.62, 0.48, true) : tryPut(fl, 'counter', px, pz, 0.62, 0.95, 1.35, 0.48, true);
          if (ok && fl === 0) { def.lectureX = px; def.lectureZ = pz; }
          if (Math.abs(boardInfo.inx) > 0.5) {
            const cdir = boardInfo.inx > 0 ? 'x-' : 'x+';
            for (let gx = ix0 + 3.6; gx <= ix1 - 3.2; gx += 2.9)
              for (let gz = iz0 + 1.9; gz <= iz1 - 1.9; gz += 2.7) tryDesk(fl, gx, gz, 0.68, 0.76, 1.42, cdir);
          } else {
            const cdir = boardInfo.inz > 0 ? 'z-' : 'z+';
            for (let gz = iz0 + 3.2; gz <= iz1 - 1.9; gz += 2.9)
              for (let gx = ix0 + 1.9; gx <= ix1 - 1.9; gx += 2.7) tryDesk(fl, gx, gz, 1.42, 0.76, 0.68, cdir);
          }
        } else {
          for (let gz = iz0 + 3.2; gz <= iz1 - 1.9; gz += 2.9)
            for (let gx = ix0 + 1.9; gx <= ix1 - 1.9; gx += 2.7) tryDesk(fl, gx, gz, 1.42, 0.76, 0.68, 'z+');
        }
        addPlants(fl, 1); addPosters(fl, 2);
      } else if (theme === 'lab') {
        addBoardAt(fl);
        for (let gz = iz0 + 3.3; gz <= iz1 - 2.2; gz += 3.5) {
          for (let gx = ix0 + 3.4; gx <= ix1 - 3.4; gx += 5.4) {
            if (tryDesk(fl, gx, gz, 3.0, 0.82, 0.9, 'z+', 'pc')) {
              if (fits(fl, [gx - 1.15, gx - 0.35, gz - 0.28, gz + 0.28])) W.furn.cooler.push({ x: gx - 0.75, y: ly + 0.86, z: gz, sx: 0.55, sy: 0.5, sz: 0.45 });
            }
          }
        }
        wallShelves(fl, 1.4, 1.9, 0.5, 6.6);
        if (boardInfo) tryPut(fl, 'counter', boardInfo.bx + boardInfo.inx * 2.4, boardInfo.bz + boardInfo.inz * 2.4, isX ? 1.2 : 0.6, 0.95, isX ? 0.6 : 1.2, 0.48, true);
        addCooler(fl); addPlants(fl, 1); addPosters(fl, 2);
      } else if (theme === 'seminar') {
        addBoardAt(fl);
        for (let gz = iz0 + 3.4; gz <= iz1 - 2.6; gz += 3.8) {
          for (let gx = ix0 + 3.4; gx <= ix1 - 3.2; gx += 4.6) {
            if (tryDesk(fl, gx, gz, 1.9, 0.76, 0.85, 'both')) { /* ok */ }
          }
        }
        tryPut(fl, 'sofa', ix0 + 2.2, iz0 + 2.2, 2.0, 0.8, 0.84, 0.4, true);
        addCooler(fl); addPlants(fl, 2); addPosters(fl, 3);
      } else {
        // reading 自习室
        for (let gz = iz0 + 3.2; gz <= iz1 - 2.5; gz += 3.4) {
          for (let gx = ix0 + 3.0; gx <= ix1 - 3.0; gx += 3.6) tryDesk(fl, gx, gz, 1.8, 0.76, 0.78, 'both', hashStr(def.name + fl + Math.round(gx)) % 3 === 0 ? 'pc' : 'book');
        }
        wallShelves(fl, 1.4, 1.9, 0.5, 6.8);
        addPlants(fl, 2); addPosters(fl, 2);
      }
    } else if (kind === 'dorm') {
      if (fl === 0) {
        lobbyLayout(fl, true);
      } else {
        const theme = ['dormA', 'dormB', 'dormC'][(seed + fl) % 3];
        if (theme === 'dormA') {
          for (let gz = iz0 + 2.6; gz <= iz1 - 2.2; gz += 2.5)
            for (let gx = ix0 + 2.4; gx <= ix1 - 2.4; gx += 3.1) tryPut(fl, 'bed', gx, gz, 2.0, 0.5, 1.0, 0.25, true);
          wallShelves(fl, 1.3, 1.9, 0.5, 6.6);
        } else if (theme === 'dormB') {
          for (let gz = iz0 + 2.8; gz <= iz1 - 2.2; gz += 2.5) {
            tryPut(fl, 'bed', ix0 + 1.45, gz, 1.05, 0.5, 2.0, 0.25, true);
            tryPut(fl, 'bed', ix1 - 1.45, gz, 1.05, 0.5, 2.0, 0.25, true);
          }
          for (let gz = iz0 + 3.6; gz <= iz1 - 2.4; gz += 3.2)
            for (let gx = ix0 + 4.8; gx <= ix1 - 4.8; gx += 3.3) tryDesk(fl, gx, gz, 1.4, 0.76, 0.66, 'z+');
        } else {
          for (const [bx_, bz_] of [[ix0 + 2.3, iz0 + 2.4], [ix1 - 2.3, iz0 + 2.4], [ix0 + 2.3, iz1 - 2.4], [ix1 - 2.3, iz1 - 2.4]]) tryPut(fl, 'bed', bx_, bz_, 2.0, 0.5, 1.05, 0.25, true);
          tryDesk(fl, bcx, bcz, 2.4, 0.78, 0.95, 'both');
          wallShelves(fl, 1.3, 1.9, 0.5, 7.5);
        }
        addPlants(fl, 1); addPosters(fl, 2);
      }
      // 二楼洗衣房：一排滚筒洗衣机
      if (fl === 1) {
        for (const [wx_, wz_] of [[ix0 + 1.0, iz0 + 2.6], [ix0 + 1.0, iz0 + 3.5], [ix1 - 1.0, iz0 + 2.6]]) {
          if (tryPut(fl, 'washer', wx_, wz_, 0.72, 0.9, 0.7, 0.45, true) && !def.washerPos) def.washerPos = { x: wx_, z: wz_ };
        }
      }
    } else if (kind === 'office') {
      if (fl === 0) lobbyLayout(fl, true);
      else {
        const theme = ['cubicles', 'meeting', 'archive'][(seed + fl) % 3];
        if (theme === 'cubicles') {
          for (let gz = iz0 + 3.4; gz <= iz1 - 2.4; gz += 3.0)
            for (let gx = ix0 + 3.0; gx <= ix1 - 2.8; gx += 3.0) tryDesk(fl, gx, gz, 1.5, 0.76, 0.68, 'z+', 'pc');
          wallShelves(fl, 1.3, 1.7, 0.5, 7.2);
        } else if (theme === 'meeting') {
          if (tryDesk(fl, bcx, bcz, 3.8, 0.76, 1.25, 'z+')) {
            for (const off of [-1.3, -0.45, 0.45, 1.3]) addChair(fl, bcx + off, bcz - 0.95);
          }
          if (boardInfo) addBoardAt(fl);
          addPlants(fl, 2);
        } else {
          for (let gz = iz0 + 3.2; gz <= iz1 - 2.4; gz += 3.0)
            for (let gx = ix0 + 2.6; gx <= ix1 - 2.6; gx += 3.4) tryPut(fl, 'shelf', gx, gz, 2.2, 1.9, 0.5, 0.95, true);
          tryDesk(fl, bcx, bcz, 1.8, 0.76, 0.8, 'both');
        }
        addCooler(fl); addPosters(fl, 2); addPlants(fl, 1);
      }
    } else if (kind === 'library') {
      if (fl === 0) {
        lobbyLayout(fl, true);
        for (let gz = iz0 + 4.6; gz <= iz1 - 3.0; gz += 3.6)
          for (let gx = ix0 + 3.4; gx <= ix1 - 3.4; gx += 4.6) tryPut(fl, 'shelf', gx, gz, 2.4, 1.9, 0.5, 0.95, true);
      } else {
        const theme = (seed + fl) % 2 ? 'reading' : 'stacks';
        if (theme === 'reading') {
          for (let gz = iz0 + 3.2; gz <= iz1 - 2.5; gz += 3.5)
            for (let gx = ix0 + 3.0; gx <= ix1 - 3.0; gx += 3.7) tryDesk(fl, gx, gz, 1.9, 0.76, 0.8, 'both', hashStr(def.name + fl + Math.round(gx)) % 4 === 0 ? 'pc' : 'book');
          wallShelves(fl, 1.5, 1.9, 0.5, 6.0);
        } else {
          for (let gz = iz0 + 3.4; gz <= iz1 - 2.6; gz += 3.2)
            for (let gx = ix0 + 3.0; gx <= ix1 - 2.8; gx += 3.8) tryPut(fl, 'shelf', gx, gz, 2.3, 1.9, 0.5, 0.95, true);
          tryDesk(fl, bcx, bcz, 1.8, 0.76, 0.8, 'both');
        }
        addPlants(fl, 2); addPosters(fl, 2);
      }
    } else if (kind === 'hall') {
      if (fl === 0) {
        lobbyLayout(fl, true);
        addBoardAt(0);
        for (let gx = ix0 + 3.6; gx <= ix1 - 3.4; gx += 4.2) tryPut(fl, 'counter', gx, bcz + 1.6, 0.65, 0.95, 0.65, 0.48, true);
      } else {
        const theme = ['meeting', 'reading', 'archive'][(seed + fl) % 3];
        if (theme === 'meeting') {
          if (tryDesk(fl, bcx, bcz, 3.6, 0.76, 1.2, 'z+')) for (const off of [-1.2, 0, 1.2]) addChair(fl, bcx + off, bcz - 0.92);
          addPlants(fl, 2);
        } else if (theme === 'reading') {
          for (let gz = iz0 + 3.3; gz <= iz1 - 2.5; gz += 3.5)
            for (let gx = ix0 + 3.2; gx <= ix1 - 3.2; gx += 3.8) tryDesk(fl, gx, gz, 1.8, 0.76, 0.8, 'both');
        } else {
          for (let gz = iz0 + 3.3; gz <= iz1 - 2.5; gz += 3.1)
            for (let gx = ix0 + 3.0; gx <= ix1 - 2.8; gx += 3.8) tryPut(fl, 'shelf', gx, gz, 2.2, 1.9, 0.5, 0.95, true);
        }
        addPosters(fl, 2); addCooler(fl);
      }
    } else if (kind === 'gym') {
      if (fl === 0) {
        for (let gz = iz0 + 4.2; gz <= iz1 - 3.2; gz += 4.7)
          for (let gx = ix0 + 4.2; gx <= ix1 - 4.2; gx += 5.8) { const r = [gx - 1.35, gx + 1.35, gz - 0.75, gz + 0.75]; if (fits(fl, r)) { W.furn.pingpong.push({ x: gx, y: ly, z: gz, sx: 1, sy: 1, sz: 1 }); rec.cols[fl].push({ x0: gx - 1.35, x1: gx + 1.35, z0: gz - 0.75, z1: gz + 0.75 }); placed[fl].push(r); } }
        for (const [sx_, sz_] of [[ix0 + 2.0, iz0 + 2.0], [ix1 - 2.0, iz0 + 2.0], [ix0 + 2.0, iz1 - 2.0], [ix1 - 2.0, iz1 - 2.0]]) tryPut(fl, 'sofa', sx_, sz_, 2.0, 0.8, 0.84, 0.4, true);
        // 更衣柜一排
        let glk = 0;
        for (let t = ix0 + 2.2; t <= ix1 - 2.2 && glk < 6; t += 0.72) {
          if (tryPut(fl, 'locker', t, iz0 + 0.82, 0.6, 1.9, 0.5, 0.95, true)) glk++;
        }
        wallShelves(fl, 1.4, 1.8, 0.5, 7.2);
        addPosters(fl, 3); addPlants(fl, 1);
      } else {
        for (let gz = iz0 + 3.2; gz <= iz1 - 2.5; gz += 3.1)
          for (let gx = ix0 + 3.0; gx <= ix1 - 2.8; gx += 3.8) tryPut(fl, 'shelf', gx, gz, 2.2, 1.9, 0.5, 0.95, true);
        tryDesk(fl, bcx, bcz, 1.9, 0.76, 0.85, 'both');
        addPosters(fl, 2);
      }
    } else {
      // 兜底
      lobbyLayout(fl, fl === 0);
    }
  }

  // 顶灯：每层两盏
  for (let fl = 0; fl < levels; fl++) {
    const ly = fl * FH + Math.min(3.1, Math.max(2.5, shellH - fl * FH - 0.35));
    for (const u of [-iw * 0.22, iw * 0.22]) W.lampsIn.push({ x: x + u, y: ly, z, sx: 1.8, sy: 0.07, sz: 0.5 });
  }

  W.interiors.push(rec);
  def.two = levels >= 2;
  def.inX2 = rvx; def.inZ2 = rvz;
  def.floorPts = [];
  for (let k = 1; k < levels; k++) def.floorPts.push({ k, x: rvx, z: rvz, minY: k * FH - 0.85 });
  addDoorSign(def, side);
}

// ---------------- 地形（草坡土丘）与水面 ----------------
function terrainY(x, z) {
  if (!W || !W.mounds || !W.mounds.length) return 0;
  let y = 0;
  for (const m of W.mounds) {
    const dx = x - m.x, dz = z - m.z;
    const d2 = (dx * dx + dz * dz) / (m.r * m.r);
    if (d2 < 1) { const t = 1 - d2; y += m.h * t * t * (3 - 2 * t); }
  }
  return y;
}
function lakeAt(x, z) {
  if (!W || !W.lakes) return null;
  for (const lk of W.lakes) {
    const dx = x - lk.x, dz = z - lk.z;
    if (dx * dx + dz * dz < (lk.r - 0.55) * (lk.r - 0.55)) return lk;
  }
  return null;
}
function buildMounds(geo, rand) {
  const outline = geo.outline[0];
  const clear = (x, z, r) => {
    if (!inRing(outline, x, z)) return false;
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * TAU;
      if (!inRing(outline, x + Math.cos(a) * (r + 5), z + Math.sin(a) * (r + 5))) return false;
    }
    for (const lm of geo.landmarks) {
      if (lm.k === 'plaza' && Math.hypot(x - lm.x, z - lm.z) < r + 32) return false;
      if (lm.k === 'lake' && Math.hypot(x - lm.x, z - lm.z) < r + (lm.r || 60) + 12) return false;
      if (lm.k === 'sport' && Math.abs(x - lm.x) < r + 64 && Math.abs(z - lm.z) < r + 44) return false;
    }
    for (const b of W.buildings) if (Math.abs(x - b.x) < r + b.w / 2 + 7 && Math.abs(z - b.z) < r + b.d / 2 + 7) return false;
    for (const rd of W.roads) if (segDist(x, z, rd) < r + rd.w / 2 + 5) return false;
    if (W.gate && Math.hypot(x - W.gate.x, z - W.gate.z) < r + 22) return false;
    for (const m of W.mounds) if (Math.hypot(x - m.x, z - m.z) < m.r + r + 6) return false;
    return true;
  };
  W.mounds = [];
  for (let t = 0; t < 420 && W.mounds.length < 3; t++) {
    const x = lerp(geo.bbox[0] + 15, geo.bbox[1] - 15, rand());
    const z = lerp(geo.bbox[2] + 15, geo.bbox[3] - 15, rand());
    const r = 13 + rand() * 8, h = 2.2 + rand() * 1.8;
    if (!clear(x, z, r)) continue;
    W.mounds.push({ x, z, r, h });
    const ba = rand() * TAU;
    W.benches.push({ x: x + Math.cos(ba) * r * 0.28, z: z + Math.sin(ba) * r * 0.28, ry: ba + Math.PI, hill: true });
    for (let i = 0; i < 10; i++) {
      const fa = rand() * TAU, fr = r * (0.12 + rand() * 0.5);
      W.flowers.push({ x: x + Math.cos(fa) * fr, y: 0.42, z: z + Math.sin(fa) * fr, s: 0.8 + rand() * 0.5, hue: rand(), hill: true });
    }
  }
}

function makeWaterMat() {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uNight: { value: S.night ? 1 : 0 },
      uSunDir: { value: new THREE.Vector3(-0.45, 0.55, 0.4).normalize() },
      uDeep: { value: new THREE.Color(0x113f50) }, uShallow: { value: new THREE.Color(0x3f9298) },
      uSkyTop: { value: new THREE.Color(0x5f9cc6) }, uSkyHor: { value: new THREE.Color(0xe9e2cd) },
      uSunCol: { value: new THREE.Color(0xfff1cf) },
      uNightTop: { value: new THREE.Color(0x081221) }, uNightHor: { value: new THREE.Color(0x1d2f4a) }
    },
    vertexShader: 'varying vec3 vWorld; varying vec2 vUv; void main(){ vUv = uv; vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }',
    fragmentShader: [
      'uniform float uTime; uniform float uNight;',
      'uniform vec3 uSunDir; uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uSkyTop; uniform vec3 uSkyHor; uniform vec3 uSunCol; uniform vec3 uNightTop; uniform vec3 uNightHor;',
      'varying vec3 vWorld; varying vec2 vUv;',
      'float wave(vec2 p, float t){',
      '  float h = 0.0;',
      '  h += sin(p.x * 0.42 + p.y * 0.21 + t * 1.05) * 0.50;',
      '  h += sin(p.x * -0.33 + p.y * 0.61 + t * 1.35) * 0.32;',
      '  h += sin(p.x * 0.85 + p.y * -0.47 + t * 1.9) * 0.16;',
      '  h += sin(p.x * 1.9 + p.y * 1.3 + t * 2.6) * 0.06;',
      '  return h;',
      '}',
      'void main(){',
      '  vec2 p = vWorld.xz; float t = uTime;',
      '  float e = 0.35;',
      '  float h0 = wave(p, t); float hx = wave(p + vec2(e, 0.0), t); float hz = wave(p + vec2(0.0, e), t);',
      '  vec3 n = normalize(vec3((h0 - hx) * 0.85, 1.0, (h0 - hz) * 0.85));',
      '  vec3 V = normalize(cameraPosition - vWorld);',
      '  float fres = pow(1.0 - max(dot(n, V), 0.0), 3.0);',
      '  vec3 R = reflect(-V, n);',
      '  float ry = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);',
      '  vec3 skyDay = mix(uSkyHor, uSkyTop, smoothstep(0.35, 0.95, ry));',
      '  vec3 skyNight = mix(uNightHor, uNightTop, smoothstep(0.35, 0.95, ry));',
      '  vec3 sky = mix(skyDay, skyNight, uNight);',
      '  float d = length(vUv - vec2(0.5)) * 2.0;',
      '  vec3 base = mix(uDeep, uShallow, smoothstep(0.45, 0.98, d));',
      '  base = mix(base, base * 0.45 + vec3(0.02, 0.03, 0.05), uNight * 0.75);',
      '  vec3 col = mix(base, sky, clamp(0.10 + fres * 0.74, 0.0, 0.85));',
      '  float sparkle = pow(max(dot(R, normalize(uSunDir)), 0.0), 90.0);',
      '  float sheen = pow(max(dot(R, normalize(uSunDir + vec3(0.0, 0.4, 0.0))), 0.0), 12.0);',
      '  float streak = smoothstep(0.86, 1.0, sin(p.x * 0.9 + p.y * 0.55 + t * 2.4) * 0.5 + 0.5);',
      '  float ripple = sin((p.x + p.y) * 2.6 + t * 3.1 + sin(p.x * 1.3 - t) * 1.4) * 0.5 + 0.5;',
      '  col += uSunCol * (sparkle * (1.0 - uNight * 0.5) * 2.0 + sheen * 0.14 * (1.0 - uNight * 0.6) + streak * 0.06 * (1.0 - uNight * 0.7) + ripple * 0.03 * (1.0 - uNight * 0.5));',
      '  col += vec3(0.05, 0.11, 0.12) * pow(1.0 - fres, 2.0) * (1.0 - uNight * 0.7);',
      '  float foam = smoothstep(0.93, 0.995, d + sin(p.x * 1.7 + p.y * 1.1 + t * 1.8) * 0.012 + sin(p.y * 2.3 - t * 2.2) * 0.01);',
      '  col = mix(col, mix(vec3(0.93, 0.97, 0.97), vec3(0.62, 0.72, 0.8), uNight), foam * 0.55);',
      '  gl_FragColor = vec4(col, 1.0);',
      '}'
    ].join('\n')
  });
  return mat;
}
let PINGPONG_GEO_CACHE = null;
function makePingPongGeo() {
  const parts = [];
  const P = (bw, bh, bd, px, py, pz, col) => parts.push({ geo: new THREE.BoxGeometry(bw, bh, bd), color: col, matrix: new THREE.Matrix4().makeTranslation(px, py, pz) });
  // 台面：深蓝底 + 白边线 + 中线
  P(2.7, 0.055, 1.5, 0, 0.75, 0, 0x1f5e82);
  P(2.72, 0.008, 0.03, 0, 0.781, 0.735, 0xf2f4f5); P(2.72, 0.008, 0.03, 0, 0.781, -0.735, 0xf2f4f5);
  P(0.03, 0.008, 1.47, 1.338, 0.781, 0, 0xf2f4f5); P(0.03, 0.008, 1.47, -1.338, 0.781, 0, 0xf2f4f5);
  P(2.67, 0.006, 0.02, 0, 0.782, 0, 0xf2f4f5);
  // 球网：白边 + 深色网面 + 立柱
  P(0.025, 0.16, 1.56, 0, 0.87, 0, 0x27323a);
  P(0.03, 0.022, 1.56, 0, 0.955, 0, 0xf2f4f5);
  P(0.05, 0.2, 0.05, 0, 0.885, 0.765, 0x2a2f34); P(0.05, 0.2, 0.05, 0, 0.885, -0.765, 0x2a2f34);
  // 桌腿 + 横撑
  for (const sx of [-1.05, 1.05]) for (const sz of [-0.55, 0.55]) P(0.07, 0.72, 0.07, sx, 0.36, sz, 0x2a2f34);
  P(0.06, 0.06, 1.18, -1.05, 0.3, 0, 0x2a2f34); P(0.06, 0.06, 1.18, 1.05, 0.3, 0, 0x2a2f34);
  const g = mergeGeosColored(parts);
  parts.forEach((p) => p.geo.dispose());
  g.userData.keep = true;
  return g;
}

// 选一扇门朝向最近的路
function pickDoorSide(def) {
  const sides = [['S', 0, 1], ['N', 0, -1], ['E', 1, 0], ['W', -1, 0]];
  let best = 'S', bestD = 1e9;
  for (const [sd, nx, nz] of sides) {
    const mx = def.x + nx * (nx ? def.w / 2 : 0);
    const mz = def.z + nz * (nz ? def.d / 2 : 0);
    let dd = 1e9;
    for (const r of W.roads) dd = Math.min(dd, segDist(mx, mz, r));
    if (dd < bestD) { bestD = dd; best = sd; }
  }
  return best;
}

function findInterior(x, z) {
  if (!W || !W.interiors) return null;
  for (const r of W.interiors) if (x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1) return r;
  return null;
}
function insideBuilding(x, z) { return !!findInterior(x, z); }
function nearAnyDoor(x, z, rad) {
  if (!W || !W.doors) return false;
  for (const d of W.doors) if (Math.hypot(x - d.cx, z - d.cz) < rad) return true;
  return false;
}
// 脚下支撑高度；返回 -1 表示该处上不去（楼梯侧面/楼层间空隙）
function floorAt(x, z, curY) {
  const r = findInterior(x, z);
  if (!r) return terrainY(x, z);
  if (r.stair) {
    const v = stairSupport(r.stair, x, z, curY);
    if (v !== null) return v;
  }
  const k = Math.round(curY / FH);
  if (k >= 1 && k < r.levels && curY > k * FH - 0.95) return k * FH;
  return 0;
}

// ============================================================
// 招牌 / 地标 / 武理校园味
// ============================================================
function makeSignMesh(text, sub, wM, hM, opt) {
  opt = opt || {};
  const cw = 512, ch = clamp(Math.round(512 * hM / wM), 56, 512);
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  const g = c.getContext('2d');
  if (opt.bg !== 'none') {
    g.fillStyle = opt.bg || '#7c1f1a'; g.fillRect(0, 0, cw, ch);
    g.strokeStyle = opt.border || '#e8bf7a'; g.lineWidth = Math.max(3, ch * 0.06);
    g.strokeRect(g.lineWidth * 0.8, g.lineWidth * 0.8, cw - g.lineWidth * 1.6, ch - g.lineWidth * 1.6);
  }
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const fs = sub ? ch * 0.52 : ch * 0.64;
  g.font = '800 ' + Math.round(fs) + 'px "STKaiti","KaiTi","PingFang SC","Microsoft YaHei",serif';
  g.fillStyle = opt.color || '#f6e2b0';
  g.fillText(text, cw / 2, sub ? ch * 0.42 : ch * 0.52, cw * 0.9);
  if (sub) {
    g.font = '600 ' + Math.round(ch * 0.19) + 'px "PingFang SC","Microsoft YaHei",sans-serif';
    g.fillStyle = opt.subColor || 'rgba(246,226,176,.82)';
    g.fillText(sub, cw / 2, ch * 0.8, cw * 0.86);
  }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, toneMapped: false });
  return new THREE.Mesh(new THREE.PlaneGeometry(wM, hM), mat);
}
function wallSign(text, sub, x, y, z, ry, wM, hM, opt) {
  const m = makeSignMesh(text, sub, wM, hM, opt);
  m.position.set(x, y, z); m.rotation.y = ry;
  W.group.add(m);
  return m;
}
function addDoorSign(def, side) {
  const off = 0.5 + 0.07;
  const sideSign = side === 'S' ? [def.x, 0, def.z + def.d / 2 + off, 0]
    : side === 'N' ? [def.x, 0, def.z - def.d / 2 - off, Math.PI]
    : side === 'E' ? [def.x + def.w / 2 + off, 0, def.z, Math.PI / 2]
    : [def.x - def.w / 2 - off, 0, def.z, -Math.PI / 2];
  const w = Math.min(13, Math.max(6.4, def.name.length * 1.5 + 2.4));
  const KIND_EN = { library: 'LIBRARY', gym: 'GYM', dorm: 'DORM', office: 'OFFICE', hall: 'HALL', study: 'TEACHING BLDG' };
  const lv = def.levels || def.floors || 2;
  const sub = (KIND_EN[def.kind] || 'WHUT') + ' · ' + lv + ' 层 · 可进入';
  wallSign(def.name, sub, sideSign[0], DOOR_H + 1.95, sideSign[2], sideSign[3], w, 1.3, { bg: def.kind === 'library' ? '#173a5a' : def.kind === 'dorm' ? '#5a3a1c' : def.kind === 'gym' ? '#1d4a3a' : '#7c1f1a', border: '#e8bf7a' });
}

// ---- 广场中心：喷泉 / 飞马 / 船锚 ----
function buildFountain(cx, cz) {
  const g = new THREE.Group(); g.position.set(cx, 0, cz);
  const basin = new THREE.Mesh(new THREE.CylinderGeometry(7.4, 7.9, 0.6, 36), MAT.stone); basin.position.y = 0.3; basin.castShadow = true; g.add(basin);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(7.4, 0.3, 8, 40), MAT.stoneDark); rim.rotation.x = Math.PI / 2; rim.position.y = 0.62; g.add(rim);
  const water = new THREE.Mesh(new THREE.CylinderGeometry(7.1, 7.1, 0.5, 36), MAT.water); water.position.y = 0.38; g.add(water);
  const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.5, 1.4, 16), MAT.stone); pillar.position.y = 1.25; g.add(pillar);
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(2.9, 1.0, 0.55, 24), MAT.stone); bowl.position.y = 2.25; bowl.castShadow = true; g.add(bowl);
  const bw = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 0.12, 24), MAT.water); bw.position.y = 2.55; g.add(bw);
  const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.24, 2.2, 8), MAT.stone); spout.position.y = 3.55; g.add(spout);
  const jets = [];
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * TAU;
    const j = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.11, 1.5, 6), MAT.jet);
    j.position.set(Math.cos(a) * 2.0, 3.25, Math.sin(a) * 2.0);
    g.add(j); jets.push(j);
  }
  const top = new THREE.Mesh(new THREE.ConeGeometry(0.36, 1.8, 8), MAT.jet); top.position.y = 4.85; g.add(top);
  W.group.add(g);
  W.circles.push({ x: cx, z: cz, r: 8.6 });
  W.jets = jets;
}

function buildHorse(cx, cz) {
  const root = new THREE.Group(); root.position.set(cx, 0, cz);
  const B = MAT.v13Horse || (MAT.v13Horse = new THREE.MeshStandardMaterial({ color: 0xdde3e9, roughness: 0.26, metalness: 0.82 }));
  const B2 = B;
  [[5.4, 0.26, 0.13], [4.5, 0.26, 0.39], [3.7, 0.26, 0.65]].forEach(([r, h, y]) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r + 0.1, h, 30), MAT.stone);
    m.position.y = y; m.castShadow = true; m.receiveShadow = true; root.add(m);
  });
  const ped = new THREE.Mesh(new THREE.BoxGeometry(2.7, 3.0, 2.7), MAT.stone); ped.position.y = 0.78 + 1.5; ped.castShadow = true; root.add(ped);
  const plaque = wallSign('飞马', null, cx, 2.1, cz + 1.37, 0, 1.5, 0.7, { bg: '#5e1a15' });
  // 飞马：立姿、展翅
  const horse = new THREE.Group(); horse.position.y = 3.8; horse.scale.setScalar(0.92); root.add(horse);
  const add = (w, h, d, x, y, z, rx, ry, rz, mat) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat || B);
    m.position.set(x, y, z); m.rotation.set(rx || 0, ry || 0, rz || 0); m.castShadow = true; horse.add(m); return m;
  };
  const cyl = (r1, r2, h, x, y, z, rx, rz) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, 8), B);
    m.position.set(x, y, z); m.rotation.x = rx || 0; m.rotation.z = rz || 0; m.castShadow = true; horse.add(m); return m;
  };
  add(0.95, 1.05, 2.5, 0, 1.55, 0.1);
  add(1.0, 1.15, 0.85, 0, 1.74, -1.02);
  add(0.56, 1.25, 0.62, 0, 2.46, -1.38, 0.5);
  add(0.46, 0.46, 1.0, 0, 2.94, -1.84, 0.16);
  add(0.33, 0.33, 0.45, 0, 2.8, -2.34, 0.2);
  add(0.1, 0.3, 0.1, 0.15, 3.26, -1.68); add(0.1, 0.3, 0.1, -0.15, 3.26, -1.68);
  // 四条腿：后腿站直，右前腿站直，左前腿抬起
  cyl(0.15, 0.11, 1.45, 0.36, 0.72, 0.92, 0.06, 0);
  cyl(0.15, 0.11, 1.45, -0.36, 0.72, 0.92, 0.06, 0);
  cyl(0.13, 0.1, 1.45, 0.36, 0.72, -0.95, 0, 0);
  cyl(0.13, 0.1, 1.4, -0.46, 1.35, -1.45, -0.9, 0.15);
  add(0.3, 0.16, 0.36, 0.36, 0.08, -0.9); add(0.3, 0.16, 0.36, -0.36, 0.08, 0.84);
  // 尾巴
  cyl(0.09, 0.05, 1.5, 0, 1.85, 1.55, 1.0, 0);
  // 翅膀
  for (const s of [-1, 1]) {
    const wg = new THREE.Group();
    wg.position.set(s * 0.42, 2.22, -0.3);
    wg.rotation.set(0.12, -s * 0.35, s * 0.86);
    horse.add(wg);
    for (let i = 0; i < 4; i++) {
      const len = 2.9 - i * 0.5;
      const fm = new THREE.Mesh(new THREE.BoxGeometry(len, 0.52 - i * 0.07, 0.1), i === 3 ? (MAT.v13HorseDark || (MAT.v13HorseDark = new THREE.MeshStandardMaterial({ color: 0xb9c2cb, roughness: 0.32, metalness: 0.78 }))) : B);
      fm.position.set(s * len * 0.5, 0.08 + i * 0.14, -i * 0.16);
      fm.rotation.z = s * (0.26 - i * 0.05);
      fm.castShadow = true; wg.add(fm);
    }
  }
  root.rotation.y = 2.2;
  W.group.add(root);
  W.circles.push({ x: cx, z: cz, r: 5.8 });
  return plaque;
}

function buildAnchor(cx, cz) {
  const root = new THREE.Group(); root.position.set(cx, 0, cz);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.5, 0.3, 24), MAT.stone); base.position.y = 0.15; base.receiveShadow = true; root.add(base);
  const ped = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.0, 2.8), MAT.stoneDark); ped.position.y = 0.8; ped.castShadow = true; root.add(ped);
  const a = new THREE.Group(); a.position.y = 1.35; a.rotation.y = 0.55; root.add(a);
  const B = MAT.v13Anchor || (MAT.v13Anchor = new THREE.MeshStandardMaterial({ color: 0xeef1f2, roughness: 0.46, metalness: 0.32 }));
  const shank = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 5.2, 10), B); shank.position.y = 2.7; shank.castShadow = true; a.add(shank);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.13, 8, 20), B); ring.position.y = 5.55; ring.castShadow = true; a.add(ring);
  const stock = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.26, 0.26), B); stock.position.y = 4.75; stock.castShadow = true; a.add(stock);
  for (const sx of [-1, 1]) { const cap = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.44, 0.44), B); cap.position.set(sx * 1.75, 4.75, 0); a.add(cap); }
  const arms = new THREE.Mesh(new THREE.TorusGeometry(2.25, 0.24, 8, 22, Math.PI), B);
  arms.rotation.z = Math.PI; arms.position.y = 2.35; arms.castShadow = true; a.add(arms);
  for (const sx of [-1, 1]) {
    const fl = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.3, 4), B);
    fl.scale.z = 0.4; fl.position.set(sx * 2.2, 2.72, 0); fl.rotation.z = -sx * 0.45; fl.castShadow = true; a.add(fl);
  }
  W.group.add(root);
  W.circles.push({ x: cx, z: cz, r: 3.6 });
}

// ---- 校训石 ----
function buildMottoStone(x, z, ry) {
  const faceTex = canvasTex(512, 164, (g, w, h) => {
    g.fillStyle = '#bdb6a6'; g.fillRect(0, 0, w, h);
    const r = rng(31);
    for (let i = 0; i < 160; i++) { g.fillStyle = r() < 0.5 ? 'rgba(90,84,72,.16)' : 'rgba(240,235,220,.18)'; g.fillRect(r() * w, r() * h, 2 + r() * 6, 1 + r() * 3); }
    g.fillStyle = '#9c2c20'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '800 62px "STKaiti","KaiTi","PingFang SC","Microsoft YaHei",serif';
    g.fillText('厚德博学  追求卓越', w / 2, h * 0.5, w * 0.9);
  });
  const matFace = new THREE.MeshStandardMaterial({ map: faceTex, roughness: 0.9 });
  const m = new THREE.Mesh(new THREE.BoxGeometry(5.4, 1.72, 0.8), [MAT.stone, MAT.stone, MAT.stone, MAT.stone, matFace, matFace]);
  m.position.set(x, 0.86, z); m.rotation.y = ry; m.castShadow = true; m.receiveShadow = true;
  W.group.add(m);
  const base = new THREE.Mesh(new THREE.BoxGeometry(5.9, 0.22, 1.3), MAT.stoneDark);
  base.position.set(x, 0.11, z); base.rotation.y = ry; W.group.add(base);
  addOBB(x, z, 5.8, 1.2, ry);
}

// ---- 体育场：跑道、球场、看台、球门、灯杆 ----
function buildSportsField(lm) {
  const x = lm.x, z = lm.z;
  (W.sportsOcc = W.sportsOcc || []).push({ x, z });
  const rr = (g, px, py, pw, ph, r) => {
    g.beginPath(); g.moveTo(px + r, py);
    g.arcTo(px + pw, py, px + pw, py + ph, r); g.arcTo(px + pw, py + ph, px, py + ph, r);
    g.arcTo(px, py + ph, px, py, r); g.arcTo(px, py, px + pw, py, r); g.closePath();
  };
  const tex = canvasTex(1024, 640, (g, w, h) => {
    g.fillStyle = '#b8503e'; g.fillRect(0, 0, w, h);
    // 跑道分道线
    g.strokeStyle = 'rgba(255,255,255,.82)'; g.lineWidth = 2.5;
    for (let i = 0; i < 6; i++) { const p = 14 + i * 16; rr(g, p, p, w - 2 * p, h - 2 * p, 230 - i * 14); g.stroke(); }
    // 内场草地
    rr(g, 110, 110, w - 220, h - 220, 128); g.fillStyle = '#4f8f52'; g.fill();
    // 条纹
    for (let i = 0; i < 8; i += 2) { g.save(); rr(g, 110, 110, w - 220, h - 220, 128); g.clip(); g.fillStyle = 'rgba(255,255,255,.045)'; g.fillRect(110 + i * 100, 110, 100, h - 220); g.restore(); }
    g.strokeStyle = 'rgba(255,255,255,.88)'; g.lineWidth = 4;
    g.strokeRect(178, 162, 668, 316);
    g.beginPath(); g.moveTo(512, 162); g.lineTo(512, 478); g.stroke();
    g.beginPath(); g.arc(512, 320, 64, 0, TAU); g.stroke();
    g.beginPath(); g.arc(512, 320, 5, 0, TAU); g.fillStyle = '#fff'; g.fill();
    g.strokeRect(178, 240, 96, 160); g.strokeRect(750, 240, 96, 160);
    g.strokeRect(178, 285, 38, 70); g.strokeRect(808, 285, 38, 70);
    g.beginPath(); g.arc(274, 320, 42, -Math.PI / 2.2, Math.PI / 2.2); g.stroke();
    g.beginPath(); g.arc(750, 320, 42, Math.PI - Math.PI / 2.2, Math.PI + Math.PI / 2.2); g.stroke();
  });
  const field = new THREE.Mesh(new THREE.PlaneGeometry(132, 82).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 }));
  field.position.set(x, 0.045, z); field.receiveShadow = true; W.group.add(field);

  // 看台（两侧）
  for (const sz of [-1, 1]) {
    const g = new THREE.Group(); g.position.set(x, 0, z + sz * 42);
    for (let i = 0; i < 3; i++) {
      const tier = new THREE.Mesh(new THREE.BoxGeometry(74, 0.9 + i * 1.15, 2.7), MAT.stand);
      tier.position.set(0, (0.9 + i * 1.15) / 2, sz * i * 2.6); tier.castShadow = true; tier.receiveShadow = true; g.add(tier);
      const seat = new THREE.Mesh(new THREE.BoxGeometry(74, 0.22, 0.55), MAT.seat);
      seat.position.set(0, 1.0 + i * 1.15, sz * (i * 2.6 - 0.9)); g.add(seat);
    }
    const back = new THREE.Mesh(new THREE.BoxGeometry(74, 6.0, 0.7), MAT.stand);
    back.position.set(0, 3.0, sz * 8.5); back.castShadow = true; g.add(back);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(76, 0.28, 11), MAT.canopy);
    roof.position.set(0, 7.0, sz * 3.4); roof.castShadow = true; g.add(roof);
    for (const px of [-35, -12, 12, 35]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 6.9, 8), MAT.pole);
      col.position.set(px, 3.45, sz * 8.2); g.add(col);
    }
    W.group.add(g);
    W.colliders.push({ x0: x - 37, x1: x + 37, z0: z + sz * 42 - 1.6, z1: z + sz * 42 + 9.2 });
  }
  // 球门
  const goalParts = [];
  const gx = 52;
  for (const sx of [-1, 1]) {
    const ox = x + sx * gx;
    boxPart(goalParts, 0.16, 2.5, 0.16, ox, 1.25, z - 3.6);
    boxPart(goalParts, 0.16, 2.5, 0.16, ox, 1.25, z + 3.6);
    boxPart(goalParts, 0.16, 0.16, 7.36, ox, 2.5, z);
  }
  const gm = new THREE.Mesh(mergeGeos(goalParts), MAT.matWhite); W.group.add(gm);
  goalParts.forEach((p) => { if (!p.shared) p.geo.dispose(); });
  // 四角灯杆
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const px = x + sx * 60, pz = z + sz * 36;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.26, 15, 8), MAT.pole);
    pole.position.set(px, 7.5, pz); W.group.add(pole);
    const head = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.1, 0.5), MAT.bulb);
    head.position.set(px - sx * 0.8, 14.6, pz); head.lookAt(x, 2, z); W.group.add(head);
    W.circles.push({ x: px, z: pz, r: 0.35 });
  }
  // 百米冲刺：起点绿旗 + 终点红旗
  const gx0 = x - 56, gz0 = z - 34, gx1 = x + 56, gz1 = z - 34;
  for (const [fx, fz, colr] of [[gx0, gz0, 0x3f8f4f], [gx1, gz1, 0xc8322a]]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 2.6, 6), MAT.pole);
    pole.position.set(fx, 1.3, fz); pole.castShadow = true; W.group.add(pole);
    const cloth = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.6), new THREE.MeshStandardMaterial({ color: colr, roughness: 0.8, side: THREE.DoubleSide }));
    cloth.position.set(fx + 0.49, 2.28, fz); W.group.add(cloth);
    W.circles.push({ x: fx, z: fz, r: 0.18 });
  }
  W.interacts.push({ type: 'run', x: gx0 + 1.3, z: gz0, r: 3.4, label: '百米冲刺（限时 20 秒）', short: '冲刺', icon: '🏃' });
  W.runGoal = { x: gx1, z: gz1 };
}

// ---- 湖泊：亭子、亲水栈道、荷叶 ----
function buildLakeExtras(geo, rand) {
  for (const lk of W.lakes) {
    const a = 0.6 + (hashStr(geo.key + lk.name) % 100) / 100 + 0.6;
    const px = lk.x + Math.cos(a) * (lk.r + 8.5), pz = lk.z + Math.sin(a) * (lk.r + 8.5);
    // 亭子
    const pav = new THREE.Group(); pav.position.set(px, 0, pz);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 3.9, 0.16, 8), MAT.stone); base.position.y = 0.08; base.receiveShadow = true; pav.add(base);
    for (let i = 0; i < 6; i++) {
      const c = i / 6 * TAU + Math.PI / 6;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 3.5, 8), MAT.matRed);
      col.position.set(Math.cos(c) * 2.7, 1.9, Math.sin(c) * 2.7); col.castShadow = true; pav.add(col);
      W.circles.push({ x: px + Math.cos(c) * 2.7, z: pz + Math.sin(c) * 2.7, r: 0.3 });
    }
    const beam = new THREE.Mesh(new THREE.TorusGeometry(2.75, 0.13, 6, 24), MAT.matRed);
    beam.rotation.x = Math.PI / 2; beam.position.y = 3.55;
    pav.add(beam);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(4.6, 2.1, 6), MAT.matGreenRoof);
    roof.position.y = 4.75; roof.rotation.y = Math.PI / 6; roof.castShadow = true; pav.add(roof);
    const finial = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.9, 6), MAT.gold); finial.position.y = 6.2; pav.add(finial);
    // 匾额
    const trim = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.16, 0.16), MAT.matRed); trim.position.y = 3.65; pav.add(trim);
    W.group.add(pav);
    // 栈道（从亭子往湖边走一段，在岸边）
    const dx = lk.x - px, dz = lk.z - pz, dl = Math.hypot(dx, dz) || 1;
    const ux = dx / dl, uz = dz / dl;
    const deck = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.2, 9.5), MAT.matWood);
    deck.position.set(px + ux * 6.2, 0.14, pz + uz * 6.2);
    deck.rotation.y = Math.atan2(ux, uz) + Math.PI / 2;
    deck.receiveShadow = true; W.group.add(deck);
    for (const s of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.75, 9.5), MAT.matWood);
      rail.position.set(px + ux * 6.2 + (-uz) * 1.55 * s, 0.55, pz + uz * 6.2 + ux * 1.55 * s);
      rail.rotation.y = deck.rotation.y; W.group.add(rail);
    }
    // 荷叶
    for (let i = 0; i < 30; i++) {
      const ang = rand() * TAU, rr2 = lk.r * (0.55 + rand() * 0.36);
      W.lotus.push({ x: lk.x + Math.cos(ang) * rr2, z: lk.z + Math.sin(ang) * rr2, s: 0.45 + rand() * 0.45, hue: rand() });
    }
    // 湖边花坛
    for (let i = 0; i < 6; i++) {
      const fa = a + Math.PI + (i - 2.5) * 0.42;
      const fx = lk.x + Math.cos(fa) * (lk.r + 3.2), fz = lk.z + Math.sin(fa) * (lk.r + 3.2);
      W.flowerBeds.push({ x: fx, z: fz, ry: -fa });
      for (let k = 0; k < 4; k++) W.flowers.push({ x: fx + (rand() - 0.5) * 1.7, y: 0.42, z: fz + (rand() - 0.5) * 0.6, s: 0.8 + rand() * 0.5, hue: rand() });
    }
  }
}

// ---- 校门 ----
function buildGate(geo) {
  const cands = W.roads.filter((r) => !r.ring);
  if (!cands.length) return;
  let main = cands.slice().sort((a, b) => b.w - a.w)[0];
  const L = Math.hypot(main.x2 - main.x1, main.z2 - main.z1);
  if (L < 60) return;
  const bb = geo.bbox;
  const edge = (x, z) => Math.min(x - bb[0], bb[1] - x, z - bb[2], bb[3] - z);
  const e1 = edge(main.x1, main.z1), e2 = edge(main.x2, main.z2);
  let ex = main.x1, ez = main.z1, ox = main.x2, oz = main.z2;
  if (e2 < e1) { ex = main.x2; ez = main.z2; ox = main.x1; oz = main.z1; }
  let ux = ex - ox, uz = ez - oz; const ul = Math.hypot(ux, uz) || 1; ux /= ul; uz /= ul;
  const cx = ex - ux * 14, cz = ez - uz * 14;
  const g = new THREE.Group(); g.position.set(cx, 0, cz);
  g.rotation.y = Math.atan2(ux, uz);
  const half = main.w / 2 + 2.4;
  // 门柱
  for (const s of [-1, 1]) {
    const pil = new THREE.Mesh(new THREE.BoxGeometry(1.8, 7.6, 1.8), MAT.stone);
    pil.position.set(s * half, 3.8, 0); pil.castShadow = true; pil.receiveShadow = true; g.add(pil);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.45, 2.3), MAT.stoneDark); cap.position.set(s * half, 7.82, 0); g.add(cap);
    const base = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.9, 2.2), MAT.stoneDark); base.position.set(s * half, 0.45, 0); g.add(base);
    // 世界坐标碰撞
    const wx = cx + Math.cos(g.rotation.y) * s * half, wz = cz - Math.sin(g.rotation.y) * s * half;
    addOBB(wx, wz, 2.3, 2.3, g.rotation.y);
  }
  // 横梁
  const beamW = (half + 1.2) * 2;
  const beam = new THREE.Mesh(new THREE.BoxGeometry(beamW, 1.9, 1.0), MAT.matRed);
  beam.position.set(0, 8.55, 0); beam.castShadow = true; g.add(beam);
  const beamTop = new THREE.Mesh(new THREE.BoxGeometry(beamW + 1.2, 0.32, 1.4), MAT.matGreenRoof);
  beamTop.position.set(0, 9.65, 0); g.add(beamTop);
  const signF = makeSignMesh('武汉理工大学', 'WUHAN UNIVERSITY OF TECHNOLOGY', beamW - 1.2, 1.65, { bg: '#7c1f1a', emissive: 0.5 });
  signF.position.set(0, 8.55, 0.52); g.add(signF);
  const signB = makeSignMesh('武汉理工大学', 'WUHAN UNIVERSITY OF TECHNOLOGY', beamW - 1.2, 1.65, { bg: '#7c1f1a', emissive: 0.5 });
  signB.position.set(0, 8.55, -0.52); signB.rotation.y = Math.PI; g.add(signB);
  // 道闸：一根红黄栏杆从一侧门柱伸向车道
  {
    const armLen = Math.min(main.w * 0.46, 5.4);
    const gx = half - 0.75;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.36, 1.35, 0.36), MAT.matFrameDark);
    post.position.set(gx, 0.68, 1.9); post.castShadow = true; g.add(post);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(armLen, 0.11, 0.11), new THREE.MeshStandardMaterial({ color: 0xd8b23a, roughness: 0.6 }));
    arm.position.set(gx - armLen / 2, 1.22, 1.9); g.add(arm);
    for (let i = 0; i < 4; i++) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.13, 0.13), new THREE.MeshStandardMaterial({ color: 0xb83a2c, roughness: 0.6 }));
      band.position.set(gx - armLen + 0.55 + i * armLen / 4, 1.22, 1.9); g.add(band);
    }
  }
  // 门卫室：门柱外侧的小房子
  {
    const guard = new THREE.Group(); guard.position.set(half + 3.6, 0, -2.4); g.add(guard);
    const gbody = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.7, 2.6), MAT.matWhite); gbody.position.y = 1.35; gbody.castShadow = true; gbody.receiveShadow = true; guard.add(gbody);
    const groof = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.24, 3.2), MAT.matRed); groof.position.y = 2.82; groof.castShadow = true; guard.add(groof);
    const gwin = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.1, 0.06), MAT.carGlass); gwin.position.set(-0.35, 1.72, 1.32); guard.add(gwin);
    const gwin2 = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.1, 1.4), MAT.carGlass); gwin2.position.set(-1.62, 1.72, 0); guard.add(gwin2);
    const gsign = makeSignMesh('门卫室', null, 1.2, 0.34, { bg: '#1f4f8a', emissive: 0.3 });
    gsign.position.set(0, 2.4, 1.33); guard.add(gsign);
    const lx = half + 3.6, lz = -2.4, c = Math.cos(g.rotation.y), sn = Math.sin(g.rotation.y);
    addOBB(cx + lx * c + lz * sn, cz - lx * sn + lz * c, 3.4, 2.8, g.rotation.y);
  }
  W.group.add(g);
  W.gate = { x: cx, z: cz, ry: g.rotation.y };
}

// ---- 广场 ----
function buildPlaza(lm, geo) {
  const cx = lm.x, cz = lm.z, key = geo.key;
  // 广场石材铺地
  if (!MAT.paving) MAT.paving = new THREE.MeshStandardMaterial({ color: 0xd2cbb9, roughness: 0.95 });
  const pave = new THREE.Mesh(new THREE.CircleGeometry(26, 48).rotateX(-Math.PI / 2), MAT.paving);
  pave.position.set(cx, 0.035, cz); pave.receiveShadow = true; W.group.add(pave);
  const ringA = new THREE.Mesh(new THREE.RingGeometry(25.3, 26.4, 48).rotateX(-Math.PI / 2), MAT.stoneDark);
  ringA.position.set(cx, 0.05, cz); W.group.add(ringA);
  const ringB = new THREE.Mesh(new THREE.RingGeometry(13.9, 14.5, 40).rotateX(-Math.PI / 2), MAT.stoneDark);
  ringB.position.set(cx, 0.05, cz); W.group.add(ringB);
  if (key === 'mafangshan') buildHorse(cx, cz);
  else if (key === 'yujiatou') buildAnchor(cx, cz);
  else buildFountain(cx, cz);
  // 周边长椅
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * TAU + 0.45;
    W.benches.push({ x: cx + Math.cos(a) * 15.8, z: cz + Math.sin(a) * 15.8, ry: Math.atan2(-Math.cos(a), -Math.sin(a)) });
  }
  // 花坛一圈
  for (let i = 0; i < 26; i++) {
    const a = i / 26 * TAU;
    const fx = cx + Math.cos(a) * 22.5, fz = cz + Math.sin(a) * 22.5;
    if (W.roads.some((r) => segDist(fx, fz, r) < r.w / 2 + 1)) continue;
    W.flowerBeds.push({ x: fx, z: fz, ry: -a + Math.PI / 2 });
    const r = rng(hashStr(key + i) + 5);
    for (let k = 0; k < 4; k++) W.flowers.push({ x: fx + (r() - 0.5) * 1.8, y: 0.42, z: fz + (r() - 0.5) * 0.6, s: 0.8 + r() * 0.55, hue: r() });
  }
  // 校训石
  const ma = -1.25;
  buildMottoStone(cx + Math.cos(ma) * 13.2, cz + Math.sin(ma) * 13.2, Math.atan2(-Math.cos(ma), -Math.sin(ma)));
  // 旗杆
  const fa = 2.1;
  for (let i = 0; i < 3; i++) {
    const a = fa + i * 0.14;
    const fx = cx + Math.cos(a) * 12.4, fz = cz + Math.sin(a) * 12.4;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 11, 8), MAT.matWhite);
    pole.position.set(fx, 5.5, fz); W.group.add(pole);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.7), MAT.matFlag);
    flag.position.set(fx + Math.cos(a + 1.57) * 1.35, 10.0, fz + Math.sin(a + 1.57) * 1.35);
    flag.rotation.y = -(a + 1.57) + 1.57; W.group.add(flag);
    W.circles.push({ x: fx, z: fz, r: 0.25 });
    (W.flags = W.flags || []).push(flag);
  }
  // 广场灯
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * TAU + 0.1;
    const lx = cx + Math.cos(a) * 19.8, lz = cz + Math.sin(a) * 19.8;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 4.6, 6), MAT.pole);
    pole.position.set(lx, 2.3, lz); W.group.add(pole);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 6), MAT.bulb);
    bulb.position.set(lx, 4.75, lz); W.group.add(bulb);
    W.circles.push({ x: lx, z: lz, r: 0.25 });
  }
}

// ---------------- 真实楼名池（对照 720yun 实景与学校命名方案） ----------------
const REAL_NAMES = {
  nanhu: {
    study: ['博学主楼', '博学东楼', '博学西楼', '博学北楼', '厚德楼', '立德楼', '立功楼', '立言楼', '立行楼', '立心楼', '笃行楼', '卓越楼', '明理楼', '崇实楼', '敏行楼', '博雅楼', '格物楼', '致知楼'],
    dorm: ['卓园1舍', '卓园2舍', '卓园3舍', '卓园4舍', '卓园5舍', '越园1舍', '越园2舍', '越园3舍', '越园4舍', '越园5舍', '越园6舍', '越园7舍', '智园1舍', '智园2舍', '智园3舍', '智园4舍', '智园5舍', '智园6舍', '智园7舍', '智园8舍', '智园9舍', '慧园1舍', '慧园2舍', '慧园3舍', '慧园4舍', '慧园5舍', '慧园6舍'],
    office: ['大创园·立德楼', '大创园·立功楼', '大创园·立言楼', '大创园·立行楼', '大创园·立心楼', '大学生素质教育中心', '国际学术交流中心', '南湖行政楼', '南湖服务中心', '学术报告中心'],
    gym: ['南湖体育馆', '南湖游泳馆', '南湖训练馆', '南湖羽毛球馆', '南湖篮球馆', '南湖排球馆', '南湖健身房', '南湖体测中心', '南湖运动馆', '南湖综合馆', '南湖体育附楼', '南湖风雨操场']
  },
  mafangshan: {
    study: ['德生楼', '武工楼', '致远楼', '求实楼', '弘毅楼', '逸夫楼', '润章楼', '修吉楼', '工大楼', '珞樱楼', '思源楼', '西院教学楼', '东院教学楼', '西实验楼', '励志楼', '明德楼', '博文楼', '正心楼', '诚意楼', '修身楼'],
    dorm: ['西1舍', '西2舍', '西3舍', '西4舍', '西5舍', '西6舍', '西7舍', '西8舍', '西9舍', '西10舍', '西11舍', '西12舍', '西13舍', '西14舍', '东1舍', '东2舍', '东3舍', '东4舍', '东5舍', '东6舍', '东7舍', '东8舍', '东9舍', '东10舍', '东11舍', '东12舍', '东13舍', '东14舍', '东15舍', '东16舍'],
    office: ['爱特楼', '光纤中心', '材料学院楼', '马房山大厦', '莘子苑食堂', '马房山办公楼', '西院活动中心', '校友之家'],
    gym: ['西院体育馆', '马房山体育馆', '马房山训练馆', '西院羽毛球馆', '西院篮球馆', '西院健身房', '西院游泳馆', '西院体测中心', '西院运动馆', '西院综合馆', '马房山活动馆', '马房山综合馆']
  },
  yujiatou: {
    study: ['余区教学大楼', '余区图书馆', '航运楼', '船海楼', '交通楼', '物流楼', '能动力学楼', '法学楼', '远航楼', '扬帆楼', '启航楼', '笃学楼'],
    dorm: ['余区1舍', '余区2舍', '余区3舍', '余区4舍', '余区5舍', '余区6舍', '余区7舍', '余区8舍', '余区9舍', '余区10舍', '余区11舍', '余区12舍', '余区13舍', '余区14舍', '余区15舍', '余区16舍', '余区17舍', '余区18舍', '余区19舍', '余区20舍', '余区21舍', '余区22舍'],
    office: ['余家头办公楼', '水运楼', '轮机楼', '余区活动中心', '余区行政楼', '余区服务中心', '余区科研楼', '余区档案馆'],
    gym: ['余区体育馆', '余区训练馆', '余区游泳馆', '余区羽毛球馆', '余区篮球馆', '余区排球馆', '余区健身房', '余区体测中心', '余区运动馆', '余区综合馆', '余区风雨操场', '余区体育附楼', '余区综合训练馆', '余区体育中心', '余区水上训练馆', '余区健身中心', '余区球类馆', '余区体育综合楼']
  }
};
const REAL_STYLE = {
  '德生楼': 'glass', '爱特楼': 'glass', '光纤中心': 'glass', '弘毅楼': 'glass',
  '武工楼': 'greenroof', '求实楼': 'yellow', '余区教学大楼': 'soviet',
  '大创园·立德楼': 'glass', '大创园·立功楼': 'glass', '大创园·立言楼': 'glass', '大创园·立行楼': 'glass', '大创园·立心楼': 'glass',
  '润章楼': 'brick', '修吉楼': 'plaster'
};
const REAL_FLOORS = { '德生楼': 7, '爱特楼': 9, '弘毅楼': 6, '博学主楼': 5 };

// ---------------- 建筑布局 ----------------
function buildBuildings(geo, rand) {
  const outline = geo.outline[0];
  const occ = [];
  const rects = [];
  const nearRoad = (x, z, gap) => W.roads.some((r) => segDist(x, z, r) < r.w / 2 + gap);
  const rectFree = (x, z, w, d, margin) => {
    const x0 = x - w / 2 - margin, x1 = x + w / 2 + margin, z0 = z - d / 2 - margin, z1 = z + d / 2 + margin;
    for (const r of rects) if (x0 < r.x1 && x1 > r.x0 && z0 < r.z1 && z1 > r.z0) return false;
    for (const c of occ) {
      const nx = clamp(c.x, x0, x1), nz = clamp(c.z, z0, z1);
      if ((nx - c.x) * (nx - c.x) + (nz - c.z) * (nz - c.z) < c.r * c.r) return false;
    }
    return true;
  };
  const place = (def) => {
    const h = def.h || (def.floors * 3.3 + 0.9);
    def.h = h;
    def.doorSide = pickDoorSide(def);
    rects.push({ x0: def.x - def.w / 2 - 2.2, x1: def.x + def.w / 2 + 2.2, z0: def.z - def.d / 2 - 2.2, z1: def.z + def.d / 2 + 2.2 });
    W.buildings.push(def);
    addBuildingMesh(def);
    if (def.label) addLabel(def.name, def.x, h + 7.5, def.z);
    if (h > 9) {
      const n = 1 + Math.floor(rand() * 2);
      for (let i = 0; i < n; i++) {
        W.roofUnits.push({ x: def.x + (rand() - 0.5) * def.w * 0.45, y: h + 1.05, z: def.z + (rand() - 0.5) * def.d * 0.45, ry: rand() * 1.2 });
      }
    }
  };

  // 1) 地标
  for (const lm of geo.landmarks) {
    if (lm.k === 'plaza') {
      occ.push({ x: lm.x, z: lm.z, r: 28 });
      buildPlaza(lm, geo);
      addLabel(lm.n, lm.x, 15.5, lm.z);
    } else if (lm.k === 'lake') {
      const r = lm.r || 60;
      occ.push({ x: lm.x, z: lm.z, r: r + 6 });
      W.lakes.push({ x: lm.x, z: lm.z, r: r, name: lm.n });
      const shore = new THREE.Mesh(new THREE.RingGeometry(r - 0.4, r + 2.8, 64).rotateX(-Math.PI / 2), MAT.stone);
      shore.position.set(lm.x, 0.07, lm.z); shore.receiveShadow = true; W.group.add(shore);
      const shoreLip = new THREE.Mesh(new THREE.TorusGeometry(r + 0.1, 0.22, 6, 72).rotateX(Math.PI / 2), MAT.stoneDark);
      shoreLip.position.set(lm.x, 0.2, lm.z); W.group.add(shoreLip);
      const wmat = makeWaterMat();
      (W.waterMats = W.waterMats || []).push(wmat);
      const water = new THREE.Mesh(new THREE.CircleGeometry(r, 72).rotateX(-Math.PI / 2), wmat);
      water.position.set(lm.x, WATER_Y, lm.z); W.group.add(water);
      addLabel(lm.n, lm.x, 8.5, lm.z);
    } else if (lm.k === 'sport') {
      occ.push({ x: lm.x, z: lm.z, r: 64 });
      buildSportsField(lm);
      addLabel(lm.n, lm.x, 16, lm.z);
    } else if (lm.k === 'building') {
      const lib = /图书馆|心至/.test(lm.n);
      const style = lib ? 'xinzhi' : (geo.key === 'mafangshan' ? 'yellow' : (geo.key === 'yujiatou' && /航海/.test(lm.n) ? 'modern' : 'soviet'));
      place({ x: lm.x, z: lm.z, w: lib ? 48 : 44, d: lib ? 30 : 28, floors: lib ? 6 : 5, style, name: lm.n, label: true, kind: lib ? 'library' : 'hall' });
    }
  }

  // 2) 真实建筑点位
  const su = geo.key === 'yujiatou';
  for (const sp of geo.spots) {
    const k = hashStr(sp.n);
    const study = sp.k === 'study';
    const w = study ? 26 + (k % 10) : 21 + (k % 7);
    const d = study ? 19 + ((k >> 4) % 5) : 14 + ((k >> 4) % 3);
    if (nearRoad(sp.x, sp.z, 3.4)) continue;
    if (!rectFree(sp.x, sp.z, w, d, 1.5)) continue;
    place({
      x: sp.x, z: sp.z, w, d,
      floors: study ? 4 + (k % 3) : 5 + ((k >> 8) % 2),
      style: study ? (su ? 'soviet' : ((k >> 2) % 2 ? 'brick' : 'plaster')) : 'dorm',
      name: sp.n, label: study, kind: study ? 'study' : 'dorm', fromSpot: true
    });
  }

  // 3) 功能区里的楼
  const TYPE = {
    '教学科研区': { styles: su ? ['soviet', 'soviet'] : ['plaster', 'brick'], floors: [4, 5], w: [25, 35], d: [17, 22], kind: 'study', prefix: '教学楼' },
    '生活服务区': { styles: ['dorm'], floors: [5, 6], w: [20, 27], d: [13, 17], kind: 'dorm', prefix: '宿舍楼' },
    '文体活动区': { styles: ['plaster'], floors: [2, 3], w: [28, 38], d: [21, 26], kind: 'gym', prefix: '体育馆' },
    '行政办公区': { styles: ['glass'], floors: [5, 7], w: [19, 24], d: [16, 20], kind: 'office', prefix: '办公楼' },
    '科技孵化区': { styles: ['glass'], floors: [6, 8], w: [22, 27], d: [17, 22], kind: 'office', prefix: '实验楼' }
  };
  const pools = {};
  const rn = REAL_NAMES[geo.key] || {};
  for (const kd in rn) pools[kd] = rn[kd].filter((n) => !W.buildings.some((b) => b.name === n));
  let bldNo = 0;
  for (const zn of geo.zones) {
    const cf = TYPE[zn.t];
    if (!cf) continue;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const p of zn.r) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
    if (x1 - x0 < 26 || z1 - z0 < 20) continue;
    const n = clamp(Math.round(zn.a / 3600), 1, 5);
    let placed = 0;
    for (let tries = 0; tries < n * 16 && placed < n; tries++) {
      const px = lerp(x0, x1, rand()), pz = lerp(z0, z1, rand());
      if (!inRing(zn.r, px, pz) || !inRing(outline, px, pz)) continue;
      const w = Math.round(lerp(cf.w[0], cf.w[1], rand()));
      const d = Math.round(lerp(cf.d[0], cf.d[1], rand()));
      if (nearRoad(px, pz, 3.4)) continue;
      if (!rectFree(px, pz, w, d, 2)) continue;
      bldNo++;
      let nm = cf.prefix + bldNo + '号楼';
      let st = cf.styles[Math.floor(rand() * cf.styles.length)];
      let fl = Math.round(lerp(cf.floors[0], cf.floors[1], rand()));
      if (pools[cf.kind] && pools[cf.kind].length) {
        nm = pools[cf.kind].shift();
        if (REAL_STYLE[nm]) st = REAL_STYLE[nm];
        if (REAL_FLOORS[nm]) fl = REAL_FLOORS[nm];
      }
      place({ x: px, z: pz, w, d, floors: fl, style: st, name: nm, label: false, kind: cf.kind });
      placed++;
    }
  }
}

// ---------------- 更真实的树：多球簇树冠 + 顶点渐变 ----------------
function crownGeoFor(type) {
  let specs;
  if (type === 'ginkgo') specs = [
    { x: 0, y: 0.35, z: 0, r: 0.92, sy: 1.22 }, { x: 0.4, y: -0.22, z: 0.2, r: 0.62, sy: 1.05 },
    { x: -0.42, y: -0.02, z: -0.24, r: 0.6, sy: 1.0 }, { x: 0.1, y: 1.02, z: -0.05, r: 0.5, sy: 1.1 },
    { x: -0.2, y: 0.55, z: 0.4, r: 0.52, sy: 1.0 }, { x: 0.26, y: 0.2, z: -0.46, r: 0.48, sy: 1.0 }
  ];
  else if (type === 'pink') specs = [
    { x: 0, y: 0.2, z: 0, r: 0.92, sy: 0.8 }, { x: 0.6, y: -0.08, z: 0.24, r: 0.58, sy: 0.78 },
    { x: -0.56, y: 0.06, z: -0.28, r: 0.62, sy: 0.78 }, { x: 0.12, y: -0.22, z: -0.56, r: 0.54, sy: 0.78 },
    { x: -0.18, y: 0.42, z: 0.44, r: 0.5, sy: 0.8 }, { x: 0.48, y: 0.36, z: -0.34, r: 0.44, sy: 0.8 },
    { x: -0.44, y: 0.36, z: 0.3, r: 0.42, sy: 0.8 }
  ];
  else if (type === 'willow') specs = [
    { x: 0, y: 0.32, z: 0, r: 1.05, sy: 0.62 }, { x: 0.58, y: 0.04, z: 0.38, r: 0.66, sy: 0.9 },
    { x: -0.58, y: 0.06, z: 0.34, r: 0.68, sy: 0.9 }, { x: 0.24, y: -0.02, z: -0.58, r: 0.64, sy: 0.92 },
    { x: -0.28, y: 0.02, z: -0.52, r: 0.62, sy: 0.9 }, { x: 0.08, y: -0.18, z: 0.04, r: 0.45, sy: 1.15 },
    { x: 0.44, y: 0.36, z: -0.3, r: 0.48, sy: 0.85 }
  ];
  else specs = [
    { x: 0, y: 0.25, z: 0, r: 0.92, sy: 0.88 }, { x: 0.58, y: 0.0, z: 0.18, r: 0.62, sy: 0.82 },
    { x: -0.52, y: 0.04, z: 0.32, r: 0.64, sy: 0.82 }, { x: 0.14, y: 0.0, z: -0.56, r: 0.6, sy: 0.85 },
    { x: -0.18, y: 0.6, z: -0.05, r: 0.54, sy: 0.85 }, { x: 0.36, y: 0.44, z: -0.3, r: 0.46, sy: 0.85 },
    { x: -0.46, y: 0.36, z: 0.28, r: 0.44, sy: 0.85 }
  ];
  const parts = [];
  for (let si = 0; si < specs.length; si++) {
    const sp = specs[si];
    const g = new THREE.IcosahedronGeometry(sp.r, 1); // 细分球，轮廓圆润，不再是石头块
    const m = new THREE.Matrix4().makeScale(1, sp.sy, 1); m.setPosition(sp.x, sp.y, sp.z);
    parts.push({ geo: g, matrix: m });
  }
  const geo = mergeGeos(parts);
  parts.forEach((p) => p.geo.dispose());
  const pos = geo.attributes.position, nrm = geo.attributes.normal;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = clamp((pos.getY(i) + 1.25) / 2.5, 0, 1);
    const ny = nrm ? nrm.getY(i) : 1;
    const v = 0.6 + t * 0.34 + Math.max(0, ny) * 0.1;
    col[i * 3] = v * 0.94; col[i * 3 + 1] = v; col[i * 3 + 2] = v * 0.88;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}
function buildTreesInstanced(trees, rand) {
  const groups = { broad: [], ginkgo: [], pink: [], willow: [] };
  for (const tr of trees) {
    const key = (tr.t === 'green' || tr.t === 'deep') ? 'broad' : tr.t;
    (groups[key] = groups[key] || []).push(tr);
  }
  const trunkGeo = new THREE.CylinderGeometry(0.11, 0.23, 1, 8);
  const d = new THREE.Object3D(), col = new THREE.Color();
  if (!MAT.leafCard) {
    MAT.leafCard = new THREE.MeshStandardMaterial({
      map: canvasTex(128, 128, (g, w, h) => {
        g.clearRect(0, 0, w, h);
        const r = rng(77);
        for (let i = 0; i < 52; i++) {
          const v = 176 + Math.floor(r() * 62);
          const x = 12 + r() * 104, y = 12 + r() * 104, rx = 4 + r() * 5.5, ry = 2.4 + r() * 3.2, a = r() * 6.28;
          g.save(); g.translate(x, y); g.rotate(a);
          g.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',' + (0.55 + r() * 0.4) + ')';
          g.beginPath(); g.ellipse(0, 0, rx, ry, 0, 0, 6.28); g.fill();
          g.beginPath(); g.ellipse(0, 0, rx * 0.5, ry * 0.5, 0, 0, 6.28);
          g.fillStyle = 'rgba(255,255,255,0.35)'; g.fill();
          g.restore();
        }
      }), transparent: true, alphaTest: 0.3, side: THREE.DoubleSide, roughness: 0.95, color: 0xffffff
    });
    const c1 = new THREE.PlaneGeometry(1, 1), c2 = new THREE.PlaneGeometry(1, 1); c2.rotateY(Math.PI / 2);
    const c3 = new THREE.PlaneGeometry(1, 1); c3.rotateY(Math.PI / 4);
    MAT.leafCardGeo = mergeGeos([{ geo: c1, matrix: new THREE.Matrix4() }, { geo: c2, matrix: new THREE.Matrix4() }, { geo: c3, matrix: new THREE.Matrix4() }]);
    c1.dispose(); c2.dispose(); c3.dispose();
  }
  if (!MAT.branchGeo) {
    const br = new THREE.CylinderGeometry(0.028, 0.07, 1.5, 6); br.translate(0, 0.75, 0);
    MAT.branchGeo = br;
  }
  if (!W.leafSources) W.leafSources = [];
  const CARD = 5;
  for (const type in groups) {
    const arr = groups[type];
    if (!arr.length) continue;
    const cg = crownGeoFor(type);
    const cm = new THREE.InstancedMesh(cg, MAT.crown, arr.length);
    const tm = new THREE.InstancedMesh(trunkGeo, MAT.trunk, arr.length);
    arr.forEach((tr, i) => {
      const { x, z } = tr;
      const gy = terrainY(x, z);
      let h, s, sy = 1.0, cy;
      if (type === 'ginkgo') { h = 2.9 + rand() * 0.9; s = 1.4 + rand() * 0.55; sy = 1.12; col.setHSL(0.125 + rand() * 0.03, 0.5, 0.42 + rand() * 0.06); }
      else if (type === 'pink') { h = 1.9 + rand() * 0.7; s = 1.45 + rand() * 0.6; sy = 0.84; col.setHSL(0.94 + rand() * 0.03, 0.4, 0.68 + rand() * 0.06); }
      else if (type === 'willow') { h = 3.0 + rand() * 0.8; s = 1.9 + rand() * 0.65; sy = 0.92; col.setHSL(0.23 + rand() * 0.04, 0.38, 0.38 + rand() * 0.06); }
      else if (tr.t === 'deep') { h = 2.7 + rand() * 1.0; s = 1.55 + rand() * 0.6; col.setHSL(0.31 + rand() * 0.03, 0.4, 0.24 + rand() * 0.06); }
      else { h = 2.5 + rand() * 1.0; s = 1.5 + rand() * 0.65; col.setHSL(0.25 + rand() * 0.05, 0.38, 0.31 + rand() * 0.07); }
      cy = gy + (type === 'willow' ? h + s * 0.42 : h + s * 0.58);
      tr._h = h; tr._s = s; tr._cy = cy; tr._col = col.clone();
      W.circles.push({ x, z, r: 0.36 });
      W.treePos.push({ x, z, s });
      if (type === 'pink') W.pinkPos.push({ x, z, s });
      d.position.set(x, gy + h / 2, z); d.rotation.set(0, rand() * TAU, 0); d.scale.set(1, h, 1); d.updateMatrix();
      tm.setMatrixAt(i, d.matrix);
      d.position.set(x + (rand() - 0.5) * 0.3, cy, z + (rand() - 0.5) * 0.3);
      d.rotation.set(0, rand() * TAU, 0); d.scale.set(s, s * sy, s); d.updateMatrix();
      cm.setMatrixAt(i, d.matrix);
      cm.setColorAt(i, col);
    });
    tm.castShadow = true; cm.castShadow = true;
    tm.instanceMatrix.needsUpdate = true; cm.instanceMatrix.needsUpdate = true;
    if (cm.instanceColor) cm.instanceColor.needsUpdate = true;
    W.group.add(tm); W.group.add(cm);
    // 枝条（每棵 3 根）与叶卡（每棵 5 片，贴着树冠边缘，打破球体轮廓）
    const brMesh = new THREE.InstancedMesh(MAT.branchGeo, MAT.trunk, arr.length * 3);
    const lfMesh = new THREE.InstancedMesh(MAT.leafCardGeo, MAT.leafCard, arr.length * CARD);
    let bi = 0, li = 0;
    arr.forEach((tr) => {
      const { x, z } = tr, gy = terrainY(x, z), h = tr._h, s = tr._s, cy = tr._cy;
      for (let k = 0; k < 3; k++) {
        const ba = rand() * TAU, tilt = 0.55 + rand() * 0.4;
        d.position.set(x, gy + h * (0.6 + k * 0.08), z);
        d.rotation.set(Math.cos(ba) * tilt, ba, Math.sin(ba) * tilt);
        d.scale.set(0.8 + rand() * 0.3, 0.6 + rand() * 0.32, 0.8);
        d.updateMatrix(); brMesh.setMatrixAt(bi++, d.matrix);
      }
      const lc = tr._col.clone(); lc.offsetHSL(0, 0, 0.04);
      for (let k = 0; k < CARD; k++) {
        const a = k / CARD * TAU + rand() * 0.6, rr = s * (0.42 + rand() * 0.3);
        d.position.set(x + Math.cos(a) * rr, cy + (rand() - 0.5) * s * 0.62, z + Math.sin(a) * rr);
        d.rotation.set((rand() - 0.5) * 0.5, a + Math.PI / 2, (rand() - 0.5) * 0.4);
        const ls = s * (0.95 + rand() * 0.45);
        d.scale.set(ls, ls * (type === 'willow' ? 1.2 : 0.92), ls);
        d.updateMatrix(); lfMesh.setMatrixAt(li, d.matrix); lfMesh.setColorAt(li, lc); li++;
      }
      W.leafSources.push({ x, z, y: cy, r: s * 1.15, color: tr._col.getHex() });
    });
    brMesh.instanceMatrix.needsUpdate = true;
    lfMesh.instanceMatrix.needsUpdate = true; if (lfMesh.instanceColor) lfMesh.instanceColor.needsUpdate = true;
    lfMesh.castShadow = true;
    W.group.add(brMesh); W.group.add(lfMesh);
  }
}

// ---------------- 草地细节：实例化草丛 + 地面烘焙树影楼影 + 步道 ----------------
function buildGrass(geo, rand) {
  const outline = geo.outline[0];
  const target = isMobile ? 3300 : 7400;
  const pts = [];
  const segs = W.roads.filter((r) => Math.hypot(r.x2 - r.x1, r.z2 - r.z1) > 34);
  const plaza = geo.landmarks.find((l) => l.k === 'plaza');
  const nearRoad = (x, z, gap) => W.roads.some((r) => segDist(x, z, r) < r.w / 2 + gap);
  const inBuilding = (x, z, pad) => W.interiors.some((r) => x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad);
  // 广场到各楼门口的土路两侧留空（paintPaths 画的那几条）
  const paths = [];
  if (plaza) {
    for (const lm of geo.landmarks) {
      if (lm.k === 'lake') paths.push({ x1: plaza.x, z1: plaza.z, x2: lm.x + (lm.r || 60) + 8, z2: lm.z });
      else if (lm.k === 'sport') paths.push({ x1: plaza.x, z1: plaza.z, x2: lm.x, z2: lm.z - 40 });
    }
    W.buildings.filter((b) => b.kind === 'study' || b.kind === 'library' || b.kind === 'hall').slice(0, 16)
      .forEach((b) => paths.push({ x1: plaza.x, z1: plaza.z, x2: b.doorX, z2: b.doorZ }));
  }
  const onPath = (x, z) => {
    for (let i = 0; i < paths.length; i++) {
      const p = paths[i];
      // 只避开广场半径以外的路段，广场外圈交给广场判定
      if (plaza && Math.hypot(x - plaza.x, z - plaza.z) < 29) continue;
      const dx = p.x2 - p.x1, dz = p.z2 - p.z1, L2 = dx * dx + dz * dz || 1;
      const t = clamp(((x - p.x1) * dx + (z - p.z1) * dz) / L2, 0, 0.92);
      const cx = p.x1 + dx * t, cz = p.z1 + dz * t;
      if (Math.hypot(x - cx, z - cz) < 2.1) return true;
    }
    return false;
  };
  const okSpot = (x, z) => {
    if (!inRing(outline, x, z)) return false;
    if (nearRoad(x, z, 1.5) || inBuilding(x, z, 1.4) || nearAnyDoor(x, z, 3.4)) return false;
    if (plaza && Math.hypot(x - plaza.x, z - plaza.z) < 30.5) return false;
    if (W.lakes.some((lk) => Math.hypot(x - lk.x, z - lk.z) < lk.r + 2.2)) return false;
    if ((W.sportsOcc || []).some((sp) => Math.abs(x - sp.x) < 68 && Math.abs(z - sp.z) < 44)) return false;
    if (W.court && Math.abs(x - W.court.x) < 15.5 && Math.abs(z - W.court.z) < 10) return false;
    if (W.colliders.some((c) => x > c.x0 - 0.5 && x < c.x1 + 0.5 && z > c.z0 - 0.5 && z < c.z1 + 0.5)) return false;
    if (onPath(x, z)) return false;
    return true;
  };
  const baseTarget = Math.round(target * 0.56);
  let guard = 0;
  while (pts.length < baseTarget && guard++ < target * 16) {
    const r0 = rand();
    let x, z;
    if (r0 < 0.56 && segs.length) {
      const seg = segs[Math.floor(rand() * segs.length)];
      const dx = seg.x2 - seg.x1, dz = seg.z2 - seg.z1, L = Math.hypot(dx, dz) || 1;
      const t = rand(), side = rand() < 0.5 ? 1 : -1, off = seg.w / 2 + 1.6 + rand() * 9;
      x = seg.x1 + dx * t + (-dz / L) * side * off;
      z = seg.z1 + dz * t + (dx / L) * side * off;
    } else if (r0 < 0.78 && plaza) {
      const a = rand() * TAU, rr2 = 31 + rand() * 17;
      x = plaza.x + Math.cos(a) * rr2; z = plaza.z + Math.sin(a) * rr2;
    } else {
      x = lerp(geo.bbox[0], geo.bbox[1], rand()); z = lerp(geo.bbox[2], geo.bbox[3], rand());
    }
    if (!okSpot(x, z)) continue;
    pts.push([x, z]);
  }
  // 树周围、草坡上、湖边补草簇（玩家最常走的地方看起来要绿一点）
  const around = [];
  for (const tp of W.treePos) for (let k = 0; k < 2; k++) { const a = rand() * TAU, d = 1.6 + rand() * 3.6; around.push([tp.x + Math.cos(a) * d, tp.z + Math.sin(a) * d]); }
  for (const m of (W.mounds || [])) for (let k = 0; k < 50; k++) { const a = rand() * TAU, d = Math.sqrt(rand()) * m.r * 0.95; around.push([m.x + Math.cos(a) * d, m.z + Math.sin(a) * d]); }
  for (const lk of W.lakes) for (let k = 0; k < 40; k++) { const a = rand() * TAU, d = lk.r + 2.6 + rand() * 5; around.push([lk.x + Math.cos(a) * d, lk.z + Math.sin(a) * d]); }
  for (let i = around.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const t = around[i]; around[i] = around[j]; around[j] = t; }
  for (const [x, z] of around) { if (pts.length >= target) break; if (okSpot(x, z)) pts.push([x, z]); }
  if (!pts.length) return;
  // 草簇：三片交叉的矮草，不再比人还高
  const pg = new THREE.PlaneGeometry(0.5, 0.38); pg.translate(0, 0.19, 0);
  const pg2 = pg.clone(); pg2.rotateY(Math.PI / 3);
  const pg3 = pg.clone(); pg3.rotateY(-Math.PI / 3);
  const tuft = mergeGeos([{ geo: pg, matrix: new THREE.Matrix4() }, { geo: pg2, matrix: new THREE.Matrix4() }, { geo: pg3, matrix: new THREE.Matrix4() }]);
  pg.dispose(); pg2.dispose(); pg3.dispose();
  const im = new THREE.InstancedMesh(tuft, MAT.grassBlade, pts.length);
  im.receiveShadow = true;
  const d = new THREE.Object3D(), col = new THREE.Color();
  pts.forEach(([x, z], i) => {
    const r = rand();
    // 基本 0.22~0.36 米，极少数到 0.44 米：贴着草坪，不挡视线
    const tall = r > 0.96 ? 1.0 : r > 0.72 ? 0.86 : 0.55 + rand() * 0.24;
    const s = tall * (0.88 + rand() * 0.34);
    d.position.set(x, terrainY(x, z) + 0.005, z);
    d.rotation.set(0, rand() * TAU, 0);
    d.scale.set(s * 1.15, s, s * 1.15);
    d.updateMatrix(); im.setMatrixAt(i, d.matrix);
    // 颜色贴近草坪底色，只留一点明暗层次，不再是深色斑块
    const h = 0.24 + rand() * 0.05;
    const l = 0.4 + rand() * 0.08;
    col.setHSL(h, 0.24 + rand() * 0.1, l);
    im.setColorAt(i, col);
  });
  im.instanceMatrix.needsUpdate = true;
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  W.group.add(im);
  // 草丛里点缀小野花（白/黄/粉），只用很小的球点，不抢视线
  if (!isMobile) {
    if (!MAT.grassFlower) MAT.grassFlower = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
    const nF = 260;
    const fm = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.038, 0), MAT.grassFlower, nF);
    const fcol = new THREE.Color(), palette = [0xfff7e0, 0xffe17a, 0xf7b7c8, 0xffffff];
    for (let i = 0; i < nF; i++) {
      const p = pts[Math.floor(rand() * pts.length)];
      d.position.set(p[0] + (rand() - 0.5) * 0.5, terrainY(p[0], p[1]) + 0.22 + rand() * 0.22, p[1] + (rand() - 0.5) * 0.5);
      d.rotation.set(0, rand() * TAU, 0);
      const sc = 0.7 + rand() * 0.7; d.scale.set(sc, sc, sc);
      d.updateMatrix(); fm.setMatrixAt(i, d.matrix);
      fcol.setHex(palette[Math.floor(rand() * palette.length)]); fm.setColorAt(i, fcol);
    }
    fm.instanceMatrix.needsUpdate = true; if (fm.instanceColor) fm.instanceColor.needsUpdate = true;
    W.group.add(fm);
  }
  W.grassCount = pts.length;
}
function paintPaths(ctx, size) {
  if (!W || !W.buildings || !W.buildings.length) return;
  const m = size / W.span;
  const m2p = (x, z) => [(x - W.minX) * m, (z - W.minZ) * m];
  const plaza = W.geo.landmarks.find((l) => l.k === 'plaza');
  if (!plaza) return;
  const targets = [];
  for (const lm of W.geo.landmarks) {
    if (lm.k === 'lake') targets.push({ x: lm.x + (lm.r || 60) + 8, z: lm.z });
    else if (lm.k === 'sport') targets.push({ x: lm.x, z: lm.z - 40 });
    else if (lm.k === 'building') { const d = W.buildings.find((b) => b.name === lm.n); if (d) targets.push({ x: d.doorX, z: d.doorZ }); }
  }
  W.buildings.filter((b) => b.kind === 'study' || b.kind === 'library' || b.kind === 'hall').slice(0, 16).forEach((b) => targets.push({ x: b.doorX, z: b.doorZ }));
  ctx.lineCap = 'round';
  const a = m2p(plaza.x, plaza.z);
  for (const tg of targets) {
    const b = m2p(tg.x, tg.z);
    const mx = (a[0] + b[0]) / 2 + (b[1] - a[1]) * 0.12, my = (a[1] + b[1]) / 2 - (b[0] - a[0]) * 0.12;
    ctx.strokeStyle = 'rgba(216,207,188,.88)'; ctx.lineWidth = Math.max(2, 3.4 * m);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.quadraticCurveTo(mx, my, b[0], b[1]); ctx.stroke();
    ctx.strokeStyle = 'rgba(186,174,148,.55)'; ctx.lineWidth = Math.max(1, 0.9 * m); ctx.stroke();
  }
}
function bakeGroundAO() {
  const ctx = W.groundCtx; if (!ctx) return;
  const size = W.groundSize, m = size / W.span;
  const p2 = (x, z) => [(x - W.minX) * m, (z - W.minZ) * m];
  for (const t of W.treePos) {
    const q = p2(t.x, t.z), rr = Math.max(3, t.s * m * 0.95);
    const gx_ = q[0] + rr * 0.22, gz_ = q[1] + rr * 0.22;
    const g = ctx.createRadialGradient(gx_, gz_, rr * 0.08, gx_, gz_, rr);
    g.addColorStop(0, 'rgba(18,28,16,.34)'); g.addColorStop(0.6, 'rgba(18,28,16,.15)'); g.addColorStop(1, 'rgba(18,28,16,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(gx_, gz_, rr, 0, TAU); ctx.fill();
  }
  ctx.fillStyle = 'rgba(16,22,18,.20)';
  for (const b of W.buildings) {
    const q = p2(b.x - b.w / 2 - 1.4, b.z - b.d / 2 - 1.4);
    ctx.fillRect(q[0] + 1.4 * m, q[1] + 1.4 * m, (b.w + 2.8) * m, (b.d + 2.8) * m);
  }
  if (W.groundTex) W.groundTex.needsUpdate = true;
}

// ---------------- 树木 / 路灯 / 绿篱 / 长椅 / 灌木 / 花草 ----------------
function buildDecor(geo, rand) {
  const outline = geo.outline[0];
  const nearRoad = (x, z, gap) => W.roads.some((r) => segDist(x, z, r) < r.w / 2 + gap);
  const blocked = (x, z) => W.colliders.some((c) => x > c.x0 - 1 && x < c.x1 + 1 && z > c.z0 - 1 && z < c.z1 + 1)
    || W.circles.some((c) => (x - c.x) * (x - c.x) + (z - c.z) * (z - c.z) < (c.r + 0.5) * (c.r + 0.5))
    || (W.sportsOcc || []).some((s) => Math.abs(x - s.x) < 62 && Math.abs(z - s.z) < 40)
    || insideBuilding(x, z) || nearAnyDoor(x, z, 6);

  // ---- 树 ----
  const trees = [];
  const CAP = isMobile ? 540 : 1080;
  const addTree = (x, z, t) => {
    if (trees.length >= CAP) return;
    if (!inRing(outline, x, z) || blocked(x, z) || nearRoad(x, z, 3)) return;
    if (trees.some((q) => (q.x - x) * (q.x - x) + (q.z - z) * (q.z - z) < 14)) return;
    trees.push({ x, z, t });
  };
  // 湖边垂柳
  for (const lk of W.lakes) {
    for (let i = 0; i < 6; i++) {
      const a = 0.6 + i / 6 * TAU + (hashStr(lk.name) % 10) * 0.05;
      addTree(lk.x + Math.cos(a) * (lk.r + 9.5), lk.z + Math.sin(a) * (lk.r + 9.5), 'willow');
    }
  }
  // 广场樱花
  for (const lm of geo.landmarks) {
    if (lm.k !== 'plaza') continue;
    for (let i = 0; i < 10; i++) {
      const a = i / 10 * TAU + 0.15;
      addTree(lm.x + Math.cos(a) * 25.5 + (rand() - 0.5) * 2, lm.z + Math.sin(a) * 25.5 + (rand() - 0.5) * 2, i % 3 === 0 ? 'ginkgo' : 'pink');
    }
  }
  // 土丘上的树
  for (const m of (W.mounds || [])) {
    for (let i = 0; i < 4; i++) {
      const a = rand() * TAU, rr2 = m.r * (0.1 + rand() * 0.4);
      addTree(m.x + Math.cos(a) * rr2, m.z + Math.sin(a) * rr2, i === 0 ? 'pink' : i === 1 ? 'ginkgo' : 'green');
    }
  }
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.floor(len / 14);
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      addTree(lerp(lerp(a[0], b[0], t), W.cx, 0.025), lerp(lerp(a[1], b[1], t), W.cz, 0.025), 'deep');
    }
  }
  for (const r of W.roads) {
    const dx = r.x2 - r.x1, dz = r.z2 - r.z1, len = Math.hypot(dx, dz);
    if (len < 50) continue;
    const ux = dx / len, uz = dz / len, nx = -uz, nz = ux;
    let idx = 0;
    for (let s = 14; s < len - 10 && trees.length < CAP; s += 19) {
      for (const side of [-1, 1]) {
        idx++;
        const x = r.x1 + ux * s + nx * (r.w / 2 + 4.4) * side;
        const z = r.z1 + uz * s + nz * (r.w / 2 + 4.4) * side;
        const t = idx % 11 === 0 ? 'pink' : idx % 4 === 0 ? 'ginkgo' : (idx % 3 === 0 ? 'deep' : 'green');
        if (trees.length >= CAP || !inRing(outline, x, z) || blocked(x, z)) continue;
        if (trees.some((q) => (q.x - x) * (q.x - x) + (q.z - z) * (q.z - z) < 12)) continue;
        trees.push({ x, z, t });
      }
    }
  }
  for (let t = 0; t < 3400 && trees.length < CAP - 40; t++) {
    const x = lerp(W.cx - W.span / 2, W.cx + W.span / 2, rand()), z = lerp(W.cz - W.span / 2, W.cz + W.span / 2, rand());
    const r = rand();
    addTree(x, z, r < 0.5 ? 'green' : r < 0.78 ? 'deep' : r < 0.9 ? 'ginkgo' : 'pink');
  }
  W.treeCount = trees.length;
  buildTreesInstanced(trees, rand);

  // ---- 路灯 ----
  const lamps = [];
  for (const r of W.roads) {
    if (r.ring) continue;
    const dx = r.x2 - r.x1, dz = r.z2 - r.z1, len = Math.hypot(dx, dz);
    if (len < 60) continue;
    const ux = dx / len, uz = dz / len, nx = -uz, nz = ux;
    for (let s = 22; s < len - 12; s += 38) {
      const side = Math.floor(s / 38) % 2 ? 1 : -1;
      const px = r.x1 + ux * s + nx * (r.w / 2 + 1.5) * side;
      const pz = r.z1 + uz * s + nz * (r.w / 2 + 1.5) * side;
      if (!inRing(outline, px, pz)) continue;
      lamps.push({ x: px, z: pz, ry: Math.atan2(-nx * side, -nz * side) });
    }
  }
  if (lamps.length) {
    const poleG = new THREE.CylinderGeometry(0.09, 0.13, 1, 8);
    const bulbG = new THREE.SphereGeometry(0.19, 8, 6);
    const armG = new THREE.BoxGeometry(1.2, 0.07, 0.07); armG.translate(0.6, 0, 0);
    const headG = new THREE.BoxGeometry(0.56, 0.11, 0.26); headG.translate(1.08, 0, 0);
    const baseG = new THREE.CylinderGeometry(0.17, 0.21, 0.36, 8);
    const poleM = new THREE.InstancedMesh(poleG, MAT.matLampPole, lamps.length);
    const bulbM = new THREE.InstancedMesh(bulbG, MAT.bulb, lamps.length);
    const armM = new THREE.InstancedMesh(armG, MAT.matLampPole, lamps.length);
    const headM = new THREE.InstancedMesh(headG, MAT.matLampPole, lamps.length);
    const baseM = new THREE.InstancedMesh(baseG, MAT.stoneDark, lamps.length);
    const d = new THREE.Object3D();
    lamps.forEach((l, i) => {
      const x = l.x, z = l.z;
      W.circles.push({ x, z, r: 0.25 });
      d.rotation.set(0, 0, 0);
      d.position.set(x, 2.6, z); d.scale.set(1, 5.2, 1); d.updateMatrix(); poleM.setMatrixAt(i, d.matrix);
      d.position.set(x, 0.18, z); d.scale.set(1, 1, 1); d.updateMatrix(); baseM.setMatrixAt(i, d.matrix);
      d.rotation.set(0, l.ry, 0);
      d.position.set(x, 5.1, z); d.updateMatrix(); armM.setMatrixAt(i, d.matrix);
      d.position.set(x, 5.03, z); d.updateMatrix(); headM.setMatrixAt(i, d.matrix);
      d.rotation.set(0, 0, 0);
      d.position.set(x + Math.cos(l.ry) * 1.08, 4.93, z - Math.sin(l.ry) * 1.08); d.updateMatrix(); bulbM.setMatrixAt(i, d.matrix);
    });
    poleM.castShadow = true; armM.instanceMatrix.needsUpdate = true; headM.instanceMatrix.needsUpdate = true;
    poleM.instanceMatrix.needsUpdate = true; bulbM.instanceMatrix.needsUpdate = true; baseM.instanceMatrix.needsUpdate = true;
    W.group.add(poleM); W.group.add(bulbM); W.group.add(armM); W.group.add(headM); W.group.add(baseM);
    // 灯下暖色光斑（夜间更亮）
    if (!MAT.lampGlow) {
      const glowTex = canvasTex(128, 128, (g) => {
        const gr = g.createRadialGradient(64, 64, 2, 64, 64, 62);
        gr.addColorStop(0, 'rgba(255,226,172,1)'); gr.addColorStop(0.45, 'rgba(255,214,150,.42)'); gr.addColorStop(1, 'rgba(255,210,150,0)');
        g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
      });
      MAT.lampGlow = new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false });
    }
    const glowG = new THREE.CircleGeometry(3.4, 18); glowG.rotateX(-Math.PI / 2);
    const gm = new THREE.InstancedMesh(glowG, MAT.lampGlow, lamps.length);
    lamps.forEach((l, i) => {
      d.rotation.set(0, 0, 0); d.scale.set(1, 1, 1);
      d.position.set(l.x + Math.cos(l.ry) * 1.08, 0.075, l.z - Math.sin(l.ry) * 1.08);
      d.updateMatrix(); gm.setMatrixAt(i, d.matrix);
    });
    gm.instanceMatrix.needsUpdate = true; W.group.add(gm);
  }

  // ---- 边界绿篱 ----
  const hedges = [];
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
    const n = Math.floor(len / 6);
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const x = lerp(a[0], b[0], t), z = lerp(a[1], b[1], t);
      if (nearRoad(x, z, 2) || nearAnyDoor(x, z, 7)) continue;
      hedges.push([x, z, Math.atan2(-dz / len, dx / len)]);
    }
  }
  if (hedges.length) {
    const hg = new THREE.BoxGeometry(2.6, 1.0, 1.1);
    const hm = new THREE.InstancedMesh(hg, MAT.hedge, hedges.length);
    const d = new THREE.Object3D();
    hedges.forEach(([x, z, ry], i) => {
      d.position.set(x, 0.5, z); d.rotation.set(0, ry, 0); d.scale.set(1, 1, 1); d.updateMatrix();
      hm.setMatrixAt(i, d.matrix);
    });
    hm.instanceMatrix.needsUpdate = true;
    W.group.add(hm);
  }

  // ---- 长椅 ----
  for (const r of W.roads) {
    if (r.ring) continue;
    const dx = r.x2 - r.x1, dz = r.z2 - r.z1, len = Math.hypot(dx, dz);
    if (len < 70) continue;
    const ux = dx / len, uz = dz / len, nx = -uz, nz = ux;
    for (let s = 38; s < len - 20; s += 76) {
      const side = Math.floor(s / 76) % 2 ? -1 : 1;
      const x = r.x1 + ux * s + nx * (r.w / 2 + 2.4) * side;
      const z = r.z1 + uz * s + nz * (r.w / 2 + 2.4) * side;
      if (!inRing(outline, x, z) || blocked(x, z)) continue;
      W.benches.push({ x, z, ry: Math.atan2(nx * side, nz * side) });
    }
  }
  // 湖边长椅
  for (const lk of W.lakes) {
    for (let i = 0; i < 4; i++) {
      const a = 2.5 + i * 1.35;
      const x = lk.x + Math.cos(a) * (lk.r + 6.5), z = lk.z + Math.sin(a) * (lk.r + 6.5);
      if (!inRing(outline, x, z) || blocked(x, z) || nearRoad(x, z, 2)) continue;
      W.benches.push({ x, z, ry: Math.atan2(-Math.cos(a), -Math.sin(a)) });
    }
  }

  // ---- 灌木丛 ----
  for (let t = 0; t < 3800 && W.bushes.length < 380; t++) {
    const x = lerp(W.cx - W.span * 0.42, W.cx + W.span * 0.42, rand());
    const z = lerp(W.cz - W.span * 0.42, W.cz + W.span * 0.42, rand());
    if (!inRing(outline, x, z) || blocked(x, z) || nearRoad(x, z, 2.5)) continue;
    W.bushes.push({ x, z, s: 0.7 + rand() * 0.75, h: rand() * TAU });
  }
}

// ---------------- 车流 / 行人 ----------------
const CAR_COLORS = [0xd8dde2, 0x3a4756, 0xb1483f, 0x2f6f8f, 0xd0a24e, 0x6b7f5a, 0x8a8f96, 0xb9c2a8, 0xc9d6e2, 0xe0e4e8];
const SHIRT_COLORS = [0x79c0a5, 0xe0a458, 0x8ea9e8, 0xd97a7a, 0xb58cd9, 0x69b7d4, 0xd8c76b, 0xd98fae, 0xe8e3d8, 0x5f8f6a, 0xcb6a4d];

function spawnCarsAndPeds(geo, rand) {
  const outline = geo.outline[0];
  const segs = W.roads.filter((r) => Math.hypot(r.x2 - r.x1, r.z2 - r.z1) > 90);
  const nParked = Math.min(17, segs.length + 4);
  let parkedOk = 0;
  for (let i = 0; i < nParked; i++) {
    for (let tryi = 0; tryi < 14 && parkedOk < nParked; tryi++) {
      const seg = segs[Math.floor(rand() * segs.length)];
      const t = 0.15 + rand() * 0.7;
      const dx = seg.x2 - seg.x1, dz = seg.z2 - seg.z1, L = Math.hypot(dx, dz);
      const ux = dx / L, uz = dz / L;
      const side = i % 2 ? 1 : -1;
      const x = seg.x1 + dx * t + (-uz) * side * (seg.w / 2 + 1.9);
      const z = seg.z1 + dz * t + ux * side * (seg.w / 2 + 1.9);
      if (!inRing(outline, x, z)) continue;
      const f = resolveCircle(x, z, 1.8, 0);
      if (Math.hypot(f[0] - x, f[1] - z) > 0.25) continue;
      const color = CAR_COLORS[Math.floor(rand() * CAR_COLORS.length)];
      const vtypes = ['sedan', 'sedan', 'hatch', 'suv', 'suv', 'van', 'hatch', 'sport', 'pickup', 'suv'];
      const vt = i === 0 ? 'sport' : vtypes[Math.floor(rand() * vtypes.length)];
      const g = makeVehicle(vt, color, false);
      const ang = Math.atan2(-ux * side, -uz * side);
      g.position.set(x, 0, z); g.rotation.y = ang;
      W.group.add(g);
      W.parked.push({ g, x, z, ang, color, wheels: g.userData.wheels, type: vt, fuel: 45 + Math.round(rand() * 55) });
      parkedOk++;
      break;
    }
  }
  // 广场/出生点附近的路边固定放两辆，方便一上来就有车开
  const plazaLm = geo.landmarks.find((l) => l.k === 'plaza');
  if (plazaLm) {
    const nr = nearestRoadPoint(plazaLm.x, plazaLm.z, (r) => !r.ring);
    if (nr) {
      const sg = nr.seg, ddx = sg.x2 - sg.x1, ddz = sg.z2 - sg.z1, LL = Math.hypot(ddx, ddz) || 1;
      const ux2 = ddx / LL, uz2 = ddz / LL, nx2 = -uz2, nz2 = ux2;
      const base = Math.hypot(nr.x - sg.x1, nr.z - sg.z1);
      for (let k = 0; k < 2; k++) {
        const t = clamp(base + (k ? 16 : -16), 6, LL - 6);
        const side = k ? 1 : -1;
        const px = sg.x1 + ux2 * t + nx2 * side * (sg.w / 2 + 2.0);
        const pz = sg.z1 + uz2 * t + nz2 * side * (sg.w / 2 + 2.0);
        const vt = k ? 'sedan' : 'sport';
        const col = CAR_COLORS[Math.floor(rand() * CAR_COLORS.length)];
        const g = makeVehicle(vt, col, false);
        const ang = Math.atan2(-ux2 * side, -uz2 * side);
        g.position.set(px, 0, pz); g.rotation.y = ang;
        W.group.add(g);
        W.parked.push({ g, x: px, z: pz, ang, color: col, wheels: g.userData.wheels, type: vt, fuel: 70 + Math.round(rand() * 30) });
      }
    }
  }
  const nNpc = Math.min(19, segs.length + 7);
  for (let i = 0; i < nNpc && segs.length; i++) {
    const seg = segs[Math.floor(rand() * segs.length)];
    const color = CAR_COLORS[Math.floor(rand() * CAR_COLORS.length)];
    const vt = ['sedan', 'hatch', 'suv', 'van', 'sedan', 'pickup', 'suv', 'hatch'][Math.floor(rand() * 8)];
    const g = makeVehicle(vt, color, false);
    W.group.add(g);
    W.npcs.push({ g, seg, t: rand(), dir: rand() < 0.5 ? 1 : -1, speed: 6 + rand() * 4, color, wheels: g.userData.wheels, x: 0, z: 0, ang: 0, type: vt });
  }
  const plaza = geo.landmarks.find((l) => l.k === 'plaza');
  let count = 0;
  const maxPeds = isMobile ? 32 : 58;
  for (let i = 0; i < 60 && count < maxPeds; i++) {
    const still = i % 3 === 0 && plaza;
    let x = 0, z = 0, ok = false;
    for (let t = 0; t < 90 && !ok; t++) {
      if (still) {
        const a = rand() * TAU, rr2 = 6 + rand() * 16;
        x = plaza.x + Math.cos(a) * rr2; z = plaza.z + Math.sin(a) * rr2;
      } else {
        x = lerp(W.cx - W.span * 0.3, W.cx + W.span * 0.3, rand());
        z = lerp(W.cz - W.span * 0.3, W.cz + W.span * 0.3, rand());
      }
      ok = inRing(outline, x, z) && !insideBuilding(x, z) && !W.colliders.some((c) => x > c.x0 - 0.9 && x < c.x1 + 0.9 && z > c.z0 - 0.9 && z < c.z1 + 0.9);
    }
    if (!ok) continue;
    const color = SHIRT_COLORS[count % SHIRT_COLORS.length];
    const g = makePed(color, { simple: isMobile, pack: count % 4 !== 0, packColor: [0x3b4a5a, 0x5a3b3b, 0x3b5a4a, 0x55506a][count % 4], seed: count * 131 + 17 });
    g.position.set(x, 0, z);
    const ang = still && plaza ? Math.atan2(-(plaza.x - x), -(plaza.z - z)) : rand() * TAU;
    g.rotation.y = ang;
    W.group.add(g);
    W.peds.push({ g, x, z, ang, spd: 1.0 + rand() * 0.9, down: 0, still: !!still, talked: false, phase: rand() * TAU });
    count++;
  }
}

// ---------------- 校外街区（背景城市） ----------------
function buildOuterCity(geo, rand) {
  const outline = geo.outline[0], bb = geo.bbox;
  const pad = 340, step = 72;
  let count = 0;
  const bodyParts = {}, roofParts = [];
  const maxOuter = isMobile ? 95 : 170;
  for (let gx = bb[0] - pad; gx <= bb[1] + pad && count < maxOuter; gx += step) {
    for (let gz = bb[2] - pad; gz <= bb[3] + pad && count < maxOuter; gz += step) {
      if (rand() < 0.22) continue;
      const x = gx + (rand() - 0.5) * step * 0.55, z = gz + (rand() - 0.5) * step * 0.55;
      if (inRing(outline, x, z)) continue;
      let nearB = false;
      for (let k = 0; k < 16; k++) {
        const t = k / 16 * TAU;
        if (inRing(outline, x + Math.cos(t) * 36, z + Math.sin(t) * 36)) { nearB = true; break; }
      }
      if (nearB) continue;
      if (W.roads.some((r) => segDist(x, z, r) < r.w / 2 + 13)) continue;
      const rb = W.ringBox;
      if (rb && x > rb.x0 - 36 && x < rb.x1 + 36 && z > rb.z0 - 36 && z < rb.z1 + 36) continue; // 环路以内留给校园，不摆背景楼
      const w = 16 + Math.floor(rand() * 5) * 4, d = 12 + Math.floor(rand() * 4) * 4;
      const h = (2 + Math.floor(rand() * 7)) * 3.2 + 1;
      const style = ['plaster', 'brick', 'plaster', 'glass', 'soviet'][Math.floor(rand() * 5)];
      (bodyParts[style] = bodyParts[style] || []).push({ geo: facadeBoxGeo(w, h, d), matrix: new THREE.Matrix4().makeTranslation(x, h / 2, z) });
      boxPart(roofParts, w + 0.8, 0.4, d + 0.8, x, h + 0.2, z);
      W.colliders.push({ x0: x - w / 2 - 0.3, x1: x + w / 2 + 0.3, z0: z - d / 2 - 0.3, z1: z + d / 2 + 0.3 });
      count++;
    }
  }
  for (const st in bodyParts) {
    const parts = bodyParts[st];
    const mesh = new THREE.Mesh(mergeGeos(parts), facadeMat(st));
    mesh.receiveShadow = true; W.group.add(mesh);
    parts.forEach((p) => { if (!p.shared) p.geo.dispose(); });
  }
  if (roofParts.length) {
    if (!MAT.roofCity) MAT.roofCity = new THREE.MeshStandardMaterial({ color: 0x5c646c, roughness: 0.85 });
    const mesh = new THREE.Mesh(mergeGeos(roofParts), MAT.roofCity); W.group.add(mesh);
  }
}

// ---------------- 光柱 / 硬币 / 互动道具 ----------------
function makeBeam() {
  const g = new THREE.Group();
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(2.4, 2.4, 90, 12, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffd77a, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending })
  );
  beam.position.y = 45; g.add(beam);
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(2.2, 0), new THREE.MeshStandardMaterial({ color: 0xffd77a, emissive: 0xffb84a, emissiveIntensity: 1.2 }));
  gem.position.y = 22; g.add(gem);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.14, 8, 32), new THREE.MeshBasicMaterial({ color: 0xffd77a, transparent: true, opacity: 0.85 }));
  ring.rotation.x = Math.PI / 2; ring.position.y = 0.35; g.add(ring);
  g.visible = false;
  W.beam = g; W.beamGem = gem;
  W.group.add(g);
}

function addOBB(cx, cz, w, d, ry) {
  const c = Math.cos(ry || 0), s = Math.sin(ry || 0), hw = w / 2, hd = d / 2;
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const lx = sx * hw, lz = sz * hd;
    const wx = cx + lx * c + lz * s, wz = cz - lx * s + lz * c;
    x0 = Math.min(x0, wx); x1 = Math.max(x1, wx); z0 = Math.min(z0, wz); z1 = Math.max(z1, wz);
  }
  W.colliders.push({ x0, x1, z0, z1 });
}
function nearestRoadPoint(px, pz, filter) {
  let best = null, bd = 1e9;
  for (const r of W.roads) {
    if (filter && !filter(r)) continue;
    const dx = r.x2 - r.x1, dz = r.z2 - r.z1, L = dx * dx + dz * dz || 1;
    const t = clamp(((px - r.x1) * dx + (pz - r.z1) * dz) / L, 0, 1);
    const x = r.x1 + dx * t, z = r.z1 + dz * t;
    const d = Math.hypot(px - x, pz - z);
    if (d < bd) { bd = d; best = { x, z, seg: r, bd }; }
  }
  return best;
}

// ---- 公告栏 ----
function propBoard(x, z, ry) {
  const notice = canvasTex(512, 300, (g, w, h) => {
    g.fillStyle = '#c9a26a'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#8a5f34'; g.fillRect(0, 0, w, 16); g.fillRect(0, h - 16, w, 16);
    const r = rng(77);
    for (let i = 0; i < 5; i++) {
      g.fillStyle = ['#f4efe2', '#f7f2e6', '#fff8ea', '#f2ead8', '#f8f4ec'][i];
      g.save(); g.translate(20 + i * 96 + r() * 10, 26 + r() * 14); g.rotate((r() - 0.5) * 0.12);
      g.fillRect(0, 0, 84, 108 + r() * 30);
      g.fillStyle = 'rgba(40,40,40,.6)';
      for (let k = 0; k < 6; k++) g.fillRect(8, 12 + k * 14, 60 - r() * 22, 4);
      g.restore();
    }
    g.fillStyle = 'rgba(160,40,30,.85)'; g.font = 'bold 22px "PingFang SC","Microsoft YaHei",sans-serif';
    g.fillText('校园公告栏', 24, 288);
  });
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry;
  for (const sx of [-1.2, 1.2]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.4, 0.12), MAT.matFrame); p.position.set(sx, 1.2, 0); p.castShadow = true; g.add(p); }
  const board = new THREE.Mesh(new THREE.BoxGeometry(2.7, 1.7, 0.12), MAT.matFrame); board.position.set(0, 1.75, 0); board.castShadow = true; g.add(board);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 1.5), new THREE.MeshStandardMaterial({ map: notice, roughness: 0.85 }));
  face.position.set(0, 1.75, 0.075); g.add(face);
  const face2 = face.clone(); face2.rotation.y = Math.PI; face2.position.z = -0.075; g.add(face2);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.1, 0.7), MAT.canopy); roof.position.set(0, 2.72, 0); g.add(roof);
  W.group.add(g);
  addOBB(x, z, 2.9, 0.5, ry);
  W.interacts.push({ type: 'board', x, z, r: 3.0, label: '看公告', icon: '📋' });
}

// ---- 自动售货机 ----
function propVending(x, z, ry) {
  const front = canvasTex(256, 384, (g, w, h) => {
    g.fillStyle = '#f3f5f7'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#c62f2a'; g.fillRect(0, 0, w, 54);
    g.fillStyle = '#fff'; g.font = 'bold 30px "PingFang SC","Microsoft YaHei",sans-serif'; g.textAlign = 'center'; g.fillText('自动售货', w / 2, 37);
    g.fillStyle = '#dfe8ef'; g.fillRect(18, 66, 220, 206);
    const cols = ['#d8402f', '#2f8fd8', '#e8b02f', '#3fae6a', '#8a5ad8', '#e8782f', '#2fb5b5', '#c84a8a'];
    const r = rng(55);
    for (let row = 0; row < 3; row++) for (let i = 0; i < 6; i++) {
      g.fillStyle = cols[Math.floor(r() * cols.length)];
      g.fillRect(28 + i * 34, 76 + row * 64, 24, 46);
      g.fillStyle = 'rgba(255,255,255,.4)'; g.fillRect(30 + i * 34, 78 + row * 64, 5, 40);
    }
    g.fillStyle = '#2b323a'; g.fillRect(24, 292, 208, 30); g.fillStyle = '#7fe3ff'; g.fillRect(196, 296, 26, 22);
    g.fillStyle = '#3a424b'; g.fillRect(30, 334, 196, 34);
  });
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry;
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.05, 1.95, 0.78), MAT.matWhite); body.position.y = 0.98; body.castShadow = true; g.add(body);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 1.78), new THREE.MeshStandardMaterial({ map: front, roughness: 0.5, emissive: 0xffffff, emissiveMap: front, emissiveIntensity: 0.45 }));
  face.position.set(0, 1.0, 0.4); g.add(face);
  W.group.add(g);
  addOBB(x, z, 1.1, 0.85, ry);
  W.interacts.push({ type: 'vending', x, z, r: 2.5, label: '买饮料 ¥4', icon: '🥤', cx: x + Math.sin(ry) * 1.0, cz: z + Math.cos(ry) * 1.0 });
  W.interacts[W.interacts.length - 1].x = x; W.interacts[W.interacts.length - 1].z = z;
}

// ---- 小吃摊 ----
function propStall(x, z, ry, name) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry;
  const cart = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.1, 1.05), MAT.matWood); cart.position.y = 0.72; cart.castShadow = true; g.add(cart);
  const top = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.1, 1.25), MAT.matWhite); top.position.y = 1.32; g.add(top);
  const shelf = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.16, 0.55), MAT.matFrame); shelf.position.set(0, 1.42, 0.34); g.add(shelf);
  for (const sx of [-1.15, 1.15]) for (const sz of [-0.5, 0.5]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.35, 6), MAT.pole);
    p.position.set(sx, 1.98, sz); g.add(p);
  }
  const aw = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.1, 1.7), new THREE.MeshStandardMaterial({ color: 0xd8573e, roughness: 0.8 }));
  aw.position.set(0, 2.7, 0); aw.rotation.x = 0.12; aw.castShadow = true; g.add(aw);
  const aw2 = new THREE.Mesh(new THREE.BoxGeometry(2.82, 0.11, 0.38), MAT.matWhite);
  aw2.position.set(0, 2.72, 0.42); aw2.rotation.x = 0.12; g.add(aw2);
  const sign = makeSignMesh(name, null, 1.9, 0.5, { bg: '#c0392b', emissive: 0.4 });
  sign.position.set(0, 2.1, 0.62); g.add(sign);
  // 轮子
  for (const sx of [-0.8, 0.8]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.12, 10), MAT.tire); w.rotation.z = Math.PI / 2; w.position.set(sx, 0.26, 0.54); g.add(w); }
  W.group.add(g);
  addOBB(x, z, 2.7, 1.5, ry);
  W.interacts.push({ type: 'food', x, z, r: 2.8, label: '买小吃 ¥8', icon: '🌯', name });
}

// ---- 校车站 + 校车 ----
function propBusStop(geo, plaza) {
  const np = nearestRoadPoint(plaza.x, plaza.z, (r) => !r.ring);
  if (!np) return;
  const r = np.seg, dx = r.x2 - r.x1, dz = r.z2 - r.z1, L = Math.hypot(dx, dz) || 1;
  const ux = dx / L, uz = dz / L, nx = -uz, nz = ux;
  const side = 1;
  const stopX = np.x + nx * (r.w / 2 + 2.2) * side, stopZ = np.z + nz * (r.w / 2 + 2.2) * side;
  const f = resolveCircle(stopX, stopZ, 0.6, 0); const sx = f[0], sz = f[1];
  // 站牌
  const g = new THREE.Group(); g.position.set(sx, 0, sz);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 3.0, 6), MAT.pole); pole.position.y = 1.5; g.add(pole);
  const sign = makeSignMesh('校车站', null, 1.3, 0.55, { bg: '#1f4f8a', emissive: 0.35 });
  sign.position.set(0, 2.9, 0.06); g.add(sign);
  g.rotation.y = Math.atan2(-nx * side, -nz * side);
  W.group.add(g);
  W.circles.push({ x: sx, z: sz, r: 0.25 });
  // 校车（停在站牌旁）
  const bx = np.x + nx * (r.w / 2 - 1.6) * side + ux * 0, bz = np.z + nz * (r.w / 2 - 1.6) * side;
  const bus = new THREE.Group(); bus.position.set(bx, 0, bz); bus.rotation.y = Math.atan2(-ux, -uz);
  const bodyM = new THREE.MeshStandardMaterial({ color: 0xf2f1ea, roughness: 0.5, metalness: 0.2 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.5, 2.5, 7.8), bodyM); body.position.y = 1.55; body.castShadow = true; bus.add(body);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.54, 0.5, 7.5), MAT.matGreenRoof); stripe.position.y = 1.22; bus.add(stripe);
  const winL = new THREE.Mesh(new THREE.BoxGeometry(2.54, 0.8, 6.4), MAT.carGlass); winL.position.y = 2.1; bus.add(winL);
  const front = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.95, 0.08), MAT.carGlass); front.position.set(0, 2.05, -3.92); bus.add(front);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.24, 2.6), MAT.matWhite); roof.position.set(0, 2.95, 0.4); bus.add(roof);
  const wg = new THREE.CylinderGeometry(0.44, 0.44, 0.32, 12); wg.rotateZ(Math.PI / 2);
  for (const wx of [-1.2, 1.2]) for (const wz of [-2.4, 2.4]) { const w = new THREE.Mesh(wg, MAT.tire); w.position.set(wx, 0.44, wz); bus.add(w); }
  const lab = makeSignMesh('武汉理工大学 · 校车', null, 2.2, 0.34, { bg: '#1f4f8a', emissive: 0.2 });
  lab.position.set(0, 1.72, -3.93); lab.rotation.y = Math.PI; bus.add(lab);
  W.group.add(bus);
  addOBB(bx, bz, 2.9, 8.2, bus.rotation.y);
  W.interacts.push({ type: 'bus', x: sx, z: sz, r: 3.4, label: '坐校车', icon: '🚌' });
  W.busPos = { x: bx, z: bz };
}

function buildProps(geo, rand) {
  const outline = geo.outline[0];
  // 湖边：喂鸭子 / 歇脚
  for (const lk of W.lakes) {
    const f = resolveCircle(lk.x + lk.r + 2.6, lk.z + 0.5, 0.7, 0);
    W.interacts.push({ type: 'lake', x: f[0], z: f[1], r: 4.2, fy: 0, label: '在湖边喂鸭子', short: '喂鸭', icon: '🦆' });
  }
  // 硬币：沿路边散落
  const segs = W.roads.filter((r) => !r.ring && Math.hypot(r.x2 - r.x1, r.z2 - r.z1) > 60);
  let tries = 0;
  while (W.coins.length < 16 && tries++ < 260 && segs.length) {
    const seg = segs[Math.floor(rand() * segs.length)];
    const t = rand();
    const dx = seg.x2 - seg.x1, dz = seg.z2 - seg.z1, L = Math.hypot(dx, dz);
    const ux = dx / L, uz = dz / L;
    const side = rand() < 0.5 ? 1 : -1;
    const x = seg.x1 + dx * t + (-uz) * side * (seg.w / 2 + 2.6);
    const z = seg.z1 + dz * t + ux * side * (seg.w / 2 + 2.6);
    if (!inRing(outline, x, z) || insideBuilding(x, z)) continue;
    if (W.colliders.some((c) => x > c.x0 - 0.5 && x < c.x1 + 0.5 && z > c.z0 - 0.5 && z < c.z1 + 0.5)) continue;
    if (W.coins.some((c) => Math.hypot(c.x - x, c.z - z) < 26)) continue;
    const g = new THREE.Group();
    const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), MAT.coin);
    m.position.y = 1.05; g.add(m);
    g.position.set(x, 0, z);
    W.group.add(g);
    W.coins.push({ x, z, g, m, got: false });
  }

  // 共享单车：沿路边一排
  const bikeTries = [];
  for (const seg of segs) {
    const dx = seg.x2 - seg.x1, dz = seg.z2 - seg.z1, L = Math.hypot(dx, dz);
    if (L < 55) continue;
    const ux = dx / L, uz = dz / L;
    for (let s = 26; s < L - 16; s += 58) {
      const side = Math.floor(s / 58) % 2 ? 1 : -1;
      const off = seg.w / 2 + 1.7;
      const x = seg.x1 + ux * s + (-uz) * side * off;
      const z = seg.z1 + uz * s + ux * side * off;
      if (bikeTries.length >= 66) break;
      if (!inRing(outline, x, z) || insideBuilding(x, z) || nearAnyDoor(x, z, 3.5)) continue;
      if (W.colliders.some((c) => x > c.x0 - 0.6 && x < c.x1 + 0.6 && z > c.z0 - 0.6 && z < c.z1 + 0.6)) continue;
      if (W.circles.some((c) => Math.hypot(c.x - x, c.z - z) < c.r + 0.6)) continue;
      bikeTries.push({ x, z, ang: Math.atan2(-ux, -uz) + (side > 0 ? 0.25 : -0.25) + Math.PI / 2 });
    }
  }
  bikeTries.slice(0, 48).forEach((b) => {
    W.bikes.push({ x: b.x, z: b.z, ang: b.ang, idx: W.bikes.length, taken: false, ride: false });
  });

  // 电瓶车：车棚车位优先（充电桩旁），其余沿路散放
  const ebSpots = [];
  (W.shedSpots || []).forEach((sd) => { if (ebSpots.length < 4) ebSpots.push({ x: sd.x, z: sd.z, ang: sd.ang }); });
  const ebCut = Math.max(0, bikeTries.length - 1);
  for (let i = 0; i < Math.min(16, ebCut) && ebSpots.length < 18; i++) {
    const b = bikeTries[ebCut - i - 1];
    if (!b) continue;
    if (ebSpots.some((q) => Math.hypot(q.x - b.x, q.z - b.z) < 8)) continue;
    ebSpots.push({ x: b.x, z: b.z, ang: b.ang + 0.18 });
  }
  ebSpots.slice(0, 18).forEach((b) => {
    W.ebikes.push({ x: b.x, z: b.z, ang: b.ang, idx: W.ebikes.length, taken: false });
  });

  // 广场周边：公告栏、售货机、校车
  const plaza = geo.landmarks.find((l) => l.k === 'plaza');
  if (plaza) {
    const put = (radius, ang, fn) => {
      const x = plaza.x + Math.cos(ang) * radius, z = plaza.z + Math.sin(ang) * radius;
      if (!inRing(outline, x, z)) return;
      const f = resolveCircle(x, z, 0.9, 0); fn(f[0], f[1]);
    };
    put(13.5, 3.55, (x, z) => propBoard(x, z, Math.atan2(plaza.x - x, plaza.z - z)));
    put(14.5, 2.3, (x, z) => propVending(x, z, Math.atan2(plaza.x - x, plaza.z - z)));
    put(14.5, -0.3, (x, z) => propVending(x, z, Math.atan2(plaza.x - x, plaza.z - z)));
    propBusStop(geo, plaza);
    put(20.5, 2.95, (x, z) => propShop(x, z, Math.atan2(plaza.x - x, plaza.z - z)));
    put(19.5, 0.45, (x, z) => propKiosk(x, z, Math.atan2(plaza.x - x, plaza.z - z)));
    placeFuelStation(geo, rand);
    spawnPartner();
  }
  // 生活区：小吃摊 + 售货机
  const dormZones = geo.zones.filter((z) => z.t === '生活服务区').sort((a, b) => b.a - a.a).slice(0, 2);
  dormZones.forEach((zn, i) => {
    let x = 0, z = 0;
    for (const p of zn.r) { x += p[0]; z += p[1]; }
    x /= zn.r.length; z /= zn.r.length;
    if (!inRing(outline, x, z)) return;
    const f = resolveCircle(x, z, 1.0, 0);
    propStall(f[0], f[1], 0.5 + i * 1.8, i === 0 ? '手抓饼' : '热干面');
    const f2 = resolveCircle(f[0] + 4.5, f[1] + 3.5, 0.8, 0);
    if (inRing(outline, f2[0], f2[1])) propVending(f2[0], f2[1], 0.5 + i * 1.8);
  });
  // 听课互动点放在讲台旁
  for (const def of W.buildings) {
    if (def.kind === 'study' && def.lectureX != null) {
      W.interacts.push({ type: 'class', x: def.lectureX, z: def.lectureZ, r: 2.9, fy: 0, label: '听课', short: '听课', icon: '📖', def, rx: def.inX, rz: def.inZ });
    }
  }
  // 宿舍楼：二楼床位附近可以睡觉
  for (const def of W.buildings) {
    if (def.kind === 'dorm' && def.two && def.inX2 != null) {
      W.interacts.push({ type: 'sleep', x: def.inX2, z: def.inZ2, r: 3.4, fy: FH, label: '上床睡觉', short: '睡觉', icon: '🛏️', def });
    }
  }
  // 体育馆：乒乓球台可以来一局
  const ppSeen = {};
  for (const pp of W.furn.pingpong) {
    const rec = findInterior(pp.x, pp.z);
    if (!rec || rec.kind !== 'gym' || ppSeen[rec.name]) continue;
    ppSeen[rec.name] = 1;
    W.interacts.push({ type: 'pingpong', x: pp.x, z: pp.z + 1.9, r: 2.8, fy: 0, label: '乒乓球 · 约一场', short: '乒乓', icon: '🏓', def: rec, ppx: pp.x, ppz: pp.z });
  }
  // 每栋楼按用途和楼层分布的功能点：自习、实验、快递、洗衣、打印、咖啡、借书、参观、训练
  for (const def of W.buildings) {
    const fps = def.floorPts || [];
    const fp = (k) => fps.find((f) => f.k === k);
    const push = (type, x, z, fy, r, label, short, icon) => {
      if (x == null || W.interacts.some((q) => q.type === type && q.def === def && Math.abs((q.fy || 0) - fy) < 1)) return;
      W.interacts.push({ type, x, z, r: r || 3.1, fy, label, short, icon, def });
    };
    const K = def.kind;
    if (K === 'study') {
      for (let k = 1; k < def.levels; k++) {
        const f = fp(k);
        if (!f) continue;
        if (k === 2) push('experiment', f.x, f.z, k * FH, 3.2, '动手做个小实验', '实验', '🧪');
        else push('study', f.x, f.z, k * FH, 3.2, '在自习区看会儿书', '自习', '📚');
      }
    } else if (K === 'dorm') {
      const cp = def.counterPos || { x: def.inX, z: def.inZ };
      push('parcel', cp.x, cp.z, 0, 3.2, '在快递架取包裹', '取件', '📦');
      if (def.washerPos) push('laundry', def.washerPos.x, def.washerPos.z, FH, 3.0, '把衣服丢进洗衣机', '洗衣', '🧺');
      const f1 = fp(1);
      if (f1) push('study', f1.x, f1.z, FH, 3.0, '在宿舍书桌自习', '自习', '📚');
    } else if (K === 'gym') {
      const f1 = fp(1);
      if (f1) push('train', f1.x, f1.z, FH, 3.2, '在器械区练一组', '训练', '🏋️');
      push('study', def.inX, def.inZ, 0, 2.8, '在前台看会儿书', '自习', '📚');
    } else if (K === 'office') {
      const cp = def.counterPos || { x: def.inX, z: def.inZ };
      push('print', cp.x, cp.z, 0, 3.2, '自助打印一份资料', '打印', '🖨️');
      const f1 = fp(1);
      if (f1) push('coffee', f1.x, f1.z, FH, 3.0, '茶水间来杯咖啡', '咖啡', '☕');
    } else if (K === 'library') {
      push('borrow', def.inX, def.inZ, 0, 3.0, '前台借本书', '借书', '📖');
      const f1 = fp(1);
      if (f1) push('study', f1.x, f1.z, FH, 3.2, '在阅览区自习', '自习', '📚');
    } else if (K === 'hall') {
      push('tour', def.inX, def.inZ, 0, 3.0, '跟着讲解逛一圈', '参观', '🏛️');
    }
  }
  // 期末考试点：每栋教学楼一楼进门处
  for (const def of W.buildings) {
    if (def.kind === 'study' && def.fromSpot) W.interacts.push({ type: 'exam', x: def.inX, z: def.inZ, r: 2.9, fy: 0, label: '期末考试 · 进考场', short: '考试', icon: '📝', def });
  }
  buildV11(geo, rand);
  buildV13(geo, rand);
}


// 路面小件：路缘石（人行道外沿）+ 树叶 + 减速提示牌（纯视觉，不挡路）
function buildRoadKit(geo, rand) {
  const outline = geo.outline[0];
  const segs = W.roads.filter((r) => !r.ring && Math.hypot(r.x2 - r.x1, r.z2 - r.z1) > 36);
  const curbList = [];
  for (const r of segs) {
    const dx = r.x2 - r.x1, dz = r.z2 - r.z1, L = Math.hypot(dx, dz);
    const ux = dx / L, uz = dz / L, nx = -uz, nz = ux;
    const alongX = Math.abs(dx) > Math.abs(dz);
    for (const side of [-1, 1]) {
      const off = side * (r.w / 2 + 3.3);
      const step = 3.0;
      for (let t = 2; t < L - 2; t += step) {
        if (curbList.length > 4200) break;
        const x = r.x1 + ux * t + nx * off, z = r.z1 + uz * t + nz * off;
        if (!inRing(outline, x, z) || insideBuilding(x, z)) continue;
        if (W.stationZone && Math.hypot(x - W.stationZone.x, z - W.stationZone.z) < W.stationZone.r) continue;
        curbList.push({ x, z, ry: alongX ? 0 : Math.PI / 2 });
      }
    }
  }
  if (curbList.length) {
    if (!MAT.curb) MAT.curb = new THREE.MeshStandardMaterial({ color: 0xa7a399, roughness: 0.92 });
    const cg = new THREE.BoxGeometry(0.3, 0.13, 2.9);
    const cm = new THREE.InstancedMesh(cg, MAT.curb, curbList.length);
    const d = new THREE.Object3D(), col = new THREE.Color();
    curbList.forEach((c, i) => {
      d.position.set(c.x, 0.065, c.z); d.rotation.set(0, c.ry, 0); d.scale.set(1, 1, 1); d.updateMatrix(); cm.setMatrixAt(i, d.matrix);
      col.setHSL(0.09, 0.06, 0.56 + (hashStr('c' + Math.round(c.x * 3) + '_' + Math.round(c.z * 3)) % 10) / 100); cm.setColorAt(i, col);
    });
    cm.instanceMatrix.needsUpdate = true; if (cm.instanceColor) cm.instanceColor.needsUpdate = true;
    cm.receiveShadow = true; W.group.add(cm);
  }
  // 落叶：银杏黄 / 梧桐褐 / 枫叶红，铺在树下和路边
  if (!MAT.leaf) MAT.leaf = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, side: THREE.DoubleSide });
  const leafPts = [];
  const capL = isMobile ? 520 : 1200;
  for (const tp of W.treePos) {
    const n = 2 + Math.floor(rand() * 4);
    for (let k = 0; k < n && leafPts.length < capL; k++) {
      const a = rand() * TAU, dd = 0.8 + rand() * 4.6;
      const x = tp.x + Math.cos(a) * dd, z = tp.z + Math.sin(a) * dd;
      if (!inRing(outline, x, z) || insideBuilding(x, z) || W.colliders.some((c) => x > c.x0 && x < c.x1 && z > c.z0 && z < c.z1)) continue;
      leafPts.push({ x, z, s: 0.75 + rand() * 0.75, r: rand() * TAU, c: Math.floor(rand() * 4) });
    }
  }
  if (leafPts.length) {
    const lg = new THREE.PlaneGeometry(0.17, 0.1).rotateX(-Math.PI / 2);
    const lm = new THREE.InstancedMesh(lg, MAT.leaf, leafPts.length);
    const d = new THREE.Object3D(), col = new THREE.Color(), pal = [0xd9a53a, 0xc98a34, 0xa9642e, 0xcf5f3a];
    leafPts.forEach((p, i) => {
      d.position.set(p.x, 0.022 + (i % 5) * 0.001, p.z); d.rotation.set(0, p.r, 0); d.scale.set(p.s, p.s, p.s); d.updateMatrix(); lm.setMatrixAt(i, d.matrix);
      col.setHex(pal[p.c]); lm.setColorAt(i, col);
    });
    lm.instanceMatrix.needsUpdate = true; if (lm.instanceColor) lm.instanceColor.needsUpdate = true;
    lm.receiveShadow = true; W.group.add(lm);
  }
}
// ---------------- 实例化的家具 / 门框 / 杂项 ----------------
function buildInstanced() {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const dummy = new THREE.Object3D();
  const list = (arr, mat, cast, geo) => {
    if (!arr || !arr.length) return;
    const im = new THREE.InstancedMesh(geo || box, mat, arr.length);
    arr.forEach((it, i) => {
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(0, it.ry || 0, 0);
      dummy.scale.set(it.sx, it.sy, it.sz);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    });
    im.instanceMatrix.needsUpdate = true;
    if (cast) im.castShadow = true;
    W.group.add(im);
  };
  list(W.floors, MAT.matFloor, false);
  list(W.lampsIn, MAT.matLamp, false);
  list(W.furn.board, MAT.matBoard, false);
  list(W.furn.desk, MAT.matDesk, true);
  list(W.furn.chair, MAT.matChair, true);
  list(W.furn.counter, MAT.matCounter, true);
  list(W.furn.sofa, MAT.matSofa, true);
  list(W.furn.shelf, MAT.matShelf, true);
  if (!MAT.matGoldCol) MAT.matGoldCol = new THREE.MeshStandardMaterial({ color: 0xc9a24a, roughness: 0.35, metalness: 0.65 });
  list(W.frames.filter((f) => !f.mat), MAT.matFrame, false);
  list(W.frames.filter((f) => f.mat === 'dark'), MAT.matFrameDark, false);
  list(W.frames.filter((f) => f.mat === 'gold'), MAT.matGoldCol, false);
  if (W.acUnits.length) {
    const ab = new THREE.BoxGeometry(0.78, 0.55, 0.34); ab.translate(0, 0, 0.17);
    const br = new THREE.BoxGeometry(0.72, 0.06, 0.42); br.translate(0, -0.31, 0.2);
    const ag = mergeGeos([{ geo: ab, matrix: new THREE.Matrix4() }, { geo: br, matrix: new THREE.Matrix4() }]);
    ab.dispose(); br.dispose();
    const am = new THREE.InstancedMesh(ag, MAT.matWhite, W.acUnits.length);
    W.acUnits.forEach((u, i) => { dummy.position.set(u.x, u.y, u.z); dummy.rotation.set(0, u.ry, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); am.setMatrixAt(i, dummy.matrix); });
    am.instanceMatrix.needsUpdate = true; W.group.add(am);
  }
  if (W.balconies.length) {
    const slab = new THREE.BoxGeometry(2.2, 0.12, 1.05); slab.translate(0, 0.08, 0.52);
    const r1 = new THREE.BoxGeometry(2.2, 0.09, 0.07); r1.translate(0, 1.02, 1.02);
    const r2 = new THREE.BoxGeometry(0.07, 0.95, 1.0); r2.translate(-1.05, 0.55, 0.52);
    const r3 = new THREE.BoxGeometry(0.07, 0.95, 1.0); r3.translate(1.05, 0.55, 0.52);
    const bg2 = mergeGeos([{ geo: slab, matrix: new THREE.Matrix4() }, { geo: r1, matrix: new THREE.Matrix4() }, { geo: r2, matrix: new THREE.Matrix4() }, { geo: r3, matrix: new THREE.Matrix4() }]);
    slab.dispose(); r1.dispose(); r2.dispose(); r3.dispose();
    const bm2 = new THREE.InstancedMesh(bg2, MAT.matTrim, W.balconies.length);
    W.balconies.forEach((u, i) => { dummy.position.set(u.x, u.y, u.z); dummy.rotation.set(0, u.ry, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); bm2.setMatrixAt(i, dummy.matrix); });
    bm2.instanceMatrix.needsUpdate = true; bm2.castShadow = true; W.group.add(bm2);
  }
  list(W.canopies, MAT.canopy, false);
  list(W.roofUnits, MAT.plinth, true);
  list(W.furn.bed, MAT.matBed, true);
  list(W.furn.poster, MAT.matPoster, false);
  list(W.furn.plantPot, MAT.matPot, true);
  list(W.furn.plantLeaf, MAT.matPlant, false, new THREE.IcosahedronGeometry(0.42, 1));
  list(W.furn.cooler, MAT.matWhite, true);
  if (!MAT.matPingPongVC) MAT.matPingPongVC = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.1 });
  list(W.furn.pingpong, MAT.matPingPongVC, true, makePingPongGeo());
  list(W.furn.banner, MAT.matBanner, false, new THREE.PlaneGeometry(1, 1));
  // ---- 新增室内家具：电脑、储物柜、洗衣机、灭火器箱、书本、室内采光窗 ----
  if (W.furn.computer.length) {
    if (!MAT.matScreen) MAT.matScreen = new THREE.MeshStandardMaterial({ color: 0x26323c, roughness: 0.45, metalness: 0.3, emissive: 0x1d4863, emissiveIntensity: 0.55 });
    const cp = [];
    boxPart(cp, 0.54, 0.33, 0.04, 0, 0.36, -0.04);
    boxPart(cp, 0.08, 0.14, 0.06, 0, 0.13, -0.06);
    boxPart(cp, 0.24, 0.02, 0.16, 0, 0.06, -0.06);
    boxPart(cp, 0.46, 0.024, 0.16, 0, 0.016, 0.17);
    boxPart(cp, 0.3, 0.02, 0.24, 0.3, 0.014, 0.15);
    list(W.furn.computer, MAT.matScreen, false, mergeGeos(cp));
  }
  if (W.furn.locker.length) {
    if (!MAT.matLocker) MAT.matLocker = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.35 });
    const lp = [];
    const LB = (bw, bh, bd, px, py, pz, col) => lp.push({ geo: new THREE.BoxGeometry(bw, bh, bd), color: col, matrix: new THREE.Matrix4().makeTranslation(px, py, pz) });
    LB(0.62, 1.95, 0.5, 0, 0, 0, 0x74868f);
    for (const sx of [-0.155, 0.155]) {
      LB(0.285, 1.82, 0.03, sx, 0, 0.255, 0x8ea2ad);
      LB(0.03, 0.2, 0.035, sx * 0.62, 0.05, 0.285, 0xd8dde2);
      for (let k = 0; k < 3; k++) LB(0.2, 0.018, 0.02, sx, 0.72 - k * 0.05, 0.275, 0x43525c);
      LB(0.24, 0.04, 0.02, sx, -0.86, 0.275, 0x43525c);
    }
    LB(0.64, 0.08, 0.52, 0, -0.995, 0, 0x3d464d);
    const lgeo = mergeGeosColored(lp); lp.forEach((p) => p.geo.dispose()); lgeo.userData.keep = true;
    list(W.furn.locker, MAT.matLocker, true, lgeo);
  }
  if (W.furn.washer.length) {
    const wp = [];
    boxPart(wp, 0.68, 0.88, 0.64, 0, 0, 0);
    const dr = new THREE.CylinderGeometry(0.21, 0.21, 0.05, 14); dr.rotateX(Math.PI / 2);
    wp.push({ geo: dr, matrix: mat4(0, 0.02, 0.33) });
    boxPart(wp, 0.56, 0.08, 0.04, 0, 0.36, 0.33);
    const wgeo = mergeGeos(wp); dr.dispose();
    list(W.furn.washer, MAT.matWhite, true, wgeo);
    if (!MAT.matWasherDoor) MAT.matWasherDoor = new THREE.MeshStandardMaterial({ color: 0x2b3a46, roughness: 0.3, metalness: 0.5 });
  }
  if (W.furn.redbox.length) list(W.furn.redbox, MAT.matRed, false);
  if (W.furn.winPanel.length) {
    if (!MAT.matWinPanel) MAT.matWinPanel = new THREE.MeshStandardMaterial({ color: 0x9ec6df, roughness: 0.3, metalness: 0.1, emissive: 0xffd98a, emissiveIntensity: 0 });
    list(W.furn.winPanel, MAT.matWinPanel, false, new THREE.PlaneGeometry(1, 1));
  }
  if (W.furn.books.length) {
    if (!MAT.matBook) MAT.matBook = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
    const bm = new THREE.InstancedMesh(box, MAT.matBook, W.furn.books.length);
    const bcol = new THREE.Color(), pal = [0xb5523c, 0x3c6e9c, 0xd0a24e, 0x4f8a63, 0x7a5aa0, 0xc9744c, 0xe3dccb];
    W.furn.books.forEach((b, i) => {
      dummy.position.set(b.x, b.y, b.z); dummy.rotation.set(0, b.ry || 0, 0); dummy.scale.set(b.sx, b.sy, b.sz); dummy.updateMatrix();
      bm.setMatrixAt(i, dummy.matrix); bcol.setHex(pal[b.c % pal.length]); bm.setColorAt(i, bcol);
    });
    bm.instanceMatrix.needsUpdate = true; if (bm.instanceColor) bm.instanceColor.needsUpdate = true; W.group.add(bm);
  }
  if (W.entranceMats.length) {
    if (!MAT.matCarpet) {
      const ctex = canvasTex(256, 180, (g, w, h) => {
        g.fillStyle = '#7c231d'; g.fillRect(0, 0, w, h);
        g.strokeStyle = '#e8bf7a'; g.lineWidth = 8; g.strokeRect(8, 8, w - 16, h - 16);
        g.fillStyle = '#f2d9a4'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.font = 'bold 40px "STKaiti","KaiTi","PingFang SC","Microsoft YaHei",serif'; g.fillText('欢迎光临', w / 2, h * 0.42);
        g.font = '600 20px "PingFang SC","Microsoft YaHei",sans-serif'; g.fillText('WELCOME · WHUT', w / 2, h * 0.74);
      });
      MAT.matCarpet = new THREE.MeshStandardMaterial({ map: ctex, roughness: 0.95 });
    }
    const cg = new THREE.PlaneGeometry(2.7, 1.85).rotateX(-Math.PI / 2);
    list(W.entranceMats, MAT.matCarpet, false, cg);
  }
  if (W.doorLamps.length) list(W.doorLamps, MAT.bulb, false, new THREE.SphereGeometry(0.085, 8, 6));
  // 长椅
  if (W.benches.length) {
    const woodParts = [], metalParts = [];
    const WP = (g, x, y, z, rx, ry, rz) => woodParts.push({ geo: g, matrix: mat4(x, y, z, rx, ry, rz) });
    const MP = (g, x, y, z, rx, ry, rz) => metalParts.push({ geo: g, matrix: mat4(x, y, z, rx, ry, rz) });
    for (let k = 0; k < 4; k++) WP(rboxGeo(1.72, 0.06, 0.115, 0.028), 0, 0.45 + Math.sin(k * 0.5) * 0.008, 0.18 - k * 0.118);
    for (let k = 0; k < 3; k++) WP(rboxGeo(1.72, 0.115, 0.052, 0.025), 0, 0.66 + k * 0.12, -0.25 - k * 0.032, -0.13 - k * 0.035);
    for (const sx of [-1, 1]) {
      for (const sz of [-0.2, 0.2]) MP(new THREE.CylinderGeometry(0.026, 0.032, 0.46, 8), sx * 0.76, 0.23, sz);
      MP(new THREE.CylinderGeometry(0.022, 0.022, 0.56, 8), sx * 0.76, 0.26, 0, Math.PI / 2, 0, 0);
      MP(rboxGeo(0.085, 0.03, 0.62, 0.014), sx * 0.76, 0.02, -0.02);
      const arm = new THREE.TorusGeometry(0.19, 0.022, 6, 12, Math.PI);
      MP(arm, sx * 0.77, 0.5, -0.09, 0, Math.PI / 2, 0);
      MP(new THREE.CylinderGeometry(0.02, 0.024, 0.34, 8), sx * 0.77, 0.34, 0.24);
      WP(rboxGeo(0.075, 0.045, 0.62, 0.02), sx * 0.77, 0.6, -0.02);
    }
    MP(new THREE.CylinderGeometry(0.02, 0.02, 1.54, 8), 0, 0.16, -0.24, 0, 0, Math.PI / 2);
    const benchGeo = mergeGeos(woodParts);
    const frameGeo = mergeGeos(metalParts);
    woodParts.forEach((p) => p.geo.dispose()); metalParts.forEach((p) => p.geo.dispose());
    if (!MAT.matBenchMetal) { MAT.matBenchMetal = new THREE.MeshStandardMaterial({ color: 0x3c4248, roughness: 0.3, metalness: 0.82 }); MAT.matBench.roughness = 0.68; MAT.matBench.color.setHex(0x9c764a); }
    const bm = new THREE.InstancedMesh(benchGeo, MAT.matBench, W.benches.length);
    const fm2 = new THREE.InstancedMesh(frameGeo, MAT.matBenchMetal, W.benches.length);
    W.benches.forEach((b, i) => {
      dummy.position.set(b.x, terrainY(b.x, b.z), b.z); dummy.rotation.set(0, b.ry, 0); dummy.scale.set(1, 1, 1);
      dummy.updateMatrix(); bm.setMatrixAt(i, dummy.matrix); fm2.setMatrixAt(i, dummy.matrix);
    });
    bm.castShadow = true; fm2.castShadow = true; W.group.add(bm); W.group.add(fm2);
  }
  // 灌木
  if (W.bushes.length) {
    const bg = new THREE.IcosahedronGeometry(1, 1);
    const bm = new THREE.InstancedMesh(bg, MAT.matBush, W.bushes.length);
    const col = new THREE.Color();
    W.bushes.forEach((b, i) => {
      dummy.position.set(b.x, terrainY(b.x, b.z) + b.s * 0.55, b.z); dummy.rotation.set(0, b.h, 0); dummy.scale.set(b.s, b.s * 0.72, b.s);
      dummy.updateMatrix(); bm.setMatrixAt(i, dummy.matrix);
      col.setHSL(0.26 + (b.h % 0.05), 0.32, 0.26 + (b.s % 0.08));
      bm.setColorAt(i, col);
    });
    bm.instanceMatrix.needsUpdate = true; if (bm.instanceColor) bm.instanceColor.needsUpdate = true;
    bm.castShadow = true; W.group.add(bm);
  }
  // 共享单车（车架按实例上色 + 深色件）
  const mkInstSet = (list, parts, mats, palette) => {
    const out = [];
    for (const key in parts) {
      const geo = parts[key], mat = mats[key];
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((b, i) => {
        dummy.position.set(b.x, terrainY(b.x, b.z), b.z); dummy.rotation.set(0, b.ang, 0); dummy.scale.set(1, 1, 1);
        dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix);
        if (palette && key === 'frame') im.setColorAt(i, palette[i % palette.length]);
        if (palette && key === 'body') im.setColorAt(i, palette[i % palette.length]);
      });
      im.castShadow = key !== 'glow'; im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      W.group.add(im); out.push(im);
    }
    return out;
  };
  if (W.bikes.length) {
    const set = mkInstSet(W.bikes, makeBikePartGeo(), { frame: MAT.matBike, dark: MAT.matBikeDark }, BIKE_COLORS.map((c) => new THREE.Color(c)));
    W.bikeMesh = set[0]; W.bikeDark = set[1];
  }
  if (W.ebikes.length) {
    const set = mkInstSet(W.ebikes, makeEbikePartGeo(), { body: MAT.matBike, dark: MAT.matEbikeDark, glow: MAT.matEbikeLamp }, EBIKE_COLORS.map((c) => new THREE.Color(c)));
    W.ebikeBody = set[0]; W.ebikeDark = set[1]; W.ebikeGlow = set[2];
  }
  // 花坛底座 & 花
  if (W.flowerBeds.length) {
    if (!MAT.matFlowerBed) MAT.matFlowerBed = new THREE.MeshStandardMaterial({ color: 0x425c3a, roughness: 1 });
    const fm = new THREE.InstancedMesh(new THREE.BoxGeometry(2.2, 0.34, 0.9), MAT.matFlowerBed, W.flowerBeds.length);
    W.flowerBeds.forEach((b, i) => {
      dummy.position.set(b.x, terrainY(b.x, b.z) + 0.17, b.z); dummy.rotation.set(0, b.ry, 0); dummy.scale.set(1, 1, 1);
      dummy.updateMatrix(); fm.setMatrixAt(i, dummy.matrix);
    });
    fm.instanceMatrix.needsUpdate = true; fm.receiveShadow = true; W.group.add(fm);
  }
  if (W.flowers.length) {
    if (!MAT.flower) MAT.flower = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
    const fm = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.24, 0), MAT.flower, W.flowers.length);
    const col = new THREE.Color();
    W.flowers.forEach((f, i) => {
      dummy.position.set(f.x, terrainY(f.x, f.z) + f.y, f.z); dummy.rotation.set(0, f.hue * TAU, 0); dummy.scale.set(f.s, f.s, f.s);
      dummy.updateMatrix(); fm.setMatrixAt(i, dummy.matrix);
      const hues = [0.98, 0.13, 0.0, 0.83, 0.58, 0.08];
      col.setHSL(hues[Math.floor(f.hue * hues.length) % hues.length], 0.72, 0.64);
      fm.setColorAt(i, col);
    });
    fm.instanceMatrix.needsUpdate = true; if (fm.instanceColor) fm.instanceColor.needsUpdate = true;
    W.group.add(fm);
  }
  // 荷叶
  if (W.lotus.length) {
    const lm = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 10).rotateX(-Math.PI / 2), MAT.matPlant, W.lotus.length);
    W.lotus.forEach((l, i) => {
      dummy.position.set(l.x, 0.2, l.z); dummy.rotation.set(0, l.hue * TAU, 0); dummy.scale.set(l.s, 1, l.s);
      dummy.updateMatrix(); lm.setMatrixAt(i, dummy.matrix);
    });
    lm.instanceMatrix.needsUpdate = true; W.group.add(lm);
  }
}

let _floorTagCache = null;
function floorTagTex(t) {
  if (!_floorTagCache) _floorTagCache = {};
  if (_floorTagCache[t]) return _floorTagCache[t];
  _floorTagCache[t] = canvasTex(128, 72, (g, w, h) => {
    g.fillStyle = '#15314a'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#e8bf7a'; g.lineWidth = 4; g.strokeRect(3, 3, w - 6, h - 6);
    g.fillStyle = '#f6e2b0'; g.font = 'bold 42px "PingFang SC","Microsoft YaHei",sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t + 'F', w / 2, h / 2 + 2);
  });
  return _floorTagCache[t];
}
function addFloorTag(text, x, y, z) {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: floorTagTex(text), transparent: true, depthWrite: false }));
  sp.position.set(x, y, z); sp.scale.set(1.45, 0.82, 1);
  W.group.add(sp);
}

// ---------------- 校园设施：篮球场 / 充电车棚 / 紫藤廊架 / 健身角 ----------------
function facilityFree(x, z, w, d) {
  const outline = W.geo.outline[0];
  const R = Math.max(w, d) / 2 + 2;
  if (!inRing(outline, x, z)) return false;
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * TAU;
    if (!inRing(outline, x + Math.cos(a) * R, z + Math.sin(a) * R)) return false;
  }
  for (const r of W.roads) if (segDist(x, z, r) < r.w / 2 + R + 1.5) return false;
  for (const b of W.buildings) if (Math.abs(x - b.x) < R + b.w / 2 + 3 && Math.abs(z - b.z) < R + b.d / 2 + 3) return false;
  for (const lm of W.geo.landmarks) {
    if (lm.k === 'plaza' && Math.hypot(x - lm.x, z - lm.z) < 27 + R) return false;
    if (lm.k === 'lake' && Math.hypot(x - lm.x, z - lm.z) < (lm.r || 60) + 8 + R) return false;
    if (lm.k === 'sport' && Math.abs(x - lm.x) < 66 + R && Math.abs(z - lm.z) < 42 + R) return false;
  }
  for (const f of (W.facilities || [])) if (Math.hypot(x - f.x, z - f.z) < R + f.r + 4) return false;
  if (W.mounds && W.mounds.some((m) => Math.hypot(x - m.x, z - m.z) < m.r + R + 2)) return false;
  if (W.gate && Math.hypot(x - W.gate.x, z - W.gate.z) < 26 + R) return false;
  for (const c of W.colliders) if (x + R > c.x0 && x - R < c.x1 && z + R > c.z0 && z - R < c.z1) return false;
  for (const c of W.circles) if (Math.hypot(x - c.x, z - c.z) < c.r + R) return false;
  return true;
}
function facilitySpot(cx, cz, w, d, rand, rad) {
  rad = rad || 85;
  for (let t = 0; t < 110; t++) {
    const a = rand() * TAU, rr = Math.sqrt(rand()) * rad;
    const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr;
    if (facilityFree(x, z, w, d)) return { x, z, R: Math.max(w, d) / 2 + 2 };
  }
  return null;
}
function alignRy(x, z) {
  const nr = nearestRoadPoint(x, z, (r) => !r.ring);
  if (!nr) return 0;
  const sg = nr.seg;
  return Math.abs(sg.x2 - sg.x1) > Math.abs(sg.z2 - sg.z1) ? Math.PI / 2 : 0;
}
function buildBasketballCourt(x, z, ry, R) {
  const CW = 26, CD = 14;
  const tex = canvasTex(1024, 552, (g, w, h) => {
    g.fillStyle = '#2e5d8c'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#3a7a5d'; g.fillRect(22, 22, w - 44, h - 44);
    g.fillStyle = '#a4473a';
    g.fillRect(22, h * 0.32, 152, h * 0.36); g.fillRect(w - 174, h * 0.32, 152, h * 0.36);
    g.strokeStyle = 'rgba(255,255,255,.92)'; g.lineWidth = 5;
    g.strokeRect(22, 22, w - 44, h - 44);
    g.beginPath(); g.moveTo(w / 2, 22); g.lineTo(w / 2, h - 22); g.stroke();
    g.beginPath(); g.arc(w / 2, h / 2, 62, 0, TAU); g.stroke();
    g.strokeRect(22, h * 0.32, 152, h * 0.36); g.strokeRect(w - 174, h * 0.32, 152, h * 0.36);
    g.beginPath(); g.arc(174, h / 2, 52, -Math.PI / 2, Math.PI / 2); g.stroke();
    g.beginPath(); g.arc(w - 174, h / 2, 52, Math.PI / 2, Math.PI * 1.5); g.stroke();
    g.beginPath(); g.arc(84, h / 2, h * 0.44, -Math.PI / 2.3, Math.PI / 2.3); g.stroke();
    g.beginPath(); g.arc(w - 84, h / 2, h * 0.44, Math.PI - Math.PI / 2.3, Math.PI + Math.PI / 2.3); g.stroke();
    g.fillStyle = 'rgba(255,255,255,.10)'; g.beginPath(); g.arc(w / 2, h / 2, 94, 0, TAU); g.fill();
    g.fillStyle = 'rgba(255,255,255,.5)'; g.font = 'bold 38px "PingFang SC","Microsoft YaHei",sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('WHUT', w / 2, h / 2 + 2);
  });
  const base = new THREE.Mesh(new THREE.BoxGeometry(CW + 1.8, 0.06, CD + 1.8),
    new THREE.MeshStandardMaterial({ color: 0x8c8982, roughness: 0.95 }));
  base.position.set(x, 0.02, z); base.rotation.y = ry; base.receiveShadow = true; W.group.add(base);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(CW, CD).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92 }));
  floor.position.set(x, 0.06, z); floor.rotation.y = ry; floor.receiveShadow = true; W.group.add(floor);

  const unit = new THREE.Group(); unit.position.set(x, 0, z); unit.rotation.y = ry; W.group.add(unit);
  const poleM = MAT.matLampPole;
  const boardTex = canvasTex(160, 112, (g, w, h) => {
    g.fillStyle = '#f4f2ec'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#c23a2e'; g.lineWidth = 6; g.strokeRect(4, 4, w - 8, h - 8);
    g.lineWidth = 5; g.strokeRect(w * 0.34, h * 0.42, w * 0.32, h * 0.34);
  });
  const boardMat = new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.6, side: THREE.DoubleSide });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xe0612a, roughness: 0.45, metalness: 0.5 });
  const netMat = new THREE.MeshBasicMaterial({ color: 0xf2f2f2, wireframe: true, transparent: true, opacity: 0.7 });
  for (const sx of [-1, 1]) {
    const bx = sx * (CW / 2 - 1.1);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 3.65, 8), poleM);
    pole.position.set(bx + sx * 0.85, 1.82, 0); pole.castShadow = true; unit.add(pole);
    const basePl = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.16, 0.7), MAT.stoneDark);
    basePl.position.set(bx + sx * 0.85, 0.08, 0); unit.add(basePl);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.1, 0.12), poleM);
    arm.position.set(bx + sx * 0.12, 3.56, 0); unit.add(arm);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.05, 1.8), boardMat);
    back.position.set(bx - sx * 0.52, 3.34, 0); unit.add(back);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.024, 6, 18), rimMat);
    rim.rotation.x = Math.PI / 2; rim.position.set(bx - sx * 1.02, 3.05, 0); unit.add(rim);
    const net = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.14, 0.44, 10, 2, true), netMat);
    net.position.set(bx - sx * 1.02, 2.81, 0); unit.add(net);
    const wx = x + Math.cos(ry) * (bx + sx * 0.85), wz = z - Math.sin(ry) * (bx + sx * 0.85);
    W.circles.push({ x: wx, z: wz, r: 0.3 });
  }
  // 围网：四面铁网，柱与横梁合并成一批；碰撞用包围盒
  const fenceMat = new THREE.MeshBasicMaterial({ color: 0xc9d4d8, transparent: true, opacity: 0.15, side: THREE.DoubleSide, depthWrite: false });
  const FH = 3.1;
  const fenceParts = [];
  const FC = (x_, y_, z_) => { const c = new THREE.CylinderGeometry(0.055, 0.06, FH + 0.16, 6); fenceParts.push({ geo: c, matrix: mat4(x_, y_, z_) }); };
  const FB = (bw, bh, bd, x_, y_, z_) => fenceParts.push({ geo: new THREE.BoxGeometry(bw, bh, bd), matrix: mat4(x_, y_, z_) });
  const addFence = (lx, lz, lw, ld) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(lw, FH, ld), fenceMat);
    m.position.set(lx, FH / 2, lz); unit.add(m);
    const along = Math.max(lw, ld), n = Math.max(2, Math.round(along / 4.4));
    for (let i = 0; i <= n; i++) {
      const t = (i / n - 0.5) * along;
      FC(lw > ld ? t : lx, (FH + 0.16) / 2, lw > ld ? lz : t + lz);
    }
    FB(lw > ld ? lw + 0.1 : 0.09, 0.09, lw > ld ? 0.09 : ld + 0.1, lx, FH, lz);
    const wx = x + lx * Math.cos(ry) + lz * Math.sin(ry);
    const wz = z - lx * Math.sin(ry) + lz * Math.cos(ry);
    addOBB(wx, wz, lw + 0.2, ld + 0.2, ry);
  };
  addFence(0, -CD / 2, CW, 0.16);
  addFence(-CW / 2, 0, 0.16, CD);
  addFence(CW / 2, 0, 0.16, CD);
  // +Z 侧中间留 3.4m 出入口
  addFence(-(CW / 4 + 0.85), CD / 2, CW / 2 - 1.7, 0.16);
  addFence(CW / 4 + 0.85, CD / 2, CW / 2 - 1.7, 0.16);
  {
    const fm = new THREE.Mesh(mergeGeos(fenceParts), poleM);
    fm.castShadow = true; unit.add(fm);
    fenceParts.forEach((p) => p.geo.dispose());
  }
  // 场边休息长椅 + 记分牌
  const benchLocal = ry === 0 || ry === Math.PI ? [0, CD / 2 + 1.3] : [0, CD / 2 + 1.3];
  const rx = Math.cos(ry) * benchLocal[0] + Math.sin(ry) * benchLocal[1];
  const rz = -Math.sin(ry) * benchLocal[0] + Math.cos(ry) * benchLocal[1];
  W.benches.push({ x: x + rx, z: z + rz, ry: ry + Math.PI });
  const sb = new THREE.Group(); sb.position.set(x + Math.cos(ry) * (CW / 2 + 1.2), 0, z - Math.sin(ry) * (CW / 2 + 1.2)); sb.rotation.y = ry;
  const sp = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 2.0, 6), poleM); sp.position.y = 1.0; sb.add(sp);
  const sc = canvasTex(160, 96, (g, w, h) => {
    g.fillStyle = '#1d2530'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffd35a'; g.font = 'bold 30px "PingFang SC","Microsoft YaHei",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('0 : 0', w / 2, 30);
    g.fillStyle = '#e8f0f8'; g.font = 'bold 20px "PingFang SC","Microsoft YaHei",sans-serif'; g.fillText('南湖球场', w / 2, 68);
  });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.6), new THREE.MeshStandardMaterial({ map: sc, roughness: 0.7, side: THREE.DoubleSide }));
  face.position.set(0, 2.05, 0.03); sb.add(face);
  W.group.add(sb);

  W.facilities.push({ x, z, r: R || 16, kind: 'court' });
  // 篮筐世界坐标 + 朝球场中心的方向（比赛用）
  const hoops = [];
  for (const sx of [-1, 1]) {
    const lx = sx * 10.88, lz = 0;
    const hx = x + Math.cos(ry) * lx + Math.sin(ry) * lz, hz = z - Math.sin(ry) * lx + Math.cos(ry) * lz;
    let ox = x - hx, oz = z - hz; const ol = Math.hypot(ox, oz) || 1;
    hoops.push({ x: hx, z: hz, y: 3.05, ox: ox / ol, oz: oz / ol });
  }
  W.court = { x, z, ry, r: 14, hoops };
  W.interacts.push({ type: 'hoop', x: x + Math.sin(ry) * (CD / 2 - 3.2), z: z + Math.cos(ry) * (CD / 2 - 3.2), r: 4.6, fy: 0, label: '篮球场 · 来一场', short: '打球', icon: '🏀' });
}
function buildBikeShed(x, z, ry, R) {
  const SW = 9.6, SD = 4.8;
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; W.group.add(g);
  const metal = MAT.matLampPole;
  const pad = new THREE.Mesh(new THREE.BoxGeometry(SW + 0.9, 0.06, SD + 0.9), new THREE.MeshStandardMaterial({ color: 0x9a978f, roughness: 0.95 }));
  pad.position.y = 0.03; pad.receiveShadow = true; g.add(pad);
  for (const [cx, cz] of [[-SW / 2 + 0.3, -SD / 2 + 0.3], [SW / 2 - 0.3, -SD / 2 + 0.3], [-SW / 2 + 0.3, SD / 2 - 0.3], [SW / 2 - 0.3, SD / 2 - 0.3]]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.105, 2.7, 8), metal);
    p.position.set(cx, 1.35, cz); p.castShadow = true; g.add(p);
    W.circles.push({ x: x + cx * Math.cos(ry) + cz * Math.sin(ry), z: z - cx * Math.sin(ry) + cz * Math.cos(ry), r: 0.22 });
  }
  const roofM = new THREE.MeshStandardMaterial({ color: 0x46627a, roughness: 0.5, metalness: 0.4 });
  const roof = new THREE.Mesh(new THREE.BoxGeometry(SW + 0.7, 0.1, SD + 1.0), roofM);
  roof.position.set(0, 2.78, 0.12); roof.rotation.x = 0.085; roof.castShadow = true; g.add(roof);
  const roofEdge = new THREE.Mesh(new THREE.BoxGeometry(SW + 0.8, 0.13, 0.12), MAT.matTrim);
  roofEdge.position.set(0, 2.97, -SD / 2 - 0.3); g.add(roofEdge);
  const back = new THREE.Mesh(new THREE.BoxGeometry(SW, 1.05, 0.08), MAT.matTrim);
  back.position.set(0, 0.58, -SD / 2 + 0.08); back.receiveShadow = true; g.add(back);
  // 充电桩 x3
  for (let i = 0; i < 3; i++) {
    const px = -SW / 2 + 1.9 + i * (SW - 3.8) / 2, pz = -SD / 2 + 0.72;
    const pole = new THREE.Mesh(new THREE.BoxGeometry(0.34, 1.3, 0.24), new THREE.MeshStandardMaterial({ color: 0xe6eae8, roughness: 0.6 }));
    pole.position.set(px, 0.65, pz); pole.castShadow = true; g.add(pole);
    const face = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.3, 0.03), new THREE.MeshStandardMaterial({ color: 0x22303a, emissive: 0x0f3d2a, emissiveIntensity: 0.6 }));
    face.position.set(px, 1.0, pz + 0.13); g.add(face);
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.03), new THREE.MeshBasicMaterial({ color: 0x5fe08a }));
    led.position.set(px, 1.16, pz + 0.14); g.add(led);
    tubePart(W._shedTubes || (W._shedTubes = []), px + 0.15, 0.82, pz + 0.12, px + 0.52, 0.36, pz + 0.3, 0.016);
    const wx = x + px * Math.cos(ry) + pz * Math.sin(ry), wz = z - px * Math.sin(ry) + pz * Math.cos(ry);
    W.circles.push({ x: wx, z: wz, r: 0.26 });
    W.chargers.push({ x: wx, z: wz });
    W.interacts.push({ type: 'charger', x: wx, z: wz, r: 3.0, label: '电瓶车充电桩', short: '充电桩', icon: '🔌' });
  }
  const sign = makeSignMesh('非机动车棚 · 充电桩', null, 3.6, 0.55, { bg: '#1f5a45', emissive: 0.3 });
  sign.position.set(0, 2.5, SD / 2 + 0.03); g.add(sign);
  for (let i = 0; i < 5; i++) {
    const lx = -SW / 2 + 1.15 + i * (SW - 2.3) / 4, lz = 0.85;
    W.shedSpots.push({ x: x + lx * Math.cos(ry) + lz * Math.sin(ry), z: z - lx * Math.sin(ry) + lz * Math.cos(ry), ang: ry + Math.PI / 2 });
  }
  W.facilities.push({ x, z, r: R || 8, kind: 'shed' });
}
function buildCanteen(x, z, ry, R) {
  const CW = 19, CD = 12, H = 4.4, T = 0.42;
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; W.group.add(g);
  const wcol = (lx, lz, lw, ld) => {
    const wx = x + lx * Math.cos(ry) + lz * Math.sin(ry);
    const wz = z - lx * Math.sin(ry) + lz * Math.cos(ry);
    addOBB(wx, wz, lw, ld, ry);
  };
  const pad = new THREE.Mesh(new THREE.BoxGeometry(CW + 1.2, 0.1, CD + 1.4), new THREE.MeshStandardMaterial({ color: 0x9c968c, roughness: 0.95 }));
  pad.position.set(0, 0.05, 0.1); pad.receiveShadow = true; g.add(pad);
  const floorTex = canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = '#dcd3c0'; c.fillRect(0, 0, w, h);
    c.strokeStyle = 'rgba(126,114,96,.4)'; c.lineWidth = 4;
    for (let i = 0; i <= 4; i++) { c.beginPath(); c.moveTo(i * 64, 0); c.lineTo(i * 64, h); c.stroke(); c.beginPath(); c.moveTo(0, i * 64); c.lineTo(w, i * 64); c.stroke(); }
  });
  floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping; floorTex.repeat.set(6, 4);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(CW, CD).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.85 }));
  floor.position.set(0, 0.11, 0.1); floor.receiveShadow = true; g.add(floor);
  const wm = new THREE.MeshStandardMaterial({ color: 0xe6decc, roughness: 0.9 });
  const back = new THREE.Mesh(new THREE.BoxGeometry(CW + 0.8, H, T), wm); back.position.set(0, H / 2, -CD / 2 - T / 2); back.castShadow = true; back.receiveShadow = true; g.add(back);
  for (const sx of [-1, 1]) {
    const sw = new THREE.Mesh(new THREE.BoxGeometry(T, H, CD + 0.8), wm);
    sw.position.set(sx * (CW / 2 + T / 2), H / 2, 0.1); sw.castShadow = true; sw.receiveShadow = true; g.add(sw);
  }
  wcol(0, -CD / 2 - T / 2, CW + 0.8, T + 0.2);
  wcol(-(CW / 2 + T / 2), 0.1, T + 0.2, CD + 0.8);
  wcol(CW / 2 + T / 2, 0.1, T + 0.2, CD + 0.8);
  // 前檐柱 + 屋顶
  for (const sx of [-1, 1]) {
    const colm = new THREE.Mesh(new THREE.BoxGeometry(0.46, H, 0.46), MAT.stone);
    colm.position.set(sx * (CW / 2 - 0.6), H / 2, CD / 2 + 0.28); colm.castShadow = true; g.add(colm);
    wcol(sx * (CW / 2 - 0.6), CD / 2 + 0.28, 0.72, 0.72);
  }
  const roof = new THREE.Mesh(new THREE.BoxGeometry(CW + 1.7, 0.34, CD + 2.0), new THREE.MeshStandardMaterial({ color: 0x5d6872, roughness: 0.8 }));
  roof.position.set(0, H + 0.17, 0.32); roof.castShadow = true; g.add(roof);
  const fascia = new THREE.Mesh(new THREE.BoxGeometry(CW + 1.9, 0.5, 0.26), MAT.matRed);
  fascia.position.set(0, H - 0.22, CD / 2 + 0.92); g.add(fascia);
  const cname = (W.geo.name || '校内') + '学生食堂';
  const sign = makeSignMesh(cname, 'CANTEEN', CW * 0.52, 1.2, { bg: '#8f2a1f', emissive: 0.5 });
  sign.position.set(0, H + 0.95, CD / 2 + 0.82); g.add(sign);
  // 打饭窗口台 + 菜单牌 + 窗口亮带
  const counter = new THREE.Mesh(new THREE.BoxGeometry(CW - 2.6, 1.02, 0.9), new THREE.MeshStandardMaterial({ color: 0xd9ccb2, roughness: 0.7 }));
  counter.position.set(0, 0.62, -CD / 2 + 0.85); counter.castShadow = true; counter.receiveShadow = true; g.add(counter);
  wcol(0, -CD / 2 + 0.85, CW - 2.6, 1.05);
  const menuTex = canvasTex(768, 224, (c, w, h) => {
    c.fillStyle = '#20323c'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#ffd35a'; c.font = 'bold 38px "PingFang SC","Microsoft YaHei",sans-serif'; c.textAlign = 'left'; c.textBaseline = 'middle';
    c.fillText('今日窗口', 26, 34);
    const items = [['热干面', '¥8'], ['鸡腿饭套餐', '¥15'], ['豆浆', '¥3'], ['卤蛋', '¥2']];
    items.forEach((it, i) => {
      c.fillStyle = '#f6f1e6'; c.font = 'bold 32px "PingFang SC","Microsoft YaHei",sans-serif';
      c.fillText(it[0], 30 + (i % 2) * 384, 94 + Math.floor(i / 2) * 64);
      c.fillStyle = '#ffd35a'; c.fillText(it[1], 260 + (i % 2) * 384, 94 + Math.floor(i / 2) * 64);
    });
  });
  const menu = new THREE.Mesh(new THREE.PlaneGeometry(CW * 0.44, 1.42), new THREE.MeshStandardMaterial({ map: menuTex, roughness: 0.6, emissive: 0x333333, emissiveIntensity: 0.25 }));
  menu.position.set(0, 2.62, -CD / 2 + 0.12); g.add(menu);
  const win = new THREE.Mesh(new THREE.PlaneGeometry(CW - 3.2, 1.22), new THREE.MeshStandardMaterial({ color: 0xbfd8df, emissive: 0x335566, emissiveIntensity: 0.55, roughness: 0.4 }));
  win.position.set(0, 1.95, -CD / 2 + 0.06); g.add(win);
  // 餐桌椅
  const tableM = new THREE.MeshStandardMaterial({ color: 0xb08a5c, roughness: 0.6 });
  const seatM = new THREE.MeshStandardMaterial({ color: 0x3b6c74, roughness: 0.65 });
  const tparts = [], sparts = [];
  for (let ix = 0; ix < 3; ix++) for (let iz = 0; iz < 2; iz++) {
    const tx = -CW / 2 + 3.4 + ix * 5.8, tz = -CD / 2 + 3.4 + iz * 5.1;
    const top = new THREE.BoxGeometry(2.6, 0.09, 1.1); top.translate(tx, 0.78, tz); tparts.push({ geo: top, matrix: new THREE.Matrix4() });
    for (const sx of [-1.05, 1.05]) { const lg = new THREE.BoxGeometry(0.09, 0.74, 0.9); lg.translate(tx + sx, 0.42, tz); tparts.push({ geo: lg, matrix: new THREE.Matrix4() }); }
    for (const sz of [-0.82, 0.82]) for (const sx of [-0.75, 0.75]) { const st = new THREE.BoxGeometry(0.42, 0.46, 0.42); st.translate(tx + sx, 0.23, tz + sz); sparts.push({ geo: st, matrix: new THREE.Matrix4() }); }
    wcol(tx, tz, 2.9, 1.35);
  }
  const tmesh = new THREE.Mesh(mergeGeos(tparts), tableM); tmesh.castShadow = true; tmesh.receiveShadow = true; g.add(tmesh); tparts.forEach((p) => p.geo.dispose());
  const smesh = new THREE.Mesh(mergeGeos(sparts), seatM); smesh.castShadow = true; g.add(smesh); sparts.forEach((p) => p.geo.dispose());
  for (let i = -1; i <= 1; i++) {
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.82, 0.26, 16), MAT.bulb);
    lamp.position.set(i * 5.4, H - 0.62, 1.6); g.add(lamp);
  }
  W.interacts.push({ type: 'canteen', x: x + (-CD / 2 + 2.0) * Math.sin(ry), z: z + (-CD / 2 + 2.0) * Math.cos(ry), r: 4.0, label: '食堂打饭', short: '打饭', icon: '🍜' });
  W.facilities.push({ x, z, r: R || 12, kind: 'canteen' });
}
function buildPergola(x, z, ry, R) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; W.group.add(g);
  const PW = 8.6, PD = 4.2, H = 2.85;
  const colM = MAT.matRed;
  for (const [cx, cz] of [[-PW / 2, -PD / 2], [PW / 2, -PD / 2], [-PW / 2, PD / 2], [PW / 2, PD / 2]]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.28, H, 0.28), colM);
    p.position.set(cx, H / 2, cz); p.castShadow = true; g.add(p);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.12, 0.4), MAT.stone);
    cap.position.set(cx, H + 0.05, cz); g.add(cap);
    W.circles.push({ x: x + cx * Math.cos(ry) + cz * Math.sin(ry), z: z - cx * Math.sin(ry) + cz * Math.cos(ry), r: 0.3 });
  }
  for (const cz of [-PD / 2, PD / 2]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(PW + 0.9, 0.2, 0.22), MAT.matWood);
    beam.position.set(0, H + 0.16, cz); beam.castShadow = true; g.add(beam);
  }
  const slatParts = [];
  for (let i = 0; i <= 14; i++) slatParts.push({ geo: new THREE.BoxGeometry(0.08, 0.14, PD + 0.9), matrix: mat4(-PW / 2 + i * PW / 14, H + 0.34, 0) });
  const slat = new THREE.Mesh(mergeGeos(slatParts), MAT.matWood); slat.castShadow = true; g.add(slat);
  slatParts.forEach((p) => p.geo.dispose());
  // 紫藤花串
  const r = rng(hashStr('pergola') + 3);
  const clusters = [];
  for (let i = 0; i < 30; i++) clusters.push({ x: -PW / 2 + r() * PW, y: H + 0.06 + r() * 0.22, z: -PD / 2 + r() * PD, s: 0.45 + r() * 0.85 });
  const im = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.3, 0), new THREE.MeshStandardMaterial({ color: 0x8a6ec2, roughness: 0.85 }), clusters.length);
  const dm = new THREE.Object3D();
  clusters.forEach((c, i) => { dm.position.set(c.x, c.y, c.z); dm.scale.set(c.s, c.s * 1.3, c.s); dm.rotation.set(0, r() * TAU, 0); dm.updateMatrix(); im.setMatrixAt(i, dm.matrix); });
  im.instanceMatrix.needsUpdate = true; g.add(im);
  // 廊架下的长椅
  W.benches.push({ x: x + Math.sin(ry) * 1.1, z: z + Math.cos(ry) * 1.1, ry: ry + Math.PI });
  W.benches.push({ x: x - Math.sin(ry) * 1.1, z: z - Math.cos(ry) * 1.1, ry: ry });
  W.facilities.push({ x, z, r: R || 7, kind: 'pergola' });
}
function buildFitness(x, z, ry, R) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; W.group.add(g);
  const mat = new THREE.MeshStandardMaterial({ color: 0xb7a37f, roughness: 0.98 });
  const pad = new THREE.Mesh(new THREE.CircleGeometry(6.4, 26).rotateX(-Math.PI / 2), mat);
  pad.position.y = 0.045; pad.receiveShadow = true; g.add(pad);
  const metal = MAT.matLampPole;
  const rails = [];
  // 两组单杠
  for (const bx of [-3.6, -1.6]) {
    for (const sz of [-0.7, 0.7]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 2.4, 8), metal);
      p.position.set(bx, 1.2, sz); p.castShadow = true; g.add(p);
      W.circles.push({ x: x + bx * Math.cos(ry) + sz * Math.sin(ry), z: z - bx * Math.sin(ry) + sz * Math.cos(ry), r: 0.18 });
    }
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.56, 8), MAT.matChrome);
    bar.rotation.x = Math.PI / 2; bar.position.set(bx, 2.34, 0); g.add(bar);
    rails.push(bar);
  }
  // 双杠
  for (const sx of [0.6, 1.4]) {
    for (const pz of [-0.8, 0.8]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 1.3, 8), metal);
      p.position.set(1.0 + (sx - 1.0) * 1.0, 0.65, pz); p.castShadow = true; g.add(p);
      W.circles.push({ x: x + sx * Math.cos(ry) + pz * Math.sin(ry), z: z - sx * Math.sin(ry) + pz * Math.cos(ry), r: 0.16 });
    }
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.9, 8), MAT.matChrome);
    bar.rotation.x = Math.PI / 2; bar.position.set(sx, 1.32, 0); g.add(bar);
  }
  // 石桌石凳
  const tx = 3.9, tz = 0;
  const table = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.78, 0.12, 16), MAT.stone); table.position.set(tx, 0.72, tz); table.castShadow = true; g.add(table);
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.34, 0.68, 12), MAT.stoneDark); ped.position.set(tx, 0.34, tz); g.add(ped);
  for (let i = 0; i < 4; i++) {
    const a = i / 4 * TAU + Math.PI / 4;
    const st = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.44, 10), MAT.stoneDark);
    st.position.set(tx + Math.cos(a) * 1.25, 0.22, tz + Math.sin(a) * 1.25); st.castShadow = true; g.add(st);
  }
  W.circles.push({ x: x + tx * Math.cos(ry) + tz * Math.sin(ry), z: z - tx * Math.sin(ry) + tz * Math.cos(ry), r: 1.05 });
  W.interacts.push({ type: 'pullup', x: x + (-2.6) * Math.cos(ry), z: z - (-2.6) * Math.sin(ry), r: 2.8, label: '拉一组引体向上', short: '引体向上', icon: '💪' });
  W.facilities.push({ x, z, r: R || 8, kind: 'fitness' });
}
function buildFacilities(geo, rand) {
  const centers = [];
  for (const lm of geo.landmarks) if (lm.k === 'plaza' || lm.k === 'sport') centers.push({ x: lm.x, z: lm.z, w: 40 });
  for (const zn of geo.zones) {
    if (zn.t === '生活服务区' || zn.t === '文体活动区' || zn.t === '教学科研区') {
      let x = 0, z = 0;
      for (const p of zn.r) { x += p[0]; z += p[1]; }
      centers.push({ x: x / zn.r.length, z: z / zn.r.length, w: zn.t === '生活服务区' ? 60 : zn.t === '文体活动区' ? 50 : 30 });
    }
  }
  const SIZES = { court: [28, 16], canteen: [23, 15], shed: [13, 8], pergola: [11, 7], fitness: [13, 9] };
  // 依次尝试，每个设施给多个候选中心
  const order = [['court', 95], ['canteen', 150], ['shed', 150], ['pergola', 0], ['fitness', 0]];
  for (const [kind, near] of order) {
    const cs = near === 150 ? centers.filter((c) => c.w === 60).concat(centers.filter((c) => c.w !== 60)) : centers;
    let done = false;
    for (const c of cs) {
      const sz = SIZES[kind];
      const p = facilitySpot(c.x, c.z, sz[0], sz[1], rand, near || 95);
      if (!p) continue;
      const ry = alignRy(p.x, p.z);
      if (kind === 'court') buildBasketballCourt(p.x, p.z, ry, p.R);
      else if (kind === 'canteen') buildCanteen(p.x, p.z, ry, p.R);
      else if (kind === 'shed') buildBikeShed(p.x, p.z, ry, p.R);
      else if (kind === 'pergola') buildPergola(p.x, p.z, ry, p.R);
      else buildFitness(p.x, p.z, ry, p.R);
      done = true;
      break;
    }
    if (!done) console.warn('[facility] 没放下 ' + kind);
  }
}

// ---------------- 校园小细节：垃圾桶 / 井盖 / 消防栓 / 道旗 / 湖石 / 鸭子 / 鸟 / 花瓣 / 烟 ----------------
function buildRoadSigns(geo, rand) {
  const outline = geo.outline[0];
  const main = W.roads.filter((r) => !r.ring).sort((a, b) => b.w - a.w)[0];
  if (!main) return;
  const dx = main.x2 - main.x1, dz = main.z2 - main.z1, L = Math.hypot(dx, dz);
  const ux = dx / L, uz = dz / L, nx = -uz, nz = ux;
  const poleM = MAT.matLampPole;
  // 减速带
  const stripe = canvasTex(128, 32, (g, w, h) => {
    g.fillStyle = '#e8b620'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#242424';
    for (let i = -2; i < 8; i++) { g.beginPath(); g.moveTo(i * 20, h); g.lineTo(i * 20 + 20, 0); g.lineTo(i * 20 + 30, 0); g.lineTo(i * 20 + 10, h); g.closePath(); g.fill(); }
  });
  stripe.wrapS = THREE.RepeatWrapping; stripe.repeat.set(Math.max(2, Math.round(main.w / 2.2)), 1);
  const bumpMat = new THREE.MeshStandardMaterial({ map: stripe, roughness: 0.8 });
  for (const t of [0.16, 0.84]) {
    const bump = new THREE.Mesh(new THREE.BoxGeometry(main.w - 1.4, 0.075, 0.62), bumpMat);
    bump.position.set(main.x1 + dx * t, 0.038, main.z1 + dz * t);
    bump.rotation.y = Math.atan2(-ux, -uz); bump.receiveShadow = true; W.group.add(bump);
  }
  // 限速 20 牌
  const spdTex = canvasTex(256, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#f4f2ec'; g.beginPath(); g.arc(128, 128, 118, 0, TAU); g.fill();
    g.strokeStyle = '#c8322a'; g.lineWidth = 26; g.beginPath(); g.arc(128, 128, 104, 0, TAU); g.stroke();
    g.fillStyle = '#1d2126'; g.font = 'bold 118px "PingFang SC","Microsoft YaHei",sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('20', 128, 134);
  });
  const spdMat = new THREE.MeshStandardMaterial({ map: spdTex, transparent: true, roughness: 0.6, side: THREE.DoubleSide });
  const putSign = (x, z, ry) => {
    const grp = new THREE.Group(); grp.position.set(x, 0, z); grp.rotation.y = ry;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 3.0, 8), poleM);
    pole.position.y = 1.5; pole.castShadow = true; grp.add(pole);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.85, 0.85), spdMat);
    face.position.set(0, 2.55, 0.06); grp.add(face);
    W.group.add(grp);
    W.circles.push({ x, z, r: 0.16 });
  };
  for (const t of [0.05, 0.95]) {
    const side = t < 0.5 ? -1 : 1;
    const sx = main.x1 + dx * t + nx * (main.w / 2 + 1.8) * side, sz = main.z1 + dz * t + nz * (main.w / 2 + 1.8) * side;
    if (inRing(outline, sx, sz)) putSign(sx, sz, Math.atan2(-ux, -uz));
  }
  // 校园导览牌（广场两侧）
  const guideTex = canvasTex(512, 320, (g, w, h) => {
    g.fillStyle = '#1c4a7a'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#e8f0f8'; g.lineWidth = 8; g.strokeRect(8, 8, w - 16, h - 16);
    g.fillStyle = '#ffffff'; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.font = 'bold 42px "PingFang SC","Microsoft YaHei",sans-serif';
    g.fillText('武汉理工大学', 40, 60);
    g.font = '600 22px "PingFang SC","Microsoft YaHei",sans-serif';
    g.fillStyle = 'rgba(232,240,248,.9)';
    g.fillText('WUHAN UNIVERSITY OF TECHNOLOGY', 40, 98);
    g.strokeStyle = 'rgba(232,240,248,.55)'; g.lineWidth = 2; g.beginPath(); g.moveTo(40, 118); g.lineTo(w - 40, 118); g.stroke();
    g.font = 'bold 34px "PingFang SC","Microsoft YaHei",sans-serif';
    g.fillStyle = '#ffffff';
    [['↑', '教学区 · 教学楼'], ['→', '图书馆 · 广场'], ['←', '生活区 · 食堂车棚']].forEach((r, i) => g.fillText(r[0] + '  ' + r[1], 46, 168 + i * 48));
  });
  const guideMat = new THREE.MeshStandardMaterial({ map: guideTex, roughness: 0.7, side: THREE.DoubleSide });
  const plaza = geo.landmarks.find((l) => l.k === 'plaza');
  if (plaza) {
    for (const a of [2.55, -0.5]) {
      const gx = plaza.x + Math.cos(a) * 26.5, gz = plaza.z + Math.sin(a) * 26.5;
      const f = resolveCircle(gx, gz, 1.0, 0);
      if (!inRing(outline, f[0], f[1])) continue;
      const grp = new THREE.Group(); grp.position.set(f[0], 0, f[1]); grp.rotation.y = Math.atan2(plaza.x - f[0], plaza.z - f[1]);
      for (const sx of [-1.05, 1.05]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 2.7, 8), poleM); p.position.set(sx, 1.35, 0); p.castShadow = true; grp.add(p); }
      const frame = new THREE.Mesh(new THREE.BoxGeometry(2.62, 1.67, 0.08), MAT.matFrameDark); frame.position.set(0, 2.0, 0); grp.add(frame);
      const board = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 1.55), guideMat); board.position.set(0, 2.0, 0.045); grp.add(board);
      W.group.add(grp);
      addOBB(f[0], f[1], 2.6, 0.4, grp.rotation.y);
    }
  }
}
function buildDetails(geo, rand) {
  const outline = geo.outline[0];
  const segs = W.roads.filter((r) => !r.ring && Math.hypot(r.x2 - r.x1, r.z2 - r.z1) > 60);
  const nearRoadAny = (x, z, gap) => W.roads.some((r) => segDist(x, z, r) < r.w / 2 + gap);
  const spotFree = (x, z, rad) => inRing(outline, x, z) && !insideBuilding(x, z) &&
    !W.colliders.some((c) => x > c.x0 - rad && x < c.x1 + rad && z > c.z0 - rad && z < c.z1 + rad) &&
    !W.circles.some((c) => Math.hypot(x - c.x, z - c.z) < c.r + rad) &&
    !nearAnyDoor(x, z, 4.5) && terrainY(x, z) < 0.45;
  const plaza = geo.landmarks.find((l) => l.k === 'plaza');

  // 垃圾桶
  const pushBin = (x, z) => {
    if (W.bins.length >= 28) return;
    if (!spotFree(x, z, 0.55)) return;
    if (nearRoadAny(x, z, 0.1)) return;
    if (plaza && Math.hypot(x - plaza.x, z - plaza.z) < 24) return;
    if (W.bins.some((b) => Math.hypot(b.x - x, b.z - z) < 15)) return;
    W.bins.push({ x, z, c: W.bins.length % 3 });
    W.circles.push({ x, z, r: 0.34 });
  };
  if (plaza) for (let i = 0; i < 4; i++) { const a = i / 4 * TAU + 0.62; pushBin(plaza.x + Math.cos(a) * 25.2, plaza.z + Math.sin(a) * 25.2); }
  for (const sg of segs) {
    const dx = sg.x2 - sg.x1, dz = sg.z2 - sg.z1, L = Math.hypot(dx, dz);
    const ux = dx / L, uz = dz / L;
    for (let t = 26; t < L - 18; t += 84) {
      const side = Math.floor(t / 84) % 2 ? 1 : -1;
      pushBin(sg.x1 + ux * t + (-uz) * side * (sg.w / 2 + 2.6), sg.z1 + uz * t + ux * side * (sg.w / 2 + 2.6));
    }
  }
  // 井盖
  for (const sg of segs) {
    const dx = sg.x2 - sg.x1, dz = sg.z2 - sg.z1, L = Math.hypot(dx, dz);
    const ux = dx / L, uz = dz / L;
    for (let t = 14; t < L - 10 && W.manholes.length < 42; t += 46) {
      if (rand() < 0.4) continue;
      const lat = (rand() - 0.5) * (sg.w - 3) * 0.7;
      W.manholes.push({ x: sg.x1 + ux * t + (-uz) * lat, z: sg.z1 + uz * t + ux * lat });
    }
  }
  // 消防栓
  const hyd = [];
  if (plaza) for (let i = 0; i < 3; i++) { const a = i / 3 * TAU + 1.1; hyd.push([plaza.x + Math.cos(a) * 28.2, plaza.z + Math.sin(a) * 28.2]); }
  for (const sg of segs.slice(0, 12)) {
    const t = 0.3 + rand() * 0.4, dx = sg.x2 - sg.x1, dz = sg.z2 - sg.z1, L = Math.hypot(dx, dz);
    const side = rand() < 0.5 ? 1 : -1;
    hyd.push([sg.x1 + dx * t + (-dz / L) * side * (sg.w / 2 + 2.2), sg.z1 + dz * t + (dx / L) * side * (sg.w / 2 + 2.2)]);
  }
  for (const [x, z] of hyd) {
    if (W.hydrants.length >= 10) break;
    if (!spotFree(x, z, 0.5) || nearRoadAny(x, z, 0.1)) continue;
    if (W.hydrants.some((h) => Math.hypot(h.x - x, h.z - z) < 22)) continue;
    W.hydrants.push({ x, z });
    W.circles.push({ x, z, r: 0.22 });
  }
  // 道旗位置（与路灯同算法）
  for (const r of W.roads) {
    if (r.ring) continue;
    const dx = r.x2 - r.x1, dz = r.z2 - r.z1, len = Math.hypot(dx, dz);
    if (len < 60) continue;
    const ux = dx / len, uz = dz / len, nx = -uz, nz = ux;
    let idx = 0;
    for (let t = 22; t < len - 12 && W.flagPts.length < 26; t += 38) {
      const side = Math.floor(t / 38) % 2 ? 1 : -1;
      idx++;
      if (idx % 2 === 0) continue;
      const px = r.x1 + ux * t + nx * (r.w / 2 + 1.5) * side;
      const pz = r.z1 + uz * t + nz * (r.w / 2 + 1.5) * side;
      if (!inRing(outline, px, pz)) continue;
      W.flagPts.push({ x: px + nx * side * 0.42, y: 4.15, z: pz + nz * side * 0.42, ry: Math.atan2(ux, uz) });
    }
  }
  // 湖石
  for (const lk of W.lakes) {
    const n = 14;
    for (let i = 0; i < n; i++) {
      const a = i / n * TAU + rand() * 0.2;
      const rr = lk.r + 0.2 + rand() * 1.2;
      W.pondStones.push({ x: lk.x + Math.cos(a) * rr, z: lk.z + Math.sin(a) * rr, s: 0.32 + rand() * 0.5, ry: rand() * TAU });
    }
  }
  // 湖边芦苇丛（跟着风摆）
  {
    const pts = [];
    for (const lk of W.lakes) {
      for (let i = 0; i < 40; i++) {
        const a = rand() * TAU, rr = lk.r + 1.1 + rand() * 2.6;
        pts.push([lk.x + Math.cos(a) * rr, lk.z + Math.sin(a) * rr]);
      }
    }
    if (pts.length) {
      const pg = new THREE.PlaneGeometry(0.52, 1.62); pg.translate(0, 0.81, 0);
      const pg2 = pg.clone(); pg2.rotateY(Math.PI / 2);
      const tuft = mergeGeos([{ geo: pg, matrix: new THREE.Matrix4() }, { geo: pg2, matrix: new THREE.Matrix4() }]);
      pg.dispose(); pg2.dispose();
      const rm = new THREE.MeshStandardMaterial({ map: canvasTex(64, 128, (g, w, h) => {
        g.clearRect(0, 0, w, h);
        const r = rng(77);
        for (let i = 0; i < 12; i++) {
          const bx = 4 + r() * 56, top = 5 + r() * 30, lean = (r() - 0.5) * 16;
          const gr = g.createLinearGradient(0, h, 0, top);
          gr.addColorStop(0, 'rgba(92,104,52,1)'); gr.addColorStop(1, 'rgba(172,164,90,.95)');
          g.strokeStyle = gr; g.lineWidth = 2.4 + r() * 2;
          g.beginPath(); g.moveTo(bx, h); g.quadraticCurveTo(bx + lean * 0.4, h * 0.5, bx + lean, top); g.stroke();
          g.fillStyle = 'rgba(208,192,150,.92)'; g.beginPath(); g.ellipse(bx + lean, top, 2.6, 8, lean * 0.02, 0, TAU); g.fill();
        }
      }), transparent: true, alphaTest: 0.3, side: THREE.DoubleSide, roughness: 0.95 });
      rm.onBeforeCompile = (shader) => {
        shader.uniforms.uWind = { value: 0 };
        shader.vertexShader = 'uniform float uWind;\n' + shader.vertexShader.replace('#include <begin_vertex>',
          ['#include <begin_vertex>', '#ifdef USE_INSTANCING',
           '  vec4 rw = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);',
           '  float rsw = sin(uWind * 1.6 + rw.x * 0.4 + rw.z * 0.3);',
           '  float rk = clamp(position.y / 1.62, 0.0, 1.0);',
           '  transformed.x += rsw * 0.3 * rk * rk; transformed.z += rsw * 0.13 * rk * rk;', '#endif'].join('\n'));
        rm.userData.shader = shader;
      };
      MAT.reed = rm;
      const im = new THREE.InstancedMesh(tuft, rm, pts.length);
      const d2 = new THREE.Object3D(), c2 = new THREE.Color();
      pts.forEach(([px, pz], i) => {
        const sc = 0.75 + rand() * 0.7;
        d2.position.set(px, 0, pz); d2.rotation.set(0, rand() * TAU, 0); d2.scale.set(sc, sc * (0.85 + rand() * 0.5), sc);
        d2.updateMatrix(); im.setMatrixAt(i, d2.matrix);
        c2.setHSL(0.16 + rand() * 0.06, 0.3 + rand() * 0.12, 0.42 + rand() * 0.1);
        im.setColorAt(i, c2);
      });
      im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
      W.group.add(im);
    }
  }
  // 鸭子
  for (const lk of W.lakes) {
    for (let i = 0; i < 4; i++) {
      const g = new THREE.Group();
      const bodyM = new THREE.MeshStandardMaterial({ color: [0xf2f0e8, 0xe4dfd2, 0xcbb89a, 0xf6f3ea][i % 4], roughness: 0.85 });
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), bodyM); body.scale.set(1, 0.72, 1.5); body.castShadow = true; g.add(body);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), bodyM); head.position.set(0, 0.22, -0.26); g.add(head);
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.22, 6), bodyM); neck.position.set(0, 0.11, -0.2); neck.rotation.x = 0.5; g.add(neck);
      const beak = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.14, 6), new THREE.MeshStandardMaterial({ color: 0xe8a03a, roughness: 0.7 })); beak.position.set(0, 0.2, -0.41); beak.rotation.x = -Math.PI / 2; g.add(beak);
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.2, 4), bodyM); tail.position.set(0, 0.06, 0.33); tail.rotation.x = -Math.PI / 2.2; g.add(tail);
      g.position.set(lk.x + lk.r, WATER_Y, lk.z);
      W.group.add(g);
      W.ducks.push({ g, lk, ring: lk.r * (0.42 + 0.13 * i), ph: rand() * TAU, sp: 0.055 + rand() * 0.06, dir: i % 2 ? 1 : -1 });
    }
  }
  // 飞鸟
  {
    const N = isMobile ? 14 : 26;
    const wingG = mergeGeos([
      { geo: new THREE.PlaneGeometry(0.95, 0.26), matrix: mat4(0.5, 0.02, 0, 0, 0, 0.22) },
      { geo: new THREE.PlaneGeometry(0.95, 0.26), matrix: mat4(-0.5, 0.02, 0, 0, 0, -0.22) },
      { geo: new THREE.PlaneGeometry(0.26, 0.14), matrix: mat4(0, 0, 0.04, Math.PI / 2, 0, 0) }
    ]);
    const mesh = new THREE.InstancedMesh(wingG, MAT.matBird, N);
    mesh.frustumCulled = false;
    const items = [];
    for (let i = 0; i < N; i++) {
      const flock = i % 2;
      items.push({ cx: W.cx + (flock ? 40 : -30), cz: W.cz + (flock ? -35 : 30), r: 46 + rand() * 60, h: 34 + rand() * 22, ph: rand() * TAU, sp: (0.09 + rand() * 0.05) * (flock ? 1 : -1) });
    }
    W.group.add(mesh);
    W.birdData = { mesh, items, dummy: new THREE.Object3D() };
  }
  // 飘落花瓣
  {
    const N = isMobile ? 26 : 60;
    const mesh = new THREE.InstancedMesh(new THREE.CircleGeometry(0.052, 5), MAT.matPetal, N);
    mesh.frustumCulled = false;
    const items = [];
    const src = W.pinkPos.length ? W.pinkPos : W.treePos;
    for (let i = 0; i < N && src.length; i++) {
      const tr = src[Math.floor(rand() * src.length)];
      items.push({
        x0: tr.x + (rand() - 0.5) * 3.2, z0: tr.z + (rand() - 0.5) * 3.2,
        y0: 2.4 + rand() * 3.4, sp: 0.045 + rand() * 0.04, ph: rand(),
        driftX: (rand() - 0.5) * 2.6, driftZ: (rand() - 0.5) * 2.6
      });
    }
    while (items.length < N) items.push({ x0: W.cx, z0: W.cz, y0: 0.05, sp: 0.05, ph: 0.5, driftX: 0, driftZ: 0 });
    W.group.add(mesh);
    W.petalData = { mesh, items, dummy: new THREE.Object3D() };
  }
  // 烟雾粒子池
  {
    const N = 16;
    const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), MAT.matSmoke, N);
    mesh.frustumCulled = false;
    const items = [];
    for (let i = 0; i < N; i++) items.push({ x: 0, y: -50, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size: 1 });
    W.group.add(mesh);
    W.smokeData = { mesh, items, dummy: new THREE.Object3D() };
  }
  buildRoadSigns(geo, rand);
}
function buildDetailMeshes() {
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  if (W._shedTubes && W._shedTubes.length) {
    const m = new THREE.Mesh(mergeGeos(W._shedTubes), MAT.matEbikeDark);
    m.castShadow = true; W.group.add(m);
    W._shedTubes.forEach((p) => p.geo.dispose());
  }
  if (W.bins.length) {
    const body = new THREE.CylinderGeometry(0.3, 0.27, 0.84, 10); body.translate(0, 0.42, 0);
    const rim = new THREE.TorusGeometry(0.3, 0.035, 6, 12); rim.rotateX(Math.PI / 2); rim.translate(0, 0.86, 0);
    const bag = new THREE.CylinderGeometry(0.24, 0.24, 0.05, 10); bag.translate(0, 0.9, 0);
    const geo = mergeGeos([{ geo: body, matrix: new THREE.Matrix4() }, { geo: rim, matrix: new THREE.Matrix4() }, { geo: bag, matrix: new THREE.Matrix4() }]);
    body.dispose(); rim.dispose(); bag.dispose();
    const im = new THREE.InstancedMesh(geo, MAT.matTrash, W.bins.length);
    const cols = [new THREE.Color(0x2f6d4f), new THREE.Color(0x2f5c8a), new THREE.Color(0x555a60)];
    W.bins.forEach((b, i) => {
      dummy.position.set(b.x, terrainY(b.x, b.z), b.z); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix); im.setColorAt(i, cols[b.c % cols.length]);
    });
    im.castShadow = true; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
    W.group.add(im);
  }
  if (W.manholes.length) {
    const im = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.42, 0.42, 0.03, 12), MAT.matLampPole, W.manholes.length);
    W.manholes.forEach((m, i) => { dummy.position.set(m.x, 0.045, m.z); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    im.instanceMatrix.needsUpdate = true; W.group.add(im);
  }
  if (W.hydrants.length) {
    const b = new THREE.CylinderGeometry(0.13, 0.15, 0.62, 10); b.translate(0, 0.31, 0);
    const cap = new THREE.SphereGeometry(0.14, 10, 6); cap.translate(0, 0.66, 0);
    const s1 = new THREE.CylinderGeometry(0.055, 0.055, 0.42, 6); s1.rotateZ(Math.PI / 2); s1.translate(0, 0.42, 0);
    const s2 = new THREE.CylinderGeometry(0.065, 0.065, 0.16, 6); s2.rotateX(Math.PI / 2); s2.translate(0, 0.38, 0.14);
    const base = new THREE.CylinderGeometry(0.19, 0.2, 0.07, 10); base.translate(0, 0.035, 0);
    const geo = mergeGeos([b, cap, s1, s2, base].map((g) => ({ geo: g, matrix: new THREE.Matrix4() })));
    [b, cap, s1, s2, base].forEach((g) => g.dispose());
    const im = new THREE.InstancedMesh(geo, MAT.matHydrant, W.hydrants.length);
    W.hydrants.forEach((h, i) => { dummy.position.set(h.x, 0, h.z); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    im.castShadow = true; im.instanceMatrix.needsUpdate = true; W.group.add(im);
  }
  if (W.flagPts.length) {
    const tex = canvasTex(128, 320, (g, w, h) => {
      g.fillStyle = '#8f2a1f'; g.fillRect(0, 0, w, h);
      g.strokeStyle = '#e8bf7a'; g.lineWidth = 6; g.strokeRect(7, 7, w - 14, h - 14);
      g.fillStyle = '#f6e2b0'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = 'bold 54px "STKaiti","KaiTi","PingFang SC","Microsoft YaHei",serif';
      ['厚', '德', '博', '学'].forEach((ch, i) => g.fillText(ch, w / 2, 56 + i * 70));
    });
    const mat = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.8, emissive: 0x2a1a10, emissiveIntensity: 0.3 });
    const im = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.56, 1.42), mat, W.flagPts.length);
    W.flagPts.forEach((p, i) => { dummy.position.set(p.x, p.y, p.z); dummy.rotation.set(0, p.ry, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    im.instanceMatrix.needsUpdate = true; W.group.add(im);
  }
  if (W.pondStones.length) {
    const im = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), MAT.stone, W.pondStones.length);
    W.pondStones.forEach((st, i) => {
      dummy.position.set(st.x, 0.16 + st.s * 0.25, st.z); dummy.rotation.set(0, st.ry, 0); dummy.scale.set(st.s, st.s * 0.62, st.s * 0.85); dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
      col.setHSL(0.1, 0.06, 0.42 + (i % 5) * 0.035); im.setColorAt(i, col);
    });
    im.castShadow = true; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
    W.group.add(im);
  }
}
function addSmoke(x, y, z, vx, vz, size) {
  if (!W || !W.smokeData) return;
  const arr = W.smokeData.items;
  let it = arr.find((q) => q.life <= 0) || arr[0];
  it.life = it.max = 0.5 + Math.random() * 0.35;
  it.x = x; it.y = y; it.z = z;
  it.vx = vx + (Math.random() - 0.5) * 0.5; it.vy = 0.75 + Math.random() * 0.5; it.vz = vz;
  it.size = size * (0.7 + Math.random() * 0.5);
}
function updateAmbience(dt) {
  if (!W) return;
  // 烟雾
  if (W.smokeData) {
    const arr = W.smokeData.items, d = W.smokeData.dummy, m = W.smokeData.mesh;
    for (let i = 0; i < arr.length; i++) {
      const q = arr[i];
      if (q.life > 0) {
        q.life -= dt;
        q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
        q.vx *= (1 - 1.5 * dt); q.vz *= (1 - 1.5 * dt);
      }
      const sc = q.life > 0 ? q.size * (0.5 + (1 - q.life / q.max) * 1.8) : 0.0001;
      d.quaternion.copy(camera.quaternion);
      d.position.set(q.x, q.y, q.z);
      d.scale.set(sc, sc, sc);
      d.updateMatrix(); m.setMatrixAt(i, d.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  }
  // 鸭子
  for (const dk of W.ducks) {
    dk.ph += dk.sp * dk.dir * dt;
    const x = dk.lk.x + Math.cos(dk.ph) * dk.ring, z = dk.lk.z + Math.sin(dk.ph) * dk.ring;
    dk.g.position.set(x, WATER_Y + 0.045 + Math.sin(S.time * 1.9 + dk.ph * 4) * 0.018, z);
    const tx = -Math.sin(dk.ph) * dk.dir, tz = Math.cos(dk.ph) * dk.dir;
    dk.g.rotation.y = Math.atan2(-tx, -tz);
  }
  // 飞鸟
  if (W.birdData) {
    const bd = W.birdData, d = bd.dummy;
    for (let i = 0; i < bd.items.length; i++) {
      const b = bd.items[i];
      b.ph += b.sp * dt;
      const x = b.cx + Math.cos(b.ph) * b.r, z = b.cz + Math.sin(b.ph) * b.r;
      const y = b.h + Math.sin(S.time * 0.56 + i * 0.7) * 3.2;
      const tx = -Math.sin(b.ph) * Math.sign(b.sp), tz = Math.cos(b.ph) * Math.sign(b.sp);
      d.position.set(x, y, z);
      d.rotation.set(0, Math.atan2(-tx, -tz), Math.sin(S.time * 7.6 + i * 1.3) * 0.24);
      d.scale.set(1, 1, 1);
      d.updateMatrix(); bd.mesh.setMatrixAt(i, d.matrix);
    }
    bd.mesh.instanceMatrix.needsUpdate = true;
  }
  // 花瓣
  if (W.petalData) {
    const pd = W.petalData, d = pd.dummy;
    for (let i = 0; i < pd.items.length; i++) {
      const p = pd.items[i];
      const t = (S.time * p.sp + p.ph) % 1;
      const y = p.y0 - t * 5.4;
      if (y < 0.05) {
        d.position.set(0, -60, 0); d.scale.set(0.001, 0.001, 0.001); d.rotation.set(0, 0, 0);
      } else {
        const x = p.x0 + Math.sin(S.time * 0.9 + p.ph * 9) * 0.8 + t * p.driftX;
        const z = p.z0 + Math.cos(S.time * 0.7 + p.ph * 7) * 0.8 + t * p.driftZ;
        d.position.set(x, y, z);
        d.rotation.set(S.time * 1.5 + p.ph * 6, S.time * 1.1 + p.ph * 4, Math.sin(S.time * 2 + p.ph * 5) * 0.9);
        d.scale.set(1, 1, 1);
      }
      d.updateMatrix(); pd.mesh.setMatrixAt(i, d.matrix);
    }
    pd.mesh.instanceMatrix.needsUpdate = true;
  }
  // 落叶：从树冠上慢悠悠飘下来，落地前消失
  if (W.leafData) {
    const ld = W.leafData, d = ld.dummy;
    for (let i = 0; i < ld.items.length; i++) {
      const p = ld.items[i];
      const t = (S.time * p.sp + p.ph) % 1;
      const y = p.y0 - t * p.fall;
      if (y < 0.05) { d.position.set(0, -80, 0); d.scale.set(0.001, 0.001, 0.001); d.rotation.set(0, 0, 0); }
      else {
        const x = p.x0 + Math.sin(S.time * 0.7 + p.jy * 8) * 1.5 + t * p.dx;
        const z = p.z0 + Math.cos(S.time * 0.55 + p.jy * 6) * 1.5 + t * p.dz;
        d.position.set(x, y, z);
        d.rotation.set(S.time * 1.8 + p.jy * 7, S.time * 1.2 + p.jy * 4, Math.sin(S.time * 2.1 + p.jy * 5) * 1.1);
        d.scale.set(1, 1, 1);
      }
      d.updateMatrix(); ld.mesh.setMatrixAt(i, d.matrix);
    }
    ld.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ---------------- 世界入口 ----------------
// 把校园按比例收紧一点：楼距近些，赶路不用走太久（地标/湖面/路网/边界一起缩）
const WORLD_SCALE = 0.8;
function scaleGeo(src, k) {
  const bb = src.bbox;
  const cx = (bb[0] + bb[1]) / 2, cz = (bb[2] + bb[3]) / 2;
  const P2 = (p) => [cx + (p[0] - cx) * k, cz + (p[1] - cz) * k];
  return {
    key: src.key, name: src.name, en: src.en, sub: src.sub,
    bbox: [cx + (bb[0] - cx) * k, cx + (bb[1] - cx) * k, cz + (bb[2] - cz) * k, cz + (bb[3] - cz) * k],
    outline: src.outline.map((ring) => ring.map(P2)),
    zones: src.zones.map((z) => ({ t: z.t, a: z.a * k * k, r: z.r.map(P2) })),
    spots: src.spots.map((s) => { const q = P2([s.x, s.z]); return Object.assign({}, s, { x: q[0], z: q[1] }); }),
    landmarks: src.landmarks.map((l) => { const q = P2([l.x, l.z]); const o = Object.assign({}, l, { x: q[0], z: q[1] }); if (l.r) o.r = Math.round(l.r * k); return o; })
  };
}
function buildWorld(key, done) {
  S.running = false;
  clearWorld();
  const geo = scaleGeo(GEO[key] || GEO.nanhu, WORLD_SCALE);
  geo.key = key;
  S.campusKey = key;
  clearTimeout(loadWatchdog);
  loadWatchdog = setTimeout(() => {
    if (W && W.key === key && !S.running) {
      const lt = $('loading-txt');
      if (lt) lt.innerHTML = '还在搭建 ' + geo.name + '… 设备慢的话可以再等等，也可以 <button type="button" id="load-retry">重试</button>';
      const rb = $('load-retry'); if (rb) rb.onclick = () => location.reload();
    }
  }, 12000);
  const rand = rng(hashStr(key) + 7);
  const bb = geo.bbox;
  W = {
    key, geo, group: new THREE.Group(),
    colliders: [], circles: [], buildings: [], roads: [], parked: [], npcs: [], peds: [], cops: [],
    pool: [], statues: [], mapBase: null, beam: null, roofUnits: [], stamps: [], coins: [], ringBox: null, mounds: [], waterMats: [], trims: [], acUnits: [], balconies: [], groundCanvas: null, groundCtx: null, groundTex: null, treePos: [], grassTufts: null,
    doors: [], interiors: [], floors: [], lampsIn: [], frames: [], canopies: [], benches: [], bushes: [], lakes: [],
    interacts: [], bikes: [], bikeMesh: null, bikeDark: null, ebikes: [], ebikeBody: null, ebikeDark: null, ebikeGlow: null, flowers: [], flowerBeds: [], lotus: [], jets: [], jetsTop: null,
    facilities: [], shedSpots: [], chargers: [], court: null, ducks: [], bins: [], manholes: [], hydrants: [], flagPts: [], pondStones: [], pinkPos: [], birdData: null, petalData: null, smokeData: null, _shedTubes: null,
    furn: { desk: [], chair: [], counter: [], sofa: [], shelf: [], board: [], bed: [], poster: [], plantPot: [], plantLeaf: [], cooler: [], pingpong: [], banner: [], computer: [], locker: [], washer: [], redbox: [], winPanel: [], books: [] },
    entranceMats: [], doorLamps: [], curbs: [], leaves: [], puddles: [], eventObjs: [],
    cx: (bb[0] + bb[1]) / 2, cz: (bb[2] + bb[3]) / 2, span: 0, half: 0, minX: 0, minZ: 0
  };
  W.span = Math.max(bb[1] - bb[0], bb[3] - bb[2]) + 420;
  W.half = W.span / 2;
  W.minX = W.cx - W.half; W.minZ = W.cz - W.half;
  scene.add(W.group);

  const stages = [
    ['道路', () => { W.roads = makeRoads(geo); }],
    ['教学楼', () => { buildBuildings(geo, rand); }],
    ['草坡', () => { buildMounds(geo, rand); }],
    ['地面', () => { buildGround(geo); bakeMapBase(); }],
    ['水景与校门', () => { buildLakeExtras(geo, rand); buildGate(geo); }],
    ['校园设施', () => { buildFacilities(geo, rand); }],
    ['绿化', () => { buildDecor(geo, rand); }],
    ['街区', () => { buildOuterCity(geo, rand); }],
    ['行人与车辆', () => { spawnCarsAndPeds(geo, rand); }],
    ['校园细节', () => { buildDetails(geo, rand); }],
    ['道具', () => { buildProps(geo, rand); makeBeam(); buildInstanced(); buildDetailMeshes(); buildRoadKit(geo, rand); }],
    ['草地细节', () => { buildGrass(geo, rand); bakeGroundAO(); }]
  ];
  let si = 0;
  const step = () => {
    if (!W || W.key !== key) return;
    if (si < stages.length) {
      const pct = Math.round((si / stages.length) * 100);
      showLoading('正在搭建 ' + geo.name + ' · ' + stages[si][0] + ' ' + pct + '%');
      const st0 = performance.now();
      try { stages[si][1](); } catch (e) { console.error(e); }
      (W.stageTimes = W.stageTimes || []).push([stages[si][0], Math.round(performance.now() - st0)]);
      si++;
      setTimeout(step, 8);
      return;
    }
    finishWorld(geo);
    if (done) done();
  };
  setTimeout(step, 12);
}
function finishWorld(geo) {
  // ---- 任务目标池：全是走得到的地方（含二楼） ----
  W.pool = [];
  const lmDefs = W.buildings.filter((b) => b.kind === 'hall' || b.kind === 'library');
  for (const lm of geo.landmarks) {
    let item = null;
    if (lm.k === 'plaza') item = { n: lm.n, x: lm.x, z: lm.z, kind: 'open', r: 12 };
    else if (lm.k === 'lake') item = { n: lm.n, x: lm.x + (lm.r || 60) + 5, z: lm.z, kind: 'open', r: 9, norm: true };
    else if (lm.k === 'sport') item = { n: lm.n, x: lm.x, z: lm.z, kind: 'open', r: 11 };
    else if (lm.k === 'building') {
      const def = lmDefs.find((b) => b.name === lm.n) || W.buildings.find((b) => b.name === lm.n);
      if (def) item = { n: lm.n, x: def.inX, z: def.inZ, kind: 'enter', r: 5.8 };
      else item = { n: lm.n, x: lm.x, z: lm.z + 26, kind: 'open', r: 9.5 };
    }
    if (item) {
      if (item.norm) { const f = resolveCircle(item.x, item.z, 0.6, 0); item.x = f[0]; item.z = f[1]; }
      W.pool.push(item);
    }
    if (lm.k === 'lake') W.pool.push({ n: '游到' + lm.n + '湖心', x: lm.x, z: lm.z, kind: 'swim', r: 16 });
  }
  for (const def of W.buildings) {
    if (def.kind === 'study' && def.fromSpot) W.pool.push({ n: def.name, x: def.inX, z: def.inZ, kind: 'enter', r: 5.8 });
  }
  const filler = W.buildings.filter((b) => !b.fromSpot && b.kind === 'study');
  const addFloorTargets = (d2, maxK) => {
    (d2.floorPts || []).forEach((fp) => {
      if (fp.k > maxK) return;
      W.pool.push({ n: d2.name + (fp.k === 1 ? '二楼' : fp.k === 2 ? '三楼' : '四楼'), x: fp.x, z: fp.z, kind: 'upstairs', r: 6.4, minY: fp.minY, floorK: fp.k });
    });
  };
  filler.slice(0, 7).forEach((b) => addFloorTargets(b, 1));
  filler.filter((b) => b.two).slice(0, 5).forEach((b) => addFloorTargets(b, 2));
  for (const def of W.buildings) {
    if (def.kind === 'study' && def.two && def.fromSpot) addFloorTargets(def, 3);
  }

  // ---- 打卡点 ----
  S.stamps = 0;
  const stampSpots = [];
  for (const lm of geo.landmarks) {
    if (lm.k === 'plaza') continue;
    if (lm.k === 'lake') stampSpots.push({ n: lm.n, x: lm.x + (lm.r || 60) + 5, z: lm.z, fix: true });
    else if (lm.k === 'sport') stampSpots.push({ n: lm.n, x: lm.x, z: lm.z, fix: true });
    else if (lm.k === 'building') {
      const def = lmDefs.find((b) => b.name === lm.n);
      stampSpots.push({ n: lm.n, x: def ? def.doorX : lm.x + 26, z: def ? def.doorZ : lm.z, fix: true });
    }
  }
  for (const s of W.pool.filter((p) => p.kind === 'enter')) {
    if (stampSpots.length >= 5) break;
    if (W.geo.landmarks.some((l) => l.n === s.n)) continue;
    const def = W.buildings.find((b) => b.name === s.n);
    if (def) stampSpots.push({ n: s.n, x: def.doorX, z: def.doorZ, fix: true });
  }
  stampSpots.length = Math.min(stampSpots.length, 5);
  for (const s of stampSpots) {
    const f = s.fix ? resolveCircle(s.x, s.z, 1.2, 0) : [s.x, s.z];
    const g = new THREE.Group();
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(1.05, 0), MAT.stamp);
    star.position.y = 3.2; g.add(star);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.8, 0.11, 8, 24), MAT.stamp);
    ring.rotation.x = Math.PI / 2; ring.position.y = 0.25; g.add(ring);
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.55, 0.55, 16, 8, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x7fd8ff, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false })
    );
    pillar.position.y = 8; g.add(pillar);
    g.position.set(f[0], 0, f[1]);
    W.group.add(g);
    W.stamps.push({ x: f[0], z: f[1], n: s.n, got: false, g, star, ring });
  }

  // ---- 出生点 ----
  const plaza = geo.landmarks.find((l) => l.k === 'plaza') || geo.landmarks[0];
  if (plaza) {
    // 出生在广场石板地上，正对中央雕塑，背景是主楼/图书馆；自动避开校训石、长椅、灯柱
    const focusRe = geo.key === 'nanhu' ? /心至|图书馆/ : geo.key === 'mafangshan' ? /第一行政|腾飞/ : /余区教学大楼|余区第一教学|航海楼/;
    const focus = W.buildings.find((b) => focusRe.test(b.name)) || null;
    const baseA = focus ? Math.atan2(plaza.z - focus.z, plaza.x - focus.x) : Math.PI / 2;
    const blockedAt = (x, z, pad) => W.colliders.some((c) => x > c.x0 - pad && x < c.x1 + pad && z > c.z0 - pad && z < c.z1 + pad);
    const trySpawn = (ang) => {
      const r = 18.2;
      const x = plaza.x + Math.cos(ang) * r, z = plaza.z + Math.sin(ang) * r;
      const f = resolveCircle(x, z, 0.7, 0);
      if (Math.hypot(f[0] - x, f[1] - z) > 0.8) return null;
      if (W.circles.some((c) => Math.hypot(x - c.x, z - c.z) < c.r + 1.3)) return null;
      if (W.benches.some((b) => Math.hypot(x - b.x, z - b.z) < 3.0)) return null;
      if (W.interacts.some((q) => Math.hypot(x - q.x, z - q.z) < 3.0)) return null;
      for (let t = 0.24; t <= 0.8; t += 0.08) {
        const sx = x + (plaza.x - x) * t, sz = z + (plaza.z - z) * t;
        const dc = Math.hypot(sx - plaza.x, sz - plaza.z);
        if (dc > 11.5 && blockedAt(sx, sz, 2.6)) return null; // 校训石、雕塑这类大件别挡在出生视线里
        if (dc > 11.5) {
          if (W.circles.some((c) => c.r > 0.5 && Math.hypot(sx - c.x, sz - c.z) < c.r + 1.8)) return null;
          if (W.benches.some((b) => Math.hypot(sx - b.x, sz - b.z) < 2.4)) return null;
        }
      }
      return [x, z];
    };
    let sp = null;
    for (const o of [0, 0.4, -0.4, 0.8, -0.8, 1.15, -1.15, 1.5, -1.5, 1.9, -1.9]) {
      const q = trySpawn(baseA + o);
      if (q) { sp = q; break; }
    }
    if (!sp) {
      const x = plaza.x + Math.cos(baseA) * 15, z = plaza.z + Math.sin(baseA) * 15;
      const f = resolveCircle(x, z, 0.6, 0);
      sp = [f[0], f[1]];
    }
    P.x = sp[0]; P.z = sp[1];
    const tx2 = focus ? focus.x : plaza.x, tz2 = focus ? focus.z : plaza.z;
    P.yaw = Math.atan2(-(tx2 - P.x), -(tz2 - P.z));
  } else { P.x = 0; P.z = 0; P.yaw = 0; }
  const fixed = resolveCircle(P.x, P.z, 0.6, 0);
  P.x = fixed[0]; P.z = fixed[1];
  // 出生点附近别站人或停车，免得一睁眼就被挡住
  const clearSpawn = (o) => {
    if (Math.hypot(o.x - P.x, o.z - P.z) < 10) {
      const a = Math.atan2(o.z - P.z, o.x - P.x) || 0.6, rr = 17 + Math.random() * 10;
      const f2 = resolveCircle(P.x + Math.cos(a) * rr, P.z + Math.sin(a) * rr, 0.9, 0);
      o.x = f2[0]; o.z = f2[1];
    }
  };
  if (W.peds) W.peds.forEach(clearSpawn);
  if (W.npcs) W.npcs.forEach(clearSpawn);
  P.pitch = 0.035; P.bob = 0; P.jumpY = 0; P.vy = 0; P.feetY = 0;

  S.mode = 'walk'; car = null; S.bike = null; S.ebike = null; S.sitting = null; hood.visible = false;
  S.rideVel = 0; S.rideSteer = 0; S.rideLean = 0; S.ebikePower = 100; S._lowTip = false; fovCur = 74; camera.fov = 74; camera.updateProjectionMatrix();
  document.body.classList.remove('drive');
  S.msn = null; $('mission').classList.remove('on'); $('navtop').classList.add('hide');
  S.ev = null; S.weatherDim = 0; S.evT = 26 + Math.random() * 14; evClear();
  if (S.bball) endBasketball('quit');
  if (S.ppg) endPingpong('quit');
  S.task = null; S.quiz = null; S.date = null; S.view = 0; S.jog = null; S.fit = S.fit || {};
  const vb0 = $('btn-view'); if (vb0) vb0.classList.remove('on');
  loadOutfit(); refreshPlayerPed();
  S.wanted = 0; S.wantedT = 0; S.caught = 0; updateWantedHud();
  $('st-campus').textContent = geo.name;
  if (typeof updateHotbar === 'function') updateHotbar();
  applyClock();
  S.running = true;
}

// ---------------- 地面 / 小地图底图 / 标签 ----------------
function buildGround(geo) {
  const size = isMobile ? 1024 : 2048;
  const outer = new THREE.Mesh(new THREE.PlaneGeometry(4200, 4200).rotateX(-Math.PI / 2), MAT.grass);
  outer.position.set(W.cx, -0.02, W.cz);
  outer.receiveShadow = true;
  W.group.add(outer);
  const c = document.createElement('canvas'); c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  paintMap(ctx, size, geo, W.roads);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  W.groundCanvas = c; W.groundCtx = ctx; W.groundSize = size; W.groundTex = tex;
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(W.span, W.span).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }));
  W.groundMat = plane.material;
  plane.position.set(W.cx, 0, W.cz);
  plane.receiveShadow = true;
  W.group.add(plane);
}
function bakeMapBase() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 512;
  paintMap(c.getContext('2d'), 512, W.geo, W.roads);
  W.mapBase = c;
}
function addLabel(text, x, y, z) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  let fs = 44;
  const setFont = () => { g.font = 'bold ' + fs + 'px "PingFang SC","Microsoft YaHei",sans-serif'; };
  setFont();
  while (g.measureText(text).width > 450 && fs > 22) { fs -= 4; setFont(); }
  const tw = g.measureText(text).width;
  const bw = tw + 44, bx = (512 - bw) / 2;
  g.fillStyle = 'rgba(10,18,26,.55)';
  g.beginPath();
  if (g.roundRect) g.roundRect(bx, 30, bw, 68, 18); else g.rect(bx, 30, bw, 68);
  g.fill();
  g.strokeStyle = 'rgba(232,191,122,.5)'; g.lineWidth = 2;
  g.beginPath();
  if (g.roundRect) g.roundRect(bx, 30, bw, 68, 18); else g.rect(bx, 30, bw, 68);
  g.stroke();
  g.fillStyle = '#f6f1e6'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, 65);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const sp = new THREE.Sprite(mat);
  sp.position.set(x, y, z);
  sp.scale.set(15, 3.75, 1);
  W.group.add(sp);
}

// ---------------- 碰撞 ----------------
function pushOutRect(c, r, x, z) {
  const d1 = x - (c.x0 - r), d2 = (c.x1 + r) - x, d3 = z - (c.z0 - r), d4 = (c.z1 + r) - z;
  const m = Math.min(d1, d2, d3, d4);
  if (m === d1) x = c.x0 - r; else if (m === d2) x = c.x1 + r; else if (m === d3) z = c.z0 - r; else z = c.z1 + r;
  return [x, z];
}
function resolveCircle(x, z, r, y) {
  const y0 = y === undefined ? 0 : y;
  for (let pass = 0; pass < 2; pass++) {
    for (const c of W.colliders) {
      if (x > c.x0 - r && x < c.x1 + r && z > c.z0 - r && z < c.z1 + r) {
        const p = pushOutRect(c, r, x, z); x = p[0]; z = p[1];
      }
    }
    if (y0 < 2.6) {
      for (const d of W.doors) {
        if (d.open > 0.45) continue;
        const g = d.gap;
        if (x > g.x0 - r && x < g.x1 + r && z > g.z0 - r && z < g.z1 + r) {
          const p = pushOutRect(g, r, x, z); x = p[0]; z = p[1];
        }
      }
      for (const c of W.circles) {
        const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz);
        if (d < c.r + r && d > 1e-4) { x = c.x + dx / d * (c.r + r); z = c.z + dz / d * (c.r + r); }
      }
    }
    // 室内家具：按所在楼层取碰撞
    for (const rec of W.interiors) {
      if (x < rec.x0 - r || x > rec.x1 + r || z < rec.z0 - r || z > rec.z1 + r) continue;
      const fl = clamp(Math.round(y0 / FH), 0, rec.levels - 1);
      const cols = rec.cols[fl];
      for (const c of cols) {
        if (x > c.x0 - r && x < c.x1 + r && z > c.z0 - r && z < c.z1 + r) {
          const p = pushOutRect(c, r, x, z); x = p[0]; z = p[1];
        }
      }
    }
  }
  return [x, z];
}
function clampWorld(v, horizontal) {
  // 活动范围收在环路以内（环路可以整圈开），校外街区只当远景
  if (W && W.ringBox) {
    const rb = W.ringBox;
    return horizontal ? clamp(v, rb.x0 - 10, rb.x1 + 10) : clamp(v, rb.z0 - 10, rb.z1 + 10);
  }
  const lim = W.half - 12;
  return clamp(v, (horizontal ? W.cx : W.cz) - lim, (horizontal ? W.cx : W.cz) + lim);
}

// ============================================================
// HUD / 聊天 / 互动 / 任务 / 地图
// ============================================================
let toastTimer = 0;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 2200);
}
function updateStats() {
  $('st-money').textContent = S.money;
  $('st-rep').textContent = S.rep;
  $('st-done').textContent = S.done;
  $('st-stamp').textContent = S.stamps + '/' + (W && W.stamps ? W.stamps.length : 0);
}
function addLedger(type, label, amount) {
  S.ledger.unshift({ type, label, amount });
  if (S.ledger.length > 12) S.ledger.length = 12;
}
function pay(amount, label) {
  if (S.money < amount) { toast('余额不够，还差 ¥' + (amount - S.money) + '。做任务、上课、投篮都能赚'); Snd.door(); return false; }
  S.money -= amount; addLedger('支出', label, -amount); updateStats(); Snd.coin();
  return true;
}
function earn(amount, label) {
  S.money += amount; addLedger('收入', label, amount); updateStats();
}
function showWallet() {
  const rows = S.ledger.length ? S.ledger.map((e) => (e.amount >= 0 ? '＋¥' + e.amount : '－¥' + Math.abs(e.amount)) + '  ' + e.label).join('\n')
    : '（还没花过钱也没赚过钱）';
  panel('校园卡 · 钱包', '余额 ¥' + S.money,
    '最近账目：\n' + rows + '\n\n花钱：食堂、售货机、便利店、衣帽间、加油、电瓶车解锁。\n赚钱：任务、打卡、上课、考试、论文、竞赛、约会补贴、投篮、拾硬币。\n\n声望 ' + S.rep + ' · 完成委托 ' + S.done + ' · 打卡 ' + S.stamps + '/' + (W && W.stamps ? W.stamps.length : 0) + ' · 学分 ' + S.credits + ' · 论文 ' + S.papers + ' 篇 · 奖状 ' + S.awards.length + ' 张' + (S.rom && S.rom.lover ? ' · 恋人 ' + S.rom.name : '') + ' · 背包 ' + Object.keys(ITEMS).reduce(function (n, id) { return n + bagCount(id); }, 0) + ' 件',
    [{ label: '知道了', primary: true, act: closePanel }]);
}
let panelReturn = null;
function panel(title, reward, desc, btns) {
  const p = $('panel');
  if (!p.classList.contains('on')) panelReturn = document.activeElement;
  $('panel-title').textContent = title;
  $('panel-reward').textContent = reward;
  if (reward) $('panel-reward').style.display = ''; else $('panel-reward').style.display = 'none';
  $('panel-desc').textContent = desc;
  const box = $('panel-btns'); box.innerHTML = '';
  btns.forEach((b) => {
    const el = document.createElement('button');
    el.className = 'btn ' + (b.primary ? 'primary' : 'ghost');
    el.textContent = b.label;
    el.onclick = b.act;
    box.appendChild(el);
  });
  if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) {} }
  p.classList.add('on');
  const first = box.querySelector('button');
  if (first) { try { first.focus({ preventScroll: true }); } catch (e) {} }
}
function closePanel() {
  $('panel').classList.remove('on');
  if (S.quiz) { S.quiz = null; toast('答题中途离场，这次成绩作废'); }
  const r = panelReturn; panelReturn = null;
  if (r && r.focus && document.contains(r) && r !== document.body) { try { r.focus({ preventScroll: true }); } catch (e) {} }
}
function viewYaw() { return S.mode === 'drive' && car ? car.ang : P.yaw; }

// ---------- 聊天 ----------
let unread = 0, emoteIdx = 0;
const QUICK_LINES = ['你好呀', '一起做任务吗？', '来广场集合', '这楼能上二楼', '我在飞马广场', '龙韵湖这边好看', '有人一起骑车吗', '食堂见'];
function addChatLine(name, text, color, sys) {
  const log = $('chatlog');
  if (!log) return;
  const div = document.createElement('div');
  div.className = 'chat-line' + (sys ? ' sys' : '');
  if (sys) div.textContent = text;
  else {
    const b = document.createElement('b'); b.style.color = color || '#e8bf7a'; b.textContent = name;
    div.appendChild(b); div.appendChild(document.createTextNode(text));
  }
  log.appendChild(div);
  while (log.children.length > 6) log.removeChild(log.firstChild);
}
function noteUnread() {
  unread++;
  const b = $('chat-badge'); if (!b) return;
  b.textContent = unread > 9 ? '9+' : String(unread); b.classList.add('on');
}
function clearUnread() { unread = 0; const b = $('chat-badge'); if (b) b.classList.remove('on'); }
function setOnline(n) {
  S.online = Math.max(1, Number(n) || 1);
  const el = $('st-online'), box = $('stat-net');
  if (!el || !box) return;
  if (Net.connected) {
    el.textContent = '联机 ' + S.online;
    box.classList.add('on'); box.classList.remove('off');
    box.title = '联机房间 ' + (Net.code || '') + ' · ' + S.online + ' 人在线';
  } else {
    el.textContent = '单机';
    box.classList.remove('on'); box.classList.add('off');
    box.title = '当前是单机，未连接联机房间';
  }
}
function setMoreMenu(open) {
  const m = $('moremenu'), b = $('btn-more');
  if (!m || !b) return;
  m.classList.toggle('on', !!open);
  b.setAttribute('aria-expanded', open ? 'true' : 'false');
  b.classList.toggle('on', !!open);
}
function sendChat(text) {
  text = String(text || '').trim().slice(0, 60);
  if (!text) return;
  if (!Net.connected) { toast('还没进联机房间，单机发不出去'); return; }
  Net.send({ type: 'chat', text });
}
function openChatInput() {
  if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) {} }
  document.body.classList.add('chatopen');
  clearUnread();
  const inp = $('chat-input');
  if (inp) { inp.focus(); }
}
function closeChatInput() {
  const inp = $('chat-input');
  if (inp) inp.blur();
  if (isMobile) document.body.classList.remove('chatopen');
}
function toggleChatPanel() {
  if (isMobile) {
    if (document.body.classList.contains('chatopen')) closeChatInput(); else openChatInput();
  } else openChatInput();
}

// ---------- 互动 ----------
const PED_LINES = {
  nanhu: [
    '图书馆靠窗那排位置最抢手，八点前就得去占。',
    '龙韵湖傍晚有人弹吉他，你路过留意一下。',
    '新3教学楼二楼是自习区，桌上还有插座。',
    '博学广场喷泉一开，风一吹全是水雾。',
    '南湖体育场晚上夜跑的人多，九点最热闹。',
    '食堂二楼的粉蒸肉，去晚了真没了。',
    '共享单车就停在路边，骑上比走路快多了。'
  ],
  mafangshan: [
    '飞马广场那匹飞马是铜的，晚上打光以后特别出片。',
    '第一行政楼前面那条路，秋天梧桐叶能铺一层。',
    '西院体育场跑一圈差不多一千米，我每周来两次。',
    '东院第一教学楼楼道窄，下课人挤人，靠右走。',
    '鉴3教学楼二楼能自习，去晚了没座。',
    '校车站就在路边，刷校园卡随便坐。'
  ],
  yujiatou: [
    '船锚广场往上走就是主楼，绿顶黄墙，五十年代的老房子。',
    '水运湖的小亭子适合背书，风大记得加衣服。',
    '航海楼一楼大厅有船模，进去看看不亏。',
    '余区体育场旁边那排樱花，四月开得最好。',
    '水运湖边的垂柳，一到傍晚就有人在那写生。',
    '那排黄墙的楼里都有楼梯，能上二楼。'
  ]
};
const BOARD_TEXT = {
  nanhu: '【社团招新】摄影协会周末在博学广场外拍，缺模特。\n【失物招领】图书馆三楼捡到一张校园卡，请到前台认领。\n【讲座】周五晚七点 新3教学楼 302，《从卫星地图看武汉变迁》。\n【提醒】共享单车别骑上楼梯，用完请停回路边。',
  mafangshan: '【通知】飞马广场周末有社团文化节，摊位招满为止。\n【失物招领】西院体育场看台捡到一串钥匙。\n【讲座】周四晚七点 东院第一教学楼 201，《老建筑里的校园记忆》。\n【提醒】校车整点从校车站发车，刷校园卡免费。',
  yujiatou: '【活动】水运湖亭子周六下午有诗词朗诵会，欢迎围观。\n【失物招领】航海楼大厅捡到一只水杯。\n【讲座】周三晚七点 余区第一教学楼 105，《长江航运那些事》。\n【提醒】主楼二楼自习区安静，手机请调静音。'
};
const COURSE_NAMES = ['高等数学', '大学物理', '线性代数', 'C语言程序设计', '工程力学', '大学英语', '概率论与数理统计', '中国近现代史纲要'];

function pickInteract() {
  if (!W || S.mode !== 'walk' || S.bball || S.ppg) return null;
  let best = null, bs = 1e9;
  for (const it of W.interacts) {
    if (it.fy != null && Math.abs(P.feetY - it.fy) > 1.5) continue;
    const dd = Math.hypot(P.x - it.x, P.z - it.z);
    const d = dd - (it.type === 'romance' ? 2.0 : 0); // 有好感的同学优先，别被路人或长椅抢了互动
    if (dd < it.r && d < bs) { bs = d; best = { type: it.type, label: it.label, short: it.short || it.label, icon: it.icon, data: it }; }
  }
  for (let i = 0; i < W.benches.length; i++) {
    const b = W.benches[i];
    if (P.feetY > 2) break;
    const d = Math.hypot(P.x - b.x, P.z - b.z);
    if (d < 1.9 && d < bs) { bs = d; best = { type: 'sit', label: '坐下歇会', short: '坐下', icon: '🪑', data: b }; }
  }
  if (P.feetY < 0.6) for (const b of W.bikes) {
    if (b.taken) continue;
    const d = Math.hypot(P.x - b.x, P.z - b.z);
    if (d < 2.4 && d < bs) { bs = d; best = { type: 'bike', label: '骑共享单车', short: '骑车', icon: '🚲', data: b }; }
  }
  if (P.feetY < 0.6) for (const b of W.ebikes) {
    if (b.taken) continue;
    const d = Math.hypot(P.x - b.x, P.z - b.z);
    if (d < 2.4 && d < bs) { bs = d; best = { type: 'ebike', label: '骑电瓶车（电量 ' + Math.round(S.ebikePower) + '%）', short: '电瓶车', icon: '🛵', data: b }; }
  }
  if (P.feetY < 2) for (const p of W.peds) {
    if (p.down > 0) continue;
    const d = Math.hypot(P.x - p.x, P.z - p.z);
    if (d < 2.3 && d < bs) { bs = d; best = { type: 'talk', label: '和同学聊两句', short: '聊天', icon: '💬', data: p }; }
  }
  return best;
}

function startSit(b) {
  S.mode = 'sit'; S.sitting = b;
  P.x = b.x; P.z = b.z; P.feetY = Math.max(0, terrainY(b.x, b.z)); P.jumpY = 0; P.vy = 0;
  P.yaw = b.ry + Math.PI; P.pitch = 0;
  document.body.classList.remove('drive');
  Snd.door();
  toast('坐下歇会，通缉消得快');
}
function standUp() {
  S.mode = 'walk'; S.sitting = null;
  const fx = -Math.sin(P.yaw), fz = -Math.cos(P.yaw);
  const f = resolveCircle(P.x + fx * 1.0, P.z + fz * 1.0, 0.5, 0);
  P.x = f[0]; P.z = f[1];
  P.feetY = Math.max(0, terrainY(P.x, P.z));
}
function talkPed(p) {
  const lines = PED_LINES[S.campusKey] || PED_LINES.nanhu;
  const line = lines[Math.floor(Math.random() * lines.length)];
  p.ang = Math.atan2(-(P.x - p.x), -(P.z - p.z));
  p.g.rotation.y = p.ang;
  let reward = '', extra = '';
  if (!p.talked) { p.talked = true; S.rep += 1; updateStats(); reward = '声望 +1'; extra = '\n（第一次搭上话，声望涨了一点）'; Snd.chime(); }
  panel('同学说', reward, '「' + line + '」' + extra, [{ label: '谢了', primary: true, act: closePanel }]);
}
function hideInst(meshes, b, visible) {
  if (!W) return;
  const d = new THREE.Object3D();
  if (visible) { d.position.set(b.x, terrainY(b.x, b.z), b.z); d.rotation.set(0, b.ang, 0); d.scale.set(1, 1, 1); }
  else { d.scale.set(0.001, 0.001, 0.001); d.position.set(0, -60, 0); }
  d.updateMatrix();
  for (const m of meshes) { if (!m) continue; m.setMatrixAt(b.idx, d.matrix); m.instanceMatrix.needsUpdate = true; }
}
function setBikeVisible(b, visible) { hideInst([W.bikeMesh, W.bikeDark], b, visible); }
function setEbikeVisible(b, visible) { hideInst([W.ebikeBody, W.ebikeDark, W.ebikeGlow], b, visible); }
function startBike(b) {
  if (P.feetY > 0.5) return;
  b.taken = true; S.bike = b; S.mode = 'bike'; S.rideVel = 0; S.rideSteer = 0; S.rideLean = 0;
  setBikeVisible(b, false);
  P.x = b.x; P.z = b.z; P.yaw = b.ang; P.pitch = 0; P.feetY = Math.max(0, terrainY(b.x, b.z));
  document.body.classList.remove('drive');
  Snd.bell();
  toast('骑上车了：W 蹬、S 刹、A/D 转向，Shift 猛蹬，空格小跳，E 还车');
}
function endBike() {
  const b = S.bike; if (!b) { S.mode = 'walk'; return; }
  b.x = P.x; b.z = P.z; b.ang = P.yaw; b.taken = false;
  setBikeVisible(b, true);
  S.bike = null; S.mode = 'walk'; S.rideVel = 0; S.rideSteer = 0; S.rideLean = 0;
  const rx = Math.cos(P.yaw), rz = -Math.sin(P.yaw);
  const f = resolveCircle(P.x + rx * 1.1, P.z + rz * 1.1, 0.5, P.feetY);
  P.x = f[0]; P.z = f[1];
  P.feetY = Math.max(0, terrainY(P.x, P.z));
  toast('车停好了');
}
function startEbike(b) {
  if (P.feetY > 0.5) return;
  if (!b.paid) {
    if (!pay(2, '共享电瓶车解锁')) return;
    b.paid = true;
  }
  b.taken = true; S.ebike = b; S.mode = 'ebike'; S.rideVel = 0; S.rideSteer = 0; S.rideLean = 0;
  setEbikeVisible(b, false);
  P.x = b.x; P.z = b.z; P.yaw = b.ang; P.pitch = 0; P.feetY = Math.max(0, terrainY(b.x, b.z));
  document.body.classList.remove('drive');
  Snd.ebStart();
  if (S.ebikePower < 5) toast('电瓶车基本没电了，先骑去车棚充电桩充电');
  else toast('电瓶车：W 拧把就走，A/D 转向，S 刹车，Shift 满把，E 停车');
}
function endEbike() {
  const b = S.ebike; if (!b) { S.mode = 'walk'; return; }
  b.x = P.x; b.z = P.z; b.ang = P.yaw; b.taken = false;
  setEbikeVisible(b, true);
  S.ebike = null; S.mode = 'walk'; S.rideVel = 0; S.rideSteer = 0; S.rideLean = 0;
  const rx = Math.cos(P.yaw), rz = -Math.sin(P.yaw);
  const f = resolveCircle(P.x + rx * 1.1, P.z + rz * 1.1, 0.5, P.feetY);
  P.x = f[0]; P.z = f[1];
  P.feetY = Math.max(0, terrainY(P.x, P.z));
  toast('电瓶车停好了 · 电量 ' + Math.round(S.ebikePower) + '%（停着会慢慢回电）');
}
// ---- 篮球投篮 / 引体向上 / 充电桩 ----
let hoopStreak = 0, hoopCd = 0;
function shootHoop() {
  if (S.time < hoopCd) return;
  hoopCd = S.time + 1.05;
  const hit = Math.random() < 0.46 + Math.min(0.22, hoopStreak * 0.05);
  if (hit) {
    hoopStreak++;
    const rw = 6 + Math.min(8, hoopStreak * 2);
    earn(rw, '投篮命中' + (hoopStreak >= 3 ? ' ×' + hoopStreak : '')); S.rep += 1; updateStats(); Snd.stamp();
    toast(hoopStreak >= 3 ? '又进了！连中 ' + hoopStreak + ' 个 · +¥' + rw : '刷网！球进了 · +¥' + rw);
  } else {
    hoopStreak = 0; Snd.thud();
    toast(['打铁了', '弹框而出', '就差一点'][Math.floor(Math.random() * 3)]);
  }
}
function doPullup() {
  W._pullups = W._pullups || {};
  const key = Math.round(P.x) + '_' + Math.round(P.z);
  if (W._pullups[key]) { toast('这组刚拉过，换一组器械'); return; }
  W._pullups[key] = true;
  earn(4, '引体向上'); S.rep += 1; updateStats(); Snd.chime();
  toast('引体向上拉满一组 · 声望 +1 · +¥4');
}
function showCharger() {
  panel('电瓶车充电桩', '电瓶车电量 ' + Math.round(S.ebikePower) + '%',
    '骑着电瓶车停在充电桩附近（6 米内）就自动快充，不用下车。\n车棚里停着几辆电瓶车，路边也散着有。没电了先骑回来充一充。',
    [{ label: '知道了', primary: true, act: closePanel }]);
}
function attendClass(it) {
  const def = it.data.def;
  if (S.classing) { toast('已经在上一节课了'); return; }
  if (def.attended) { toast('这节课已经听过了，换间教室吧'); return; }
  const course = COURSE_NAMES[hashStr(def.name) % COURSE_NAMES.length];
  S.classing = { t: 9, course, def, x: P.x, z: P.z };
  Snd.chime();
  toast('上课了：《' + course + '》站在讲台边听完 9 秒，别走开');
}
function updateClassRun(dt) {
  if (S.classing) {
    const c = S.classing;
    if (S.mode !== 'walk' || Math.hypot(P.x - c.x, P.z - c.z) > 3.4) {
      S.classing = null; Snd.door();
      toast('走神了，这节课没听完，回来还能重听');
    } else {
      c.t -= dt;
      if (c.t <= 0) {
        S.classing = null;
        c.def.attended = true; S.review += 3;
        earn(25, '听课 · 《' + c.course + '》'); S.rep += 1; updateStats(); Snd.stamp();
        panel('下课了', '收入 +¥25 · 声望 +1 · 复习点 +3', '《' + c.course + '》听完了，老师还拖堂讲了两道题，顺手划了考试重点。\\n教室：' + c.def.name + '。一楼门口就能参加期末考试，复习点够了再上。', [{ label: '收起书包', primary: true, act: closePanel }]);
      }
    }
  }
  if (S.run) {
    S.run.t -= dt;
    const d = Math.hypot(P.x - S.run.gx, P.z - S.run.gz);
    if (d < 5.5 && S.mode !== 'drive') {
      const left = Math.max(0, Math.round(S.run.t));
      const bonus = Math.round(12 + left * 1.6);
      S.run = null; S.rep += 1;
      earn(bonus, '体育场百米冲刺'); updateStats(); Snd.stamp();
      panel('冲过终点', '收入 +¥' + bonus + ' · 声望 +1', '用了 ' + (20 - left) + ' 秒，还剩 ' + left + ' 秒冲到。\\n多练几次还能更快。', [{ label: '不错', primary: true, act: closePanel }]);
    } else if (S.run.t <= 0) {
      S.run = null; Snd.door(); toast('超时了，下次跑快点');
    }
  }
}
function canteenMenu() {
  const h = S.clock % 24;
  if (h >= 5 && h < 10) return { name: '早餐', items: [['热干面', 6, 80, 0, '芝麻酱拌开，真香（加速 80 秒）'], ['三鲜豆皮', 8, 100, 0, '蛋皮焦香，糯米管饱（加速 100 秒）'], ['豆浆', 3, 40, 0, '热乎的，身上暖和（加速 40 秒）']] };
  if (h >= 10 && h < 14) return { name: '午餐', items: [['鸡腿饭套餐', 15, 150, 1, '鸡腿饭到手，吃得满嘴油（加速 150 秒 · 声望 +1）'], ['红烧肉盖饭', 14, 140, 1, '红烧肉配米饭，一口下去全是满足（加速 140 秒 · 声望 +1）'], ['热干面', 8, 90, 0, '热干面拌开，芝麻酱真香（加速 90 秒）'], ['豆浆', 3, 40, 0, '豆浆下肚，身上暖和（加速 40 秒）']] };
  if (h >= 14 && h < 16.5) return { name: '午后小食', items: [['面包', 4, 50, 0, '垫垫肚子（加速 50 秒）'], ['卤蛋', 2, 35, 0, '卤得入味（加速 35 秒）'], ['豆浆', 3, 40, 0, '热乎的（加速 40 秒）']] };
  if (h >= 16.5 && h < 20.5) return { name: '晚餐', items: [['糖醋里脊饭', 15, 150, 1, '酸甜开胃，一大盘（加速 150 秒 · 声望 +1）'], ['番茄牛腩面', 13, 130, 1, '汤都喝干净了（加速 130 秒 · 声望 +1）'], ['卤蛋', 2, 35, 0, '卤得入味（加速 35 秒）']] };
  return { name: '夜宵', items: [['蛋炒饭', 10, 110, 0, '粒粒分明，夜宵顶配（加速 110 秒）'], ['卤蛋', 2, 35, 0, '卤得入味（加速 35 秒）'], ['豆浆', 3, 40, 0, '热乎的（加速 40 秒）']] };
}
function openCanteenPanel() {
  const m = canteenMenu();
  const meal = (label, price, secs, rep, msg) => ({
    label: label + ' ¥' + price, primary: rep > 0,
    act: () => {
      if (!pay(price, '食堂 · ' + label)) return;
      S.buff = Math.max(S.buff, secs);
      if (rep) { S.rep += rep; updateStats(); }
      closePanel(); Snd.chime(); toast(msg);
    }
  });
  const note = (S.clock >= 14 && S.clock < 16.5) ? '大师傅们在备晚饭，窗口只剩小食和豆浆。\n' : (S.clock >= 20.5 || S.clock < 5) ? '夜里只剩夜宵窗口还亮着灯。\n' : '';
  panel('学生食堂 · ' + m.name + '窗口', '余额 ¥' + S.money + ' · 现在 ' + clockStr(),
    note + '这个点供应：\n' + m.items.map((it) => it[0] + ' ¥' + it[1] + ' —— ' + it[4]).join('\n'),
    m.items.map((it) => meal(it[0], it[1], it[2], it[3], it[4])).concat([{ label: '还不饿', act: closePanel }]));
}
function startSleep() {
  if (S.mode !== 'walk') return;
  closePanel();
  $('fade').classList.add('on');
  Snd.door();
  setTimeout(() => {
    const wasNight = S.night;
    S.clock = 7.05; applyClock();
    S.buff = Math.max(S.buff, 90);
    S.ebikePower = 100;
    S.sleeps = (S.sleeps || 0) + 1;
    $('fade').classList.remove('on');
    Snd.chime();
    toast(wasNight ? '一觉睡到天亮，精神饱满（加速 90 秒），电瓶车也充满了' : '眯了一会儿，精神不错（加速 90 秒）');
  }, 420);
}
function startRun() {
  if (S.run) return;
  if (S.mode !== 'walk') { toast('下来再跑吧'); return; }
  if (!W.runGoal) return;
  S.run = { t: 20, gx: W.runGoal.x, gz: W.runGoal.z };
  Snd.chime();
  toast('起跑！20 秒内冲到对面红旗');
}
function playPingpong() {
  if (S.time < S.ppCd) { toast('刚打完一局，喘口气'); return; }
  S.ppCd = S.time + 3;
  if (Math.random() < 0.55) {
    earn(12, '乒乓球赢了一局'); S.rep += 1; updateStats(); Snd.stamp();
    toast('一局拿下！对手不服气 · +¥12 · 声望 +1');
  } else {
    Snd.thud(); toast('这局输了，再来一局');
  }
}
// ============================================================
// 球类比赛：篮球（自由练习 / 1v1 路人 / 联机投篮赛）
//           乒乓球（自由练球 / 11 分制 / 联机擂台）
// ============================================================
let _bballTex = null;
function bballTexture() {
  if (_bballTex) return _bballTex;
  _bballTex = canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#d06a26'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#2a1a12'; g.lineWidth = 5;
    g.beginPath(); g.moveTo(w / 2, 0); g.lineTo(w / 2, h); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
    g.beginPath(); g.arc(-14, h / 2, w * 0.42, -1, 1); g.stroke();
    g.beginPath(); g.arc(w + 14, h / 2, w * 0.42, Math.PI - 1, Math.PI + 1); g.stroke();
  });
  return _bballTex;
}
function ensureBballMesh() {
  if (W.bballMesh) return W.bballMesh;
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.112, 18, 14), new THREE.MeshStandardMaterial({ map: bballTexture(), roughness: 0.72 }));
  m.castShadow = true; m.visible = false; W.group.add(m); W.bballMesh = m; return m;
}
function ensurePpMesh() {
  if (W.ppMesh) return W.ppMesh;
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 8), new THREE.MeshStandardMaterial({ color: 0xfff8ec, emissive: 0x6a5a44, emissiveIntensity: 0.35, roughness: 0.5 }));
  m.visible = false; W.group.add(m); W.ppMesh = m; return m;
}
function gameHud(cfg) {
  const el = $('gamehud'); if (!el) return;
  if (!cfg) { el.classList.remove('on'); return; }
  el.classList.add('on');
  $('g-left').textContent = cfg.left || '';
  $('g-right').textContent = cfg.right || '';
  $('g-score').textContent = cfg.score || '';
  $('g-tip').textContent = cfg.tip || '';
  const m = el.querySelector('.g-meter');
  if (cfg.meter) {
    m.classList.add('on');
    $('g-meter-fill').style.width = Math.round(clamp(cfg.meter.v, 0, 1) * 100) + '%';
    const z = $('g-meter-zone');
    z.style.left = Math.round(clamp(cfg.meter.z0, 0, 1) * 100) + '%';
    z.style.width = Math.round(clamp(cfg.meter.z1 - cfg.meter.z0, 0.03, 1) * 100) + '%';
  } else m.classList.remove('on');
}
// ---- 联机赛事：60 秒擂台，比分通过 relay 实时同步 ----
function contestStart(game, secs) {
  S.contest = { game, t: secs, total: secs, score: 0, list: [{ id: Net.id || 'me', name: S.playerName || '我', score: 0, me: true }], over: false };
  if (Net.connected) Net.send({ type: 'relay', ch: 'game', g: game, act: 'join', score: 0, t: secs });
}
function contestReport() {
  const c = S.contest; if (!c || c.over) return;
  const meE = c.list.find((e) => e.me); if (meE) meE.score = c.score;
  if (Net.connected) Net.send({ type: 'relay', ch: 'game', g: c.game, act: 'score', score: c.score, t: Math.ceil(c.t) });
}
function onGameRelay(m) {
  const gname = m.g === 'bball' ? '投篮赛' : '乒乓擂台';
  if (m.id === Net.id) return;
  if (S.contest && S.contest.game === m.g && !S.contest.over) {
    const c = S.contest;
    let e = c.list.find((q) => q.id === m.id);
    if (!e) {
      e = { id: m.id, name: m.name || '同学', score: 0, me: false };
      c.list.push(e);
      if (m.act === 'join') addChatLine('系统', e.name + ' 加入了' + gname + '，比分实时同步', null, true);
    }
    if (m.act === 'join' || m.act === 'score' || m.act === 'end') e.score = Math.max(e.score || 0, m.score || 0);
    c.list.sort((a, b) => b.score - a.score);
    return;
  }
  if (m.act === 'join') {
    toast((m.name || '同学') + ' 正在玩' + gname + '，去' + (m.g === 'bball' ? '篮球场' : '体育馆球台') + '按互动一起比');
  }
}
function updateContest(dt) {
  const c = S.contest; if (!c || c.over) return;
  c.t -= dt;
  const meE = c.list.find((e) => e.me); if (meE) meE.score = c.score;
  if (c.t > 0) return;
  c.over = true;
  if (Net.connected) Net.send({ type: 'relay', ch: 'game', g: c.game, act: 'end', score: c.score, t: 0 });
  const list = c.list.slice().sort((a, b) => b.score - a.score);
  const rank = list.findIndex((e) => e.me) + 1;
  const gname = c.game === 'bball' ? '联机投篮赛' : '乒乓擂台';
  const rw = Math.round(c.score * (c.game === 'bball' ? 3 : 2)) + (rank === 1 ? 15 : 0);
  if (rw > 0) earn(rw, gname + (rank === 1 ? ' 第一' : ''));
  if (rank === 1) { S.rep += 2; updateStats(); }
  Snd.stamp();
  const lines = list.map((e, i) => (i + 1) + '. ' + e.name + (e.me ? '（我）' : '') + '  ' + e.score + ' 分').join('\n');
  const gg = c.game; S.contest = null;
  if (gg === 'bball' && S.bball) endBasketball('contest');
  if (gg === 'pingpong' && S.ppg) endPingpong('contest');
  panel(gname + ' 结束', (rank === 1 ? '第一名 · ' : '第 ' + rank + ' 名 · ') + '奖励 +¥' + rw + (rank === 1 ? ' · 声望 +2' : ''),
    '成绩单：\n' + lines + '\n下次再来，约上房间里的人一起比。', [{ label: '收下', primary: true, act: closePanel }]);
}

// ---------------- 篮球 ----------------
function openBallPanel() {
  if (!W || !W.court || !W.court.hoops) return;
  if (S.bball) { closePanel(); return; }
  if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) {} }
  panel('篮球场 · 想怎么打？', '投中就有钱 · ¥3 起，连中加成更多',
    '自己练：一个人投，球弹回来接着投，找找手感。\n和路人 1v1：半场斗牛，先到 7 分赢，赢了 ¥40 和 2 点声望。\n联机投篮赛：60 秒，房间里的人一起比进球数，比分实时同步。\n\n操作：持球时按 空格 / 互动 开始蓄力，再按一次出手，绿区最准。',
    [
      { label: '自己练会儿', primary: true, act: () => { closePanel(); startBasketball('practice'); } },
      { label: '和路人 1v1', primary: true, act: () => { closePanel(); startBasketball('duel'); } },
      { label: '联机投篮赛 60 秒', primary: true, act: () => { closePanel(); startBasketball('contest'); } },
      { label: '先不打了', act: closePanel }
    ]);
}
function spawnSpecs(c) {
  const out = [];
  if (isMobile) return out;
  const cols = [0x8ea9e8, 0xe0a458, 0x79c0a5, 0xd97a7a];
  const locs = [[-3.2, 8.7], [0.4, 9.1], [3.6, 8.6]];
  for (let i = 0; i < locs.length; i++) {
    const lx = locs[i][0], lz = locs[i][1];
    const wx = c.x + Math.cos(c.ry) * lx + Math.sin(c.ry) * lz;
    const wz = c.z - Math.sin(c.ry) * lx + Math.cos(c.ry) * lz;
    const ped = makePed(cols[i], { style: ['tee', 'hoodie', 'jacket'][i], seed: 9000 + i * 77, pack: i === 1 });
    ped.position.set(wx, 0, wz);
    ped.rotation.y = Math.atan2(-(c.x - wx), -(c.z - wz));
    W.group.add(ped);
    out.push({ g: ped, phase: i * 1.7, emote: null, t: 0 });
  }
  return out;
}
function specCheer(g) {
  for (const s of g.specs || []) { s.emote = 'clap'; s.t = 1.7; }
}
function startBasketball(mode) {
  if (!W || !W.court || !W.court.hoops || S.bball) return;
  if (S.mode !== 'walk') { toast('先下来再打球'); return; }
  if (S.ppg) endPingpong('quit');
  const c = W.court;
  let hoop = c.hoops[0];
  if (Math.hypot(P.x - c.hoops[1].x, P.z - c.hoops[1].z) < Math.hypot(P.x - c.hoops[0].x, P.z - c.hoops[0].z)) hoop = c.hoops[1];
  const g = {
    mode, ch: 0, charge: 0, charging: false, me: 0, ai: 0, target: 7, streak: 0,
    holder: 'me', hoop, aiPed: null, aiX: 0, aiZ: 0, aiAng: 0, aiCharge: 0, aiT: 0, aiPickT: 0, aiSteal: 0, aiPhase: 0,
    ball: { x: P.x, y: 1, z: P.z, vx: 0, vy: 0, vz: 0, prevY: 1, state: 'held', bounces: 0, by: 'me', looseT: 0, scored: false, scoredBy: 'me' },
    specs: [], stealCd: 0
  };
  ensureBballMesh().visible = true;
  if (mode === 'duel') {
    const cdx = c.x - P.x, cdz = c.z - P.z, cl = Math.hypot(cdx, cdz) || 1;
    g.aiX = clamp(c.x + (cdx / cl) * 4.2, c.x - 10, c.x + 10);
    g.aiZ = clamp(c.z + (cdz / cl) * 4.2, c.z - 5.5, c.z + 5.5);
    const ped = makePed(0xe0a458, { style: 'tee', pack: false, seed: 4242, hair: 'short', pants: 0x22262c });
    ped.position.set(g.aiX, 0, g.aiZ);
    ped.rotation.y = Math.atan2(-(P.x - g.aiX), -(P.z - g.aiZ));
    W.group.add(ped);
    g.aiPed = ped;
    g.target = 7;
    g.specs = spawnSpecs(c);
    toast('斗牛开始，先到 7 分：持球时按 空格/E 蓄力再按一次出手；没球时贴住对手按 E 抢断');
  } else if (mode === 'contest') {
    contestStart('bball', 60);
    toast('联机投篮赛开始：60 秒，尽量多进');
  } else {
    toast('自由练习：按 空格 / 互动 开始蓄力，再按一次出手');
  }
  S.bball = g;
}
function bballPress() {
  const g = S.bball; if (!g || S.mode !== 'walk') return;
  const b = g.ball;
  if (g.mode === 'duel' && g.holder === 'ai') {
    if (g.stealCd > 0) return;
    const d = Math.hypot(P.x - g.aiX, P.z - g.aiZ);
    if (d < 2.1) {
      g.stealCd = 1.1;
      if (Math.random() < 0.48) { g.holder = 'me'; b.state = 'held'; b.by = 'me'; toast('断球成功！'); Snd.chime(); }
      else { Snd.thud(); toast('没断下来，贴紧一点再试'); }
    } else toast('离对手太远，先贴上去再按 E 抢断');
    return;
  }
  if (g.holder !== 'me' || b.state !== 'held') return;
  if (!g.charging) {
    const d = Math.hypot(P.x - g.hoop.x, P.z - g.hoop.z);
    if (d > 13) { toast('离篮筐太远了，走近一点再投'); return; }
    g.charging = true; g.ch = 0; g.charge = 0;
    return;
  }
  // 松手出手
  g.charging = false;
  const d = Math.hypot(P.x - g.hoop.x, P.z - g.hoop.z);
  const ideal = clamp(0.32 + d * 0.052, 0.3, 0.92);
  const err = Math.abs(g.charge - ideal);
  let acc = err < 0.07 ? 0.97 : err < 0.13 ? 0.72 : err < 0.2 ? 0.42 : 0.16;
  if (S.moveSpeed > 0.6) acc *= 0.55;
  const ok = Math.random() < acc;
  const T = 0.78 + d * 0.055, G = 11.5;
  const sx = P.x, sz = P.z, sy = P.feetY + 2.02;
  const dx = g.hoop.x - sx, dz = g.hoop.z - sz, dl = Math.hypot(dx, dz) || 1;
  const px2 = -dz / dl, pz2 = dx / dl;
  const missK = ok ? 0 : (err < 0.13 ? 0.22 : 0.46);
  const rndA = (Math.random() - 0.5) * 2;
  const sideErr = ok ? 0 : rndA * missK + (Math.random() < 0.5 ? 1 : -1) * missK * 0.55;
  const deepErr = ok ? 0 : (Math.random() - 0.3) * missK * 0.8;
  const tx = g.hoop.x + px2 * sideErr + (dx / dl) * deepErr;
  const tz = g.hoop.z + pz2 * sideErr + (dz / dl) * deepErr;
  b.x = sx; b.y = sy; b.z = sz;
  b.vx = (tx - sx) / T; b.vz = (tz - sz) / T;
  b.vy = (g.hoop.y - sy + 0.5 * G * T * T) / T;
  b.state = 'fly'; b.by = 'me'; b.bounces = 0; b.looseT = 0; b.prevY = sy; b.scored = false;
  g.charge = 0;
}
function aiShootBasket(g) {
  const b = g.ball, G = 11.5;
  const d = Math.hypot(g.aiX - g.hoop.x, g.aiZ - g.hoop.z);
  const T = 0.8 + d * 0.055;
  const dx = g.hoop.x - g.aiX, dz = g.hoop.z - g.aiZ, dl = Math.hypot(dx, dz) || 1;
  const miss = Math.random() < 0.4;
  const side = (Math.random() - 0.5) * (miss ? 1.25 : 0.18);
  const deep = (Math.random() - 0.35) * (miss ? 1.1 : 0.12);
  const sx = g.aiX, sy = 1.98, sz = g.aiZ;
  const tx = g.hoop.x + (-dz / dl) * side + (dx / dl) * deep;
  const tz = g.hoop.z + (dx / dl) * side + (dz / dl) * deep;
  b.x = sx; b.y = sy; b.z = sz;
  b.vx = (tx - sx) / T; b.vz = (tz - sz) / T; b.vy = (g.hoop.y - sy + 0.5 * G * T * T) / T;
  b.state = 'fly'; b.by = 'ai'; b.bounces = 0; b.looseT = 0; b.prevY = sy; b.scored = false;
  g.holder = null; g.aiCharge = 0; g.aiT = 0;
}
function onBasket(g, by) {
  specCheer(g);
  if (by === 'me') {
    g.me++; g.streak++;
    if (g.mode === 'practice' || g.mode === 'contest') {
      let rw = 3 + Math.min(6, (g.streak - 1) * 2);
      if (g.mode === 'contest' && S.contest && !S.contest.over) { S.contest.score++; contestReport(); rw = 3; }
      earn(rw, '投篮命中' + (g.streak >= 3 ? ' ×' + g.streak : ''));
      updateStats(); Snd.stamp(); Snd.chime();
      toast(g.streak >= 3 ? '刷网！连中 ' + g.streak + ' 个 · +¥' + rw : '球进了 · +¥' + rw);
    } else {
      Snd.chime(); toast('进了！' + g.me + ' : ' + g.ai);
    }
  } else {
    g.ai++; Snd.stamp();
    toast('路人进球了 · ' + g.me + ' : ' + g.ai);
  }
  if (g.mode === 'duel') {
    if (g.me >= g.target) { endBasketball('win'); return; }
    if (g.ai >= g.target) { endBasketball('lose'); return; }
  }
}
function afterScore(g) {
  if (!g || S.bball !== g) return;
  const b = g.ball;
  if (g.mode === 'duel') {
    if (b.scoredBy === 'ai') { g.holder = 'me'; b.state = 'held'; b.by = 'me'; g.charging = false; }
    else { g.holder = 'ai'; b.state = 'held'; b.by = 'ai'; g.aiCharge = 0; g.aiT = 0; }
  } else { g.holder = 'me'; b.state = 'held'; b.by = 'me'; g.charging = false; }
  b.scored = false;
}
function endBasketball(result) {
  const g = S.bball; if (!g) return;
  S.bball = null;
  if (W && W.bballMesh) W.bballMesh.visible = false;
  if (g.aiPed && g.aiPed.parent) g.aiPed.parent.remove(g.aiPed);
  for (const sp of g.specs || []) if (sp.g.parent) sp.g.parent.remove(sp.g);
  gameHud(null);
  if (result === 'quit' && S.contest && S.contest.game === 'bball') S.contest = null;
  if (result === 'win') {
    earn(40, '1v1 斗牛获胜'); S.rep += 2; updateStats(); Snd.stamp();
    panel('斗牛赢球', '奖励 +¥40 · 声望 +2', '7 分拿下，对面的同学服气了，约你下次再来。\n练熟了去试试「联机投篮赛」，跟房间里的同学比一比。', [{ label: '漂亮', primary: true, act: closePanel }]);
  } else if (result === 'lose') {
    if (result === 'quit' && S.contest && S.contest.game === 'bball') S.contest = null;
    panel('惜败', '比分 ' + g.me + ' : ' + g.ai, '路人手感正热。走近一点、蓄力条对到绿区再出手，下一局赢回来。', [
      { label: '再来一局', primary: true, act: () => { closePanel(); startBasketball('duel'); } },
      { label: '先歇会儿', act: closePanel }
    ]);
  }
}
function updateBasketball(dt) {
  const g = S.bball; const hud = S.bball; if (!g) return;
  const c = W.court, mesh = W.bballMesh, b = g.ball;
  if (!c || S.mode !== 'walk' || Math.hypot(P.x - c.x, P.z - c.z) > 19.5) { endBasketball('quit'); return; }
  if (g.stealCd > 0) g.stealCd -= dt;
  if (g.charging) { g.ch = (g.ch + dt * 1.15) % 2; g.charge = g.ch < 1 ? g.ch : 2 - g.ch; }
  // ---- 球 ----
  if (b.state === 'fly') {
    const G = 11.5;
    b.prevY = b.y;
    b.vy -= G * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
    if (b.vy < 0 && b.prevY >= g.hoop.y && b.y <= g.hoop.y) {
      const hr = Math.hypot(b.x - g.hoop.x, b.z - g.hoop.z);
      if (hr < 0.3) { b.state = 'scored'; b.scored = true; b.scoredBy = b.by; b.looseT = 0; onBasket(g, b.by); if (!S.bball) return; }
      else if (hr < 0.43) {
        const nx = (b.x - g.hoop.x) / (hr || 1), nz = (b.z - g.hoop.z) / (hr || 1);
        b.vx = nx * 2.8 + (Math.random() - 0.5); b.vz = nz * 2.8 + (Math.random() - 0.5); b.vy = Math.abs(b.vy) * 0.42 + 1.5;
        Snd.thud(); toast(['打铁了', '弹框而出', '就差一点'][Math.floor(Math.random() * 3)]);
      }
    }
    if (b.state === 'fly' && b.y < 0.125) {
      b.y = 0.125; b.vy = Math.abs(b.vy) * 0.52; b.vx *= 0.72; b.vz *= 0.72; b.bounces++;
      if (b.bounces >= 3 || Math.hypot(b.vx, b.vz) < 0.7) { b.state = 'loose'; b.looseT = 0; if (b.by === 'me') g.streak = 0; if (g.holder == null && g.mode === 'duel') g.aiPickT = 0.5; }
    }
    if (b.state === 'fly') {
      if (Math.abs(b.x - c.x) > 13.5 || Math.abs(b.z - c.z) > 8.2) {
        b.vx *= -0.35; b.vz *= -0.35;
        b.x = clamp(b.x, c.x - 13, c.x + 13); b.z = clamp(b.z, c.z - 7.5, c.z + 7.5);
      }
      if (mesh) { mesh.position.set(b.x, b.y, b.z); mesh.rotation.x -= b.vz * dt * 4; mesh.rotation.z += b.vx * dt * 4; }
    }
  } else if (b.state === 'scored') {
    b.looseT += dt; b.vy -= 11 * dt; b.y += b.vy * dt; b.vx *= 0.9; b.vz *= 0.9;
    if (b.y < 0.13) { b.y = 0.13; b.vy = 0; b.vx = 0; b.vz = 0; }
    if (mesh) mesh.position.set(b.x, b.y, b.z);
    if (b.looseT > 1.0) afterScore(g);
    if (!S.bball) return;
  } else if (b.state === 'loose') {
    b.looseT += dt;
    b.x += b.vx * dt; b.z += b.vz * dt; b.vx *= 0.93; b.vz *= 0.93;
    if (b.y > 0.125) { b.vy -= 11 * dt; b.y = Math.max(0.125, b.y + b.vy * dt); if (b.y <= 0.126) b.vy = 0; }
    if (mesh) { mesh.position.set(b.x, b.y, b.z); mesh.rotation.x -= b.vz * dt * 3; }
    if (g.mode === 'duel') {
      if (b.looseT > 0.25 && Math.hypot(P.x - b.x, P.z - b.z) < 1.25) { g.holder = 'me'; b.state = 'held'; b.by = 'me'; toast('拿球！'); }
      else if (g.aiPed && b.looseT > 0.55) {
        g.aiPickT -= dt;
        if (g.aiPickT <= 0 && Math.hypot(g.aiX - b.x, g.aiZ - b.z) < 1.0) { g.holder = 'ai'; b.state = 'held'; b.by = 'ai'; g.aiPickT = 1.2; g.aiCharge = 0; g.aiT = 0; }
      }
    } else if (b.looseT > 1.1) { g.holder = 'me'; b.state = 'held'; b.by = 'me'; g.charging = false; }
  } else if (b.state === 'held') {
    if (g.holder === 'me') {
      const fx = -Math.sin(P.yaw), fz = -Math.cos(P.yaw), rx = Math.cos(P.yaw), rz = -Math.sin(P.yaw);
      if (g.charging) { b.x = P.x + fx * 0.72 + rx * 0.46; b.z = P.z + fz * 0.72 + rz * 0.46; b.y = P.feetY + 1.28 + g.charge * 0.34; }
      else { b.x = P.x + fx * 0.78 + rx * 0.46; b.z = P.z + fz * 0.78 + rz * 0.46; b.y = P.feetY + 0.12 + Math.abs(Math.sin(S.time * 7.5)) * 0.62; }
    } else if (g.holder === 'ai' && g.aiPed) {
      const fx = -Math.sin(g.aiAng), fz = -Math.cos(g.aiAng);
      b.x = g.aiX + fx * 0.5; b.z = g.aiZ + fz * 0.5; b.y = 0.13 + Math.abs(Math.sin(S.time * 8)) * 0.7;
    }
    if (mesh) mesh.position.set(b.x, b.y, b.z);
  }
  // ---- 1v1 路人 AI ----
  if (g.mode === 'duel' && g.aiPed) {
    const ped = g.aiPed;
    let tx = g.aiX, tz = g.aiZ, speed = 4.3, moving = false;
    const toHoop = Math.atan2(-(g.hoop.x - g.aiX), -(g.hoop.z - g.aiZ));
    if (g.holder === 'ai') {
      const ax = g.hoop.x + g.hoop.ox * 4.4, az = g.hoop.z + g.hoop.oz * 4.4;
      const dSpot = Math.hypot(g.aiX - ax, g.aiZ - az);
      if (g.aiCharge > 0) {
        g.aiCharge -= dt; speed = 0;
        g.aiAng += normAng(toHoop - g.aiAng) * Math.min(1, dt * 8);
        if (g.aiCharge <= 0) { aiShootBasket(g); g.aiT = 0; }
      } else if (dSpot > 0.4) {
        tx = ax; tz = az; g.aiT = 0;
      } else {
        g.aiT += dt; speed = 0;
        g.aiAng += normAng(toHoop - g.aiAng) * Math.min(1, dt * 8);
        if (g.aiT > 0.3) g.aiCharge = 0.72;
      }
    } else if (g.holder === 'me') {
      const dx = P.x - g.hoop.x, dz = P.z - g.hoop.z, dl = Math.hypot(dx, dz) || 1;
      tx = g.hoop.x + (dx / dl) * Math.min(dl * 0.7, 2.5); tz = g.hoop.z + (dz / dl) * Math.min(dl * 0.7, 2.5);
      if (Math.hypot(P.x - g.aiX, P.z - g.aiZ) < 1.45 && b.state === 'held' && !g.charging) {
        g.aiSteal += dt;
        if (g.aiSteal > 1.5) {
          g.aiSteal = 0;
          if (Math.random() < 0.3) { g.holder = 'ai'; b.state = 'held'; b.by = 'ai'; g.aiCharge = 0; g.aiT = 0; toast('被路人断球了，快追！'); Snd.thud(); }
        }
      } else g.aiSteal = 0;
    } else {
      tx = b.x; tz = b.z; speed = 4.8;
    }
    const ddx = tx - g.aiX, ddz = tz - g.aiZ, dd = Math.hypot(ddx, ddz);
    if (dd > 0.1 && speed > 0.1) {
      const step = Math.min(dd, speed * dt);
      g.aiX += (ddx / dd) * step; g.aiZ += (ddz / dd) * step;
      moving = true;
      if (!(g.holder === 'ai' && g.aiCharge > 0)) g.aiAng = Math.atan2(-ddx, -ddz);
    } else if (g.holder === 'me') {
      g.aiAng += normAng(Math.atan2(-(P.x - g.aiX), -(P.z - g.aiZ)) - g.aiAng) * Math.min(1, dt * 8);
    }
    g.aiX = clamp(g.aiX, c.x - 11.5, c.x + 11.5); g.aiZ = clamp(g.aiZ, c.z - 6.2, c.z + 6.2);
    g.aiPhase += dt * (moving ? 9.5 : 1.3);
    ped.position.x = g.aiX; ped.position.z = g.aiZ;
    ped.rotation.y += normAng(g.aiAng - ped.rotation.y) * Math.min(1, dt * 10);
    posePed(ped, moving, g.aiPhase, dt, 'walk');
    if (g.aiCharge > 0 && ped.userData.body) {
      const ud = ped.userData.body;
      ud.armL.rotation.x = lerp(ud.armL.rotation.x, -2.55, Math.min(1, dt * 8));
      ud.armR.rotation.x = lerp(ud.armR.rotation.x, -2.55, Math.min(1, dt * 8));
    }
  }
  // 围观同学
  for (const sp of g.specs || []) {
    sp.phase += dt * 1.3;
    if (sp.emote) { sp.t -= dt; if (sp.t <= 0) sp.emote = null; }
    posePed(sp.g, false, sp.phase, dt, 'walk', sp.emote);
  }
  // ---- 计分板 ----
  let left = '我', right = '路人', score = g.me + ' : ' + g.ai, tip = '';
  if (g.mode === 'practice') {
    right = '自由练习'; score = g.me + ' 球' + (g.streak > 1 ? ' · 连中 ' + g.streak : '');
    tip = g.holder === 'me' && b.state === 'held' ? (g.charging ? '再按一次出手！绿区最准' : '按 空格 / 互动 开始蓄力，再按一次出手') : '等球回来…';
  } else if (g.mode === 'contest') {
    const c2 = S.contest; const others = c2 ? c2.list.filter((e) => !e.me).sort((a, b2) => b2.score - a.score) : [];
    right = others.length ? others[0].name + ' ' + others[0].score : '联机赛';
    score = g.me + ' 球 · ' + (c2 ? Math.max(0, Math.ceil(c2.t)) + 's' : '');
    tip = g.charging ? '再按一次出手！' : '60 秒比进球数 · 按 空格 / 互动 蓄力';
  } else {
    tip = g.holder === 'me' && b.state === 'held' ? (g.charging ? '再按一次出手！绿区最准' : '持球：按 空格 / 互动 蓄力，再按一次出手') : (g.holder === 'ai' ? '防守：贴住路人按 空格 / 互动 抢断' : '球没人拿，跑过去捡！');
  }
  const dh = Math.hypot(P.x - g.hoop.x, P.z - g.hoop.z);
  const ideal = clamp(0.32 + dh * 0.052, 0.3, 0.92);
  gameHud({ left, right, score, tip, meter: (g.holder === 'me' && b.state === 'held') ? { v: g.charge, z0: ideal - 0.07, z1: ideal + 0.07 } : null });
}

// ---------------- 乒乓球 ----------------
function openPingpongPanel(it) {
  if (S.ppg) { closePanel(); return; }
  if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) {} }
  W._ppSpot = { ppx: it.ppx != null ? it.ppx : it.x, ppz: it.ppz != null ? it.ppz : it.z - 1.9 };
  panel('乒乓球台 · 怎么打？', '赢一局 ¥25 · 声望 +2',
    '自己练：来回对拉，看能连续接多少板，练够 6 板就有奖励。\n和路人打：11 分制，领先 2 分才算赢。\n联机擂台：60 秒，和房间里的同学比谁接得多，比分实时同步。\n\n操作：球飞到跟前时按 空格 / 互动 回球，节奏踩在绿区最稳。',
    [
      { label: '自己练会儿', primary: true, act: () => { closePanel(); startPingpong('practice'); } },
      { label: '和路人打一局', primary: true, act: () => { closePanel(); startPingpong('duel'); } },
      { label: '联机擂台 60 秒', primary: true, act: () => { closePanel(); startPingpong('contest'); } },
      { label: '不打了', act: closePanel }
    ]);
}
function startPingpong(mode) {
  if (!W || S.ppg) return;
  if (S.mode !== 'walk') { toast('先下来再打'); return; }
  if (S.bball) endBasketball('quit');
  const spot = W._ppSpot || { ppx: P.x, ppz: P.z - 1.9 };
  const px = spot.ppx + 2.25, pz = spot.ppz;
  const f = resolveCircle(px, pz, 0.45, P.feetY);
  P.x = f[0]; P.z = f[1]; P.yaw = Math.PI / 2; P.pitch = -0.34; P.bob = 0;
  ensurePpMesh().visible = true;
  S.ppg = { mode, ppx: spot.ppx, ppz: spot.ppz, me: 0, ai: 0, target: 11, cap: 15, rally: 0, best: 0, pts: 0, phase: 'serve', t: 0, dur: 0.9, x0: 0, x1: 0, z0: 0, z1: 0, bz: spot.ppz, pauseT: 0.8 };
  if (mode === 'contest') contestStart('pingpong', 60);
  else if (mode === 'duel') toast('11 分制开打：球到跟前时按 空格 / 互动 回球');
  else toast('练球：看能连续接多少板，球来了按 空格 / 互动');
}
function ppgLaunch(g, toPlayer) {
  g.phase = toPlayer ? 'toPlayer' : 'toAI';
  g.t = 0;
  g.x0 = toPlayer ? g.ppx - 1.62 : g.ppx + 1.68;
  g.x1 = toPlayer ? g.ppx + 1.7 : g.ppx - 1.62;
  g.z0 = clamp(g.bz == null ? g.ppz : g.bz, g.ppz - 0.55, g.ppz + 0.55);
  g.z1 = g.ppz + (Math.random() - 0.5) * (toPlayer ? 1.12 : 1.0);
  g.dur = toPlayer ? Math.max(0.6, 0.94 - g.rally * 0.014) : Math.max(0.52, 0.84 - g.rally * 0.012);
}
function ppgPress() {
  const g = S.ppg; if (!g || S.mode !== 'walk') return;
  if (g.phase === 'serve') { ppgLaunch(g, false); return; }
  if (g.phase !== 'toPlayer') return;
  if (g.t < 0.76 || g.t > 1.05) return;
  const q = 1 - Math.abs(g.t - 0.93) / 0.2;
  if (q < 0) return;
  g.rally++;
  if (g.rally > g.best) g.best = g.rally;
  if (g.mode === 'contest') { g.pts++; if (S.contest && !S.contest.over) { S.contest.score = g.pts; contestReport(); } }
  Snd.thud && Snd.beep(680 + Math.min(520, g.rally * 22), 0.03, 'square', 0.045);
  ppgLaunch(g, false);
  if (g.mode !== 'contest' && g.rally > 0 && g.rally % 6 === 0) toast('连拉 ' + g.rally + ' 板！');
}
function ppgPoint(g, who) {
  if (g.mode === 'practice') {
    const r = g.rally;
    if (r >= 6) { const rw = Math.round(r * 1.2); earn(rw, '练球 · 连拉 ' + r + ' 板'); S.rep += 1; updateStats(); Snd.stamp(); toast('连拉 ' + r + ' 板！+¥' + rw + ' · 声望 +1'); }
    else { Snd.thud(); toast('没接住，再来'); }
    g.rally = 0; g.phase = 'pause'; g.t = 0; g.pauseT = 0.85;
  } else if (g.mode === 'duel') {
    if (who === 'me') { g.me++; Snd.stamp(); toast('好球！' + g.me + ' : ' + g.ai); } else { g.ai++; Snd.thud(); toast('没接住 · ' + g.me + ' : ' + g.ai); }
    g.rally = 0;
    if ((g.me >= g.target && g.me - g.ai >= 2) || g.me >= g.cap) { endPingpong('win'); return; }
    if ((g.ai >= g.target && g.ai - g.me >= 2) || g.ai >= g.cap) { endPingpong('lose'); return; }
    g.phase = 'pause'; g.t = 0; g.pauseT = 1.0;
  } else {
    if (who === 'me') { g.pts += 2; if (S.contest && !S.contest.over) { S.contest.score = g.pts; contestReport(); } }
    g.rally = 0; g.phase = 'pause'; g.t = 0; g.pauseT = 0.7;
  }
}
function endPingpong(result) {
  const g = S.ppg; if (!g) return;
  S.ppg = null;
  if (W && W.ppMesh) W.ppMesh.visible = false;
  gameHud(null);
  if (result === 'quit' && S.contest && S.contest.game === 'pingpong') S.contest = null;
  if (result === 'win') {
    earn(25, '乒乓球 11 分制获胜'); S.rep += 2; updateStats(); Snd.stamp();
    panel('乒乓球赢了一局', '奖励 +¥25 · 声望 +2', '11 分制拿下，对面擦了把汗说再来。\n下一局试试「联机擂台」，和房间里的同学比连拉。', [{ label: '好球', primary: true, act: closePanel }]);
  } else if (result === 'lose') {
    panel('这局输了', '比分 ' + g.me + ' : ' + g.ai, '接球节奏再稳一点：球快落到台面时按下去最准。', [
      { label: '再来一局', primary: true, act: () => { closePanel(); startPingpong('duel'); } },
      { label: '先歇会儿', act: closePanel }
    ]);
  }
}
function updatePingpong(dt) {
  const g = S.ppg; if (!g) return;
  if (S.mode !== 'walk' || Math.hypot(P.x - (g.ppx + 2.25), P.z - g.ppz) > 2.8) { endPingpong('quit'); return; }
  const mesh = W.ppMesh;
  let bx = g.ppx + 1.5, by = 1.02 + Math.sin(S.time * 4) * 0.03, bz = g.ppz;
  if (g.phase === 'pause') {
    g.t += dt;
    if (g.t >= g.pauseT) { ppgLaunch(g, true); Snd.thud && Snd.beep(600, 0.04, 'sine', 0.04); }
  } else if (g.phase === 'serve') {
    g.t += dt; by = 1.15 + Math.sin(S.time * 5) * 0.04;
    if (g.t >= 0.8) ppgLaunch(g, false);
  } else {
    g.t += dt / g.dur;
    const t = clamp(g.t, 0, 1.25);
    bx = lerp(g.x0, g.x1, clamp(t, 0, 1)); bz = lerp(g.z0, g.z1, clamp(t, 0, 1));
    by = 0.82 + Math.abs(Math.sin(t * Math.PI * 2)) * 0.34;
    if (g.phase === 'toPlayer' && g.t > 1.07) ppgPoint(g, 'ai');
    else if (g.phase === 'toAI' && g.t >= 1) {
      const r = g.rally;
      const pAI = g.mode === 'duel' ? clamp(0.93 - r * 0.032, 0.42, 0.93) : 0.95;
      if (Math.random() < pAI) ppgLaunch(g, true);
      else ppgPoint(g, 'me');
    }
    if (!S.ppg) return;
  }
  g.bz = bz;
  if (mesh) mesh.position.set(bx, Math.max(0.84, by), bz);
  // ---- 计分板 ----
  let right = '路人', score = g.me + ' : ' + g.ai, tip = '', meter = null;
  if (g.mode === 'practice') {
    right = '练球'; score = g.rally + ' 板' + (g.best > g.rally ? ' · 最佳 ' + g.best : '');
    tip = g.phase === 'toPlayer' ? '球到跟前时按 空格 / 互动 回球' : '准备发球…';
    if (g.phase === 'toPlayer') meter = { v: g.t, z0: 0.84, z1: 1.0 };
  } else if (g.mode === 'contest') {
    const c2 = S.contest; const others = c2 ? c2.list.filter((e) => !e.me).sort((a, b2) => b2.score - a.score) : [];
    right = others.length ? others[0].name + ' ' + others[0].score : '联机擂台';
    score = g.pts + ' 分 · ' + (c2 ? Math.max(0, Math.ceil(c2.t)) + 's' : '');
    tip = g.phase === 'toPlayer' ? '球来了！按 空格 / 互动 回球' : '60 秒比得分，对方接丢 +2';
    if (g.phase === 'toPlayer') meter = { v: g.t, z0: 0.84, z1: 1.0 };
  } else {
    tip = g.phase === 'toPlayer' ? '球来了！按 空格 / 互动 回球' : (g.phase === 'toAI' ? '回球中…' : '准备发球…');
    if (g.phase === 'toPlayer') meter = { v: g.t, z0: 0.84, z1: 1.0 };
  }
  gameHud({ left: '我', right, score, tip, meter });
}

// ============================================================
// v9：穿搭 / 商店 / 背包道具 / 恋爱 / 考试 / 科研 / 竞赛 / 加油
// ============================================================
const CLOTHES = [
  { id: 'hoodie_green', name: '学院绿卫衣', style: 'hoodie', shirt: 0x79c0a5, pants: 0x2c3540, hair: 'short', price: 0 },
  { id: 'tee_white', name: '白T牛仔', style: 'tee', shirt: 0xf2f0ea, pants: 0x3b4a6a, hair: 'short', price: 25 },
  { id: 'jacket_navy', name: '藏青夹克', style: 'jacket', shirt: 0x2c4664, pants: 0x2b2f36, hair: 'short', price: 40 },
  { id: 'shirt_blue', name: '浅蓝衬衫', style: 'shirt', shirt: 0x8fc2e8, pants: 0x3a3f47, hair: 'bun', price: 40 },
  { id: 'hoodie_pink', name: '樱花粉卫衣', style: 'hoodie', shirt: 0xf2a7b8, pants: 0x4a4f5c, hair: 'long', price: 45 },
  { id: 'tee_yellow', name: '撞色T恤', style: 'tee', shirt: 0xf0c34e, pants: 0x39424f, hair: 'cap', price: 30 },
  { id: 'jacket_red', name: '复古红夹克', style: 'jacket', shirt: 0xb5433a, pants: 0x2f3b33, hair: 'pony', price: 55 },
  { id: 'shirt_black', name: '黑衬衫', style: 'shirt', shirt: 0x2a2d33, pants: 0x54504a, hair: 'bun', price: 50 }
];
const ITEMS = {
  milktea: { name: '珍珠奶茶', icon: '🧋', price: 8, desc: '喝一口甜到心里（加速 60 秒），送人好感 +6', gift: 6 },
  flower: { name: '一束花', icon: '💐', price: 20, desc: '送人最合适，好感 +15', gift: 15 },
  choco: { name: '巧克力', icon: '🍫', price: 12, desc: '甜食让人开心（加速 40 秒），送人好感 +10', gift: 10 },
  umbrella: { name: '折叠伞', icon: '☂️', price: 15, desc: '带在身上，下雨天自动撑开，走路骑车不打折' },
  notebook: { name: '笔记本', icon: '📒', price: 10, desc: '用掉后复习点 +2，考试折算加分' },
  energy: { name: '能量饮料', icon: '⚡', price: 12, desc: '用掉后电瓶车充满电，加速 45 秒' },
  coffee: { name: '现磨咖啡', icon: '☕', price: 10, desc: '熬夜提神（加速 90 秒）' },
  noodle: { name: '泡面', icon: '🍜', price: 6, desc: '热水一泡，顶饱（加速 50 秒）' },
  bread: { name: '面包', icon: '🥐', price: 5, desc: '垫两口（加速 30 秒）' },
  milk: { name: '牛奶', icon: '🥛', price: 4, desc: '热乎的（加速 25 秒）' },
  chips: { name: '薯片', icon: '🥔', price: 6, desc: '咔嚓咔嚓（加速 20 秒）' }
};
// 物品栏：固定 6 格，数字键 1–6 直接使用
const HOTBAR_ORDER = ['milktea', 'coffee', 'energy', 'noodle', 'flower', 'umbrella'];
const LOVE_NAMES = { nanhu: '林小满', mafangshan: '沈知夏', yujiatou: '顾清' };
const LOVE_LINES = {
  chat: ['今天的云很好看，你抬头看了吗？', '图书馆三楼靠窗那排，下午的光特别好。', '你走路好快，我差点没跟上。', '食堂新出的番茄牛腩饭，要不要一起去尝尝？', '刚在湖边看到两只鸭子排队游过去，好可爱。', '你身上这件衣服挺好看的。'],
  gift: { milktea: '奶茶收到啦，三分糖正好，你怎么知道我喜欢这个？', flower: '花好漂亮……我先找个瓶子插起来。', choco: '巧克力留一半给你，下次见面吃。' },
  dateOk: ['今天散步聊得好开心，下次还约！', '湖边风好舒服，跟你走一圈心情都变好了。', '谢谢你陪我，回去路上小心点。'],
  confessOk: '其实我也喜欢你很久了。以后校园里散步，要一起呀。',
  confessNo: '再给我一点时间好吗？我们还没那么熟呢。'
};
const RESEARCH_TOPICS = ['智能网联汽车感知算法', '新型储能材料', '长江水质监测', '桥梁结构健康监测'];
const EXAM_BANK = [
  ['微积分里，导数等于零的点一定是？', ['极值点', '驻点', '拐点', '间断点'], 1, '导数为零的点叫驻点，是不是极值点还要看两侧符号。'],
  ['大学物理：物体做匀速圆周运动时，合力方向指向？', ['圆心', '切线方向', '背离圆心', '竖直向下'], 0, '向心力始终指向圆心。'],
  ['C语言中，数组下标从几开始？', ['0', '1', '-1', '任意'], 0, 'C 数组下标从 0 开始。'],
  ['武汉理工大学合并组建是在哪一年？', ['2000年', '1995年', '2005年', '1988年'], 0, '2000 年由三校合并组建武汉理工大学。'],
  ['线性代数：两个向量线性无关意味着？', ['其中一个可由另一个表示', '不能互相线性表示', '夹角为 0', '长度相等'], 1, '线性无关就是不能互相线性表示。'],
  ['英语：Which word means “图书馆”？', ['library', 'laboratory', 'gallery', 'factory'], 0, 'library 图书馆。'],
  ['钢筋混凝土梁受弯时，主要承受拉力的是？', ['钢筋', '混凝土', '箍筋', '保护层'], 0, '混凝土抗压、钢筋抗拉。'],
  ['“厚德博学，追求卓越”是武汉理工大学的？', ['校训', '校歌', '校风', '标语'], 0, '这八个字是校训。'],
  ['概率论：掷一枚均匀硬币两次，两次都正面的概率是？', ['1/2', '1/3', '1/4', '1/8'], 2, '独立事件相乘：1/2 × 1/2 = 1/4。'],
  ['工程力学中，力的三要素是？', ['大小、方向、作用点', '质量、速度、时间', '压力、拉力、剪力', '长度、角度、面积'], 0, '力的大小、方向、作用点。']
];
const COMP_BANK = [
  ['创业计划里，最先要回答清楚的是？', ['解决谁的什么问题', '办公室装修风格', '员工人数', '花多少钱做广告'], 0, '先讲清楚用户和痛点。'],
  ['做校园外卖平台，冷启动阶段最有效的做法是？', ['先在一个宿舍区跑通', '一次铺满全城', '先做全国广告', '等投资到账再动手'], 0, '小范围验证再复制。'],
  ['数学建模时，模型第一次跑出的结果和常识不符，应该？', ['检查假设和数据', '直接把结果写进论文', '改小数字凑答案', '换一个简单题目'], 0, '先回头检查假设与数据。'],
  ['团队分工中，最重要的原则是？', ['职责清晰、及时同步', '谁强谁全干', '互不干涉', '只开会不落地'], 0, '分工清楚、同步到位。'],
  ['路演答辩时，评委追问数据来源，最好怎么回答？', ['说明数据来源与口径', '含糊带过', '说是老师给的', '现场编一个'], 0, '来源和统计口径要讲清楚。']
];
const AFF_LEVELS = [[0, '刚认识的同学'], [20, '朋友'], [45, '有点好感'], [70, '心动'], [90, '恋人']];
function loveLvl(aff) { let n = AFF_LEVELS[0][1]; for (const [v, name] of AFF_LEVELS) if (aff >= v) n = name; return n; }
function outfitDefault() { return { id: 'hoodie_green', style: 'hoodie', shirt: 0x79c0a5, pants: 0x2c3540, hair: 'short', hairColor: 0x231c18, skin: 0xe8c9a8 }; }
function loadOutfit() {
  if (S.outfit) return;
  S.outfit = outfitDefault();
  S.owned = S.owned || {}; S.owned.cloth = S.owned.cloth || {};
  S.owned.cloth.hoodie_green = true;
  try {
    const raw = localStorage.getItem('whut_fr_outfit');
    if (raw) Object.assign(S.outfit, JSON.parse(raw));
    const own = localStorage.getItem('whut_fr_owned');
    if (own) Object.assign(S.owned.cloth, JSON.parse(own));
  } catch (e) {}
}
function saveOutfit() {
  try {
    localStorage.setItem('whut_fr_outfit', JSON.stringify(S.outfit));
    localStorage.setItem('whut_fr_owned', JSON.stringify(S.owned.cloth || {}));
  } catch (e) {}
}
function outfitLook() { const o = S.outfit || outfitDefault(); return [o.style, o.shirt, o.pants, o.hair]; }
function refreshPlayerPed() {
  if (!W) return;
  loadOutfit();
  const o = S.outfit;
  if (W.playerPed && W.playerPed.parent) W.playerPed.parent.remove(W.playerPed);
  const ped = makePed(o.shirt, { style: o.style, pants: o.pants, hair: o.hair, hairColor: o.hairColor, skinColor: o.skin, seed: 4321, pack: true });
  ped.visible = false;
  W.group.add(ped);
  W.playerPed = ped;
}
function toggleView(force) {
  S.view = force != null ? (force ? 1 : 0) : (S.view ? 0 : 1);
  const b = $('btn-view'); if (b) b.classList.toggle('on', !!S.view);
  toast(S.view ? '第三人称：能看见自己的穿搭了，按 V 切回（骑车开车仍是第一人称）' : '第一人称视角');
}
// ---- 商店 / 背包 / 道具 ----
function hasItem(id) { return (S.bag[id] || 0) > 0; }
function bagCount(id) { return S.bag[id] || 0; }
function addItem(id, n) { S.bag[id] = (S.bag[id] || 0) + (n || 1); }
function openShopPanel(mode) {
  loadOutfit();
  if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) {} }
  if (mode === 'cloth') {
    const btns = CLOTHES.map((c) => {
      const owned = S.owned.cloth[c.id] || !c.price;
      const on = S.outfit.id === c.id;
      return {
        label: (on ? '✓ ' : '') + c.name + (owned ? (c.price ? ' · 已拥有' : ' · 默认') : ' ¥' + c.price),
        primary: on,
        act: () => {
          if (owned) { equipCloth(c); openShopPanel('cloth'); return; }
          if (!pay(c.price, '衣服 · ' + c.name)) return;
          S.owned.cloth[c.id] = true;
          equipCloth(c);
          toast('买到「' + c.name + '」，已经换上了 · 按 V 切视角看自己');
          openShopPanel('cloth');
        }
      };
    });
    btns.push({ label: S.view ? '切回第一人称' : '第三人称看看效果', act: () => { S.view = S.view ? 0 : 1; const b = $('btn-view'); if (b) b.classList.toggle('on', !!S.view); openShopPanel('cloth'); } });
    btns.push({ label: '走了', act: closePanel });
    panel('衣帽间 · 校园文创', '余额 ¥' + S.money + ' · 当前：' + ((CLOTHES.find((c) => c.id === S.outfit.id) || {}).name || '自定义'),
      '换衣服会直接穿上，镜头切到第三人称给你看效果，联机的同学也会看到你的新穿搭。\n买过的衣服会记住，下次进来还在。', btns);
  } else {
    const btns = Object.keys(ITEMS).map((id) => {
      const it = ITEMS[id];
      return {
        label: it.icon + ' ' + it.name + ' ¥' + it.price + (bagCount(id) ? '（有 ' + bagCount(id) + '）' : ''),
        primary: it.price <= 15,
        act: () => {
          if (!pay(it.price, '便利店 · ' + it.name)) return;
          addItem(id, 1); Snd.chime();
          toast('买到 ' + it.name + '，已放进背包（点「背包」可以用）');
          openShopPanel('item');
        }
      };
    });
    btns.push({ label: '看看背包', act: () => openBagPanel() });
    btns.push({ label: '走了', act: closePanel });
    panel('校园便利店', '余额 ¥' + S.money, Object.keys(ITEMS).map((id) => ITEMS[id].icon + ' ' + ITEMS[id].name + ' ¥' + ITEMS[id].price + ' —— ' + ITEMS[id].desc).join('\n'), btns);
  }
}
function equipCloth(c) {
  loadOutfit();
  S.outfit.id = c.id; S.outfit.style = c.style; S.outfit.shirt = c.shirt; S.outfit.pants = c.pants; S.outfit.hair = c.hair;
  saveOutfit(); refreshPlayerPed(); Snd.chime();
  if (!S.view) { S.view = 1; const b = $('btn-view'); if (b) b.classList.add('on'); }
  toast('换上了「' + c.name + '」');
}
function openBagPanel() {
  loadOutfit();
  const keys = Object.keys(ITEMS).filter((id) => bagCount(id) > 0);
  const btns = keys.map((id) => ({ label: ITEMS[id].icon + ' 用 ' + ITEMS[id].name + '（×' + bagCount(id) + '）', primary: true, act: () => { useItem(id); openBagPanel(); } }));
  btns.push({ label: '去便利店', act: () => openShopPanel('item') });
  btns.push({ label: '收起背包', act: closePanel });
  const o = S.outfit;
  const stats = '穿搭：' + ((CLOTHES.find((c) => c.id === o.id) || {}).name || '自定义') + '\n学分：' + S.credits + ' · 论文：' + S.papers + ' 篇 · 奖状：' + S.awards.length + ' 张 · 复习点：' + S.review + (S.rom && S.rom.lover ? '\n恋人：' + S.rom.name + '（好感 ' + S.rom.aff + '）' : '');
  panel('背包', keys.length ? '' : '空空的',
    (keys.length ? keys.map((id) => ITEMS[id].icon + ' ' + ITEMS[id].name + ' ×' + bagCount(id) + ' —— ' + ITEMS[id].desc).join('\n') + '\n\n' : '去便利店或衣帽间逛逛吧。\n\n') + stats, btns);
}
function useItem(id) {
  if (!hasItem(id)) { toast('背包里没有' + ITEMS[id].name); return; }
  if (id === 'milktea') { S.bag.milktea--; S.buff = Math.max(S.buff, 60); Snd.chime(); toast('奶茶喝到见底，珍珠都是你的 · 加速 60 秒'); }
  else if (id === 'choco') { S.bag.choco--; S.buff = Math.max(S.buff, 40); toast('巧克力化在嘴里，心情变好 · 加速 40 秒'); }
  else if (id === 'energy') { S.bag.energy--; S.ebikePower = 100; S.buff = Math.max(S.buff, 45); Snd.chime(); toast('能量饮料下肚，电瓶车也充满了 · 加速 45 秒'); }
  else if (id === 'notebook') { S.bag.notebook--; S.review += 2; updateStats(); toast('整理了两页笔记 · 复习点 +2（现在 ' + S.review + '）'); }
  else if (id === 'umbrella') { toast('雨伞带在身上就行，下雨会自动撑开'); }
  else if (id === 'flower') { toast('花留着送人吧：去找有好感的同学，选「送礼物」'); }
  else if (id === 'coffee') { S.bag.coffee--; S.buff = Math.max(S.buff, 90); Snd.chime(); toast('咖啡下肚，眼睛一下子睁开了 · 加速 90 秒'); }
  else if (id === 'noodle') { S.bag.noodle--; S.buff = Math.max(S.buff, 50); Snd.chime(); toast('泡面拌开，热气扑脸 · 加速 50 秒'); }
  else if (id === 'bread') { S.bag.bread--; S.buff = Math.max(S.buff, 30); toast('面包几口吃完，不饿了 · 加速 30 秒'); }
  else if (id === 'milk') { S.bag.milk--; S.buff = Math.max(S.buff, 25); toast('牛奶喝下去，胃里暖暖的 · 加速 25 秒'); }
  else if (id === 'chips') { S.bag.chips--; S.buff = Math.max(S.buff, 20); toast('薯片咔嚓咔嚓 · 加速 20 秒'); }
  updateHotbar(id);
}
let _hotbarLast = {};
function updateHotbar(popId) {
  const box = $('hotbar'); if (!box) return;
  if (!box.children.length) {
    HOTBAR_ORDER.forEach((id, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'slot'; b.dataset.id = id;
      b.title = ITEMS[id].name + '（按 ' + (i + 1) + ' 使用）';
      b.innerHTML = '<span class="sk">' + (i + 1) + '</span><span class="si">' + ITEMS[id].icon + '</span><span class="sc"></span>';
      b.addEventListener('click', () => useItem(id));
      box.appendChild(b);
    });
  }
  Array.from(box.children).forEach((b) => {
    const id = b.dataset.id, n = bagCount(id);
    b.querySelector('.sc').textContent = n > 0 ? '×' + n : '';
    b.classList.toggle('empty', n <= 0);
    if (popId === id || (_hotbarLast[id] != null && _hotbarLast[id] !== n)) {
      b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop');
    }
    _hotbarLast[id] = n;
  });
}
function updateStats() {
  $('st-money').textContent = S.money;
  $('st-rep').textContent = S.rep;
  $('st-done').textContent = S.done;
  $('st-stamp').textContent = S.stamps + '/' + (W && W.stamps ? W.stamps.length : 0);
  updateHotbar();
}
// ---- 和路人互动 ----
function openPedPanel(p) {
  if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) {} }
  const lines = PED_LINES[S.campusKey] || PED_LINES.nanhu;
  if (p.line == null) p.line = Math.floor(Math.random() * lines.length);
  const btns = [
    { label: '💬 聊两句', primary: true, act: () => { closePanel(); pedChat(p); } },
    { label: '🧭 问个路', act: () => { closePanel(); pedAskWay(p); } },
    { label: '✋ 击个掌', act: () => { closePanel(); pedAction(p, 'cheer', 6, '和同学击了个掌'); } },
    { label: '📷 一起拍照', act: () => { closePanel(); pedAction(p, 'photo', 6, '和同学拍了张合照'); } },
    { label: hasItem('milktea') ? '🧋 请 TA 喝奶茶（剩 ' + bagCount('milktea') + '）' : '🧋 请喝奶茶（背包里没有）', act: () => { closePanel(); pedTreat(p); } },
    { label: '拜拜', act: closePanel }
  ];
  panel('和同学聊两句', '', '「' + lines[p.line] + '」\n\n可以聊两句、问路、击掌、拍照，背包里有奶茶还能请 TA 喝一杯。', btns);
}
function pedChat(p) {
  const lines = PED_LINES[S.campusKey] || PED_LINES.nanhu;
  p.line = (p.line + 1 + Math.floor(Math.random() * (lines.length - 1))) % lines.length;
  p.ang = Math.atan2(-(P.x - p.x), -(P.z - p.z)); p.g.rotation.y = p.ang;
  p.emote = { key: 'wave', t: 1.6 };
  let reward = '', extra = '';
  if (!p.talked) { p.talked = true; S.rep += 1; updateStats(); reward = '声望 +1'; extra = '\n（第一次搭上话，声望涨了一点）'; Snd.chime(); }
  panel('同学说', reward, '「' + lines[p.line] + '」' + extra, [{ label: '再聊两句', primary: true, act: () => openPedPanel(p) }, { label: '谢了', act: closePanel }]);
}
function pedAskWay(p) {
  let best = null, bd = 1e9;
  for (const lm of W.geo.landmarks) {
    if (lm.k === 'plaza') continue;
    const d = Math.hypot(lm.x - P.x, lm.z - P.z);
    if (d < bd) { bd = d; best = lm; }
  }
  if (!best) return;
  const dx = best.x - P.x, dz = best.z - P.z;
  let msg = '同学指了路：' + best.n + '在' + dirHint(dx, dz) + '方向，大概 ' + Math.round(bd) + ' 米';
  p.emote = { key: 'clap', t: 1.2 };
  if (S.time > (p.wayCd || 0)) { p.wayCd = S.time + 20; S.rep += 1; updateStats(); msg += ' · 声望 +1'; }
  toast(msg);
}
function pedAction(p, key, cd, label) {
  p.emote = { key, t: 2.0 };
  p.ang = Math.atan2(-(P.x - p.x), -(P.z - p.z)); p.g.rotation.y = p.ang;
  Snd.beep(640 + Math.random() * 160, 0.06, 'sine', 0.05);
  if (S.time > (p.actCd || 0)) { p.actCd = S.time + cd; S.rep += 1; updateStats(); toast(label + ' · 声望 +1'); }
  else toast(label);
}
function pedTreat(p) {
  if (!hasItem('milktea')) { toast('背包里没有奶茶，去便利店买一杯吧'); return; }
  S.bag.milktea--; p.emote = { key: 'cheer', t: 2.0 }; S.rep += 2; updateStats(); Snd.chime();
  toast('同学接过奶茶笑得很开心 · 声望 +2');
}
// ---- 恋爱 ----
function spawnPartner() {
  const plaza = W.geo.landmarks.find((l) => l.k === 'plaza');
  if (!plaza) return;
  const f = resolveCircle(plaza.x + 10.5, plaza.z - 8.5, 0.8, 0);
  const name = LOVE_NAMES[W.key] || '林小满';
  const ped = makePed(0xf2a7b8, { style: 'hoodie', pants: 0x4a4f5c, hair: 'long', seed: 8800 + hashStr(name) % 50, pack: false });
  ped.position.set(f[0], 0, f[1]);
  ped.rotation.y = Math.atan2(-(plaza.x - f[0]), -(plaza.z - f[1]));
  W.group.add(ped);
  // 把挤在旁边的路人挪开一点，留个说话的地方
  for (const p of (W.peds || [])) {
    const dx = p.x - f[0], dz = p.z - f[1], dd = Math.hypot(dx, dz);
    if (dd < 3.2) { const k = 3.6 / (dd || 1); p.x = f[0] + dx * k + 0.4; p.z = f[1] + dz * k; p.g.position.x = p.x; p.g.position.z = p.z; }
  }
  W.partner = { ped, x: f[0], z: f[1], name, phase: 0, emote: null, emoteT: 0 };
  if (!S.rom || S.rom.campus !== W.key) S.rom = { campus: W.key, name, aff: 0, lover: false, talkCd: 0, dateCd: 0 };
  else S.rom.name = name;
  W.interacts.push({ type: 'romance', x: f[0], z: f[1], r: 3.3, fy: 0, label: '找' + name + '聊聊天', short: '搭话', icon: '💗' });
}
function openRomancePanel() {
  const r = S.rom; if (!r) return;
  if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) {} }
  const w = W.partner;
  if (w) { w.ped.rotation.y = Math.atan2(-(P.x - w.x), -(P.z - w.z)); w.emote = 'wave'; w.emoteT = 1.6; }
  const full = Math.max(1, Math.min(5, Math.round(r.aff / 20)));
  const hearts = '❤'.repeat(full) + '♡'.repeat(5 - full);
  const btns = [];
  btns.push({ label: '聊聊天', primary: true, act: () => { closePanel(); romTalk(); } });
  const gifts = ['milktea', 'flower', 'choco'].filter((id) => hasItem(id));
  if (gifts.length) btns.push({ label: '🎁 送礼物', primary: true, act: () => { closePanel(); romGiftPanel(); } });
  btns.push({ label: '🌿 约散步' + (S.time < r.dateCd ? '（刚约过）' : ''), act: () => { closePanel(); romDate(); } });
  if (!r.lover && r.aff >= 70) btns.push({ label: '💗 表白', primary: true, act: () => { closePanel(); romConfess(); } });
  btns.push({ label: '先走了', act: closePanel });
  const desc = (r.lover ? '你们在一起了。一起散步、聊天都会让感情更好，每天见面还有小惊喜。\n' : '好感到 70 以上就能表白。聊天、送礼物、约散步都能加好感。\n') +
    '现在：' + loveLvl(r.aff) + ' · 好感 ' + r.aff + '/100' + (S.rom.campus === W.key ? '' : '');
  panel(w ? w.name : r.name, hearts, desc, btns);
}
function romTalk() {
  const r = S.rom; if (!r) return;
  if (S.time < r.talkCd) { toast('刚聊过，让 TA 缓一缓（' + Math.ceil(r.talkCd - S.time) + ' 秒）'); return; }
  r.talkCd = S.time + 22;
  const add = 3 + Math.floor(Math.random() * 3);
  r.aff = Math.min(100, r.aff + add);
  const line = LOVE_LINES.chat[Math.floor(Math.random() * LOVE_LINES.chat.length)];
  if (W.partner) { W.partner.emote = 'clap'; W.partner.emoteT = 1.6; }
  Snd.beep(700, 0.06, 'sine', 0.05);
  panel(r.name, '好感 +' + add + ' · ' + loveLvl(r.aff) + '（' + r.aff + '）', '「' + line + '」', [{ label: '继续聊', primary: true, act: openRomancePanel }, { label: '先这样', act: closePanel }]);
}
function romGiftPanel() {
  const r = S.rom; if (!r) return;
  const list = ['milktea', 'flower', 'choco'].filter((id) => hasItem(id));
  if (!list.length) { openRomancePanel(); return; }
  const gb = list.map((id) => ({
    label: ITEMS[id].icon + ' 送' + ITEMS[id].name + '（×' + bagCount(id) + '，好感 +' + ITEMS[id].gift + '）', primary: true,
    act: () => {
      S.bag[id]--;
      r.aff = Math.min(100, r.aff + ITEMS[id].gift);
      closePanel(); Snd.chime();
      if (W.partner) { W.partner.emote = 'cheer'; W.partner.emoteT = 2.0; }
      panel(r.name, '好感 +' + ITEMS[id].gift + ' · ' + loveLvl(r.aff) + '（' + r.aff + '）', '「' + LOVE_LINES.gift[id] + '」', [{ label: '嘿嘿', primary: true, act: closePanel }]);
    }
  }));
  gb.push({ label: '算了', act: openRomancePanel });
  panel('送点什么好呢', '', '背包里能送的：\n' + list.map((id) => ITEMS[id].icon + ' ' + ITEMS[id].name + ' —— 好感 +' + ITEMS[id].gift).join('\n'), gb);
}
function romDate() {
  const r = S.rom; if (!r) return;
  if (S.time < r.dateCd) { toast('刚约过，过一会儿再约（' + Math.ceil(r.dateCd - S.time) + ' 秒）'); return; }
  if (S.date) { toast('已经在约会路上了'); return; }
  if (S.mode !== 'walk') { toast('先下来再约'); return; }
  const spots = [];
  for (const lm of W.geo.landmarks) {
    if (lm.k === 'plaza') spots.push({ n: '广场喷泉边', x: lm.x + 8, z: lm.z + 8 });
    else if (lm.k === 'lake') spots.push({ n: lm.n + '湖边', x: lm.x + (lm.r || 60) + 6, z: lm.z + 2 });
    else if (lm.k === 'sport') spots.push({ n: '体育场看台', x: lm.x, z: lm.z - 34 });
  }
  const can = W.facilities.find((f) => f.kind === 'canteen');
  if (can) spots.push({ n: '食堂门口', x: can.x + 6, z: can.z + 6 });
  if (!spots.length) return;
  const sp = spots[Math.floor(Math.random() * spots.length)];
  S.date = { x: sp.x, z: sp.z, n: sp.n, t: 55, total: 55 };
  r.dateCd = S.time + 70;
  if (W.partner) { W.partner.emote = 'wave'; W.partner.emoteT = 1.6; }
  toast('和' + r.name + '约好了：55 秒内到' + sp.n + '（看左上角卡片）');
  evCard('约会中 · ' + r.name, '去' + sp.n + '，还有 55 秒');
}
function romDateDone() {
  const r = S.rom; if (!r || !S.date) return;
  r.aff = Math.min(100, r.aff + 12);
  const rw = r.lover ? 15 : 8;
  earn(rw, '约会 · ' + S.date.n); S.rep += 1; updateStats(); Snd.chime();
  const line = LOVE_LINES.dateOk[Math.floor(Math.random() * LOVE_LINES.dateOk.length)];
  S.date = null; evClear();
  panel(r.name, '好感 +12 · 约会补贴 +¥' + rw + ' · ' + loveLvl(r.aff) + '（' + r.aff + '）', '「' + line + '」', [{ label: '开心', primary: true, act: closePanel }]);
}
function romConfess() {
  const r = S.rom; if (!r) return;
  if (r.lover) { toast('你们已经在一起啦'); return; }
  const ok = r.aff >= 82 || Math.random() < r.aff / 100;
  if (ok) {
    r.lover = true; r.aff = Math.max(r.aff, 90);
    if (W.partner) { W.partner.emote = 'cheer'; W.partner.emoteT = 2.4; }
    Snd.chime(); S.rep += 3; updateStats();
    panel('表白成功', '❤ ' + r.name + ' 成了你的恋人 · 声望 +3', '「' + LOVE_LINES.confessOk + '」\n\n以后约散步有「约会补贴」，每天见面还有早餐红包。', [{ label: '太好了', primary: true, act: closePanel }]);
  } else {
    r.aff = Math.max(0, r.aff - 5);
    panel('被婉拒了', '好感 -5 · 现在是 ' + loveLvl(r.aff) + '（' + r.aff + '）', '「' + LOVE_LINES.confessNo + '」\n\n再多聊聊天、送点小礼物，好感稳一点再表白。', [{ label: '好吧', act: closePanel }]);
  }
}
// ---- 考试 / 竞赛答题 ----
function startQuiz(opt) {
  if (S.quiz) return;
  const bank = opt.bank.slice();
  for (let i = bank.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = bank[i]; bank[i] = bank[j]; bank[j] = t; }
  const qs = bank.slice(0, opt.count || 5).map((q) => ({ q: q[0], opts: q[1], a: q[2], ex: q[3] }));
  S.quiz = { kind: opt.kind, title: opt.title, qs, idx: 0, right: 0, t: opt.per || 16, per: opt.per || 16, def: opt.def || null, answered: false, reviewBonus: !!opt.reviewBonus, pass: opt.pass || 60 };
  if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) {} }
  quizShow();
}
function quizShow() {
  const z = S.quiz; if (!z) return;
  const q = z.qs[z.idx];
  const btns = q.opts.map((o, i) => ({ label: String.fromCharCode(65 + i) + '. ' + o, act: () => quizAnswer(i) }));
  panel(z.title + ' · 第 ' + (z.idx + 1) + '/' + z.qs.length + ' 题', '剩余 ' + Math.ceil(z.t) + ' 秒 · 已答对 ' + z.right + ' 题', q.q, btns);
}
function quizAnswer(i) {
  const z = S.quiz; if (!z || z.answered) return;
  z.answered = true;
  const q = z.qs[z.idx];
  const ok = i === q.a;
  if (ok) { z.right++; Snd.chime(); } else Snd.thud();
  $('panel-title').textContent = ok ? '答对了' : (i < 0 ? '时间到' : '答错了');
  $('panel-reward').textContent = ok ? '✓ 正确' : '✗ 正确答案是 ' + String.fromCharCode(65 + q.a) + '. ' + q.opts[q.a];
  $('panel-desc').textContent = q.ex + '\n\n下一题马上来…';
  const row = $('panel-btns'); if (row) row.innerHTML = '';
  setTimeout(() => {
    if (!S.quiz || S.quiz !== z) return;
    z.idx++; z.answered = false;
    if (z.idx >= z.qs.length) finishQuiz(); else { z.t = z.per; quizShow(); }
  }, 950);
}
function updateQuiz(dt) {
  const z = S.quiz; if (!z || z.answered) return;
  z.t -= dt;
  if ($('panel').classList.contains('on')) {
    const rw = $('panel-reward');
    if (rw) rw.textContent = '剩余 ' + Math.max(0, Math.ceil(z.t)) + ' 秒 · 已答对 ' + z.right + ' 题';
  }
  if (z.t <= 0) quizAnswer(-1);
}
function finishQuiz() {
  const z = S.quiz; if (!z) return;
  S.quiz = null;
  const total = z.qs.length;
  let score = Math.round(z.right / total * 100);
  if (z.reviewBonus) score = Math.min(100, score + Math.min(20, S.review * 4));
  if (z.kind === 'exam') {
    if (score >= 60) {
      const rw = Math.round(30 + score * 0.5);
      earn(rw, '期末考试 · ' + (score >= 90 ? '优秀' : score >= 75 ? '良好' : '及格'));
      S.exams++; S.credits++; S.rep += 2; updateStats(); Snd.stamp();
      panel('考试通过', (score >= 90 ? '优秀' : score >= 75 ? '良好' : '及格') + ' · ' + score + ' 分 · 学分 +1 · 奖励 +¥' + rw + ' · 声望 +2',
        '答对 ' + z.right + '/' + total + ' 题' + (z.reviewBonus ? '，复习点折算加分后 ' + score + ' 分' : '') + '。\n学分累计 ' + S.credits + '，已通过期末考试 ' + S.exams + ' 次。', [{ label: '收好成绩单', primary: true, act: closePanel }]);
    } else {
      Snd.thud();
      panel('挂科了', score + ' 分 · 没到 60 分', '答对 ' + z.right + '/' + total + ' 题' + (z.reviewBonus ? '（含复习加分）' : '') + '。\n先去教室听课、自习区看书、用笔记本攒复习点，再回来补考。', [{ label: '回去复习', primary: true, act: closePanel }]);
    }
    if (z.def) z.def.examCd = S.time + 60;
  } else {
    let award = null, rw = 0;
    if (z.kind === 'subject') {
      if (score >= 90) { award = '学科竞赛一等奖'; rw = 100; } else if (score >= 75) { award = '学科竞赛二等奖'; rw = 70; } else if (score >= 60) { award = '学科竞赛三等奖'; rw = 45; }
    } else {
      if (score >= 85) { award = '创新创业大赛金奖'; rw = 110; } else if (score >= 70) { award = '创新创业大赛银奖'; rw = 75; } else if (score >= 55) { award = '创新创业大赛铜奖'; rw = 45; }
    }
    if (award) {
      S.awards.push(award); earn(rw, award); S.rep += 3; updateStats(); Snd.stamp();
      panel(z.title + ' 结果', award + ' · 奖励 +¥' + rw + ' · 声望 +3', '答对 ' + z.right + '/' + total + ' 题，折算 ' + score + ' 分。\n奖状累计 ' + S.awards.length + ' 张。', [{ label: '收下奖状', primary: true, act: closePanel }]);
    } else {
      Snd.thud();
      panel(z.title + ' 结果', '这次没拿到名次（' + score + ' 分）', '答对 ' + z.right + '/' + total + ' 题。\n回去多看书、攒点复习点，再来挑战。', [{ label: '下次再来', primary: true, act: closePanel }]);
    }
  }
}
function openExamPanel(def) {
  if (!def) return;
  if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) {} }
  if (def.examCd && S.time < def.examCd) { toast('这场考试刚结束，' + Math.ceil(def.examCd - S.time) + ' 秒后才能补考'); return; }
  panel('期末考试 · ' + def.name, '复习点 ' + S.review + '（每点折算 +4 分，最高 +20）· 已通过 ' + S.exams + ' 次 · 学分 ' + S.credits,
    '5 道选择题，每题 16 秒，60 分及格，90 分以上优秀。\n听课 +3 复习点、自习 +1、用笔记本 +2。\n中途关掉面板算弃考。',
    [{ label: '开始答题', primary: true, act: () => { closePanel(); startQuiz({ kind: 'exam', title: '期末考试', bank: EXAM_BANK, def, reviewBonus: true, pass: 60 }); } }, { label: '再复习一下', act: closePanel }]);
}
function openCompPanel() {
  if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) {} }
  panel('学科竞赛 · 报名处', '已获奖状 ' + S.awards.length + ' 张',
    '· 学科竞赛：5 道快答题（90 秒），按分数评一/二/三等奖。\n· 创新创业大赛：5 道商业与团队题，评金/银/铜奖。\n· 校园定向赛：120 秒跑 4 个打卡点，跑完得 ¥90 和奖状。',
    [
      { label: '学科竞赛（5 题）', primary: true, act: () => { closePanel(); startQuiz({ kind: 'subject', title: '学科竞赛', bank: EXAM_BANK, per: 18, pass: 60 }); } },
      { label: '创新创业大赛', primary: true, act: () => { closePanel(); startQuiz({ kind: 'biz', title: '创新创业大赛', bank: COMP_BANK, per: 20, pass: 55 }); } },
      { label: '校园定向赛', primary: true, act: () => { closePanel(); startOrient(); } },
      { label: '先不报', act: closePanel }
    ]);
}
function startOrient() {
  if (S.mode !== 'walk') { toast('先下来再报名'); return; }
  if (!W.pool.length) return;
  const pts = shuffle(W.pool.filter((p) => p.kind !== 'upstairs' && p.kind !== 'swim').slice()).slice(0, 4);
  while (pts.length < 4) pts.push(W.pool[pts.length % W.pool.length]);
  S.msn = { type: 'race', pts, idx: 0, left: 120, reward: 90, target: pts[3], contest: true, name: '校园定向赛' };
  setMissionCard('竞赛 · 校园定向赛', '连跑 4 个点，限时 120 秒', '按导航依次进金圈。第一站：' + pts[0].n + '。跑完拿奖状 + ¥90');
  $('mission').classList.add('on'); $('navtop').classList.remove('hide'); moveBeam();
  S._lastSec = -1; Snd.chime();
  toast('定向赛开始，4 个点在 120 秒内跑完');
}
// ---- 科研 ----
function addResearch(n) {
  const r = S.res;
  r.prog = Math.min(100, r.prog + n);
  if (r.prog >= 100) {
    const topic = RESEARCH_TOPICS[r.topic % RESEARCH_TOPICS.length];
    const rw = 60 + r.papers * 10;
    earn(rw, '论文发表 · ' + topic); S.papers++; r.papers++; S.rep += 3; updateStats(); Snd.stamp();
    r.prog = 0; r.topic = (r.topic + 1) % RESEARCH_TOPICS.length;
    panel('论文发表', '《' + topic + '》录用 · 科研津贴 +¥' + rw + ' · 声望 +3 · 论文累计 ' + S.papers + ' 篇',
      '数据扎实、图表也画得漂亮，编辑老师回了「小修后录用」。\n下一个课题：' + RESEARCH_TOPICS[r.topic] + '。继续去三楼实验室做实验吧。', [{ label: '继续加油', primary: true, act: closePanel }]);
  } else {
    toast('课题「' + RESEARCH_TOPICS[r.topic % RESEARCH_TOPICS.length] + '」进度 ' + r.prog + '% · 去三楼实验室继续做实验');
  }
}
// ---- 加油站 ----
function openFuelPanel() {
  if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) {} }
  if (S.mode === 'drive' && car) {
    const f = car.fuel == null ? 60 : car.fuel;
    panel('校园加油站', car.cfg.name + ' · 油量 ' + Math.round(f) + '% · 余额 ¥' + S.money,
      '92# 汽油，加满按 20 块算（穷学生价）。\n油量低会没劲，见底就熄火；平时开车也别忘了看一眼右下角的油量条。',
      [
        { label: '加满 ¥20', primary: true, act: () => { if (!pay(20, '加油站 · 加满油箱')) return; car.fuel = 100; closePanel(); Snd.chime(); toast('油加满了，油箱 100%'); } },
        { label: '加 ¥10（+50%）', act: () => { if (!pay(10, '加油站 · 加 10 块')) return; car.fuel = Math.min(100, (car.fuel || 0) + 50); closePanel(); Snd.chime(); toast('加了 10 块，油量 ' + Math.round(car.fuel) + '%'); } },
        { label: '不加了', act: closePanel }
      ]);
  } else if (S.mode === 'ebike') {
    panel('校园加油站 · 充电位', '电瓶车电量 ' + Math.round(S.ebikePower) + '% · 余额 ¥' + S.money, '电瓶车可以直接在这快充，¥3 充满。', [
      { label: '快充 ¥3', primary: true, act: () => { if (!pay(3, '加油站 · 电瓶车快充')) return; S.ebikePower = 100; closePanel(); Snd.chime(); toast('电瓶车充满了'); } },
      { label: '不用', act: closePanel }
    ]);
  } else {
    panel('校园加油站', '把车开过来再加油', '加油站给汽车加油、给电瓶车快充。\n开车或骑电瓶车停在加油机旁边，按 E 就能打开面板。\n（车没油会熄火，别把车丢半路。）', [{ label: '知道了', primary: true, act: closePanel }]);
  }
}
function placeFuelStation(geo, rand) {
  const segs = W.roads.filter((r) => !r.ring && Math.hypot(r.x2 - r.x1, r.z2 - r.z1) > 130).sort((a, b) => Math.hypot(b.x2 - b.x1, b.z2 - b.z1) - Math.hypot(a.x2 - a.x1, a.z2 - a.z1));
  if (!segs.length) return;
  let placed = null;
  for (const seg of segs.slice(0, 3)) {
    const t = 0.7, dx = seg.x2 - seg.x1, dz = seg.z2 - seg.z1, L = Math.hypot(dx, dz) || 1;
    const ux = dx / L, uz = dz / L;
    for (const side of [1, -1]) {
      const off = seg.w / 2 + 8.5;
      let x = seg.x1 + dx * t + (-uz) * side * off, z = seg.z1 + dz * t + ux * side * off;
      if (!inRing(geo.outline[0], x, z) || insideBuilding(x, z)) continue;
      if (W.colliders.some((c) => x > c.x0 - 5 && x < c.x1 + 5 && z > c.z0 - 5 && z < c.z1 + 5)) continue;
      if (W.lakes.some((lk) => Math.hypot(x - lk.x, z - lk.z) < lk.r + 12)) continue;
      placed = { x, z, ry: Math.atan2(-(-uz) * side, -(ux) * side) }; break;
    }
    if (placed) break;
  }
  if (!placed) return;
  const { x, z, ry } = placed;
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry;
  const slab = new THREE.Mesh(new THREE.BoxGeometry(11, 0.1, 7.2), new THREE.MeshStandardMaterial({ color: 0x9a978f, roughness: 0.95 })); slab.position.y = 0.05; slab.receiveShadow = true; g.add(slab);
  for (const sx of [-4.4, 4.4]) for (const sz of [-2.6, 2.6]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 4.4, 8), MAT.matWhite); col.position.set(sx, 2.2, sz); col.castShadow = true; g.add(col);
  }
  const roof = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.36, 6.4), new THREE.MeshStandardMaterial({ color: 0xc23a2e, roughness: 0.6 })); roof.position.y = 4.5; roof.castShadow = true; g.add(roof);
  const roofTrim = new THREE.Mesh(new THREE.BoxGeometry(10.4, 0.1, 0.5), MAT.matWhite); roofTrim.position.set(0, 4.3, 3.2); g.add(roofTrim);
  const sign = makeSignMesh('校园加油站', 'FUEL · 92# / 95#', 3.4, 0.9, { bg: '#8a1f1a' });
  sign.position.set(0, 3.75, 3.28); g.add(sign);
  for (const sx of [-1.8, 1.8]) {
    const pump = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.5, 0.46), MAT.matWhite); pump.position.set(sx, 0.85, 0); pump.castShadow = true; g.add(pump);
    const scr = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.05), new THREE.MeshStandardMaterial({ color: 0x1a2630, emissive: 0x2f6a8a, emissiveIntensity: 0.6, roughness: 0.4 }));
    scr.position.set(sx, 1.22, 0.24); g.add(scr);
    const hose = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.55, 6), MAT.matFrameDark); hose.position.set(sx + 0.43, 0.9, 0.05); hose.rotation.z = 0.35; g.add(hose);
  }
  const priceTex = canvasTex(128, 160, (c2, w, h) => {
    c2.fillStyle = '#17324a'; c2.fillRect(0, 0, w, h);
    c2.fillStyle = '#e8bf7a'; c2.font = 'bold 22px "PingFang SC","Microsoft YaHei",sans-serif'; c2.textAlign = 'center';
    c2.fillText('今日油价', w / 2, 30); c2.fillStyle = '#f2f4f5'; c2.font = 'bold 19px sans-serif';
    c2.fillText('92#  ¥7.6', w / 2, 68); c2.fillText('95#  ¥8.2', w / 2, 98); c2.fillStyle = '#8fd0b0'; c2.fillText('快充 ¥3', w / 2, 132);
  });
  const board = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.45, 0.16), MAT.matFrameDark); board.position.set(4.2, 1.55, 2.9); g.add(board);
  const pf = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 1.32), new THREE.MeshStandardMaterial({ map: priceTex, roughness: 0.6 })); pf.position.set(4.2, 1.55, 2.99); g.add(pf);
  W.group.add(g);
  W.fuelStation = { x, z };
  W.stationZone = { x, z, r: 12 };
  W.circles.push({ x: x + Math.cos(ry) * -1.8 + Math.sin(ry) * 0, z: z - Math.sin(ry) * -1.8, r: 0.5 });
  W.circles.push({ x: x + Math.cos(ry) * 1.8, z: z - Math.sin(ry) * 1.8, r: 0.5 });
  const ix = x + Math.sin(ry) * 4.6, iz = z + Math.cos(ry) * 4.6;
  W.interacts.push({ type: 'fuel', x: ix, z: iz, r: 7.8, fy: 0, label: '加油 / 电瓶车充电', short: '加油', icon: '⛽' });
}
function propShop(x, z, ry) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry;
  const base = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.12, 4.4), new THREE.MeshStandardMaterial({ color: 0xb9b2a2, roughness: 0.95 })); base.position.y = 0.06; base.receiveShadow = true; g.add(base);
  const wallM = new THREE.MeshStandardMaterial({ color: 0xe9e4d6, roughness: 0.9 });
  const back = new THREE.Mesh(new THREE.BoxGeometry(6.6, 3.0, 0.16), wallM); back.position.set(0, 1.5, -2.05); back.castShadow = true; g.add(back);
  for (const sx of [-3.2, 3.2]) { const sw = new THREE.Mesh(new THREE.BoxGeometry(0.16, 3.0, 4.0), wallM); sw.position.set(sx, 1.5, 0); sw.castShadow = true; g.add(sw); }
  const roof = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.22, 4.8), new THREE.MeshStandardMaterial({ color: 0x1d4a4f, roughness: 0.7 })); roof.position.y = 3.12; roof.castShadow = true; g.add(roof);
  const fascia = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.42, 0.12), new THREE.MeshStandardMaterial({ color: 0xf2efe6, roughness: 0.8 })); fascia.position.set(0, 2.86, 2.36); g.add(fascia);
  const sign = makeSignMesh('校园文创 · 衣帽间', 'CAMPUS STYLE', 3.8, 0.86, { bg: '#17404f' }); sign.position.set(0, 3.42, 2.4); g.add(sign);
  // 衣架 + 挂着的一排衣服
  const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 3.0, 6), MAT.matRim); rail.rotation.z = Math.PI / 2; rail.position.set(-1.5, 1.9, -1.2); g.add(rail);
  const cols = [0x79c0a5, 0xf2f0ea, 0x2c4664, 0xf2a7b8, 0xf0c34e, 0xb5433a];
  cols.forEach((c, i) => {
    const cl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.66, 0.14), new THREE.MeshStandardMaterial({ color: c, roughness: 0.88 }));
    cl.position.set(-2.7 + i * 0.48, 1.52, -1.2); g.add(cl);
    const hk = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.012, 4, 8), MAT.matRim); hk.position.set(-2.7 + i * 0.48, 1.88, -1.2); g.add(hk);
  });
  // 展示模特两位
  for (let i = 0; i < 2; i++) {
    const mp = makePed(cols[i ? 4 : 2], { style: i ? 'hoodie' : 'jacket', seed: 6100 + i, pack: false, hair: i ? 'long' : 'short' });
    mp.position.set(1.0 + i * 1.1, 0.12, -0.9); mp.rotation.y = Math.PI + (i - 0.5) * 0.3; g.add(mp);
  }
  // 镜子 + 柜台
  const mirror = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.0, 0.08), new THREE.MeshStandardMaterial({ color: 0xcfe2ee, roughness: 0.08, metalness: 0.85 })); mirror.position.set(2.3, 1.3, -1.9); g.add(mirror);
  const mf = new THREE.Mesh(new THREE.BoxGeometry(1.26, 2.16, 0.06), MAT.matWoodPergola); mf.position.set(2.3, 1.3, -1.94); g.add(mf);
  const counter = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.9, 0.6), MAT.matDesk); counter.position.set(-2.2, 0.57, 1.1); counter.castShadow = true; g.add(counter);
  W.group.add(g);
  addOBB(x, z, 6.9, 4.5, ry);
  const ix = x + Math.sin(ry) * 2.7, iz = z + Math.cos(ry) * 2.7;
  W.interacts.push({ type: 'shop', x: ix, z: iz, r: 2.8, fy: 0, label: '进衣帽间挑衣服', short: '买衣服', icon: '👕' });
}
function propKiosk(x, z, ry) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry;
  const body = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.6, 2.2), new THREE.MeshStandardMaterial({ color: 0xf0ead8, roughness: 0.88 })); body.position.y = 1.3; body.castShadow = true; g.add(body);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.2, 2.7), new THREE.MeshStandardMaterial({ color: 0x2f6f8f, roughness: 0.7 })); roof.position.y = 2.72; roof.castShadow = true; g.add(roof);
  const win = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.1), new THREE.MeshStandardMaterial({ color: 0x9fc8dc, roughness: 0.2, emissive: 0xffe2a8, emissiveIntensity: 0.25 })); win.position.set(-0.4, 1.35, 1.11); g.add(win);
  const sign = makeSignMesh('校园便利店', '24H · 零食饮料', 2.2, 0.62, { bg: '#1d4a6a' }); sign.position.set(0, 2.36, 1.13); g.add(sign);
  // 门口两箱饮料
  for (let i = 0; i < 2; i++) { const crate = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.36, 0.4), new THREE.MeshStandardMaterial({ color: i ? 0xc23a2e : 0x2f8f5a, roughness: 0.7 })); crate.position.set(1.2 + i * 0.05, 0.18 + i * 0.36, 1.35); g.add(crate); }
  W.group.add(g);
  addOBB(x, z, 3.5, 2.4, ry);
  const ix = x + Math.sin(ry) * 1.9, iz = z + Math.cos(ry) * 1.9;
  W.interacts.push({ type: 'store', x: ix, z: iz, r: 2.7, fy: 0, label: '进便利店买点东西', short: '便利店', icon: '🏪' });
}

// ============================================================
// 校园突发事件 & 场景互动：阵雨 / 广场路演 / 寻物启事 / 社团招新 / 试吃 / 荧光夜跑
// ============================================================
function evCard(title, desc) {
  const el = $('evcard'); if (!el) return;
  $('ev-head').textContent = '校园快讯';
  $('ev-title').textContent = title;
  $('ev-desc').textContent = desc;
  el.classList.add('on');
}
function evClear() { const el = $('evcard'); if (el) el.classList.remove('on'); }
function evAdd(obj) { W.group.add(obj); S.ev.objs.push(obj); return obj; }
function evAddInteract(it) { it._ev = true; W.interacts.push(it); }
function evRemoveInteracts() { if (W) W.interacts = W.interacts.filter((i) => !i._ev); }
function dirHint(dx, dz) {
  const ns = dz < -0.38 ? '北' : dz > 0.38 ? '南' : '';
  const ew = dx < -0.38 ? '西' : dx > 0.38 ? '东' : '';
  return (ns + ew) || '附近';
}
// 懒创建雨滴 / 水洼
function ensureWeather() {
  if (W.rain) return;
  const N = isMobile ? 520 : 1150;
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(N * 6);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.LineBasicMaterial({ color: 0xd2e6f5, transparent: true, opacity: 0.58, depthWrite: false });
  const lines = new THREE.LineSegments(geo, mat);
  lines.frustumCulled = false; lines.visible = false; W.group.add(lines);
  const drops = [];
  for (let i = 0; i < N; i++) drops.push({ x: (Math.random() - 0.5) * 30, y: Math.random() * 20, z: (Math.random() - 0.5) * 30, s: 16 + Math.random() * 10 });
  W.rain = { lines, drops, N, pos, geo };
  // 水洼：沿路和广场边
  if (!MAT.puddle) MAT.puddle = new THREE.MeshStandardMaterial({ color: 0x9dbccf, transparent: true, opacity: 0.42, roughness: 0.06, metalness: 0.45, depthWrite: false });
  const cnt = isMobile ? 14 : 26;
  const pm = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 12).rotateX(-Math.PI / 2), MAT.puddle, cnt);
  const d = new THREE.Object3D(); const r = rng(hashStr(W.key) + 91);
  const segs = W.roads.filter((q) => Math.hypot(q.x2 - q.x1, q.z2 - q.z1) > 40);
  let placed = 0, guard = 0;
  while (placed < cnt && guard++ < 300 && segs.length) {
    const sg = segs[Math.floor(r() * segs.length)];
    const t = r(); const dx = sg.x2 - sg.x1, dz = sg.z2 - sg.z1, L = Math.hypot(dx, dz) || 1;
    const off = (r() - 0.5) * (sg.w * 0.8);
    const x = sg.x1 + dx * t + (-dz / L) * off, z = sg.z1 + dz * t + (dx / L) * off;
    if (insideBuilding(x, z)) continue;
    d.position.set(x, 0.075, z); d.rotation.set(0, r() * TAU, 0);
    const sc = 0.9 + r() * 1.9; d.scale.set(sc, 1, sc * (0.5 + r() * 0.4));
    d.updateMatrix(); pm.setMatrixAt(placed++, d.matrix);
  }
  pm.count = placed; pm.instanceMatrix.needsUpdate = true; pm.visible = false; W.group.add(pm);
  W.puddles = pm;
}
function startEvent(type) {
  if (!W || S.ev) return;
  S._lastEv = type;
  S.ev = { type, t: 0, total: 0, stage: 0, objs: [] };
  ensureWeather();
  const ev = S.ev;
  const plaza = W.geo.landmarks.find((l) => l.k === 'plaza');
  if (type === 'rain') {
    ev.total = 50 + Math.random() * 20;
    S.weatherDim = 1; applyClock();
    W.rain.lines.visible = true; W.puddles.visible = true; W._rain = true;
    if (W.groundMat) { W.groundMat.color.setHex(0xa9b4bc); W.groundMat.roughness = 0.55; }
    toast('要下雨了，路上的人都在小跑');
    evCard('阵雨', '雨点落下来了，路面湿滑，骑车开车慢一点');
  } else if (type === 'concert' && plaza) {
    ev.total = 80;
    const cx = plaza.x + 12, cz = plaza.z + 6;
    const cols = [0xd97a7a, 0x69b7d4, 0xb58cd9, 0xe0a458];
    // 音箱 + 立麦 + 三位同学
    for (const sx of [-1.8, 1.8]) {
      const sp = new THREE.Group();
      const bx = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.05, 0.6), MAT.matFrameDark); bx.position.y = 0.52; sp.add(bx);
      for (const yy of [0.32, 0.76]) {
        const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 12), new THREE.MeshStandardMaterial({ color: 0x3a3f45, roughness: 0.6 }));
        cone.rotation.x = Math.PI / 2; cone.position.set(0, yy, -0.31); sp.add(cone);
      }
      sp.position.set(cx + sx, 0, cz - 1.4); evAdd(sp);
    }
    ev.peds = [];
    for (let i = 0; i < 3; i++) {
      const ped = makePed(cols[i], { style: ['jacket', 'hoodie', 'tee'][i], pack: false, seed: 7100 + i, hair: ['long', 'short', 'cap'][i] });
      ped.position.set(cx - 1.5 + i * 1.5, 0, cz + (i === 0 ? 0 : 0.6));
      ped.rotation.y = Math.PI + (i - 1) * 0.3;
      if (i === 1) {
        const gu = new THREE.Group();
        const gb = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.42, 0.09), new THREE.MeshStandardMaterial({ color: 0xb5722e, roughness: 0.5 }));
        gb.position.set(0.26, 1.05, -0.2); gb.rotation.z = -0.5; gu.add(gb);
        const gn = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.62, 0.045), MAT.matFrameDark);
        gn.position.set(0.46, 1.32, -0.22); gn.rotation.z = -0.5; gu.add(gn);
        ped.add(gu);
      }
      evAdd(ped); ev.peds.push(ped);
    }
    // 围观的几位同学
    ev.specs = [];
    for (let i = 0; i < 4; i++) {
      const a = -0.6 + i * 0.42;
      const sp = makePed(cols[(i + 1) % 4], { style: 'tee', seed: 7200 + i, pack: i % 2 === 0 });
      sp.position.set(cx + Math.sin(a) * 4.4, 0, cz + Math.cos(a) * 4.4 + 0.2);
      sp.rotation.y = Math.atan2(-(cx - sp.position.x), -(cz - sp.position.z));
      evAdd(sp); ev.specs.push({ g: sp, phase: i * 1.4, emote: null, t: 0 });
    }
    // 飘着的音符
    const noteTex = canvasTex(64, 64, (g2, w, h) => {
      g2.clearRect(0, 0, w, h); g2.fillStyle = '#ffe6a8'; g2.font = 'bold 48px sans-serif'; g2.textAlign = 'center'; g2.textBaseline = 'middle'; g2.fillText('♪', w / 2, h / 2 + 2);
    });
    ev.notes = [];
    for (let i = 0; i < 4; i++) {
      const sm = new THREE.SpriteMaterial({ map: noteTex, transparent: true, depthWrite: false });
      const spr = new THREE.Sprite(sm); spr.scale.set(0.5, 0.5, 1);
      evAdd(spr); ev.notes.push({ spr, ph: i * 1.3 });
    }
    evAddInteract({ type: 'ev_concert', x: cx, z: cz + 3.2, r: 4.2, fy: 0, label: '围观鼓掌', short: '围观', icon: '🎸' });
    toast('广场那边有人弹唱，围了一圈人');
    evCard('广场路演', '博学广场有同学在弹唱，过去按 E 围观鼓掌');
  } else if (type === 'lost' && plaza) {
    ev.total = 110;
    // 失物掉在玩家附近的路边
    const segs = W.roads.filter((q) => Math.hypot(q.x2 - q.x1, q.z2 - q.z1) > 50);
    let px = P.x + 28, pz = P.z + 10;
    for (let t = 0; t < 20 && segs.length; t++) {
      const sg = segs[Math.floor(Math.random() * segs.length)];
      const tt = Math.random(), dx = sg.x2 - sg.x1, dz = sg.z2 - sg.z1, L = Math.hypot(dx, dz) || 1;
      const side = Math.random() < 0.5 ? 1 : -1, off = sg.w / 2 + 2.4;
      const x = sg.x1 + dx * tt + (-dz / L) * side * off, z = sg.z1 + dz * tt + (dx / L) * side * off;
      const d = Math.hypot(x - P.x, z - P.z);
      if (d > 16 && d < 130 && inRing(W.geo.outline[0], x, z) && !insideBuilding(x, z)) { px = x; pz = z; break; }
    }
    const card = new THREE.Group();
    const c1 = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.015, 0.13), new THREE.MeshStandardMaterial({ color: 0x2f6f9f, emissive: 0x1a3f66, emissiveIntensity: 0.7, roughness: 0.4 }));
    c1.position.y = 0.06; card.add(c1);
    const c2 = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.017, 0.07), new THREE.MeshStandardMaterial({ color: 0xe8e4d8, roughness: 0.6 }));
    c2.position.set(-0.04, 0.065, 0); card.add(c2);
    const pil = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 9, 8, 1, true), new THREE.MeshBasicMaterial({ color: 0x7fd8ff, transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false }));
    pil.position.y = 4.5; card.add(pil);
    card.position.set(px, 0, pz); evAdd(card);
    ev.x = px; ev.z = pz; ev.stage = 1; ev.owner = null;
    evAddInteract({ type: 'ev_lost', x: px, z: pz, r: 2.4, fy: 0, label: '捡起校园卡', short: '捡卡', icon: '🪪' });
    toast('广播：有人丢了校园卡，好像掉在你附近路边');
    evCard('寻物启事', '路边有张校园卡在发光，捡起来送回广场失主手里');
  } else if (type === 'club' && plaza) {
    ev.total = 80;
    const info = [['摄影社', 'PHOTO CLUB', '#1d4a6a'], ['街舞社', 'DANCE CREW', '#5a2a6a'], ['机器人社', 'ROBOTICS', '#1d4a3a']];
    ev.booths = [];
    for (let i = 0; i < 3; i++) {
      const a = 2.2 + i * 0.42;
      const bx = plaza.x + Math.cos(a) * 15, bz = plaza.z + Math.sin(a) * 15;
      const bg = new THREE.Group();
      const tb = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.76, 0.62), MAT.matDesk); tb.position.y = 0.38; tb.castShadow = true; bg.add(tb);
      const cloth = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.36, 0.04), new THREE.MeshStandardMaterial({ color: new THREE.Color(info[i][2]), roughness: 0.85 }));
      cloth.position.set(0, 0.58, -0.32); bg.add(cloth);
      const sign = makeSignMesh(info[i][0], info[i][1], 1.7, 0.62, { bg: info[i][2] });
      sign.position.set(0, 1.62, -0.1); bg.add(sign);
      for (const sx of [-1, 1]) { const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 6), MAT.pole); leg.position.set(sx * 0.78, 1.15, -0.1); bg.add(leg); }
      const ped = makePed([0x79c0a5, 0xd97a7a, 0x8ea9e8][i], { style: ['tee', 'hoodie', 'jacket'][i], seed: 7300 + i, pack: false });
      ped.position.set(0.9, 0, 0.55); ped.rotation.y = Math.PI; bg.add(ped);
      bg.position.set(bx, 0, bz); bg.rotation.y = Math.atan2(plaza.x - bx, plaza.z - bz);
      evAdd(bg);
      const c = Math.cos(bg.rotation.y), sn = Math.sin(bg.rotation.y);
      evAddInteract({ type: 'ev_club', x: bx - sn * 1.5, z: bz - c * 1.5, r: 2.6, fy: 0, label: info[i][0] + ' · 问问招新', short: '社团', icon: '🎪', club: info[i][0] });
    }
    toast('广场上支起了社团招新的摊子');
    evCard('社团招新', '三个社团在广场摆摊，过去看看有没有想加的');
  } else if (type === 'tasting') {
    const can = W.facilities.find((f) => f.kind === 'canteen');
    if (!can) { S.ev = null; return; }
    ev.total = 70;
    const tx = can.x + 6.5, tz = can.z + 4.5;
    const bg = new THREE.Group();
    const tb = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.8, 0.7), MAT.matCounter); tb.position.y = 0.4; bg.add(tb);
    const sign = makeSignMesh('新品试吃', '免费尝一口', 1.8, 0.62, { bg: '#8a3a1a' }); sign.position.set(0, 1.55, 0); bg.add(sign);
    for (let i = 0; i < 3; i++) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.05, 0.12, 8), i === 0 ? MAT.matWhite : i === 1 ? new THREE.MeshStandardMaterial({ color: 0xd8a24e, roughness: 0.6 }) : new THREE.MeshStandardMaterial({ color: 0xb5523c, roughness: 0.6 }));
      cup.position.set(-0.6 + i * 0.6, 0.86, 0.1); bg.add(cup);
    }
    const ped = makePed(0xd8c76b, { style: 'hoodie', seed: 7400, pack: false }); ped.position.set(1.2, 0, 0.4); ped.rotation.y = Math.PI; bg.add(ped);
    bg.position.set(tx, 0, tz); evAdd(bg);
    evAddInteract({ type: 'ev_tasting', x: tx, z: tz + 1.6, r: 2.8, fy: 0, label: '尝尝食堂新品', short: '试吃', icon: '🍜' });
    toast('食堂门口支起了新品试吃摊');
    evCard('新品试吃', '食堂门口有免费试吃，去尝尝新菜');
  } else if (type === 'nightrun') {
    const sp0 = W.sportsOcc && W.sportsOcc[0];
    if (!sp0) { S.ev = null; return; }
    ev.total = 90;
    const base = W.geo.landmarks.find((l) => l.k === 'sport');
    ev.sport = { x: base ? base.x : sp0.x, z: base ? base.z : sp0.z };
    ev.runners = [];
    const bandMat = new THREE.MeshStandardMaterial({ color: 0x9fffd0, emissive: 0x4fe0a0, emissiveIntensity: 1.6, roughness: 0.4 });
    for (let i = 0; i < 6; i++) {
      const ped = makePed([0x69b7d4, 0xd97a7a, 0xe0a458, 0xb58cd9, 0x79c0a5, 0xd8c76b][i], { style: 'tee', seed: 7500 + i, pack: false, pants: 0x22262c });
      for (const sx of [-1, 1]) {
        const band = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.02, 5, 10), bandMat);
        band.position.set(sx * 0.31, 1.05, 0); band.rotation.x = Math.PI / 2; ped.add(band);
      }
      evAdd(ped);
      ev.runners.push({ g: ped, ang: i / 6 * TAU, sp: 2.6 + i * 0.12, ph: i * 1.3 });
    }
    evAddInteract({ type: 'ev_run', x: ev.sport.x, z: ev.sport.z - 34, r: 5, fy: 0, label: '加入荧光夜跑', short: '夜跑', icon: '🏃' });
    toast('体育场那边亮起了一片荧光，夜跑开始了');
    evCard('荧光夜跑', '体育场有荧光夜跑，过去领个手环跟着跑');
  } else { S.ev = null; return; }
}
function endEvent(reason) {
  const ev = S.ev; if (!ev) return;
  for (const o of ev.objs) {
    if (o.parent) o.parent.remove(o);
    if (o.isSprite && o.material) { if (o.material.map && o.material.map !== _bballTex) o.material.map.dispose(); o.material.dispose(); }
  }
  if (ev.type === 'rain') {
    S.weatherDim = 0; applyClock();
    if (W.rain) W.rain.lines.visible = false;
    if (W.puddles) W.puddles.visible = false;
    W._rain = false;
    if (W.groundMat) { W.groundMat.color.setHex(0xffffff); W.groundMat.roughness = 1; }
    toast('雨停了，空气里一股泥土味');
  } else if (ev.type === 'concert') toast('路演唱完收摊了');
  else if (ev.type === 'nightrun') toast('夜跑的队伍慢慢散了');
  evRemoveInteracts();
  S.ev = null; evClear();
  S.evT = 42 + Math.random() * 28;
}
function startRandomEvent(force) {
  if (S.ev) return;
  const h = S.clock % 24;
  let pool = ['rain', 'concert', 'lost', 'club'];
  if ((h >= 10 && h < 13.5) || (h >= 16.5 && h < 19.5)) pool.push('tasting', 'tasting');
  if (S.night) pool.push('nightrun', 'nightrun');
  pool = pool.filter((x) => x !== S._lastEv);
  if (force && pool.indexOf(force) >= 0) { startEvent(force); return; }
  if (!pool.length) return;
  startEvent(pool[Math.floor(Math.random() * pool.length)]);
}
const SCENE_HINTS = {
  lake: '湖边风一吹挺凉快：按 E 可以喂鸭子，夜里湖心亭亮灯更好看',
  sport: '体育场：跑道边绿旗可以测百米冲刺，草地上有同学在遛弯',
  gate: '校门口：道闸会自动抬杆，门卫室亮着灯',
  canteen: '食堂按时间换菜单：早餐有豆皮，夜里只剩夜宵窗口'
};
function updateEvents(dt) {
  if (!W) return;
  // 场景初到提示
  if (!W._seen) W._seen = {};
  const px = P.x, pz = P.z;
  const plazaLm = W.geo.landmarks.find((l) => l.k === 'plaza');
  for (const lk of W.lakes) {
    if (!W._seen.lake && Math.hypot(px - lk.x, pz - lk.z) < lk.r + 14) { W._seen.lake = 1; toast(SCENE_HINTS.lake); }
  }
  for (const sp of (W.sportsOcc || [])) {
    if (!W._seen.sport && Math.abs(px - sp.x) < 72 && Math.abs(pz - sp.z) < 48) { W._seen.sport = 1; toast(SCENE_HINTS.sport); }
  }
  for (const f of W.facilities) {
    if (f.kind === 'canteen' && !W._seen.canteen && Math.hypot(px - f.x, pz - f.z) < 16) { W._seen.canteen = 1; toast(SCENE_HINTS.canteen); }
  }
  const ev = S.ev;
  if (!ev) {
    S.evT -= dt;
    if (S.evT <= 0) { S.evT = 999; startRandomEvent(); }
    return;
  }
  ev.t += dt;
  if (ev.type === 'rain') {
    const R = W.rain; if (R) {
      const camX = camera.position.x, camZ = camera.position.z;
      const pos = R.pos, dr = R.drops, slope = 0.22;
      for (let i = 0; i < R.N; i++) {
        const d = dr[i];
        d.y -= d.s * dt;
        if (d.y < 0) { d.y += 20; d.x = (Math.random() - 0.5) * 30; d.z = (Math.random() - 0.5) * 30; }
        const wx = camX + d.x, wz = camZ + d.z, o = i * 6;
        pos[o] = wx; pos[o + 1] = d.y; pos[o + 2] = wz;
        pos[o + 3] = wx - slope * 0.9; pos[o + 4] = d.y - 0.95; pos[o + 5] = wz;
      }
      R.geo.attributes.position.needsUpdate = true;
    }
    if (((ev.t * 2) | 0) % 8 === 0 && !ev._wet) { ev._wet = 1; }
  } else if (ev.type === 'concert') {
    for (let i = 0; i < ev.peds.length; i++) {
      const p = ev.peds[i];
      posePed(p, false, S.time * 2 + i * 1.7, dt, 'walk', i === 0 ? 'dance' : (i === 1 ? 'clap' : 'cheer'));
    }
    for (const sp of ev.specs) {
      sp.phase += dt * 1.4;
      if (sp.emote) { sp.t -= dt; if (sp.t <= 0) sp.emote = null; }
      if (!sp.emote && Math.random() < dt * 0.25) { sp.emote = 'clap'; sp.t = 1.4; }
      posePed(sp.g, false, sp.phase, dt, 'walk', sp.emote);
    }
    if (ev.notes) {
      const cx0 = plazaLm ? plazaLm.x + 12 : P.x, cz0 = plazaLm ? plazaLm.z + 6 : P.z;
      for (const n of ev.notes) {
        n.ph += dt;
        const c = (n.ph % 3.2) / 3.2;
        n.spr.position.set(cx0 + Math.sin(n.ph * 1.3 + c) * 1.4, 1.6 + c * 3.4, cz0 + 0.8 + Math.cos(n.ph + c) * 0.8);
        n.spr.material.opacity = Math.min(1, (1 - c) * 1.6);
        n.spr.scale.setScalar(0.42 + c * 0.35);
      }
    }
  } else if (ev.type === 'nightrun') {
    const sp = ev.sport;
    for (const r of ev.runners) {
      r.ang += dt * r.sp / 14;
      const a = r.ang;
      const rx = sp.x + Math.cos(a) * 56, rz = sp.z + Math.sin(a) * 33;
      r.g.position.set(rx, 0.05, rz);
      const nx = sp.x + Math.cos(a + 0.02) * 56, nz = sp.z + Math.sin(a + 0.02) * 33;
      r.g.rotation.y = Math.atan2(-(nx - rx), -(nz - rz));
      r.ph += dt * 10;
      posePed(r.g, true, r.ph, dt, 'walk');
    }
  } else if (ev.type === 'lost') {
    if (ev.stage === 1) {
      const dx = ev.x - px, dz = ev.z - pz, d = Math.hypot(dx, dz);
      if (d < 1.3) { /* 走近也自动捡：按下互动更稳 */ }
      if (((ev.t * 2) | 0) !== ev._lastSec) {
        ev._lastSec = (ev.t * 2) | 0;
        evCard('寻物启事', '校园卡在' + dirHint(dx, dz) + '方向 ' + Math.round(d) + ' 米处发光，走过去按 E 捡起来');
      }
    } else if (ev.stage === 2 && ev.owner) {
      const dx = ev.owner.position.x - px, dz = ev.owner.position.z - pz;
      if (((ev.t * 2) | 0) !== ev._lastSec) {
        ev._lastSec = (ev.t * 2) | 0;
        evCard('寻物启事', '把卡送回广场：失主在' + dirHint(dx, dz) + '方向 ' + Math.round(Math.hypot(dx, dz)) + ' 米');
      }
    }
  }
  if (ev.type === 'club') {
    for (const o of ev.objs) {
      // 摊主招呼路人：轻微挥手
      const kids = o.children || [];
      for (const c of kids) { if (c.userData && c.userData.body) { posePed(c, false, S.time * 1.6, dt, 'walk', null); } }
    }
  }
  // 倒计时与收尾
  if (ev.t >= ev.total) endEvent('timeout');
}
// 事件互动
function evConcertWatch() {
  const ev = S.ev; if (!ev) return;
  if (ev.watched) { toast('已经鼓过掌了，站着听会儿'); doEmote('wave'); return; }
  ev.watched = true;
  for (const sp of ev.specs || []) { sp.emote = 'clap'; sp.t = 2; }
  earn(8, '路演 · 围观鼓掌'); S.rep += 1; updateStats(); Snd.chime();
  toast('鼓掌鼓得手都红了，台上冲你点了点头 · +¥8 · 声望 +1');
  doEmote('clap');
}
function evLostPick() {
  const ev = S.ev; if (!ev || ev.stage !== 1) return;
  ev.stage = 2;
  if (ev.objs[0] && ev.objs[0].parent) ev.objs[0].parent.remove(ev.objs[0]);
  evRemoveInteracts();
  const plaza = W.geo.landmarks.find((l) => l.k === 'plaza');
  if (!plaza) return;
  const ox = plaza.x + 9, oz = plaza.z + 7;
  const owner = makePed(0x8ea9e8, { style: 'hoodie', seed: 7600, pack: true });
  owner.position.set(ox, 0, oz);
  owner.rotation.y = Math.atan2(-(plaza.x - ox), -(plaza.z - oz));
  owner.userData.body && posePed(owner, false, 0, 0.016, 'walk', 'wave');
  evAdd(owner); ev.owner = owner;
  evAddInteract({ type: 'ev_lost_ret', x: ox, z: oz, r: 2.8, fy: 0, label: '把校园卡还给失主', short: '还卡', icon: '🪪' });
  toast('捡到一张校园卡，失主在广场那边等着，送过去吧');
}
function evLostReturn() {
  const ev = S.ev; if (!ev || ev.stage !== 2) return;
  earn(30, '拾金不昧 · 归还校园卡'); S.rep += 2; updateStats(); Snd.stamp();
  toast('失主连声道谢 · +¥30 · 声望 +2');
  if (ev.owner) posePed(ev.owner, false, 0, 0.016, 'walk', 'cheer');
  endEvent('done');
}
function evClubJoin(club) {
  const ev = S.ev; if (!ev) return;
  if (ev.joined) { toast('已经报过名了'); return; }
  ev.joined = club;
  S.buff = Math.max(S.buff, 90); S.rep += 1; updateStats(); Snd.stamp();
  panel('社团招新', '已报名「' + club + '」· 声望 +1', '填了张表，学长说这周就有活动。\n身上莫名有劲，走路带风（加速 90 秒）。', [{ label: '成了', primary: true, act: closePanel }]);
  evRemoveInteracts();
}
function evTasting() {
  const ev = S.ev; if (!ev) return;
  if (ev.ate) { toast('已经尝过了，留着肚子吃正餐'); return; }
  ev.ate = 1;
  S.buff = Math.max(S.buff, 80); S.rep += 1; updateStats(); Snd.chime();
  toast('新菜是番茄牛腩，味道还不错 · 加速 80 秒 · 声望 +1');
}
function evRunJoin() {
  const ev = S.ev; if (!ev) return;
  if (ev.joined) { toast('手环已经戴上了，跟着队伍跑'); return; }
  ev.joined = 1;
  S.buff = Math.max(S.buff, 120); S.rep += 1; updateStats(); Snd.chime();
  toast('戴上荧光手环，跟着队伍跑了一圈 · 加速 120 秒 · 声望 +1');
}
function feedDucks() {
  W._cd = W._cd || {};
  if (W._cd.feed && S.time < W._cd.feed) { toast('鸭子刚吃饱，过会儿再喂'); return; }
  W._cd.feed = S.time + 140;
  S.buff = Math.max(S.buff, 45); S.rep += 1; updateStats(); Snd.chime();
  toast('撒了一把面包屑，鸭子扑棱着围过来 · 加速 45 秒 · 声望 +1');
}

// ---- 各楼功能点：自习 / 实验 / 取件 / 洗衣 / 训练 / 打印 / 咖啡 / 借书 / 参观 ----
function startTask(o) {
  if (S.classing) { toast('正在上课，专心听讲'); return; }
  if (S.task) { toast('手头还有事没做完'); return; }
  if (S.mode !== 'walk') { toast('先下来站稳'); return; }
  W._cd = W._cd || {};
  if (W._cd[o.key] && S.time < W._cd[o.key]) { toast(o.cdMsg || '刚忙过，过一会儿再来'); return; }
  S.task = { t: o.t, total: o.t, x: P.x, z: P.z, label: o.label, icon: o.icon, fy: o.fy || 0, onDone: o.onDone };
  Snd.chime(); toast(o.start);
}
function updateTask(dt) {
  if (!S.task) return;
  const k = S.task;
  if (S.mode !== 'walk' || Math.hypot(P.x - k.x, P.z - k.z) > 3.3 || Math.abs(P.feetY - k.fy) > 1.4) {
    const lb = k.label; S.task = null; Snd.door(); toast('走开了，' + lb + '没做完');
    return;
  }
  k.t -= dt;
  if (k.t <= 0) { const fn = k.onDone; S.task = null; fn(); }
}
function doStudy(it) {
  const def = it.def || (it.data && it.data.def), fy = it.fy || 0, key = 'study_' + def.name + '_' + Math.round(fy);
  startTask({ key, t: 6, label: '自习', icon: '📚', fy, start: '翻开书，安静看 6 秒，别走开', onDone: () => {
    W._cd = W._cd || {}; W._cd[key] = S.time + 90;
    S.review += 1;
    earn(8, '自习 · ' + def.name); S.rep += 1; updateStats(); Snd.stamp();
    toast('看进去一章，记了两页笔记 · +¥8 · 声望 +1 · 复习点 +1（共 ' + S.review + '）');
  } });
}
function doExperiment(it) {
  const def = it.def || (it.data && it.data.def), fy = it.fy || 0, key = 'exp_' + def.name + '_' + Math.round(fy);
  startTask({ key, t: 7, label: '实验', icon: '🧪', fy, start: '调好仪器，盯着反应 7 秒', onDone: () => {
    W._cd = W._cd || {}; W._cd[key] = S.time + 35;
    earn(6, '实验补贴'); updateStats(); Snd.chime();
    addResearch(16 + Math.floor(Math.random() * 10));
  } });
}
function doTrain(it) {
  const def = it.def || (it.data && it.data.def), fy = it.fy || 0, key = 'train_' + def.name;
  startTask({ key, t: 5, label: '训练', icon: '🏋️', fy, start: '咬牙练一组，坚持 5 秒', onDone: () => {
    W._cd = W._cd || {}; W._cd[key] = S.time + 80;
    earn(10, '器械训练'); S.rep += 1; updateStats(); Snd.stamp();
    toast('一组练完，胳膊有点酸 · +¥10 · 声望 +1');
  } });
}
function doTour(it) {
  const def = it.def || (it.data && it.data.def), key = 'tour_' + def.name;
  startTask({ key, t: 6, label: '参观', icon: '🏛️', fy: 0, start: '站定听讲解 6 秒', onDone: () => {
    W._cd = W._cd || {}; W._cd[key] = S.time + 120;
    earn(15, '参观 · ' + def.name); S.rep += 1; updateStats(); Snd.stamp();
    toast('听完一圈讲解，对校史多了几分了解 · +¥15 · 声望 +1');
  } });
}
function doParcel(it) {
  const def = it.def || (it.data && it.data.def), key = 'parcel_' + def.name;
  W._cd = W._cd || {};
  if (W._cd[key] && S.time < W._cd[key]) { toast('今天的包裹已经取过了'); return; }
  W._cd[key] = S.time + 480;
  S.buff = Math.max(S.buff, 70);
  earn(6, '取快递'); S.rep += 1; updateStats(); Snd.chime();
  toast('取到家里寄的包裹：一箱牛奶两包零食（加速 70 秒 · 声望 +1）');
}
function doLaundry() {
  W._cd = W._cd || {};
  if (W._cd.laundry && S.time < W._cd.laundry) { toast('衣服刚洗完，还没脏呢'); return; }
  if (!pay(3, '洗衣房 · 滚筒洗衣')) return;
  W._cd.laundry = S.time + 240;
  S.buff = Math.max(S.buff, 120);
  S.rep += 1; updateStats(); Snd.chime();
  toast('衣服洗好烘干了，换上一身清爽的（加速 120 秒 · 声望 +1）');
}
function doPrint() {
  W._cd = W._cd || {};
  if (W._cd.print && S.time < W._cd.print) { toast('资料刚打过，够用了'); return; }
  if (!pay(1, '自助打印')) return;
  W._cd.print = S.time + 30;
  S.rep += 1; updateStats(); Snd.chime();
  toast('打印好一份复习资料，花了 ¥1 · 声望 +1');
}
function doCoffee() {
  W._cd = W._cd || {};
  if (W._cd.coffee && S.time < W._cd.coffee) { toast('咖啡刚喝过，心跳还快着呢'); return; }
  if (!pay(5, '茶水间 · 美式咖啡')) return;
  W._cd.coffee = S.time + 90;
  S.buff = Math.max(S.buff, 90);
  toast('一杯美式下肚，困意全消（加速 90 秒）');
}
function doBorrow(it) {
  const def = it.def || (it.data && it.data.def), key = 'borrow_' + def.name;
  W._cd = W._cd || {};
  if (W._cd[key] && S.time < W._cd[key]) { toast('刚借过，先把手头这本看完'); return; }
  const books = ['《结构力学》', '《船舶原理》', '《材料科学基础》', '《平凡的世界》'];
  const pick = (b) => () => {
    closePanel();
    W._cd[key] = S.time + 480;
    S.buff = Math.max(S.buff, 90); S.rep += 1; updateStats(); Snd.chime();
    toast('借到 ' + b + '，坐在阅览区翻了几十页（加速 90 秒 · 声望 +1）');
  };
  panel('图书馆 · 借阅台', '刷校园卡免费借', '想借哪本？借完可以在阅览区坐下来看。', [
    { label: books[0], primary: true, act: pick(books[0]) },
    { label: books[1], primary: true, act: pick(books[1]) },
    { label: books[2], primary: true, act: pick(books[2]) },
    { label: '随便看看', act: closePanel }
  ]);
}
function buyDrink() {
  if (!pay(4, '售货机 · 冰红茶')) return;
  S.buff = Math.max(S.buff, 45); updateStats();
  toast('一瓶冰红茶下去，跑起来带风（45 秒）');
}
function buyFood(it) {
  if (!pay(8, '小吃摊 · ' + (it.data.name || '小吃'))) return;
  S.buff = Math.max(S.buff, 70);
  toast((it.data.name || '小吃') + '到手，吃饱跑得快（70 秒）');
}
function readBoard() {
  panel('校园活动中心', '', (BOARD_TEXT[S.campusKey] || BOARD_TEXT.nanhu) + '\n\n这里能报名：校园定向赛、校园跑、体质测试、运动会，以及学科竞赛、创新创业大赛。',
    [{ label: '竞赛报名', primary: true, act: () => { closePanel(); openCompPanel(); } },
     { label: '校园定向赛', primary: true, act: () => { closePanel(); startOrient(); } },
     { label: '校园跑', primary: true, act: () => { closePanel(); openJogPanel(); } },
     { label: '体质测试', primary: true, act: () => { closePanel(); openFitnessPanel(); } },
     { label: '运动会', primary: true, act: () => { closePanel(); openMeetPanel(); } },
     { label: '看完了', act: closePanel }]);
}
function teleportTo(d) {
  $('fade').classList.add('on');
  setTimeout(() => {
    if (S.mode === 'drive') leaveCarToGround();
    if (S.mode === 'bike') endBike();
    if (S.mode === 'ebike') endEbike();
    S.mode = 'walk'; S.sitting = null;
    P.feetY = 0; P.jumpY = 0; P.vy = 0; P.bob = 0;
    const f = resolveCircle(d.x, d.z, 0.6, 0);
    P.x = clampWorld(f[0], true); P.z = clampWorld(f[1], false);
    P.feetY = Math.max(0, terrainY(P.x, P.z));
    P.yaw = Math.atan2(-(W.cx - P.x), -(W.cz - P.z));
    $('fade').classList.remove('on');
    toast('校车到站：' + d.n);
  }, 240);
}
function openBusPanel() {
  const dests = [];
  for (const lm of W.geo.landmarks) {
    if (lm.k === 'plaza') continue;
    let x = lm.x, z = lm.z;
    if (lm.k === 'lake') x = lm.x + (lm.r || 60) + 6;
    else if (lm.k === 'sport') z = lm.z - 57;
    else if (lm.k === 'building') { const def = W.buildings.find((b) => b.name === lm.n); if (def) { x = def.doorX; z = def.doorZ; } }
    dests.push({ n: lm.n, x, z });
  }
  for (const def of W.buildings) if ((def.kind === 'hall' || def.kind === 'library') && !dests.some((d) => d.n === def.name)) dests.push({ n: def.name, x: def.doorX, z: def.doorZ });
  const can = W.facilities.find((f) => f.kind === 'canteen');
  if (can) dests.push({ n: '学生食堂', x: can.x + 6, z: can.z + 6 });
  // 再补几栋教学楼，走近路的优先
  W.buildings.filter((b) => b.kind === 'study' && b.fromSpot).slice(0, 5).forEach((b) => { if (dests.length < 12) dests.push({ n: b.name, x: b.doorX, z: b.doorZ }); });
  const btns = dests.slice(0, 8).map((d) => ({ label: d.n, primary: true, act: () => { closePanel(); teleportTo(d); } }));
  btns.push({ label: '算了，走走', act: closePanel });
  panel('校车站', '刷校园卡 · 免费 · 去远的地方别硬走', '校车去哪一站？', btns);
}
function execInteract(it) {
  switch (it.type) {
    case 'sit': startSit(it.data); break;
    case 'talk': openPedPanel(it.data); break;
    case 'bike': startBike(it.data); break;
    case 'ebike': startEbike(it.data); break;
    case 'pullup': doPullup(); break;
    case 'charger': showCharger(it); break;
    case 'canteen': openCanteenPanel(); break;
    case 'sleep': startSleep(); break;
    case 'run': startRun(); break;
    case 'pingpong': openPingpongPanel(it.data || it); break;
    case 'hoop': openBallPanel(it); break;
    case 'class': attendClass(it); break;
    case 'study': doStudy(it); break;
    case 'experiment': doExperiment(it); break;
    case 'train': doTrain(it); break;
    case 'tour': doTour(it); break;
    case 'parcel': doParcel(it); break;
    case 'laundry': doLaundry(); break;
    case 'print': doPrint(); break;
    case 'coffee': doCoffee(); break;
    case 'borrow': doBorrow(it); break;
    case 'ev_concert': evConcertWatch(); break;
    case 'ev_lost': evLostPick(); break;
    case 'ev_lost_ret': evLostReturn(); break;
    case 'ev_club': closePanel(); evClubJoin((it.data && it.data.club) || it.club || '社团'); break;
    case 'ev_tasting': evTasting(); break;
    case 'ev_run': evRunJoin(); break;
    case 'lake': feedDucks(); break;
    case 'shop': openShopPanel('cloth'); break;
    case 'store': openShopPanel('item'); break;
    case 'romance': openRomancePanel(); break;
    case 'exam': openExamPanel((it.data && it.data.def) || it.def); break;
    case 'fuel': openFuelPanel(); break;
    case 'vending': buyDrink(); break;
    case 'food': buyFood(it); break;
    case 'board': readBoard(); break;
    case 'bus': openBusPanel(); break;
    case 'market': openMarketPanel(); break;
    case 'snack': openSnackPanel(); break;
    case 'restaurant': openRestaurantPanel(); break;
    case 'fitness': openFitnessPanel(); break;
    case 'jog': openJogPanel(); break;
    case 'meet': openMeetPanel(); break;
    case 'pool': openPoolPanel(); break;
    case 'badminton': openBadmintonPanel(); break;
    case 'college': openCollegePanel((it.data && it.data.def) || it.def); break;
    case 'elevator': openElevatorPanel((it.data && it.data.def) || it.def); break;
    case 'pano': openPano(it.panoId || (it.data && (it.data.panoId || it.data.id))); break;
  }
}

function doInteract() {
  if (!S.running || !W) return;
  if (S.bball) { bballPress(); return; }
  if (S.ppg) { ppgPress(); return; }
  if (S.mode === 'drive') {
    if (W.fuelStation && car && Math.hypot(car.x - W.fuelStation.x, car.z - W.fuelStation.z) < 12) { openFuelPanel(); return; }
    leaveCarToGround(); toast('下车了'); return;
  }
  if (S.mode === 'bike') { endBike(); return; }
  if (S.mode === 'ebike') { endEbike(); return; }
  if (S.mode === 'sit') { standUp(); return; }
  if (S.mode === 'swim') { toast('在水里呢，先游回岸边'); return; }
  const it = pickInteract();
  if (it) { execInteract(it); return; }
  const c = findNearCar();
  if (c) { enterCar(c); return; }
  const rp = nearRemote();
  if (rp) { highFive(rp); return; }
  toast('附近没什么可互动的');
}

// ---------- 车辆 / 通缉 ----------
function findNearCar() {
  if (!W) return null;
  let best = null, bd = 5.0;
  W.parked.forEach((c, i) => {
    const d = Math.hypot(P.x - c.x, P.z - c.z);
    if (d < bd) { bd = d; best = { src: 'parked', i, x: c.x, z: c.z, ang: c.ang, g: c.g, color: c.color, wheels: c.wheels, type: c.type, fuel: c.fuel }; }
  });
  W.npcs.forEach((n, i) => {
    const d = Math.hypot(P.x - n.x, P.z - n.z);
    if (d < bd) { bd = d; best = { src: 'npc', i, x: n.x, z: n.z, ang: n.ang, g: n.g, color: n.color, wheels: n.wheels, type: n.type }; }
  });
  return best;
}
function enterCar(c) {
  if (c.src === 'npc') { W.npcs.splice(c.i, 1); addWanted(1, '抢了辆车'); }
  else W.parked.splice(c.i, 1);
  const vtype = c.type || 'sedan';
  car = { g: c.g, x: c.x, z: c.z, ang: c.ang, speed: 0, steer: 0, lookYaw: 0, pitch: 0, roll: 0, color: c.color, wheels: c.wheels, type: vtype, cfg: VEH_TYPES[vtype] || VEH_TYPES.sedan, tl: (c.g.userData && c.g.userData.tailMat) || null, fuel: c.fuel != null ? c.fuel : (c.src === 'npc' ? 35 + Math.round(Math.random() * 30) : 70) };
  c.g.visible = false;
  S.mode = 'drive';
  hood.visible = true; hood.material.color.setHex(c.color);
  { const cf = car.cfg; hood.position.y = -0.46 + ((cf && cf.wy ? cf.wy : 0.37) - 0.37) * 0.9; hood.position.z = -1.25 - ((cf && cf.len ? cf.len : 4.4) - 4.4) * 0.16; }
  document.body.classList.add('drive');
  P.pitch = 0; P.feetY = 0;
  $('prompt').classList.remove('on');
  toast('踩油门走 · 油量 ' + Math.round(car.fuel) + '%（没油了靠边停，找加油站）');
}
function leaveCarToGround() {
  if (!car) return;
  const rx = Math.cos(car.ang), rz = -Math.sin(car.ang);
  const f = resolveCircle(car.x - rx * 2.0, car.z - rz * 2.0, 0.5, 0);
  P.x = f[0]; P.z = f[1]; P.yaw = car.ang; P.pitch = 0; P.feetY = 0;
  car.g.position.set(car.x, terrainY(car.x, car.z), car.z); car.g.rotation.order = 'YXZ'; car.g.rotation.set(0, car.ang, 0);
  if (car.tl) car.tl.emissiveIntensity = 0.75;
  car.g.visible = true;
  W.parked.push({ g: car.g, x: car.x, z: car.z, ang: car.ang, color: car.color, wheels: car.wheels, type: car.type || 'sedan', fuel: car.fuel });
  car = null; S.mode = 'walk';
  hood.visible = false; document.body.classList.remove('drive');
}
function updateWantedHud() {
  const el = $('wanted');
  el.querySelectorAll('.star').forEach((s, i) => s.classList.toggle('lit', i < S.wanted));
  el.classList.toggle('on', S.wanted > 0);
}
function addWanted(n, msg) {
  S.wanted = clamp(S.wanted + n, 0, 5);
  S.wantedT = 26 + S.wanted * 9;
  updateWantedHud();
  toast((msg ? msg + '，' : '') + '通缉 ' + S.wanted + ' 星');
}
function spawnCop() {
  const segs = W.roads.filter((r) => Math.hypot(r.x2 - r.x1, r.z2 - r.z1) > 60);
  if (!segs.length) return;
  const px = S.mode === 'drive' && car ? car.x : P.x, pz = S.mode === 'drive' && car ? car.z : P.z;
  let x = 0, z = 0;
  for (let t = 0; t < 20; t++) {
    const seg = segs[Math.floor(Math.random() * segs.length)];
    const k = Math.random();
    x = seg.x1 + (seg.x2 - seg.x1) * k; z = seg.z1 + (seg.z2 - seg.z1) * k;
    if (Math.hypot(x - px, z - pz) > 55) break;
  }
  const g = makeCar(0xe8ecef, true);
  g.position.set(x, 0, z);
  W.group.add(g);
  W.cops.push({ g, x, z, ang: Math.atan2(-(px - x), -(pz - z)), speed: 0, wheels: g.userData.wheels });
}
function clearCops() {
  for (const c of W.cops) W.group.remove(c.g);
  W.cops.length = 0;
}
function arrested() {
  const fine = Math.min(S.money, 60 + S.wanted * 40);
  S.money -= fine; addLedger('支出', '罚款', -fine); updateStats();
  S.wanted = 0; S.wantedT = 0; S.caught = 0;
  clearCops(); updateWantedHud();
  if (S.mode === 'drive') leaveCarToGround();
  if (S.mode === 'bike') endBike();
  if (S.mode === 'ebike') endEbike();
  panel('被逮住了', '罚款 ¥' + fine, '以后开车看着点人。', [{ label: '认了', primary: true, act: closePanel }]);
}

// ---------- 任务 ----------
function currentTarget() {
  if (!S.msn) return null;
  if (S.msn.type === 'race') return S.msn.pts[S.msn.idx];
  if (S.msn.type === 'deliver' && S.msn.stage === 0) return S.msn.pickup;
  return S.msn.target;
}
function moveBeam() {
  if (!W || !W.beam) return;
  const t = currentTarget();
  if (!t) { W.beam.visible = false; return; }
  W.beam.visible = true;
  W.beam.position.set(t.x, t.kind === 'swim' ? WATER_Y : (t.minY ? t.minY : 0), t.z);
}
function setMissionCard(type, title, desc) {
  $('m-type').textContent = type;
  $('m-title').textContent = title;
  $('m-desc').textContent = desc;
  $('m-bar').style.width = '0%';
}
function arriveRadius(t) {
  if (t.kind === 'enter' || t.kind === 'upstairs') return 5.8;
  return t.r || (S.mode === 'drive' ? 13 : 9.5);
}
function newMission() {
  if (!W || !W.pool.length) return;
  const px = S.mode === 'drive' && car ? car.x : P.x, pz = S.mode === 'drive' && car ? car.z : P.z;
  const pickFar = (avoid) => {
    let best = W.pool[0];
    for (let t = 0; t < 12; t++) {
      const c = W.pool[Math.floor(Math.random() * W.pool.length)];
      best = c;
      if (avoid && c === avoid) continue;
      if (Math.hypot(c.x - px, c.z - pz) > 55) break;
    }
    return best;
  };
  const upList = W.pool.filter((p) => p.kind === 'upstairs');
  const roll = Math.random();
  if (roll < 0.24 && W.pool.length >= 2) {
    const pts = shuffle(W.pool.filter((p) => p.kind !== 'upstairs' && p.kind !== 'swim').slice()).slice(0, Math.min(4, W.pool.length));
    while (pts.length < 4) pts.push(W.pool[pts.length % W.pool.length]);
    const reward = 180 + pts.length * 30;
    S.msn = { type: 'race', pts, idx: 0, left: 120, reward, target: pts[pts.length - 1] };
    setMissionCard('委托 · 校园竞速', '连跑 4 个点，限时 120 秒', '按导航依次开到金圈里。第一站：' + pts[0].n + '。报酬 ¥' + reward);
    S._lastSec = -1;
  } else if (roll < 0.4 && upList.length) {
    const target = upList[Math.floor(Math.random() * upList.length)];
    const dist = Math.hypot(target.x - px, target.z - pz);
    const reward = Math.round(55 + dist * 0.22);
    S.msn = { type: 'visit', target, reward };
    setMissionCard('委托 · 上二楼', '去「' + target.n + '」', '进门后顺着楼梯上二楼，走进发光的圈。报酬 ¥' + reward);
  } else if (roll < 0.7) {
    const target = pickFar();
    let pickup = pickFar(target);
    if (pickup === target) pickup = W.pool.find((p) => p !== target) || target;
    const dist = Math.hypot(target.x - px, target.z - pz) + Math.hypot(pickup.x - px, pickup.z - pz);
    const reward = Math.round(50 + dist * 0.35);
    S.msn = { type: 'deliver', target, pickup, stage: 0, reward, left: 150 };
    setMissionCard('委托 · 取件送到', '先去「' + pickup.n + '」取件', '取完送到「' + target.n + '」，限时 150 秒。报酬 ¥' + reward);
    S._lastSec = -1;
  } else {
    const target = pickFar();
    const dist = Math.hypot(target.x - px, target.z - pz);
    const reward = Math.round(45 + dist * 0.3);
    S.msn = { type: 'visit', target, reward };
    if (target.kind === 'enter') setMissionCard('委托 · 进楼看看', '进「' + target.n + '」里面', '走到楼门口，门会自己开。进去找到发光的标记。报酬 ¥' + reward);
    else if (target.kind === 'swim') setMissionCard('委托 · 下湖游泳', target.n, '从岸边下水，游到湖心的金圈里（WASD 游动，Shift 快游）。报酬 ¥' + reward);
    else setMissionCard('委托 · 去看看', '去「' + target.n + '」', '走到发光的地方就算到。报酬 ¥' + reward);
  }
  $('mission').classList.add('on');
  $('navtop').classList.remove('hide');
  moveBeam();
  const m = S.msn;
  toast('新委托：' + (m.type === 'race' ? '校园竞速 ' + m.pts.length + ' 个点' : m.type === 'deliver' ? '取件送到 ' + m.target.n : (m.target.kind === 'upstairs' ? '上 ' + m.target.n : m.target.kind === 'enter' ? '进 ' + m.target.n : '去 ' + m.target.n)));
}
function completeMission() {
  const m = S.msn;
  if (m.contest) {
    S.awards.push(m.name || '校园定向赛');
    earn(m.reward, '竞赛 · ' + (m.name || '校园定向赛')); S.rep += 3; S.done += 1; updateStats(); Snd.stamp();
    S.msn = null; $('mission').classList.remove('on'); $('navtop').classList.add('hide');
    if (W.beam) W.beam.visible = false;
    panel('定向赛完成', '奖状「' + (m.name || '校园定向赛') + '」· 奖励 +¥' + m.reward + ' · 声望 +3', '四个点全跑完，奖状已经放进背包。\n奖状累计 ' + S.awards.length + ' 张。', [{ label: '收下', primary: true, act: closePanel }]);
    return;
  }
  earn(m.reward, '任务 · ' + (m.type === 'race' ? '校园竞速' : m.target.n));
  S.rep += 1; S.done += 1;
  updateStats();
  Snd.chime();
  S.msn = null;
  $('mission').classList.remove('on');
  $('navtop').classList.add('hide');
  if (W.beam) W.beam.visible = false;
  const title = m.type === 'race' ? '竞速完成' : '到了 · ' + m.target.n;
  panel(title, '收入 +¥' + m.reward, m.type === 'race' ? '四个点全跑完，车技可以。' : '钱到账，声望也涨了。想接着跑就再接一单。', [
    { label: '再接一单', primary: true, act: () => { closePanel(); newMission(); } },
    { label: '先歇会', act: closePanel }
  ]);
}
function failMission() {
  S.msn = null;
  $('mission').classList.remove('on');
  $('navtop').classList.add('hide');
  if (W.beam) W.beam.visible = false;
  panel('超时了', '', '这单让给别人了，再接一个吧。', [
    { label: '再来一单', primary: true, act: () => { closePanel(); newMission(); } },
    { label: '算了', act: closePanel }
  ]);
}
function updateMission(dt) {
  if (!S.msn) return;
  const t = currentTarget();
  const px = S.mode === 'drive' && car ? car.x : P.x, pz = S.mode === 'drive' && car ? car.z : P.z;
  const d = Math.hypot(px - t.x, pz - t.z);
  let heightOk = true;
  if (t.minY != null) heightOk = S.mode !== 'drive' && P.feetY >= t.minY;
  if (t.kind === 'swim') heightOk = S.mode === 'swim';
  if (S.msn.type === 'deliver' || S.msn.type === 'race') {
    S.msn.left -= dt;
    if (S.msn.left <= 0) { failMission(); return; }
    const sec = Math.ceil(S.msn.left);
    if (sec !== S._lastSec) {
      S._lastSec = sec;
      const total = S.msn.type === 'race' ? 120 : 150;
      $('m-bar').style.width = clamp(100 - (S.msn.left / total) * 100, 0, 100) + '%';
      if (S.msn.type === 'deliver') {
        $('m-desc').textContent = (S.msn.stage === 0 ? '先去「' + S.msn.pickup.n + '」取件，' : '送到「' + S.msn.target.n + '」，') + '还剩 ' + sec + ' 秒。报酬 ¥' + S.msn.reward;
      } else {
        $('m-desc').textContent = '第 ' + (S.msn.idx + 1) + '/' + S.msn.pts.length + ' 个点，还剩 ' + sec + ' 秒。报酬 ¥' + S.msn.reward;
      }
    }
  }
  if (d < arriveRadius(t) && heightOk) {
    if (S.msn.type === 'race') {
      S.msn.idx++;
      if (S.msn.idx >= S.msn.pts.length) { completeMission(); return; }
      const nx = S.msn.pts[S.msn.idx];
      setMissionCard('委托 · 校园竞速', '第 ' + (S.msn.idx + 1) + '/' + S.msn.pts.length + ' 个点：' + nx.n, '还剩 ' + Math.round(S.msn.left) + ' 秒。报酬 ¥' + S.msn.reward);
      S._lastSec = -1;
      moveBeam();
      Snd.stamp();
      toast('到点！下一个：' + nx.n);
    } else if (S.msn.type === 'deliver' && S.msn.stage === 0) {
      S.msn.stage = 1;
      setMissionCard('委托 · 送件中', '送到「' + S.msn.target.n + '」', '还剩 ' + Math.round(S.msn.left) + ' 秒，开快点。报酬 ¥' + S.msn.reward);
      S._lastSec = -1;
      moveBeam();
      Snd.stamp();
      toast('拿到件了，送去 ' + S.msn.target.n);
    } else completeMission();
  }
}

function updatePickups(dt) {
  if (!W) return;
  const px = S.mode === 'drive' && car ? car.x : P.x, pz = S.mode === 'drive' && car ? car.z : P.z;
  for (const s of W.stamps) {
    if (s.got) continue;
    s.star.rotation.y += dt * 1.6;
    s.star.position.y = 3.2 + Math.sin(S.time * 2 + s.x) * 0.35;
    s.ring.rotation.z += dt * 0.6;
    if (Math.hypot(px - s.x, pz - s.z) < 5.2) {
      s.got = true;
      W.group.remove(s.g);
      earn(40, '打卡 · ' + s.n); S.rep += 1; S.stamps += 1;
      updateStats(); Snd.stamp();
      toast('打卡「' + s.n + '」 收入 +¥40');
    }
  }
  for (const c of W.coins) {
    if (c.got) continue;
    c.m.rotation.y += dt * 3;
    c.m.position.y = 1.05 + Math.sin(S.time * 3 + c.x) * 0.16;
    if (Math.hypot(px - c.x, pz - c.z) < 3.2) {
      c.got = true;
      W.group.remove(c.g);
      earn(10, '捡到硬币'); S.coins += 1;
      updateStats(); Snd.coin();
      toast('捡到硬币 +¥10');
    }
  }
}

// ---------- 小地图 / 大地图 ----------
function drawMapOverlay(ctx, size) {
  const m = size / W.span;
  const toPx = (x, z) => [(x - W.minX) * m, (z - W.minZ) * m];
  for (const lm of W.geo.landmarks) {
    const q = toPx(lm.x, lm.z);
    ctx.fillStyle = lm.k === 'plaza' ? '#ffd77a' : lm.k === 'lake' ? '#7fd0e8' : lm.k === 'sport' ? '#f0a07a' : '#9fd8b0';
    ctx.beginPath(); ctx.arc(q[0], q[1], size * 0.013 + 2, 0, TAU); ctx.fill();
  }
  if (S.msn) {
    const t = currentTarget();
    const q = toPx(t.x, t.z);
    ctx.strokeStyle = '#ffd77a'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(q[0], q[1], size * 0.022 + Math.sin(S.time * 5) * 3, 0, TAU); ctx.stroke();
  }
  if (W.stamps) for (const s of W.stamps) {
    if (s.got) continue;
    const q = toPx(s.x, s.z);
    const r = size * 0.011 + 2;
    ctx.save(); ctx.translate(q[0], q[1]); ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#8fe0ff'; ctx.fillRect(-r, -r, r * 2, r * 2);
    ctx.restore();
  }
  if (W.coins) for (const c of W.coins) {
    if (c.got) continue;
    const q = toPx(c.x, c.z);
    ctx.fillStyle = '#ffd35a';
    ctx.beginPath(); ctx.arc(q[0], q[1], size * 0.006 + 1.5, 0, TAU); ctx.fill();
  }
  // 联机同学
  for (const r of Net.remotes.values()) {
    const q = toPx(r.av.g.position.x, r.av.g.position.z);
    ctx.fillStyle = r.skin || '#8fd0b0';
    ctx.strokeStyle = '#0d1620'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(q[0], q[1], size * 0.011 + 2.5, 0, TAU); ctx.fill(); ctx.stroke();
  }
  for (const c of W.cops) {
    const q = toPx(c.x, c.z);
    ctx.fillStyle = '#6ea8ff';
    ctx.beginPath(); ctx.arc(q[0], q[1], size * 0.012 + 3, 0, TAU); ctx.fill();
  }
  const px = S.mode === 'drive' && car ? car.x : P.x, pz = S.mode === 'drive' && car ? car.z : P.z;
  const q = toPx(px, pz);
  const k = size / 360;
  ctx.save(); ctx.translate(q[0], q[1]); ctx.rotate(-viewYaw());
  ctx.fillStyle = '#fff'; ctx.strokeStyle = '#101a24'; ctx.lineWidth = 2 * k;
  ctx.beginPath(); ctx.moveTo(0, -12 * k); ctx.lineTo(8 * k, 9 * k); ctx.lineTo(0, 4 * k); ctx.lineTo(-8 * k, 9 * k); ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.restore();
}
function drawMinimap() {
  const cv = $('minimap'), ctx = cv.getContext('2d'), size = cv.width;
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.beginPath(); ctx.arc(size / 2, size / 2, size / 2 - 2, 0, TAU); ctx.clip();
  ctx.fillStyle = '#41553c'; ctx.fillRect(0, 0, size, size);
  if (W.mapBase) ctx.drawImage(W.mapBase, 0, 0, size, size);
  drawMapOverlay(ctx, size);
  ctx.restore();
}
function drawBigMap() {
  const cv = $('bigmap-canvas'), ctx = cv.getContext('2d'), size = cv.width;
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#41553c'; ctx.fillRect(0, 0, size, size);
  if (W.mapBase) ctx.drawImage(W.mapBase, 0, 0, size, size);
  drawMapOverlay(ctx, size);
  const m = size / W.span;
  ctx.font = 'bold 22px "PingFang SC","Microsoft YaHei",sans-serif';
  ctx.textAlign = 'center';
  for (const lm of W.geo.landmarks) {
    const x = (lm.x - W.minX) * m, y = (lm.z - W.minZ) * m;
    ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(10,18,26,.85)';
    ctx.strokeText(lm.n, x, y - 18);
    ctx.fillStyle = '#f6f1e6'; ctx.fillText(lm.n, x, y - 18);
  }
}
function toggleBigMap(force) {
  const el = $('bigmap');
  const on = force !== undefined ? force : !el.classList.contains('on');
  if (on && document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) {} }
  el.classList.toggle('on', on);
  if (on && W) drawBigMap();
  if (on) { const bc = $('bm-close'); if (bc) { try { bc.focus({ preventScroll: true }); } catch (e) {} } }
}
function updateNav() {
  if (!S.msn) return;
  const t = currentTarget();
  const px = S.mode === 'drive' && car ? car.x : P.x, pz = S.mode === 'drive' && car ? car.z : P.z;
  const dx = t.x - px, dz = t.z - pz;
  const d = Math.hypot(dx, dz);
  $('nav-dist').textContent = d > 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d) + ' m';
  $('nav-text').textContent = t.n;
  const want = Math.atan2(-dx, -dz);
  const diff = normAng(want - viewYaw());
  $('nav-arrow').style.transform = 'rotate(' + (-diff) + 'rad)';
}

// ============================================================
// 输入 / 移动 / 门 / NPC / 警察 / 联机 / 主循环
// ============================================================
// ============================================================
// v11：校园生活扩展 —— 小吃街 / 超市 / 小馆 / 游泳馆 / 室内球馆 / 体测 / 校园跑 / 运动会 / 学院 / 电梯 / 室内装饰
// ============================================================
const V11_COLLEGES = [
  { name: '计算机与人工智能学院', short: '计算机学院', motto: '把代码写进现实', majors: '计算机科学与技术、软件工程、人工智能、信息安全', desc: '楼里机房多，晚上十点还有人在调模型。学院每年办程序设计竞赛和 AI 应用赛。', color: 0x4f6f9a },
  { name: '材料科学与工程学院', short: '材料学院', motto: '从一粒砂到一块钢', majors: '材料科学与工程、高分子材料、无机非金属材料', desc: '实验室里有烧结炉、电镜和一大堆编号试样。材料学科是学校的王牌之一。', color: 0x8a6a3a },
  { name: '交通与物流工程学院', short: '交通学院', motto: '路通四海', majors: '交通运输、交通工程、物流管理', desc: '和长江航运、智能交通打交道，实训室里摆着航标和船模。', color: 0x3a7a7a },
  { name: '机电工程学院', short: '机电学院', motto: '齿轮咬合，想法落地', majors: '机械设计制造、车辆工程、自动化、工业工程', desc: '金工实习、履带车、机器人队都在这栋楼里出没。', color: 0x7a5a8a },
  { name: '管理学院', short: '管理学院', motto: '算清每一笔账', majors: '工商管理、会计学、财务管理、信息管理与信息系统', desc: '案例教室经常开到很晚，商业计划书改了一版又一版。', color: 0x4a7a5a },
  { name: '资源与环境工程学院', short: '资环学院', motto: '守好一江碧水', majors: '环境工程、采矿工程、安全工程、地理信息科学', desc: '水质采样、矿样分析、无人机测绘，长江边的课题不少。', color: 0x5a7a6a },
  { name: '土木工程与建筑学院', short: '土建学院', motto: '把楼立稳', majors: '土木工程、建筑学、城市地下空间工程', desc: '制图室里长桌一字排开，模型室里都是桥和楼。', color: 0x8a7458 },
  { name: '航运学院', short: '航运学院', motto: '向海图强', majors: '航海技术、轮机工程、海事管理', desc: '有模拟驾驶台和罗经，训练时要穿制服列队。', color: 0x3a5f8a }
];

function v11Mat(key, opts) {
  MAT[key] = MAT[key] || new THREE.MeshStandardMaterial(opts);
  return MAT[key];
}

// ================= v13：对照 720yun 实景的校园细节（飞马喷泉、心至楼、桂竹园、陶瓷公园、天象馆…） =================
function buildV13(geo, rand) {
  if (!W || W._v13) return;
  W._v13 = true;
  W.v13Spots = {};
  const key = geo.key;
  const outline = geo.outline[0];
  const plaza = geo.landmarks.find((l) => l.k === 'plaza') || { x: 0, z: 0 };
  const px = plaza.x, pz = plaza.z;
  const V = {
    silver: v11Mat('v13Silver', { color: 0xdfe5ea, roughness: 0.24, metalness: 0.8 }),
    white: v11Mat('v13White', { color: 0xf8f7f3, roughness: 0.56 }),
    stone: v11Mat('v13Stone', { color: 0xa9a49a, roughness: 0.9 }),
    stoneL: v11Mat('v13StoneL', { color: 0xc9c3b4, roughness: 0.88 }),
    dark: v11Mat('v13Dark', { color: 0x2b3238, roughness: 0.5, metalness: 0.35 }),
    wood: v11Mat('v13Wood', { color: 0x9a6f42, roughness: 0.62 }),
    ceramic: v11Mat('v13Ceramic', { color: 0xffffff, roughness: 0.2, metalness: 0.22, vertexColors: true }),
    plant: v11Mat('v13Plant', { color: 0xffffff, roughness: 0.86, metalness: 0.02, vertexColors: true }),
    dome: v11Mat('v13Dome', { color: 0xd7dde3, roughness: 0.3, metalness: 0.7 }),
    gold: v11Mat('v13Gold', { color: 0xd9b563, roughness: 0.34, metalness: 0.72, emissive: 0x2a1f08 }),
    red: v11Mat('v13Red', { color: 0xa9362c, roughness: 0.62 }),
    roof: v11Mat('v13Roof', { color: 0x3f7f5c, roughness: 0.7 }),
    glass: v11Mat('v13Glass', { color: 0x8fbcd2, roughness: 0.08, metalness: 0.3, transparent: true, opacity: 0.5 }),
    hedge: v11Mat('v13Hedge', { color: 0x4f7a46, roughness: 0.9 }),
    water: v11Mat('v13Water', { color: 0x2f7d93, roughness: 0.1, metalness: 0.3, transparent: true, opacity: 0.88 })
  };
  const addMesh = (parent, g2, mat, x, y, z, rx, ry, rz) => {
    const m = new THREE.Mesh(g2, mat);
    m.position.set(x || 0, y || 0, z || 0);
    if (rx) m.rotation.x = rx; if (ry) m.rotation.y = ry; if (rz) m.rotation.z = rz;
    m.castShadow = true; m.receiveShadow = true;
    parent.add(m); return m;
  };
  const extraTrees = [];
  const panoScenes = Array.isArray(window.PANO_SCENES) ? window.PANO_SCENES : [];
  const panoOf = (n) => panoScenes.find((p) => p.c === key && p.n === n);
  const addPano = (x, z, names, r) => {
    const arr = Array.isArray(names) ? names : [names];
    for (const nm of arr) {
      const sc = panoOf(nm);
      if (!sc) continue;
      W.interacts.push({ type: 'pano', panoId: sc.id, x, z, r: r || 3.6, fy: 0, label: '看「' + (typeof panoDisplayName === 'function' ? panoDisplayName(sc.n) : sc.n) + '」实景', short: '实景', icon: '📷' });
      return true;
    }
    return false;
  };
  const sidePos = (def, off) => {
    const side = def.doorSide || 'S';
    const o = off == null ? 0.58 : off;
    if (side === 'S') return [def.x, def.z + def.d / 2 + o, 0];
    if (side === 'N') return [def.x, def.z - def.d / 2 - o, Math.PI];
    if (side === 'E') return [def.x + def.w / 2 + o, def.z, Math.PI / 2];
    return [def.x - def.w / 2 - o, def.z, -Math.PI / 2];
  };
  const sideDir = (def) => {
    const side = def.doorSide || 'S';
    return side === 'S' ? [0, 1] : side === 'N' ? [0, -1] : side === 'E' ? [1, 0] : [-1, 0];
  };
  // 石碑：圆角青石 + 红字题刻
  const stele = (text, sub, x, z, ry) => {
    const w = Math.max(2.8, text.length * 0.82 + 1.0), h = 1.42;
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; W.group.add(g);
    addMesh(g, rboxGeo(w + 0.55, 0.28, 1.05, 0.06), V.stone, 0, 0.14, 0);
    addMesh(g, rboxGeo(w, h, 0.44, 0.09), V.stoneL, 0, 0.28 + h / 2, 0);
    const signOpt = { bg: '#8e897f', color: '#b3261e', subColor: '#7a231b', border: '#8e897f' };
    const sign = makeSignMesh(text, sub, w * 0.86, h * 0.72, signOpt);
    sign.position.set(0, 0.28 + h / 2 + 0.02, 0.245); g.add(sign);
    const signB = makeSignMesh(text, sub, w * 0.86, h * 0.72, signOpt);
    signB.position.set(0, 0.28 + h / 2 + 0.02, -0.245); signB.rotation.y = Math.PI; g.add(signB);
    addOBB(x, z, w + 0.55, 1.05, ry);
    return g;
  };
  // 棋盘格石材广场（对照飞马广场 / 博学广场）
  if (!MAT.v13Checker) {
    const tex = canvasTex(128, 128, (g) => {
      g.fillStyle = '#d6d1c6'; g.fillRect(0, 0, 128, 128);
      g.fillStyle = '#9e9b93'; g.fillRect(0, 0, 64, 64); g.fillRect(64, 64, 64, 64);
      g.strokeStyle = 'rgba(60,55,50,.25)'; g.lineWidth = 1;
      for (let i = 0; i <= 128; i += 64) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 128); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(128, i); g.stroke(); }
      g.fillStyle = 'rgba(255,255,255,.06)'; for (let i = 0; i < 6; i++) g.fillRect(10 + i * 19, 12 + (i % 3) * 37, 12, 3);
    }, true);
    tex.repeat.set(22, 22);
    MAT.v13Checker = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92 });
  }
  const checkerPlaza = (cx, cz) => {
    const disc = new THREE.Mesh(new THREE.CircleGeometry(25.7, 56).rotateX(-Math.PI / 2), MAT.v13Checker);
    disc.position.set(cx, 0.045, cz); disc.receiveShadow = true; W.group.add(disc);
  };
  // 六角小亭
  const pavilion = (x, z, sc) => {
    sc = sc || 1;
    const g = new THREE.Group(); g.position.set(x, terrainY(x, z), z); W.group.add(g);
    addMesh(g, new THREE.CylinderGeometry(3.0 * sc, 3.2 * sc, 0.2, 8), V.stoneL, 0, 0.1, 0);
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * TAU + Math.PI / 6;
      addMesh(g, new THREE.CylinderGeometry(0.15 * sc, 0.18 * sc, 3.2 * sc, 8), V.red, Math.cos(a) * 2.3 * sc, 1.75 * sc, Math.sin(a) * 2.3 * sc);
    }
    addMesh(g, new THREE.TorusGeometry(2.34 * sc, 0.1 * sc, 6, 20), V.red, 0, 3.3 * sc, 0, Math.PI / 2, 0, 0);
    addMesh(g, new THREE.ConeGeometry(3.9 * sc, 1.95 * sc, 6), V.roof, 0, 4.28 * sc, 0, 0, Math.PI / 6, 0);
    addMesh(g, new THREE.ConeGeometry(0.2 * sc, 0.8 * sc, 6), V.gold, 0, 5.62 * sc, 0);
    return g;
  };
  // 竹林：细竹竿 + 竹叶簇
  const bambooGrove = (x, z, n) => {
    const parts = [];
    for (let i = 0; i < n; i++) {
      const a = rand() * TAU, rr = 2.2 + rand() * 4.4;
      const bx = Math.cos(a) * rr, bz = Math.sin(a) * rr * 0.86;
      const h = 4.0 + rand() * 3.2, lean = (rand() - 0.5) * 0.16, lean2 = (rand() - 0.5) * 0.12;
      parts.push({ geo: new THREE.CylinderGeometry(0.055, 0.085, h, 6), matrix: mat4(x + bx, h / 2, z + bz, lean, 0, lean2), color: i % 3 ? 0x6f9a52 : 0x86a85c });
      for (let k = 0; k < 3; k++) {
        parts.push({ geo: new THREE.ConeGeometry(0.44, 1.15, 5), matrix: mat4(x + bx + (rand() - 0.5) * 0.7, h - 0.25 + k * 0.32, z + bz + (rand() - 0.5) * 0.7, (rand() - 0.5) * 0.9, rand() * 3, (rand() - 0.5) * 0.9), color: k === 1 ? 0x86b062 : 0x5f8f4a });
      }
    }
    const merged = mergeGeosColored(parts);
    parts.forEach((p) => p.geo.dispose());
    const mesh = new THREE.Mesh(merged, V.plant); mesh.castShadow = true; W.group.add(mesh);
  };
  // 陶瓷雕塑群：巨浪 / 花瓣 / 双环 / 彩球（对照陶瓷公园实景）
  const ceramicGroup = (x, z, ry) => {
    const g = new THREE.Group(); g.position.set(x, terrainY(x, z), z); g.rotation.y = ry; g.scale.setScalar(1.22); W.group.add(g);
    const parts = [];
    const put = (geo2, m, color) => parts.push({ geo: geo2, matrix: m, color });
    const C = [0xd94f3d, 0x2f8f9a, 0xe0a63a, 0x3f5fa8, 0xc75a8a, 0x4f9a5a, 0xef8a3a];
    addMesh(g, rboxGeo(9.4, 0.28, 7.4, 0.06), V.stoneL, 0, 0.14, 0);
    put(new THREE.TorusGeometry(2.0, 0.58, 8, 20, Math.PI * 1.15), mat4(-2.6, 2.1, -0.6, 0, 0.4, -0.35), C[0]);
    put(new THREE.ConeGeometry(0.5, 3.6, 7), mat4(-1.0, 1.9, -0.4, 0.2, 0, -0.4), C[1]);
    put(new THREE.ConeGeometry(0.42, 2.8, 7), mat4(-3.6, 1.5, -0.4, -0.15, 0, 0.35), C[2]);
    for (let i = 0; i < 3; i++) put(new THREE.ConeGeometry(0.62, 4.2 - i * 0.5, 8), mat4(0.4 + i * 0.55, 2.1, 0.5, 0.35, 0, (i - 1) * 0.42), C[3 + i]);
    put(new THREE.TorusGeometry(1.5, 0.46, 8, 20), mat4(3.0, 1.8, -1.0, 1.2, 0.3, 0.2), C[5]);
    put(new THREE.TorusGeometry(1.15, 0.4, 8, 18), mat4(3.3, 2.0, -0.4, 0.4, 0.8, 0.9), C[6]);
    put(new THREE.SphereGeometry(0.8, 12, 10), mat4(0.2, 0.9, -1.9, 0, 0, 0), C[2]);
    put(new THREE.SphereGeometry(0.55, 10, 8), mat4(4.1, 0.65, 1.6, 0, 0, 0), C[4]);
    const merged = mergeGeosColored(parts);
    parts.forEach((p) => p.geo.dispose());
    const mesh = new THREE.Mesh(merged, V.ceramic); mesh.castShadow = true; mesh.receiveShadow = true; g.add(mesh);
    W.circles.push({ x, z, r: 6.2 });
    return g;
  };
  // 找一块空地（不压路、不压楼、不压湖、不压设施、不在出生点）
  const spawnX = px + 34, spawnZ = pz + 34;
  const free = (cands, rad) => {
    for (const c of cands) {
      const f = resolveCircle(c[0], c[1], rad || 2.4, 0);
      const x = f[0], z = f[1];
      if (!inRing(outline, x, z) || insideBuilding(x, z)) continue;
      if (Math.hypot(x - spawnX, z - spawnZ) < 8 + rad) continue;
      if (W.roads.some((r) => segDist(x, z, r) < r.w / 2 + rad + 1.6)) continue;
      if (W.lakes.some((lk) => Math.hypot(x - lk.x, z - lk.z) < lk.r + rad + 2.5)) continue;
      if ((W.sportsOcc || []).some((sp) => Math.abs(x - sp.x) < 32 + rad && Math.abs(z - sp.z) < 26 + rad)) continue;
      if (W.interacts.some((it) => Math.hypot(x - it.x, z - it.z) < (it.r || 3) + rad * 0.45)) continue;
      if (W.parked.some((c2) => Math.hypot(x - c2.x, z - c2.z) < rad + 3.2)) continue;
      if (W.peds.some((p) => Math.hypot(x - p.x, z - p.z) < rad + 2)) continue;
      if (W.benches.some((b) => Math.hypot(x - b.x, z - b.z) < rad + 1.2)) continue;
      if (Math.abs(terrainY(x, z)) > 0.35) continue;
      return [x, z];
    }
    return null;
  };

  // ---------- 三校区通用：广场棋盘格铺装 + 实景入口 ----------
  checkerPlaza(px, pz);
  const plazaPano = { nanhu: '博学广场', mafangshan: '飞马广场', yujiatou: '锚（雕像）' }[key];
  const panoAt = { nanhu: [px + 11.6, pz + 11.6], mafangshan: [px + 12.2, pz + 12.2], yujiatou: [px + 9.6, pz + 9.6] }[key];
  addPano(panoAt[0], panoAt[1], plazaPano, 4.6);

  // ---------- 各校区真实场景 ----------
  if (key === 'mafangshan') {
    // 飞马广场：喷泉池（环形水面 + 内外石沿），飞马居中立在水中央
    const water = new THREE.Mesh(new THREE.RingGeometry(4.35, 8.8, 56).rotateX(-Math.PI / 2), V.water);
    water.position.set(px, 0.17, pz); W.group.add(water);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(8.8, 0.26, 8, 56).rotateX(Math.PI / 2), V.stone);
    rim.position.set(px, 0.21, pz); W.group.add(rim);
    const rimIn = new THREE.Mesh(new THREE.TorusGeometry(4.35, 0.2, 8, 48).rotateX(Math.PI / 2), V.stoneL);
    rimIn.position.set(px, 0.21, pz); W.group.add(rimIn);
    W.circles.push({ x: px, z: pz, r: 9.3 });
    // 修剪绿篱（避开长椅、路灯与实景互动点）
    for (let i = 0; i < 4; i++) {
      const a = i / 4 * TAU + 0.2;
      const hx = px + Math.cos(a) * 17.4, hz = pz + Math.sin(a) * 17.4;
      addMesh(W.group, rboxGeo(3.8, 0.74, 0.95, 0.22), V.hedge, hx, 0.37, hz, 0, -a, 0);
      W.circles.push({ x: hx, z: hz, r: 1.4 });
    }
    // 两侧雪松
    for (let i = 0; i < 4; i++) {
      const a = i / 4 * TAU + Math.PI / 4;
      extraTrees.push({ x: px + Math.cos(a) * 20.9, z: pz + Math.sin(a) * 20.9, t: 'deep' });
    }
    // 腾飞楼：红底校训横幅 + 楼名
    const tf = W.buildings.find((b) => /第一行政/.test(b.name));
    if (tf) {
      const sw = sidePos(tf, 0.62), sw2 = sidePos(tf, 1.1);
      wallSign('腾飞楼', 'TENGFEI BLDG · 第一行政楼', sw[0], tf.h - 1.5, sw[2], sw[1], 9.6, 1.7, { bg: '#8c221c' });
      wallSign('厚德博学 · 追求卓越', null, sw2[0], DOOR_H + 2.35, sw2[2], sw2[1], Math.min(tf.w * 0.52, 12), 0.74, { bg: '#a6241f', color: '#fff1cf', border: '#c9403a' });
      if ((tf.doorSide || 'S') !== 'S') {
        wallSign('腾飞楼', '第一行政楼 · TENGFEI BLDG', tf.x, tf.h - 1.5, tf.z + tf.d / 2 + 0.66, 0, 9.6, 1.7, { bg: '#8c221c' });
        wallSign('厚德博学 · 追求卓越', null, tf.x, DOOR_H + 2.35, tf.z + tf.d / 2 + 1.12, 0, Math.min(tf.w * 0.52, 12), 0.74, { bg: '#a6241f', color: '#fff1cf', border: '#c9403a' });
      }
      addPano(tf.doorX, tf.doorZ, '腾飞楼', 2.8);
    }
    // 桂竹园：小亭 + 竹林 + 石碑
    const gz = free([[px - 30, pz + 22], [px + 30, pz + 22], [px - 28, pz - 24], [px + 28, pz - 24], [px + 4, pz + 34], [px - 34, pz - 4], [px + 36, pz - 6]], 6.4);
    if (gz) {
      const gx = gz[0], gzz = gz[1];
      W.v13Spots.guizhu = { x: gx, z: gzz };
      pavilion(gx, gzz, 0.86);
      bambooGrove(gx, gzz, 36);
      W.circles.push({ x: gx, z: gzz, r: 2.9 });
      const a = (hashStr('guizhu') % 628) / 100;
      const sx = gx + Math.cos(a) * 6.6, sz = gzz + Math.sin(a) * 6.6;
      stele('桂竹园', 'GUIZHU GARDEN · 竹影丹桂', sx, sz, Math.atan2(Math.cos(a), Math.sin(a)));
      addPano(sx + Math.cos(a) * 1.6, sz + Math.sin(a) * 1.6, '桂竹园', 3.6);
      W.benches.push({ x: gx + Math.cos(a + 1.1) * 7.2, z: gzz + Math.sin(a + 1.1) * 7.2, ry: -a - 0.5 });
    }
    // 樱园：一片樱花树 + 石碑
    const yh = free([[px + 34, pz + 6], [px - 36, pz + 10], [px + 30, pz - 30], [px - 32, pz - 28], [px - 6, pz + 36], [px + 8, pz - 36]], 6.0);
    if (yh) {
      const yx = yh[0], yz = yh[1];
      W.v13Spots.yinghua = { x: yx, z: yz };
      for (let i = 0; i < 11; i++) {
        const a = i / 11 * TAU * 2, rr = 1.6 + (i % 4) * 1.9;
        extraTrees.push({ x: yx + Math.cos(a) * rr, z: yz + Math.sin(a) * rr, t: 'pink' });
      }
      const a = 0.6;
      const sx = yx + Math.cos(a) * 8.4, sz = yz + Math.sin(a) * 8.4;
      stele('樱园', 'YINGHUAYUAN · 樱花园', sx, sz, Math.atan2(Math.cos(a), Math.sin(a)));
      W.benches.push({ x: yx + Math.cos(a + 1.4) * 7.2, z: yz + Math.sin(a + 1.4) * 7.2, ry: -a - 0.8 });
      addPano(sx + Math.cos(a) * 1.6, sz + Math.sin(a) * 1.6, '樱园', 3.6);
    }
    // 鉴湖：圆形湖面 + 垂柳 + 荷叶 + 石碑，旁边就是爱特楼
    const jh = free([[px + 36, pz - 16], [px - 36, pz + 6], [px - 22, pz + 36], [px + 26, pz + 30], [px - 6, pz - 36]], 12.2);
    if (jh) {
      const jx = jh[0], jz = jh[1];
      W.v13Spots.jianhu = { x: jx, z: jz };
      const w2 = new THREE.Mesh(new THREE.CircleGeometry(12, 48).rotateX(-Math.PI / 2), V.water);
      w2.position.set(jx, 0.14, jz); W.group.add(w2);
      const r1 = new THREE.Mesh(new THREE.TorusGeometry(12.2, 0.5, 6, 48).rotateX(Math.PI / 2), V.stone);
      r1.position.set(jx, 0.17, jz); W.group.add(r1);
      const bank = new THREE.Mesh(new THREE.RingGeometry(12.0, 14.5, 48).rotateX(-Math.PI / 2), V.stoneL);
      bank.position.set(jx, 0.05, jz); bank.receiveShadow = true; W.group.add(bank);
      W.circles.push({ x: jx, z: jz, r: 13.1 });
      for (let i = 0; i < 5; i++) { const a = i / 5 * TAU + 0.5; extraTrees.push({ x: jx + Math.cos(a) * 14.8, z: jz + Math.sin(a) * 14.8, t: 'willow' }); }
      for (let i = 0; i < 26; i++) { const a = rand() * TAU, rr = 12 * (0.5 + rand() * 0.45); W.lotus.push({ x: jx + Math.cos(a) * rr, z: jz + Math.sin(a) * rr, s: 0.5 + rand() * 0.5, hue: rand() }); }
      const sa = -0.7;
      const sx = jx + Math.cos(sa) * 15.6, sz = jz + Math.sin(sa) * 15.6;
      stele('鉴湖', 'JIANHU · 爱特楼畔', sx, sz, Math.atan2(Math.cos(sa), Math.sin(sa)));
      addPano(sx + Math.cos(sa) * 1.6, sz + Math.sin(sa) * 1.6, '鉴湖', 3.6);
    }
    // 各楼门口实景入口
    const mapM = { '第一行政': ['腾飞楼'], '德生楼': ['德生楼'], '武工楼': ['武工楼'], '致远楼': ['致远楼'], '求实楼': ['求实楼'], '弘毅楼': ['弘毅楼'], '逸夫楼': ['逸夫楼'], '爱特楼': ['爱特楼'] };
    for (const nm in mapM) {
      const def = W.buildings.find((b) => b.name.indexOf(nm) >= 0);
      if (def && def.doorX != null && !/第一行政/.test(nm)) addPano(def.doorX, def.doorZ, mapM[nm], 2.8);
    }
    const sportLm = geo.landmarks.find((l) => l.k === 'sport');
    if (sportLm) addPano(sportLm.x + 34, sportLm.z + 30, '西院体育场', 5.0);
  }

  if (key === 'nanhu') {
    // 心至楼：白色飘板 + 木色竖格栅 + 大台阶 + 楼名（对照实景）
    const xz = W.buildings.find((b) => /心至/.test(b.name));
    if (xz) {
      // 白色悬浮飘板 + 南北立面木色竖向格栅 + 入口雨棚与台阶（对照 720yun 心至楼实景）
      for (const yy of [0.47, 0.74, 0.93]) addMesh(W.group, rboxGeo(xz.w + 2.6, 0.52, xz.d + 2.6, 0.16), V.white, xz.x, xz.h * yy, xz.z);
      for (const zz of [-1, 1]) {
        for (let k = -Math.floor(xz.w / 7.2); k <= Math.floor(xz.w / 7.2); k++) {
          const off = k * 3.6;
          if (Math.abs(off) < 4.2) continue;
          addMesh(W.group, rboxGeo(0.34, xz.h * 0.26, 0.36, 0.06), V.wood, xz.x + off, xz.h * 0.62, xz.z + zz * (xz.d / 2 + 0.52));
        }
      }
      const sd = sideDir(xz), side = xz.doorSide || 'S';
      const halfD = (side === 'S' || side === 'N') ? xz.d / 2 : xz.w / 2, halfW = (side === 'S' || side === 'N') ? xz.w / 2 : xz.d / 2;
      const csx = xz.x + sd[0] * (halfD + 2.4), csz = xz.z + sd[1] * (halfD + 2.4);
      addMesh(W.group, rboxGeo(sd[0] ? 4.6 : 13.6, 0.34, sd[0] ? 13.6 : 4.6, 0.1), V.white, csx, DOOR_H + 1.05, csz);
      for (const sg of [-1, 1]) {
        const lx = xz.x + sd[0] * (halfD + 4.1) + (sd[0] ? 0 : sg * 6.2), lz = xz.z + sd[1] * (halfD + 4.1) + (sd[1] ? 0 : sg * 6.2);
        addMesh(W.group, new THREE.CylinderGeometry(0.24, 0.26, DOOR_H + 1.0, 10), V.white, lx, (DOOR_H + 1.0) / 2, lz);
        W.circles.push({ x: lx, z: lz, r: 0.4 });
      }
      for (let i = 0; i < 3; i++) {
        const off = halfD + 2.1 + i * 0.85;
        const wS = 14 - i * 1.2, dS = 1.5;
        addMesh(W.group, rboxGeo(sd[0] ? dS : wS, 0.16 + i * 0.05, sd[0] ? wS : dS, 0.05), V.stoneL, xz.x + sd[0] * off, 0.08 + i * 0.02, xz.z + sd[1] * off);
      }
      const sw = sidePos(xz, 0.7);
      wallSign('心至楼', '南湖图书馆 · XINZHI LIBRARY', sw[0], xz.h - 1.5, sw[2], sw[1], 11, 1.95, { bg: '#1b4a6b' });
      if ((xz.doorSide || 'S') !== 'S') wallSign('心至楼', '南湖图书馆 · XINZHI LIBRARY', xz.x, xz.h - 1.5, xz.z + xz.d / 2 + 0.7, 0, 11, 1.95, { bg: '#1b4a6b' });
      addPano(xz.doorX, xz.doorZ, '心至楼', 2.8);
    }
    // 陶瓷公园：陶瓷雕塑群 + 石碑 + 长椅
    const cs = free([[px - 30, pz + 24], [px + 32, pz + 18], [px - 30, pz - 24], [px + 30, pz - 22], [px, pz + 36], [px - 36, pz + 2], [px + 36, pz - 2]], 6.6);
    if (cs) {
      const cx2 = cs[0], cz2 = cs[1], ry = Math.atan2(px - cx2, pz - cz2);
      W.v13Spots.ceramic = { x: cx2, z: cz2 };
      ceramicGroup(cx2, cz2, ry);
      const sx = cx2 + Math.sin(ry) * 6.2, sz = cz2 + Math.cos(ry) * 6.2;
      stele('陶瓷公园', '遐思园 · 陶瓷艺术', sx, sz, ry);
      addPano(sx + Math.sin(ry) * 1.5, sz + Math.cos(ry) * 1.5, ['陶瓷公园3', '陶瓷公园2', '陶瓷公园1', '遐思园陶瓷景观'], 3.8);
      for (let i = 0; i < 4; i++) { const a = i / 4 * TAU + 0.6; W.benches.push({ x: cx2 + Math.cos(a) * 8.8, z: cz2 + Math.sin(a) * 8.8, ry: -a - Math.PI / 2 }); }
      extraTrees.push({ x: cx2 - 10, z: cz2 + 3, t: 'pink' }, { x: cx2 + 10, z: cz2 - 2, t: 'ginkgo' });
    }
    // 梅岭：山坡梅林 + 石阶 + 石碑
    const ms = (W.mounds || []).slice().sort((a, b) => b.r - a.r);
    const md = ms[0];
    if (md) {
      W.v13Spots.meiling = { x: md.x, z: md.z };
      const a0 = (hashStr('meiling') % 628) / 100;
      const sx = md.x + Math.cos(a0) * (md.r + 2.8), sz = md.z + Math.sin(a0) * (md.r + 2.8);
      stele('梅岭', 'MEILING · 梅林花坡', sx, sz, Math.atan2(-Math.cos(a0), -Math.sin(a0)));
      addPano(sx + Math.cos(a0) * 1.6, sz + Math.sin(a0) * 1.6, '梅岭', 3.6);
      for (let i = 1; i <= 8; i++) {
        const rr = md.r * (1 - i * 0.085);
        const tx = md.x + Math.cos(a0 + Math.PI) * rr, tz = md.z + Math.sin(a0 + Math.PI) * rr;
        addMesh(W.group, rboxGeo(2.6, 0.14, 0.6, 0.03), V.stoneL, tx, terrainY(tx, tz) + 0.09, tz, 0, -(a0 + Math.PI), 0);
      }
      for (let i = 0; i < 11; i++) {
        const a = i / 11 * TAU + 0.4, rr = md.r * (0.22 + (i % 3) * 0.21);
        extraTrees.push({ x: md.x + Math.cos(a) * rr, z: md.z + Math.sin(a) * rr, t: 'pink' });
      }
    }
    // 大创园：石碑 + 实景入口（找大创园 / 立德楼）
    const ch = W.buildings.find((b) => /大创园|立德楼/.test(b.name));
    let dch = null;
    if (ch) {
      const sd = sideDir(ch);
      const bx = ch.doorX + sd[0] * 2.6 + sd[1] * 3.4, bz = ch.doorZ + sd[1] * 2.6 - sd[0] * 3.4;
      if (!insideBuilding(bx, bz) && !W.roads.some((r) => segDist(bx, bz, r) < r.w / 2 + 2.2)) dch = { x: bx, z: bz, ry: Math.atan2(sd[0], sd[1]) };
    }
    if (!dch) {
      const fb = free([[px - 30, pz - 28], [px + 32, pz - 26], [px - 32, pz + 16], [px + 26, pz + 30]], 4.2);
      if (fb) dch = { x: fb[0], z: fb[1], ry: Math.atan2(px - fb[0], pz - fb[1]) };
    }
    if (dch) {
      stele('大创园', '大学生创新创业园 · 立德 立功 立言 立行 立心', dch.x, dch.z, dch.ry);
      W.v13Spots.dachuang = { x: dch.x, z: dch.z };
      addPano(dch.x + Math.sin(dch.ry) * 1.9, dch.z + Math.cos(dch.ry) * 1.9, '大创园', 3.8);
    }
    // 龙韵湖石碑 + 垂柳
    const ly = W.lakes[0];
    if (ly) {
      for (let i = 0; i < 12; i++) {
        const a = 0.85 + i * 0.52;
        const x = ly.x + Math.cos(a) * (ly.r + 2.8), z = ly.z + Math.sin(a) * (ly.r + 2.8);
        if (!inRing(outline, x, z) || insideBuilding(x, z)) continue;
        if (W.roads.some((r) => segDist(x, z, r) < r.w / 2 + 2.6)) continue;
        const ry = Math.atan2(Math.cos(a), Math.sin(a));
        stele('龙韵湖', 'LONGYUN LAKE · 南湖', x, z, ry);
        W.v13Spots.longyun = { x, z };
        addPano(x + Math.cos(a) * 1.8, z + Math.sin(a) * 1.8, '龙韵湖', 3.8);
        extraTrees.push({ x: x - Math.cos(a + 0.5) * 5.2, z: z - Math.sin(a + 0.5) * 5.2, t: 'willow' });
        break;
      }
    }
  }

  if (key === 'yujiatou') {
    // 水运湖石碑 + 假山石
    const sy = W.lakes[0];
    if (sy) {
      for (let i = 0; i < 12; i++) {
        const a = 0.9 + i * 0.52;
        const x = sy.x + Math.cos(a) * (sy.r + 2.8), z = sy.z + Math.sin(a) * (sy.r + 2.8);
        if (!inRing(outline, x, z) || insideBuilding(x, z)) continue;
        if (W.roads.some((r) => segDist(x, z, r) < r.w / 2 + 2.6)) continue;
        const ry = Math.atan2(Math.cos(a), Math.sin(a));
        stele('水运湖', 'SHUIYUN LAKE · 余家头', x, z, ry);
        W.v13Spots.shuiyun = { x, z };
        addPano(x + Math.cos(a) * 1.8, z + Math.sin(a) * 1.8, '水运湖', 3.8);
        // 湖边大石
        const rx = x + Math.cos(a + 1.1) * 3.2, rz = z + Math.sin(a + 1.1) * 3.2;
        const rock = addMesh(W.group, new THREE.DodecahedronGeometry(1.5, 0), V.stone, rx, 0.8, rz, 0.2, 0.7, 0.1);
        rock.scale.set(1.5, 1.0, 1.1);
        W.circles.push({ x: rx, z: rz, r: 1.9 });
        break;
      }
    }
    // 余区教学大楼（苏式主楼）：中央塔楼 + 绿琉璃尖顶 + 金星 + 时钟
    const mainB = W.buildings.find((b) => /余区第一教学|余区教学大楼/.test(b.name));
    if (mainB) {
      addMesh(W.group, rboxGeo(6.2, 6.4, 6.2, 0.2), MAT.matTrim, mainB.x, mainB.h + 3.2, mainB.z);
      addMesh(W.group, new THREE.ConeGeometry(2.5, 5.6, 4), V.roof, mainB.x, mainB.h + 6.4 + 2.8, mainB.z, 0, Math.PI / 4, 0);
      addMesh(W.group, new THREE.OctahedronGeometry(0.56, 0), V.gold, mainB.x, mainB.h + 12.7, mainB.z);
      const sd = sideDir(mainB), side = mainB.doorSide || 'S';
      if (!MAT.v13Clock) {
        MAT.v13Clock = new THREE.MeshBasicMaterial({
          map: canvasTex(128, 128, (g) => {
            g.fillStyle = '#f4f1e6'; g.beginPath(); g.arc(64, 64, 60, 0, 6.28); g.fill();
            g.strokeStyle = '#3a3630'; g.lineWidth = 6; g.beginPath(); g.arc(64, 64, 57, 0, 6.28); g.stroke();
            g.lineWidth = 4; for (let i = 0; i < 12; i++) { const a = i / 12 * 6.283; g.beginPath(); g.moveTo(64 + Math.cos(a) * 46, 64 + Math.sin(a) * 46); g.lineTo(64 + Math.cos(a) * 52, 64 + Math.sin(a) * 52); g.stroke(); }
            g.lineWidth = 5; g.beginPath(); g.moveTo(64, 64); g.lineTo(64, 26); g.stroke(); g.beginPath(); g.moveTo(64, 64); g.lineTo(94, 78); g.stroke();
          }), toneMapped: false
        });
      }
      const clock = new THREE.Mesh(new THREE.CircleGeometry(1.5, 28), MAT.v13Clock);
      clock.position.set(mainB.x + sd[0] * 3.16, mainB.h + 3.4, mainB.z + sd[1] * 3.16);
      clock.rotation.y = side === 'S' ? 0 : side === 'N' ? Math.PI : side === 'E' ? Math.PI / 2 : -Math.PI / 2;
      W.group.add(clock);
      const sw = sidePos(mainB, 1.1);
      wallSign('余区教学大楼 · 主楼', '1959 · 苏式建筑 · 20 世纪建筑遗产', sw[0], DOOR_H + 2.4, sw[2], sw[1], 12, 0.86, { bg: '#7c1f1a' });
      addPano(mainB.doorX, mainB.doorZ, '余区教学大楼', 2.9);
    }
    // 航海楼
    const hl = W.buildings.find((b) => /航海楼/.test(b.name));
    if (hl) {
      for (const yy of [0.42, 0.9]) addMesh(W.group, rboxGeo(hl.w + 1.6, 0.34, hl.d + 1.6, 0.1), V.white, hl.x, hl.h * yy, hl.z);
      const sw = sidePos(hl, 0.66);
      wallSign('航海楼', 'NAVIGATION BLDG · 航海学院', sw[0], hl.h - 1.3, sw[2], sw[1], 9.4, 1.7, { bg: '#17466b' });
      if (hl.doorX != null) addPano(hl.doorX, hl.doorZ, '航海楼', 2.8);
    }
    // 天象馆：白色方塔 + 银灰球幕 + 望远镜
    const tx = free([[px + 34, pz - 28], [px - 32, pz - 26], [px + 28, pz + 30], [px - 30, pz + 24], [px + 36, pz + 6], [px - 36, pz + 4]], 5.6);
    if (tx) {
      const x = tx[0], z = tx[1];
      W.v13Spots.tianxiang = { x, z };
      const g = new THREE.Group(); g.position.set(x, 0, z); W.group.add(g);
      addMesh(g, rboxGeo(8.4, 9.6, 8.4, 0.16), V.white, 0, 4.8, 0);
      addMesh(g, new THREE.CylinderGeometry(3.3, 3.6, 1.4, 20), V.stoneL, 0, 10.1, 0);
      const dome = new THREE.Mesh(new THREE.SphereGeometry(3.5, 24, 12, 0, TAU, 0, Math.PI / 2), V.dome);
      dome.position.y = 10.8; dome.castShadow = true; g.add(dome);
      addMesh(g, new THREE.BoxGeometry(0.34, 4.6, 0.34), V.dark, 1.6, 11.0, 0.6, 0, 0, -0.7);
      for (const gy of [3.0, 6.4]) addMesh(g, rboxGeo(8.8, 0.2, 8.8, 0.04), V.stoneL, 0, gy, 0);
      addMesh(g, new THREE.BoxGeometry(3.2, 2.4, 0.18), V.glass, 0, 1.5, 4.3);
      addMesh(g, rboxGeo(4.4, 0.2, 1.3, 0.05), V.stoneL, 0, 0.1, 4.9);
      wallSign('天象馆', 'PLANETARIUM · 球幕 23 米', x, 8.8, z + 4.36, 0, 5.4, 1.15, { bg: '#1b3d63' });
      addOBB(x, z, 8.8, 8.8, 0);
      addPano(x, z + 5.6, '天象馆', 3.6);
      extraTrees.push({ x: x - 7.5, z: z + 2, t: 'green' }, { x: x + 7.5, z: z - 2, t: 'deep' });
    }
    // 青年园：小亭 + 园门 + 长椅 + 树
    const qy = free([[px - 34, pz + 30], [px + 34, pz + 26], [px - 30, pz - 30], [px + 32, pz - 28], [px + 2, pz + 38]], 6.2);
    if (qy) {
      const qx = qy[0], qz = qy[1];
      W.v13Spots.qingnian = { x: qx, z: qz };
      pavilion(qx, qz, 0.8);
      W.circles.push({ x: qx, z: qz, r: 3.1 });
      const a = 0.8;
      const gx = qx + Math.cos(a) * 6.4, gzz = qz + Math.sin(a) * 6.4, gry = Math.atan2(Math.cos(a), Math.sin(a));
      const gate = new THREE.Group(); gate.position.set(gx, 0, gzz); gate.rotation.y = gry; W.group.add(gate);
      for (const sxx of [-1, 1]) addMesh(gate, rboxGeo(0.74, 3.6, 0.74, 0.06), V.stoneL, sxx * 2.4, 1.8, 0);
      addMesh(gate, rboxGeo(6.2, 0.52, 0.92, 0.08), V.wood, 0, 3.86, 0);
      const sign = makeSignMesh('青年园', 'QINGNIAN GARDEN', 3.4, 0.68, { bg: '#2f5b3a' });
      sign.position.set(0, 3.86, 0.5); gate.add(sign);
      for (const sxx of [-1, 1]) addOBB(gx + sxx * 2.4 * Math.cos(gry), gzz - sxx * 2.4 * Math.sin(gry), 0.9, 0.9, gry);
      for (let i = 0; i < 4; i++) { const aa = i / 4 * TAU + 0.6; W.benches.push({ x: qx + Math.cos(aa) * 4.9, z: qz + Math.sin(aa) * 4.9, ry: -aa - Math.PI / 2 }); }
      extraTrees.push({ x: qx - 5.5, z: qz + 4, t: 'willow' }, { x: qx + 5.2, z: qz - 3.4, t: 'pink' }, { x: qx - 4.4, z: qz - 4.2, t: 'ginkgo' });
      addPano(gx + Math.cos(a) * 1.8, gzz + Math.sin(a) * 1.8, '青年园', 3.8);
    }
  }

  if (extraTrees.length) buildTreesInstanced(extraTrees, rand);
}

function buildV11(geo, rand) {
  if (!W || W._v11) return;
  W._v11 = true;
  W.v11Spots = {};
  const outline = geo.outline[0];
  const plaza = geo.landmarks.find((l) => l.k === 'plaza') || { x: 0, z: 0 };
  const canteen = W.facilities.find((f) => f.kind === 'canteen');
  const px = plaza.x, pz = plaza.z;
  const free = (cands, rad) => {
    for (const c of cands) {
      const f = resolveCircle(c[0], c[1], rad || 2.4, 0);
      const x = f[0], z = f[1];
      if (!inRing(outline, x, z) || insideBuilding(x, z)) continue;
      if (W.roads.some((r) => segDist(x, z, r) < r.w / 2 + 3.4)) continue;
      if (W.lakes.some((lk) => Math.hypot(x - lk.x, z - lk.z) < lk.r + 4)) continue;
      if ((W.sportsOcc || []).some((sp) => Math.abs(x - sp.x) < 18 && Math.abs(z - sp.z) < 16)) continue;
      return [x, z];
    }
    return null;
  };
  const M = {
    wood: v11Mat('v11Wood', { color: 0x8a643f, roughness: 0.7 }),
    woodDark: v11Mat('v11WoodDark', { color: 0x5e4530, roughness: 0.78 }),
    metal: v11Mat('v11Metal', { color: 0xbfc5cc, roughness: 0.24, metalness: 0.86 }),
    tile: v11Mat('v11Tile', { color: 0xd9d3c5, roughness: 0.55 }),
    red: v11Mat('v11Red', { color: 0xb8423a, roughness: 0.72 }),
    white: v11Mat('v11White', { color: 0xf2efe6, roughness: 0.65 }),
    glass: v11Mat('v11Glass', { color: 0xbfe0ee, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.34 }),
    green: v11Mat('v11Green', { color: 0x4f8a5a, roughness: 0.8 }),
    neon: v11Mat('v11Neon', { color: 0xfff2cc, emissive: 0xffcf8a, emissiveIntensity: 0.9, roughness: 0.4 }),
    dark: v11Mat('v11Dark', { color: 0x2c3138, roughness: 0.5, metalness: 0.4 })
  };
  const addMesh = (parent, geo2, mat, x, y, z, rx, ry, rz) => {
    const m = new THREE.Mesh(geo2, mat);
    m.position.set(x || 0, y || 0, z || 0);
    if (rx) m.rotation.x = rx; if (ry) m.rotation.y = ry; if (rz) m.rotation.z = rz;
    m.castShadow = true; m.receiveShadow = true;
    parent.add(m); return m;
  };
  const rotXY = (cx, cz, ry, lx, lz) => [cx + lx * Math.cos(ry) + lz * Math.sin(ry), cz - lx * Math.sin(ry) + lz * Math.cos(ry)];

  // ---------- 小吃街：四个摊位 + 灯串 ----------
  let snackSpot = free(canteen ? [[canteen.x + 15, canteen.z - 6], [canteen.x - 14, canteen.z - 5], [px + 20, pz + 13]] : [[px + 20, pz + 13], [px - 20, pz + 13]], 3.2);
  if (snackSpot) {
    const names = ['烤冷面', '煎饼果子', '酸梅汤', '炸串'];
    const ang = Math.atan2(px - snackSpot[0], pz - snackSpot[1]);
    W.v11Spots.snack = { x: snackSpot[0], z: snackSpot[1], ry: ang };
    const nx = Math.cos(ang), nz = -Math.sin(ang);
    for (let i = 0; i < 4; i++) {
      const ox = snackSpot[0] + nx * (i - 1.5) * 5.4, oz = snackSpot[1] + nz * (i - 1.5) * 5.4;
      const sp = resolveCircle(ox, oz, 1.4, 0);
      propStall(sp[0], sp[1], ang, names[i]);
      addOBB(sp[0], sp[1], 2.4, 1.2, ang);
    }
    const mid = [snackSpot[0], snackSpot[1]];
    W.interacts.push({ type: 'snack', x: mid[0], z: mid[1] + 2.0, r: 6.4, fy: 0, label: '逛小吃街', short: '小吃', icon: '🍢' });
    // 摊位上方一串暖灯
    const bulbG = new THREE.SphereGeometry(0.1, 8, 6);
    for (let i = 0; i < 9; i++) {
      const t = (i / 8 - 0.5) * 22;
      const bx = mid[0] + nx * t, bz = mid[1] + nz * t;
      addMesh(W.group, bulbG, M.neon, bx, 3.25 + Math.sin(i * 1.4) * 0.08, bz);
    }
    const arch = makeSignMesh('武理小吃街', 'SNACK STREET · 烤冷面 / 煎饼 / 酸梅汤 / 炸串', 6.4, 0.85);
    arch.position.set(mid[0], 4.1, mid[1]); arch.rotation.y = ang + Math.PI;
    W.group.add(arch);
  }

  // ---------- 校园超市：敞口店面 + 货架 + 收银台 ----------
  const mktSpot = free([[px - 20, pz + 14], [px - 24, pz - 10], [px + 6, pz + 24], [px + 24, pz - 12]], 4.2);
  if (mktSpot) {
    const [mx, mz] = mktSpot;
    const ry = Math.atan2(px - mx, pz - mz);
    W.v11Spots.market = { x: mx, z: mz, ry };
    const g = new THREE.Group(); g.position.set(mx, 0, mz); g.rotation.y = ry; W.group.add(g);
    addMesh(g, rboxGeo(9.0, 0.18, 5.6, 0.06), M.tile, 0, 0.09, 0);
    addMesh(g, rboxGeo(9.0, 3.05, 0.28, 0.08), M.white, 0, 1.6, -2.62);
    for (const sx of [-1, 1]) addMesh(g, rboxGeo(0.28, 3.05, 5.3, 0.08), M.white, sx * 4.38, 1.6, 0);
    addMesh(g, rboxGeo(9.8, 0.24, 6.4, 0.1), M.dark, 0, 3.32, 0.15);
    // 红白雨棚
    for (let i = 0; i < 9; i++) addMesh(g, rboxGeo(1.02, 0.08, 1.7, 0.04), i % 2 ? M.white : M.red, -4.08 + i * 1.02, 2.95, 3.15, 0.22, 0, 0);
    const sign = makeSignMesh('武理生活超市', '24H · 零食 / 饮料 / 日用品 / 文具', 6.6, 0.86);
    sign.position.set(0, 3.62, 3.02); g.add(sign);
    // 货架 + 彩色商品（顶点色合并成一块网格）
    const parts = [];
    const goods = [0xc84b3c, 0xe0a63a, 0x4f8a5a, 0x3f6ea8, 0xd07a9a, 0xe8e2d0, 0x8a6a3a, 0x6a4a9a];
    for (const gx of [-2.9, 0, 2.9]) {
      parts.push({ geo: rboxGeo(2.35, 0.1, 0.62, 0.03), matrix: mat4(gx, 0.22, -0.55), color: 0x8a8f96 });
      parts.push({ geo: rboxGeo(2.35, 0.06, 0.62, 0.03), matrix: mat4(gx, 0.9, -0.55), color: 0x8a8f96 });
      parts.push({ geo: rboxGeo(2.35, 0.06, 0.62, 0.03), matrix: mat4(gx, 1.5, -0.55), color: 0x8a8f96 });
      for (const sy of [0.4, 0.98, 1.58]) for (let k = 0; k < 7; k++) {
        const h = 0.16 + ((k * 7 + Math.floor(sy * 10)) % 5) * 0.025;
        parts.push({ geo: rboxGeo(0.24, h, 0.3, 0.03), matrix: mat4(gx - 0.98 + k * 0.325, sy + h / 2, -0.66), color: goods[(k + Math.floor(sy * 10)) % goods.length] });
      }
    }
    parts.push({ geo: rboxGeo(2.1, 1.0, 0.85, 0.06), matrix: mat4(3.0, 0.5, 1.75), color: 0x9c764a });
    parts.push({ geo: rboxGeo(0.5, 0.34, 0.42, 0.05), matrix: mat4(3.0, 1.17, 1.75), color: 0x30363d });
    parts.push({ geo: rboxGeo(0.42, 0.26, 0.04, 0.02), matrix: mat4(3.0, 1.42, 1.62), color: 0x9fd8e8 });
    if (!MAT.pedVC) MAT.pedVC = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0.02, vertexColors: true });
    const rackGeo = mergeGeosColored(parts);
    parts.forEach((p) => p.geo.dispose());
    const rack = new THREE.Mesh(rackGeo, MAT.pedVC); rack.castShadow = true; g.add(rack);
    // 世界坐标碰撞：后墙、侧墙、货架、收银台
    let p2 = rotXY(mx, mz, ry, 0, -2.62); addOBB(p2[0], p2[1], 9.0, 0.32, ry);
    for (const sx of [-1, 1]) { p2 = rotXY(mx, mz, ry, sx * 4.38, 0); addOBB(p2[0], p2[1], 0.34, 5.3, ry); }
    p2 = rotXY(mx, mz, ry, 0, -0.55); addOBB(p2[0], p2[1], 8.3, 0.7, ry);
    p2 = rotXY(mx, mz, ry, 3.0, 1.75); addOBB(p2[0], p2[1], 2.2, 0.95, ry);
    p2 = rotXY(mx, mz, ry, 0, 2.3);
    W.interacts.push({ type: 'market', x: p2[0], z: p2[1], r: 4.6, fy: 0, label: '逛校园超市', short: '超市', icon: '🛒' });
  }

  // ---------- 越苑小馆：木平台 + 廊架 + 桌椅 ----------
  const restSpot = free(canteen ? [[canteen.x - 13, canteen.z + 2], [canteen.x + 2, canteen.z - 13], [px - 4, pz + 23]] : [[px + 2, pz + 23], [px - 12, pz + 18]], 4.2);
  if (restSpot) {
    const [rx, rz] = restSpot;
    const ry = Math.atan2(px - rx, pz - rz);
    W.v11Spots.restaurant = { x: rx, z: rz, ry };
    const g = new THREE.Group(); g.position.set(rx, 0, rz); g.rotation.y = ry; W.group.add(g);
    addMesh(g, rboxGeo(8.2, 0.16, 5.8, 0.06), M.wood, 0, 0.085, 0);
    for (const sx of [-3.8, 3.8]) for (const sz of [-2.5, 2.5]) addMesh(g, new THREE.CylinderGeometry(0.09, 0.11, 2.9, 8), M.woodDark, sx, 1.5, sz);
    for (let i = 0; i < 6; i++) addMesh(g, rboxGeo(8.4, 0.07, 0.18, 0.03), M.woodDark, 0, 2.95, -2.6 + i * 1.04);
    for (const sz of [-2.6, 0, 2.6]) addMesh(g, rboxGeo(8.4, 0.1, 0.12, 0.03), M.woodDark, 0, 3.02, sz);
    const sign = makeSignMesh('越苑小馆', '家常小炒 · 盖饭 · 汤面 · 冰粉', 4.6, 0.72);
    sign.position.set(0, 3.5, 2.72); g.add(sign);
    // 圆桌 + 椅子
    const tableMat = M.wood, seatMat = v11Mat('v11Seat', { color: 0x6a4a34, roughness: 0.75 });
    const tGeo = new THREE.CylinderGeometry(0.62, 0.62, 0.06, 18);
    const ped = new THREE.CylinderGeometry(0.07, 0.22, 0.72, 10);
    const dish = new THREE.CylinderGeometry(0.16, 0.13, 0.03, 12);
    for (const [tx, tz] of [[-2.4, -1.3], [0, 1.2], [2.4, -1.2]]) {
      addMesh(g, tGeo, tableMat, tx, 0.78, tz); addMesh(g, ped, M.dark, tx, 0.4, tz);
      addMesh(g, dish, M.white, tx + 0.16, 0.825, tz - 0.1);
      for (let k = 0; k < 4; k++) {
        const a = k * Math.PI / 2 + 0.4, cx = tx + Math.cos(a) * 0.95, cz = tz + Math.sin(a) * 0.95;
        addMesh(g, rboxGeo(0.42, 0.06, 0.42, 0.03), seatMat, cx, 0.48, cz, 0, -a, 0);
        const bx = tx + Math.cos(a) * 1.16, bz = tz + Math.sin(a) * 1.16;
        addMesh(g, rboxGeo(0.42, 0.42, 0.055, 0.025), seatMat, bx, 0.73, bz, 0, -a + Math.PI / 2, 0);
        addMesh(g, new THREE.CylinderGeometry(0.025, 0.03, 0.46, 6), M.dark, cx, 0.25, cz);
      }
    }
    let p2 = rotXY(rx, rz, ry, 0, 0.4); addOBB(p2[0], p2[1], 6.8, 4.0, ry);
    p2 = rotXY(rx, rz, ry, 0, 2.7);
    W.interacts.push({ type: 'restaurant', x: p2[0], z: p2[1], r: 4.6, fy: 0, label: '在越苑小馆点菜', short: '小馆', icon: '🍽️' });
  }

  // ---------- 游泳馆 & 羽毛球馆（体育馆里） ----------
  const gym = W.buildings.find((b) => b.kind === 'gym');
  if (gym) {
    const poolW = Math.min(6.4, gym.w - 7), poolD = Math.min(3.2, gym.d - 7);
    if (poolW > 3.6 && poolD > 2.2) {
      const gx = gym.x, gz = gym.z, py = FH;
      const g = new THREE.Group(); g.position.set(gx, 0, gz); W.group.add(g);
      addMesh(g, rboxGeo(poolW + 0.8, 0.1, poolD + 0.8, 0.06), M.tile, 0, py + 0.05, 0);
      let waterMat = null;
      if (W.waterMats && W.waterMats.length) {
        waterMat = W.waterMats[0].clone();
        waterMat.uniforms = THREE.UniformsUtils.clone(W.waterMats[0].uniforms);
        waterMat.uniforms.uNight = { value: S.night ? 1 : 0 };
        W.waterMats.push(waterMat);
      }
      const pool = new THREE.Mesh(new THREE.PlaneGeometry(poolW, poolD).rotateX(-Math.PI / 2), waterMat || v11Mat('v11Pool', { color: 0x3f8aa0, roughness: 0.2, metalness: 0.3, transparent: true, opacity: 0.86 }));
      pool.position.set(0, py + 0.115, 0); g.add(pool);
      for (const zz of [-poolD / 4, poolD / 4]) {
        addMesh(g, new THREE.CylinderGeometry(0.035, 0.035, poolW, 6), M.white, 0, py + 0.16, zz, 0, 0, Math.PI / 2);
      }
      for (let i = 0; i < 3; i++) addMesh(g, rboxGeo(0.24, 0.16, 0.34, 0.04), M.metal, -poolW / 2 + 0.3, py + 0.16, -poolD / 2 + 0.7 + i * ((poolD - 1.4) / 2));
      const sign = makeSignMesh('恒温游泳馆', 'INDOOR POOL · 2F · 泳道 25 米', 3.4, 0.56);
      sign.position.set(0, py + 2.5, -poolD / 2 - 0.55); g.add(sign);
      W.interacts.push({ type: 'pool', x: gx, z: gz + poolD / 2 + 0.9, r: 3.4, fy: py, label: '游泳馆 · 下水游一趟', short: '游泳', icon: '🏊' });
    }
    const bx = gym.x - Math.max(2.4, gym.w / 4), bz = gym.z + 1;
    const g2 = new THREE.Group(); g2.position.set(bx, 0, bz); W.group.add(g2);
    for (const sz of [-2.2, 2.2]) addMesh(g2, new THREE.CylinderGeometry(0.045, 0.05, 1.55, 8), M.dark, 0, 0.78, sz);
    addMesh(g2, rboxGeo(0.05, 0.52, 4.4, 0.02), v11Mat('v11Net', { color: 0xf4f2ea, roughness: 0.8, transparent: true, opacity: 0.72 }), 0, 1.28, 0);
    const bs = makeSignMesh('羽毛球馆', 'BADMINTON · 1F', 2.2, 0.5); bs.position.set(0, 2.1, -2.4); g2.add(bs);
    W.interacts.push({ type: 'badminton', x: bx, z: bz, r: 3.2, fy: 0, label: '羽毛球馆 · 打一场', short: '羽毛球', icon: '🏸' });
  }

  // ---------- 体育场：体测 / 校园跑 / 运动会 ----------
  const sport = geo.landmarks.find((l) => l.k === 'sport');
  if (sport) {
    const fx = sport.x - 9, fz = sport.z + 16;
    W.interacts.push({ type: 'fitness', x: fx, z: fz, r: 4.2, fy: 0, label: '体质测试 · 四项', short: '体测', icon: '📏' });
    W.interacts.push({ type: 'jog', x: fx + 7, z: fz, r: 4.2, fy: 0, label: '校园跑 · 开跑', short: '校园跑', icon: '🏃' });
    W.interacts.push({ type: 'meet', x: fx + 14, z: fz, r: 4.2, fy: 0, label: '运动会 · 报名', short: '运动会', icon: '🏅' });
    [[fx, fz, '体测点', 'PHYSICAL TEST'], [fx + 7, fz, '校园跑', 'CAMPUS RUN'], [fx + 14, fz, '运动会', 'SPORTS MEET']].forEach(([sx, sz, t, sub]) => {
      const p = resolveCircle(sx, sz, 1.2, 0);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 2.1, 8), M.metal); post.position.set(p[0], 1.05, p[1]); W.group.add(post);
      const sign = makeSignMesh(t, sub, 1.7, 0.5); sign.position.set(p[0], 2.0, p[1]); sign.rotation.y = Math.atan2(px - p[0], pz - p[1]); W.group.add(sign);
      W.interacts[W.interacts.length - (t === '体测点' ? 3 : t === '校园跑' ? 2 : 1)].x = p[0];
      W.interacts[W.interacts.length - (t === '体测点' ? 3 : t === '校园跑' ? 2 : 1)].z = p[1];
    });
  }

  // ---------- 学院分配 & 学院介绍 ----------
  const studies = W.buildings.filter((b) => b.kind === 'study');
  studies.forEach((def, i) => {
    const col = V11_COLLEGES[i % V11_COLLEGES.length];
    def.college = col;
    const ix = clamp(def.inX - 1.6, def.x - def.w / 2 + 1.4, def.x + def.w / 2 - 1.4);
    const iz = clamp(def.inZ + 0.5, def.z - def.d / 2 + 1.4, def.z + def.d / 2 - 1.4);
    W.interacts.push({ type: 'college', x: ix, z: iz, r: 2.6, fy: 0, label: col.short + ' · 学院介绍', short: '学院', icon: '🎓', def });
  });

  // ---------- 大型建筑电梯 ----------
  for (const def of W.buildings) {
    const lv = def.levels || 1;
    if (lv < 3 || def.w * def.d < 500) continue;
    const ex = clamp(def.inX + 1.5, def.x - def.w / 2 + 1.5, def.x + def.w / 2 - 1.5);
    const ez = clamp(def.inZ + 0.7, def.z - def.d / 2 + 1.5, def.z + def.d / 2 - 1.5);
    W.interacts.push({ type: 'elevator', x: ex, z: ez, r: 2.2, fy: 0, label: '坐电梯 · ' + def.name, short: '电梯', icon: '🛗', def });
    const panel = new THREE.Mesh(rboxGeo(0.18, 0.34, 0.05, 0.02), M.metal);
    panel.position.set(ex, 1.25, ez - 0.35); W.group.add(panel);
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), M.neon);
    dot.position.set(ex, 1.34, ez - 0.39); W.group.add(dot);
  }

  // ---------- 室内装饰：挂画 + 顶灯 + 踢脚线（实例化） ----------
  decorateInteriorsV11();

  // ---------- 落叶粒子 ----------
  if (W.leafSources && W.leafSources.length && !isMobile) {
    const n = 90;
    const lg = new THREE.PlaneGeometry(0.14, 0.09);
    const lm = v11Mat('v11LeafFall', { color: 0xffffff, roughness: 0.9, side: THREE.DoubleSide });
    const mesh = new THREE.InstancedMesh(lg, lm, n);
    const dummy = new THREE.Object3D(), col = new THREE.Color();
    const items = [];
    for (let i = 0; i < n; i++) {
      const src = W.leafSources[Math.floor(rand() * W.leafSources.length)];
      const a = rand() * TAU, rr = rand() * src.r;
      items.push({
        x0: src.x + Math.cos(a) * rr, z0: src.z + Math.sin(a) * rr,
        y0: src.y - 0.4 + rand() * 1.2, fall: 3.6 + rand() * 3.8,
        sp: 0.045 + rand() * 0.055, ph: rand(), jy: rand(),
        dx: (rand() - 0.5) * 3.2, dz: (rand() - 0.5) * 3.2, c: src.color
      });
      col.setHex(src.color).offsetHSL(0.02, 0.05, 0.08 + rand() * 0.12);
      mesh.setColorAt(i, col);
    }
    dummy.position.set(0, -80, 0); dummy.scale.set(0.001, 0.001, 0.001); dummy.updateMatrix();
    for (let i = 0; i < n; i++) mesh.setMatrixAt(i, dummy.matrix);
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    W.group.add(mesh);
    W.leafData = { mesh, dummy, items };
  }
}

function decorateInteriorsV11() {
  if (!W.buildings || !W.buildings.length) return;
  const frames = [], arts = [], lamps = [];
  const artCols = [0x9a5a48, 0x48688a, 0x4f7a5a, 0x9a7a3a, 0x6a5a8a, 0xa89070, 0x7a4a5a, 0x3f6a7a];
  for (const def of W.buildings) {
    const lv = Math.max(1, def.levels || 1);
    const side = def.side || 'S';
    const iw = def.w / 2 - 0.7, id = def.d / 2 - 0.7;
    for (let k = 0; k < lv; k++) {
      const y0 = k * FH;
      lamps.push({ x: def.x, y: y0 + FH - 0.36, z: def.z, ry: 0 });
      const spots = [];
      if (side === 'N' || side === 'S') {
        spots.push([def.x - iw, y0 + 1.64, def.z + ((k % 2) ? 1.6 : -1.2), Math.PI / 2]);
        spots.push([def.x + iw, y0 + 1.64, def.z + ((k % 2) ? -1.4 : 1.3), -Math.PI / 2]);
      } else {
        spots.push([def.x + ((k % 2) ? 1.8 : -1.5), y0 + 1.64, def.z - id, 0]);
        spots.push([def.x + ((k % 2) ? -1.6 : 1.7), y0 + 1.64, def.z + id, Math.PI]);
      }
      spots.forEach((sp, i) => {
        frames.push({ x: sp[0], y: sp[1], z: sp[2], ry: sp[3] });
        arts.push({ x: sp[0] + Math.sin(sp[3]) * 0.032, y: sp[1], z: sp[2] + Math.cos(sp[3]) * 0.032, ry: sp[3], c: artCols[(k + i * 3 + Math.round(def.x)) % artCols.length] });
      });
    }
  }
  const d = new THREE.Object3D(), col = new THREE.Color();
  // 画框
  if (!MAT.v11Frame) MAT.v11Frame = new THREE.MeshStandardMaterial({ color: 0x3a2a1e, roughness: 0.55, metalness: 0.2 });
  const fg = rboxGeo(1.04, 0.76, 0.05, 0.02);
  const fMesh = new THREE.InstancedMesh(fg, MAT.v11Frame, frames.length);
  frames.forEach((o, i) => { d.position.set(o.x, o.y, o.z); d.rotation.set(0, o.ry, 0); d.scale.set(1, 1, 1); d.updateMatrix(); fMesh.setMatrixAt(i, d.matrix); });
  fMesh.instanceMatrix.needsUpdate = true; W.group.add(fMesh);
  // 画芯：抽象校园风景
  if (!MAT.v11Art) {
    const artTex = canvasTex(128, 96, (g, w, h) => {
      const grd = g.createLinearGradient(0, 0, 0, h);
      grd.addColorStop(0, '#cfe0ea'); grd.addColorStop(0.52, '#f0e2c4'); grd.addColorStop(1, '#7a8f6a');
      g.fillStyle = grd; g.fillRect(0, 0, w, h);
      const r = rng(88);
      g.fillStyle = 'rgba(255,214,140,0.85)'; g.beginPath(); g.arc(98, 22, 9, 0, 6.28); g.fill();
      g.fillStyle = 'rgba(92,112,98,0.85)';
      for (let i = 0; i < 8; i++) { const bw = 10 + r() * 14, bh = 16 + r() * 22; g.fillRect(8 + i * 14.5 + r() * 4, h - 26 - bh, bw, bh + 8); }
      g.fillStyle = 'rgba(60,86,96,0.5)'; g.beginPath(); g.moveTo(0, h - 22); g.quadraticCurveTo(w * 0.4, h - 36, w, h - 18); g.lineTo(w, h); g.lineTo(0, h); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(0, 0, w, 10);
    });
    MAT.v11Art = new THREE.MeshStandardMaterial({ map: artTex, roughness: 0.82, emissive: 0x1a1a1a, emissiveIntensity: 0.22 });
  }
  const ag = new THREE.PlaneGeometry(0.9, 0.62);
  const aMesh = new THREE.InstancedMesh(ag, MAT.v11Art, arts.length);
  arts.forEach((o, i) => {
    d.position.set(o.x, o.y, o.z); d.rotation.set(0, o.ry, 0); d.scale.set(1, 1, 1); d.updateMatrix(); aMesh.setMatrixAt(i, d.matrix);
    col.setHex(o.c); col.lerp(new THREE.Color(0xffffff), 0.55); aMesh.setColorAt(i, col);
  });
  aMesh.instanceMatrix.needsUpdate = true; if (aMesh.instanceColor) aMesh.instanceColor.needsUpdate = true;
  W.group.add(aMesh);
  // 吸顶灯
  if (!MAT.v11Lamp && lamps.length) {
    MAT.v11Lamp = new THREE.MeshStandardMaterial({ color: 0xfff4dc, emissive: 0xffe2b0, emissiveIntensity: 0.9, roughness: 0.5 });
  }
  const lMesh = new THREE.InstancedMesh(rboxGeo(1.0, 0.05, 0.34, 0.02), MAT.v11Lamp, lamps.length);
  lamps.forEach((o, i) => { d.position.set(o.x, o.y, o.z); d.rotation.set(0, 0, 0); d.scale.set(1, 1, 1); d.updateMatrix(); lMesh.setMatrixAt(i, d.matrix); });
  lMesh.instanceMatrix.needsUpdate = true; W.group.add(lMesh);
}

// ---------- 过程动画：校园跑 ----------
function updateV11(dt) {
  const j = S.jog;
  if (!j || !S.running) return;
  const step = Math.hypot(P.x - j.lx, P.z - j.lz);
  if (step > 0.0001 && step < 5) j.dist += step * (S.mode === 'bike' ? 0 : 1);
  j.lx = P.x; j.lz = P.z; j.t -= dt; j.acc = (j.acc || 0) + dt;
  if (j.acc > 0.25) {
    j.acc = 0;
    evCard('校园跑 · ' + j.km + ' 公里', '已跑 ' + (j.dist / 1000).toFixed(2) + ' / ' + j.km.toFixed(2) + ' km　剩 ' + Math.max(0, Math.ceil(j.t)) + ' 秒' + (S.mode === 'bike' ? '（骑车不计入，下车跑）' : ''));
  }
  if (j.dist >= j.need) {
    const r = j.reward, rep = j.rep, km = j.km;
    S.jog = null; evClear(); earn(r, '校园跑 ' + km + ' 公里'); S.rep += rep; S.credits += km >= 3 ? 1 : 0; updateStats(); Snd.chime();
    toast('校园跑完成！' + km + ' 公里打卡 · +¥' + r + ' · 声望 +' + rep + (km >= 3 ? ' · 学分 +1' : ''));
  } else if (j.t <= 0) {
    S.jog = null; evClear(); toast('校园跑超时了，下次早点出发');
  }
}
function openJogPanel() {
  const start = (km) => {
    closePanel();
    const f = resolveCircle(P.x, P.z, 0.6, 0); P.x = f[0]; P.z = f[1];
    S.jog = { km, need: km * 1000, dist: 0, lx: P.x, lz: P.z, t: km * 100 + 40, reward: 12 + km * 9, rep: 1 + Math.floor(km / 2), acc: 0 };
    evCard('校园跑 · ' + km + ' 公里', '已跑 0.00 / ' + km.toFixed(2) + ' km');
    Snd.chime(); toast('校园跑开始：绕着校园跑 ' + km + ' 公里，跑够自动结算');
  };
  panel('校园跑', '刷校园卡 · 阳光长跑', '挑一个里程，开跑后要在限定时间里跑够距离。\n2 公里 · ¥30 · 声望 +2\n3 公里 · ¥39 · 声望 +2 · 学分 +1\n5 公里 · ¥57 · 声望 +3 · 学分 +1',
    [{ label: '2 公里', primary: true, act: () => start(2) }, { label: '3 公里', primary: true, act: () => start(3) }, { label: '5 公里', primary: true, act: () => start(5) }, { label: '先热身', act: closePanel }]);
}

// ---------- 体测 ----------
function openFitnessPanel() {
  const fit = S.fit || (S.fit = {});
  const names = { run: '50 米跑', jump: '立定跳远', sit: '坐位体前屈', pull: '引体向上' };
  const done = Object.keys(names).filter((k) => fit[k] != null);
  const desc = '四项体测，每项做完记录成绩，四项都完成发学分和奖金。\n' + Object.keys(names).map((k) => (fit[k] != null ? '✅ ' : '⬜ ') + names[k] + (fit[k] != null ? '：' + fit[k] + (k === 'run' ? ' 秒' : k === 'jump' ? ' 米' : k === 'sit' ? ' 厘米' : ' 个') : '')).join('\n');
  const start = (k, t) => {
    closePanel();
    startTask({ key: 'fit_' + k, t, label: names[k], icon: '📏', start: names[k] + '测试中，别走开', onDone: () => {
      const def = { run: [7.2, 0.5, 1], jump: [2.36, 0.22, 2], sit: [16.5, 3.5, 0], pull: [14, 3, 0] }[k];
      const v = +(def[0] + (Math.random() - 0.45) * def[1]).toFixed(def[2]);
      S.fit[k] = v; W._cd = W._cd || {}; W._cd['fit_' + k] = S.time + 40;
      earn(12, '体测 · ' + names[k]); S.rep += 1; updateStats(); Snd.stamp();
      toast(names[k] + ' ' + v + (k === 'run' ? ' 秒' : k === 'jump' ? ' 米' : k === 'sit' ? ' 厘米' : ' 个') + ' · +¥12 · 声望 +1');
      if (Object.keys(names).every((q) => S.fit[q] != null) && !S.fit.done) {
        S.fit.done = 1; earn(60, '体测合格奖励'); S.rep += 2; S.credits += 1; updateStats(); Snd.chime();
        toast('四项体测全部完成，体质健康合格 · 学分 +1 · 奖金 ¥60');
      }
    } });
  };
  panel('体质测试', '体育部 · 每项 ¥12', desc,
    [{ label: '50 米跑', primary: true, act: () => start('run', 5) }, { label: '立定跳远', primary: true, act: () => start('jump', 4) },
     { label: '坐位体前屈', primary: true, act: () => start('sit', 4) }, { label: '引体向上', primary: true, act: () => start('pull', 6) },
     { label: '先不测', act: closePanel }]);
}

// ---------- 运动会 ----------
function openMeetPanel() {
  const join = (k, label, t, money, rep, medal) => {
    closePanel();
    startTask({ key: 'meet_' + k, t, label, icon: '🏅', start: label + '开始，坚持 ' + t + ' 秒', onDone: () => {
      W._cd = W._cd || {}; W._cd['meet_' + k] = S.time + 180;
      earn(money, '运动会 · ' + label); S.rep += rep; updateStats(); Snd.chime();
      if (medal && S.awards && !S.awards.includes(medal)) S.awards.push(medal);
      toast(label + '完成！+¥' + money + ' · 声望 +' + rep + (medal ? ' · 拿到「' + medal + '」' : ''));
    } });
  };
  panel('秋季运动会', '体育部 · 报名处', '挑一个项目上场，每项都有奖金和声望。\n100 米飞人 · 8 秒 · ¥80 · 声望 +3\n4×100 米接力 · 10 秒 · ¥60 · 声望 +2\n拔河比赛 · 8 秒 · ¥45 · 声望 +1',
    [{ label: '100 米飞人', primary: true, act: () => join('100', '100 米飞人', 8, 80, 3, '运动会 100 米冠军') },
     { label: '4×100 米接力', primary: true, act: () => join('400', '4×100 米接力', 10, 60, 2, '') },
     { label: '拔河比赛', primary: true, act: () => join('tug', '拔河比赛', 8, 45, 1, '') },
     { label: '当观众', act: closePanel }]);
}

// ---------- 游泳馆 / 羽毛球 ----------
function openPoolPanel() {
  const swim = (key, label, t, money, rep) => {
    closePanel();
    startTask({ key: 'pool_' + key, t, label, icon: '🏊', start: label + '，坚持 ' + t + ' 秒', onDone: () => {
      W._cd = W._cd || {}; W._cd['pool_' + key] = S.time + 90;
      S.buff = Math.max(S.buff, 60); earn(money, '游泳馆 · ' + label); S.rep += rep; updateStats(); Snd.chime();
      toast(label + '完成，浑身舒畅 · +¥' + money + ' · 声望 +' + rep + ' · 加速 60 秒');
    } });
  };
  panel('恒温游泳馆', '刷校园卡 · 泳帽自备', '泳道 25 米，水温常年 27℃。\n游 200 米 · 7 秒 · ¥18 · 声望 +1\n练换气 · 5 秒 · ¥8 · 声望 +1',
    [{ label: '游 200 米', primary: true, act: () => swim('200', '游 200 米', 7, 18, 1) }, { label: '练换气', primary: true, act: () => swim('breath', '练换气', 5, 8, 1) }, { label: '岸上看看', act: closePanel }]);
}
function openBadmintonPanel() {
  const play = (key, label, t, money, rep) => {
    closePanel();
    startTask({ key: 'bad_' + key, t, label, icon: '🏸', start: label + '，坚持 ' + t + ' 秒', onDone: () => {
      W._cd = W._cd || {}; W._cd['bad_' + key] = S.time + 70;
      earn(money, '羽毛球馆 · ' + label); S.rep += rep; updateStats(); Snd.chime();
      toast(label + '打完，出了一身汗 · +¥' + money + ' · 声望 +' + rep);
    } });
  };
  panel('室内羽毛球馆', '羽毛球自带或前台租', '1 号场空着。\n打一局 11 分 · 6 秒 · ¥14 · 声望 +1\n练发球 · 4 秒 · ¥6',
    [{ label: '打一局 11 分', primary: true, act: () => play('game', '打一局 11 分', 6, 14, 1) }, { label: '练发球', primary: true, act: () => play('serve', '练发球', 4, 6, 0) }, { label: '改天再打', act: closePanel }]);
}

// ---------- 超市 / 小吃街 / 小馆 ----------
function openMarketPanel() {
  const ids = ['milktea', 'coffee', 'noodle', 'bread', 'chips', 'energy', 'notebook', 'umbrella'];
  const btns = ids.map((id) => ({ label: ITEMS[id].icon + ' ' + ITEMS[id].name + ' ¥' + ITEMS[id].price, primary: true, act: () => {
    if (pay(ITEMS[id].price, '超市 · ' + ITEMS[id].name)) { addItem(id); updateHotbar(id); Snd.chime(); toast('买了' + ITEMS[id].name + '，已放进背包'); openMarketPanel(); }
  } }));
  btns.push({ label: '看看背包', act: () => { closePanel(); openBagPanel(); } });
  btns.push({ label: '不买了', act: closePanel });
  panel('武理生活超市', '余额 ¥' + S.money, '货架上的东西随便挑，买完放进背包，按 1–6 直接使用。', btns);
}
function openSnackPanel() {
  const foods = [
    ['烤冷面', 6, '加蛋加肠，酸甜口 · 加速 50 秒', 50],
    ['煎饼果子', 6, '薄脆多放，边走边吃 · 加速 45 秒', 45],
    ['酸梅汤', 4, '冰镇酸梅汤，解腻 · 加速 30 秒', 30],
    ['炸串', 10, '三串里脊两串豆皮 · 加速 70 秒', 70]
  ];
  const btns = foods.map(([n, price, msg, buff]) => ({ label: n + ' ¥' + price, primary: true, act: () => {
    if (pay(price, '小吃街 · ' + n)) { S.buff = Math.max(S.buff, buff); Snd.chime(); toast(n + '：' + msg); }
  } }));
  btns.push({ label: '擦擦嘴', act: closePanel });
  panel('武理小吃街', '余额 ¥' + S.money, '四个摊位一字排开，烟火气最足。\n' + foods.map(([n, p, m]) => '· ' + n + ' ¥' + p + ' —— ' + m).join('\n'), btns);
}
function openRestaurantPanel() {
  const dishes = [
    ['番茄牛腩饭', 16, '牛腩炖得软烂，汤汁拌饭 · 加速 120 秒 · 声望 +1', 120, 1],
    ['宫保鸡丁饭', 15, '花生米脆，微微辣 · 加速 110 秒', 110, 0],
    ['水煮鱼套餐', 28, '一盆红油，配两碗饭 · 加速 180 秒 · 声望 +2', 180, 2]
  ];
  const btns = dishes.map(([n, price, msg, buff, rep]) => ({ label: n + ' ¥' + price, primary: true, act: () => {
    if (pay(price, '越苑小馆 · ' + n)) { S.buff = Math.max(S.buff, buff); if (rep) { S.rep += rep; updateStats(); } Snd.chime(); toast(n + '上桌：' + msg); }
  } }));
  btns.push({ label: '吃过了', act: closePanel });
  panel('越苑小馆', '余额 ¥' + S.money, '木平台上的几张圆桌，饭点要等位。\n' + dishes.map(([n, p, m]) => '· ' + n + ' ¥' + p + ' —— ' + m).join('\n'), btns);
}

// ---------- 学院介绍 ----------
function openCollegePanel(def) {
  const col = def && def.college;
  if (!col) { toast('这栋楼没挂学院牌'); return; }
  panel(col.name + ' · ' + def.name, '院训：' + col.motto,
    col.desc + '\n\n专业：' + col.majors + '\n教学楼：' + def.name + '（' + (def.levels || 2) + ' 层，可进楼参观）',
    [{ label: '进去逛逛', primary: true, act: closePanel }]);
}

// ---------- 电梯 ----------
function openElevatorPanel(def) {
  if (!def) { toast('电梯暂时停了'); return; }
  const lv = Math.max(1, def.levels || 1);
  const btns = [{ label: '1F · 大厅', primary: true, act: () => { closePanel(); goFloorV11(def, 0); } }];
  (def.floorPts || []).forEach((fp) => {
    if (fp.k >= lv) return;
    btns.push({ label: (fp.k + 1) + 'F · ' + (def.kind === 'dorm' ? '宿舍' : def.kind === 'library' ? '阅览区' : '教室区'), primary: true, act: () => { closePanel(); goFloorV11(def, fp.k); } });
  });
  btns.push({ label: '走楼梯', act: closePanel });
  panel(def.name + ' · 电梯', '刷校园卡 · 免费', '选要去哪一层，电梯门开了就出去。', btns);
}
function goFloorV11(def, k) {
  const fp = (def.floorPts || []).find((q) => q.k === k);
  let x, z;
  if (k === 0 || !fp) { x = def.inX; z = def.inZ; } else { x = fp.x; z = fp.z; }
  const f = resolveCircle(x, z, 0.5, k * FH + 0.1);
  P.x = f[0]; P.z = f[1]; P.feetY = k === 0 ? Math.max(0, terrainY(P.x, P.z)) : k * FH + 0.05;
  P.jumpY = 0; P.vy = 0; P.bob = 0; S.mode = 'walk'; S.sitting = null;
  Snd.chime(); toast('叮——' + (k + 1) + ' 楼到了');
}

function bindInput() {
  addEventListener('keydown', (e) => {
    const ae = document.activeElement;
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) {
      if (e.code === 'Escape') { ae.blur(); if (isMobile) document.body.classList.remove('chatopen'); }
      return;
    }
    if (PANO.on) {
      if (e.code === 'Escape') {
        const gal = $('panogal');
        if (gal && !gal.classList.contains('hide')) closePanoGallery(); else closePano();
      }
      else if (e.code === 'ArrowLeft' || e.code === 'KeyA') panoStep(-1);
      else if (e.code === 'ArrowRight' || e.code === 'KeyD') panoStep(1);
      return;
    }
    if ($('panel').classList.contains('on')) {
      if (e.code === 'Escape') closePanel();
      return;
    }
    keys[e.code] = true;
    if (e.code === 'Space') e.preventDefault();
    if (!S.running) return;
    if (e.code === 'KeyE' && !e.repeat) doInteract();
    if (/^Digit[1-6]$/.test(e.code) && !e.repeat) { const hid = HOTBAR_ORDER[Number(e.code.slice(5)) - 1]; if (hid) useItem(hid); }
    if (e.code === 'KeyM') toggleBigMap();
    if (e.code === 'KeyN') toggleNight();
    if (e.code === 'KeyH') doHorn();
    if (e.code === 'KeyV') toggleView();
    if (e.code === 'KeyC') toggleChatPanel();
    if (e.code === 'Enter') { e.preventDefault(); openChatInput(); }
    if (e.code === 'Escape') {
      const mm = $('moremenu'), gal = $('panogal');
      if (mm && mm.classList.contains('on')) setMoreMenu(false);
      else if (gal && !gal.classList.contains('hide')) closePanoGallery();
      else if ($('bigmap').classList.contains('on')) toggleBigMap(false);
      else if ($('panel').classList.contains('on')) closePanel();
      else closeChatInput();
    }
    if (e.code === 'Space') {
      if (S.bball || S.ppg) { if (!e.repeat) doInteract(); return; }
      if (S.mode === 'walk' && P.jumpY <= 0) P.vy = 6.2;
    }
  });
  addEventListener('keyup', (e) => { keys[e.code] = false; });
  addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
  const unlockAudio = () => { Snd.resume(); };
  addEventListener('pointerdown', unlockAudio, { once: true });
  addEventListener('keydown', unlockAudio, { once: true });
  document.addEventListener('visibilitychange', () => { lastT = 0; });

  const cv = renderer.domElement;
  cv.addEventListener('click', () => {
    Snd.resume();
    const gal = $('panogal');
    if (PANO.on || (gal && !gal.classList.contains('hide'))) return;
    if (S.running && !isMobile && document.pointerLockElement !== cv) {
      const p = cv.requestPointerLock();
      if (p && p.catch) p.catch(() => {});
    }
  });
  document.addEventListener('pointerlockchange', () => {
    $('lockhint').classList.toggle('off', document.pointerLockElement === cv || !S.running || isMobile);
  });
  document.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement !== cv || !S.running) return;
    const dx = e.movementX || 0, dy = e.movementY || 0;
    P.pitch = clamp(P.pitch - dy * 0.0021, -1.25, 1.25);
    if (S.mode === 'drive' && car) car.lookYaw = clamp(car.lookYaw - dx * 0.0021, -2.4, 2.4);
    else P.yaw -= dx * 0.0021;
  });

  let lookId = null, lx = 0, ly = 0;
  cv.addEventListener('touchstart', (e) => {
    if (lookId !== null) return;
    const t = e.changedTouches[0];
    if (t.clientX < innerWidth * 0.3) return;
    lookId = t.identifier; lx = t.clientX; ly = t.clientY;
  }, { passive: true });
  cv.addEventListener('touchmove', (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier !== lookId) continue;
      const dx = t.clientX - lx, dy = t.clientY - ly;
      lx = t.clientX; ly = t.clientY;
      P.pitch = clamp(P.pitch - dy * 0.004, -1.2, 1.2);
      if (S.mode === 'drive' && car) car.lookYaw = clamp(car.lookYaw - dx * 0.004, -2.4, 2.4);
      else P.yaw -= dx * 0.004;
    }
  }, { passive: true });
  const endLook = (e) => { for (const t of e.changedTouches) if (t.identifier === lookId) lookId = null; };
  cv.addEventListener('touchend', endLook);
  cv.addEventListener('touchcancel', endLook);
}

function bindJoystick() {
  const joyEl = $('joy'), joyKnob = $('joy-knob');
  let joyId = null;
  const setFrom = (cx, cy) => {
    const r = joyEl.getBoundingClientRect();
    const dx = clamp((cx - (r.left + r.width / 2)) / (r.width / 2), -1, 1);
    const dy = clamp((cy - (r.top + r.height / 2)) / (r.height / 2), -1, 1);
    joy.x = dx; joy.y = dy;
    joyKnob.style.transform = 'translate(' + (dx * 42) + 'px,' + (dy * 42) + 'px)';
  };
  joyEl.addEventListener('touchstart', (e) => {
    const t = e.changedTouches[0]; joyId = t.identifier; setFrom(t.clientX, t.clientY);
    e.preventDefault();
  }, { passive: false });
  joyEl.addEventListener('touchmove', (e) => {
    for (const t of e.changedTouches) if (t.identifier === joyId) setFrom(t.clientX, t.clientY);
    e.preventDefault();
  }, { passive: false });
  const end = (e) => {
    for (const t of e.changedTouches) if (t.identifier === joyId) { joyId = null; joy.x = 0; joy.y = 0; joyKnob.style.transform = ''; }
  };
  joyEl.addEventListener('touchend', end);
  joyEl.addEventListener('touchcancel', end);

  const pedal = (id, key) => {
    const el = $(id);
    const on = (e) => { touch[key] = true; el.classList.add('pressed'); e.preventDefault(); };
    const off = () => { touch[key] = false; el.classList.remove('pressed'); };
    el.addEventListener('touchstart', on, { passive: false });
    el.addEventListener('touchend', off);
    el.addEventListener('touchcancel', off);
    el.addEventListener('mousedown', on);
    el.addEventListener('mouseup', off);
    el.addEventListener('mouseleave', off);
  };
  pedal('pedal-gas', 'gas');
  pedal('pedal-brake', 'brake');
}

// ---------- 移动 ----------
function updateWalk(dt) {
  let mx = 0, mz = 0;
  if (keys.KeyW || keys.ArrowUp) mz += 1;
  if (keys.KeyS || keys.ArrowDown) mz -= 1;
  if (keys.KeyA || keys.ArrowLeft) mx -= 1;
  if (keys.KeyD || keys.ArrowRight) mx += 1;
  mx += joy.x; mz += -joy.y;
  const len = Math.hypot(mx, mz);
  S.moveSpeed = 0;
  if (len > 0.06) {
    const k = Math.min(1, len); mx /= len; mz /= len;
    const run = keys.ShiftLeft || keys.ShiftRight || (isMobile && len > 0.92);
    let speed = (run ? 8.2 : 4.6) * k;
    if (S.buff > 0) speed *= 1.38;
    if (W._rain && !hasItem('umbrella')) speed *= 0.88;
    const fx = -Math.sin(P.yaw), fz = -Math.cos(P.yaw);
    const rx = Math.cos(P.yaw), rz = -Math.sin(P.yaw);
    const stepX = (fx * mz + rx * mx) * speed * dt, stepZ = (fz * mz + rz * mx) * speed * dt;
    const r = 0.5;
    const tryMove = (tx, tz) => {
      const f2 = resolveCircle(tx, tz, r, P.feetY);
      const cx2 = clampWorld(f2[0], true), cz2 = clampWorld(f2[1], false);
      const sup = floorAt(cx2, cz2, P.feetY);
      if (sup < 0) return false;
      P.x = cx2; P.z = cz2;
      if (sup > P.feetY) P.feetY = Math.min(sup, P.feetY + Math.max(0.12, (sup - P.feetY) * Math.min(1, dt * 18)));
      else if (sup < P.feetY) {
        const drop = P.feetY - sup;
        P.feetY = drop <= 0.5 ? Math.max(sup, P.feetY - Math.max(0.08, drop * Math.min(1, dt * 14))) : Math.max(sup, P.feetY - 8 * dt);
      }
      return true;
    };
    const nx = P.x + stepX, nz = P.z + stepZ;
    if (!tryMove(nx, nz)) { if (!tryMove(nx, P.z)) tryMove(P.x, nz); }
    P.bob += speed * dt * 2.1;
    S.moveSpeed = speed;
    Net._moving = true;
    const lk = lakeAt(P.x, P.z);
    if (lk) {
      S.mode = 'swim'; P.jumpY = 0; P.vy = 0; P.feetY = 0; S.rideLean = 0; P.pitch = Math.max(P.pitch, -0.15);
      Snd.door(); toast('下水了 · WASD 游动，游回岸边自动上岸');
      return;
    }
  } else Net._moving = false;
  if (P.jumpY > 0 || P.vy > 0) {
    P.jumpY += P.vy * dt; P.vy -= 20 * dt;
    if (P.jumpY <= 0) { P.jumpY = 0; P.vy = 0; }
  }
}
// ---------- 两轮车：共享单车 / 电瓶车 ----------
function onPaved(x, z) {
  if (!W) return true;
  const plaza = W.geo.landmarks.find((l) => l.k === 'plaza');
  if (plaza && Math.hypot(x - plaza.x, z - plaza.z) < 27) return true;
  for (const r of W.roads) if (segDist(x, z, r) < r.w / 2 + 0.8) return true;
  if (W.court && Math.abs(x - W.court.x) < 14 && Math.abs(z - W.court.z) < 9) return true;
  for (const sh of (W.chargers || [])) if (Math.hypot(x - sh.x, z - sh.z) < 12) return true;
  return false;
}
function rideInput() {
  let throttle = 0;
  if (keys.KeyW || keys.ArrowUp || touch.gas || joy.y < -0.35) throttle = 1;
  else if (keys.KeyS || keys.ArrowDown || touch.brake || joy.y > 0.35) throttle = -1;
  const steer = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + joy.x;
  return { throttle, steer: clamp(steer, -1, 1), sprint: !!(keys.ShiftLeft || keys.ShiftRight), hand: !!keys.Space };
}
function updateRideMove(dt, radius) {
  const fx = -Math.sin(P.yaw), fz = -Math.cos(P.yaw);
  const nx = P.x + fx * S.rideVel * dt, nz = P.z + fz * S.rideVel * dt;
  const f = resolveCircle(nx, nz, radius || 0.56, P.feetY);
  let tx = clampWorld(f[0], true), tz = clampWorld(f[1], false);
  let hit = Math.abs(tx - nx) > 0.02 || Math.abs(tz - nz) > 0.02;
  if (lakeAt(tx, tz)) { hit = true; tx = P.x; tz = P.z; }
  const sup = floorAt(tx, tz, P.feetY);
  if (sup < 0 || sup > P.feetY + 0.36) { hit = true; tx = P.x; tz = P.z; }
  else if (sup > P.feetY) P.feetY = Math.min(sup, P.feetY + Math.max(0.12, (sup - P.feetY) * Math.min(1, dt * 16)));
  else if (sup < P.feetY) P.feetY = Math.max(sup, P.feetY - 8 * dt);
  P.x = tx; P.z = tz;
  return hit;
}
function updateBike(dt) {
  const inp = rideInput();
  const paved = onPaved(P.x, P.z);
  const maxV = (inp.sprint ? 10.6 : 7.8) * (paved ? 1 : 0.7);
  if (inp.throttle > 0) S.rideVel += (inp.sprint ? 7.6 : 5.4) * dt * (S.rideVel < 0 ? 2 : 1);
  else if (inp.throttle < 0) S.rideVel -= 11.5 * dt;
  else S.rideVel -= Math.sign(S.rideVel) * (paved ? 0.95 : 2.3) * dt;
  if (S.rideVel > maxV) S.rideVel = Math.max(maxV, S.rideVel - 6.5 * dt);
  if (S.rideVel < -2.6) S.rideVel = -2.6;
  S.rideSteer = lerp(S.rideSteer, inp.steer, Math.min(1, dt * 7));
  if (Math.abs(S.rideVel) > 0.25) {
    const turn = 1.9 * clamp(Math.abs(S.rideVel) / 3.5, 0.25, 1);
    P.yaw -= S.rideSteer * turn * dt * Math.sign(S.rideVel);
  }
  const hit = updateRideMove(dt, 0.56);
  if (hit && Math.abs(S.rideVel) > 2.2) { S.rideVel *= -0.12; S.shake = Math.max(S.shake, 0.3); Snd.thud(); }
  S.rideLean = lerp(S.rideLean, -S.rideSteer * clamp(Math.abs(S.rideVel) / 6, 0, 1), Math.min(1, dt * 6));
  P.bob += Math.abs(S.rideVel) * dt * 1.15;
  S.moveSpeed = Math.abs(S.rideVel);
  Net._moving = Math.abs(S.rideVel) > 0.4;
  if (P.jumpY > 0 || P.vy > 0) { P.jumpY += P.vy * dt; P.vy -= 20 * dt; if (P.jumpY <= 0) { P.jumpY = 0; P.vy = 0; } }
}
function updateEbike(dt) {
  const inp = rideInput();
  const paved = onPaved(P.x, P.z);
  const pwr = S.ebikePower;
  const boost = inp.sprint && pwr > 0;
  const maxV = pwr > 0 ? (boost ? 12.2 : 9.2) * (paved ? 1 : 0.78) : 2.4;
  if (inp.throttle > 0 && pwr > 0) S.rideVel += (boost ? 8.8 : 5.8) * dt * (S.rideVel < 0 ? 2 : 1);
  else if (inp.throttle < 0) S.rideVel -= 13 * dt;
  else S.rideVel -= Math.sign(S.rideVel) * (paved ? 0.8 : 2.0) * dt;
  if (S.rideVel > maxV) S.rideVel = Math.max(maxV, S.rideVel - 7 * dt);
  if (S.rideVel < -2.6) S.rideVel = -2.6;
  // 充电/耗电
  let charging = false;
  if (W.chargers && W.chargers.length) {
    for (const c of W.chargers) if (Math.hypot(P.x - c.x, P.z - c.z) < 6.5) { charging = true; break; }
  }
  if (charging) {
    S.ebikePower = Math.min(100, S.ebikePower + 30 * dt);
    if (S.time - (S._chgTip || 0) > 9 && S.ebikePower < 99.5) { S._chgTip = S.time; toast('充电桩快充中… ' + Math.round(S.ebikePower) + '%'); }
  } else if (inp.throttle > 0 && pwr > 0) {
    S.ebikePower = Math.max(0, S.ebikePower - (0.7 + 0.95 * Math.abs(S.rideVel) / 9.4) * (boost ? 1.5 : 1) * dt);
    if (S.ebikePower <= 0) { toast('电瓶车没电了！骑回钢棚充电桩快充，或停车慢慢回电'); Snd.door(); }
    else if (S.ebikePower < 18 && !S._lowTip) { S._lowTip = true; toast('电量不多了（' + Math.round(S.ebikePower) + '%），找车棚充电桩'); }
  }
  if (S.ebikePower > 40) S._lowTip = false;
  S.rideSteer = lerp(S.rideSteer, inp.steer, Math.min(1, dt * 7));
  if (Math.abs(S.rideVel) > 0.25) {
    const turn = 1.75 * clamp(Math.abs(S.rideVel) / 3.5, 0.25, 1);
    P.yaw -= S.rideSteer * turn * dt * Math.sign(S.rideVel);
  }
  const hit = updateRideMove(dt, 0.58);
  if (hit && Math.abs(S.rideVel) > 2.2) { S.rideVel *= -0.12; S.shake = Math.max(S.shake, 0.32); Snd.thud(); }
  // 撞到行人
  for (const p of W.peds) {
    if (p.down > 0) continue;
    if (Math.hypot(P.x - p.x, P.z - p.z) < 1.15 && Math.abs(S.rideVel) > 2.8) {
      p.down = 6; p.g.rotation.z = 1.35; S.rideVel *= 0.3;
      S.shake = Math.max(S.shake, 0.6); addWanted(1, '撞到人了');
    }
  }
  S.rideLean = lerp(S.rideLean, -S.rideSteer * clamp(Math.abs(S.rideVel) / 7, 0, 1), Math.min(1, dt * 6));
  P.bob += Math.abs(S.rideVel) * dt * 0.5;
  S.moveSpeed = Math.abs(S.rideVel);
  Net._moving = Math.abs(S.rideVel) > 0.4;
  if (P.jumpY > 0 || P.vy > 0) { P.jumpY += P.vy * dt; P.vy -= 20 * dt; if (P.jumpY <= 0) { P.jumpY = 0; P.vy = 0; } }
}
function updateSit() {
  if (keys.KeyW || keys.KeyA || keys.KeyS || keys.KeyD || keys.ArrowUp || keys.ArrowDown || keys.ArrowLeft || keys.ArrowRight ||
    joy.y < -0.5 || joy.y > 0.5 || joy.x < -0.5 || joy.x > 0.5) {
    standUp(); toast('起身了');
  }
}
function updateSwim(dt) {
  let mx = 0, mz = 0;
  if (keys.KeyW || keys.ArrowUp) mz += 1;
  if (keys.KeyS || keys.ArrowDown) mz -= 1;
  if (keys.KeyA || keys.ArrowLeft) mx -= 1;
  if (keys.KeyD || keys.ArrowRight) mx += 1;
  mx += joy.x; mz += -joy.y;
  const len = Math.hypot(mx, mz);
  S.moveSpeed = 0;
  if (len > 0.06) {
    const k = Math.min(1, len); mx /= len; mz /= len;
    const run = keys.ShiftLeft || keys.ShiftRight || (isMobile && len > 0.92);
    const speed = (run ? 3.8 : 2.5) * k;
    const fx = -Math.sin(P.yaw), fz = -Math.cos(P.yaw), rx = Math.cos(P.yaw), rz = -Math.sin(P.yaw);
    const nx = P.x + (fx * mz + rx * mx) * speed * dt, nz = P.z + (fz * mz + rz * mx) * speed * dt;
    const f = resolveCircle(clampWorld(nx, true), clampWorld(nz, false), 0.45, 0);
    P.x = f[0]; P.z = f[1];
    P.bob += dt * (run ? 5.2 : 3.8);
    S.moveSpeed = speed; Net._moving = true;
  } else Net._moving = false;
  // 游回岸边自动上岸
  let inWater = false;
  for (const lk of W.lakes) {
    const dx = P.x - lk.x, dz = P.z - lk.z, d = Math.hypot(dx, dz);
    if (d < lk.r - 0.15) { inWater = true; break; }
  }
  if (!inWater) {
    S.mode = 'walk'; P.feetY = 0; P.jumpY = 0; P.vy = 0;
    toast('上岸了'); Snd.door();
  }
}

function updateDrive(dt) {
  if (!car) { S.mode = 'walk'; return; }
  const gas = keys.KeyW || keys.ArrowUp || touch.gas || joy.y < -0.35;
  const brake = keys.KeyS || keys.ArrowDown || touch.brake || joy.y > 0.35;
  let steer = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
  steer = clamp(steer + joy.x, -1, 1);
  const hand = keys.Space;
  const cfg = car.cfg || VEH_TYPES.sedan;
  const paved = onPaved(car.x, car.z);
  const sp = Math.abs(car.speed);
  // 油量：开得越快、踩得越狠掉得越快；见底就熄火滑行
  if (car.fuel != null) {
    car.fuel = Math.max(0, car.fuel - (0.045 + sp * 0.013 + (gas ? 0.05 : 0)) * dt);
    if (car.fuel <= 0 && !car._dry) { car._dry = true; Snd.thud(); toast('没油了！车会慢慢停下，停稳后找加油站'); }
    else if (car.fuel > 2) car._dry = false;
    if (car.fuel < 15 && S.time > (S.fuelWarned || 0) && car.fuel > 0) { S.fuelWarned = S.time + 45; toast('油量只剩 ' + Math.round(car.fuel) + '%，顺路去加油站加一点'); }
  }
  const hasFuel = car.fuel == null || car.fuel > 0;

  // 动力：低速扭矩足，接近极速衰减；草地阻力大、极速打折
  const powerK = 1 - clamp(sp / cfg.max, 0, 1) * 0.62;
  if (gas && hasFuel) car.speed += (car.speed < -0.4 ? 16 : cfg.acc * powerK) * dt;
  else if (brake) car.speed -= (car.speed > 0.4 ? 16.5 : 7.5) * dt;
  car.speed *= (1 - (paved ? 0.45 : 1.15) * dt);
  if (hand) car.speed *= (1 - 3.4 * dt);
  if (!hasFuel) car.speed *= (1 - 2.4 * dt);
  car.speed = clamp(car.speed, -8, cfg.max * (paved ? 1 : 0.72));

  car.steer = lerp(car.steer, steer, Math.min(1, dt * 6));
  const drifting = hand && sp > 7;
  if (Math.abs(car.speed) > 0.4) {
    const rate = cfg.steer * clamp(sp / 6, 0.35, 1) * (drifting ? 1.55 : 1);
    car.ang -= car.steer * rate * dt * Math.sign(car.speed);
  }
  if (sp > 3) car.lookYaw = lerp(car.lookYaw, 0, Math.min(1, dt * 1.6));

  const fx = -Math.sin(car.ang), fz = -Math.cos(car.ang);
  const rx = Math.cos(car.ang), rz = -Math.sin(car.ang);
  const slide = drifting ? car.steer * sp * 0.16 : 0;
  let nx = car.x + (fx * car.speed + rx * slide) * dt, nz = car.z + (fz * car.speed + rz * slide) * dt;
  const f = resolveCircle(nx, nz, 1.3, 0);
  if (Math.abs(f[0] - nx) > 0.001 || Math.abs(f[1] - nz) > 0.001) {
    if (Math.abs(car.speed) > 4) { S.shake = Math.max(S.shake, 0.5); addSmoke(car.x, 0.35, car.z, 0, 0, 1.0); }
    if (Math.abs(car.speed) > 6) Snd.thud();
    car.speed *= -0.15;
    nx = car.x; nz = car.z;
  }
  car.x = clampWorld(nx, true); car.z = clampWorld(nz, false);
  const cgy = terrainY(car.x, car.z);
  const gx_ = (terrainY(car.x + 1.2, car.z) - terrainY(car.x - 1.2, car.z)) / 2.4;
  const gz_ = (terrainY(car.x, car.z + 1.2) - terrainY(car.x, car.z - 1.2)) / 2.4;
  const slopeF = -Math.sin(car.ang) * gx_ - Math.cos(car.ang) * gz_;
  const slopeS = Math.cos(car.ang) * gx_ - Math.sin(car.ang) * gz_;
  // 车身姿态：加速抬头、刹车点头、转弯侧倾、坡面贴合
  car.pitch = lerp(car.pitch || 0, (gas ? -0.02 : brake ? 0.032 : 0) + Math.atan(slopeF) * 0.85, Math.min(1, dt * 5));
  car.roll = lerp(car.roll || 0, -car.steer * clamp(sp / 16, 0, 1) * 0.1 + Math.atan(slopeS) * 0.45, Math.min(1, dt * 6));
  car.g.position.set(car.x, cgy, car.z);
  car.g.rotation.order = 'YXZ';
  car.g.rotation.set(car.pitch, car.ang, car.roll);
  for (let wi = 0; wi < car.wheels.length; wi++) {
    const w = car.wheels[wi];
    w.rotation.x += car.speed * dt / (cfg.wy || 0.37);
    w.rotation.y = wi % 2 === 0 ? car.steer * 0.42 : 0; // 前轮跟着方向盘打角度
  }
  // 刹车灯
  if (car.tl) car.tl.emissiveIntensity = (brake || hand) ? 2.2 : 0.75;
  // 漂移烟 / 尾气
  S.smokeCd = (S.smokeCd || 0) - dt;
  if (S.smokeCd <= 0) {
    if (drifting) {
      S.smokeCd = 0.05;
      addSmoke(car.x - fx * 1.5 - rx * 0.75, 0.36, car.z - fz * 1.5 - rz * 0.75, (Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 1.6, 1.05);
    } else if (gas && Math.abs(car.speed) < 6 && Math.abs(car.speed) > 0.2) {
      S.smokeCd = 0.13;
      addSmoke(car.x - fx * (cfg.len / 2 + 0.3), 0.3, car.z - fz * (cfg.len / 2 + 0.3), -fx * 1.4 + (Math.random() - 0.5) * 0.4, -fz * 1.4 + (Math.random() - 0.5) * 0.4, 0.5);
    }
  }
  S.moveSpeed = Math.abs(car.speed);
  Net._moving = Math.abs(car.speed) > 0.5;

  for (const n of W.npcs) {
    if (Math.hypot(car.x - n.x, car.z - n.z) < 3.4 && Math.abs(car.speed) > 4 && S.time - S.lastHit > 1.2) {
      S.lastHit = S.time;
      car.speed *= 0.35; n.dir *= -1;
      S.shake = Math.max(S.shake, 0.8);
      addSmoke(car.x, 0.5, car.z, 0, 0, 1.2);
      addWanted(1, '撞车了');
    }
  }
  for (const p of W.peds) {
    if (p.down > 0) continue;
    if (Math.hypot(car.x - p.x, car.z - p.z) < 1.7 && Math.abs(car.speed) > 3) {
      p.down = 6; p.g.rotation.z = 1.35;
      S.shake = Math.max(S.shake, 0.7);
      addWanted(1, '撞到人了');
    }
  }
}

function updateNpcs(dt) {
  for (const n of W.npcs) {
    const s = n.seg;
    const dx = s.x2 - s.x1, dz = s.z2 - s.z1, L = Math.hypot(dx, dz) || 1;
    n.t += n.dir * n.speed * dt / L;
    if (n.t > 1) { n.t = 1; n.dir = -1; }
    if (n.t < 0) { n.t = 0; n.dir = 1; }
    const ux = dx / L * n.dir, uz = dz / L * n.dir;
    n.x = s.x1 + dx * n.t + (-uz) * 2.4;
    n.z = s.z1 + dz * n.t + ux * 2.4;
    n.ang = Math.atan2(-ux, -uz);
    n.g.position.set(n.x, 0, n.z);
    n.g.rotation.y = n.ang;
    for (const w of n.wheels) w.rotation.x += n.speed * dt / 0.37;
  }
  for (const p of W.peds) {
    if (p.down > 0) {
      p.down -= dt;
      if (p.down <= 0) {
        p.g.rotation.z = 0;
        const f = resolveCircle(p.x + 4, p.z + 4, 0.5, 0);
        p.x = f[0]; p.z = f[1];
      }
      continue;
    }
    if (!p.still) {
      const nx = p.x - Math.sin(p.ang) * p.spd * dt;
      const nz = p.z - Math.cos(p.ang) * p.spd * dt;
      const inside = inRing(W.geo.outline[0], nx, nz);
      const hitB = W.colliders.some((c) => nx > c.x0 - 0.5 && nx < c.x1 + 0.5 && nz > c.z0 - 0.5 && nz < c.z1 + 0.5);
      if (!inside || hitB) { p.ang += Math.PI + (Math.random() - 0.5) * 0.8; }
      else { p.x = nx; p.z = nz; }
      p.phase += dt * (p.spd * (W._rain ? 5.6 : 3.8) + 2.6);
    } else {
      p.phase += dt * 1.3;
    }
    p.g.position.x = p.x; p.g.position.z = p.z;
    let ek = null;
    if (p.emote) { p.emote.t -= dt; if (p.emote.t <= 0) p.emote = null; else ek = p.emote.key; }
    posePed(p.g, !p.still && !ek, p.phase + (ek ? S.time * 2 : 0), dt, 'walk', ek);
    p.g.rotation.y += normAng(p.ang - p.g.rotation.y) * Math.min(1, dt * 8);
  }
}

function updateCops(dt) {
  if (!W) return;
  const px = S.mode === 'drive' && car ? car.x : P.x, pz = S.mode === 'drive' && car ? car.z : P.z;
  if (S.wanted > 0) {
    S.copCd -= dt;
    if (S.copCd <= 0 && W.cops.length < Math.min(4, S.wanted + 1)) {
      spawnCop();
      S.copCd = 1.8;
    }
  }
  for (const c of W.cops) {
    const dx = px - c.x, dz = pz - c.z, d = Math.hypot(dx, dz) || 1;
    const want = Math.atan2(-dx, -dz);
    c.ang += clamp(normAng(want - c.ang), -2.4 * dt, 2.4 * dt);
    const target = d > 9 ? 15 : 8;
    c.speed = lerp(c.speed, target, Math.min(1, dt * 2));
    c.x += -Math.sin(c.ang) * c.speed * dt;
    c.z += -Math.cos(c.ang) * c.speed * dt;
    const cf = resolveCircle(c.x, c.z, 1.3, 0);
    c.x = cf[0]; c.z = cf[1];
    c.g.position.set(c.x, 0, c.z);
    c.g.rotation.y = c.ang;
    for (const w of c.wheels) w.rotation.x += c.speed * dt / 0.37;
    const lg = c.g.userData.lights;
    if (lg) {
      lg[0].material.emissiveIntensity = 0.4 + Math.abs(Math.sin(S.time * 9)) * 2;
      lg[1].material.emissiveIntensity = 2.4 - Math.abs(Math.sin(S.time * 9)) * 2;
    }
    if (d < 6 && (S.mode === 'walk' || (S.mode === 'drive' && Math.abs(car.speed) < 2.5))) S.caught += dt;
    else if (d > 10) S.caught = 0;
  }
  if (S.caught > 1.1) { arrested(); return; }
  if (S.wanted > 0) {
    let nearest = 9999;
    for (const c of W.cops) nearest = Math.min(nearest, Math.hypot(c.x - px, c.z - pz));
    const relax = S.mode === 'sit' ? 2.0 : 1.0;
    S.wantedT -= dt * (nearest > 80 ? 1.5 : 0.25) * relax;
    if (S.wantedT <= 0) {
      S.wanted = 0; updateWantedHud(); clearCops();
      toast('甩掉警察了');
    }
  }
}

// 门自动开关 + 室内灯
function updateDoors(dt) {
  if (!W || !W.doors) return;
  const px = S.mode === 'drive' && car ? car.x : P.x, pz = S.mode === 'drive' && car ? car.z : P.z;
  const py = S.mode === 'drive' ? 0 : P.feetY;
  for (const d of W.doors) {
    const near = py < 2.6 && Math.hypot(px - d.cx, pz - d.cz) < 4.8;
    if (near && !d.near) Snd.door();
    d.near = near;
    const target = near ? 1 : 0;
    if (d.open !== target) d.open = clamp(d.open + clamp(target - d.open, -dt * 4.5, dt * 4.5), 0, 1);
    d.g.rotation.y = d.base + d.open * d.openRot;
  }
  let inRoom = null;
  if (S.mode !== 'drive') inRoom = findInterior(P.x, P.z);
  if (innerLight) {
    if (inRoom) {
      const lv = clamp(Math.round((S.mode === 'drive' ? 0 : P.feetY) / FH), 0, (inRoom.levels || 1) - 1);
      innerLight.position.set(inRoom.cx, lv * FH + Math.min(2.65, Math.max(2.2, inRoom.h - lv * FH - 0.55)), inRoom.cz);
      innerLight.distance = Math.max(inRoom.w, inRoom.d) * 2.3;
      innerLight.intensity = S.night ? 2.5 : 2.0;
    } else innerLight.intensity = 0;
  }
}

function camThirdPerson(baseY, dist) {
  const fx = -Math.sin(P.yaw), fz = -Math.cos(P.yaw);
  let d = dist;
  if (W && insideBuilding(P.x - fx * d, P.z - fz * d) !== insideBuilding(P.x, P.z)) d = 1.7;
  camera.position.set(P.x - fx * d, baseY + 1.05 + P.jumpY, P.z - fz * d);
  camera.rotation.set(clamp(P.pitch - 0.12, -1.1, 1.1), P.yaw, 0);
}
function updateCamera(dt) {
  const spd = S.mode === 'drive' && car ? Math.abs(car.speed)
    : (S.mode === 'bike' || S.mode === 'ebike') ? Math.abs(S.rideVel) : 0;
  let targetFov = 74;
  if (S.mode === 'drive' && car) {
    const cfg = car.cfg || VEH_TYPES.sedan;
    const fx = -Math.sin(car.ang), fz = -Math.cos(car.ang);
    const rx = Math.cos(car.ang), rz = -Math.sin(car.ang);
    const eye = 0.98 + (cfg.wy || 0.37) * 0.55;
    camera.position.set(car.x + fx * 0.25 - rx * 0.36, terrainY(car.x, car.z) + eye, car.z + fz * 0.25 - rz * 0.36);
    camera.rotation.set(P.pitch, car.ang + car.lookYaw, (car.roll || 0) * 0.55);
    targetFov = 74 + clamp(spd - 6, 0, 30) * 0.42;
  } else if (S.mode === 'swim') {
    camera.position.set(P.x, WATER_Y + 0.52 + Math.sin(P.bob) * 0.05, P.z);
    camera.rotation.set(P.pitch, P.yaw, 0);
  } else if (S.mode === 'sit' && S.sitting) {
    const b = S.sitting;
    if (S.view === 1) camThirdPerson(P.feetY + 0.4, 3.8);
    else {
      camera.position.set(b.x, Math.max(0, terrainY(b.x, b.z)) + 1.20 + Math.sin(S.time * 1.3) * 0.004, b.z);
      camera.rotation.set(clamp(P.pitch, -0.7, 0.7), P.yaw, 0);
    }
  } else if (S.mode === 'bike') {
    const bobY = Math.sin(P.bob) * 0.032;
    camera.position.set(P.x, P.feetY + 1.8 + bobY + P.jumpY, P.z);
    camera.rotation.set(P.pitch, P.yaw, S.rideLean * 0.9);
    targetFov = 74 + clamp(spd - 3, 0, 10) * 1.1;
  } else if (S.mode === 'ebike') {
    const bobY = Math.sin(P.bob) * 0.016;
    camera.position.set(P.x, P.feetY + 1.62 + bobY + P.jumpY, P.z);
    camera.rotation.set(P.pitch, P.yaw, S.rideLean * 0.8);
    targetFov = 74 + clamp(spd - 3, 0, 12) * 1.0;
  } else {
    if (S.view === 1) camThirdPerson(P.feetY + 0.62, 4.5);
    else {
      const bobY = Math.sin(P.bob) * 0.045;
      camera.position.set(P.x, P.feetY + 1.68 + bobY + P.jumpY, P.z);
      camera.rotation.set(P.pitch, P.yaw, 0);
    }
  }
  if (Math.abs(targetFov - fovCur) > 0.04) {
    fovCur = lerp(fovCur, targetFov, Math.min(1, dt * 3.5));
    if (Math.abs(camera.fov - fovCur) > 0.03) { camera.fov = fovCur; camera.updateProjectionMatrix(); }
  }
  if (bikeBar) {
    bikeBar.visible = S.mode === 'bike' || S.mode === 'ebike';
    if (bikeBar.visible) {
      bikeBar.userData.dash.visible = S.mode === 'ebike';
      bikeBar.position.y = S.mode === 'ebike' ? -0.335 : -0.295;
      bikeBar.rotation.z = S.rideLean * 0.9;
    }
  }
  if (S.shake > 0) {
    camera.position.x += (Math.random() - 0.5) * S.shake * 0.5;
    camera.position.y += (Math.random() - 0.5) * S.shake * 0.3;
    S.shake = Math.max(0, S.shake - dt * 2.5);
  }
  const px = S.mode === 'drive' && car ? car.x : P.x, pz = S.mode === 'drive' && car ? car.z : P.z;
  const so = S.sunOff || { x: -55, y: 95, z: 42 };
  sun.position.set(px + so.x, so.y, pz + so.z);
  sun.target.position.set(px, 0, pz);
  sun.target.updateMatrixWorld();
  if (skyMesh) skyMesh.position.set(px, 0, pz);
  if (skyDuskMesh) skyDuskMesh.position.set(px, 0, pz);
  if (skyNightMesh) skyNightMesh.position.set(px, 0, pz);
  if (sunSprite) sunSprite.position.set(px + so.x * 8.5, so.y * 8.5 + 30, pz + so.z * 8.5);
}

function doHorn() { if (S.mode === 'bike' || S.mode === 'ebike') Snd.bell(); else Snd.horn(); }
let curInteract = null;
function updatePrompt() {
  if (!W) return;
  const btn = $('btn-use'), prompt = $('prompt');
  let icon = '✋', label = '互动', text = '', hot = false;
  if (S.classing) {
    $('use-icon').textContent = '📖'; $('use-label').textContent = '上课中';
    btn.classList.remove('hot'); prompt.innerHTML = '';
    prompt.appendChild(document.createTextNode('上课中：《' + S.classing.course + '》 ' + Math.ceil(S.classing.t) + ' 秒，别走开'));
    prompt.classList.add('on');
    return;
  }
  if (S.task) {
    $('use-icon').textContent = S.task.icon || '✋'; $('use-label').textContent = S.task.label + '中';
    btn.classList.remove('hot'); prompt.innerHTML = '';
    prompt.appendChild(document.createTextNode(S.task.label + '中…再坚持 ' + Math.ceil(S.task.t) + ' 秒，别走开'));
    prompt.classList.add('on');
    return;
  }
  if (S.run) {
    $('use-icon').textContent = '🏃'; $('use-label').textContent = '冲刺中';
    btn.classList.remove('hot'); prompt.innerHTML = '';
    prompt.appendChild(document.createTextNode('冲刺中…还剩 ' + Math.ceil(S.run.t) + ' 秒，冲向红旗'));
    prompt.classList.add('on');
    return;
  }
  if (S.bball) {
    const holding = S.bball.holder === 'me' && S.bball.ball.state === 'held';
    icon = '🏀'; label = holding ? (S.bball.charging ? '出手' : '蓄力') : (S.bball.mode === 'duel' ? '抢断' : '等球');
    text = isMobile ? (holding ? (S.bball.charging ? '点「出手」' : '点「蓄力」') : '跑过去捡球 / 防守') : (holding ? (S.bball.charging ? '再按一次 空格 出手' : '按一下 空格 蓄力，再按一次出手') : (S.bball.mode === 'duel' ? '靠近对手按 空格 抢断' : '等球回来'));
    hot = holding || (S.bball.mode === 'duel' && S.bball.holder === 'ai');
    $('use-icon').textContent = icon; $('use-label').textContent = label;
    btn.classList.toggle('hot', hot); prompt.innerHTML = '';
    prompt.appendChild(document.createTextNode(text)); prompt.classList.add('on');
    return;
  }
  if (S.ppg) {
    icon = '🏓'; label = S.ppg.phase === 'serve' ? '发球' : '接球'; text = S.ppg.phase === 'toPlayer' ? '球到跟前时按 空格 / 点「接球」' : '盯住球，等它飞过来'; hot = true;
    $('use-icon').textContent = icon; $('use-label').textContent = label;
    btn.classList.toggle('hot', hot); prompt.innerHTML = '';
    prompt.appendChild(document.createTextNode(text)); prompt.classList.add('on');
    return;
  }
  if (S.mode === 'drive') { icon = '🚗'; label = '下车'; text = '下车'; hot = true; }
  else if (S.mode === 'bike') { icon = '🚲'; label = '还车'; text = '还车'; hot = true; }
  else if (S.mode === 'ebike') { icon = '🛵'; label = '停车'; text = '停车 · 电量 ' + Math.round(S.ebikePower) + '%'; hot = true; }
  else if (S.mode === 'sit') { icon = '🚶'; label = '起身'; text = '起身'; hot = true; }
  else if (S.mode === 'swim') { icon = '🏊'; label = '游泳'; text = '游泳中 · 游回岸边自动上岸'; hot = false; }
  else {
    const it = pickInteract();
    if (it) {
      curInteract = it; icon = it.icon; label = it.short; text = it.label; hot = true;
    } else {
      curInteract = null;
      const near = findNearCar();
      if (near) { icon = '🚗'; label = '上车'; text = '上车'; hot = true; }
      else {
        const rp = nearRemote();
        if (rp) { icon = '✋'; label = '击掌'; text = '和 ' + rp.name + ' 击个掌'; hot = true; }
      }
    }
  }
  $('use-icon').textContent = icon;
  $('use-label').textContent = label;
  btn.classList.toggle('hot', hot);
  prompt.innerHTML = '';
  if (text) {
    if (!isMobile) { const k = document.createElement('kbd'); k.textContent = 'E'; prompt.appendChild(k); prompt.appendChild(document.createTextNode(text)); }
    else prompt.appendChild(document.createTextNode('点右边「' + label + '」' + text));
  }
  prompt.classList.toggle('on', !!text);
}
function updateSpeedo() {
  let kmh = 0, gear = '步行';
  if (S.mode === 'drive' && car) { kmh = Math.round(Math.abs(car.speed) * 3.6); const gn = (car.cfg && car.cfg.name) || '车'; gear = gn + ' · ' + (car.speed < -0.5 ? 'R' : car.speed > 0.5 ? 'D' : 'P') + ' · 油 ' + Math.round(car.fuel == null ? 100 : car.fuel) + '%'; }
  else if (S.mode === 'bike') { kmh = Math.round((S.moveSpeed || 0) * 3.6); gear = '单车'; }
  else if (S.mode === 'ebike') { kmh = Math.round((S.moveSpeed || 0) * 3.6); gear = '电瓶 ' + Math.round(S.ebikePower) + '%'; }
  else if (S.mode === 'swim') { kmh = Math.round((S.moveSpeed || 0) * 3.6); gear = '游泳'; }
  else if (S.mode === 'sit') { gear = '休息'; }
  else { kmh = Math.round((S.moveSpeed || 0) * 3.6); gear = S.buff > 0 ? '步行·加速' : '步行'; }
  $('spd-num').textContent = kmh;
  $('gear').textContent = gear;
  const fw = $('fuelwrap'), fb = $('fuel-fill');
  if (fw && fb) {
    let v = -1, col = '#8fd0b0';
    if (S.mode === 'drive' && car) { v = car.fuel == null ? 100 : car.fuel; col = v < 18 ? '#e0705f' : v < 40 ? '#e8bf7a' : '#8fd0b0'; }
    else if (S.mode === 'ebike') { v = S.ebikePower; col = v < 18 ? '#e0705f' : v < 40 ? '#e8bf7a' : '#8fd0b0'; }
    if (v >= 0) { fw.style.display = 'block'; fb.style.width = clamp(v, 0, 100) + '%'; fb.style.background = col; } else fw.style.display = 'none';
  }
}

// ---------------- 时间流逝与昼夜 ----------------
const TIME_RATES = [0, 0.5, 1, 4];
const TIME_RATE_NAMES = ['暂停', '慢', '正常', '快'];
let _nyc = null;
function clockStr(h) {
  h = ((h == null ? S.clock : h) % 24 + 24) % 24;
  const hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
  return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
}
function skyState(h) {
  h = ((h % 24) + 24) % 24;
  let nightK;
  if (h < 5.2 || h >= 20.2) nightK = 1;
  else if (h < 7.0) nightK = 1 - (h - 5.2) / 1.8;
  else if (h < 17.4) nightK = 0;
  else nightK = (h - 17.4) / 2.8;
  nightK = clamp(nightK, 0, 1);
  const dusk = Math.max(0, 1 - Math.abs(h - 6.5) / 1.25) + Math.max(0, 1 - Math.abs(h - 18.15) / 1.45);
  const duskK = clamp(dusk, 0, 1) * (1 - nightK * 0.5);
  return { nightK, duskK, dayK: 1 - nightK, elev: Math.max(0, Math.sin(clamp((h - 6) / 12, 0, 1) * Math.PI)) };
}
function applyClock() {
  if (!renderer || !scene) return;
  if (!_nyc) {
    _nyc = {
      bgD: new THREE.Color(0x9fc3d6), bgN: new THREE.Color(0x0a1322), bgK: new THREE.Color(0xd08463),
      fogD: new THREE.Color(0xb9cdd6), fogN: new THREE.Color(0x0b1422), fogK: new THREE.Color(0xc9907a),
      sunD: new THREE.Color(0xfff0d2), sunK: new THREE.Color(0xff9558), sunN: new THREE.Color(0x93aee0),
      hemiD: new THREE.Color(0xbdd7ee), hemiN: new THREE.Color(0x2c3e5e),
      gndD: new THREE.Color(0x5f6b4c), gndN: new THREE.Color(0x1b2529),
      winD: new THREE.Color(0x9ec6df), winN: new THREE.Color(0x23405c),
      tmp: new THREE.Color(), tmp2: new THREE.Color()
    };
  }
  const st = skyState(S.clock);
  const { nightK, duskK, dayK } = st;
  const lightK = clamp(nightK + duskK * 0.42, 0, 1);
  const c = _nyc, t = c.tmp, t2 = c.tmp2;
  // 天色 / 雾
  t.copy(c.bgN).lerp(c.bgD, dayK);
  if (duskK > 0) t.lerp(c.bgK, duskK * 0.5);
  if (!scene.background || !scene.background.isColor) scene.background = new THREE.Color();
  scene.background.copy(t);
  t2.copy(c.fogN).lerp(c.fogD, dayK);
  if (duskK > 0) t2.lerp(c.fogK, duskK * 0.45);
  if (!scene.fog || !scene.fog.isFogExp2) scene.fog = new THREE.FogExp2(0xb9cdd6, 0.0009);
  scene.fog.color.copy(t2);
  scene.fog.density = lerp(0.00155, 0.00086, dayK);
  // 太阳 / 月亮位置
  const az = clamp((S.clock - 6) / 12, -0.12, 1.12) * Math.PI;
  if (nightK < 0.7) S.sunOff = { x: Math.cos(az) * 88, y: 10 + st.elev * 112, z: 44 };
  else S.sunOff = { x: -48, y: 74, z: -34 };
  t.copy(c.sunD).lerp(c.sunK, clamp(duskK * 1.15, 0, 1)).lerp(c.sunN, nightK);
  sun.color.copy(t);
  sun.intensity = nightK > 0.7 ? 0.42 : (0.42 + st.elev * 1.78 * (1 - duskK * 0.22));
  hemi.color.copy(c.hemiD).lerp(c.hemiN, nightK);
  hemi.groundColor.copy(c.gndD).lerp(c.gndN, nightK);
  const wd = 1 - (S.weatherDim || 0) * 0.34;
  sun.intensity *= wd;
  hemi.intensity = lerp(0.36, 0.92, dayK) * wd;
  amb.intensity = lerp(0.24, 0.5, dayK) * wd;
  scene.fog.density *= 1 + (S.weatherDim || 0) * 0.9;
  renderer.toneMappingExposure = lerp(1.0, 1.09, dayK);
  // 天空叠层：晚霞 / 夜空
  if (skyDuskMesh) { skyDuskMesh.material.opacity = clamp(duskK * 0.8, 0, 1); skyDuskMesh.visible = duskK > 0.02; }
  if (skyNightMesh) { skyNightMesh.material.opacity = clamp(nightK * 1.05, 0, 1); skyNightMesh.visible = nightK > 0.02; }
  if (sunSprite) sunSprite.visible = nightK < 0.85;
  // 灯、窗、水
  for (const k in FMAT) FMAT[k].emissiveIntensity = lightK * 1.15;
  MAT.bulb.emissiveIntensity = 0.25 + lightK * 2.4;
  if (MAT.lampGlow) MAT.lampGlow.opacity = 0.14 + lightK * 0.3;
  if (MAT.matWinPanel) {
    MAT.matWinPanel.color.copy(c.winD).lerp(c.winN, nightK);
    MAT.matWinPanel.emissiveIntensity = lightK * 0.62;
  }
  if (W && W.waterMats) for (const m of W.waterMats) m.uniforms.uNight.value = nightK;
  S.night = nightK > 0.55;
  const nb = $('btn-night'); if (nb) nb.classList.toggle('on', S.night);
  const stEl = $('st-time');
  if (stEl) {
    const ph = S.clock >= 5 && S.clock < 7.5 ? '🌅' : S.clock >= 7.5 && S.clock < 17.5 ? '☀️' : S.clock >= 17.5 && S.clock < 19.5 ? '🌇' : '🌙';
    stEl.textContent = ph + ' ' + clockStr() + (S.timeRate === 0 ? ' ⏸' : '');
  }
}
function setNight(on) { S.clock = on ? 21.0 : 9.5; applyClock(); }
function toggleNight() { S.clock = S.night ? 9.5 : 21.0; applyClock(); toast(S.night ? '拨到夜里 21:00，路灯和窗都亮了' : '拨到上午 09:30，天亮了'); }
function setClock(h) { S.clock = ((h % 24) + 24) % 24; applyClock(); }
function openTimePanel() {
  if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) {} }
  const rateBtns = [];
  for (let i = 0; i < TIME_RATES.length; i++) {
    rateBtns.push({ label: (S.timeRate === TIME_RATES[i] ? '✓ ' : '') + TIME_RATE_NAMES[i], primary: S.timeRate === TIME_RATES[i], act: () => { S.timeRate = TIME_RATES[i]; closePanel(); applyClock(); toast('时间流速：' + TIME_RATE_NAMES[i]); } });
  }
  const jump = (h, name) => ({ label: name, act: () => { setClock(h); closePanel(); toast('时间拨到 ' + clockStr() + ' · ' + name); } });
  panel('时间 · ' + clockStr(), '现在 ' + clockStr() + ' · 流速「' + TIME_RATE_NAMES[Math.max(0, TIME_RATES.indexOf(S.timeRate))] + '」，正常速度一天约 24 分钟',
    '时间会自己走：清晨起雾，傍晚有晚霞，入夜后路灯、窗户和宿舍灯陆续亮起来。\n想慢慢逛就调「慢」或「暂停」，赶着看夜景就点下面的时间直接拨过去。',
    [jump(7.4, '清晨 07:25'), jump(12.5, '正午 12:30'), jump(18.2, '傍晚 18:10'), jump(21.2, '夜晚 21:10'), ...rateBtns, { label: '关闭', act: closePanel }]);
}

function updateExtras(dt) {
  if (!W) return;
  updateQuiz(dt);
  // 约会：到点 + 到场判定
  if (S.date) {
    S.date.t -= dt;
    const r = S.rom;
    if (S.date.t <= 0) { const nm = r ? r.name : 'TA'; S.date = null; evClear(); toast('约会迟到了，' + nm + '在原地等了一会儿先回去了'); }
    else {
      const d = Math.hypot(P.x - S.date.x, P.z - S.date.z);
      const sec = (S.date.t * 2) | 0;
      if (sec !== S.date._sec) { S.date._sec = sec; evCard('约会中 · ' + (r ? r.name : ''), '去' + S.date.n + ' · 还剩 ' + Math.ceil(S.date.t) + ' 秒 · ' + Math.round(d) + ' 米'); }
      if (d < 6.5 && S.mode === 'walk') romDateDone();
    }
  }
  // 搭档待机 / 表情
  const w = W.partner;
  if (w) {
    w.phase += dt * 1.3;
    if (w.emote) { w.emoteT -= dt; if (w.emoteT <= 0) w.emote = null; }
    w.ped.position.x = w.x; w.ped.position.z = w.z;
    posePed(w.ped, false, w.phase + (w.emote ? S.time * 2 : 0), dt, 'walk', w.emote);
  }
  // 玩家自己（第三人称）
  const pp = W.playerPed;
  if (pp) {
    const can = S.view === 1 && (S.mode === 'walk' || S.mode === 'sit') && S.running;
    pp.visible = can;
    if (can) {
      const sit = S.mode === 'sit';
      pp.position.set(P.x, P.feetY + P.jumpY + (sit ? 0.43 : 0), P.z);
      pp.rotation.y = P.yaw;
      if (S.emoteT > 0) S.emoteT -= dt;
      const em = S.emoteT > 0 ? S.emoteKey : null;
      posePed(pp, !sit && !em && S.moveSpeed > 0.4, P.bob + (em || (!sit && S.moveSpeed > 0.4) ? 0 : S.time * 1.4), dt, sit ? 'sit' : 'walk', em);
    }
  }
  // 恋人每日早餐红包（每天一次，早上 7 点后）
  if (S.rom && S.rom.lover && W.partner && S.clock >= 7 && S.clock < 10 && S._giftDay !== S.dayCount) {
    const d = Math.hypot(P.x - W.partner.x, P.z - W.partner.z);
    if (d < 7) { S._giftDay = S.dayCount; earn(10, '恋人 · 早餐红包'); S.rep += 1; updateStats(); toast(S.rom.name + ' 给你带了份早餐 · +¥10 · 声望 +1'); }
  }
}

// ---------------- 联机互动：表情动作 / 击掌 / 约赛 ----------------
const EMOTES = { wave: ['👋', '挥手'], clap: ['👏', '鼓掌'], dance: ['🕺', '跳舞'], photo: ['📷', '拍照'], cheer: ['💪', '加油'], hi5: ['✋', '击掌'] };
function doEmote(key) {
  closePanel();
  const e = EMOTES[key]; if (!e) return;
  if (Net.connected) Net.send({ type: 'relay', ch: 'emote', key });
  S.emoteT = 1.8; S.emoteKey = key;
  if (W && W.peds) for (const p of W.peds) {
    if (p.down > 0) continue;
    if (Math.hypot(p.x - P.x, p.z - P.z) < 5.5) { p.emote = { key: key === 'dance' ? 'clap' : (key === 'clap' ? 'clap' : (key === 'photo' ? 'photo' : 'wave')), t: 1.8 }; p.ang = Math.atan2(-(P.x - p.x), -(P.z - p.z)); }
  }
  if (key === 'wave' || key === 'clap' || key === 'cheer') Snd.beep(640 + Math.random() * 160, 0.06, 'sine', 0.05);
  toast(e[0] + ' ' + e[1] + (Net.connected ? ' · 房间里的人能看到' : ' · 单机也能做动作'));
}
function openEmotePanel() {
  if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (ez) {} }
  const keys = ['wave', 'clap', 'dance', 'photo', 'cheer'];
  panel('打个招呼', Net.connected ? '房间里的人能看到你的动作' : '单机也能做动作，连上房间后别人就能看到',
    '选一个动作，联机的同学头顶会冒气泡、人也会跟着动。\n走近同学按 E 还能击掌，对方也会收到提示。',
    keys.map((k) => ({ label: EMOTES[k][0] + ' ' + EMOTES[k][1], act: () => doEmote(k) })).concat([{ label: '取消', act: closePanel }]));
}
function onRelay(m) {
  if (!m || !m.ch) return;
  if (m.ch === 'game') { onGameRelay(m); return; }
  if (m.ch === 'emote') {
    if (m.id === Net.id) return;
    const r = Net.remotes.get(m.id); if (!r) return;
    r.emote = { key: m.key, t: 2.6 };
    const e = EMOTES[m.key];
    Net.showBubble(m.id, e ? e[0] + ' ' + e[1] : '👋');
    return;
  }
  if (m.ch === 'hi5') {
    if (m.to !== Net.id) return;
    const r = Net.remotes.get(m.id);
    if (r) { r.emote = { key: 'cheer', t: 1.8 }; Net.showBubble(m.id, '✋ 击掌！'); }
    Snd.beep(760, 0.07, 'sine', 0.06);
    toast('和 ' + (m.name || '同学') + ' 击了个掌');
    if (S.time > (S.hi5Cd || 0)) { S.hi5Cd = S.time + 8; S.rep += 1; updateStats(); }
    return;
  }
}
function nearRemote() {
  if (!Net.remotes || !Net.remotes.size) return null;
  let best = null, bd = 2.5;
  for (const r of Net.remotes.values()) {
    const g = r.av.g;
    const d = Math.hypot(P.x - g.position.x, P.z - g.position.z);
    if (d < bd && Math.abs(P.feetY - g.position.y) < 1.8) { bd = d; best = r; }
  }
  return best;
}
function highFive(r) {
  if (!r) return;
  if (S.time < (S.hi5Cd || 0)) { toast('刚击过掌，等一会儿'); return; }
  S.hi5Cd = S.time + 4;
  Net.send({ type: 'relay', ch: 'hi5', to: r.id });
  r.emote = { key: 'cheer', t: 1.6 };
  Net.showBubble(r.id, '✋ 击掌！');
  Snd.beep(820, 0.07, 'sine', 0.06);
  S.rep += 1; updateStats();
  toast('和 ' + r.name + ' 击了个掌 · 声望 +1');
}

// ---------------- 联机 ----------------
const PUB_ROOM = { nanhu: 'NH001', mafangshan: 'MF001', yujiatou: 'YJ001' };
const Net = {
  ws: null, id: null, code: '', connected: false, want: null, remotes: new Map(),
  lastSync: 0, retryTimer: null, retryCount: 0, roomCampus: '', pendingRoster: null, _moving: false, _offlineShown: false,
  connect(opts) {
    Net.want = { room: opts.room, name: opts.name, campus: opts.campus };
    if (Net.ws) { const old = Net.ws; Net.ws = null; old.onopen = old.onmessage = old.onclose = old.onerror = null; try { old.close(); } catch (e) {} }
    clearTimeout(Net.retryTimer);
    Net.connected = false; Net.id = null;
    let ws;
    try {
      if (!location.host) throw new Error('no host');
      // 镜像站：联机房间沿用原来的 WorkBuddy 后端（原站 sharecode 作为回退）
      const wsSc = (location.search.match(/[?&]sharecode=([^&]+)/) || [])[1] || window.__WHUT_SC || 'K43VXOZBLP';
      ws = new WebSocket('wss://whut-night-walk.app.workbuddy.host/ws?sharecode=' + encodeURIComponent(wsSc));
    } catch (e) { Net.offlineNote('联机服务连不上，先单机逛，不影响玩；点「更多 → 房间」可手动重连。'); return; }
    Net.ws = ws;
    ws.onopen = () => { if (Net.ws !== ws) return; Net.send({ type: 'join', code: opts.room, name: opts.name, mode: 'freeroam', campus: opts.campus }); };
    ws.onmessage = (ev) => { if (Net.ws !== ws) return; let m; try { m = JSON.parse(ev.data); } catch (e) { return; } Net.onMsg(m); };
    ws.onclose = () => {
      if (Net.ws !== ws) return;
      Net.ws = null;
      const was = Net.connected;
      Net.connected = false; Net.id = null;
      setOnline(1);
      const delays = [1200, 2500, 5000];
      if (was) addChatLine('系统', '和房间断开了，正在重连…', null, true);
      if (S.running && Net.want && Net.retryCount < 3) {
        const delay = delays[Math.min(Net.retryCount, delays.length - 1)];
        Net.retryCount++;
        clearTimeout(Net.retryTimer);
        Net.retryTimer = setTimeout(() => { if (S.running && Net.want) Net.connect(Net.want); }, delay);
      } else if (Net.want) {
        Net.offlineNote(was ? '重连几次没成功，已经回到单机；点「更多 → 房间」可以手动重连。' : '联机服务没连上，先单机逛，不影响玩；点「更多 → 房间」可以手动重连。');
      }
    };
    ws.onerror = () => { /* 连接失败会接着触发 onclose，在那里统一处理重试 */ };
  },
  offlineNote(msg) {
    if (Net._offlineShown) return;
    Net._offlineShown = true;
    addChatLine('系统', msg || '联机没连上，先单机逛，不影响玩；点「更多 → 房间」可以手动重连。', null, true);
    setOnline(1);
  },
  close(manual) {
    if (manual) Net.want = null;
    clearTimeout(Net.retryTimer);
    if (Net.ws) { const old = Net.ws; Net.ws = null; old.onopen = old.onmessage = old.onclose = old.onerror = null; try { old.close(); } catch (e) {} }
    Net.connected = false; Net.id = null;
    Net.clearRemotes();
  },
  send(obj) { if (Net.ws && Net.ws.readyState === 1) { try { Net.ws.send(JSON.stringify(obj)); } catch (e) {} } },
  onMsg(m) {
    if (m.type === 'welcome') {
      Net.id = m.id; Net.connected = true; Net.retryCount = 0; Net._offlineShown = false;
      Net.code = m.code; S.roomCode = m.code; Net.roomCampus = m.campus || S.campusKey;
      if (Net.want) Net.want.room = m.code;
      const roster = m.players || [];
      if (m.campus && GEO[m.campus] && m.campus !== S.campusKey) {
        Net.pendingRoster = roster;
        setOnline(roster.length);
        addChatLine('系统', '房间 ' + m.code + ' 在' + GEO[m.campus].name + '，这就过去…', null, true);
        if (S.running) switchCampus(m.campus, true);
        return;
      }
      Net.clearRemotes();
      roster.forEach((p) => { if (p.id !== Net.id) Net.addRemote(p); });
      setOnline(roster.length);
      addChatLine('系统', '进了房间 ' + m.code + '（' + (GEO[m.campus] ? GEO[m.campus].name : '') + '），在线 ' + S.online + ' 人。把房间码告诉同学，就能进来一起逛。', null, true);
      return;
    }
    if (Net.pendingRoster && m.type === 'snapshot') { Net.roomCampus = Net.roomCampus || ''; }
    if (!Net.connected) return;
    if (m.type === 'snapshot') {
      const list = m.players || [];
      for (const p of list) {
        if (p.id === Net.id) continue;
        let r = Net.remotes.get(p.id);
        if (!r) { Net.addRemote(p); r = Net.remotes.get(p.id); }
        if (r) {
          r.tx = p.x; r.ty = p.y || 0; r.tz = p.z; r.ry = p.ry || 0; r.act = p.act || 'walk'; r.moving = !!p.moving;
          if (p.look && p.look.join(',') !== r.lookKey) { r.lookKey = p.look.join(','); Net.applyLook(r, p.look); }
        }
      }
      for (const id of Array.from(Net.remotes.keys())) {
        if (!list.some((p) => p.id === id)) Net.removeRemote(id);
      }
      const n = Net.remotes.size + 1;
      if (n !== S.online) setOnline(n);
      return;
    }
    if (m.type === 'player_join') {
      if (m.player && m.player.id !== Net.id) {
        Net.addRemote(m.player);
        addChatLine('系统', (m.player.name || '同学') + ' 进了校园', null, true);
      }
      return;
    }
    if (m.type === 'player_leave') {
      Net.removeRemote(m.id);
      if (m.name) addChatLine('系统', m.name + ' 离开了', null, true);
      return;
    }
    if (m.type === 'chat') {
      const isMe = m.id === Net.id;
      addChatLine((m.name || '同学') + (isMe ? '（我）' : ''), m.text, m.skin || '#e8bf7a', false);
      if (!isMe) {
        Net.showBubble(m.id, m.text);
        const ae = document.activeElement;
        const reading = (ae && ae.id === 'chat-input') || (isMobile && document.body.classList.contains('chatopen'));
        if (!reading) noteUnread();
      }
      Snd.msg();
      return;
    }
    if (m.type === 'relay') { onRelay(m); return; }
    if (m.type === 'error') { addChatLine('系统', m.message || '联机出了点问题', null, true); return; }
  },
  clearRemotes() {
    for (const id of Array.from(Net.remotes.keys())) Net.removeRemote(id);
    setOnline(1);
  },
  addRemote(p) {
    if (!W || !p || p.id === Net.id || Net.remotes.has(p.id)) return;
    if (Net.roomCampus && Net.roomCampus !== S.campusKey) return;
    const av = makeAvatar(p.name || '同学', p.skin || '#8fd0b0', p.look);
    av.g.position.set(p.x || 0, p.y || 0, p.z || 0);
    av.g.rotation.y = p.ry || 0;
    W.group.add(av.g);
    Net.remotes.set(p.id, {
      id: p.id, name: p.name || '同学', skin: p.skin || '#8fd0b0', av, lookKey: p.look ? p.look.join(',') : '',
      tx: p.x || 0, ty: p.y || 0, tz: p.z || 0, ry: p.ry || 0, act: p.act || 'walk', moving: false, bob: Math.random() * 6, bubble: null, bubbleT: 0, emote: null
    });
    setOnline(Net.remotes.size + 1);
  },
  removeRemote(id) {
    const r = Net.remotes.get(id); if (!r) return;
    if (r.bubble) { r.av.g.remove(r.bubble); if (r.bubble.material.map) r.bubble.material.map.dispose(); r.bubble.material.dispose(); }
    if (W && r.av.g.parent === W.group) W.group.remove(r.av.g);
    Net.remotes.delete(id);
    setOnline(Net.remotes.size + 1);
  },
  showBubble(id, text, big) {
    const r = Net.remotes.get(id); if (!r) return;
    const str = String(text || '').slice(0, 18);
    const c = document.createElement('canvas'); c.width = 256; c.height = 84;
    const g = c.getContext('2d');
    g.font = 'bold 26px "PingFang SC","Microsoft YaHei",sans-serif';
    const tw = Math.min(236, g.measureText(str).width + 30);
    g.fillStyle = 'rgba(248,244,234,.95)';
    g.beginPath();
    if (g.roundRect) g.roundRect((256 - tw) / 2, 12, tw, 48, 14); else g.rect((256 - tw) / 2, 12, tw, 48);
    g.fill();
    g.fillStyle = '#1d2630'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(str, 128, 37, 218);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    sp.scale.set(3.2, 1.05, 1); sp.position.y = 3.05;
    if (r.bubble) { r.av.g.remove(r.bubble); if (r.bubble.material.map) r.bubble.material.map.dispose(); r.bubble.material.dispose(); }
    r.av.g.add(sp); r.bubble = sp; r.bubbleT = 4.5;
  },
  applyLook(r, look) {
    const av = r.av;
    try { const np = makePed(look[1], avatarPedOpts(look, r.name)); if (av.ped && av.ped.parent) av.ped.parent.remove(av.ped); av.g.add(np); av.ped = np; } catch (e) {}
  },
  update(dt) {
    for (const r of Net.remotes.values()) {
      const g = r.av.g;
      const k = Math.min(1, dt * 8);
      g.position.x = lerp(g.position.x, r.tx, k);
      g.position.y = lerp(g.position.y, r.ty, k);
      g.position.z = lerp(g.position.z, r.tz, k);
      g.rotation.y += normAng(r.ry - g.rotation.y) * Math.min(1, dt * 10);
      const drive = r.act === 'drive';
      r.av.car.visible = drive; r.av.ped.visible = !drive;
      r.av.tag.position.y = drive ? 2.95 : 2.25;
      const p2 = r.av.ped;
      if (r.moving && !drive && r.act !== 'sit') r.bob += dt * 9.5; else r.bob += dt * 1.3;
      p2.position.x = 0; p2.position.z = 0;
      posePed(p2, r.moving && !drive && r.act !== 'sit', r.bob, dt, r.act, r.emote ? r.emote.key : null);
      if (r.emote) {
        r.emote.t -= dt;
        if (r.emote.t <= 0) { r.emote = null; p2.rotation.z = 0; p2.position.y = 0; }
      }
      if (r.bubble) {
        r.bubbleT -= dt;
        if (r.bubbleT <= 0) {
          g.remove(r.bubble);
          if (r.bubble.material.map) r.bubble.material.map.dispose();
          r.bubble.material.dispose();
          r.bubble = null;
        }
      }
    }
  }
};
function netTick() {
  if (!Net.connected || !Net.id) return;
  if (S.time - Net.lastSync < 0.1) return;
  Net.lastSync = S.time;
  const drive = S.mode === 'drive' && car;
  const px = drive ? car.x : P.x, pz = drive ? car.z : P.z;
  const ry = S.mode === 'sit' && S.sitting ? S.sitting.ry + Math.PI : drive ? car.ang : P.yaw;
  Net.send({ type: 'sync', p: {
    x: px, y: drive ? 0 : P.feetY, z: pz, ry,
    moving: drive ? Math.abs(car.speed) > 0.5 : !!Net._moving, sprint: false, act: S.mode, look: outfitLook()
  } });
}

// ---------------- 主循环 ----------------
let lastT = 0;
// ================= v13：720° 实景全景（取自 720yun 武汉理工大学全景） =================
const PANO = {
  on: false, scene: null, cam: null, mats: null, box: null, cur: null, list: [], yaw: 0, pitch: 0,
  fov: 95, tFov: 95, drag: null, tok: 0, cache: {}
};
function panoList() { return Array.isArray(window.PANO_SCENES) ? window.PANO_SCENES : []; }
function panoCampusName(c) { return c === 'mafangshan' ? '马房山校区' : c === 'yujiatou' ? '余家头校区' : '南湖校区'; }
function panoDisplayName(n) {
  const map = { '锚（雕像）': '船锚雕像', '遐思园陶瓷景观': '遐思园 · 陶瓷景观' };
  if (map[n]) return map[n];
  if (/^陶瓷公园\d+$/.test(n)) return '陶瓷公园';
  return n;
}
function shareSuffix() {
  const sc = (location.search.match(/[?&]sharecode=([^&]+)/) || [])[1] || window.__WHUT_SC || '';
  return sc ? '?sharecode=' + encodeURIComponent(decodeURIComponent(sc)) : '';
}
function panoShareSuffix() { return shareSuffix(); }
function panoUrl(id, face) { return 'pano/' + id + '_' + face + '.jpg' + panoShareSuffix(); }
function bindPanoPointer() {
  const cv = renderer.domElement;
  if (cv.__panoBound) return; cv.__panoBound = true;
  cv.addEventListener('pointerdown', (e) => {
    if (!PANO.on) return;
    PANO.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0 };
    try { cv.setPointerCapture(e.pointerId); } catch (err) {}
    e.preventDefault();
  });
  cv.addEventListener('pointermove', (e) => {
    if (!PANO.on || !PANO.drag || PANO.drag.id !== e.pointerId) return;
    const dx = e.clientX - PANO.drag.x, dy = e.clientY - PANO.drag.y;
    PANO.drag.x = e.clientX; PANO.drag.y = e.clientY; PANO.drag.moved += Math.abs(dx) + Math.abs(dy);
    PANO.yaw += dx * 0.0034;
    PANO.pitch = clamp(PANO.pitch + dy * 0.0034, -1.2, 1.2);
  });
  const up = (e) => { if (PANO.drag && PANO.drag.id === e.pointerId) PANO.drag = null; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', (e) => {
    if (!PANO.on) return;
    e.preventDefault();
    PANO.tFov = clamp(PANO.tFov + e.deltaY * 0.03, 46, 104);
  }, { passive: false });
}
function initPano() {
  if (PANO.scene) return;
  PANO.scene = new THREE.Scene();
  PANO.cam = new THREE.PerspectiveCamera(95, innerWidth / innerHeight, 0.1, 2000);
  PANO.cam.rotation.order = 'YXZ';
  PANO.mats = ['r', 'l', 'u', 'd', 'b', 'f'].map(() => new THREE.MeshBasicMaterial({ color: 0x93a7b6, toneMapped: false, side: THREE.BackSide }));
  PANO.box = new THREE.Mesh(new THREE.BoxGeometry(600, 600, 600), PANO.mats);
  PANO.scene.add(PANO.box);
  bindPanoPointer();
}
function loadPanoScene(sc) {
  initPano();
  const tok = ++PANO.tok;
  const order = ['r', 'l', 'u', 'd', 'b', 'f'];
  const loader = new THREE.TextureLoader();
  let settled = 0, loaded = 0, failed = 0;
  const lo = $('pano-load');
  const name = panoDisplayName(sc.n);
  const settle = () => {
    if (tok !== PANO.tok) return;
    settled++;
    if (settled < 6) return;
    if (!lo) return;
    if (failed === 0) { lo.classList.add('hide'); return; }
    if (loaded >= 3) {
      lo.classList.add('hide');
      toast('「' + name + '」有画面没加载出来，可以切换别的点位');
    } else {
      lo.textContent = '「' + name + '」实景暂时打不开，可点底部切换其它点位';
      lo.classList.remove('hide');
    }
  };
  order.forEach((f, i) => {
    const cached = PANO.cache[sc.id + f];
    const apply = (t) => {
      if (tok !== PANO.tok) return;
      t.colorSpace = THREE.SRGBColorSpace; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
      // BoxGeometry 从内部看会把贴图左右镜像，这里翻转回来，六面接缝才对得上
      t.wrapS = THREE.RepeatWrapping; t.repeat.x = -1; t.offset.x = 1;
      if (i === 2 || i === 3) { t.center.set(0.5, 0.5); t.rotation = Math.PI; } // 顶面/底面在立方体上倒置 180°
      const mat = PANO.mats[i];
      if (mat.map && mat.map !== t) mat.map.dispose();
      mat.map = t; mat.color.set(0xffffff); mat.needsUpdate = true;
    };
    if (cached) { apply(cached); loaded++; settle(); return; }
    loader.load(panoUrl(sc.id, f), (t) => {
      if (tok !== PANO.tok) { t.dispose(); return; }
      PANO.cache[sc.id + f] = t; apply(t); loaded++; settle();
    }, undefined, () => { failed++; settle(); });
  });
}
function openPano(id) {
  const list = panoList();
  if (!list.length) { toast('实景数据没加载出来'); return; }
  const sc = list.find((p) => p.id === Number(id)) || list[0];
  initPano();
  Snd.resume();
  if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) {} }
  PANO.list = list.filter((p) => p.c === sc.c);
  PANO.on = true; PANO.cur = sc; PANO.drag = null;
  const D = Math.PI / 180;
  PANO.yaw = -(sc.h || 0) * D;
  PANO.pitch = (sc.v || 0) * D;
  PANO.fov = PANO.tFov = clamp(sc.fov || 95, 72, 104);
  document.body.classList.add('pano-open');
  $('pano').classList.remove('hide');
  const gal = $('panogal'); if (gal) gal.classList.add('hide');
  const pClose = $('pano-close'); if (pClose) { try { pClose.focus({ preventScroll: true }); } catch (e) {} }
  const lo = $('pano-load'); if (lo) { lo.textContent = '实景加载中…'; lo.classList.remove('hide'); }
  const tt = $('pano-title'); if (tt) tt.innerHTML = '<b>' + panoDisplayName(sc.n) + '</b><span>' + panoCampusName(sc.c) + ' · 720° 实景</span>';
  renderPanoThumbs();
  loadPanoScene(sc);
}
function closePano() {
  PANO.on = false; PANO.drag = null;
  document.body.classList.remove('pano-open');
  const el = $('pano'); if (el) el.classList.add('hide');
}
function panoStep(dir) {
  if (!PANO.list.length) return;
  let i = PANO.list.findIndex((p) => PANO.cur && p.id === PANO.cur.id);
  if (i < 0) i = 0;
  i = (i + dir + PANO.list.length) % PANO.list.length;
  openPano(PANO.list[i].id);
}
function updatePano(dt) {
  if (!PANO.cur) return;
  if (!PANO.drag) PANO.yaw -= dt * 0.028;
  PANO.pitch = clamp(PANO.pitch, -1.2, 1.2);
  PANO.fov += (PANO.tFov - PANO.fov) * Math.min(1, dt * 8);
  if (Math.abs(PANO.cam.fov - PANO.fov) > 0.02) { PANO.cam.fov = PANO.fov; PANO.cam.updateProjectionMatrix(); }
  PANO.cam.rotation.y = PANO.yaw;
  PANO.cam.rotation.x = PANO.pitch;
}
function renderPanoThumbs() {
  const box = $('pano-thumbs'); if (!box) return;
  box.innerHTML = '';
  PANO.list.forEach((p) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'pano-chip' + (PANO.cur && p.id === PANO.cur.id ? ' on' : '');
    el.textContent = panoDisplayName(p.n);
    el.onclick = () => openPano(p.id);
    box.appendChild(el);
  });
  const idx = PANO.list.findIndex((p) => PANO.cur && p.id === PANO.cur.id);
  const cnt = $('pano-count'); if (cnt) cnt.textContent = (idx + 1) + ' / ' + PANO.list.length;
}
function openPanoGallery(campus) {
  const list = panoList();
  if (!list.length) { toast('实景数据没加载出来'); return; }
  if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) {} }
  const tabs = $('pg-tabs'), grid = $('pg-grid');
  if (!tabs || !grid) return;
  const cur = campus || S.campusKey || 'nanhu';
  const campuses = [['nanhu', '南湖校区'], ['mafangshan', '马房山校区'], ['yujiatou', '余家头校区']];
  tabs.innerHTML = '';
  campuses.forEach(([ck, cn]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pg-tab' + (ck === cur ? ' on' : '');
    b.textContent = cn + '（' + list.filter((p) => p.c === ck).length + '）';
    b.onclick = () => openPanoGallery(ck);
    tabs.appendChild(b);
  });
  grid.innerHTML = '';
  list.filter((p) => p.c === cur).forEach((p) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'pg-item'; b.setAttribute('aria-label', '打开实景：' + panoDisplayName(p.n));
    const th = document.createElement('span'); th.className = 'pg-thumb';
    const thumbUrl = panoUrl(p.id, 'f');
    th.style.backgroundImage = 'url("' + thumbUrl + '")';
    const probe = new Image();
    probe.onerror = () => { if (th.parentNode) { th.classList.add('bad'); th.textContent = '缩略图暂缺'; } };
    probe.src = thumbUrl;
    const nm = document.createElement('b'); nm.textContent = panoDisplayName(p.n);
    const sub = document.createElement('i'); sub.textContent = '720° 实景';
    b.appendChild(th); b.appendChild(nm); b.appendChild(sub);
    b.onclick = () => { const g = $('panogal'); if (g) g.classList.add('hide'); openPano(p.id); };
    grid.appendChild(b);
  });
  const c = $('pg-count'); if (c) c.textContent = String(list.length);
  $('panogal').classList.remove('hide');
  const gClose = $('pg-close'); if (gClose) { try { gClose.focus({ preventScroll: true }); } catch (e) {} }
}
function closePanoGallery() { const g = $('panogal'); if (g) g.classList.add('hide'); }

let qStep = 0, fpsAcc = 0, fpsFrames = 0, frameErrs = 0, frameErrT = 0;
function reportFrameError(err) {
  const t = (window.performance && performance.now) ? performance.now() : Date.now();
  if (t - frameErrT > 3000) frameErrs = 0;
  frameErrT = t; frameErrs++;
  if (frameErrs === 1) {
    try { console.warn('frame error:', err); } catch (e) {}
    toast('刚才有个小问题，已经自动跳过，可以继续玩');
  }
  if (frameErrs === 120) showFatal('crash', err && err.message);
}
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, lastT ? (now - lastT) / 1000 : 0.016);
  lastT = now;
  if (PANO.on) { updatePano(dt); renderer.render(PANO.scene, PANO.cam); return; }
  if (!S.running || !W) return;
  try {
  S.time += dt; S.frame++;
  // 时间流逝：正常速度 1 秒 = 游戏里 1 分钟（一天 24 分钟）
  if (S.timeRate > 0) {
    const pc = S.clock;
    S.clock = (S.clock + dt * S.timeRate / 60) % 24;
    if (S.clock < pc) S.dayCount = (S.dayCount || 0) + 1;
    S.clockAcc += dt * S.timeRate;
    if (S.clockAcc >= 1.1) { S.clockAcc = 0; applyClock(); }
  }
  if (S.buff > 0) S.buff = Math.max(0, S.buff - dt);
  if (S.mode === 'walk') updateWalk(dt);
  else if (S.mode === 'bike') updateBike(dt);
  else if (S.mode === 'ebike') updateEbike(dt);
  else if (S.mode === 'drive') updateDrive(dt);
  else if (S.mode === 'sit') updateSit();
  else if (S.mode === 'swim') updateSwim(dt);
  if (S.mode !== 'ebike') S.ebikePower = Math.min(100, S.ebikePower + 1.4 * dt);
  updateNpcs(dt);
  updateCops(dt);
  updateMission(dt);
  updateClassRun(dt);
  updateTask(dt);
  updateBasketball(dt);
  updatePingpong(dt);
  updateContest(dt);
  updateEvents(dt);
  updateExtras(dt);
  updatePickups(dt);
  updateDoors(dt);
  Net.update(dt);
  netTick();
  updateCamera(dt);
  if (S.mode === 'drive' && car) Snd.engine(car.speed, true);
  else if (S.mode === 'ebike') Snd.engine(Math.abs(S.rideVel) * 0.55, true);
  else Snd.engine(0, false);
  let copNear = false;
  if (S.wanted > 0) {
    const px0 = S.mode === 'drive' && car ? car.x : P.x, pz0 = S.mode === 'drive' && car ? car.z : P.z;
    for (const c of W.cops) if (Math.hypot(c.x - px0, c.z - pz0) < 95) { copNear = true; break; }
  }
  Snd.siren(copNear, dt);
  if (headlight) headlight.intensity = (S.night && S.mode === 'drive') ? 4.2 : 0;
  if (W.beam && W.beam.visible) {
    W.beamGem.rotation.y += dt * 1.2;
    W.beamGem.position.y = 22 + Math.sin(S.time * 2) * 1.5;
    const sc = 1 + Math.sin(S.time * 3) * 0.06;
    W.beam.scale.set(sc, 1, sc);
  }
  for (const st of W.statues) st.rotation.y += dt * 0.5;
  if (W.jets) for (let i = 0; i < W.jets.length; i++) W.jets[i].scale.y = 0.78 + 0.32 * Math.abs(Math.sin(S.time * 2.6 + i * 0.8));
  if (W.waterMats) for (const m of W.waterMats) m.uniforms.uTime.value = S.time;
  if (MAT.grassBlade.userData.shader) MAT.grassBlade.userData.shader.uniforms.uWind.value = S.time;
  if (MAT.reed && MAT.reed.userData.shader) MAT.reed.userData.shader.uniforms.uWind.value = S.time;
  updateAmbience(dt);
  updateV11(dt);
  if (S.frame % 2 === 0) { drawMinimap(); updateNav(); }
  if (S.frame % 5 === 0) updatePrompt();
  updateSpeedo();
  renderer.render(scene, camera);
  // 掉帧自动降级：先降像素比，再关实时阴影
  fpsAcc += dt; fpsFrames++;
  if (fpsAcc >= 2.5) {
    const fps = fpsFrames / fpsAcc; fpsAcc = 0; fpsFrames = 0;
    if (fps < 27 && qStep < 2 && S.running) {
      qStep++;
      if (qStep === 1) {
        renderer.setPixelRatio(1); renderer.setSize(innerWidth, innerHeight);
        toast('画面有点卡，已自动降低渲染分辨率');
      } else {
        renderer.shadowMap.enabled = false; sun.castShadow = false;
        toast('还是有点卡，已关掉实时阴影');
      }
    }
  }
  } catch (err) { reportFrameError(err); }
}

// ---------------- 启动 / 切换 ----------------
let loadWatchdog = 0;
function showLoading(text) {
  $('loading-txt').textContent = text || '加载中…';
  $('loading').classList.remove('hide');
}
function hideLoading() { clearTimeout(loadWatchdog); $('loading').classList.add('hide'); }

function start(key) {
  Snd.resume();
  const nameEl = $('in-name'), roomEl = $('in-room');
  let name = ((nameEl && nameEl.value) || '').trim().slice(0, 12);
  if (!name) name = '同学' + (100 + Math.floor(Math.random() * 900));
  S.playerName = name;
  try { localStorage.setItem('whut_fr_name', name); } catch (e) {}
  let rc = (((roomEl && roomEl.value) || '').toUpperCase().replace(/[^A-Z0-9]/g, '')).slice(0, 5);
  const custom = rc.length === 5;
  if (!custom) rc = PUB_ROOM[key] || 'NH001';
  S.desiredRoom = rc; S.customRoom = custom;
  $('menu').classList.add('hide');
  $('hud').classList.remove('hide');
  showLoading('正在搭建 ' + GEO[key].name + '…');
  buildWorld(key, () => {
    hideLoading();
    updateStats();
    $('lockhint').classList.toggle('off', isMobile);
    toast(isMobile ? '点「互动」：上学 · 骑车 · 打球 · 进楼 · 聊天' : '按 E 互动：进楼 / 上课 / 打球 / 骑车 / 上车；点右上角时间可调时间流速');
    startNet();
    setTimeout(() => { if (S.running && !S.msn) newMission(); }, 1600);
  });
}
function startNet() {
  if (!location.host) { addChatLine('系统', '本地文件模式，单机游玩', null, true); return; }
  Net.retryCount = 0; Net._offlineShown = false;
  Net.connect({ room: S.desiredRoom, name: S.playerName || '同学', campus: S.campusKey });
}
function switchCampus(key, fromNet) {
  if (!GEO[key]) return;
  if (key === S.campusKey && W) { if (!fromNet) toast('就在这个校区'); return; }
  S.running = false;
  toggleBigMap(false); closePanel(); closeChatInput();
  if (S.mode === 'drive') leaveCarToGround();
  if (S.mode === 'bike') endBike();
  if (S.mode === 'ebike') endEbike();
  S.mode = 'walk'; S.sitting = null; P.feetY = 0; P.jumpY = 0; P.vy = 0;
  showLoading('正在搭建 ' + GEO[key].name + '…');
  buildWorld(key, () => {
    hideLoading();
    toast('来到 ' + GEO[key].name);
    updateStats();
    if (fromNet) {
      if (Net.pendingRoster) {
        Net.clearRemotes();
        Net.pendingRoster.forEach((p) => { if (p.id !== Net.id) Net.addRemote(p); });
        setOnline(Net.remotes.size + 1);
        Net.pendingRoster = null;
        addChatLine('系统', '到了' + GEO[key].name + '的房间 ' + Net.code + '，在线 ' + S.online + ' 人。', null, true);
      }
    } else {
      const rc = PUB_ROOM[key] || 'NH001';
      S.desiredRoom = rc; S.customRoom = false;
      if (Net.want) Net.connect({ room: rc, name: S.playerName || '同学', campus: key });
    }
  });
}
function showRoomPanel() {
  const names = [S.playerName || '我'];
  for (const r of Net.remotes.values()) names.push(r.name);
  const code = Net.code || '单机';
  const btns = [];
  if (Net.connected) {
    btns.push({ label: '复制房间码', primary: true, act: () => copyText(code) });
    btns.push({ label: '复制邀请链接', primary: true, act: () => {
      const sc = (location.search.match(/[?&]sharecode=([^&]+)/) || [])[1] || window.__WHUT_SC || '';
      const q = new URLSearchParams();
      if (sc) q.set('sharecode', decodeURIComponent(sc));
      q.set('room', code); q.set('autojoin', '1'); q.set('campus', S.campusKey);
      copyText(location.origin + location.pathname.replace(/[^/]*$/, '') + '?' + q.toString());
    } });
  }
  else btns.push({ label: '重新连接', primary: true, act: () => { closePanel(); Net.retryCount = 0; Net._offlineShown = false; startNet(); } });
  btns.push({ label: '关闭', act: closePanel });
  panel('联机房间',
    Net.connected ? '房间码 ' + code + ' · 在线 ' + S.online + ' 人' : '现在单机',
    Net.connected ? ('房间里：' + names.join('、') + '\n把房间码或邀请链接发给同学，他打开就能进这间房一起逛。') : '现在连不上联机服务，点「重新连接」再试一次；连不上也可以先单机逛。',
    btns);
}
function copyText(text) {
  closePanel();
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => toast('房间码已复制：' + text)).catch(() => toast('房间码：' + text));
    } else toast('房间码：' + text);
  } catch (e) { toast('房间码：' + text); }
}

function bindUI() {
  document.querySelectorAll('.campus-opt').forEach((el) => {
    el.addEventListener('click', () => {
      document.querySelectorAll('.campus-opt').forEach((x) => { x.classList.remove('on'); x.setAttribute('aria-pressed', 'false'); });
      el.classList.add('on'); el.setAttribute('aria-pressed', 'true');
    });
  });
  $('btn-start').addEventListener('click', () => {
    Snd.resume();
    const sel = document.querySelector('.campus-opt.on');
    start(sel ? sel.dataset.campus : 'nanhu');
  });
  $('btn-how').addEventListener('click', () => {
    panel('怎么玩', '第一人称/第三人称 · 真人联机 · 校园开放世界',
      '移动：WASD 走，Shift 跑，鼠标转头，空格跳，E 互动；V 切第一/第三人称（第三人称能看到自己的衣服）。点顶部时间拨时间、调流速。\n' +
      '衣服：广场「校园文创 · 衣帽间」买衣服（默认绿卫衣，白T、夹克、衬衫、粉卫衣等 8 套），买完自动穿上并在第三人称预览，联机同学也能看到。\n' +
      '背包与便利店：奶茶、花束、巧克力、折叠伞、笔记本、能量饮料；奶茶/巧克力/能量饮料能吃喝加速，笔记本换复习点，雨伞下雨自动撑，花和奶茶能送人。\n' +
      '恋爱：广场边找林小满（各校区名字不同），聊天、送礼物、约散步加好感，70 以上可表白；在一起后每天有早餐红包，约会还有补贴。\n' +
      '学习：教室听课 +3 复习点、自习 +1；教学楼一楼门口参加期末考试（5 题，60 分及格，拿学分、奖金、声望）；三楼实验室做实验推进课题，100% 发表论文拿科研津贴。\n' +
      '竞赛：公告栏报名——学科竞赛、创新创业大赛、校园定向赛（120 秒跑 4 点），按成绩发奖状和奖金，奖状数在背包里能看到。\n' +
      '车与电：路边轿车/两厢/SUV/面包/皮卡/跑车/警车按 E 上车；汽车有油量（右下角油量条），开得快掉得快，没油会熄火，开去环路边的加油站加（加满 ¥20）；电瓶车有电量，车棚充电桩或加油站快充。\n' +
      '校园：楼都能进，每层功能不同；篮球场有练习/1v1/联机赛，乒乓球台有练球/11 分制/联机擂台；湖里能游泳、喂鸭子，校车站直达各站；时间会流逝，入夜灯亮，偶尔阵雨、路演、寻物、招新、试吃、荧光夜跑。\n' +
      '联机：房间码发给同学，聊天、表情动作、走近按 E 击掌、联机球赛比分同步。',
      [{ label: '知道了', primary: true, act: closePanel }]);
  });
  const moneyEl = document.querySelector('.stat.money');
  if (moneyEl) {
    moneyEl.style.pointerEvents = 'auto'; moneyEl.style.cursor = 'pointer';
    moneyEl.title = '点开看钱包';
    moneyEl.addEventListener('click', () => { Snd.resume(); showWallet(); });
  }
  const timeEl = $('stat-time');
  if (timeEl) timeEl.addEventListener('click', () => { Snd.resume(); openTimePanel(); });
  $('btn-use').addEventListener('click', doInteract);
  $('btn-mission').addEventListener('click', () => { if (!S.msn) newMission(); else toast('正在去 ' + currentTarget().n); });
  $('btn-chat').addEventListener('click', toggleChatPanel);
  $('btn-room').addEventListener('click', showRoomPanel);
  $('btn-switch').addEventListener('click', () => {
    const list = Object.keys(GEO);
    switchCampus(list[(list.indexOf(S.campusKey) + 1) % list.length]);
  });
  $('btn-night').addEventListener('click', toggleNight);
  const viewBtn = $('btn-view'); if (viewBtn) viewBtn.addEventListener('click', () => { Snd.resume(); toggleView(); });
  const panoBtn = $('btn-pano'); if (panoBtn) panoBtn.addEventListener('click', () => { Snd.resume(); openPanoGallery(); });
  const panoMenuBtn = $('btn-pano-menu'); if (panoMenuBtn) panoMenuBtn.addEventListener('click', () => { Snd.resume(); openPanoGallery(); });
  const panoCloseBtn = $('pano-close'); if (panoCloseBtn) panoCloseBtn.addEventListener('click', closePano);
  const panoListBtn = $('pano-list-btn'); if (panoListBtn) panoListBtn.addEventListener('click', () => { openPanoGallery(PANO.cur && PANO.cur.c); });
  const panoPrevBtn = $('pano-prev'); if (panoPrevBtn) panoPrevBtn.addEventListener('click', () => panoStep(-1));
  const panoNextBtn = $('pano-next'); if (panoNextBtn) panoNextBtn.addEventListener('click', () => panoStep(1));
  const pgCloseBtn = $('pg-close'); if (pgCloseBtn) pgCloseBtn.addEventListener('click', closePanoGallery);
  const pgBg = $('panogal'); if (pgBg) pgBg.addEventListener('click', (e) => { if (e.target === pgBg) closePanoGallery(); });
  document.querySelectorAll('.cbtn').forEach((b) => { if (!b.getAttribute('aria-label')) b.setAttribute('aria-label', b.title || b.textContent.trim()); });
  const moreBtn = $('btn-more'), moreMenu = $('moremenu');
  if (moreBtn && moreMenu) {
    moreBtn.addEventListener('click', (e) => { e.stopPropagation(); Snd.resume(); setMoreMenu(!moreMenu.classList.contains('on')); });
    moreMenu.addEventListener('click', (e) => { if (e.target.closest('.cbtn')) setMoreMenu(false); });
    document.addEventListener('pointerdown', (e) => {
      if (!moreMenu.classList.contains('on')) return;
      if (moreMenu.contains(e.target) || moreBtn.contains(e.target)) return;
      setMoreMenu(false);
    }, true);
  }
  const bagBtn = $('btn-bag'); if (bagBtn) bagBtn.addEventListener('click', () => { Snd.resume(); openBagPanel(); });
  const hornBtn = $('btn-horn'); if (hornBtn) hornBtn.addEventListener('click', doHorn);
  $('btn-exit').addEventListener('click', () => { if (Net.want) Net.close(true); location.href = 'index.html' + shareSuffix(); });
  $('map-expand').addEventListener('click', () => toggleBigMap(true));
  $('bm-close').addEventListener('click', () => toggleBigMap(false));

  const inp = $('chat-input');
  $('chat-send').addEventListener('click', () => { sendChat(inp.value); inp.value = ''; if (isMobile) closeChatInput(); else inp.blur(); });
  inp.addEventListener('keydown', (e) => {
    if (e.code === 'Enter') {
      e.preventDefault(); e.stopPropagation();
      sendChat(inp.value); inp.value = '';
      if (isMobile) closeChatInput(); else inp.blur();
    } else if (e.code === 'Escape') { inp.blur(); if (isMobile) document.body.classList.remove('chatopen'); }
  });
  inp.addEventListener('focus', () => { clearUnread(); document.body.classList.add('chatopen'); });
  inp.addEventListener('blur', () => { if (isMobile) document.body.classList.remove('chatopen'); });
  $('btn-emote').addEventListener('click', () => { Snd.resume(); openEmotePanel(); });
}

// ---------------- Boot ----------------
function webglOK() {
  try {
    if (!window.WebGLRenderingContext) return false;
    const cv = document.createElement('canvas');
    return !!(cv.getContext('webgl2') || cv.getContext('webgl') || cv.getContext('experimental-webgl'));
  } catch (e) { return false; }
}
function showFatal(kind, detail) {
  const conf = {
    webgl: {
      title: '3D 场景无法启动',
      desc: '当前设备或浏览器没能开启图形加速（WebGL），校园画面画不出来。',
      tips: ['换用最新版的 Chrome、Edge 或 Safari 再试', '在浏览器设置里打开「硬件加速」后重启浏览器', '更新显卡驱动，或换一台设备打开']
    },
    load: {
      title: '资源没加载完整',
      desc: '页面脚本或校园数据没有下载成功，可能是网络不稳或资源暂时不可用。',
      tips: ['检查网络连接后点「重试」', '在微信里打开的，可以点右上角「在浏览器打开」', '还是不行的话，稍后再来']
    },
    timeout: {
      title: '搭建校园超时了',
      desc: '等了十几秒，校园还没搭好，可能是设备比较吃力或者内存紧张。',
      tips: ['点「重试」再搭一次', '关掉其他占资源的标签页后重试', '还不行就换一台性能好一点的设备']
    },
    crash: {
      title: '页面出了点意外',
      desc: '运行时遇到了一个错误，校园没能继续运行。' + (detail ? '（' + String(detail).slice(0, 80) + '）' : ''),
      tips: ['点「重试」重新进入', '如果反复出现，换一个浏览器试试']
    }
  }[kind] || { title: '页面出了点意外', desc: '遇到一个未知错误。', tips: ['点「重试」重新进入'] };
  try { S.running = false; } catch (e) {}
  if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) {} }
  try { if (Net && Net.want) Net.close(true); } catch (e) {}
  ['loading', 'menu', 'hud', 'pano', 'panogal', 'bigmap'].forEach((id) => { const el = $(id); if (el) el.classList.add('hide'); });
  const p = $('panel'); if (p) p.classList.remove('on');
  document.body.classList.remove('pano-open');
  const t = $('fatal-title'), d = $('fatal-desc'), ul = $('fatal-tips'), f = $('fatal'), bk = $('fatal-back');
  if (!f) return;
  if (t) t.textContent = conf.title;
  if (d) d.textContent = conf.desc;
  if (ul) { ul.innerHTML = ''; conf.tips.forEach((x) => { const li = document.createElement('li'); li.textContent = x; ul.appendChild(li); }); }
  if (bk) bk.href = 'index.html' + shareSuffix();
  f.classList.remove('hide');
  const rb = $('fatal-retry'); if (rb) { try { rb.focus({ preventScroll: true }); } catch (e) {} }
}
window.__showFatal = showFatal;

function boot() {
  if (typeof THREE === 'undefined' || !window.CAMPUS_GEO) { showFatal('load'); return; }
  if (!webglOK()) { showFatal('webgl'); return; }
  try {
    initThree();
    initMaterials();
    bindInput();
    bindJoystick();
    bindUI();
  } catch (err) {
    try { console.error(err); } catch (e) {}
    showFatal(/webgl|context/i.test(String(err && err.message)) ? 'webgl' : 'crash', err && err.message);
    return;
  }
  if (isMobile) document.body.classList.add('mobile');
  try { const n = localStorage.getItem('whut_fr_name'); if (n && $('in-name')) $('in-name').value = n; } catch (e) {}
  // 入口页 / 邀请链接带进来的参数：校区、昵称、房间码、自动进入
  let qp = null;
  try { qp = new URLSearchParams(location.search); } catch (e) { qp = null; }
  const qCampus = qp ? qp.get('campus') : '';
  if (qCampus && GEO[qCampus]) {
    document.querySelectorAll('.campus-opt').forEach((x) => {
      const on = x.dataset.campus === qCampus;
      x.classList.toggle('on', on); x.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  const qName = qp ? (qp.get('name') || '').trim().slice(0, 12) : '';
  if (qName && $('in-name')) $('in-name').value = qName;
  const qRoom = qp ? (qp.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) : '';
  if (qRoom && $('in-room')) $('in-room').value = qRoom;
  const back = $('back-link');
  if (back) back.href = 'index.html' + shareSuffix();
  $('loading').classList.add('hide');
  const panoCnt = $('pg-count'); if (panoCnt) panoCnt.textContent = String(panoList().length || 0);
  setOnline(1);
  // 从大厅或邀请链接带参进来：直接开搭，不再让人在游戏菜单里重复选一遍校区和昵称
  const auto = !!(qp && (qp.get('autojoin') === '1' || qp.get('auto') === '1') && !window.__FR_AUTO);
  if (auto) {
    window.__FR_AUTO = true;
    const k = (qCampus && GEO[qCampus]) ? qCampus : 'nanhu';
    $('menu').classList.add('hide');
    setTimeout(() => start(k), 30);
  } else {
    $('menu').classList.remove('hide');
  }
  requestAnimationFrame(frame);
}

window.__FR = {
  S, P, keys, joy, Net, SLAB,
  get W() { return W; },
  get car() { return car; },
  get scene() { return scene; },
  get renderer() { return renderer; },
  get camera() { return camera; },
  get PANO() { return PANO; },
  get QSTEP() { return typeof qStep !== 'undefined' ? qStep : 0; },
  api: { start, switchCampus, newMission, doInteract, toggleNight, setNight, setClock, applyClock, openTimePanel, addWanted, teleportTo, showRoomPanel, sendChat, pickInteract, openBusPanel, floorAt, findInterior, standUp, closePanel, terrainY, resolveCircle, FH, startEbike, endEbike, startBike, endBike, enterCar, leaveCarToGround, addSmoke, onPaved, shootHoop, doPullup, startBasketball, endBasketball, startPingpong, endPingpong, startEvent, endEvent, startRandomEvent, doEmote, openEmotePanel, openBallPanel, openPingpongPanel, bballPress, ppgPress, contestReport, evConcertWatch, evLostPick, evLostReturn, evTasting, evRunJoin, feedDucks, openEmotePanel,
    openShopPanel, openBagPanel, openPedPanel, openRomancePanel, openExamPanel, openCompPanel, startQuiz, openFuelPanel, toggleView, refreshPlayerPed, romTalk, romGiftPanel, romDate, romConfess, addResearch, useItem, addItem, outfitLook, startOrient, updateSpeedo, openPano, closePano, openPanoGallery, panoStep, setMoreMenu, showFatal, toggleMore: () => setMoreMenu(!$('moremenu').classList.contains('on')) }
};

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

})();
