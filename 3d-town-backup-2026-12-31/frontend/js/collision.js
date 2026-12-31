/**
 * Client-side collision & multi-floor navigation solver.
 * Mirrors backend/server.py using shared/world_layout.json.
 */

export const PLAYER_RADIUS = 0.42;

function distPointSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  if (l2 <= 1e-8) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

function pointInOBB(px, pz, cx, cz, rotY, hw, hd, pad = 0) {
  const dx = px - cx;
  const dz = pz - cz;
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  return Math.abs(lx) <= hw + pad && Math.abs(lz) <= hd + pad;
}

export class CollisionEngine {
  constructor(layout) {
    this.layout = layout;
    this.playableRadius = layout.island.playableRadius;
    this.riverHalfWidth = layout.water.riverHalfWidth;
    this.riverPoints = layout.water.riverPoints;
    this.pond = layout.water.pond;
    this.pier = layout.water.pier;
    this.bridges = layout.bridges || [];
    this.fountain = layout.fountain;
    this.houses = layout.houses || [];
    this.trees = layout.trees || [];
    this.benches = layout.benches || [];
    this.lamps = layout.lamps || [];
    this.flowerBeds = layout.flowerBeds || [];
    this.fences = layout.fences || [];
    this.landmarks = layout.landmarks || [];
    this.decorProps = layout.decorProps || [];
    this.interiors = layout.interiors || {};
  }

  isOnBridgeOrPier(x, z, pad = 0.05) {
    for (const br of this.bridges) {
      if (pointInOBB(x, z, br.position[0], br.position[2], br.rotationY, br.width / 2, br.length / 2, pad)) {
        return true;
      }
    }
    if (this.pier) {
      if (pointInOBB(x, z, this.pier.position[0], this.pier.position[2], this.pier.rotationY, this.pier.width / 2, this.pier.length / 2, pad)) {
        return true;
      }
    }
    return false;
  }

  isInWater(x, z, radius = PLAYER_RADIUS * 0.55) {
    if (this.isOnBridgeOrPier(x, z, 0.0)) return false;

    const [pcx, pcz] = this.pond.center;
    const rx = this.pond.radiusX - radius * 0.35;
    const rz = this.pond.radiusZ - radius * 0.35;
    if (rx > 0 && rz > 0) {
      const n = ((x - pcx) / rx) ** 2 + ((z - pcz) / rz) ** 2;
      if (n < 1.0) return true;
    }

    const limit = this.riverHalfWidth - radius * 0.25;
    const pts = this.riverPoints;
    for (let i = 0; i < pts.length - 1; i++) {
      if (distPointSegment(x, z, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) < limit) {
        return true;
      }
    }
    return false;
  }

  /**
   * Computes smooth target height Y & current floor inside a 2-story interior.
   */
  getInteriorSurface(roomId, x, z, curY = 0) {
    const interior = this.interiors[roomId];
    if (!interior) return { y: 0, floor: 1, onStairs: false, valid: false };

    for (const st of interior.stairs || []) {
      const halfW = st.w / 2 + 0.08;
      const zMin = Math.min(st.zStart, st.zEnd) - 0.15;
      const zMax = Math.max(st.zStart, st.zEnd) + 0.15;
      if (Math.abs(x - st.x) <= halfW && z >= zMin && z <= zMax) {
        const span = st.zEnd - st.zStart;
        const t = Math.max(0, Math.min(1, (z - st.zStart) / span));
        const stairY = st.yStart + t * (st.yEnd - st.yStart);
        // Only engage stairs if player is near the stair height or at either entry end
        if (Math.abs(curY - stairY) < 1.35 || t < 0.2 || t > 0.8) {
          return { y: stairY, floor: stairY > st.yEnd * 0.55 ? 2 : 1, onStairs: true, valid: true };
        }
      }
    }

    const f2 = interior.floor2;
    if (f2 && curY >= f2.y * 0.55) {
      const b = f2.bounds;
      const inside = x >= b.xMin - 0.05 && x <= b.xMax + 0.05 && z >= b.zMin - 0.05 && z <= b.zMax + 0.05;
      return { y: f2.y, floor: 2, onStairs: false, valid: inside };
    }

    return { y: 0, floor: 1, onStairs: false, valid: true };
  }

  canStandAt(roomId, x, z, curY = 0) {
    if (roomId === 'town_main') {
      if (Math.hypot(x, z) > this.playableRadius - PLAYER_RADIUS + 0.1) return false;
      if (this.isInWater(x, z, PLAYER_RADIUS * 0.55)) return false;

      const [fx, , fz] = this.fountain.position;
      if (Math.hypot(x - fx, z - fz) < this.fountain.colliderRadius + PLAYER_RADIUS - 0.16) return false;

      for (const h of this.houses) {
        if (pointInOBB(x, z, h.position[0], h.position[2], h.rotationY, h.size[0] / 2, h.size[2] / 2, PLAYER_RADIUS - 0.16)) {
          return false;
        }
      }
      for (const t of this.trees) {
        if (Math.hypot(x - t.position[0], z - t.position[2]) < t.colliderRadius + PLAYER_RADIUS - 0.18) return false;
      }
      for (const bed of this.flowerBeds) {
        if (Math.hypot(x - bed.position[0], z - bed.position[2]) < bed.radius + PLAYER_RADIUS - 0.14) return false;
      }
      for (const b of this.benches) {
        if (pointInOBB(x, z, b.position[0], b.position[2], b.rotationY, b.width / 2, 0.34, PLAYER_RADIUS - 0.18)) {
          return false;
        }
      }
      for (const fn of this.fences) {
        if (pointInOBB(x, z, fn.position[0], fn.position[2], fn.rotationY, fn.width / 2, fn.length / 2, PLAYER_RADIUS - 0.16)) {
          return false;
        }
      }
      for (const lm of this.landmarks) {
        if (Math.hypot(x - lm.position[0], z - lm.position[2]) < lm.colliderRadius + PLAYER_RADIUS - 0.18) return false;
      }
      for (const lamp of this.lamps) {
        if (Math.hypot(x - lamp.position[0], z - lamp.position[2]) < 0.28 + PLAYER_RADIUS - 0.18) return false;
      }
      for (const d of this.decorProps) {
        if (!d.radius || d.radius <= 0) continue;
        if (Math.hypot(x - d.position[0], z - d.position[2]) < d.radius + PLAYER_RADIUS - 0.18) return false;
      }
      return true;
    }

    const interior = this.interiors[roomId];
    if (!interior) return false;
    const hw = interior.roomSize[0] / 2 - 0.45;
    const hd = interior.roomSize[2] / 2 - 0.45;
    if (Math.abs(x) > hw + 0.08 || Math.abs(z) > hd + 0.08) return false;

    const surf = this.getInteriorSurface(roomId, x, z, curY);
    if (!surf.valid) return false;

    if (!surf.onStairs) {
      for (const col of interior.colliders || []) {
        const colFloor = col.floor || 1;
        if (colFloor !== surf.floor) continue;
        const cw = col.w / 2;
        const cd = col.d / 2;
        if (Math.abs(x - col.x) < cw + PLAYER_RADIUS - 0.2 && Math.abs(z - col.z) < cd + PLAYER_RADIUS - 0.2) {
          return false;
        }
      }
    }
    return true;
  }

  resolveMove(roomId, curX, curZ, dx, dz, curY = 0) {
    const targetX = curX + dx;
    const targetZ = curZ + dz;

    const finish = (nx, nz, moved) => {
      if (roomId === 'town_main') {
        return { x: nx, z: nz, y: this.getBridgeHeightAt(nx, nz), onStairs: false, moved };
      }
      const surf = this.getInteriorSurface(roomId, nx, nz, curY);
      return { x: nx, z: nz, y: surf.y, onStairs: surf.onStairs, moved };
    };

    if (this.canStandAt(roomId, targetX, targetZ, curY)) {
      return finish(targetX, targetZ, true);
    }
    if (Math.abs(dx) > 1e-4 && this.canStandAt(roomId, curX + dx, curZ, curY)) {
      return finish(curX + dx, curZ, true);
    }
    if (Math.abs(dz) > 1e-4 && this.canStandAt(roomId, curX, curZ + dz, curY)) {
      return finish(curX, curZ + dz, true);
    }
    const angle = Math.atan2(dz, dx);
    const len = Math.hypot(dx, dz);
    for (const off of [0.55, -0.55, 1.05, -1.05]) {
      const sx = curX + Math.cos(angle + off) * len * 0.72;
      const sz = curZ + Math.sin(angle + off) * len * 0.72;
      if (this.canStandAt(roomId, sx, sz, curY)) {
        return finish(sx, sz, true);
      }
    }
    return finish(curX, curZ, false);
  }

  getBridgeHeightAt(x, z) {
    for (const br of this.bridges) {
      const dx = x - br.position[0];
      const dz = z - br.position[2];
      const c = Math.cos(br.rotationY);
      const s = Math.sin(br.rotationY);
      const lx = dx * c - dz * s;
      const lz = dx * s + dz * c;
      if (Math.abs(lx) <= br.width / 2 + 0.1 && Math.abs(lz) <= br.length / 2 + 0.1) {
        const t = lz / (br.length / 2);
        return Math.max(0, Math.cos(t * Math.PI * 0.5) * 0.52);
      }
    }
    if (this.pier && pointInOBB(x, z, this.pier.position[0], this.pier.position[2], this.pier.rotationY, this.pier.width / 2, this.pier.length / 2, 0.05)) {
      return 0.14;
    }
    return 0;
  }
}
