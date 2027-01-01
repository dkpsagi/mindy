import * as THREE from './vendor/three.module.min.js';

// Real-Time 3D Studio Diorama Engine (Three.js r170 WebGL)
// Zero external dependencies, 100% offline, gentle camera orbit, 60s auto-reel.
// v40: studio reflections (PMREM), soft contact shadows, gradient backdrops, drifting dust,
// damped camera and crossfades between scenes.
const SCENE_DURATION_MS = 60000;
const FADE_MS = 420;

let canvas = null;
let renderer = null;
let camera = null;
let currentTaskId = 'default';
let sceneIndex = 0;
let sceneStartedAt = performance.now();
let activeState = null; // { scene, update(t, cam), bg }
let rafId = null;
let lastW = 0;
let lastH = 0;
let envTexture = null;
let lastFrame = 0;
let fadeTimer = null;
const rig = new THREE.PerspectiveCamera(); // scenes steer this; the real camera follows smoothly
const bgCache = new Map();
let dotSprite = null;

function disposeScene(state) {
  if (!state || !state.scene) return;
  state.scene.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
      else obj.material.dispose();
    }
  });
}

function stdMat(color, roughness = 0.42, metalness = 0.08, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
}

function physMat(color, extra = {}) {
  return new THREE.MeshPhysicalMaterial({ color, roughness: 0.15, metalness: 0.0, ...extra });
}

// Soft studio lighting baked into an environment map for glossy reflections
function getEnvironment() {
  if (envTexture || !renderer) return envTexture;
  const pm = new THREE.PMREMGenerator(renderer);
  const studio = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(20, 12, 20), new THREE.MeshBasicMaterial({ color: 0x1b2423, side: THREE.BackSide }));
  studio.add(room);
  const panel = (w, h, color, intensity, pos, rot) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide }));
    m.position.set(...pos);
    m.rotation.set(...rot);
    studio.add(m);
  };
  panel(8, 3, 0xffffff, 4.5, [0, 5.8, 0], [Math.PI / 2, 0, 0]);       // overhead softbox
  panel(4, 6, 0xfff1de, 2.4, [-9.5, 1, 2], [0, Math.PI / 2, 0]);     // warm side
  panel(4, 6, 0x9ef2e6, 1.6, [9.5, 1, -2], [0, -Math.PI / 2, 0]);    // teal side
  envTexture = pm.fromScene(studio, 0.04).texture;
  studio.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  pm.dispose();
  return envTexture;
}

// Vertical gradient backdrop with a soft vignette, from the scene's base colour
function getBackdrop(bgHex) {
  if (bgCache.has(bgHex)) return bgCache.get(bgHex);
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 256;
  const g = c.getContext('2d');
  const base = new THREE.Color(bgHex);
  const top = base.clone().lerp(new THREE.Color(0x6bd8cb), 0.07).offsetHSL(0, 0, 0.06);
  const bottom = base.clone().multiplyScalar(0.55);
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#' + top.getHexString());
  grad.addColorStop(0.55, '#' + base.getHexString());
  grad.addColorStop(1, '#' + bottom.getHexString());
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  bgCache.set(bgHex, tex);
  return tex;
}

function getDotSprite() {
  if (dotSprite) return dotSprite;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  dotSprite = new THREE.CanvasTexture(c);
  return dotSprite;
}

// Slow floating dust that catches the light and gives depth
function makeMotes(color, count = 90) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 12;
    pos[i * 3 + 1] = (Math.random() - 0.2) * 6;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 10;
    seeds[i] = Math.random() * 100;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    color, size: 0.07, map: getDotSprite(), transparent: true, opacity: 0.55,
    depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true
  });
  const pts = new THREE.Points(geo, mat);
  pts.userData.base = pos.slice();
  pts.userData.seeds = seeds;
  pts.userData.isMotes = true;
  return pts;
}

function animateMotes(pts, t) {
  const p = pts.geometry.attributes.position;
  const base = pts.userData.base;
  const seeds = pts.userData.seeds;
  for (let i = 0; i < seeds.length; i++) {
    const s = seeds[i];
    p.array[i * 3] = base[i * 3] + Math.sin(t * 0.13 + s) * 0.35;
    p.array[i * 3 + 1] = base[i * 3 + 1] + ((t * 0.05 + s) % 1.5) - 0.75 + Math.sin(t * 0.21 + s) * 0.12;
    p.array[i * 3 + 2] = base[i * 3 + 2] + Math.cos(t * 0.11 + s) * 0.3;
  }
  p.needsUpdate = true;
}

function makeBaseScene(bgHex, keyColor = 0xfff5e4, rimColor = 0x38bdf8, keyInt = 2.4) {
  const scene = new THREE.Scene();
  scene.background = getBackdrop(bgHex);
  scene.fog = new THREE.FogExp2(bgHex, 0.07);
  const env = getEnvironment();
  if (env) {
    scene.environment = env;
    scene.environmentIntensity = 0.55;
  }

  scene.add(new THREE.HemisphereLight(0xf0f7ff, 0x1a2030, 0.75));

  const key = new THREE.DirectionalLight(keyColor, keyInt);
  key.position.set(4, 6, 5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -6;
  key.shadow.camera.right = 6;
  key.shadow.camera.top = 6;
  key.shadow.camera.bottom = -6;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 30;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  key.shadow.radius = 5;
  scene.add(key);

  const motes = makeMotes(new THREE.Color(rimColor).lerp(new THREE.Color(0xffffff), 0.5));
  scene.add(motes);
  scene.userData.motes = motes;

  const rim = new THREE.DirectionalLight(rimColor, 1.3);
  rim.position.set(-5, 3, -4);
  scene.add(rim);

  const fill = new THREE.PointLight(rimColor, 18, 12);
  fill.position.set(-2.5, 2.2, 3.2);
  scene.add(fill);

  return scene;
}

function makeSparkle(color = 0xfef3c7, size = 0.16) {
  return new THREE.Mesh(
    new THREE.OctahedronGeometry(size, 0),
    stdMat(color, 0.1, 0.6, { emissive: color, emissiveIntensity: 0.85 })
  );
}

// ============================================================
// COOK FOOD (5 bespoke 3D scenes)
// ============================================================
function buildCookEgg() {
  const scene = makeBaseScene(0x18110e, 0xffe8c2, 0xf59e0b, 2.5);
  const group = new THREE.Group();
  scene.add(group);

  // Cast-iron skillet
  const panMat = stdMat(0x23272f, 0.68, 0.65);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(2.05, 1.85, 0.28, 48), panMat);
  group.add(base);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.98, 0.13, 16, 48), panMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.16;
  group.add(rim);
  const handle = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.16, 0.34), stdMat(0x1a1e24, 0.6, 0.55));
  handle.position.set(2.75, 0.18, 0);
  handle.rotation.z = 0.08;
  group.add(handle);

  // Creamy egg white + glossy dome yolk
  const whiteMat = physMat(0xfbf8f1, { roughness: 0.28, clearcoat: 0.45 });
  const whiteGroup = new THREE.Group();
  [[0, 0, 1.15, 0.96], [0.55, 0.3, 0.68, 0.62], [-0.52, -0.25, 0.62, 0.7]].forEach(([x, z, sx, sz]) => {
    const p = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), whiteMat);
    p.scale.set(sx, 0.11, sz);
    p.position.set(x, 0.17, z);
    whiteGroup.add(p);
  });
  group.add(whiteGroup);

  const yolk = new THREE.Mesh(
    new THREE.SphereGeometry(0.56, 36, 24),
    physMat(0xf59e0b, { roughness: 0.08, clearcoat: 1.0, clearcoatRoughness: 0.05, emissive: 0xd97706, emissiveIntensity: 0.22 })
  );
  yolk.scale.set(1, 0.62, 1);
  yolk.position.set(0.05, 0.33, 0.02);
  group.add(yolk);

  // Sizzling butter bubbles
  const sizzles = Array.from({ length: 14 }, (_, i) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.08, 12, 10), stdMat(0xfde68a, 0.2, 0.2, { emissive: 0xf59e0b, emissiveIntensity: 0.6 }));
    group.add(m);
    return { m, a: (i / 14) * Math.PI * 2, off: i * 0.27 };
  });

  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.35) * 1.4, 4.9, 3.1 + Math.cos(t * 0.35) * 0.4);
      cam.lookAt(0.25, 0.15, 0);
      whiteGroup.scale.set(1 + Math.sin(t * 2.4) * 0.015, 1, 1 + Math.cos(t * 2.1) * 0.015);
      yolk.position.y = 0.33 + Math.sin(t * 2.8) * 0.015;
      sizzles.forEach((s) => {
        const p = (t * 1.1 + s.off) % 1;
        const r = 1.15 + p * 0.55;
        s.m.position.set(Math.cos(s.a) * r, 0.19 + Math.sin(p * Math.PI) * 0.14, Math.sin(s.a) * r);
        const sc = Math.sin(p * Math.PI) * 1.15;
        s.m.scale.setScalar(Math.max(0.01, sc));
      });
    }
  };
}

function buildCookOnion() {
  const scene = makeBaseScene(0x21151b, 0xffeef8, 0xc084fc, 2.3);
  // Wooden chopping board
  const board = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.32, 3.2), stdMat(0x9a6b49, 0.72, 0.04));
  board.position.y = -0.6;
  scene.add(board);

  // Halved purple onion layers
  const onionGroup = new THREE.Group();
  onionGroup.position.set(-1.15, -0.44, 0);
  [0x9333ea, 0xe9d5ff, 0xc084fc].forEach((col, i) => {
    const r = 0.82 - i * 0.18;
    const h = new THREE.Mesh(new THREE.SphereGeometry(r, 28, 18, 0, Math.PI * 2, 0, Math.PI / 2), stdMat(col, 0.45));
    h.scale.set(1, 1.08, 0.95);
    onionGroup.add(h);
  });
  scene.add(onionGroup);

  // Sliced onion rings fanning outward
  const slices = Array.from({ length: 5 }, (_, i) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.085, 14, 28, Math.PI), stdMat(i % 2 === 0 ? 0xd8b4fe : 0xf5f3ff, 0.35));
    ring.position.set(-0.2 + i * 0.42, -0.42, 0);
    ring.rotation.y = Math.PI / 2;
    scene.add(ring);
    return ring;
  });

  // 3D Chef Knife
  const knife = new THREE.Group();
  const blade = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.56, 0.06), stdMat(0xe2e8f0, 0.14, 0.92));
  blade.position.x = -0.6;
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 1.25, 16), stdMat(0x27272a, 0.5, 0.2));
  handle.rotation.z = Math.PI / 2;
  handle.position.set(1.02, 0.12, 0);
  knife.add(blade, handle);
  knife.position.set(-0.2, 0.7, 0);
  scene.add(knife);

  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.35) * 1.1, 1.9, 5.2);
      cam.lookAt(0, -0.1, 0);
      const cyc = (t * 1.3) % 1;
      const down = cyc < 0.18 ? Math.pow(cyc / 0.18, 2) : cyc < 0.35 ? 1 : 1 - Math.sin(((cyc - 0.35) / 0.65) * (Math.PI / 2));
      knife.position.y = 0.85 - down * 0.92;
      knife.rotation.z = -0.22 + down * 0.22;
      slices.forEach((s, i) => {
        s.rotation.z = 0.18 + i * 0.14 + Math.sin(t * 2 + i) * 0.03;
        s.position.x = -0.15 + i * 0.44 + down * (i * 0.05);
      });
    }
  };
}

function buildCookBoilWater() {
  const scene = makeBaseScene(0x071926, 0xdcf4ff, 0x38bdf8, 2.3);
  // Glowing burner ring
  const burner = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.09, 14, 48), stdMat(0x38bdf8, 0.2, 0.2, { emissive: 0x0ea5e9, emissiveIntensity: 1.5 }));
  burner.rotation.x = Math.PI / 2;
  burner.position.y = -1.18;
  scene.add(burner);

  // Translucent water cylinder
  const water = new THREE.Mesh(
    new THREE.CylinderGeometry(1.48, 1.48, 1.55, 36),
    physMat(0x38bdf8, { transparent: true, opacity: 0.42, roughness: 0.08, clearcoat: 1 })
  );
  water.position.y = -0.3;
  scene.add(water);

  // Outer glass pot
  const pot = new THREE.Mesh(
    new THREE.CylinderGeometry(1.62, 1.58, 2.25, 40, 1, true),
    physMat(0xe0f2fe, { transparent: true, opacity: 0.25, roughness: 0.05, clearcoat: 1, side: THREE.DoubleSide })
  );
  pot.position.y = 0;
  scene.add(pot);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.62, 0.07, 14, 48), stdMat(0xe2e8f0, 0.2, 0.85));
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 1.12;
  scene.add(rim);

  const bubbles = Array.from({ length: 24 }, (_, i) => {
    const r = 0.07 + (i % 5) * 0.04;
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 12), physMat(0xe0f2fe, { iridescence: 1, transparent: true, opacity: 0.82 }));
    scene.add(m);
    return { m, a: i * 1.9, rad: 0.25 + ((i * 37) % 100) / 100 * 1.05, sp: 0.7 + (i % 4) * 0.25, off: i * 0.13 };
  });

  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.35) * 1.5, 1.4, 5.2);
      cam.lookAt(0, 0.0, 0);
      water.scale.y = 1 + Math.sin(t * 4.2) * 0.035;
      burner.material.emissiveIntensity = 1.2 + Math.sin(t * 3.5) * 0.4;
      bubbles.forEach((b) => {
        const p = (t * b.sp + b.off) % 1;
        b.m.position.set(Math.cos(b.a + t) * b.rad, -0.95 + p * 1.9, Math.sin(b.a + t) * b.rad);
        b.m.scale.setScalar(0.6 + p * 0.6);
      });
    }
  };
}

function buildCookBoilMilk() {
  const scene = makeBaseScene(0x211812, 0xfff3d6, 0xd98a5b, 2.4);
  const copper = stdMat(0xc97b4b, 0.28, 0.88);
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(1.65, 1.55, 1.75, 44), copper);
  pot.position.y = -0.35;
  scene.add(pot);

  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.17, 2.3, 18), stdMat(0x4a3225, 0.65));
  handle.rotation.z = Math.PI / 2 - 0.12;
  handle.position.set(2.55, 0.3, 0);
  scene.add(handle);

  // Rising frothy cream milk collar
  const milk = new THREE.Mesh(new THREE.CylinderGeometry(1.56, 1.56, 0.4, 40), physMat(0xfffdf8, { roughness: 0.22, clearcoat: 0.6 }));
  milk.position.y = 0.42;
  scene.add(milk);

  const foams = Array.from({ length: 14 }, (_, i) => {
    const a = (i / 14) * Math.PI * 2;
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.24 + (i % 3) * 0.08, 16, 14), stdMat(0xffffff, 0.32));
    scene.add(m);
    return { m, a, r: 1.05 + (i % 2) * 0.25 };
  });

  const steams = Array.from({ length: 6 }, (_, i) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.32, 14, 12), stdMat(0xfff8eb, 0.9, 0, { transparent: true, opacity: 0.22 }));
    scene.add(m);
    return { m, off: i / 6, ang: i * 1.1 };
  });

  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.38) * 1.3, 2.3, 4.9);
      cam.lookAt(0.2, 0.25, 0);
      const rise = (Math.sin(t * 1.35 - Math.PI / 2) * 0.5 + 0.5) * 0.45;
      milk.position.y = 0.42 + rise;
      foams.forEach((f, i) => {
        f.m.position.set(Math.cos(f.a + t * 0.3) * f.r, 0.52 + rise + Math.sin(t * 3 + i) * 0.05, Math.sin(f.a + t * 0.3) * f.r);
      });
      steams.forEach((s) => {
        const p = (t * 0.4 + s.off) % 1;
        s.m.position.set(Math.cos(s.ang + t) * 0.6, 0.9 + p * 1.8, Math.sin(s.ang) * 0.5);
        s.m.scale.setScalar(0.6 + p * 1.25);
        s.m.material.opacity = (1 - p) * 0.28;
      });
    }
  };
}

function buildCookSalt() {
  const scene = makeBaseScene(0x11151f, 0xffffff, 0x94a3b8, 2.3);
  const bowl = new THREE.Mesh(new THREE.SphereGeometry(1.75, 40, 20, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), stdMat(0x273043, 0.38, 0.25, { side: THREE.DoubleSide }));
  bowl.position.y = -0.6;
  scene.add(bowl);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.08, 12, 48), stdMat(0x475569, 0.3, 0.4));
  rim.rotation.x = Math.PI / 2;
  rim.position.y = -0.6;
  scene.add(rim);

  // Stylized floating crystal flakes
  const crystals = Array.from({ length: 34 }, (_, i) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.11), stdMat(0xf8fafc, 0.15, 0.5, { emissive: 0xffffff, emissiveIntensity: 0.4 }));
    scene.add(m);
    return { m, off: i / 34, x: ((i * 37) % 100) / 100 - 0.5, z: ((i * 53) % 100) / 100 - 0.5, sp: 0.55 + (i % 4) * 0.15 };
  });

  // Minimal pinch emitter disc at top
  const pinch = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.6, 20), stdMat(0xfed7aa, 0.55));
  pinch.rotation.x = Math.PI;
  pinch.position.y = 1.95;
  scene.add(pinch);

  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.35) * 1.4, 2.2, 5.1);
      cam.lookAt(0, 0.2, 0);
      pinch.position.x = Math.sin(t * 1.5) * 0.7;
      crystals.forEach((c, i) => {
        const p = (t * c.sp + c.off) % 1;
        c.m.position.set(
          pinch.position.x * (1 - p) + c.x * 1.8 * p,
          1.7 - p * p * 2.55,
          c.z * 1.4 * p
        );
        c.m.rotation.set(t * 2 + i, t * 1.6, i);
      });
    }
  };
}

// ============================================================
// TAKE A BATH (4 bespoke 3D scenes)
// ============================================================
function buildBathShower() {
  const scene = makeBaseScene(0x072033, 0xe0f2fe, 0x38bdf8, 2.5);
  const head = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.55, 0.2, 40), stdMat(0x94a3b8, 0.32, 0.45));
  head.position.y = 1.65;
  scene.add(head);

  // Illuminated brushed-metal underside nozzle disc so looking up never looks black
  const plate = new THREE.Mesh(
    new THREE.CircleGeometry(1.42, 40),
    stdMat(0x38bdf8, 0.35, 0.3, { emissive: 0x0c4a6e, emissiveIntensity: 0.75 })
  );
  plate.rotation.x = Math.PI / 2;
  plate.position.y = 1.54;
  scene.add(plate);

  const underLight = new THREE.PointLight(0x7dd3fc, 22, 10);
  underLight.position.set(0, -0.8, 2.2);
  scene.add(underLight);

  const rimRing = new THREE.Mesh(new THREE.TorusGeometry(1.55, 0.06, 12, 48), stdMat(0xe0f2fe, 0.2, 0.6));
  rimRing.rotation.x = Math.PI / 2;
  rimRing.position.y = 1.56;
  scene.add(rimRing);

  const drops = Array.from({ length: 38 }, (_, i) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.48, 8), physMat(0x7dd3fc, { transparent: true, opacity: 0.78, emissive: 0x38bdf8, emissiveIntensity: 0.45 }));
    scene.add(m);
    const a = (i / 38) * Math.PI * 2 + (i % 3) * 0.3;
    const r = 0.25 + ((i * 29) % 100) / 100 * 1.15;
    return { m, a, r, off: i / 38, sp: 1.1 + (i % 4) * 0.25 };
  });

  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.3) * 1.2, -0.5, 4.8);
      cam.lookAt(0, 0.35, 0);
      drops.forEach((d) => {
        const p = (t * d.sp + d.off) % 1;
        d.m.position.set(Math.cos(d.a) * d.r * (1 + p * 0.18), 1.5 - p * 3.8, Math.sin(d.a) * d.r * (1 + p * 0.18));
      });
    }
  };
}

function buildBathBubbles() {
  const scene = makeBaseScene(0x071d30, 0xffffff, 0x38bdf8, 2.2);
  const bubs = Array.from({ length: 18 }, (_, i) => {
    const r = 0.26 + (i % 5) * 0.16;
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(r, 28, 22),
      physMat(0xbae6fd, { transparent: true, opacity: 0.48, iridescence: 1.0, iridescenceIOR: 1.35, clearcoat: 1, roughness: 0.05 })
    );
    scene.add(m);
    return { m, x: ((i * 41) % 100) / 100 * 6 - 3, z: ((i * 59) % 100) / 100 * 2.5 - 1.25, sp: 0.35 + (i % 4) * 0.14, off: i / 18, ph: i };
  });
  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.25) * 1.0, 0.2, 5.2);
      cam.lookAt(0, 0, 0);
      bubs.forEach((b) => {
        const p = (t * b.sp * 0.55 + b.off) % 1;
        b.m.position.set(b.x + Math.sin(t + b.ph) * 0.35, -2.4 + p * 4.8, b.z);
        const w = 1 + Math.sin(t * 2.6 + b.ph) * 0.06;
        b.m.scale.set(w, 2 - w, w);
      });
    }
  };
}

function buildBathRipples() {
  const scene = makeBaseScene(0x062c30, 0xe0f7ff, 0x2dd4bf, 2.0);
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(16, 12), physMat(0x0e7490, { roughness: 0.08, clearcoat: 1 }));
  plane.rotation.x = -Math.PI / 2;
  plane.position.y = -0.5;
  scene.add(plane);

  const rings = Array.from({ length: 6 }, (_, i) => {
    const m = new THREE.Mesh(new THREE.TorusGeometry(1, 0.045, 12, 64), stdMat(0xa5f3fc, 0.1, 0.3, { transparent: true, opacity: 0.7, emissive: 0x38bdf8, emissiveIntensity: 0.45 }));
    m.rotation.x = Math.PI / 2;
    scene.add(m);
    return { m, off: i / 6, x: i % 2 === 0 ? -1.1 : 1.1 };
  });
  return {
    scene,
    update(t, cam) {
      cam.position.set(0, 3.8, 3.8);
      cam.lookAt(0, -0.4, 0);
      rings.forEach((r) => {
        const p = (t * 0.42 + r.off) % 1;
        r.m.position.set(r.x, -0.46, 0);
        r.m.scale.setScalar(0.2 + p * 2.9);
        r.m.material.opacity = (1 - p) * 0.78;
      });
    }
  };
}

function buildBathTowel() {
  const scene = makeBaseScene(0x0f2029, 0xfff8e7, 0x7dd3fc, 2.1);
  const cols = [0x93c5fd, 0xdbeafe, 0xf8fafc];
  const towels = cols.map((c, i) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 0.46, 36), stdMat(c, 0.92, 0));
    m.scale.set(1.25, 1, 0.85);
    m.position.y = -0.55 + i * 0.5;
    scene.add(m);
    return m;
  });
  const star = makeSparkle(0xa7f3d0, 0.22);
  star.position.set(1.7, 0.9, 0.6);
  scene.add(star);

  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.32) * 2.4, 1.8, 4.4);
      cam.lookAt(0, 0, 0);
      towels.forEach((m, i) => { m.position.y = -0.55 + i * 0.5 + Math.sin(t * 1.5 + i * 0.5) * 0.03; });
      star.rotation.y = t * 1.8;
      star.scale.setScalar(0.8 + Math.sin(t * 2.8) * 0.25);
    }
  };
}

// ============================================================
// CLEAN DISHES (4 bespoke 3D scenes)
// ============================================================
function buildDishesSponge() {
  const scene = makeBaseScene(0x072230, 0xffffff, 0x38bdf8, 2.2);
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(2.05, 1.65, 0.22, 48), physMat(0xf8fafc, { roughness: 0.12, clearcoat: 1 }));
  scene.add(plate);

  const sponge = new THREE.Group();
  sponge.add(new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.28, 0.68), stdMat(0xfbbf24, 0.85)));
  const scrub = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.1, 0.68), stdMat(0x059669, 0.95));
  scrub.position.y = 0.18;
  sponge.add(scrub);
  sponge.position.y = 0.28;
  scene.add(sponge);

  const suds = Array.from({ length: 12 }, (_, i) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 12), stdMat(0xf0f9ff, 0.3, 0, { transparent: true, opacity: 0.85 }));
    scene.add(m);
    return { m, off: i * 0.12 };
  });

  return {
    scene,
    update(t, cam) {
      cam.position.set(0.4, 4.1, 3.3);
      cam.lookAt(0, 0, 0);
      sponge.position.x = Math.sin(t * 2.0) * 1.05;
      sponge.position.z = Math.sin(t * 4.0) * 0.6;
      sponge.rotation.y = Math.cos(t * 2.0) * 0.35;
      suds.forEach((s) => {
        const ts = t - s.off;
        s.m.position.set(Math.sin(ts * 2.0) * 1.05, 0.22, Math.sin(ts * 4.0) * 0.6);
        s.m.scale.setScalar(0.5 + 0.5 * Math.sin(t * 3 + s.off * 8));
      });
    }
  };
}

function buildDishesRinse() {
  const scene = makeBaseScene(0x061f30, 0xe0f7ff, 0x38bdf8, 2.3);
  const spout = new THREE.Mesh(new THREE.TorusGeometry(0.8, 0.12, 16, 36, Math.PI), stdMat(0xcbd5e1, 0.15, 0.95));
  spout.position.set(-0.8, 1.35, 0);
  scene.add(spout);

  const stream = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 2.4, 20), physMat(0xbae6fd, { transparent: true, opacity: 0.82, clearcoat: 1 }));
  stream.position.set(0, 0.2, 0);
  scene.add(stream);

  const plate = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.25, 0.14, 40), physMat(0xf8fafc, { clearcoat: 1, roughness: 0.1 }));
  plate.position.y = -0.9;
  plate.rotation.z = -0.22;
  scene.add(plate);

  const splash = Array.from({ length: 14 }, (_, i) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.08, 12, 10), stdMat(0xe0f2fe, 0.1, 0.3, { emissive: 0x38bdf8, emissiveIntensity: 0.5 }));
    scene.add(m);
    return { m, ang: (i / 14) * Math.PI * 2, off: i * 0.08 };
  });

  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.35) * 1.4, 1.0, 4.9);
      cam.lookAt(0, -0.1, 0);
      plate.rotation.z = -0.2 + Math.sin(t * 1.8) * 0.06;
      splash.forEach((s) => {
        const p = (t * 1.5 + s.off) % 1;
        s.m.position.set(Math.cos(s.ang) * p * 1.35, -0.8 + Math.sin(p * Math.PI) * 0.8, Math.sin(s.ang) * p * 1.1);
      });
    }
  };
}

function buildDishesRack() {
  const scene = makeBaseScene(0x08202c, 0xf8fafc, 0x7dd3fc, 2.2);
  const plates = [];
  for (let i = 0; i < 5; i++) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.05, 0.1, 40), physMat(0xf8fafc, { clearcoat: 1, roughness: 0.1 }));
    p.rotation.z = Math.PI / 2 - 0.25;
    p.position.set(-1.5 + i * 0.75, 0, 0);
    scene.add(p);
    plates.push(p);
  }
  const rail = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.12, 1.4), stdMat(0x64748b, 0.4, 0.7));
  rail.position.y = -1.05;
  scene.add(rail);
  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.35) * 2.5, 1.8, 4.6);
      cam.lookAt(0, -0.1, 0);
      plates.forEach((p, i) => { p.position.y = Math.sin(t * 1.2 + i * 0.5) * 0.03; });
    }
  };
}

function buildDishesShine() {
  const scene = makeBaseScene(0x072336, 0xffffff, 0x38bdf8, 2.6);
  const stack = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.25, 0.22, 48), physMat(0xffffff, { clearcoat: 1, roughness: 0.08 }));
    p.position.y = -0.35 + i * 0.28;
    stack.add(p);
  }
  scene.add(stack);
  const stars = Array.from({ length: 6 }, (_, i) => {
    const s = makeSparkle(0xf8fafc, 0.18);
    scene.add(s);
    return { s, a: (i / 6) * Math.PI * 2, ph: i };
  });
  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.4) * 2.2, 2.0, 4.6);
      cam.lookAt(0, 0, 0);
      stack.rotation.y = t * 0.4;
      stars.forEach((st) => {
        st.s.position.set(Math.cos(st.a + t * 0.6) * 2.1, Math.sin(t * 1.6 + st.ph) * 0.8 + 0.3, Math.sin(st.a + t * 0.6) * 1.6);
        st.s.rotation.y = t * 2.5;
        st.s.scale.setScalar(0.5 + 0.65 * Math.abs(Math.sin(t * 2.8 + st.ph)));
      });
    }
  };
}

// ============================================================
// CLEAN LAUNDRY (4 bespoke 3D scenes)
// ============================================================
function buildLaundryToss() {
  const scene = makeBaseScene(0x10182b, 0xf8fafc, 0x38bdf8, 2.2);
  const hamper = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 0.85, 1.65, 24), stdMat(0x64748b, 0.72));
  hamper.position.set(1.5, -0.45, 0);
  scene.add(hamper);
  const items = [0x38bdf8, 0xf472b6, 0x34d399].map((c, i) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.32, 0.58), stdMat(c, 0.8));
    scene.add(m);
    return { m, off: i / 3 };
  });
  return {
    scene,
    update(t, cam) {
      cam.position.set(0, 1.6, 5.4);
      cam.lookAt(0.2, 0, 0);
      items.forEach((it) => {
        const p = (t * 0.5 + it.off) % 1;
        it.m.position.set(-2.5 + p * 4.0, -0.1 + Math.sin(p * Math.PI) * 2.2 - (p > 0.8 ? (p - 0.8) * 3 : 0), 0);
        it.m.rotation.set(p * 4, p * 3, 0);
      });
    }
  };
}

function buildLaundrySpin() {
  const scene = makeBaseScene(0x0d172a, 0xf0f9ff, 0x38bdf8, 2.4);
  const body = new THREE.Mesh(new THREE.BoxGeometry(3.0, 3.2, 1.8), stdMat(0x334155, 0.45, 0.3));
  scene.add(body);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.14, 18, 48), stdMat(0x0ea5e9, 0.2, 0.7));
  ring.position.z = 0.92;
  scene.add(ring);

  const drum = new THREE.Group();
  drum.position.z = 0.96;
  [0x38bdf8, 0xf472b6, 0x34d399, 0xf8fafc].forEach((c, i) => {
    const arc = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.16, 12, 24, 1.1), stdMat(c, 0.7));
    arc.rotation.z = i * 1.55;
    drum.add(arc);
  });
  scene.add(drum);

  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.3) * 1.2, 0.4, 5.2);
      cam.lookAt(0, 0, 0);
      drum.rotation.z = -t * 3.6;
    }
  };
}

function buildLaundryStack() {
  const scene = makeBaseScene(0x13192b, 0xf8fafc, 0xa7f3d0, 2.2);
  const cols = [0x38bdf8, 0xe2e8f0, 0xa7f3d0, 0xf9a8d4];
  const slabs = cols.map((c, i) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.36, 1.65), stdMat(c, 0.85));
    m.position.y = -0.8 + i * 0.4;
    scene.add(m);
    return m;
  });
  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.35) * 2.2, 1.9, 4.7);
      cam.lookAt(0, 0, 0);
      const cyc = (t * 0.45) % 1;
      const idx = Math.floor(cyc * 4);
      slabs.forEach((s, i) => {
        if (i > idx) s.visible = false;
        else {
          s.visible = true;
          const drop = i === idx ? Math.max(0, 1 - ((cyc * 4) % 1) * 2.2) * 1.8 : 0;
          s.position.y = -0.8 + i * 0.4 + drop;
        }
      });
    }
  };
}

// ============================================================
// WATER PLANTS (4 bespoke 3D scenes)
// ============================================================
function buildPlantsPour() {
  const scene = makeBaseScene(0x072219, 0xfff5d6, 0x34d399, 2.3);
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.68, 1.25, 28), stdMat(0xc26d4a, 0.78));
  pot.position.set(-0.6, -0.75, 0);
  scene.add(pot);

  const leaves = Array.from({ length: 5 }, (_, i) => {
    const a = (i / 5) * Math.PI * 2;
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.55, 20, 14), stdMat(i % 2 === 0 ? 0x10b981 : 0x34d399, 0.45));
    leaf.scale.set(0.55, 1.45, 0.25);
    leaf.position.set(-0.6 + Math.cos(a) * 0.48, 0.28, Math.sin(a) * 0.42);
    leaf.rotation.z = -Math.cos(a) * 0.55;
    scene.add(leaf);
    return { leaf, base: leaf.rotation.z, i };
  });

  const can = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.85, 24), stdMat(0x38bdf8, 0.35, 0.25));
  can.position.set(1.45, 1.2, 0);
  can.rotation.z = 0.65;
  scene.add(can);

  const drops = Array.from({ length: 12 }, (_, i) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.08, 12, 10), stdMat(0x7dd3fc, 0.1, 0.2, { emissive: 0x38bdf8, emissiveIntensity: 0.6 }));
    scene.add(m);
    return { m, off: i / 12 };
  });

  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.35) * 1.4, 1.6, 5.2);
      cam.lookAt(0.2, 0.1, 0);
      leaves.forEach((l) => { l.leaf.rotation.z = l.base + Math.sin(t * 1.8 + l.i) * 0.08; });
      can.rotation.z = 0.68 + Math.sin(t * 1.8) * 0.08;
      drops.forEach((d) => {
        const p = (t * 1.2 + d.off) % 1;
        d.m.position.set(1.05 - p * 1.65, 1.0 - p * p * 1.45, 0);
      });
    }
  };
}

function buildPlantsUnfurl() {
  const scene = makeBaseScene(0x062018, 0xfef9c3, 0x34d399, 2.4);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 2.2, 16), stdMat(0x10b981, 0.45));
  stem.position.y = -0.3;
  scene.add(stem);

  const l1 = new THREE.Mesh(new THREE.SphereGeometry(0.7, 24, 16), stdMat(0x34d399, 0.4));
  l1.scale.set(0.65, 1.35, 0.22);
  const l2 = l1.clone();
  scene.add(l1, l2);

  const dew = new THREE.Mesh(new THREE.SphereGeometry(0.18, 20, 16), physMat(0xbae6fd, { iridescence: 1, clearcoat: 1, roughness: 0.05 }));
  scene.add(dew);

  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.35) * 1.8, 1.2, 4.8);
      cam.lookAt(0, 0.2, 0);
      const open = Math.sin(t * 1.15 - Math.PI / 2) * 0.5 + 0.5;
      l1.position.set(-0.55 - open * 0.28, 0.55, 0);
      l1.rotation.z = 0.35 + open * 0.65;
      l2.position.set(0.55 + open * 0.28, 0.55, 0);
      l2.rotation.z = -(0.35 + open * 0.65);
      dew.position.set(0, 1.15 + open * 0.25, 0);
    }
  };
}

// ============================================================
// CLEAN HOME (3 bespoke 3D scenes)
// ============================================================
function buildHomeSweep() {
  const scene = makeBaseScene(0x091f21, 0xfef3c7, 0x34d399, 2.2);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 10), stdMat(0x0f2d2f, 0.35, 0.2));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -1.0;
  scene.add(floor);

  const broom = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3.0, 14), stdMat(0xd97706, 0.5));
  handle.position.y = 0.7;
  const head = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.55, 0.38), stdMat(0xfbbf24, 0.85));
  head.position.y = -0.7;
  broom.add(handle, head);
  scene.add(broom);

  const sparkles = Array.from({ length: 8 }, (_, i) => {
    const s = makeSparkle(0xfde68a, 0.16);
    s.position.set(-2.4 + i * 0.7, -0.7, ((i % 3) - 1) * 0.9);
    scene.add(s);
    return s;
  });
  return {
    scene,
    update(t, cam) {
      cam.position.set(0, 2.4, 5.2);
      cam.lookAt(0, -0.2, 0);
      broom.position.x = Math.sin(t * 2.0) * 1.9;
      broom.rotation.z = Math.sin(t * 2.0) * 0.28;
      sparkles.forEach((s, i) => {
        s.rotation.y = t * 2.4;
        s.scale.setScalar(0.35 + 0.8 * Math.abs(Math.sin(t * 3 + i)));
      });
    }
  };
}

function buildHomeTidy() {
  const scene = makeBaseScene(0x0d1b2a, 0xffffff, 0x38bdf8, 2.3);
  const cols = [0x38bdf8, 0x34d399, 0xfbbf24, 0xf472b6];
  const cubes = cols.map((c, i) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.85, 0.85), stdMat(c, 0.45));
    scene.add(m);
    return { m, i };
  });
  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.32) * 1.8, 3.2, 4.4);
      cam.lookAt(0, 0, 0);
      const align = Math.sin(t * 1.15 - Math.PI / 2) * 0.5 + 0.5;
      cubes.forEach(({ m, i }) => {
        const tx = -1.65 + i * 1.1;
        const mx = tx + (i % 2 === 0 ? -0.45 : 0.45);
        const mz = i % 2 === 0 ? 0.9 : -0.9;
        m.position.set(mx + (tx - mx) * align, 0, mz * (1 - align));
        m.rotation.set((1 - align) * 0.4, (1 - align) * 0.7 * (i % 2 ? 1 : -1), 0);
      });
    }
  };
}

// ============================================================
// CALL PARENTS (3 bespoke 3D scenes)
// ============================================================
function buildParentsCall() {
  const scene = makeBaseScene(0x281326, 0xffe4c4, 0xfbbf24, 2.2);
  const orb = new THREE.Mesh(new THREE.SphereGeometry(0.75, 32, 24), physMat(0x34d399, { clearcoat: 1, emissive: 0x10b981, emissiveIntensity: 0.4 }));
  scene.add(orb);
  const rings = Array.from({ length: 4 }, (_, i) => {
    const m = new THREE.Mesh(new THREE.TorusGeometry(1, 0.055, 14, 56), stdMat(0xfbbf24, 0.2, 0.4, { transparent: true, emissive: 0xf59e0b, emissiveIntensity: 0.8 }));
    scene.add(m);
    return { m, off: i / 4 };
  });
  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.3) * 1.2, 1.0, 5.0);
      cam.lookAt(0, 0, 0);
      orb.scale.setScalar(1 + Math.sin(t * 3.5) * 0.06);
      rings.forEach((r) => {
        const p = (t * 0.55 + r.off) % 1;
        r.m.scale.setScalar(0.8 + p * 2.1);
        r.m.material.opacity = (1 - p) * 0.8;
      });
    }
  };
}

function buildParentsWaves() {
  const scene = makeBaseScene(0x24142b, 0xffe4e6, 0xfb7185, 2.2);
  const bars = Array.from({ length: 13 }, (_, i) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 1, 16), stdMat(i < 6 ? 0xfbbf24 : 0xfb7185, 0.25, 0.3, { emissive: i < 6 ? 0xd97706 : 0xe11d48, emissiveIntensity: 0.5 }));
    m.position.x = (i - 6) * 0.45;
    scene.add(m);
    return { m, i };
  });
  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.3) * 1.2, 0.5, 5.2);
      cam.lookAt(0, 0, 0);
      bars.forEach((b) => {
        b.m.scale.y = 0.5 + Math.abs(Math.sin(t * 3.8 + b.i * 0.55)) * 2.1;
      });
    }
  };
}

function buildParentsTeacups() {
  const scene = makeBaseScene(0x2a1a17, 0xfff3d6, 0xfdba74, 2.3);
  [-1.05, 1.05].forEach((x, i) => {
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.48, 0.95, 28), stdMat(i === 0 ? 0xfde68a : 0xfed7aa, 0.3));
    cup.position.set(x, -0.35, 0);
    scene.add(cup);
  });
  const puffs = Array.from({ length: 10 }, (_, i) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 12), stdMat(0xfff7ed, 0.9, 0, { transparent: true, opacity: 0.28 }));
    scene.add(m);
    return { m, side: i % 2 === 0 ? -1.05 : 1.05, off: (i % 5) / 5 };
  });
  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.32) * 1.6, 1.5, 4.9);
      cam.lookAt(0, 0.2, 0);
      puffs.forEach((p) => {
        const pr = (t * 0.45 + p.off) % 1;
        p.m.position.set(p.side * (1 - pr * 0.65) + Math.sin(t * 2 + p.off * 5) * 0.14, 0.3 + pr * 1.9, 0);
        p.m.scale.setScalar(0.5 + pr * 1.1);
        p.m.material.opacity = (1 - pr) * 0.32;
      });
    }
  };
}

// Festive 3D Celebration Finale (Confetti + Firework Starbursts + Golden Crown)
function buildCelebration() {
  const scene = makeBaseScene(0x0b1f1a, 0xfff3c4, 0xfbbf24, 2.6);
  const core = makeSparkle(0xfde047, 0.46);
  scene.add(core);

  const r1 = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.065, 16, 64), stdMat(0x34d399, 0.2, 0.6, { emissive: 0x10b981, emissiveIntensity: 0.65 }));
  const r2 = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.055, 16, 64), stdMat(0xfbbf24, 0.2, 0.7, { emissive: 0xf59e0b, emissiveIntensity: 0.65 }));
  scene.add(r1, r2);

  // Colorful 3D confetti ribbons drifting & spinning
  const confettiCols = [0xfbbf24, 0x34d399, 0x38bdf8, 0xf472b6, 0xa78bfa];
  const confetti = Array.from({ length: 36 }, (_, i) => {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.04, 0.12),
      stdMat(confettiCols[i % confettiCols.length], 0.25, 0.4, { emissive: confettiCols[i % confettiCols.length], emissiveIntensity: 0.35 })
    );
    scene.add(m);
    return {
      m,
      x: ((i * 37) % 100) / 100 * 6.4 - 3.2,
      z: ((i * 53) % 100) / 100 * 2.8 - 1.4,
      sp: 0.35 + (i % 5) * 0.12,
      off: i / 36,
      ph: i * 0.7
    };
  });

  // Radiating firework sparks
  const sparks = Array.from({ length: 16 }, (_, i) => {
    const a = (i / 16) * Math.PI * 2;
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(0.085, 10, 8),
      stdMat(i % 2 === 0 ? 0xfde047 : 0x6ee7b7, 0.1, 0.4, { emissive: i % 2 === 0 ? 0xf59e0b : 0x34d399, emissiveIntensity: 0.9 })
    );
    scene.add(m);
    return { m, a, tilt: ((i % 4) - 1.5) * 0.45 };
  });

  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.35) * 1.1, 0.5, 5.1);
      cam.lookAt(0, 0, 0);
      core.rotation.y = t * 1.8;
      core.scale.setScalar(0.95 + Math.sin(t * 3.5) * 0.1);
      r1.rotation.set(t * 0.6, t * 0.5, 0);
      r2.rotation.set(-t * 0.7, t * 0.8, 0.6);

      confetti.forEach((c) => {
        const p = (t * c.sp + c.off) % 1;
        c.m.position.set(c.x + Math.sin(t * 2 + c.ph) * 0.35, 2.5 - p * 5.0, c.z);
        c.m.rotation.set(t * 3 + c.ph, t * 2.4, c.ph);
      });

      const burst = (t * 0.65) % 1;
      sparks.forEach((s) => {
        const r = 0.25 + burst * 2.4;
        s.m.position.set(Math.cos(s.a) * r, Math.sin(s.tilt) * r + 0.2, Math.sin(s.a) * r * 0.6);
        s.m.scale.setScalar(Math.max(0.01, (1 - burst) * 1.3));
      });
    }
  };
}

// Default / All Done 3D Zenith Scene
function buildZenOrbit() {
  const scene = makeBaseScene(0x0c1817, 0xfff3e6, 0x6bd8cb, 2.0);
  const ringMat = (color, emissive) => physMat(color, { roughness: 0.18, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.08, emissive, emissiveIntensity: 0.25 });
  const t1 = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.06, 24, 160), ringMat(0x6bd8cb, 0x1f8f84));
  const t2 = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.045, 24, 140), ringMat(0x9ef2e6, 0x2aa396));
  const t3 = new THREE.Mesh(new THREE.TorusGeometry(1.85, 0.025, 16, 180), ringMat(0xffddb8, 0x8a5a22));
  scene.add(t1, t2, t3);
  const core = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.55, 5),
    physMat(0xc8f7f0, { roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.03, emissive: 0x1f8f84, emissiveIntensity: 0.35, sheen: 0.6, sheenColor: new THREE.Color(0x9ef2e6) })
  );
  scene.add(core);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: getDotSprite(), color: 0x6bd8cb, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending }));
  halo.scale.setScalar(3.4);
  scene.add(halo);
  const beads = Array.from({ length: 7 }, (_, i) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.06, 16, 12), stdMat(0xffddb8, 0.3, 0.1, { emissive: 0xffb877, emissiveIntensity: 0.6 }));
    scene.add(m);
    return { m, off: (i / 7) * Math.PI * 2 };
  });
  return {
    scene,
    update(t, cam) {
      cam.position.set(Math.sin(t * 0.08) * 0.6, 0.55 + Math.sin(t * 0.11) * 0.15, 5.0);
      cam.lookAt(0, 0, 0);
      const breath = 1 + Math.sin(t * (Math.PI * 2 / 8)) * 0.06; // one slow breath every 8 s
      core.scale.setScalar(breath);
      halo.material.opacity = 0.26 + (breath - 1) * 1.6;
      t1.rotation.set(t * 0.21, t * 0.17, 0);
      t2.rotation.set(-t * 0.26, t * 0.31, 0.5);
      t3.rotation.set(Math.PI / 2 + Math.sin(t * 0.1) * 0.2, 0, t * 0.05);
      core.rotation.y = t * 0.25;
      beads.forEach((b) => {
        const a = b.off + t * 0.35;
        b.m.position.set(Math.cos(a) * 1.85, Math.sin(a * 2) * 0.12, Math.sin(a) * 1.85);
        b.m.position.applyAxisAngle(new THREE.Vector3(1, 0, 0), t3.rotation.x - Math.PI / 2);
      });
    }
  };
}

const REELS = {
  cook: [
    { label: '3D · Frying Egg', build: buildCookEgg },
    { label: '3D · Chopping Onions', build: buildCookOnion },
    { label: '3D · Boiling Water', build: buildCookBoilWater },
    { label: '3D · Boiling Milk', build: buildCookBoilMilk },
    { label: '3D · Pinching Salt', build: buildCookSalt }
  ],
  bath: [
    { label: '3D · Rain Shower', build: buildBathShower },
    { label: '3D · Soap Bubbles', build: buildBathBubbles },
    { label: '3D · Water Ripples', build: buildBathRipples },
    { label: '3D · Fresh Towel', build: buildBathTowel }
  ],
  dishes: [
    { label: '3D · Sponge Swirl', build: buildDishesSponge },
    { label: '3D · Faucet Rinse', build: buildDishesRinse },
    { label: '3D · Drying Rack', build: buildDishesRack },
    { label: '3D · Mirror Shine', build: buildDishesShine }
  ],
  laundry: [
    { label: '3D · Toss to Basket', build: buildLaundryToss },
    { label: '3D · Spin Cycle', build: buildLaundrySpin },
    { label: '3D · Fold & Stack', build: buildLaundryStack }
  ],
  plants: [
    { label: '3D · Watering Can', build: buildPlantsPour },
    { label: '3D · Leaf Unfurl', build: buildPlantsUnfurl }
  ],
  clean_home: [
    { label: '3D · Sweeping Arcs', build: buildHomeSweep },
    { label: '3D · Tidy Align', build: buildHomeTidy }
  ],
  parents: [
    { label: '3D · Calling Home', build: buildParentsCall },
    { label: '3D · Voice Waves', build: buildParentsWaves },
    { label: '3D · Tea Together', build: buildParentsTeacups }
  ],
  all_done: [{ label: '3D · Celebration', build: buildCelebration }],
  default: [{ label: '3D · Focus Flow', build: buildZenOrbit }]
};

function getReel() {
  return REELS[currentTaskId] || REELS.default;
}

function prepareScene(state) {
  const box = new THREE.Box3();
  state.scene.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      if (!o.material.transparent) box.expandByObject(o);
    }
  });
  // Invisible floor that only shows soft contact shadows
  if (!box.isEmpty()) {
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ opacity: 0.32 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = box.min.y - 0.005;
    floor.receiveShadow = true;
    floor.castShadow = false;
    state.scene.add(floor);
  }
}

function swapScene() {
  const reel = getReel();
  const entry = reel[sceneIndex % reel.length];
  if (activeState) disposeScene(activeState);
  activeState = entry.build();
  prepareScene(activeState);
  sceneStartedAt = performance.now();
}

function loadCurrentScene(immediate = false) {
  clearTimeout(fadeTimer);
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (immediate || !activeState || !canvas || reduce) {
    swapScene();
    if (canvas) canvas.style.opacity = '1';
    return;
  }
  canvas.style.opacity = '0';
  fadeTimer = setTimeout(() => {
    swapScene();
    requestAnimationFrame(() => { if (canvas) canvas.style.opacity = '1'; });
  }, FADE_MS);
}

function resize() {
  if (!canvas || !renderer || !camera) return;
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  if (w === lastW && h === lastH) return;
  lastW = w;
  lastH = h;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}

function advanceScene() {
  const reel = getReel();
  if (!reel.length) return;
  sceneIndex = (sceneIndex + 1) % reel.length;
  loadCurrentScene();
}

function loop(now) {
  const reel = getReel();
  if (now - sceneStartedAt >= SCENE_DURATION_MS && reel.length > 1) {
    advanceScene();
  }
  if (activeState && renderer && camera) {
    resize();
    const dt = Math.min(0.1, lastFrame ? (now - lastFrame) / 1000 : 0.016);
    lastFrame = now;
    const t = now / 1000;
    rig.aspect = camera.aspect;
    activeState.update(t, rig);
    // Damped follow: the camera glides instead of jumping, including across scene changes
    const k = 1 - Math.exp(-dt * 4.5);
    camera.position.lerp(rig.position, k);
    camera.quaternion.slerp(rig.quaternion, k);
    if (activeState.scene.userData.motes) animateMotes(activeState.scene.userData.motes, t);
    renderer.render(activeState.scene, camera);
  }
  rafId = requestAnimationFrame(loop);
}

window.TaskMotion = {
  mount(el) {
    canvas = el;
    if (!canvas) return;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'default' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 100);
      rig.fov = 42;
      rig.near = 0.1;
      rig.far = 100;
      canvas.style.transition = `opacity ${FADE_MS}ms ease`;
      lastW = 0;
      lastH = 0;
      resize();
      loadCurrentScene(true);
      activeState.update(performance.now() / 1000, rig);
      camera.position.copy(rig.position);
      camera.quaternion.copy(rig.quaternion);

      canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
      });
      canvas.addEventListener('webglcontextrestored', () => {
        lastW = 0;
        lastH = 0;
        envTexture = null;
        resize();
        loadCurrentScene(true);
        if (!rafId) rafId = requestAnimationFrame(loop);
      });

      if (!rafId) rafId = requestAnimationFrame(loop);
    } catch {
      // WebGL unavailable fallback
    }
  },
  setScene(taskId) {
    const nextId = REELS[taskId] ? taskId : 'default';
    if (nextId !== currentTaskId) {
      currentTaskId = nextId;
      sceneIndex = 0;
      if (renderer) loadCurrentScene();
    }
  },
  nextScene: advanceScene
};
