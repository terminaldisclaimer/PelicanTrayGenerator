// The sealed rugged case: a tub and a hinged lid with a printed-in gasket, two latches and a folding
// handle, held together with 3 mm steel pins. Every dimension and rule here is taken from the
// "Parametric sealed rugged case" design (tub, lid, latch, handle and gasket parts); only the three
// inside sizes change. Coordinates: the case stands on z = 0, centred on the origin, hinge side at +y,
// latches and handle at −y. All bodies are returned where they sit when the case is shut.
import type { ManifoldToplevel, Manifold, CrossSection } from 'manifold-3d';
import type { TriMesh } from '../mesh/types';

/** Inside size: length, width, and height (tub plus lid). */
export interface CaseSize { l: number; w: number; h: number }
/** What the design allows: the latches and the folding handle need the least, the printer's bed sets the most. */
export const CASE_LIMITS = { l: [190, 300], w: [100, 230], h: [85, 160] } as const;

const WALL = 3.2, FLOOR = 3, TOP = 3, BAND_OUT = 5, BAND_H = 12, R_OUT = 14;
const GC = (WALL + BAND_OUT) / 2, GW = 3.2, GD = 3;
const PRESS_D = 3, FREE_D = 3.4;
/** Share of the inside height that is in the tub; the rest is in the lid. */
export const TUB_SHARE = 0.7;
/** Radius of the inside corners. */
export const CASE_INNER_RADIUS = R_OUT - WALL;
/** Thickness of the tub's floor: where the inside starts above the bed. */
export const CASE_FLOOR = FLOOR;
/** Steel dowel pins (3 mm) the case is put together with: length in mm and how many. */
export const CASE_PINS: [number, number][] = [[32, 2], [30, 4], [20, 2]];

export const tubDepth = (s: CaseSize) => s.h * TUB_SHARE;
export const lidDepth = (s: CaseSize) => s.h * (1 - TUB_SHARE);
/** Height of the seam (top of the tub) above the bed. */
export const seamHeight = (s: CaseSize) => FLOOR + tubDepth(s);
/** Outside size with the rim band, hinges, latches and handle: what has to fit on the printer's bed (tub) and what it takes on a shelf. */
export function caseOutside(s: CaseSize): { length: number; width: number; height: number } {
  const wo = s.w + 2 * WALL, ya = wo / 2 + BAND_OUT;
  return { length: s.l + 2 * WALL + 2 * BAND_OUT, width: 2 * ya + 9.5 + 10, height: FLOOR + s.h + TOP };
}
export function caseProblem(s: CaseSize): string | null {
  const bad = (v: number, [lo, hi]: readonly [number, number], what: string) => (!(v >= lo - 1e-9 && v <= hi + 1e-9) ? `The case's inside ${what} must be between ${lo} and ${hi} mm.` : null);
  return bad(s.l, CASE_LIMITS.l, 'length') ?? bad(s.w, CASE_LIMITS.w, 'width') ?? bad(s.h, CASE_LIMITS.h, 'height');
}

export interface CaseBodies { tub: TriMesh; lid: TriMesh; gasket: TriMesh; latches: [TriMesh, TriMesh]; handle: TriMesh; /** Height of the seam above the bed. */ seam: number }

function toTriMesh(m: Manifold, name: string): TriMesh {
  const mesh = m.getMesh();
  const v = mesh.vertProperties, t = mesh.triVerts, np = mesh.numProp;
  const out = new Float32Array(t.length * 3);
  for (let i = 0; i < t.length; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = v[t[i] * np + c];
  return { name, positions: out };
}

type Keep = <T extends { delete(): void }>(x: T) => T;

/** Tools for drawing the case: flat outlines pushed up from the bed, and side profiles pushed along the length. */
function tools(k: ManifoldToplevel, keep: Keep) {
  const { Manifold: M, CrossSection: C } = k;
  /** A rectangle with rounded corners, centred. */
  const rrect = (l: number, w: number, r: number): CrossSection => {
    const rr = Math.max(0, Math.min(r, l / 2 - 0.01, w / 2 - 0.01));
    return rr > 0 ? keep(keep(C.square([l - 2 * rr, w - 2 * rr], true)).offset(rr, 'Round', 2, 48)) : keep(C.square([l, w], true));
  };
  const ring = (l: number, w: number, r: number, half: number): CrossSection => keep(rrect(l + 2 * half, w + 2 * half, r + half).subtract(rrect(l - 2 * half, w - 2 * half, r - half)));
  /** An outline pushed straight up from z0 by h. */
  const up = (cs: CrossSection, z0: number, h: number): Manifold => keep(keep(cs.extrude(h)).translate(0, 0, z0));
  /** From one outline at z0 to another at z1, straight between them (a 45° slope when the outlines differ by the height). */
  const loft = (a: CrossSection, z0: number, b: CrossSection, z1: number): Manifold => keep(M.hull([up(a, z0, 0.001), up(b, z1 - 0.001, 0.001)]));
  /** Plain rectangles pushed up from z0. */
  const blocks = (w: number, d: number, at: [number, number][], z0: number, h: number): Manifold[] => at.map(([x, y]) => keep(keep(M.cube([w, d, h], false)).translate(x - w / 2, y - d / 2, z0)));
  /** The same outline with each corner rounded to its radius (0 leaves it sharp), as the design's `corner:` lists give them. */
  const rounded = (pts: [number, number][], radii: number[]): [number, number][] => {
    const out: [number, number][] = [], n = pts.length;
    for (let i = 0; i < n; i++) {
      const p = pts[i], a = pts[(i + n - 1) % n], b = pts[(i + 1) % n];
      const la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
      const u1 = [(a[0] - p[0]) / la, (a[1] - p[1]) / la], u2 = [(b[0] - p[0]) / lb, (b[1] - p[1]) / lb];
      const phi = Math.acos(Math.max(-1, Math.min(1, u1[0] * u2[0] + u1[1] * u2[1])));
      let r = radii[i] ?? 0;
      if (!(r > 0) || phi < 1e-3 || phi > Math.PI - 1e-3) { out.push(p); continue; }
      // No rounding may eat more than half of either side it joins.
      let t = r / Math.tan(phi / 2);
      const most = 0.49 * Math.min(la, lb);
      if (t > most) { t = most; r = t * Math.tan(phi / 2); }
      const bx = u1[0] + u2[0], by = u1[1] + u2[1], bl = Math.hypot(bx, by), d = r / Math.sin(phi / 2);
      const c = [p[0] + (bx / bl) * d, p[1] + (by / bl) * d];
      const s0 = [p[0] + u1[0] * t, p[1] + u1[1] * t], s1 = [p[0] + u2[0] * t, p[1] + u2[1] * t];
      const a0 = Math.atan2(s0[1] - c[1], s0[0] - c[0]);
      let sweep = Math.atan2(s1[1] - c[1], s1[0] - c[0]) - a0;
      while (sweep > Math.PI) sweep -= 2 * Math.PI;
      while (sweep < -Math.PI) sweep += 2 * Math.PI;
      const steps = Math.max(3, Math.ceil(Math.abs(sweep) / (Math.PI / 16)));
      for (let k2 = 0; k2 <= steps; k2++) { const ang = a0 + (sweep * k2) / steps; out.push([c[0] + r * Math.cos(ang), c[1] + r * Math.sin(ang)]); }
    }
    return out;
  };
  /** A side profile, drawn as (y, z) points, pushed along x from x0 by len. */
  const side = (pts: [number, number][], x0: number, len: number): Manifold => {
    let area = 0;
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; area += a[0] * b[1] - b[0] * a[1]; }
    const cs = keep(C.ofPolygons([area < 0 ? [...pts].reverse() : pts], 'Positive'));
    // The drawing's (y, z) become the solid's (x, y) when pushed; turn that so they are (y, z) again and the push runs along x.
    return keep(keep(cs.extrude(len)).transform([0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, x0, 0, 0, 1]));
  };
  /** A round bar along x, centred at (y, z), from x0 to x1. */
  const rod = (d: number, y: number, z: number, x0: number, x1: number): Manifold => keep(keep(keep(M.cylinder(x1 - x0, d / 2, d / 2, 48)).rotate([0, 90, 0])).translate(x0, y, z));
  const all = (list: Manifold[]): Manifold => keep(M.union(list));
  const mirrorX = (m: Manifold): Manifold => keep(m.mirror([1, 0, 0]));
  return { rrect, ring, up, loft, blocks, side, rod, all, mirrorX, rounded };
}

/**
 * The printed parts of the case for one inside size, where they sit when it is shut.
 * `squeeze` is how far the lid's ridge presses into the gasket.
 */
export function buildCase(k: ManifoldToplevel, s: CaseSize, squeeze = 0.5): CaseBodies {
  const trash: { delete(): void }[] = [];
  const keep: Keep = (x) => { trash.push(x); return x; };
  try {
    const { rrect, ring, up, loft, blocks, side, rod, all, mirrorX, rounded } = tools(k, keep);
    const lo = s.l + 2 * WALL, wo = s.w + 2 * WALL, th = FLOOR + s.h * TUB_SHARE, ya = wo / 2 + BAND_OUT;
    const lx = s.l / 2 - 26, hx = s.l / 2 - 40, gripW = Math.min(90, s.l - 124), zc = th - 19;
    const outline = rrect(lo, wo, R_OUT), bandOutline = rrect(lo + 2 * BAND_OUT, wo + 2 * BAND_OUT, R_OUT + BAND_OUT);
    const ribsAt: [number, number][] = [[lo / 2 + 1, s.w / 4], [lo / 2 + 1, -s.w / 4], [-lo / 2 - 1, s.w / 4], [-lo / 2 - 1, -s.w / 4]];
    const backsAt: [number, number][] = [[0, wo / 2 + 1], [hx - 32, wo / 2 + 1], [32 - hx, wo / 2 + 1]];

    // ---- Tub ----
    const tubAdd: Manifold[] = [
      // The shell, with a 2 mm chamfer round its foot.
      loft(rrect(lo - 4, wo - 4, R_OUT - 2), 0, outline, 2), up(outline, 2, th - 2),
      // Rim band, with a 45° underside so it prints without supports.
      up(bandOutline, th - BAND_H, BAND_H), loft(outline, th - BAND_H - BAND_OUT, bandOutline, th - BAND_H),
      // Stiffening ribs on the ends and back.
      ...blocks(4, 6, ribsAt, 0, th - BAND_H - 1), ...blocks(6, 4, backsAt, 0, th - BAND_H - 1),
      // Handle recess: two cheeks and a bottom rail with a gap for the fingers.
      ...blocks(8, 10, [[gripW / 2 + 11.2, -wo / 2 - 4], [-gripW / 2 - 11.2, -wo / 2 - 4]], 0, th - 13),
      ...blocks(gripW / 2 + 7.2 - 18, 10, [[(gripW / 2 + 7.2 + 18) / 2, -wo / 2 - 4], [-(gripW / 2 + 7.2 + 18) / 2, -wo / 2 - 4]], 0, 9.5),
    ];
    // Inner lug each side: the handle pin sits in double shear between it and the cheek.
    const pivotLug = side([[-wo / 2 + 1, zc - 15], [-wo / 2 - 9, zc - 5], [-wo / 2 - 9, th - 13], [-wo / 2 + 1, th - 13]], gripW / 2 - 4.2, 4);
    tubAdd.push(pivotLug, mirrorX(pivotLug));
    // Latch pin lugs: each latch hooks a steel pin held between two plates.
    const catchProfile = rounded([[-wo / 2 + 1, th - 33], [-ya - 9.5, th - 13], [-ya - 9.5, th - 5], [-wo / 2 + 1, th - 5]], [0, 3, 3, 0]);
    for (const x0 of [lx + 10.3, lx - 14.8, -lx + 10.3, -lx - 14.8]) tubAdd.push(side(catchProfile, x0, 4.5));
    // Hinge knuckles at the back, two per hinge.
    const web: [number, number][] = [[wo / 2 - 1, th - 17], [ya + 9.5, th - 1], [ya + 9.5, th], [wo / 2 - 1, th]];
    for (const x0 of [hx + 8, hx - 16, -hx + 8, -hx - 16]) tubAdd.push(side(web, x0, 8), rod(9, ya + 5, th, x0, x0 + 8));
    const tubCut: Manifold[] = [
      // The storage space, and the gasket's groove round the rim.
      up(rrect(s.l, s.w, CASE_INNER_RADIUS), FLOOR, th - FLOOR + 1),
      up(ring(s.l + 2 * GC, s.w + 2 * GC, CASE_INNER_RADIUS + GC, GW / 2), th - GD, GD + 1),
      // Pin holes: they grip a 3 mm pin. The wider ones let the handle pins be driven in from the ends.
      rod(PRESS_D, ya + 5, th, -lo, lo),
    ];
    for (const sg of [1, -1]) {
      tubCut.push(rod(PRESS_D, -ya, zc, sg * (gripW / 2 + 3.5) - 13, sg * (gripW / 2 + 3.5) + 13));
      tubCut.push(rod(PRESS_D, -ya - 5.5, th - 9, sg * lx - 16, sg * lx + 16), rod(3.6, -ya, zc, sg * lx - 16, sg * lx + 16));
    }
    const tub = keep(all(tubAdd).subtract(all(tubCut)));

    // ---- Gasket: fills the groove, printed there in the same job ----
    const gasket = up(ring(s.l + 2 * GC, s.w + 2 * GC, CASE_INNER_RADIUS + GC, GW / 2), th - GD, GD);

    // ---- Lid (drawn from the seam up, then lifted onto the tub) ----
    const lidIn = s.h * (1 - TUB_SHARE), lh = lidIn + TOP;
    const lidAdd: Manifold[] = [
      up(outline, 0, lh - 2), loft(outline, lh - 2, rrect(lo - 4, wo - 4, R_OUT - 2), lh),
      up(bandOutline, 0, BAND_H), loft(bandOutline, BAND_H, outline, BAND_H + BAND_OUT),
      // The ridge that bites into the gasket.
      up(ring(s.l + 2 * GC, s.w + 2 * GC, CASE_INNER_RADIUS + GC, 0.8), -squeeze, squeeze + 0.01),
    ];
    if (lh - BAND_H - 1 > 0.5) lidAdd.push(...blocks(4, 6, ribsAt, BAND_H - 1, lh - BAND_H - 1), ...blocks(6, 4, backsAt, BAND_H - 1, lh - BAND_H - 1));
    const latchProfile = rounded([[-ya - 10, 2.5], [-ya - 10, 11.5], [-wo / 2 + 1, 27.5], [-wo / 2 + 1, 2.5]], [3, 3, 0, 0]);
    for (const x0 of [lx + 10.3, lx - 14.8, -lx + 10.3, -lx - 14.8]) lidAdd.push(side(latchProfile, x0, 4.5));
    // One knuckle per hinge, between the tub's two, with a heel that stops the lid just past upright.
    const lidWeb: [number, number][] = [[wo / 2 - 1, 17], [ya + 9.5, 1], [ya + 9.5, 0], [wo / 2 - 1, 0]];
    const heel: [number, number][] = [[ya + 11.78, -3.88], [ya + 7.84, -4.58], [ya + 7.32, -1.62], [ya + 11.26, -0.93]];
    for (const x0 of [hx - 7.8, -hx - 7.8]) lidAdd.push(side(lidWeb, x0, 15.6), rod(9, ya + 5, 0, x0, x0 + 15.6), side(heel, x0, 15.6));
    const lidCut: Manifold[] = [up(rrect(s.l, s.w, CASE_INNER_RADIUS), -1, lidIn + 1), rod(FREE_D, ya + 5, 0, -lo, lo)];
    for (const sg of [1, -1]) lidCut.push(rod(PRESS_D, -ya - 5.5, 7, sg * lx - 16, sg * lx + 16));
    // (The cavity is cut from just below the seam so the rim stays whole; the ridge is added back after it.)
    const lid = keep(keep(keep(all(lidAdd).subtract(all(lidCut))).add(up(ring(s.l + 2 * GC, s.w + 2 * GC, CASE_INNER_RADIUS + GC, 0.8), -squeeze, squeeze + 0.01))).translate(0, 0, th));

    // ---- Latch: pivot barrel, strap, and a cam lip that draws the lid down under the tub's pin ----
    const drop = 16;
    const strap = rounded([[-5.5, 2], [-5.5, -drop - 4], [-9.5, -drop - 10], [-7.5, -drop - 11.5], [-2.5, -drop - 6], [4.5, -drop - 5.5], [4.5, -drop - 2.6], [0.5, -drop - 1.5], [-2.5, -drop - 1.5], [-2.5, 2]], [1, 3, 1, 1, 2, 1, 0.6, 0, 0.6, 0]);
    const latch0 = keep(all([side(strap, -10, 20), rod(9, 0, 0, -10, 10)]).subtract(rod(FREE_D, 0, 0, -11, 11)));
    const latchAt = (x: number) => keep(latch0.translate(x, -ya - 5.5, th + 7));

    // ---- Handle: a flat bail that folds down against the front ----
    const arm = Math.min(44, th - 35.5), hw = (gripW + 14) / 2;
    const bar = keep(k.Manifold.hull([rod(8, 0, 0, -hw, hw), rod(8, 0, -arm - 2, -hw, hw)]));
    // The opening for the hand (it runs out of the top, leaving two arms and the grip).
    const openC = (16 - arm) / 2, openH = arm + 4;
    const hole = rrect(gripW, openH, 5);
    const slice = (cs: CrossSection, y0: number, y1: number) => keep(keep(keep(cs.extrude(y1 - y0)).rotate([90, 0, 0])).translate(0, y1, openC));
    // Soft edges where the fingers wrap the grip: the opening's rim is rounded 1.5 mm on both faces, cut here in thin steps.
    const soft = 1.5, steps = 8, cutters: Manifold[] = [slice(hole, -10, 10)];
    for (let i = 0; i < steps; i++) {
      const d0 = (soft * i) / steps, d1 = (soft * (i + 1)) / steps, mid = (d0 + d1) / 2;
      const wider = keep(hole.offset(soft - Math.sqrt(soft * soft - (soft - mid) ** 2), 'Round', 2, 48));
      cutters.push(slice(wider, 4 - d1, 4 - d0 + (i === 0 ? 6 : 0)), slice(wider, -4 + d0 - (i === 0 ? 6 : 0), -4 + d1));
    }
    const opening = all(cutters);
    const handle = keep(keep(keep(bar.subtract(opening)).subtract(rod(FREE_D, 0, 0, -hw - 1, hw + 1))).translate(0, -ya, zc));

    return {
      tub: toTriMesh(tub, 'case tub'), lid: toTriMesh(lid, 'case lid'), gasket: toTriMesh(gasket, 'gasket'),
      latches: [toTriMesh(latchAt(lx), 'latch'), toTriMesh(latchAt(-lx), 'latch')], handle: toTriMesh(handle, 'handle'), seam: th,
    };
  } finally {
    for (const t of trash) t.delete();
  }
}

/** A plain slab that fills the inside outline (less `fit` all round), from z0 up by h: a filler under the insert, or a pad in the lid. */
export function caseSlab(k: ManifoldToplevel, s: CaseSize, fit: number, z0: number, h: number, name: string): TriMesh {
  const trash: { delete(): void }[] = [];
  const keep: Keep = (x) => { trash.push(x); return x; };
  try {
    const { rrect, up } = tools(k, keep);
    return toTriMesh(up(rrect(s.l - 2 * fit, s.w - 2 * fit, CASE_INNER_RADIUS - fit), z0, h), name);
  } finally {
    for (const t of trash) t.delete();
  }
}

/** Move a mesh: turn it about x, y, z (degrees, in that order), then shift it. A new mesh; the old one is left alone. */
export function movedMesh(m: TriMesh, rot: [number, number, number], shift: [number, number, number], name = m.name): TriMesh {
  const [ax, ay, az] = rot.map((d) => (d * Math.PI) / 180), out = new Float32Array(m.positions.length);
  const cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay), cz = Math.cos(az), sz = Math.sin(az);
  for (let i = 0; i < out.length; i += 3) {
    let x = m.positions[i], y = m.positions[i + 1], z = m.positions[i + 2];
    [y, z] = [y * cx - z * sx, y * sx + z * cx];
    [x, z] = [x * cy + z * sy, -x * sy + z * cy];
    [x, y] = [x * cz - y * sz, x * sz + y * cz];
    out[i] = x + shift[0]; out[i + 1] = y + shift[1]; out[i + 2] = z + shift[2];
  }
  return { name, positions: out };
}
