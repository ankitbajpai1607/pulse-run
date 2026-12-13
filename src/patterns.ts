import type { Rng } from './rng';

export const LANES = 3;
const ALL = 0b111;

/** Bit i set = lane i is blocked. */
export type Mask = number;

/** A row of blocks. dt = seconds after the previous row reaches the player. */
export interface Row {
  mask: Mask;
  dt: number;
}

export interface PatternDef {
  id: string;
  name: string;
  color: string;
  blurb: string;
  /** Designer's guess of how often a new player crashes on it. */
  prior: number;
  build(rng: Rng): Row[];
}

const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];
/** Every lane blocked except `lane`. */
const onlyOpen = (lane: number): Mask => ALL & ~(1 << lane);
const blockOne = (lane: number): Mask => 1 << lane;

export const PATTERNS: readonly PatternDef[] = [
  {
    id: 'gate',
    prior: 0.06,
    name: 'Gate',
    color: '#5eead4',
    blurb: 'One wall with a single gap.',
    build: (rng) => [{ mask: onlyOpen(pick(rng, [0, 1, 2])), dt: 0 }],
  },
  {
    id: 'scatter',
    prior: 0.12,
    name: 'Scatter',
    color: '#a3e635',
    blurb: 'Three single blocks in quick, random lanes.',
    build: (rng) => [0, 1, 2].map((i) => ({ mask: blockOne(pick(rng, [0, 1, 2])), dt: i === 0 ? 0 : 0.34 })),
  },
  {
    id: 'zigzag',
    prior: 0.2,
    name: 'Zigzag',
    color: '#facc15',
    blurb: 'The gap flips between two side-by-side lanes.',
    build: (rng) => {
      const [a, b] = pick(rng, [[0, 1], [1, 2], [1, 0], [2, 1]] as const);
      return [a, b, a, b].map((lane, i) => ({ mask: onlyOpen(lane), dt: i === 0 ? 0 : 0.4 }));
    },
  },
  {
    id: 'sweep',
    prior: 0.22,
    name: 'Sweep',
    color: '#fb923c',
    blurb: 'The gap slides across all three lanes.',
    build: (rng) => {
      const lanes = rng() < 0.5 ? [0, 1, 2] : [2, 1, 0];
      return lanes.map((lane, i) => ({ mask: onlyOpen(lane), dt: i === 0 ? 0 : 0.34 }));
    },
  },
  {
    id: 'leap',
    prior: 0.35,
    name: 'Leap',
    color: '#f472b6',
    blurb: 'The gap jumps from one edge to the other: two fast taps.',
    build: (rng) => {
      const [a, b] = rng() < 0.5 ? [0, 2] : [2, 0];
      return [
        { mask: onlyOpen(a), dt: 0 },
        { mask: onlyOpen(b), dt: 0.6 },
      ];
    },
  },
  {
    id: 'tunnel',
    prior: 0.3,
    name: 'Tunnel',
    color: '#a78bfa',
    blurb: 'A long tunnel lulls you, then the exit is in a far lane.',
    build: (rng) => {
      const lane = pick(rng, [0, 1, 2]);
      const exit = lane === 1 ? pick(rng, [0, 2]) : 2 - lane;
      const rows: Row[] = [0, 1, 2, 3].map((i) => ({ mask: onlyOpen(lane), dt: i === 0 ? 0 : 0.2 }));
      rows.push({ mask: onlyOpen(exit), dt: 0.5 });
      return rows;
    },
  },
];

export const PRIORS: Record<string, number> = Object.fromEntries(PATTERNS.map((p) => [p.id, p.prior]));

export const PATTERN_BY_ID = new Map(PATTERNS.map((p) => [p.id, p]));

const openLanes = (mask: Mask) => [0, 1, 2].filter((l) => !(mask & (1 << l)));

/**
 * Lane switches the player may need between two rows, in the worst case:
 * from any open lane of `prev` to the nearest open lane of `next`.
 */
export function worstMoves(prev: Mask, next: Mask): number {
  const to = openLanes(next);
  return Math.max(0, ...openLanes(prev).map((p) => Math.min(...to.map((n) => Math.abs(n - p)))));
}

/** Seconds a person needs to react plus seconds per lane switch. */
export const REACTION = 0.18;
export const PER_MOVE = 0.26;
export const minGap = (prev: Mask, next: Mask) => REACTION + PER_MOVE * worstMoves(prev, next);

/**
 * Apply the tempo (rows come faster later in a run) but never go below the
 * human-reachable gap. This is the fairness rule: the director can pick
 * hard patterns, but it can never build an impossible one.
 */
export function finalize(rows: Row[], tempo: number): Row[] {
  return rows.map((r, i) => {
    if (i === 0) return { ...r };
    return { mask: r.mask, dt: Math.max(r.dt * tempo, minGap(rows[i - 1].mask, r.mask)) };
  });
}

/** Breathing room between patterns. Always above the worst-case minGap. */
export const PATTERN_GAP = 0.85;
