/** Ambient wildlife: flocks, plaza birds, ducks, fish, insects, fireflies, squirrels, frogs, farm animals. */
import * as THREE from 'three';
import { G, rng, clamp, damp, dampAngle } from '../lib/shared.js';
import { Site, inPoly } from './site.js';
import { Herd, Decals, MODELS } from './herd.js';

const TAU = Math.PI * 2, S = Math.sin, rnd = Math.random, R = (a, b) => a + (b - a) * rnd();
const sm = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const col = (h) => new THREE.Color(h), pick = (a) => a[Math.floor(rnd() * a.length)];
const TINT = {
  pigeon: ['#ffffff', '#dfe3ec', '#9ea4b0', '#fff6ea', '#c9b8a8'].map(col), sparrow: ['#ffffff', '#ffe9d0', '#e8d8c4'].map(col), hen: ['#fdf6ea', '#c8743a', '#a4562c', '#f0d5a8', '#5a4a44'].map(col), rooster: col('#b5432a'),
  drake: col('#1f7a55'), duckF: col('#a07a50'), duckling: col('#ffd95c'), sheep: ['#ffffff', '#f6ead6', '#d8c9b4'].map(col), white: col('#ffffff'), squirrel: ['#ffffff', '#ffd2b0', '#c7b0a4'].map(col), frog: ['#ffffff', '#dcff9a', '#c8b48a'].map(col),
  butterfly: ['#ffffff', '#ffb43c', '#ff7a3c', '#6fb4ff', '#ffe25a', '#d48bff', '#ff8fb8'].map(col), dragon: ['#39c7d9', '#3f7de0', '#58c767', '#e0584a'].map(col), swallow: col('#39424f'), goose: col('#8f8578'), gull: col('#ffffff'),
};
const Q = { high: 1, medium: 0.7, low: 0.4 };

export class Ambient {
  constructor(ctx) {
    this.ctx = ctx; this.group = new THREE.Group(); this.group.name = 'ambient'; this.site = new Site(ctx.world); this.bodies = null; this.own = [{ x: 0, z: 0, speed: 0 }]; this.t = 0; this.tick = 0; this.onSound = null; this.weather = null;
    this.herds = {}; this.decals = new Decals(120); this.group.add(this.decals.mesh); this.snd = new THREE.Vector3(); this.lastF = new THREE.Vector3(1e9, 0, 0);
    const W = ctx.world; this.world = W; const r = rng('wildlife' + (W.seed || 0));
    this.setQuality(ctx.quality || 'high'); this.initBirds(r); this.initSky(r); this.initDucks(r); this.initFarm(r); this.initAnchors(r); this.initFireflies(r);
  }
  setQuality(q) { this.q = Q[q] ?? 1; if (this.herds.cow) this.herds.cow.mesh.castShadow = this.herds.sheep.mesh.castShadow = q !== 'low'; }
  herd(k, cap, opt) { let h = this.herds[k]; if (!h) { h = this.herds[k] = new Herd(MODELS[k](), cap, opt); this.group.add(h.mesh); } return h; }
  sound(kind, x, y, z) { if (this.onSound && Math.hypot(x - this.f.x, z - this.f.z) < 22) this.onSound(kind, null, this.snd.set(x, y, z)); }
  /** nearest body: distance²; speeds enlarge the scare radius */
  scare(x, z, base) { let hit = null; for (const b of this.B) { const dx = x - b.x, dz = z - b.z, r = base + Math.min(2.6, (b.speed || 0) * 0.55); if (dx * dx + dz * dz < r * r) { hit = b; break; } } return hit; }
  env() {
    const e = this.ctx.env || {}, w = this.weather || {}; this.night = G.night.value; 
    const k = w.kind || e.kind || ''; this.rain = k === 'rain' || k === 'storm' ? 1 : 0; this.storm = k === 'storm'; this.snowing = k === 'snow'; this.warm = clamp(G.summer.value + G.spring.value + G.autumn.value * 0.35, 0, 1) * (1 - clamp(G.snow.value * 2, 0, 1));
    this.day = this.night < 0.5; this.ice = clamp((G.snow.value - 0.35) * 2.5, 0, 1) * clamp((G.winter.value - 0.3) * 2, 0, 1);   // still water freezes (see terrain/water.js)
  }
  update(dt, f) {
    this.t += dt; this.tick++; this.f = f; this.env();
    if (this.bodies && this.bodies.length) this.B = this.bodies; else { const o = this.own[0], v = Math.hypot(f.x - o.x, f.z - o.z) / Math.max(dt, 1e-3); o.speed = v > 15 ? 0 : damp(o.speed, v, 8, dt); o.x = f.x; o.z = f.z; this.B = this.own; }
    this.decals.begin(); this.updateBirds(dt); this.updateSky(dt); this.updateDucks(dt); this.updateFish(dt); this.updateInsects(dt); this.updateSquirrels(dt); this.updateFrogs(dt); this.updateFarm(dt); this.updateRipples(dt); this.decals.end();
    const F = this.fireflies.material.uniforms; F.uLevel.value = damp(F.uLevel.value, this.night > 0.35 ? this.warm * (1 - this.rain) * sm((G.summer.value + G.spring.value * 0.5) * 1.4) * sm((this.night - 0.35) * 3) : 0, 1.5, dt); this.fireflies.visible = F.uLevel.value > 0.01; if (this.fireflies.visible && this.tick % 30 === 0) this.placeFireflies();
  }
  shadow(x, y, z, yaw, w, l, h = 0) { this.decals.put(0, x, y + 0.012, z, yaw, w * (1 + h * 0.5), l * (1 + h * 0.5), clamp(1 - h * 0.6, 0, 1) * (1 - 0.5 * this.night)); }

  // ------------------------------------------------------------ pigeons & sparrows
  initBirds(r) {
    const W = this.world, s = this.site; this.birds = []; this.perches = []; this.groups = [];
    const plazas = (W.plazas || []).filter((p) => p.surface !== 'asphalt'), onPlaza = (p, x, z) => p.poly ? inPoly(p.poly, x, z) : Math.hypot(x - p.x, z - p.z) < p.r;
    const group = (kind, x, z, rad, n, test) => { const spots = []; for (let i = 0; i < 160 && spots.length < 14; i++) { const a = r() * TAU, d = Math.sqrt(r()) * rad, px = x + Math.cos(a) * d, pz = z + S(a) * d; if (s.free(px, pz, 0.3) && (!test || test(px, pz))) spots.push([px, pz]); } if (spots.length < 3) return false; const g = { kind, x, z, rad, spots, test, n }; this.groups.push(g); for (let i = 0; i < n; i++) { const p = r.pick(spots); this.birds.push(this.bird(kind, g, p[0], p[1])); } return true; };
    for (const p of plazas) { const n = p.r > 10 ? 2 : 1; for (let i = 0; i < n; i++) { const a = 0.6 + i * 2.4; group('pigeon', p.x + Math.cos(a) * p.r * 0.45, p.z + S(a) * p.r * 0.45, Math.min(5, p.r * 0.5), p.r > 10 ? 8 : 5, (x, z) => onPlaza(p, x, z)); } if (this.birds.length > 20) break; }
    const seats = (W.props || []).filter((p) => ['birdbath', 'birdhouse', 'bench', 'cafe_table', 'picnic_table'].includes(p.kind)), used = [];
    for (const p of seats.sort((a, b) => ['birdbath', 'birdhouse', 'cafe_table'].includes(b.kind) - ['birdbath', 'birdhouse', 'cafe_table'].includes(a.kind))) { if (used.length >= 8) break; if (used.some((u) => Math.hypot(u.x - p.x, u.z - p.z) < 18)) continue; if (group('sparrow', p.x, p.z, 3.4, 4)) used.push(p); }
    if (!used.length && plazas[0]) group('sparrow', plazas[0].x, plazas[0].z, plazas[0].r * 0.7, 6);
    for (const f of W.fences || []) if (f.kind !== 'hedge' && f.h < 2.2) { const n = Math.max(1, Math.round(Math.hypot(f.bx - f.ax, f.bz - f.az) / 3)); for (let i = 0; i < n; i++) { const t = (i + 0.5) / n; this.perches.push([f.ax + (f.bx - f.ax) * t, f.h + 0.02, f.az + (f.bz - f.az) * t]); } }
    const TOP = { lamp_street: 3.42, bench: 0.92, signpost: 2.2, clock_post: 3.6, bus_stop: 2.62, market_stall: 2.72 }; for (const p of W.props || []) if (TOP[p.kind]) this.perches.push([p.x, (p.y || 0) + TOP[p.kind], p.z]);
    this.roosts = (W.trees || []).filter((t) => t.species !== 'sapling').map((t) => [t.x, s.y(t.x, t.z) + 3.4 * (t.scale || 1), t.z]);
    this.herd('pigeon', 24, { wing: 3.7, rough: 0.7 }); this.herd('sparrow', 34, { wing: 8.7 });
  }
  bird(kind, g, x, z) { const y = this.site.y(x, z); return { kind, g, x, y, z, rot: R(0, TAU), st: 0, act: 0, t: R(0, 3), dur: R(1, 4), tx: x, tz: z, hop: 0, head: 0, yaw: 0, pitch: 0, fold: 1, leg: 0, ph: R(0, 9), s: R(0.92, 1.1) * (kind === 'pigeon' ? 1.3 : 1.5), tint: pick(TINT[kind]), p0: [x, y, z], p1: [x, y, z], H: 0, ft: 0, fT: 1, hide: false, next: 0, react: -1, amp: 0, roll: 0 }; }
  /** choose apex so that the arc never crosses a building */
  fly(b, x, y, z, next) {
    const s = this.site; b.p0[0] = b.x; b.p0[1] = b.y; b.p0[2] = b.z; b.p1[0] = x; b.p1[1] = y; b.p1[2] = z; const d = Math.hypot(x - b.x, z - b.z); let H = 0.8 + d * 0.09;
    for (let k = 0; k < 7; k++) { let ok = true; for (let i = 1; i < 30 && ok; i++) { const u = i / 30, top = s.roof(b.x + (x - b.x) * u, b.z + (z - b.z) * u); if (top && this.arc(b.y, y, H, u) < top) ok = false; } if (ok) break; H += 2.5; if (k === 6) return false; }
    b.H = H; b.fT = Math.max(0.7, (d + H) / (b.kind === 'pigeon' ? 7.5 : 6.2)); b.ft = 0; b.st = 1; b.next = next; b.hide = false; b.act = 0; return true;
  }
  arc(y0, y1, H, u) { return y0 + (y1 - y0) * u + H * Math.pow(S(Math.PI * Math.pow(u, 0.8)), 0.85); }
  flee(b, from) {
    const a0 = Math.atan2(b.x - from.x, b.z - from.z), away = this.rain || !this.day; let best = null, bs = 1e9;
    for (let i = 0; i < 24; i++) { const l = away || rnd() < 0.35 ? this.roosts : this.perches; if (!l.length) break; const p = pick(l), dx = p[0] - b.x, dz = p[2] - b.z, d = Math.hypot(dx, dz); if (d < 6 || d > 45) continue; const ang = Math.abs(Math.atan2(S(Math.atan2(dx, dz) - a0), Math.cos(Math.atan2(dx, dz) - a0))), sc = ang * 8 + d * 0.5 + rnd() * 8; if (sc < bs && !this.scare(p[0], p[2], 3)) { bs = sc; best = p; this.pr = l === this.roosts; } }
    if (best && this.fly(b, best[0] + R(-0.05, 0.05), best[1], best[2] + R(-0.05, 0.05), this.pr ? 3 : 2)) { this.sound('flap', b.x, b.y, b.z); return; }
    const a = a0 + R(-0.6, 0.6); this.fly(b, b.x + S(a) * 45, 22, b.z + Math.cos(a) * 45, 3); this.sound('flap', b.x, b.y, b.z);
  }
  home(b) { for (let i = 0; i < 6; i++) { const p = pick(b.g.spots); if (!this.scare(p[0], p[1], 4.5) && this.fly(b, p[0], this.site.y(p[0], p[1]), p[1], 0)) return true; } return false; }
  updateBirds(dt) {
    const f = this.f, s = this.site, H = this.herds, act = this.day && !this.storm; H.pigeon.begin(); H.sparrow.begin();
    const lim = this.q; let i = -1;
    for (const b of this.birds) {
      i++; if (lim < 1 && (i % 10) / 10 >= lim + 0.1) continue;
      const D = Math.hypot(b.g.x - f.x, b.g.z - f.z); if (D > 62) { if (b.st !== 0 && b.st !== 3 && act) { const p = b.g.spots[i % b.g.spots.length]; b.st = 0; b.x = p[0]; b.z = p[1]; b.y = s.y(p[0], p[1]); b.act = 0; b.t = 0; b.fold = 1; } continue; }
      const pig = b.kind === 'pigeon'; b.t += dt; let amp = 0, wing = 0, pt = 0, hp = 0, hy = 0, leg = 0, y = b.y;
      if (b.st === 0) {
        if (b.react >= 0 && (b.react -= dt) < 0) { b.react = -1; this.flee(b, this.from || f); }
        else if ((this.tick + i) % 5 === 0) { const h = this.scare(b.x, b.z, pig ? 1.5 : 2.1); if (h) { this.from = h; this.flee(b, h); for (const o of b.g.spots.length ? this.birds : []) if (o !== b && o.g === b.g && o.st === 0 && o.react < 0 && Math.hypot(o.x - b.x, o.z - b.z) < 3) o.react = 0.05 + rnd() * 0.45; } else if ((!act || (this.rain && i % 3)) && rnd() < 0.05) this.flee(b, { x: b.x + R(-1, 1), z: b.z + R(-1, 1) }); }
        if (b.st === 0) {
          if (b.t > b.dur) { b.t = 0; const u = rnd(); if (u < 0.42) { b.act = 2; b.dur = R(0.8, 2.4); } else if (u < 0.85) { const a = b.rot + R(-1.6, 1.6), d = R(0.3, 1.6), x = b.x + S(a) * d, z = b.z + Math.cos(a) * d, gx = x - b.g.x, gz = z - b.g.z; if (gx * gx + gz * gz < b.g.rad * b.g.rad && s.clear(b.x, b.z, x, z, 0.14) && (!b.g.test || b.g.test(x, z))) { b.act = 1; b.tx = x; b.tz = z; b.dur = 6; } else { b.act = 1; b.tx = b.x + (b.g.spots[i % b.g.spots.length][0] - b.x) * 0.2; b.tz = b.z + (b.g.spots[i % b.g.spots.length][1] - b.z) * 0.2; if (!s.clear(b.x, b.z, b.tx, b.tz, 0.14)) b.act = 0; b.dur = 3; } } else { b.act = 0; b.dur = R(0.6, 2.2); b.yaw = R(-1.1, 1.1); } }
          if (b.act === 1) {
            const dx = b.tx - b.x, dz = b.tz - b.z, d = Math.hypot(dx, dz); if (d < 0.05) { b.act = 2; b.t = 0; b.dur = R(0.7, 2); } else {
              b.rot = dampAngle(b.rot, Math.atan2(dx, dz), 9, dt);
              if (pig) { const v = 0.42 * dt; b.x += dx / d * Math.min(v, d); b.z += dz / d * Math.min(v, d); b.ph += dt * 13; leg = S(b.ph) * 0.65; hp = 0.12 + S(b.ph * 2) * 0.2; }
              else { b.hop += dt / 0.24; if (b.hop >= 1) b.hop = 0; const u = clamp((b.hop - 0.15) / 0.7, 0, 1); if (u > 0 && u < 1) { const v = 0.75 * dt; b.x += dx / d * Math.min(v, d); b.z += dz / d * Math.min(v, d); } y = s.y(b.x, b.z) + S(u * Math.PI) * 0.045; pt = -0.12 + u * 0.2; }
              b.y = s.y(b.x, b.z); if (y < b.y) y = b.y;
            }
          } else if (b.act === 2) { const c = (b.t * (pig ? 2.1 : 2.8) + b.ph) % 1.6, k = c < 0.5 ? S(c / 0.5 * Math.PI) : 0; pt = 0.75 * k; hp = 0.75 * k; }
          else { hy = b.yaw * sm(b.t * 8) * sm((b.dur - b.t) * 8); hp = -0.12; }
        }
      } else if (b.st === 1) {
        b.ft += dt / b.fT; const u = Math.min(1, b.ft), e = u * u * (3 - 2 * u) * 0.6 + u * 0.4, x = b.p0[0] + (b.p1[0] - b.p0[0]) * e, z = b.p0[2] + (b.p1[2] - b.p0[2]) * e, ny = this.arc(b.p0[1], b.p1[1], b.H, e), vy = (ny - b.y) / Math.max(dt, 1e-3), v = Math.hypot(x - b.x, z - b.z) / Math.max(dt, 1e-3);
        if (v > 0.05) { const want = Math.atan2(x - b.x, z - b.z), o = b.rot; b.rot = dampAngle(b.rot, want, 14, dt); b.roll = damp(b.roll, clamp(-(b.rot - o) / Math.max(dt, 1e-3) * 0.12, -0.7, 0.7), 8, dt); }
        b.x = x; b.y = y = ny; b.z = z; pt = clamp(-Math.atan2(vy, v + 1) * 0.7, -0.9, 0.55); if (u > 0.86) pt = -0.7 * sm((u - 0.86) / 0.1);
        const glide = u > 0.45 && u < 0.85 && S(b.ph + b.ft * b.fT * 2.2) > 0.25; amp = glide ? 0.07 : u > 0.86 ? 1.0 : 0.85; wing = glide ? 0.16 : 0.12;
        if (b.ft >= 1) { b.st = b.next; b.t = 0; b.dur = b.next === 2 ? R(5, 14) : b.next === 3 ? R(12, 26) : R(0.4, 1.5); b.act = 0; b.roll = 0; b.y = b.p1[1]; b.fold = 0.2; if (b.next === 3) b.hide = true; }
      } else if (b.st === 2) { hy = S(b.t * 0.9 + b.ph) > 0.2 ? 0.8 : -0.6; hy *= sm(Math.abs(S(b.t * 0.9 + b.ph) - 0.2) * 4); if ((this.tick + i) % 7 === 0 && b.t > 0.6 && this.scare(b.x, b.z, 1.6) && b.y < 2.4) this.flee(b, this.scare(b.x, b.z, 1.6)); else if (b.t > b.dur) { if (!act || !this.home(b)) { b.t = 0; b.dur = R(4, 9); if (!act) this.flee(b, { x: b.x + R(-1, 1), z: b.z + R(-1, 1) }); } } }
      else if (b.t > b.dur) { b.t = 0; b.dur = R(3, 9); if (act && !(this.rain && i % 3)) { if (b.y > 15) { const p = pick(b.g.spots), a = R(0, TAU); b.x = p[0] + S(a) * 40; b.z = p[1] + Math.cos(a) * 40; b.y = 20; } this.home(b); } }
      if (b.hide) { b.amp = 0; continue; }
      b.fold = damp(b.fold, b.st === 1 ? 0 : 1, 11, dt); b.amp = damp(b.amp, amp, 14, dt); b.head = damp(b.head, hp, 24, dt); b.pitch = damp(b.pitch, pt, b.st === 1 ? 8 : 22, dt); b.hy = damp(b.hy || 0, hy, 14, dt);
      const dx = b.x - f.x, dz = b.z - f.z; if (dx * dx + dz * dz > 3600) continue;
      H[b.kind].put(b.x, y, b.z, b.rot, b.pitch, b.roll, b.s, wing, b.head, b.hy, leg, b.amp, pig ? 27 : 42, b.ph * 7, b.fold, b.tint);
      if (b.st === 0) this.shadow(b.x, b.y, b.z, b.rot, pig ? 0.09 : 0.055, pig ? 0.15 : 0.085, (y - b.y) * 4);
    }
    H.pigeon.end(); H.sparrow.end();
  }

  // ------------------------------------------------------------ high flocks
  initSky(r) {
    const e = this.world.edge || [[-60, -60], [60, 60]]; let R0 = 0, cx = 0, cz = 0; for (const p of e) { cx += p[0] / e.length; cz += p[1] / e.length; } for (const p of e) R0 = Math.max(R0, Math.hypot(p[0] - cx, p[1] - cz));
    const w = this.site.water.slice().sort((a, b) => (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]) - (a.box[2] - a.box[0]) * (a.box[3] - a.box[1]))[0];
    this.flocks = [{ kind: 'swallow', n: 12, rx: Math.min(46, R0 * 0.5), rz: Math.min(34, R0 * 0.4), y: 19, v: 8.5, s: 0.8, cx, cz }, { kind: 'goose', n: 9, rx: R0 * 0.75, rz: R0 * 0.55, y: 36, v: 9, s: 1.45, cx, cz }, { kind: 'gull', n: 5, rx: 15, rz: 12, y: 15, v: 5.2, s: 1.1, cx: w ? (w.box[0] + w.box[2]) / 2 : cx, cz: w ? (w.box[1] + w.box[3]) / 2 : cz }];
    for (const k of this.flocks) { k.a = r() * TAU; k.out = 0; k.b = Array.from({ length: k.n }, (_, i) => { const side = i % 2 ? 1 : -1, row = Math.ceil(i / 2); return k.kind === 'goose' ? { dx: side * row * 1.5, dz: -row * 1.7, dy: r.range(-0.2, 0.2), ph: r() * TAU, w: r.range(0.9, 1.1), amp: 0, s: 1 } : k.kind === 'swallow' ? { dx: r.range(-5, 5), dz: r.range(-7, 7), dy: r.range(-2.4, 2.4), ph: r() * TAU, w: r.range(0.8, 1.2), amp: 0, s: r.range(0.9, 1.1) } : { dx: 0, dz: 0, dy: r.range(-3.5, 3.5), ph: i / k.n * TAU, w: r.range(0.85, 1.15), amp: 0, s: r.range(0.9, 1.12) }; }); }
    this.herd('sky', 26, { wing: 1.6 });
  }
  updateSky(dt) {
    const h = this.herds.sky, t = this.t, w = G.wind.value; h.begin();
    for (const k of this.flocks) {
      const on = this.day && !this.storm && (k.kind !== 'swallow' || G.winter.value < 0.5) && (k.kind !== 'goose' || G.autumn.value + G.spring.value > 0.3 || G.summer.value > 0.5);
      k.out = damp(k.out, on ? 0 : 1, 0.35, dt); if (k.out > 0.96) continue;
      k.a += k.v / Math.max(k.rx, k.rz) * dt; const n = Math.ceil(k.n * (0.4 + 0.6 * this.q)), T = TINT[k.kind], scale = k.s * (1 - sm((k.out - 0.6) * 3));
      const P = (a) => { const q = k.rx * (1 + 0.25 * S(a * 2.3 + 1)); this._x = k.cx + Math.cos(a) * q; this._z = k.cz + S(a) * k.rz * (1 + 0.2 * S(a * 1.7)); this._y = k.y + S(a * 3) * 2.5 + k.out * 40; };
      for (let i = 0; i < n; i++) {
        const b = k.b[i]; let x, y, z, yaw, roll, a = k.a;
        if (k.kind === 'gull') { a = k.a * b.w + b.ph; const rr = 0.65 + 0.35 * S(b.ph * 3 + t * 0.11); x = k.cx + Math.cos(a) * k.rx * rr; z = k.cz + S(a) * k.rz * rr; y = k.y + b.dy + S(t * 0.4 + b.ph) * 1.2 + k.out * 40; yaw = Math.atan2(-S(a) * k.rx, Math.cos(a) * k.rz); roll = -0.38; }
        else {
          P(a); const X = this._x, Z = this._z, Y = this._y; P(a + 0.02); yaw = Math.atan2(this._x - X, this._z - Z); P(a + 0.12); const y2 = Math.atan2(this._x - X, this._z - Z); roll = clamp(-(Math.atan2(S(y2 - yaw), Math.cos(y2 - yaw))) * 3, -0.6, 0.6);
          const nz = k.kind === 'swallow' ? 1 : 0.12, ox = b.dx + S(t * 0.7 * b.w + b.ph) * 1.6 * nz, oz = b.dz + S(t * 0.5 + b.ph * 2) * 1.8 * nz, c = Math.cos(yaw), s = S(yaw); x = X + ox * c + oz * s; z = Z - ox * s + oz * c; y = Y + b.dy + S(t * 0.9 * b.w + b.ph) * nz; yaw += Math.cos(t * 0.7 * b.w + b.ph) * 0.14 * nz;
        }
        const g = S(t * (k.kind === 'goose' ? 0.35 : 0.62) * b.w + b.ph * 1.7) > (k.kind === 'gull' ? -0.55 : k.kind === 'swallow' ? 0.1 : 0.75); b.amp = damp(b.amp, g ? 0.04 : k.kind === 'gull' ? 0.42 : 0.62, 5, dt);
        h.put(x, y, z, yaw, 0, roll, scale * b.s, g ? 0.14 : 0.08, 0, 0, 0, b.amp, k.kind === 'swallow' ? 19 : k.kind === 'goose' ? 8 : 7, b.ph * 5, 0, T);
      }
    }
    h.end();
  }

  // ------------------------------------------------------------ ducks
  initDucks(r) {
    this.ducks = []; const s = this.site; this.herd('duck', 22);
    const add = (w, tint, sc, lead = null, ord = 0) => { for (let i = 0; i < 200; i++) { const x = lead ? lead.x - ord * 0.2 : r.range(w.box[0], w.box[2]), z = lead ? lead.z : r.range(w.box[1], w.box[3]); if (!lead && (w.sd(x, z) < 1.2 || s.hit(x, z, 0.5))) continue; const d = { w, x, z, rot: r() * TAU, v: 0, want: r() * TAU, t: r() * 5, act: 0, s: sc, tint, lead, ord, ph: r() * 9, pitch: 0, head: 0, hy: 0, sd: 9, q: r() }; this.ducks.push(d); return d; } return null; };
    const big = s.water.slice().sort((a, b) => (a.kind === 'river') - (b.kind === 'river'));
    let fam = false; for (const w of big) { const n = w.kind === 'river' ? 3 : 4; let m = null; for (let i = 0; i < n && this.ducks.length < 21; i++) m = add(w, i % 2 ? TINT.duckF : TINT.drake, r.range(0.95, 1.08)) || m; if (!fam && m && w.kind !== 'river') { fam = true; const mum = add(w, TINT.duckF, 1); if (mum) for (let i = 1; i <= 4; i++) add(w, TINT.duckling, 0.46, mum, i); } }
  }
  updateDucks(dt) {
    const h = this.herds.duck, f = this.f, s = this.site, lv = s.level, t = this.t; h.begin(); let i = -1;
    for (const d of this.ducks) {
      i++; const dx = d.x - f.x, dz = d.z - f.z; if (dx * dx + dz * dz > 6400) continue;
      if (d.lead && G.spring.value + G.summer.value < 0.4) continue; const thaw = d.w.kind === 'river' ? 1 : 1 - sm(this.ice * 2.5); if (thaw < 0.02) continue;
      d.t -= dt; const sleep = !this.day && !d.lead; let v = 0.3, pitch = 0, hp = 0, hy = 0;
      if (d.lead) { const L = d.lead, k = 0.34 * d.ord + 0.12, tx = L.x - S(L.rot + S(t + d.ord) * 0.15) * k, tz = L.z - Math.cos(L.rot + S(t + d.ord) * 0.15) * k, e = Math.hypot(tx - d.x, tz - d.z); d.want = e > 0.08 ? Math.atan2(tx - d.x, tz - d.z) : L.rot; v = Math.min(1.1, e * 1.8); }
      else {
        if ((this.tick + i) % 4 === 0) {
          d.sd = d.w.sd(d.x, d.z); const b = this.scare(d.x, d.z, 2.6);
          if (b) { d.want = Math.atan2(d.x - b.x, d.z - b.z); d.act = 2; d.t = 2.5; if (rnd() < 0.04) this.sound('quack', d.x, lv, d.z); }
          const ax = d.x + S(d.rot) * 0.8, az = d.z + Math.cos(d.rot) * 0.8;
          if (d.sd < 1 || s.hit(ax, az, 0.35) || d.w.sd(ax, az) < 0.55) { let bs = -1e9, ba = d.want; for (let k = 0; k < 8; k++) { const a = d.rot + k * TAU / 8 + 0.2, x = d.x + S(a) * 1.3, z = d.z + Math.cos(a) * 1.3, q = d.w.sd(x, z) - (s.hit(x, z, 0.4) ? 5 : 0) - Math.abs(k > 4 ? 8 - k : k) * 0.12; if (q > bs) { bs = q; ba = a; } } d.want = ba; if (d.act === 1) d.act = 0; }
        }
        if (d.t < 0) { d.t = R(2, 7); const u = rnd(); d.act = d.act === 2 ? 0 : sleep ? 3 : u < 0.18 && !this.ducks.some((o) => o.lead === d) ? 1 : u < 0.4 ? 3 : 0; d.want = d.rot + R(-1.3, 1.3); if (d.act === 1) { d.t = 2.6; this.ripple(d.x, lv, d.z, 0.7); } if (u > 0.97) this.sound('quack', d.x, lv, d.z); }
        if (d.act === 1) { v = 0; pitch = 1.25; hp = 0.5; } else if (d.act === 2) v = 0.95; else if (d.act === 3) { v = 0.03; if (sleep) { hy = 2.7; hp = 0.15; } else { hp = S(t * 6 + d.ph) * 0.12 + 0.1; hy = S(t * 0.8 + d.ph) * 0.8; } }
      }
      d.v = damp(d.v, v, 2, dt); const o = d.rot; d.rot = dampAngle(d.rot, d.want, 1.6 + d.v * 1.5, dt); const turn = (d.rot - o) / Math.max(dt, 1e-3);
      const nx = d.x + S(d.rot) * d.v * dt, nz = d.z + Math.cos(d.rot) * d.v * dt; if (d.w.sd(nx, nz) > 0.3 && !s.hit(nx, nz, 0.16)) { d.x = nx; d.z = nz; } else { d.v *= 0.5; if (d.lead) d.v = 0; }
      d.pitch = damp(d.pitch, pitch, 4, dt); d.head = damp(d.head, hp, 8, dt); d.hy = damp(d.hy, hy + clamp(turn * 0.3, -0.5, 0.5), 5, dt);
      const y = lv + S(t * 1.8 + d.ph) * 0.008 - d.pitch * 0.02; h.put(d.x, y + 0.01, d.z, d.rot, d.pitch + S(t * 1.5 + d.ph) * 0.02, S(t * 2.1 + d.ph) * 0.03, d.s * thaw, 0, d.head, d.hy, 0, 0, 0, 0, 1, d.tint);
      const wk = clamp((d.v - 0.08) * 1.6, 0, 0.75), L = (0.55 + d.v * 0.9) * d.s; this.decals.put(2, d.x - S(d.rot) * (L - 0.24 * d.s), lv + 0.03, d.z - Math.cos(d.rot) * (L - 0.24 * d.s), d.rot, 0.36 * d.s + d.v * 0.2, L, wk);
      if (d.v < 0.12) this.decals.put(1, d.x, lv + 0.03, d.z, 0, 0.5 * d.s, 0.5 * d.s, 0.22, (t * 0.35 + d.ph) % 1);
    }
    h.end();
  }

  // ------------------------------------------------------------ fish, ripples
  ripple(x, y, z, size) { const r = this.rip[this.ri = (this.ri + 1) % this.rip.length]; r.x = x; r.y = y; r.z = z; r.s = size; r.t = 0; }
  updateRipples(dt) { for (const r of this.rip) if (r.t < 1) { r.t += dt / 1.5; this.decals.put(1, r.x, r.y + 0.035, r.z, 0, r.s, r.s, 0.8, Math.min(1, 0.12 + r.t * 0.88)); } }
  waterNear(r0, r1, pad) { const f = this.f, s = this.site; for (let i = 0; i < 10; i++) { const a = rnd() * TAU, d = R(r0, r1), x = f.x + S(a) * d, z = f.z + Math.cos(a) * d; const w = s.waterAt(x, z, -pad); if (w && !s.hit(x, z, 0.3) && (this.ice < 0.3 || w.kind === 'river')) { this._wx = x; this._wz = z; return w; } } return null; }
  updateFish(dt) {
    const f = this.f, lv = this.site.level, t = this.t; let any = false;
    for (const w of this.site.water) if (f.x > w.box[0] - 40 && f.x < w.box[2] + 40 && f.z > w.box[1] - 40 && f.z < w.box[3] + 40) any = true;
    const h = this.herds.fish; h.begin();
    if (any) {
      const n = Math.round(this.fish.length * (0.4 + 0.6 * this.q));
      for (let i = 0; i < n; i++) {
        const a = this.fish[i];
        if (!a.w || Math.hypot(a.x - f.x, a.z - f.z) > 42) { if ((this.tick + i) % 9) continue; a.w = this.waterNear(2, 34, 0.8); if (!a.w) continue; a.x = this._wx; a.z = this._wz; a.rot = a.want = R(0, TAU); a.al = 0; a.j = -1; }
        if (this.ice > 0.3 && a.w.kind !== 'river') { a.w = null; a.j = -1; continue; } a.al = damp(a.al, 1, 1, dt); a.t -= dt; if (a.t < 0) { a.t = R(0.6, 3); a.want = a.rot + R(-1.2, 1.2); a.go = rnd() < 0.2 ? 1.6 : R(0.15, 0.5); }
        if ((this.tick + i) % 5 === 0) { const x = a.x + S(a.rot) * 0.7, z = a.z + Math.cos(a.rot) * 0.7; if (a.w.sd(x, z) < 0.45) { a.want = a.rot + 2.2; a.t = 1; } }
        a.go = damp(a.go, 0.3, 0.8, dt); a.rot = dampAngle(a.rot, a.want, 3, dt); a.ph += dt * (4 + a.go * 9);
        const nx = a.x + S(a.rot) * a.go * dt, nz = a.z + Math.cos(a.rot) * a.go * dt; if (a.w.sd(nx, nz) > 0.3) { a.x = nx; a.z = nz; }
        if (a.j < 0) this.decals.put(3, a.x, lv + 0.02, a.z, a.rot, 0.17 * a.s, 0.3 * a.s, 1.15 * a.al, a.ph);
      }
      if ((this.jt -= dt) < 0) { this.jt = R(5, 13); const a = this.fish[Math.floor(rnd() * n)]; if (a.w && a.al > 0.8 && a.j < 0 && a.w.sd(a.x + S(a.rot) * 1.3, a.z + Math.cos(a.rot) * 1.3) > 0.4) { a.j = 0; a.jx = a.x; a.jz = a.z; this.ripple(a.x, lv, a.z, 0.6); this.sound('splash', a.x, lv, a.z); } }
      for (let i = 0; i < n; i++) { const a = this.fish[i]; if (a.j < 0 || !a.w) continue; a.j += dt / 0.95; const u = Math.min(1, a.j); a.x = a.jx + S(a.rot) * u * 1.15; a.z = a.jz + Math.cos(a.rot) * u * 1.15; h.put(a.x, lv + S(u * Math.PI) * 0.62 - 0.08, a.z, a.rot, -Math.cos(u * Math.PI) * 1.05, u * 0.9, 1.5 * a.s, 0, 0, 0, 0, 0.6, 26, 0, 1, TINT.white); if (a.j >= 1) { a.j = -1; this.ripple(a.x, lv, a.z, 0.95); this.sound('splash', a.x, lv, a.z); } }
    }
    h.end();
  }

  // ------------------------------------------------------------ anchors for insects, squirrels, frogs
  initAnchors(r) {
    const W = this.world, s = this.site; this.flowers = []; this.shore = []; this.rip = Array.from({ length: 10 }, () => ({ x: 0, y: 0, z: 0, s: 1, t: 1 })); this.ri = 0; this.jt = 4;
    for (const b of W.beds || []) this.flowers.push([b.x, s.y(b.x, b.z) + 0.55, b.z, Math.min(2.2, b.shape === 'circle' ? b.r : Math.min(b.w, b.d) / 2 + 0.3)]);
    for (const b of W.bushes || []) if (b.kind === 'flowering' || b.kind === 'berry') this.flowers.push([b.x, s.y(b.x, b.z) + 1.0 * (b.scale || 1), b.z, 0.8]);
    for (const p of W.props || []) if (p.kind === 'beehive') this.flowers.push([p.x, (p.y || 0) + 0.9, p.z, 1.1, 1]); else if (p.kind === 'flower_cart') this.flowers.push([p.x, 1.4, p.z, 0.9]);
    for (const w of s.water) { let acc = 0; for (let i = 0; i < w.poly.length; i++) { const a = w.poly[i], b = w.poly[(i + 1) % w.poly.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); acc += L; if (acc < 2.2) continue; acc = 0; let nx = (b[1] - a[1]) / L, nz = -(b[0] - a[0]) / L; const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2; if (!L) continue; if (w.sd(mx + nx * 0.3, mz + nz * 0.3) < 0) { nx = -nx; nz = -nz; } this.shore.push([mx, mz, nx, nz, w]); } }
    const wood = (W.zones || []).filter((z) => ['park', 'forest', 'garden'].includes(z.type)); this.trees = (W.trees || []).filter((t) => t.species !== 'sapling' && t.species !== 'willow' && wood.some((z) => inPoly(z.poly, t.x, t.z)));
    this.fish = Array.from({ length: 12 }, () => ({ w: null, x: 0, z: 0, rot: 0, want: 0, t: 0, go: 0.3, ph: r() * 9, s: r.range(0.8, 1.35), al: 0, j: -1 }));
    const bug = (n, k) => Array.from({ length: n }, (_, i) => ({ a: null, x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, vx: 0, vy: 0, vz: 0, t: 0, rot: 0, land: 0, s: 0, sz: r.range(0.85, 1.25), ph: r() * 9, tint: k ? r.pick(TINT[k]) : TINT.white, i }));
    this.bugs = { butterfly: bug(16, 'butterfly'), bee: bug(10), dragonfly: bug(6, 'dragon') };
    this.herd('butterfly', 16, { wing: 14, rough: 0.7 }); this.herd('bee', 10, { wing: 20 }); this.herd('dragonfly', 6, { wing: 8, rough: 0.4 }); this.herd('fish', 3, { rough: 0.3 }); this.herd('squirrel', 4); this.herd('frog', 5, { rough: 0.35 });
    this.nbr = new Map(); this.squirrels = Array.from({ length: 4 }, () => ({ tree: null, st: 0, h: 0, a: 0, x: 0, y: 0, z: 0, rot: 0, t: 0, dur: 1, to: null, s: 0, ph: r() * 9, tint: r.pick(TINT.squirrel), dir: 1 }));
    this.frogs = Array.from({ length: 5 }, () => ({ a: null, st: 0, x: 0, y: 0, z: 0, rot: 0, t: 0, dur: 1, s: 0, x0: 0, z0: 0, y0: 0, x1: 0, z1: 0, y1: 0, tint: r.pick(TINT.frog), ph: r() * 9 }));
  }
  near(list, min, max, xi, zi) { const f = this.f; for (let i = 0; i < 12; i++) { const p = list[Math.floor(rnd() * list.length)]; if (!p) return null; const d = Math.hypot(p[xi] - f.x, p[zi] - f.z); if (d > min && d < max) return p; } return null; }
  updateInsects(dt) {
    const t = this.t, warm = this.warm > 0.4 && this.day && !this.rain && !this.snowing, f = this.f;
    for (const k in this.bugs) {
      const h = this.herds[k], list = this.bugs[k], bf = k === 'butterfly', df = k === 'dragonfly', n = Math.round(list.length * (0.4 + 0.6 * this.q)); h.begin();
      for (const b of list) {
        if (b.i >= n) break; const on = warm && b.a && Math.hypot(b.a[0] - f.x, b.a[df ? 1 : 2] - f.z) < 34; b.s = damp(b.s, on ? 1 : 0, 3, dt);
        if (!on && b.s < 0.03) { b.s = 0; if (!warm || (this.tick + b.i * 3) % 20) continue; b.a = df ? this.near(this.shore, 0, 28, 0, 1) : this.near(this.flowers, 0, 28, 0, 2); if (!b.a) continue; b.x = b.tx = b.a[0]; b.z = b.tz = b.a[df ? 1 : 2]; b.y = b.ty = df ? this.site.level + 0.8 : b.a[1] + 0.3; b.t = 0; }
        if (!b.a) continue; b.t -= dt;
        if (b.t < 0) {
          const A = b.a; if (df) { const q = R(0.3, 3.2), u = R(-2.5, 2.5); b.tx = A[0] + A[2] * q - A[3] * u; b.tz = A[1] + A[3] * q + A[2] * u; b.ty = this.site.level + R(0.35, 1.25); b.t = R(0.9, 2.6); if (this.site.roof(b.tx, b.tz) || this.site.hit(b.tx, b.tz, 0.3)) { b.tx = A[0] + A[2]; b.tz = A[1] + A[3]; } }
          else if (b.land) { b.land = 0; b.t = R(0.6, 1.6); if (rnd() < 0.25) { const q = this.near(this.flowers, 0, 30, 0, 2); if (q && Math.hypot(q[0] - A[0], q[2] - A[2]) < 12 && !this.site.roof((q[0] + A[0]) / 2, (q[2] + A[2]) / 2)) b.a = q; } b.ty = b.a[1] + R(0.25, 1.1); }
          else { const a = rnd() * TAU, q = Math.sqrt(rnd()) * b.a[3]; b.tx = b.a[0] + S(a) * q; b.tz = b.a[2] + Math.cos(a) * q; const land = rnd() < (bf ? 0.45 : 0.6); if (this.site.roof(b.tx, b.tz, 0.3)) { b.tx = b.a[0]; b.tz = b.a[2]; } b.ty = b.a[1] + (land ? 0 : R(0.15, bf ? 1.3 : 0.7)); b.t = land ? R(2, 5) : R(0.7, 1.8); b.land = land ? 1 : 0; }
        }
        const dx = b.tx - b.x, dy = b.ty - b.y, dz = b.tz - b.z, d = Math.hypot(dx, dy, dz), sit = b.land && d < 0.06 && !df, K = df ? 5 : bf ? 2.2 : 3.4, mx = df ? 4.2 : bf ? 1.1 : 1.9, sp = Math.min(mx, d * K) / Math.max(d, 1e-4);
        const l = df ? 7 : 3.5; b.vx = damp(b.vx, dx * sp, l, dt); b.vy = damp(b.vy, dy * sp, l, dt); b.vz = damp(b.vz, dz * sp, l, dt); const nx = b.x + b.vx * dt, nz = b.z + b.vz * dt; if (this.site.roof(nx, nz, 0.15) && !this.site.roof(b.x, b.z, 0.15)) { b.tx = b.a[0]; b.tz = b.a[df ? 1 : 2]; b.vx *= -0.6; b.vz *= -0.6; } else { b.x = nx; b.z = nz; } b.y += b.vy * dt;
        const fl = sit ? 0 : 1, v = Math.hypot(b.vx, b.vz); if (v > 0.1) b.rot = dampAngle(b.rot, Math.atan2(b.vx, b.vz), 7, dt);
        const jy = bf ? S(t * 9 + b.ph) * 0.035 * fl + S(t * 3.1 + b.ph) * 0.06 * fl : S(t * 7 + b.ph) * 0.012 * fl, jx = bf ? S(t * 4.3 + b.ph * 2) * 0.07 * fl : S(t * 5 + b.ph) * 0.015 * fl;
        if (bf) h.put(b.x + jx, b.y + jy, b.z, b.rot, sit ? 0.05 : -0.3, 0, b.s * b.sz * 1.25, sit ? 0.85 : 0.35, 0, 0, 0, sit ? 0.5 : 0.95, sit ? 2.2 : 24, b.ph, 0, b.tint);
        else h.put(b.x + jx, b.y + jy, b.z, b.rot, df ? 0 : 0.15, 0, b.s * b.sz * (df ? 1.5 : 1.35), sit ? 0.2 : 0.15, 0, 0, 0, sit ? 0 : df ? 0.38 : 0.75, 95, b.ph, sit && !df ? 0.6 : 0, b.tint);
      }
      h.end();
    }
  }

  // ------------------------------------------------------------ squirrels
  neigh(t) { let l = this.nbr.get(t); if (!l) this.nbr.set(t, l = this.trees.filter((o) => o !== t && Math.hypot(o.x - t.x, o.z - t.z) < 9)); return l; }
  updateSquirrels(dt) {
    const h = this.herds.squirrel, f = this.f, s = this.site, t = this.t; h.begin(); const on = this.trees.length && !this.storm && this.night < 0.6, n = Math.max(1, Math.round(4 * this.q));
    for (let i = 0; i < n; i++) {
      const q = this.squirrels[i]; if (!q.tree || Math.hypot(q.tree.x - f.x, q.tree.z - f.z) > 44) { if (!on || (this.tick + i * 7) % 25) continue; q.tree = null; for (let k = 0; k < 14; k++) { const c = pick(this.trees), d = Math.hypot(c.x - f.x, c.z - f.z); if (d > 7 && d < 34) { q.tree = c; break; } } if (!q.tree) continue; q.st = 3; q.h = 2.4 * (q.tree.scale || 1); q.a = rnd() * TAU; q.t = 0; q.dur = R(0, 4); q.s = 0; }
      const T = q.tree, top = 2.5 * (T.scale || 1), rad = Math.max(0.1, (T.r || 0.25) * 0.86) + 0.035, gy = s.y(T.x, T.z); q.t += dt; let yaw = q.rot, pitch = 0, leg = 0, hp = 0, amp = 0.12, rate = 3, y = q.y, hop = 0;
      const base = (tt, a) => { const rr = Math.max(0.1, (tt.r || 0.25)) + 0.3; q.x1 = tt.x + S(a) * rr; q.z1 = tt.z + Math.cos(a) * rr; };
      if (q.st === 3) { q.s = damp(q.s, 0, 9, dt); if (q.t > q.dur && on) { q.st = 1; q.dir = -1; q.h = top; q.t = 0; } if (q.s < 0.02) continue; }
      else q.s = damp(q.s, 1, 9, dt);
      if (q.st === 1 || q.st === 3) { // on the trunk
        if (q.st === 1) {
          const freeze = S(t * 0.9 + q.ph) > 0.72 && q.dir < 0, v = freeze ? 0 : q.dir > 0 ? 1.9 : 0.95; q.h += q.dir * v * dt; q.a += v * dt * 0.55; leg = freeze ? 0 : S(t * 24) * 0.8; hp = freeze ? -0.5 : 0;
          if ((this.tick + i) % 6 === 0 && q.dir < 0 && this.scare(T.x, T.z, 2.6)) q.dir = 1;
          if (q.h > top) { q.st = 3; q.t = 0; q.dur = R(5, 16); } else if (q.h < 0.12) { base(T, q.a); if (s.free(q.x1, q.z1, 0.08)) { q.st = 0; q.x = q.x1; q.z = q.z1; q.t = 0; q.dur = R(2, 5); q.rot = q.a; } else q.a += dt * 3, q.h = 0.12; }
        }
        const rr = rad + (q.h < 0.5 ? (0.5 - q.h) * 0.12 : 0); h.put(T.x + S(q.a) * rr, gy + Math.max(0.05, q.h), T.z + Math.cos(q.a) * rr, q.dir > 0 ? q.a + Math.PI : q.a, q.dir > 0 ? -Math.PI / 2 : Math.PI / 2, 0, q.s * 1.25, 0, hp, 0, leg, 0.2, 4, q.ph, 1, q.tint); continue;
      }
      if (q.st === 0) { // nibbling upright
        pitch = -0.62; hp = 0.75 + S(t * 15) * 0.1; leg = 0.35; if ((this.tick + i) % 5 === 0 && this.scare(q.x, q.z, 2.3)) { q.to = T; q.st = 2; q.a = Math.atan2(q.x - T.x, q.z - T.z); }
        else if (q.t > q.dur) { q.to = null; const nb = this.neigh(T); for (let k = 0; k < 6 && nb.length; k++) { const c = pick(nb), d = Math.hypot(c.x - q.x, c.z - q.z); if (c === T || d > 9 || d < 1) continue; const a = Math.atan2(q.x - c.x, q.z - c.z); base(c, a); if (s.clear(q.x, q.z, q.x1, q.z1, 0.07)) { q.to = c; q.a = a; break; } } if (!q.to) { q.to = T; q.a = Math.atan2(q.x - T.x, q.z - T.z); } q.st = 2; q.t = 0; }
      } else { // dash
        base(q.to, q.a); const dx = q.x1 - q.x, dz = q.z1 - q.z, d = Math.hypot(dx, dz), pause = q.to !== T && (q.t % 1.5) > 1.15; q.rot = dampAngle(q.rot, d > 0.03 ? Math.atan2(dx, dz) : q.rot, 12, dt);
        if (!pause) { const v = Math.min(d, 2.4 * dt); q.x += dx / (d || 1) * v; q.z += dz / (d || 1) * v; const g = (q.t * 4.2) % 1; hop = S(g * Math.PI) * 0.07; pitch = Math.cos(g * Math.PI) * -0.35; leg = Math.cos(g * TAU) * 0.8; } else { pitch = -0.5; hp = 0.4; }
        if (d < 0.05) { if (q.to === T) { q.st = 1; q.dir = 1; q.h = 0.15; } else { q.tree = q.to; if (rnd() < 0.5) { q.st = 1; q.dir = 1; q.h = 0.15; } else { q.st = 0; q.t = 0; q.dur = R(2, 6); } } }
      }
      const g = s.y(q.x, q.z); h.put(q.x, g + hop + (pitch < -0.4 ? 0.015 : 0), q.z, q.rot, pitch, 0, q.s * 1.25, 0, hp, S(t * 1.3 + q.ph) * 0.3, leg, 0.15, 5, q.ph, 1, q.tint); this.shadow(q.x, g, q.z, q.rot, 0.09, 0.16, hop * 4);
    }
    h.end();
  }

  // ------------------------------------------------------------ frogs
  updateFrogs(dt) {
    const h = this.herds.frog, f = this.f, s = this.site, t = this.t, lv = s.level, on = this.warm > 0.4 && this.shore.length; h.begin();
    for (let i = 0; i < Math.max(2, Math.round(4 * this.q)); i++) {
      const q = this.frogs[i]; if (!q.a || (q.st !== 1 && Math.hypot(q.a[0] - f.x, q.a[1] - f.z) > 36)) { if (!on || (this.tick + i * 5) % 20) continue; const a = q.a = this.near(this.shore, 3, 30, 0, 1); if (!a) continue; q.x = a[0] - a[2] * 0.4; q.z = a[1] - a[3] * 0.4; if (!s.free(q.x, q.z, 0.12) || this.scare(q.x, q.z, 2)) { q.a = null; continue; } q.y = s.y(q.x, q.z); q.rot = Math.atan2(a[2], a[3]) + R(-0.7, 0.7); q.st = 0; q.t = 0; q.dur = R(2, 7); q.s = 0; }
      if (!on && q.st === 0) { q.s = damp(q.s, 0, 3, dt); if (q.s < 0.03) { q.a = null; continue; } } else q.s = damp(q.s, q.st === 2 ? 0 : 1, 6, dt);
      q.t += dt; let pitch = -0.32, leg = 0, y = q.y;
      const jump = (x, yy, z, d) => { q.x0 = q.x; q.z0 = q.z; q.y0 = q.y; q.x1 = x; q.y1 = yy; q.z1 = z; q.st = 1; q.t = 0; q.dur = d; q.rot = Math.atan2(x - q.x, z - q.z); };
      if (q.st === 0) {
        if ((this.tick + i) % 5 === 0 && this.scare(q.x, q.z, 1.5)) { const a = q.a, k = 1.3; if (a[4].sd(a[0] + a[2] * k, a[1] + a[3] * k) > 0.2) jump(a[0] + a[2] * k, lv - 0.05, a[1] + a[3] * k, 0.55); }
        else if (q.t > q.dur) { const a = rnd() * TAU, d = R(0.2, 0.5), x = q.x + S(a) * d, z = q.z + Math.cos(a) * d; if (s.clear(q.x, q.z, x, z, 0.1) && Math.hypot(x - q.a[0], z - q.a[1]) < 1.6) jump(x, s.y(x, z), z, 0.34); else { q.t = 0; q.dur = R(1, 3); } }
      }
      if (q.st === 1) { const u = Math.min(1, q.t / q.dur); q.x = q.x0 + (q.x1 - q.x0) * u; q.z = q.z0 + (q.z1 - q.z0) * u; y = q.y = q.y0 + (q.y1 - q.y0) * u; y += S(u * Math.PI) * (q.dur > 0.5 ? 0.4 : 0.16); pitch = -0.6 * Math.cos(u * Math.PI); leg = S(u * Math.PI) * 1.7; if (u >= 1) { if (q.y1 < lv + 0.01) { q.st = 2; q.t = 0; q.dur = R(9, 20); this.ripple(q.x, lv, q.z, 0.55); this.sound('splash', q.x, lv, q.z); } else { q.st = 0; q.t = 0; q.dur = R(2, 8); } } }
      else if (q.st === 2) { if (q.t > q.dur) q.a = null; if (q.s < 0.03) continue; }
      const cr = 1 + Math.max(0, S(t * 2 + q.ph * 3)) * 0.05 * (q.st === 0 ? 1 : 0); h.put(q.x, y, q.z, q.rot, pitch, 0, q.s * 1.55, 0, 0, 0, leg, 0, 0, 0, 1, q.tint, q.s * 1.55 * cr); if (q.st !== 2) this.shadow(q.x, q.y, q.z, q.rot, 0.09, 0.1, (y - q.y) * 3);
    }
    h.end();
  }

  // ------------------------------------------------------------ farm pen
  initFarm(r) {
    const W = this.world, s = this.site; this.stock = []; const farm = (W.zones || []).find((z) => z.type === 'farm'), coops = (W.props || []).filter((p) => p.kind === 'chicken_coop'), coop = coops.find((p) => farm && inPoly(farm.poly, p.x, p.z)) || coops[0]; this.herd('chicken', 7); this.herd('cow', 1, { shadow: true }); this.herd('sheep', 3, { shadow: true });
    let pen = coop && s.pen(coop.x, coop.z); if (!pen && farm) { const b = farm.poly; for (let i = 0; i < 60 && !pen; i++) { const xs = b.map((p) => p[0]), zs = b.map((p) => p[1]), x = r.range(Math.min(...xs), Math.max(...xs)), z = r.range(Math.min(...zs), Math.max(...zs)); if (inPoly(b, x, z)) pen = s.pen(x, z, 12); } }
    if (!pen && coop) pen = Array.from({ length: 20 }, (_, i) => [coop.x + Math.cos(-i / 20 * TAU) * 4, coop.z + S(-i / 20 * TAU) * 4]);
    if (!pen) return; this.pen = pen; let cx = 0, cz = 0; for (const p of pen) { cx += p[0] / pen.length; cz += p[1] / pen.length; } this.penC = [cx, cz]; const xs = pen.map((p) => p[0]), zs = pen.map((p) => p[1]); this.penB = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
    const add = (kind, rad, n, spec) => { for (let i = 0; i < n; i++) for (let k = 0; k < 300; k++) { const x = r.range(this.penB[0], this.penB[2]), z = r.range(this.penB[1], this.penB[3]); if (!this.inPen(x, z, rad) || this.stock.some((o) => Math.hypot(o.x - x, o.z - z) < o.r + rad)) continue; this.stock.push({ kind, r: rad, x, z, rot: r() * TAU, want: 0, st: 0, t: 0, dur: r.range(1, 6), tx: x, tz: z, v: 0, ph: r() * 9, head: 0, hy: 0, moved: 0, ...spec(i) }); break; } };
    const small = (this.penB[2] - this.penB[0]) * (this.penB[3] - this.penB[1]) < 90;
    add('cow', 0.72, 1, () => ({ s: 1, sp: 0.42, tint: TINT.white, gr: 1.05 })); add('sheep', 0.4, small ? 2 : 3, (i) => ({ s: 0.95 + i * 0.05, sp: 0.5, tint: TINT.sheep[i % 3], gr: 1.15 })); add('chicken', 0.17, 6, (i) => ({ s: i ? 0.95 + (i % 3) * 0.05 : 1.2, sp: 0.55, tint: i ? TINT.hen[i % 5] : TINT.rooster, gr: 1.25, cock: !i }));
  }
  inPen(x, z, r) { return inPoly(this.pen, x, z) && this.site.edgeDist(this.pen, x, z) > r + 0.08 && !this.site.hit(x, z, Math.min(0.6, r)); }
  updateFarm(dt) {
    const H = this.herds; if (!this.stock.length) return; H.cow.begin(); H.sheep.begin(); H.chicken.begin(); const f = this.f, t = this.t;
    if (Math.hypot(this.penC[0] - f.x, this.penC[1] - f.z) < 62) for (let i = 0; i < this.stock.length; i++) {
      const a = this.stock[i], hen = a.kind === 'chicken', sleep = this.night > 0.6; a.t += dt; let v = 0, hp = 0, hy = 0;
      if ((this.tick + i) % 6 === 0) { const b = this.scare(a.x, a.z, hen ? 0.9 : a.r + 0.45); if (b) { a.fr = 1.2; a.want = Math.atan2(a.x - b.x, a.z - b.z); if (hen && rnd() < 0.2) this.sound('cluck', a.x, 0.3, a.z); } }
      if (a.fr > 0) { a.fr -= dt; v = a.sp * (hen ? 3 : 1.3); if (a.fr <= 0) { a.st = 0; a.t = 0; a.dur = R(1, 3); } }
      else if (a.st === 1) { const dx = a.tx - a.x, dz = a.tz - a.z, d = Math.hypot(dx, dz); a.want = Math.atan2(dx, dz); v = a.sp; if (d < 0.15 || a.t > a.dur) { a.st = 2; a.t = 0; a.dur = R(3, 10); } }
      else { if (a.st === 2) { const c = hen ? (t * 1.7 + a.ph) % 2.2 : 0; hp = hen ? (c < 1.2 ? a.gr * Math.abs(S(c * 8)) : 0.1) : a.gr + S(t * 4 + a.ph) * 0.06; hy = hen ? 0 : S(t * 0.5 + a.ph) * 0.25; } else { hy = S(t * 0.4 + a.ph) * 0.55; hp = S(t * 0.7 + a.ph) * 0.08; if (a.cock && a.t < 1.4 && a.crow) hp = -0.5; }
        if (sleep) { hp = hen ? 0.35 : 0.3; hy = hen ? 0.9 : 0.1; }
        else if (a.t > a.dur) { a.t = 0; const u = rnd(); a.crow = a.cock && rnd() < 0.4; if (a.crow) this.sound('cluck', a.x, 0.4, a.z); if (!hen && rnd() < 0.08) this.sound('moo', a.x, 0.9, a.z); if (u < 0.55) { for (let k = 0; k < 8; k++) { const x = a.x + R(-3, 3) * (hen ? 0.7 : 1), z = a.z + R(-3, 3) * (hen ? 0.7 : 1); if (this.inPen(x, z, a.r)) { a.st = 1; a.tx = x; a.tz = z; a.dur = R(3, 8); break; } } } else { a.st = u < 0.85 ? 2 : 0; a.dur = R(2, 8); } } }
      const o = a.rot; if (v > 0) a.rot = dampAngle(a.rot, a.want, hen ? 7 : 2.2, dt); const turn = Math.abs(a.rot - o) / Math.max(dt, 1e-3); a.v = damp(a.v, turn > 1.3 && !hen ? v * 0.35 : v, 5, dt);
      if (a.v > 0.01) {
        const nx = a.x + S(a.rot) * a.v * dt, nz = a.z + Math.cos(a.rot) * a.v * dt; let ok = this.inPen(nx, nz, a.r) || !this.inPen(a.x, a.z, a.r) && Math.hypot(nx - this.penC[0], nz - this.penC[1]) < Math.hypot(a.x - this.penC[0], a.z - this.penC[1]);
        for (const b of this.stock) if (b !== a && ok) { const m = a.r + b.r, d1 = (b.x - nx) ** 2 + (b.z - nz) ** 2; if (d1 < m * m && d1 < (b.x - a.x) ** 2 + (b.z - a.z) ** 2) ok = false; }
        if (ok) { a.x = nx; a.z = nz; a.moved += a.v * dt; } else { a.v = 0; if (a.fr > 0) a.want += 1.2; else { a.st = 0; a.t = 0; a.dur = R(0.5, 2); } }
      }
      a.head = damp(a.head, hp, hen ? 18 : 3, dt); a.hy = damp(a.hy, hy, 3, dt); const L = hen ? 0.055 : a.kind === 'cow' ? 0.36 : 0.22, sw = clamp(a.v / a.sp, 0, 1), leg = S(a.moved / L * 1.35) * (hen ? 0.7 : 0.38) * sw, y = this.site.y(a.x, a.z) + (hen ? Math.abs(Math.cos(a.moved / L * 1.35)) * 0.008 * sw : 0) - (sleep && hen ? 0.05 : 0);
      H[a.kind].put(a.x, y, a.z, a.rot, hen ? S(a.moved / L * 2.7) * 0.05 * sw : 0, S(a.moved / L * 1.35) * 0.02 * sw, a.s, 0, a.head, a.hy, leg, hen ? 0 : 0.35, 2.2, a.ph, 1, a.tint, a.s * (1 + S(t * 1.6 + a.ph) * 0.007));
      this.shadow(a.x, y, a.z, a.rot, hen ? 0.13 : a.kind === 'cow' ? 0.42 : 0.3, hen ? 0.19 : a.kind === 'cow' ? 0.72 : 0.42);
    }
    H.cow.end(); H.sheep.end(); H.chicken.end();
  }

  // ------------------------------------------------------------ fireflies
  initFireflies() {
    const n = 130, g = new THREE.BufferGeometry(), p = this.ffP = new THREE.BufferAttribute(new Float32Array(n * 3).fill(-999), 3), sd = new Float32Array(n * 2); for (let i = 0; i < n * 2; i++) sd[i] = rnd(); p.setUsage(THREE.DynamicDrawUsage); g.setAttribute('position', p); g.setAttribute('aS', new THREE.BufferAttribute(sd, 2));
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { gTime: G.time, uLevel: { value: 0 }, uH: { value: 800 } },
      vertexShader: `attribute vec2 aS; uniform float gTime, uLevel, uH; varying float vA; void main(){ float t=gTime*(0.35+aS.x*0.4)+aS.y*60.0; vec3 p=position+vec3(sin(t)*0.9+sin(t*2.3)*0.3, sin(t*1.3+aS.x*9.0)*0.45, cos(t*0.8)*0.9);
        vec4 v=modelViewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*v; float b=sin(gTime*(1.1+aS.y)+aS.x*40.0); vA=smoothstep(-0.1,0.7,b)*uLevel; gl_PointSize=clamp(uH*0.22/-v.z,3.0,30.0)*(0.7+0.5*aS.x); if(vA<0.01||position.y<-90.0) gl_Position=vec4(2.0,2.0,2.0,1.0); }`,
      fragmentShader: `varying float vA; void main(){ float r=length(gl_PointCoord-0.5)*2.0; float a=smoothstep(1.0,0.0,r); vec3 c=mix(vec3(0.55,0.95,0.2),vec3(1.0,1.0,0.75),smoothstep(0.35,0.0,r)); gl_FragColor=vec4(c*(a*a*0.75+smoothstep(0.32,0.1,r))*vA,1.0); }` });
    this.fireflies = new THREE.Points(g, m); this.fireflies.frustumCulled = false; this.fireflies.visible = false; this.fireflies.renderOrder = 5; this.group.add(this.fireflies);
    this.ffA = [...this.shore.map((a) => [a[0], a[1]]), ...this.trees.map((t) => [t.x, t.z]), ...this.flowers.filter((_, i) => i % 3 === 0).map((a) => [a[0], a[2]])];
  }
  placeFireflies() {
    const a = this.ffP.array, f = this.f, n = Math.round(130 * (0.4 + 0.6 * this.q)); let ch = false; if (!this.ffA.length) return; const h = this.ctx.renderer?.domElement?.height; if (h) this.fireflies.material.uniforms.uH.value = h;
    for (let i = 0; i < n; i++) if (a[i * 3 + 1] < -90 || Math.hypot(a[i * 3] - f.x, a[i * 3 + 2] - f.z) > 25) { const c = this.near(this.ffA, 0, 21, 0, 1); a[i * 3 + 1] = -999; if (c) { const x = c[0] + R(-2.6, 2.6), z = c[1] + R(-2.6, 2.6); if (!this.site.roof(x, z)) { a[i * 3] = x; a[i * 3 + 2] = z; a[i * 3 + 1] = this.site.y(x, z) + R(0.7, 1.9); } } ch = true; }
    if (ch) this.ffP.needsUpdate = true;
  }
  dispose() { for (const k in this.herds) this.herds[k].dispose(); this.decals.dispose(); this.fireflies.geometry.dispose(); this.fireflies.material.dispose(); this.group.removeFromParent(); }
}
