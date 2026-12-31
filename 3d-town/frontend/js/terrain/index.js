/**
 * Terrain: ground, roads, plazas, water, bridges, piers, cliffs, waterfalls, cloud sea. Everything is derived from shared/world.json.
 *   const t = new Terrain(ctx); scene.add(t.group); t.update(dt); t.setQuality(q); t.dispose();
 *   t.heightAt(x,z) — visual ground height (equals physics wherever a body can stand; river beds elsewhere)
 *   t.waterAt(x,z) — water level or null; t.shoreDistance(x,z) — metres to the shoreline, negative in water
 */
import * as THREE from 'three';
import { G } from '../lib/shared.js';
import { Fields } from './fields.js';
import { Surfaces } from './surfaces.js';
import { Ground } from './ground.js';
import { Water } from './water.js';
import { Clouds } from './clouds.js';
import { Bag, bankStones, cliffs, islets, rockMaterial } from './rocks.js';
import { buildBridges, woodMaterial } from './bridges.js';

export class Terrain {
  constructor(ctx) {
    this.ctx = ctx; this.group = new THREE.Group(); this.group.name = 'terrain'; this.quality = ctx.quality || 'high';
    this.uni = { uRain: { value: 0 }, uSky: { value: new THREE.Color('#bcd8f0') }, uSeason: { value: new THREE.Vector4(0, 1, 0, 0) }, uReflK: { value: 1 } };
    this.lights = []; this._build();
  }

  _build() {
    const ctx = { ...this.ctx, quality: this.quality }, { world } = ctx, q = this.quality, t0 = performance.now();
    const F = this.fields = new Fields(world, q), t1 = performance.now(), surf = this.surfaces = new Surfaces(ctx.renderer, q, F.circles[0]?.r || 12), t2 = performance.now();
    this.parts = [];
    const add = (o) => { if (o) { this.group.add(o); this.parts.push(o); } return o; };

    // rock is split into 4 quadrants so that most of it is culled
    const cx = F.x0 + F.sx / 2, cz = F.z0 + F.sz / 2, rock = [new Bag(), new Bag(), new Bag(), new Bag()], rockOf = (x, z) => rock[(x > cx ? 1 : 0) + (z > cz ? 2 : 0)], far = new Bag(), wood = new Bag(), glow = new Bag();
    let spots = [];
    const ground = this.ground = new Ground(ctx, F, surf, this.uni, (out) => { spots = buildBridges(world, F, rockOf, wood, glow, out, q); });
    add(ground.mesh); add(ground.decals);

    const decks = [...(world.bridges || []), ...(world.piers || [])].map((b) => [b.x, b.z, Math.cos(b.rotY), Math.sin(b.rotY), b.width / 2, b.length / 2, b.material === 'stone']);
    const blocked = (x, z) => { for (const [bx, bz, c, s, w, l, st] of decks) { const u = Math.abs((x - bx) * c - (z - bz) * s), v = Math.abs((x - bx) * s + (z - bz) * c); if (u < w + 0.35 && v < l + 0.5) return st ? 2 : 1; } return 0; };
    bankStones(F, rockOf, blocked, q); cliffs(F, far, q); islets(world, far, q);
    const rm = this.rockMat = rockMaterial(surf), wm = this.woodMat = woodMaterial(surf);
    const mesh = (bag, mat, name, cast) => { const g = bag.build(); if (!g) return; const m = add(new THREE.Mesh(g, mat)); m.name = name; m.castShadow = cast; m.receiveShadow = true; m.matrixAutoUpdate = false; };
    rock.forEach((b, i) => mesh(b, rm, 'stones' + i, q !== 'low')); mesh(far, rm, 'cliffs', false); mesh(wood, wm, 'bridges', true);
    this.glowMat = new THREE.MeshStandardMaterial({ color: '#ffe2b0', emissive: '#ffa63f', emissiveIntensity: 0.2, roughness: 0.35 }); mesh(glow, this.glowMat, 'lantern-glass', false);

    this.water = new Water(ctx, F, surf, this.uni); add(this.water.group);
    this.clouds = new Clouds(ctx, F, this.water.mouths || [], this.uni); add(this.clouds.group);
    for (const p of spots) { const h = this.ctx.env?.registerLight?.({ pos: new THREE.Vector3(p.x, p.y, p.z), color: '#ffb05a', intensity: 7, range: 7, group: 'bridge', isOn: () => G.lamps.value }); if (h) this.lights.push(h); }
    this.lampSpots = spots; F.release();
    this.timing = { fields: t1 - t0, textures: t2 - t1, meshes: performance.now() - t2, total: performance.now() - t0 };
    this.update(0);
  }

  update() {
    const c = this.ctx, u = this.uni, e = c.env; u.uSeason.value.set(G.spring.value, G.summer.value, G.autumn.value, G.winter.value);
    u.uRain.value = e?.w?.rain ?? (e?.weather?.rain > 0 ? e.weather.rain : 0);
    if (c.scene?.fog) u.uSky.value.copy(c.scene.fog.color); u.uReflK.value = c.scene?.environment ? 0.35 : 0.9;
    this.glowMat.emissiveIntensity = 0.12 + 3.2 * G.lamps.value; this.clouds.update(c);
  }

  setQuality(q) { if (q === this.quality) return; this.quality = q; this._clear(); this._build(); }
  heightAt(x, z) { return this.fields.height(x, z); }
  waterAt(x, z) { return this.fields.at(this.fields.shore, x, z) < -0.3 ? this.ctx.world.water.level : null; }
  shoreDistance(x, z) { return this.fields.at(this.fields.shore, x, z); }
  _clear() {
    this.lights.forEach((l) => l.remove?.()); this.lights = []; this.ground.dispose(); this.water.dispose(); this.clouds.dispose(); this.surfaces.dispose();
    for (const p of this.parts) { p.removeFromParent(); p.geometry?.dispose(); } this.rockMat.dispose(); this.woodMat.dispose(); this.glowMat.dispose();
  }
  dispose() { this._clear(); this.group.removeFromParent(); }
}
