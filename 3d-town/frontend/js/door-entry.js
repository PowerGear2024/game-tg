/** After «Открыть дверь» the player steps through: once the server has opened the door and it has swung, the way goes through the middle of the opening. Owner: APP. */
const WAIT = 4000, FAR = 4, AHEAD = 1.3;

export class DoorEntry {
  constructor(o, me, now) { this.o = o; this.id = o.id; this.until = now + WAIT; this.x = me.x; this.z = me.z; this.active = !(o.open ?? false); }
  /** Every frame. The place to walk to, once, when the door stands open; null before and after that. Whoever walks away himself is left alone. */
  update(now, state, swing, me, physics) {
    if (!this.active) return null;
    const o = this.o, sin = o.sin ?? Math.sin(o.rotY || 0), cos = o.cos ?? Math.cos(o.rotY || 0), side = (me.x - o.x) * sin + (me.z - o.z) * cos;
    if (now > this.until || me.seat || Math.hypot(me.x - o.x, me.z - o.z) > FAR || Math.hypot(me.x - this.x, me.z - this.z) > 1.2) { this.active = false; return null; }
    if (!state?.open || swing < 0.95) return null;
    this.active = false; const k = side < 0 ? AHEAD : -AHEAD, x = o.x + sin * k, z = o.z + cos * k, y = physics.ground(x, z, (o.y ?? me.y) + 0.6);
    return y == null || Math.abs(y - me.y) > 1.2 ? null : { x, y, z };
  }
}
