// @ts-check
/** Walk through a public doorway only after the server and its animation agree it is open. */
export class DoorEntry {
  constructor(door, me, now) {
    this.id = door.id; this.active = true; this.until = now + 4000;
    this.from = { x: me.x, z: me.z };
    const sn = Math.sin(door.rotY || 0), co = Math.cos(door.rotY || 0);
    const side = Math.sign((me.x - door.x) * sn + (me.z - door.z) * co) || (me.building === door.building ? -1 : 1);
    this.goal = { x: door.x - side * sn * 1.2, y: door.y, z: door.z - side * co * 1.2 };
  }
  update(now, state, open01, me, physics) {
    if (!this.active) return null;
    if (now > this.until || Math.hypot(me.x - this.from.x, me.z - this.from.z) > 3) { this.active = false; return null; }
    if (!state?.open || open01 < 0.99) return null;
    const { x, z } = this.goal, y = physics.ground(x, z, this.goal.y + 0.3);
    if (y == null || !physics.canStand(x, z, y)) return null;
    this.active = false;
    return { x, y, z };
  }
}
