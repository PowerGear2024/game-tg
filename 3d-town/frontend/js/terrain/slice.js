/** Cooperative building: long work is written as generators and run in short slices, so the page never freezes. */

const chan = typeof MessageChannel === 'undefined' ? null : new MessageChannel(), queue = [];
if (chan) chan.port1.onmessage = () => queue.shift()?.();
export const turn = () => new Promise((r) => { if (chan) { queue.push(r); chan.port2.postMessage(0); } else setTimeout(r, 0); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs a generator. `yield` = a good place to stop, `yield fn` = go on when fn() is true (at most 4 s).
 * budget: ms per slice, a number or a function.
 * alive() false abandons the work and returns undefined. stat collects { ms, longest, slices, waited }.
 */
export async function run(gen, { budget = 4, alive = () => true, stat = {} } = {}) {
  stat.ms = stat.longest = stat.slices = stat.waited = 0;
  for (;;) {
    const t0 = performance.now(), b = typeof budget === 'function' ? budget() : budget; let st;
    do st = gen.next(); while (!st.done && !st.value && performance.now() - t0 < b);
    const d = performance.now() - t0; stat.ms += d; stat.slices++; if (d > stat.longest) stat.longest = d;
    if (st.done) return st.value;
    if (typeof st.value === 'function') { const t = performance.now(); while (!st.value() && performance.now() - t < 4000) await wait(3); stat.waited += performance.now() - t; } else await turn();
    if (!alive()) { gen.return?.(); return undefined; }
  }
}
/** Condition: the driver has finished linking the programs of these materials. */
export const compiled = (renderer, mats) => () => mats.every((m) => { const p = renderer.properties.get(m).currentProgram; return !p || !p.isReady || p.isReady(); });
/** Condition: the GPU has caught up with everything submitted so far. */
export function gpuDone(renderer) {
  const gl = renderer.getContext(), s = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
  return () => { if (!s) return true; const ok = gl.getSyncParameter(s, gl.SYNC_STATUS) === gl.SIGNALED; if (ok) gl.deleteSync(s); return ok; };
}
/** Off-screen pass that leaves the renderer as it was. */
export function offscreen(renderer, fn) {
  const rt = renderer.getRenderTarget(), sm = renderer.shadowMap.autoUpdate, nu = renderer.shadowMap.needsUpdate; renderer.shadowMap.autoUpdate = renderer.shadowMap.needsUpdate = false;
  try { fn(); } finally { renderer.setRenderTarget(rt); renderer.shadowMap.autoUpdate = sm; renderer.shadowMap.needsUpdate = nu; }
}
