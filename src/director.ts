import { sampleBeta, type Rng } from './rng';

/** Older results fade, so the director notices when you get better. */
export const DECAY = 0.96;
/** How many rounds the starting guess is worth. */
export const PRIOR_WEIGHT = 6;

export interface ArmStats {
  pass: number;
  fail: number;
}

export interface Decision {
  id: string;
  target: number;
  /** The Thompson sample drawn for every pattern this time. */
  samples: Record<string, number>;
}

export interface DirectorJSON {
  stats: Record<string, ArmStats>;
}

/**
 * The AI director: a Bayesian multi-armed bandit.
 *
 * For each obstacle pattern it keeps a Beta belief about "the chance this
 * player crashes on it". It starts from the designer's guess for the pattern
 * (worth PRIOR_WEIGHT rounds) and every pass or crash moves it. To choose the next pattern it draws
 * one sample from each belief (Thompson sampling) and picks the pattern whose
 * sample is closest to the challenge target. Uncertain patterns get tried
 * now and then; known patterns are used to hit the target difficulty.
 */
export class Director {
  stats: Record<string, ArmStats> = {};
  recent: string[] = [];
  last: Decision | null = null;

  constructor(
    readonly ids: readonly string[],
    private rng: Rng = Math.random,
    /** Designer's guess of the crash chance per pattern. Missing = 50%. */
    private priors: Readonly<Record<string, number>> = {},
  ) {
    for (const id of ids) this.stats[id] = { pass: 0, fail: 0 };
  }

  /** Challenge target: start gentle, climb as the run goes on. */
  static target(runSeconds: number): number {
    return 0.08 + 0.3 * Math.min(1, runSeconds / 75);
  }

  private prior(id: string): number {
    return this.priors[id] ?? 0.5;
  }

  alpha(id: string) {
    return this.stats[id].fail + PRIOR_WEIGHT * this.prior(id);
  }

  beta(id: string) {
    return this.stats[id].pass + PRIOR_WEIGHT * (1 - this.prior(id));
  }

  /** Posterior mean of the crash chance. */
  mean(id: string): number {
    return this.alpha(id) / (this.alpha(id) + this.beta(id));
  }

  /** Posterior standard deviation: how unsure the director is. */
  sd(id: string): number {
    const a = this.alpha(id);
    const b = this.beta(id);
    return Math.sqrt((a * b) / ((a + b) ** 2 * (a + b + 1)));
  }

  seen(id: string): number {
    return this.stats[id].pass + this.stats[id].fail;
  }

  pick(runSeconds: number): Decision {
    const target = Director.target(runSeconds);
    const samples: Record<string, number> = {};
    let best = this.ids[0];
    let bestScore = -Infinity;
    // No pattern three times in a row: keeps the track varied.
    const banned = this.recent.length >= 2 && this.recent.at(-1) === this.recent.at(-2) ? this.recent.at(-1) : null;
    for (const id of this.ids) {
      samples[id] = sampleBeta(this.alpha(id), this.beta(id), this.rng);
      if (id === banned) continue;
      const score = -Math.abs(samples[id] - target);
      if (score > bestScore) {
        bestScore = score;
        best = id;
      }
    }
    this.recent.push(best);
    if (this.recent.length > 8) this.recent.shift();
    this.last = { id: best, target, samples };
    return this.last;
  }

  record(id: string, crashed: boolean): void {
    const s = this.stats[id];
    s.pass *= DECAY;
    s.fail *= DECAY;
    if (crashed) s.fail += 1;
    else s.pass += 1;
  }

  /** The pattern you crash on most, once the director has seen it enough. */
  weakSpot(): string | null {
    let best: string | null = null;
    for (const id of this.ids) {
      // Same rounding as the panel's "n seen", so the two always agree.
      if (Math.round(this.seen(id)) < 2) continue;
      if (best === null || this.mean(id) > this.mean(best)) best = id;
    }
    return best;
  }

  toJSON(): DirectorJSON {
    return { stats: this.stats };
  }

  static fromJSON(ids: readonly string[], j: DirectorJSON, priors: Readonly<Record<string, number>> = {}): Director {
    const d = new Director(ids, Math.random, priors);
    for (const id of ids) {
      const s = j.stats?.[id];
      if (s && Number.isFinite(s.pass) && Number.isFinite(s.fail)) d.stats[id] = { pass: s.pass, fail: s.fail };
    }
    return d;
  }
}
