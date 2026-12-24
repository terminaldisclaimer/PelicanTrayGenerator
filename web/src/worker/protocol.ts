import type { TriMesh } from '../mesh/types';
import type { Silhouette } from '../geom/analyze';
import type { LayoutData, Side, Tray, TrayOptions } from '../geom/tray';
import type { Footprint, Shell, ShellOptions } from '../geom/shell';

export type FileKind = 'stl' | '3mf';
export type PoseAction = 'next' | 'x90' | 'y90' | 'z90' | 'flip';

export type WorkerRequest =
  | { id: number; type: 'parse'; fileName: string; kind: FileKind; data: ArrayBuffer }
  /** Add a part made of several bodies joined into one (a coiled cable and its connectors), lying as built. `replace` swaps it for an earlier one. */
  | { id: number; type: 'cable'; name: string; bodies: TriMesh[]; replace?: number; /** The form's settings, kept with the part so it can be edited again. */ settings?: unknown; /** Sits in the middle of the first tray as built, with the other parts arranged round and inside it. */ pinned?: boolean }
  /** Change one body of a part made of several: leave it out or put it back, give it a quarter turn, move it, or undo all that. */
  | { id: number; type: 'body'; partId: number; index: number; on?: boolean; turn?: 'x90' | 'y90' | 'z90'; move?: [number, number, number]; reset?: boolean }
  /** Break a part made of several bodies into one part per body. Answers with every part now loaded. */
  | { id: number; type: 'split'; partId: number }
  | { id: number; type: 'pose'; partId: number; action: PoseAction }
  /** All automatic poses of one part, for the picker. */
  | { id: number; type: 'poses'; partId: number }
  /** Pick automatic pose `index` (locks it), or index -1 to hand the choice back to the app. */
  | { id: number; type: 'select'; partId: number; index: number }
  | { id: number; type: 'scale'; partId: number; factor: number }
  | { id: number; type: 'remove'; partId: number }
  /** Choose which sides of the pocket get a finger cutout, or 'auto'. */
  | { id: number; type: 'finger'; partId: number; fingers: Side[] | 'auto' }
  /** Lock the part in its current pose (true), or let the layout turn it (false). */
  | { id: number; type: 'lock'; partId: number; on: boolean }
  /** Room to leave around this part when stacked (mm), or null to use the tray's setting. */
  | { id: number; type: 'stackgap'; partId: number; gap: number | null }
  /** Allow or forbid putting this part in a stack. */
  | { id: number; type: 'stackable'; partId: number; on: boolean }
  | { id: number; type: 'qty'; partId: number; qty: number }
  | { id: number; type: 'case'; options: TrayOptions; kase: CaseRequest }
  /** Everything needed to rebuild the current parts later (for saving). */
  | { id: number; type: 'export' }
  /** Replace all parts with previously saved ones. */
  | { id: number; type: 'restore'; parts: SavedPart[] }
  /** Try relaxing one rule at a time and report which changes let everything fit one tray. */
  | { id: number; type: 'suggest'; options: TrayOptions }
  /** Arrange every loaded part into trays and cut the pockets. */
  | { id: number; type: 'tray'; options: TrayOptions; shell?: ShellRequest | null; /** Cut this saved arrangement instead of searching for one. */ layout?: LayoutData };

/** A rigid shell to build around every tray: `outer` is the footprint of tray + shell. */
export interface ShellRequest { outer: Footprint; options: ShellOptions; /** Soft liner thickness (mm): the rest of the tray is printed rigid with the shell. Omitted = whole tray soft. */ liner?: number }

/** A part as posed on the bed: mesh in mm resting on z=0, plus its top-down outline. */
export interface ParsedPart {
  partId: number;
  mesh: TriMesh;
  triangles: number;
  size: [number, number, number];
  height: number;
  silhouette: Silhouette;
  silhouetteArea: number;
  solid: boolean;
  poseIndex: number; // which auto pose is active, or -1 after manual rotation
  poseCount: number;
  /** True once the user has chosen or adjusted the pose; the layout step may
   *  only re-orient parts whose pose is not locked. */
  poseLocked: boolean;
  /** Sides of the pocket that get a finger cutout in the current pose. */
  fingers: Side[];
  /** True while the app picks the cutouts (they then depend on the pose). */
  fingerAuto: boolean;
  /** How many of this part go in the trays (1 or more). */
  qty: number;
  /** False = this part is never put in a stack. */
  stackable: boolean;
  /** This part's own stacking gap in mm, or null when it uses the tray's setting. */
  stackGap: number | null;
  /** Set when the part is made of several bodies that can be changed one by one. */
  bodies?: BodyState[];
  /** Set when the part is a coiled cable: the settings it was made from. */
  cable?: unknown;
  /** True for a cable coiled round the edge of the tray. */
  pinned?: boolean;
  /** For a pinned part: where its outline is centred, measured from the middle of its coil. */
  pinnedAt?: [number, number];
  suggestInches: boolean;
  large: boolean;
}

/** Generated trays, plus every part as it now lies (Auto parts may have been re-posed). */
export interface TrayInfo {
  trays: Tray[]; stacks: number; length: number; width: number; parts: ParsedPart[];
  /** The arrangement, for saving with the project. */
  layout: LayoutData;
  /** One shell per tray (same order), or null when no shell was asked for. */
  shells: Shell[] | null;
}

/** A part as stored in a saved project: its mesh in mm plus the user's choices. */
/** One body of a part that came from a file with several: how it has been changed since. */
export interface BodyState { name: string; on: boolean; /** Quarter turns applied, as a row-major 3×3 matrix. */ rot: number[]; move: [number, number, number] }

export interface SavedPart {
  name: string;
  positions: Float32Array;
  /** For a part made of several bodies: each body's state, how many numbers of `bodyPositions` are its, and all the bodies' meshes as they were in the file, end to end. */
  bodies?: (BodyState & { floats: number })[];
  bodyPositions?: Float32Array;
  /** For a coiled cable: the form's settings it was made from. */
  cable?: unknown;
  /** True for a cable coiled round the edge of the tray: it is not arranged, the rest goes inside it. */
  pinned?: boolean;
  pinnedAt?: [number, number];
  /** Index into the automatic pose list, and whether the user chose it. */
  poseIndex: number;
  locked: boolean;
  /** Rotation matrix (row-major 3×3), used when the pose is a custom one. */
  rotation: number[];
  fingers: Side[] | 'auto';
  stackable?: boolean;
  stackGap?: number | null;
  /** How many of this part (absent = 1). */
  qty?: number;
}

/** One change that would let everything fit in a single tray. */
export type Change =
  | { kind: 'effort' }
  | { kind: 'setting'; key: 'fingerDiameter' | 'depth' | 'stackGap' | 'clearance' | 'edge' | 'stacking'; value: number | boolean }
  | { kind: 'part'; partId: number; change: 'unlock' | 'allowStack' | 'clearGap' }
  | { kind: 'fingers'; partId: number; fingers: Side[] }
  | { kind: 'remove'; partId: number };
export interface Suggestion {
  /** What to change, in plain words. */
  text: string;
  change: Change;
  /** Parts that end up stacked with this change. */
  stacks: number;
}

export type WorkerResponse =
  | { id: number; type: 'progress'; fraction: number; label: string; suggestion?: Suggestion }
  | { id: number; type: 'suggestions'; list: Suggestion[]; tried: number }
  | { id: number; type: 'result'; parts: ParsedPart[] }
  | { id: number; type: 'tray'; tray: TrayInfo }
  | { id: number; type: 'case'; kase: CaseInfo }
  | { id: number; type: 'saved'; parts: SavedPart[] }
  /** `expected` = a problem to explain to the user (e.g. parts do not fit), not a bug. */
  | { id: number; type: 'error'; message: string; expected?: boolean };

/**
 * A part wanted more than once is laid out as that many parts. The second and later copies are known,
 * inside a layout, by the part's id plus this much for each copy (so copy 3 of part 7 is 7 + 2 × COPY_STEP).
 */
export const COPY_STEP = 1_000_000;
/** Most of one part a tray set may hold. */
export const MAX_QTY = 50;

/** What to make when a case is asked for instead of a tray. */
export interface CaseRequest {
  /** Inside size (mm): worked out from the parts, or given. */
  size: 'auto' | { l: number; w: number; h: number };
  /** True: the insert is printed in the tub as part of it (no gap, nothing to lift out). False: a separate piece with a gap round it. */
  fused: boolean;
  /** What fills the lid: a flat pad, a pad cut to the top of each part, or nothing. */
  lid: 'pad' | 'cut' | 'empty';
  /** Cut to the parts: the least padding left between the top of a part and the inside of the lid (mm). */
  minPad: number;
  /** Gap all round a piece that lifts out (mm). */
  fit: number;
}
/** A generated case with everything that goes in it, each piece where it sits when the case is shut (it stands on z = 0). */
export interface CaseInfo {
  size: { l: number; w: number; h: number };
  /** True when the size was worked out from the parts. */
  auto: boolean;
  outside: { length: number; width: number; height: number };
  fused: boolean;
  /** The cutout inserts, bottom one first. */
  trays: Tray[];
  stacks: number;
  parts: ParsedPart[];
  tub: TriMesh; lid: TriMesh; gasket: TriMesh; latches: TriMesh[]; handle: TriMesh;
  lidInsert: TriMesh | null;
  filler: TriMesh | null;
  /** Height of the seam between tub and lid above the bed. */
  seam: number;
  /** Things worth saying about how it came out. */
  notes: string[];
  /** For the picture: the soft pieces and the case with its lid open. */
  view: { soft: TriMesh; hard: TriMesh };
}
