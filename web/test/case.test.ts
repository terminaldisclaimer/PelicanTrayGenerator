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
