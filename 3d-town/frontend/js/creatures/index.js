/** Pets (entities a:*) and ambient wildlife. See docs/CONTRACT.md §7. */
import * as THREE from 'three';
import { Pets } from './pets.js';
import { Ambient } from './ambient.js';

export class Creatures {
  constructor(ctx) {
    this.ctx = ctx; this.group = new THREE.Group(); this.group.name = 'creatures';
    this.pets = new Pets(ctx); this.ambient = new Ambient(ctx); this.group.add(this.pets.group, this.ambient.group); this._f = new THREE.Vector3();
  }
  /** optional callback(kind:'bark'|'meow'|'flap'|'splash'|'quack'|'cluck'|'moo', id, Vector3) for the audio module */
  set onSound(fn) { this.pets.onSound = fn; this.ambient.onSound = fn; }
  /** optional (id, v) → Vector3|null, resolves lookAt ids of people */
  set lookup(fn) { this.pets.lookup = fn; }
  add(e) { return this.pets.add(e); }
  remove(id) { this.pets.remove(id); }
  setState(id, s) { this.pets.setState(id, s); }
  setLocal() {}
  get(id) { return this.pets.get(id); }
  pick(ray) { return this.pets.pick(ray); }
  setLeash(id, getPos) { this.pets.setLeash(id, getPos); }
  setBodies(list) { this.ambient.bodies = list || []; }
  /** optional: by default the weather kind is read from ctx.env.kind and season/night from G */
  setWeather(w) { this.ambient.weather = w; }
  setQuality(q) { this.pets.setQuality(q); this.ambient.setQuality(q); }
  update(dt) {
    dt = Math.min(dt, 0.1); const f = this.ctx.focus || this._f.setFromMatrixPosition(this.ctx.camera.matrixWorld);
    this.pets.update(dt, f); this.ambient.update(dt, f);
  }
  dispose() { this.pets.dispose(); this.ambient.dispose(); this.group.removeFromParent(); }
}
export default Creatures;
