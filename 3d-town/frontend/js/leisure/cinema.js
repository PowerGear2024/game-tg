/**
 * The screen of a city cinema. It lives only while the player is in the hall: then one canvas is painted 15 times a second by the server's clock
 * (shared/cinema.json, films.js), the light goes down and, for him who sits, the camera looks at the screen from the back of the hall.
 */
import * as THREE from 'three';
import { signalClock } from '../lib/shared.js';
import { FILMS, W, H, curtain } from './films.js';

const WIDE = 2.95, FPS = 15, HALL = /^([^/]+)\/hall~(\d+)$/;
const _v = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0);

export class Cinema {
  constructor(app) { this.app = app; this.k = 0; this.dim = 1; this.net = null; fetch('/shared/cinema.json').then((r) => r.json()).then((d) => { this.net = d; }).catch(() => {}); }
  static hall(room) { return HALL.test(room || ''); }
  /** {film, t, next, left}: second t of a film, or the pause before the next one. */
  now() { const D = this.net, s = signalClock.now(), n = Math.floor(s / D.slot), t = s - n * D.slot, F = D.films, L = F.length, film = F[n % L]; return t < film.sec ? { film, t } : { next: F[(n + 1) % L], left: D.slot - t, t }; }

  update(dt) {
    const a = this.app, m = HALL.exec(a.me.room || '');
    if (!m || !this.net || a.inter.buildings.get(m[1])?.premises?.find((p) => p.id === `${m[1]}/${m[2]}`)?.use !== 'cinema') { this.leave(); this.k = 0; return; }
    if (this.room !== a.me.room) { this.leave(); this._enter(m); }
    if (!this.mesh) return;
    const N = this.now(); this.dim += ((N.film ? 0.3 : 0.62) - this.dim) * Math.min(1, dt * 1.6);
    if ((this.wait = (this.wait || 0) - dt) <= 0) { this.wait = 1 / FPS; const g = this.g; g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; if (N.film) FILMS[N.film.id](g, N.t); else curtain(g, N.t, N.next, N.left); this.tex.needsUpdate = true; }
    const seat = a.me.seat, on = seat && /cinema_seat/.test(seat.id) && a.rig.mode === 'follow' && !a.arrival; this.k += ((on ? 1 : 0) - this.k) * Math.min(1, dt * 2.4); if (this.k < 0.004) this.k = 0;
    this.dark.visible = this.k > 0.5; if (this.k) this._look(a.camera);
  }
  /** From the back wall over the heads; on a narrow phone as far back as the hall goes, so that the whole picture is in view. */
  _look(cam) {
    const need = (WIDE * 0.53) / (Math.tan((cam.fov * Math.PI) / 360) * cam.aspect), tall = (WIDE * 0.5625 * 0.85) / Math.tan((cam.fov * Math.PI) / 360), d = Math.min(this.deep, Math.max(need, tall, 3.2)), y = 0.18;
    _v.copy(this.mesh.position).addScaledVector(this.out, d); _v.y += y; _m.lookAt(_v, this.mesh.position, _up); _q.setFromRotationMatrix(_m); const k = this.k * this.k * (3 - 2 * this.k); cam.position.lerp(_v, k); cam.quaternion.slerp(_q, k); cam.updateMatrixWorld();
  }
  _enter([room, id, no]) {
    const a = this.app, r = a.inter.rooms.get(room), seat = a.inter.byId.get(`${id}/cinema_seat_1~${no}`), tv = a.inter.byId.get(`${id}/screen_1~${no}`); if (!r?.rects?.length || !seat || !tv) return; this.room = room;
    const [x0, z0, x1, z1] = r.rects[0], z = (z0 + z1) / 2, P = (x) => a.physics.toWorld(id, x, z), far = (x) => { const [X, Z] = P(x); return Math.hypot(X - tv.x, Z - tv.z); }, s = far(x1) < far(x0) ? 1 : -1, e = s > 0 ? x1 : x0;
    const [X, Z] = P(e - s * 0.24), [Bx, Bz] = P(e - s * 1.24), y = a.me.y; this.out = new THREE.Vector3(Bx - X, 0, Bz - Z).normalize(); this.deep = Math.abs(x1 - x0) - 0.55;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; this.g = cv.getContext('2d'); this.tex = new THREE.CanvasTexture(cv); this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.generateMipmaps = false; this.tex.minFilter = THREE.LinearFilter;
    this.mat = new THREE.MeshBasicMaterial({ map: this.tex, fog: false }); this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(WIDE, WIDE * 0.5625), this.mat); this.mesh.position.set(X, y + 1.62, Z); this.mesh.rotation.y = Math.atan2(this.out.x, this.out.z); this.mesh.name = 'cinema-screen';
    const back = new THREE.Mesh(new THREE.BoxGeometry(WIDE + 0.12, WIDE * 0.5625 + 0.12, 0.05), new THREE.MeshBasicMaterial({ color: '#0b0a0d', fog: false })); back.position.z = -0.032; this.mesh.add(back);
    const dark = new THREE.Mesh(new THREE.PlaneGeometry(40, 16), new THREE.MeshBasicMaterial({ color: '#07060a', fog: false })); dark.position.set(0, 8.2, -0.75); dark.visible = false; this.mesh.add(dark); this.dark = dark; // instead of the sky over the open wall
    a.scene.add(this.mesh); this.wait = 0;
  }
  leave() {
    if (!this.mesh) { this.room = null; return; } this.app.scene.remove(this.mesh); this.mesh.geometry.dispose(); for (const c of this.mesh.children) { c.geometry.dispose(); c.material.dispose(); } this.mat.dispose(); this.tex.dispose(); this.mesh = this.mat = this.tex = this.g = this.room = null; this.dim = 1;
  }
  /** After env.update(), which sets the exposure anew for every picture: the hall is dark, the film is not. */
  light(env) { if (!this.mesh) return; const k = this.dim, p = env?.post?.final?.uniforms; this.app.renderer.toneMappingExposure *= k; if (p?.expo) p.expo.value *= k; this.mat.color.setScalar(0.92 / k); }
}
