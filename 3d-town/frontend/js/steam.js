/** Warm steam, foam and drops round everybody who washes: whoever wears the bathing costume (actions.py `_undress`) gets them. Loaded with the first shower. */
import * as THREE from 'three';

const PUFFS = 16, DROPS = 40, FOAM = 26, MAX = 4;
const soft = (hard) => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(hard, 'rgba(255,255,255,.55)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); };
const rnd = (i, k) => { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); };

export class Steam {
  constructor(app) {
    this.app = app; this.t = 0; this.sets = []; this._m = new THREE.Matrix4();
    this.puff = new THREE.PointsMaterial({ map: soft(0.35), color: '#f4f8fb', size: 0.5, transparent: true, opacity: 0.2, depthWrite: false });
    this.drop = new THREE.PointsMaterial({ map: soft(0.7), color: '#d6efff', size: 0.035, transparent: true, opacity: 0.75, depthWrite: false });
    this.ball = new THREE.SphereGeometry(1, 8, 6); this.foam = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.6, emissive: '#dfe9f2', emissiveIntensity: 0.25 });
  }
  _set() {
    const pts = (n, m) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); const p = new THREE.Points(g, m); p.frustumCulled = false; return p; };
    const s = { group: new THREE.Group(), puffs: pts(PUFFS, this.puff), drops: pts(DROPS, this.drop), foam: new THREE.InstancedMesh(this.ball, this.foam, FOAM) }; s.foam.frustumCulled = false;
    s.group.add(s.puffs, s.drops, s.foam); this.app.scene.add(s.group); return s;
  }
  update(dt) {
    this.t += dt; let n = 0; const t = this.t, me = this.app.me;
    for (const e of this.app.ents.values()) {
      if (e.full?.outfit?.top !== 'swim' || n >= MAX) continue; const q = e.state.pos; if (Math.hypot(q.x - me.x, q.z - me.z) > 25) continue;
      const s = (this.sets[n] ||= this._set()), H = this.app.mod.characters?.get?.(e.id)?.actor?.body?.D?.H || 1.6, P = s.puffs.geometry.attributes.position, W = s.drops.geometry.attributes.position; n++;
      s.group.visible = true; s.group.position.copy(q); s.group.rotation.y = e.state.rot;
      for (let i = 0; i < PUFFS; i++) { const k = (t * (0.16 + 0.1 * rnd(i, 1)) + rnd(i, 2)) % 1, a = rnd(i, 3) * 6.28 + t * 0.25, r = 0.18 + 0.3 * rnd(i, 4) + 0.15 * k; P.setXYZ(i, Math.cos(a) * r, H * (0.1 + 1.15 * k), Math.sin(a) * r); }
      for (let i = 0; i < DROPS; i++) { const k = (t * (1.5 + rnd(i, 1)) + rnd(i, 2)) % 1, a = rnd(i, 3) * 6.28, r = 0.08 + 0.26 * rnd(i, 4); W.setXYZ(i, Math.cos(a) * r, H * 1.25 * (1 - k * k), Math.sin(a) * r); }
      for (let i = 0; i < FOAM; i++) { const a = rnd(i, 5) * 6.28, y = H * (0.2 + 0.34 * rnd(i, 6)), w = 0.03 + 0.045 * rnd(i, 7) + 0.005 * Math.sin(t * 2 + i), r = H * 0.1; this._m.makeScale(w, w * 0.85, w).setPosition(Math.cos(a) * r * 1.1, y, Math.sin(a) * r); s.foam.setMatrixAt(i, this._m); }
      P.needsUpdate = W.needsUpdate = s.foam.instanceMatrix.needsUpdate = true;
    }
    for (let i = n; i < this.sets.length; i++) this.sets[i].group.visible = false; this.on = n > 0;
  }
}
