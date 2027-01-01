/**
 * One queue for everything that is too long for a frame: building houses, interiors, clothes, animal meshes.
 *
 *   const h = ctx.jobs.add(function* () { …part…; yield; …part… }, { prio: 1, name: 'house_07', owner: 'buildings' });
 *   h.done                    // Promise; resolves with the generator's return value, or undefined after h.cancel()
 *   ctx.jobs.over()           // inside a long loop: "is my time used up?" → yield then
 *   yield 'wait'               // waits for something (another thread, another job): not asked again in this frame
 * prio: 0 needed right now (the player is walking in), 1 nearby, 2 far or decorative. A part should take < 2 ms; parts > 8 ms are reported by stats().
 */
export class Jobs {
  constructor() { this.list = []; this.budget = 4; this.end = 0; this.n = 0; this.slow = new Map(); this.spent = 0; }
  add(gen, { prio = 1, name = '', owner = '' } = {}) {
    const it = typeof gen === 'function' ? gen() : gen;
    const job = { it: it && typeof it.next === 'function' ? it : null, prio, name, owner, seq: this.n++, dead: false };
    job.done = new Promise((r) => { job.ok = r; });
    job.cancel = () => { if (job.dead) return; job.dead = true; try { job.it?.return?.(); } catch { /* cleanup of the job failed */ } job.ok(undefined); };
    if (!job.it) { job.dead = true; job.ok(it); } else this.list.push(job);
    return job;
  }
  over() { return performance.now() >= this.end; }
  get size() { return this.list.length; }
  /** The most urgent order that waits, 99 = none. */
  first() { let p = 99; for (const q of this.list) if (!q.dead && q.prio < p) p = q.prio; return p; }
  /** ms: time that may be used now. Runs at least one part, so work always moves on. */
  run(ms = this.budget, top = 9) {
    if (!this.list.length) { this.spent = 0; return; }
    const t0 = performance.now(); this.end = t0 + ms; let naps = 0;
    do {
      let j = null; for (const q of this.list) if (!q.dead && !q.nap && q.prio <= top && (!j || q.prio < j.prio || (q.prio === j.prio && q.seq < j.seq))) j = q;
      if (!j) { this.list = this.list.filter((q) => !q.dead); break; }
      const t = performance.now(); let r;
      try { r = j.it.next(); } catch (e) { console.error(`[perf] работа ${j.owner} ${j.name}:`, e); r = { done: true, value: undefined }; }
      const d = performance.now() - t; if (d > 8) { const k = `${j.owner} ${j.name.replace(/\d+/g, 'N')}`; if (this.slow.size < 200 || this.slow.has(k)) this.slow.set(k, Math.max(d, this.slow.get(k) || 0)); }
      if (r.done) { j.dead = true; j.ok(r.value); } else if (r.value === 'wait') { j.nap = true; naps++; }
      if (j.dead) this.list.splice(this.list.indexOf(j), 1);
    } while (this.list.length && performance.now() < this.end);
    if (naps) for (const q of this.list) q.nap = false; this.spent = performance.now() - t0;
  }
  /** Run everything at once (loading screen, tests). */
  async flush(slice = 30) { while (this.list.length) { this.run(slice); await new Promise((r) => setTimeout(r, 0)); } }
  stats() { return { queued: this.list.length, spent: +this.spent.toFixed(1), slow: [...this.slow].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => `${k} ${v.toFixed(0)} ms`) }; }
}
