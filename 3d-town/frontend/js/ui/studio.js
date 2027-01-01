/** Small 3D photo studio: live character stage for the wardrobe plus queued stills for faces and option tiles. */
import * as THREE from 'three';
import { damp, clamp } from '../lib/shared.js';
import { faceSVG, normalizeLook, outfitOf } from './look.js';

/** y = centre and s = visible height, both as fractions of body height; yaw in radians */
const FRAMES = {
  body: { y: 0.5, s: 1.18, yaw: 0.35 }, top: { y: 0.34, s: 0.52, yaw: 0.35 }, legs: { y: 0.2, s: 0.52, yaw: 0.4 }, feet: { y: 0.08, s: 0.3, yaw: 0.75 }, bag: { y: 0.36, s: 0.66, yaw: 2.45 },
  head: { y: 0.8, s: 0.6, yaw: 0.1 }, close: { y: 0.73, s: 0.38, yaw: 0.35 }, eyes: { y: 0.77, s: 0.33, yaw: 0 }, hair: { y: 0.82, s: 0.62, yaw: 0.5 }, face: { y: 0.8, s: 0.78, yaw: 0.25 }, portrait: { y: 0.8, s: 0.66, yaw: 0.22 }, bust: { y: 0.72, s: 0.74, yaw: 0.3 },
};
let builderP = null, builderFn = null, calm = null, sharedRenderer = null;
const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || '') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const SRGB_LUT = new Uint8Array(256);
for (let i = 0; i < 256; i++) SRGB_LUT[i] = Math.min(255, Math.round(Math.pow(i / 255, 1 / 2.2) * 255));
/** Reuse the game's WebGLRenderer for portrait stills so iOS WKWebView does not create a second WebGL context. */
export const setRenderer = (r) => { sharedRenderer = r || null; };
/** While the game loads, faces stay drawings: a second renderer and two more bodies cost seconds on a phone. p = promise of the first step. */
export const waitFor = (p) => { calm = p; };
export const setBuilder = (fn) => { if (fn) builderFn = fn; };
export const getBuilder = () => (builderFn ? Promise.resolve(builderFn) : (builderP ||= import('../characters/index.js').then((m) => m.buildPreview || null).catch(() => null)));

function lights(scene, soft) {
  scene.add(new THREE.HemisphereLight('#fff6e6', '#8a6f63', 1.55));
  const key = new THREE.DirectionalLight('#fff0d6', 2.5); key.position.set(-1.6, 2.7, 3); scene.add(key);
  const rim = new THREE.DirectionalLight('#ffbf78', 1.7); rim.position.set(2.2, 2.2, -2.4); scene.add(rim);
  const fill = new THREE.DirectionalLight('#a9d2ff', 0.55); fill.position.set(2.6, 0.8, 1.6); scene.add(fill);
  if (soft) { key.castShadow = true; key.shadow.mapSize.set(1024, 1024); Object.assign(key.shadow.camera, { left: -1.2, right: 1.2, top: 2.1, bottom: -0.6, near: 0.5, far: 8 }); key.shadow.radius = 5; key.shadow.bias = -0.0006; key.shadow.normalBias = 0.02; }
}
function setup(r) { r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.06; r.outputColorSpace = THREE.SRGBColorSpace; }

// ── stills ────────────────────────────────────────────────────────────────
class Stills {
  constructor() { this.q = []; this.size = 0; this.busy = false; this.rt = null; this.pixels = null; this.shared = false; }
  async _boot() {
    await calm; const build = await getBuilder();
    if (!build) return false;
    this.shared = Boolean(sharedRenderer);
    if (this.shared) {
      this.r = sharedRenderer;
    } else {
      this.r = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true, powerPreference: 'low-power' });
      setup(this.r); this.r.setPixelRatio(1);
      this.r.debug.checkShaderErrors = false; // asking for errors makes the browser wait for the graphics card
    }
    this.scene = new THREE.Scene(); lights(this.scene);
    this.cam = new THREE.PerspectiveCamera(20, 1, 0.1, 30);
    const l = normalizeLook({});
    this.p = build(l, outfitOf(l));
    this.scene.add(this.p.object);
    if (!this.shared) { try { await this.r.compileAsync(this.scene, this.cam); } catch { /* the first picture compiles */ } }
    return true;
  }
  _dropRT() { if (this.rt) { this.rt.dispose(); this.rt = null; this.pixels = null; this.w = this.hh = 0; } }
  ready() { return (this.bootP ||= this._boot().catch((e) => { console.warn('ui: 3D portraits off', e); return false; })); }
  /** Paint a still into a 2D canvas; resolves true when drawn, false when 3D is unavailable or the job was dropped. */
  shoot(canvas, look, outfit, { frame = 'portrait', emo = 'neutral', alive = null, urgent = false } = {}) {
    return new Promise((res) => {
      const job = { canvas, look, outfit, frame, emo, alive, res };
      if (urgent) this.q.unshift(job); else this.q.push(job);
      this.ready().then((ok) => { if (!ok) { for (const j of this.q.splice(0)) j.res(false); } else this._run(); });
    });
  }
  _run() {
    if (this.busy) return;
    this.busy = true;
    const step = () => {
      const t0 = performance.now();
      while (this.q.length && performance.now() - t0 < 7) {
        const j = this.q.shift();
        if (j.alive && !j.alive()) { j.res(false); continue; }
        try { this._draw(j); j.res(true); } catch (e) { console.warn('ui: still failed', e); j.res(false); }
      }
      if (this.q.length) requestAnimationFrame(step); else { if (this.shared) this._dropRT(); this.busy = false; }
    };
    requestAnimationFrame(step);
  }
  _draw({ canvas, look, outfit, frame, emo }) {
    const w = canvas.width, hgt = canvas.height, f = FRAMES[frame] || FRAMES.portrait, H = look.height || 1.62;
    this.p.setLook(look, outfit); this.p.setAnim?.('idle'); this.p.setEmo?.(emo || 'neutral');
    for (let i = 0; i < 4; i++) this.p.update?.(0.3);
    this.p.object.rotation.y = f.yaw;
    const s = f.s * H / Math.min(1, w / hgt * 1.02), d = s / 2 / Math.tan(THREE.MathUtils.degToRad(10));
    this.cam.aspect = w / hgt; this.cam.updateProjectionMatrix();
    this.cam.position.set(0, f.y * H + d * 0.05, d); this.cam.lookAt(0, f.y * H, 0);
    const c = canvas.getContext('2d');
    if (this.shared) {
      const r = this.r;
      if (!this.rt || this.w !== w || this.hh !== hgt) {
        this._dropRT();
        this.rt = new THREE.WebGLRenderTarget(w, hgt, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat });
        this.pixels = new Uint8Array(w * hgt * 4);
        this.w = w; this.hh = hgt;
      }
      const prevRT = r.getRenderTarget();
      const prevColor = r.getClearColor(new THREE.Color()), prevAlpha = r.getClearAlpha();
      const prevAuto = r.autoClear, prevShEn = r.shadowMap.enabled, prevShAuto = r.shadowMap.autoUpdate;
      const prevScissor = r.getScissorTest(), prevVP = r.getViewport(new THREE.Vector4());
      const prevTM = r.toneMapping, prevExp = r.toneMappingExposure;
      try {
        r.setRenderTarget(this.rt);
        r.setScissorTest(false);
        r.setViewport(0, 0, w, hgt);
        r.autoClear = true;
        r.shadowMap.enabled = false;
        r.shadowMap.autoUpdate = false;
        r.toneMapping = THREE.ACESFilmicToneMapping;
        r.toneMappingExposure = 1.06;
        r.setClearColor(0x000000, 0);
        r.clear(true, true, false);
        r.render(this.scene, this.cam);
        r.readRenderTargetPixels(this.rt, 0, 0, w, hgt, this.pixels);
      } finally {
        r.setRenderTarget(prevRT);
        r.setClearColor(prevColor, prevAlpha);
        r.autoClear = prevAuto;
        r.shadowMap.enabled = prevShEn;
        r.shadowMap.autoUpdate = prevShAuto;
        r.toneMapping = prevTM;
        r.toneMappingExposure = prevExp;
        r.setScissorTest(prevScissor);
        r.setViewport(prevVP);
      }
      const img = c.createImageData(w, hgt), dst = img.data, src = this.pixels;
      for (let y = 0; y < hgt; y++) {
        const sRow = (hgt - 1 - y) * w * 4, dRow = y * w * 4;
        for (let x = 0; x < w * 4; x += 4) {
          dst[dRow + x] = SRGB_LUT[src[sRow + x]];
          dst[dRow + x + 1] = SRGB_LUT[src[sRow + x + 1]];
          dst[dRow + x + 2] = SRGB_LUT[src[sRow + x + 2]];
          dst[dRow + x + 3] = src[sRow + x + 3];
        }
      }
      c.putImageData(img, 0, 0);
      return;
    }
    if (this.w !== w || this.hh !== hgt) { this.r.setSize(w, hgt, false); this.w = w; this.hh = hgt; }
    this.r.render(this.scene, this.cam);
    c.clearRect(0, 0, w, hgt); c.drawImage(this.r.domElement, 0, 0);
  }
}
export const stills = new Stills();

/** Fill el with a face: flat drawing first, then the 3D still. Repeated calls with the same person are free. */
export function putFace(el, look, outfit, { emo = 'neutral', frame = 'portrait', w = 128, h = w } = {}) {
  const o = outfit || outfitOf(look), key = JSON.stringify([look?.skin, look?.hair, look?.face, look?.body, look?.age, o, emo, frame]);
  if (el._face === key) return;
  el._face = key;
  if (!el.firstChild || el.firstChild.nodeName !== 'CANVAS') el.replaceChildren(faceSVG(look, o, emo));
  if (!look) return;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  stills.shoot(c, look.face ? look : normalizeLook(look), o, { frame, emo, alive: () => el._face === key }).then((ok) => { if (ok && el._face === key) el.replaceChildren(c); });
}

// ── live stage ────────────────────────────────────────────────────────────
export class Stage {
  constructor(canvas, build, look, outfit) {
    this.canvas = canvas;
    const r = this.r = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: !isIOS });
    setup(r); r.shadowMap.enabled = !isIOS; r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.setPixelRatio(Math.min(devicePixelRatio || 1, isIOS ? 1 : 1.5));
    this.scene = new THREE.Scene(); lights(this.scene, !isIOS);
    this.cam = new THREE.PerspectiveCamera(24, 1, 0.1, 30);
    this._podium();
    this.p = build(look, outfit); this.p.object.traverse((m) => { if (m.isMesh) m.castShadow = m.receiveShadow = true; });
    this.scene.add(this.p.object);
    this.yaw = 0.35; this.toYaw = 0.35; this.zoom = 1; this.H = look.height || 1.62; this.view = 'body';
    this.cy = 0.5 * this.H; this.cs = 1.7 * this.H; this.idle = 0; this.last = performance.now();
    this._input();
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(canvas.parentElement); this.resize();
    this.r.setAnimationLoop((t) => this._frame(t));
  }
  _podium() {
    const M = (c, r = 0.75) => new THREE.MeshStandardMaterial({ color: c, roughness: r });
    const g = this.podium = new THREE.Group(), add = (geo, mat, y) => { const m = new THREE.Mesh(geo, mat); m.position.y = y; m.receiveShadow = true; g.add(m); return m; };
    // planked turntable: rings of wood with a brass band
    add(new THREE.CylinderGeometry(0.66, 0.72, 0.13, 48), M('#7a4a28'), -0.075); add(new THREE.CylinderGeometry(0.735, 0.735, 0.035, 48), M('#e0a63c', 0.35), -0.13); add(new THREE.CylinderGeometry(0.84, 0.9, 0.12, 48), M('#5b3419'), -0.2);
    for (let i = -4; i <= 4; i++) { const x = i * 0.145, half = Math.sqrt(Math.max(0, 0.645 ** 2 - (Math.abs(x) + 0.06) ** 2)); if (half > 0.05) { const m = add(new THREE.BoxGeometry(0.136, 0.018, half * 2), M(['#b98046', '#a87038', '#c48c50'][(i + 9) % 3]), -0.007); m.position.x = x; } }
    this.scene.add(g);
  }
  _input() {
    const el = this.canvas, pts = new Map(); let pinch = 0;
    el.addEventListener('pointerdown', (e) => { pts.set(e.pointerId, [e.clientX, e.clientY]); try { el.setPointerCapture(e.pointerId); } catch { /* synthetic */ } this.touched = true; this.onTouch?.(); });
    el.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId); if (!p) return;
      if (pts.size === 1) this.toYaw += (e.clientX - p[0]) * 0.011;
      p[0] = e.clientX; p[1] = e.clientY;
      if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) this.zoom = clamp(this.zoom * pinch / d, 0.6, 1.35); pinch = d; }
    });
    const up = (e) => { pts.delete(e.pointerId); pinch = 0; }; el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom = clamp(this.zoom * Math.exp(e.deltaY * 0.001), 0.6, 1.35); }, { passive: false });
  }
  setView(v) { this.view = FRAMES[v] ? v : 'body'; this.zoom = 1; const y = v === 'bag' ? 2.4 : v === 'feet' ? 0.6 : 0.3; this.toYaw = y + Math.round((this.toYaw - y) / (Math.PI * 2)) * Math.PI * 2; }
  setLook(look, outfit, cheer) { this.H = look.height || 1.62; this.p.setLook(look, outfit); this.p.object.traverse((m) => { if (m.isMesh) m.castShadow = m.receiveShadow = true; }); if (cheer) { this.p.setEmo?.('happy'); this.happy = 1.4; } }
  resize() { const b = this.canvas.parentElement.getBoundingClientRect(); if (b.width < 2 || b.height < 2) return; this.r.setSize(b.width, b.height, false); this.cam.aspect = b.width / b.height; this.cam.updateProjectionMatrix(); }
  _frame(t) {
    const dt = Math.min(0.05, (t - this.last) / 1000 || 0.016); this.last = t;
    if (this.happy > 0 && (this.happy -= dt) <= 0) this.p.setEmo?.('neutral');
    this.yaw = damp(this.yaw, this.toYaw, 9, dt); this.p.object.rotation.y = this.yaw; this.podium.rotation.y = this.yaw;
    const f = { body: [0.45, 1.5], face: [0.84, 1.0], top: [0.55, 1.32], legs: [0.31, 0.96], feet: [0.13, 0.66], bag: [0.45, 1.05] }[this.view] || [0.45, 1.5];
    this.cy = damp(this.cy, f[0] * this.H, 6, dt); this.cs = damp(this.cs, f[1] * this.H * this.zoom, 6, dt);
    const d = this.cs / Math.min(1, this.cam.aspect * 1.15) / 2 / Math.tan(THREE.MathUtils.degToRad(12));
    this.cam.position.set(0, this.cy + d * 0.09, d); this.cam.lookAt(0, this.cy, 0);
    this.p.update?.(dt); this.r.render(this.scene, this.cam);
  }
  dispose() { this.ro.disconnect(); this.r.setAnimationLoop(null); this.p.dispose?.(); this.podium.traverse((m) => { m.geometry?.dispose(); m.material?.dispose(); }); this.r.dispose(); this.r.forceContextLoss(); }
}
