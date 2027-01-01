/**
 * Building plots of the big city: twin of backend/world/lots.py, the numbers must agree. Each plot among the `lots` of a chunk becomes the record of a standard
 * house that is not built yet (initial 'plot', like house_43 of the quarter), as a compact record of the archetype '@'; Homes turns it into the owner's design.
 *   addPlots(raw, arch) → promise; raw: a chunk just loaded, arch: Map of archetypes of the stream
 */
const PLAN = 'compact', PORCH = 'canopy'; let src = null;
const source = () => (src ||= fetch(`/shared/plans/${PLAN}.json`).then((r) => { if (!r.ok) throw new Error(`plan: ${r.status}`); return r.json(); }).then((p) => { for (const k in p.porches[PORCH]) p[k] = p[k].concat(p.porches[PORCH][k]); delete p.porches; delete p.id; return p; }).catch((e) => { src = null; throw e; }));

export async function addPlots(raw, arch) {
  const here = new Set((raw.buildings || []).map((b) => b.id)), L = (raw.lots || []).filter((l) => l.plot && !here.has(l.houseId) && !(raw.colliders || []).some((c) => Math.abs(c.x - l.x) < 4 && Math.abs(c.z - l.z) < 4)); if (!L.length) return;
  const s = await source(); if (!arch.has('@')) arch.set('@', s);
  raw.buildings = [...(raw.buildings || []), ...L.map((l) => ({ id: l.houseId, number: l.number, address: l.address, name: `Дом ${l.houseId.split('_')[1]}`, kind: 'house', access: 'private', owners: [], x: l.x, z: l.z, rotY: l.rotY, condition: 100, playerHome: true, initial: 'plot', plot: l.plot, district: l.district, arch: '@', ...(l.y ? { y: l.y } : {}) }))];
}
