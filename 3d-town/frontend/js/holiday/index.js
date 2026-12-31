import * as THREE from 'three';
import { G, clamp } from '../lib/shared.js';
import { Tree, HU } from './tree.js';
import { Bulbs } from './lights.js';

export class Holiday {
  constructor(ctx) {
    this.ctx = ctx; this.group = new THREE.Group(); this.group.name = 'holiday'; const f = (ctx.world?.props || []).find((p) => p.kind === 'fountain_main') || { x: 0, z: 0 }; this.pos = new THREE.Vector3(f.x, f.y || 0, f.z);
    this.tree = new Tree(ctx.quality); this.tree.group.position.copy(this.pos); this.group.add(this.tree.group);
    this.bulbs = new Bulbs(this.tree.bulbs.map((b) => ({ ...b, p: [b.p[0] + this.pos.x, b.p[1] + this.pos.y, b.p[2] + this.pos.z] }))); this.group.add(this.bulbs.mesh);
    const env = ctx.env; if (env) { env.registerLight({ pos: this.pos.clone().add(new THREE.Vector3(0, 5.2, 0)), color: '#ffb15a', intensity: 80, range: 20, halo: 0, isOn: () => HU.uOn.value }); }
    ctx.scene.add(this.group);
  }
  update(dt) {
    const t = Math.max(0, G.time.value), on = 0.16 + 0.84 * G.lamps.value; HU.uOn.value = on; const m = HU.uMode.value, T = t / 14, k = Math.floor(T) % 4, f = clamp((T % 1 - 0.85) / 0.15, 0, 1); m.set(0, 0, 0, 0); m.setComponent(k, 1 - f); m.setComponent((k + 1) % 4, f);
    const p = HU.uPulse.value; p.set(0.72 + 0.28 * Math.sin(t * 0.9), 0.72 + 0.28 * Math.sin(t * 0.9 + 2.09), 0.72 + 0.28 * Math.sin(t * 0.9 + 4.19), 0.95 + 0.05 * Math.sin(t * 2.3));
    this.tree.lod(this.ctx.camera.position.distanceTo(this.pos));
  }
}
