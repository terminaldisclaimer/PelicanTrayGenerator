import { beforeAll, describe, expect, it } from 'vitest';
import type { ManifoldToplevel } from 'manifold-3d';
import { initKernel } from '../src/geom/kernel';
import { toManifold } from '../src/geom/analyze';
import { buildCase, caseOutside, caseProblem, caseSlab, CASE_FLOOR, lidDepth, seamHeight, tubDepth, type CaseSize } from '../src/geom/case';
import { meshBounds } from '../src/mesh/bounds';

let k: ManifoldToplevel;
beforeAll(async () => { k = await initKernel(); });

const sizes: CaseSize[] = [{ l: 190, w: 100, h: 85 }, { l: 210, w: 145, h: 95 }, { l: 300, w: 230, h: 160 }];

describe('sealed case', () => {
  it('refuses sizes the design does not cover', () => {
    expect(caseProblem({ l: 210, w: 145, h: 95 })).toBeNull();
    expect(caseProblem({ l: 180, w: 145, h: 95 })).toMatch(/length/);
    expect(caseProblem({ l: 210, w: 240, h: 95 })).toMatch(/width/);
    expect(caseProblem({ l: 210, w: 145, h: 170 })).toMatch(/height/);
  });

  for (const s of sizes) {
    it(`builds every printed part as a closed solid at ${s.l} × ${s.w} × ${s.h}`, () => {
      const c = buildCase(k, s);
      const solids = { tub: toManifold(k, c.tub), lid: toManifold(k, c.lid), gasket: toManifold(k, c.gasket), latchR: toManifold(k, c.latches[0]), latchL: toManifold(k, c.latches[1]), handle: toManifold(k, c.handle) };
      for (const [name, m] of Object.entries(solids)) { expect(m, name).not.toBeNull(); expect(m!.volume(), name).toBeGreaterThan(100); }
      expect(c.seam).toBeCloseTo(CASE_FLOOR + 0.7 * s.h, 6);
      expect(seamHeight(s)).toBeCloseTo(c.seam, 6);
      // The tub stands on the bed and stops at the seam (hinge barrels rise a little above it).
      const tb = meshBounds(c.tub);
      expect(tb.min[2]).toBeCloseTo(0, 3);
      expect(tb.max[2]).toBeCloseTo(c.seam + 4.5, 1);
      // The lid closes the height: floor + inside + top.
      const lb = meshBounds(c.lid);
      expect(lb.max[2]).toBeCloseTo(CASE_FLOOR + s.h + 3, 3);
      const out = caseOutside(s);
      expect(tb.max[0] - tb.min[0]).toBeLessThanOrEqual(out.length + 0.01);
      expect(tb.max[1] - tb.min[1]).toBeLessThanOrEqual(out.width + 0.01);

      // The inside is clear: a block a hair smaller than the storage space touches neither tub nor lid.
      const inside = toManifold(k, caseSlab(k, s, 0.05, CASE_FLOOR + 0.05, s.h - 0.1, 'inside'))!;
      for (const shell of [solids.tub!, solids.lid!]) { const both = shell.intersect(inside); expect(both.volume()).toBeLessThan(1); both.delete(); }
      expect(tubDepth(s) + lidDepth(s)).toBeCloseTo(s.h, 9);
      // Tub and lid meet only where the lid's ridge presses into the gasket's groove; the gasket fills the groove.
      const seam = solids.tub!.intersect(solids.lid!); expect(seam.volume()).toBeLessThan(60); seam.delete();
      const inTub = solids.tub!.intersect(solids.gasket!); expect(inTub.volume()).toBeLessThan(1); inTub.delete();
      const pinch = solids.lid!.intersect(solids.gasket!); expect(pinch.volume()).toBeGreaterThan(50); pinch.delete();
      // Latches and handle hang clear of the tub and lid bodies.
      for (const loose of [solids.latchR!, solids.latchL!, solids.handle!]) for (const shell of [solids.tub!, solids.lid!]) { const both = shell.intersect(loose); expect(both.volume()).toBeLessThan(40); both.delete(); }
      for (const m of [...Object.values(solids), inside]) m!.delete();
    });
  }
});

import { buildCaseFor, type CaseOptions } from '../src/geom/caseBuild';
import { posePart } from '../src/geom/analyze';
import { DEFAULT_TRAY, TrayError, type TrayPart } from '../src/geom/tray';
import { IDENTITY } from '../src/geom/vec';
import { CASE_LIMITS } from '../src/geom/case';
import type { TriMesh } from '../src/mesh/types';

function boxMesh(sx: number, sy: number, sz: number, name = 'box'): TriMesh {
  const v = [[0, 0, 0], [sx, 0, 0], [sx, sy, 0], [0, sy, 0], [0, 0, sz], [sx, 0, sz], [sx, sy, sz], [0, sy, sz]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return { name, positions: new Float32Array(f.flatMap((t) => t.flatMap((i) => v[i]))) };
}
const partOf = (m: TriMesh, id: number): TrayPart => { const p = posePart(k, m, IDENTITY); return { partId: id, name: m.name, fingers: [], poses: [{ poseIndex: 0, mesh: p.mesh, silhouette: p.silhouette, height: p.height }] }; };
const FAST = { ...DEFAULT_TRAY, floor: 3, wall: 3, edge: 3, packAttempts: 24, packAngleStep: 90, searchIterations: 20000, searchRounds: 2 };
const OPT: CaseOptions = { size: 'auto', fused: false, lid: 'pad', minPad: 5, fit: 0.4 };
const vol = (m: TriMesh) => { const s = toManifold(k, m)!; const v = s.volume(); s.delete(); return v; };
const overlap = (a: TriMesh, b: TriMesh) => { const x = toManifold(k, a)!, y = toManifold(k, b)!, both = x.intersect(y); const v = both.volume(); both.delete(); x.delete(); y.delete(); return v; };
/** A part as it lies in the finished case. */
const placedPart = (m: TriMesh, pl: { angle: number; x: number; y: number; z: number }) => { const p = posePart(k, m, IDENTITY); const s = toManifold(k, p.mesh)!; const t = s.rotate([0, 0, pl.angle]).translate(pl.x, pl.y, pl.z); const out = t.getMesh(); const pos = new Float32Array(out.triVerts.length * 3); for (let i = 0; i < out.triVerts.length; i++) for (let c2 = 0; c2 < 3; c2++) pos[i * 3 + c2] = out.vertProperties[out.triVerts[i] * out.numProp + c2]; s.delete(); t.delete(); return { name: 'placed', positions: pos } as TriMesh; };

describe('the case as drawn', () => {
  it('rounds the lug, latch and grip corners the design rounds', () => {
    const s: CaseSize = { l: 210, w: 145, h: 95 }, c = buildCase(k, s);
    // No sharp outer corner is left on the latch's hook: the tip at (-9.5, -26) is rounded back by its 1 mm radius.
    const lb = meshBounds(c.latches[0]), ya = (s.w + 6.4) / 2 + 5;
    expect(lb.min[1]).toBeGreaterThan(-ya - 5.5 - 9.5 + 0.05);
    // Handle: the opening is wider at each face than in the middle of the bail's thickness (the 1.5 mm soft edge).
    const h = toManifold(k, c.handle)!, zc = c.seam - 19;
    const face = h.slice(zc - 20).area(), bb = h.boundingBox();
    h.delete();
    expect(bb.max[1] - bb.min[1]).toBeCloseTo(8, 3);
    expect(face).toBeGreaterThan(0);
    const grip = Math.min(90, s.l - 124);
    // At a height through the arms only, the two arms are 7 x 8 less the rounding on their inner edges.
    expect(face).toBeLessThan(2 * 7 * 8 - 0.5);
    expect(face).toBeGreaterThan(2 * 7 * 8 - 4 * 1.5 * 1.5);
    expect(grip).toBe(86);
  });
});

describe('a case sized to its parts', () => {
  it('small parts get the smallest case, a filler under the insert and a flat pad in the lid', () => {
    const a = boxMesh(60, 30, 20, 'a'), b = boxMesh(40, 25, 12, 'b');
    const c = buildCaseFor(k, [partOf(a, 1), partOf(b, 2)], FAST, OPT);
    expect(c.auto).toBe(true);
    expect(c.size).toEqual({ l: CASE_LIMITS.l[0], w: CASE_LIMITS.w[0], h: CASE_LIMITS.h[0] });
    expect(c.trays.length).toBe(1);
    const tubIn = 0.7 * 85, lidIn = 0.3 * 85;
    // Insert plus filler fill the tub exactly, and the insert's top is level with the seam.
    expect(c.filler).not.toBeNull();
    const fb = meshBounds(c.filler!), tb = meshBounds(c.trays[0].mesh);
    expect(fb.min[2]).toBeCloseTo(CASE_FLOOR, 3);
    expect(fb.max[2]).toBeCloseTo(tb.min[2], 3);
    expect(tb.max[2]).toBeCloseTo(c.seam, 3);
    expect(c.seam).toBeCloseTo(CASE_FLOOR + tubIn, 6);
    // The lid's pad fills the lid.
    const lb = meshBounds(c.lidInsert!);
    expect(lb.min[2]).toBeCloseTo(c.seam, 3);
    expect(lb.max[2]).toBeCloseTo(c.seam + lidIn, 3);
    // Loose pieces leave the gap asked for, and nothing soft is inside the hard case.
    expect(tb.max[0] - tb.min[0]).toBeCloseTo(c.size.l - 0.8, 1);
    for (const soft of [c.trays[0].mesh, c.filler!, c.lidInsert!]) for (const hard of [c.tub, c.lid]) expect(overlap(soft, hard)).toBeLessThan(1);
    expect(c.notes.join(' ')).toMatch(/filler/);
    // Each part is in its pocket: it touches neither insert nor pad.
    for (const [m, id] of [[a, 1], [b, 2]] as const) {
      const pl = c.trays[0].placements.find((p) => p.partId === id)!, at = placedPart(m, pl);
      expect(overlap(at, c.trays[0].mesh)).toBeLessThan(1);
      expect(overlap(at, c.lidInsert!)).toBeLessThan(1);
      expect(meshBounds(at).max[2]).toBeLessThanOrEqual(c.seam + 1e-3);
    }
  });

  it('printed into the tub the insert has no gap; an empty lid has no insert', () => {
    const c = buildCaseFor(k, [partOf(boxMesh(60, 30, 20), 1)], FAST, { ...OPT, fused: true, lid: 'empty' });
    const tb = meshBounds(c.trays[0].mesh);
    expect(tb.max[0] - tb.min[0]).toBeCloseTo(c.size.l, 1);
    expect(c.lidInsert).toBeNull();
    expect(c.trays[0].lifts.length).toBe(0);
    expect(overlap(c.trays[0].mesh, c.tub)).toBeLessThan(5); // the two rounded corners are drawn as slightly different polygons
  });

  it('cut to the parts: a tall part stands up into the lid, with the padding asked for above it', () => {
    const tall = boxMesh(80, 40, 60, 'tall');
    const c = buildCaseFor(k, [partOf(tall, 1)], FAST, { ...OPT, lid: 'cut', minPad: 6 });
    const pl = c.trays[0].placements[0], at = placedPart(tall, pl), top = meshBounds(at).max[2];
    const lidIn = 0.3 * c.size.h, rise = top - c.seam;
    // Half the part, or as much as the smallest lid has room for: 25.5 − 6.
    expect(rise).toBeCloseTo(Math.min(30, 0.3 * 85 - 6), 1);
    expect(c.seam + lidIn - top).toBeGreaterThanOrEqual(6 - 1e-6);
    expect(overlap(at, c.trays[0].mesh)).toBeLessThan(1);
    expect(overlap(at, c.lidInsert!)).toBeLessThan(1);
    // The lid insert really is hollowed for it: less than a plain pad by about the top of the part.
    const pad = buildCaseFor(k, [partOf(tall, 1)], FAST, { ...OPT, lid: 'pad' });
    expect(vol(pad.lidInsert!) * (c.size.h / pad.size.h) - vol(c.lidInsert!)).toBeGreaterThan(80 * 40 * rise * 0.9 - 0.3 * (pad.size.h - c.size.h) * c.size.l * c.size.w);
    expect(c.notes.join(' ')).toMatch(/cut to the top of 1 part/);
    // The case is no taller than a flat pad would have made it.
    expect(c.size.h).toBeLessThanOrEqual(pad.size.h + 1e-6);
  });

  it('a size given by hand is used, and one that is too shallow is refused with the height it needs', () => {
    const p = [partOf(boxMesh(60, 30, 20), 1)];
    const c = buildCaseFor(k, p, FAST, { ...OPT, size: { l: 240, w: 150, h: 100 } });
    expect(c.size).toEqual({ l: 240, w: 150, h: 100 });
    expect(c.auto).toBe(false);
    expect(() => buildCaseFor(k, [partOf(boxMesh(60, 30, 75), 1)], FAST, { ...OPT, size: { l: 240, w: 150, h: 90 } })).toThrow(/at least \d+ mm/);
    expect(() => buildCaseFor(k, p, FAST, { ...OPT, size: { l: 150, w: 150, h: 90 } })).toThrow(TrayError);
  });

  it('parts that do not fit one layer are stacked in the largest case', () => {
    const many = Array.from({ length: 5 }, (_, i) => partOf(boxMesh(180, 110, 20, `slab${i}`), i + 1));
    const c = buildCaseFor(k, many, { ...FAST, stacking: false }, OPT);
    expect(c.trays.length).toBeGreaterThan(1);
    expect(c.size.l).toBe(300); expect(c.size.w).toBe(230);
    expect(meshBounds(c.trays[c.trays.length - 1].mesh).max[2]).toBeCloseTo(c.seam, 3);
    for (let i = 1; i < c.trays.length; i++) expect(meshBounds(c.trays[i].mesh).min[2]).toBeCloseTo(meshBounds(c.trays[i - 1].mesh).max[2], 3);
    expect(c.notes.join(' ')).toMatch(/stacked/);
  });
});
