// A case made to fit the parts: its size is worked out with the same layout the trays use, and the
// space inside is filled with a cutout insert (one tray, or several stacked), a filler under it when
// the smallest case is deeper than the parts need, and a pad or a cut-to-shape insert in the lid.
import type { ManifoldToplevel, Manifold } from 'manifold-3d';
import type { TriMesh } from '../mesh/types';
import { toManifold } from './analyze';
import { buildCavity } from './pocket';
import { buildTrays, planTrays, TrayError, type Tray, type TrayOptions, type TrayPart, type TrayPose } from './tray';
import { buildCase, caseOutside, caseProblem, caseSlab, movedMesh, CASE_FLOOR, CASE_INNER_RADIUS, CASE_LIMITS, TUB_SHARE, type CaseSize } from './case';

export interface CaseOptions {
  size: 'auto' | CaseSize;
  fused: boolean;
  lid: 'pad' | 'cut' | 'empty';
  minPad: number;
  fit: number;
}
export interface BuiltCase {
  size: CaseSize; auto: boolean; outside: { length: number; width: number; height: number }; fused: boolean;
  trays: Tray[]; stacks: number;
  tub: TriMesh; lid: TriMesh; gasket: TriMesh; latches: TriMesh[]; handle: TriMesh;
  lidInsert: TriMesh | null; filler: TriMesh | null; seam: number; notes: string[];
  view: { soft: TriMesh; hard: TriMesh };
}

function meshOf(m: Manifold, name: string): TriMesh {
  const mesh = m.getMesh();
  const v = mesh.vertProperties, t = mesh.triVerts, np = mesh.numProp;
  const out = new Float32Array(t.length * 3);
  for (let i = 0; i < t.length; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = v[t[i] * np + c];
  return { name, positions: out };
}
const joined = (name: string, meshes: TriMesh[]): TriMesh => {
  const positions = new Float32Array(meshes.reduce((n, m) => n + m.positions.length, 0));
  let at = 0;
  for (const m of meshes) { positions.set(m.positions, at); at += m.positions.length; }
  return { name, positions };
};
const fmt = (v: number) => (Math.round(v * 10) / 10).toString();

/** How far the top of a part stands up into the lid when the lid is cut to the parts: half of it, less if the lid is shallow. */
const riseOf = (height: number, lidIn: number, minPad: number) => { const r = Math.min(height / 2, lidIn - minPad); return r >= 1 ? r : 0; };

/**
 * The parts as the tub's insert sees them when the lid takes their tops: each pose cut off where the
 * lid begins. (A part that is not a closed solid cannot be cut, and stays whole in the tub.)
 */
function loweredParts(k: ManifoldToplevel, parts: TrayPart[], lidIn: number, minPad: number): TrayPart[] {
  return parts.map((part) => ({
    ...part,
    poses: part.poses.map((pose): TrayPose => {
      const rise = riseOf(pose.height, lidIn, minPad);
      if (!rise) return pose;
      const solid = toManifold(k, pose.mesh);
      if (!solid) return pose;
      const low = solid.trimByPlane([0, 0, -1], -(pose.height - rise));
      const mesh = meshOf(low, pose.mesh.name);
      low.delete(); solid.delete();
      return mesh.positions.length ? { ...pose, mesh, height: pose.height - rise } : pose;
    }),
  }));
}

export function buildCaseFor(k: ManifoldToplevel, parts: TrayPart[], base: TrayOptions, c: CaseOptions, onProgress?: (fraction: number, label: string) => void): BuiltCase {
  if (!parts.length) throw new TrayError('Add at least one part first.');
  if (parts.some((p) => p.pinned)) throw new TrayError('A cable coiled round the tray edge is sized to a tray. For a case, set it to a coil "Set by hand" (or use "Find the smallest coil") first.');
  const notes: string[] = [];
  const fit = c.fused ? 0 : Math.max(0, c.fit);
  const maxTub = CASE_LIMITS.h[1] * TUB_SHARE;
  if (c.size !== 'auto') { const wrong = caseProblem(c.size); if (wrong) throw new TrayError(wrong); }
  let lidMode = c.lid;
  // The lid's depth is not known until the height is; the smallest case's is used, so a part never stands higher than its lid has room for.
  const lidInFor = (h: number) => h * (1 - TUB_SHARE);
  const firstH = c.size === 'auto' ? CASE_LIMITS.h[0] : c.size.h;
  const optionsFor = (l: number, w: number, depthCap: number): TrayOptions => ({
    ...base, length: l - 2 * fit, width: w - 2 * fit, cornerRadius: Math.max(0, CASE_INNER_RADIUS - fit), depth: null, maxDepth: depthCap,
    // Printed into the tub there is nothing to lift; a loose insert gets finger holes wherever there is room for them.
    lift: c.fused ? null : base.lift ? { ...base.lift, sides: 'auto' } : null,
  });

  const attempt = (cut: boolean): { trays: Tray[]; stacks: number; l: number; w: number; chosen: boolean } => {
    const list = cut ? loweredParts(k, parts, lidInFor(firstH), c.minPad) : parts;
    let l: number, w: number, chosen = false;
    if (c.size !== 'auto') { l = c.size.l; w = c.size.w; }
    else {
      // Smallest inside outline, in 10 mm steps, that the quick packing gets everything into as one layer.
      onProgress?.(0.03, 'Finding the smallest case that fits');
      const sizes: [number, number][] = [];
      for (let a = CASE_LIMITS.l[0]; a <= CASE_LIMITS.l[1]; a += 10) for (let b = CASE_LIMITS.w[0]; b <= Math.min(a, CASE_LIMITS.w[1]); b += 10) sizes.push([a, b]);
      sizes.sort((p, q) => p[0] * p[1] - q[0] * q[1] || p[0] - q[0]);
      const fitsAt = (i: number) => {
        try { const r = planTrays(k, list, { ...optionsFor(sizes[i][0], sizes[i][1], maxTub), packOnly: true, packAttempts: 24, packTimeMs: 500 }); return r.trays === 1 && r.depths[0] <= maxTub + 1e-9; } catch { return false; }
      };
      let lo = 0, hi = sizes.length - 1;
      if (!fitsAt(hi)) { [l, w] = sizes[hi]; } // not in one layer even at the largest: stacked inserts, in the largest case
      else {
        // Bigger outlines nearly always fit when smaller ones do, so halve the list; then look a few sizes back for one the halving skipped.
        while (lo < hi) { const mid = (lo + hi) >> 1; onProgress?.(0.03 + 0.05 * (1 - (hi - lo) / sizes.length), 'Finding the smallest case that fits'); if (fitsAt(mid)) hi = mid; else lo = mid + 1; }
        for (let i = Math.max(0, hi - 6); i < hi; i++) if (fitsAt(i)) { hi = i; break; }
        [l, w] = sizes[hi]; chosen = true;
      }
    }
    const built = buildTrays(k, list, optionsFor(l, w, maxTub), (f, label) => onProgress?.(0.1 + 0.7 * f, label));
    return { trays: built.trays, stacks: built.stacks, l, w, chosen };
  };

  let made = attempt(lidMode === 'cut');
  if (lidMode === 'cut' && made.trays.length > 1) {
    // Only the top layer's parts can reach into the lid, and which layer a part lands in is not known beforehand.
    notes.push('With more than one layer of inserts the lid cannot be cut to the parts; it has a flat pad instead.');
    lidMode = 'pad';
    made = attempt(false);
  }
  const stack = made.trays.reduce((n, t) => n + t.depth, 0);
  let size: CaseSize;
  if (c.size === 'auto') {
    if (stack > maxTub + 1e-6) throw new TrayError(`The parts need ${fmt(stack)} mm of depth in the tub, and the largest case has ${fmt(maxTub)} mm (${CASE_LIMITS.l[1]} × ${CASE_LIMITS.w[1]} × ${CASE_LIMITS.h[1]} mm inside). Take some parts out, or lay tall parts down.`);
    size = { l: made.l, w: made.w, h: Math.max(CASE_LIMITS.h[0], stack / TUB_SHARE) };
  } else {
    size = c.size;
    if (stack > size.h * TUB_SHARE + 1e-6) throw new TrayError(`The parts need ${fmt(stack)} mm of depth in the tub; an inside height of ${fmt(size.h)} mm gives ${fmt(size.h * TUB_SHARE)} mm. Set the inside height to at least ${Math.ceil(stack / TUB_SHARE)} mm, or let the app work the size out.`);
  }
  const tubIn = size.h * TUB_SHARE, lidIn = size.h - tubIn, seam = CASE_FLOOR + tubIn;
  if (made.trays.length > 1) notes.push(`The parts did not fit one layer${c.size === 'auto' ? ' even in the largest case' : ' in this case'}: there are ${made.trays.length} inserts, stacked.`);

  // The inserts stand on a filler (or on the floor) so that the top one is level with the seam.
  const spare = tubIn - stack;
  const fillerH = spare >= 0.4 ? spare : 0;
  let z = CASE_FLOOR + (fillerH ? fillerH : spare);
  for (const t of made.trays) {
    t.mesh = movedMesh(t.mesh, [0, 0, 0], [0, 0, z]);
    for (const pl of t.placements) pl.z += z;
    z += t.depth;
  }
  onProgress?.(0.84, 'Building the case');
  const filler = fillerH ? caseSlab(k, size, fit, CASE_FLOOR, fillerH, 'filler') : null;
  if (filler) notes.push(`A ${fmt(fillerH)} mm filler goes under the insert${made.trays.length > 1 ? 's' : ''}: the smallest case the design allows is deeper than the parts need.`);
  const shell = buildCase(k, size);

  // ---- The lid ----
  let lidInsert: TriMesh | null = null;
  if (lidMode !== 'empty') {
    onProgress?.(0.9, lidMode === 'cut' ? 'Cutting the lid insert to the parts' : 'Building the lid pad');
    const pad = caseSlab(k, size, fit, seam, lidIn, 'lid insert');
    if (lidMode === 'pad') lidInsert = pad;
    else {
      const trash: { delete(): void }[] = [];
      const keep = <T extends { delete(): void }>(x: T): T => { trash.push(x); return x; };
      try {
        let body = keep(toManifold(k, pad)!);
        const top = made.trays[made.trays.length - 1];
        let cuts = 0;
        for (const pl of top.placements) {
          const part = parts.find((p) => p.partId === pl.partId), pose = part?.poses.find((p) => p.poseIndex === pl.poseIndex);
          if (!part || !pose) continue;
          const rise = riseOf(pose.height, lidInFor(firstH), c.minPad);
          const solid = rise ? toManifold(k, pose.mesh) : null;
          if (!solid) continue;
          keep(solid);
          // The part's top, turned over so that it "drops" into the lid the way the lid comes down onto it.
          const upper = keep(keep(keep(solid.trimByPlane([0, 0, 1], pose.height - rise)).translate(0, 0, -pose.height)).mirror([0, 0, 1]));
          const cav = buildCavity(k, meshOf(upper, 'top'), pose.silhouette, rise, base.pocket);
          keep(cav.solid);
          const hole = keep(keep(keep(cav.solid.mirror([0, 0, 1])).rotate([0, 0, pl.angle])).translate(pl.x, pl.y, seam + rise));
          body = keep(body.subtract(hole));
          cuts++;
        }
        lidInsert = meshOf(body, 'lid insert');
        if (!cuts) notes.push('No part stands tall enough to reach into the lid, so the lid insert is a flat pad.');
        else notes.push(`The lid insert is cut to the top of ${cuts} part${cuts === 1 ? '' : 's'}, with at least ${fmt(c.minPad)} mm of padding above each.`);
      } finally {
        for (const t of trash) t.delete();
      }
    }
  }

  // ---- For the picture: the lid swung open on its hinge, its insert with it ----
  const out = caseOutside(size), hingeY = size.w / 2 + 3.2 + 5 + 5;
  const open = (m: TriMesh) => movedMesh(movedMesh(m, [0, 0, 0], [0, -hingeY, -seam]), [-98, 0, 0], [0, hingeY, seam]); // the design's own "open" pose
  const view = {
    soft: joined('inserts', [...made.trays.map((t) => t.mesh), ...(filler ? [filler] : []), ...(lidInsert ? [open(lidInsert)] : [])]),
    hard: joined('case', [shell.tub, shell.gasket, open(shell.lid), ...shell.latches.map(open), shell.handle]),
  };
  if (out.length > 330 || out.width > 320) notes.push(`The tub is ${fmt(out.length)} × ${fmt(out.width)} mm outside with its hinges and latch lugs, which is more than the H3C's 330 × 320 mm bed.`);
  return {
    size, auto: c.size === 'auto', outside: out, fused: c.fused, trays: made.trays, stacks: made.stacks,
    tub: shell.tub, lid: shell.lid, gasket: shell.gasket, latches: shell.latches, handle: shell.handle,
    lidInsert, filler, seam, notes, view,
  };
}
