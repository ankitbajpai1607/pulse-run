import { describe, expect, it } from 'vitest';
import { Director } from '../src/director';
import { PATTERNS, PATTERN_GAP, PRIORS, finalize, minGap, worstMoves } from '../src/patterns';
import { mulberry32, sampleBeta } from '../src/rng';

describe('sampleBeta', () => {
  it('has the right mean', () => {
    const rng = mulberry32(1);
    for (const [a, b] of [
      [1, 1],
      [2, 8],
      [9, 3],
    ]) {
      let sum = 0;
      const n = 20000;
      for (let i = 0; i < n; i++) sum += sampleBeta(a, b, rng);
      expect(sum / n).toBeCloseTo(a / (a + b), 2);
    }
  });
});

describe('fairness', () => {
  it('counts worst-case lane switches', () => {
    expect(worstMoves(0b110, 0b011)).toBe(2); // open lane 0 -> open lane 2
    expect(worstMoves(0b110, 0b101)).toBe(1);
    expect(worstMoves(0b001, 0b100)).toBe(1); // open 1,2 -> open 0,1: worst is 2 -> 1
    expect(worstMoves(0b000, 0b110)).toBe(2);
  });

  it('every pattern leaves a gap and is reachable at any tempo', () => {
    const rng = mulberry32(5);
    for (const p of PATTERNS) {
      for (let k = 0; k < 200; k++) {
        const rows = finalize(p.build(rng), 0.6);
        for (const r of rows) expect(r.mask, p.id).not.toBe(0b111);
        for (let i = 1; i < rows.length; i++) {
          expect(rows[i].dt, p.id).toBeGreaterThanOrEqual(minGap(rows[i - 1].mask, rows[i].mask) - 1e-9);
        }
      }
    }
  });

  it('the gap between patterns covers the worst case', () => {
    expect(PATTERN_GAP).toBeGreaterThanOrEqual(minGap(0b110, 0b011));
  });
});

describe('Director', () => {
  const ids = PATTERNS.map((p) => p.id);

  it('learns a weak spot and aims at it when the target is high', () => {
    const d = new Director(ids, mulberry32(3));
    for (let i = 0; i < 12; i++) {
      for (const id of ids) d.record(id, id === 'leap' ? i % 5 < 2 : i % 12 === 0);
    }
    expect(d.weakSpot()).toBe('leap');
    expect(d.mean('leap')).toBeGreaterThan(0.3);
    // Late in a run the target is ~0.38, close to leap's crash rate,
    // so leap should be chosen far more than its 1/6 share.
    let leaps = 0;
    for (let i = 0; i < 300; i++) if (d.pick(120).id === 'leap') leaps++;
    expect(leaps).toBeGreaterThan(60);
  });

  it('prefers easy patterns early in a run', () => {
    const d = new Director(ids, mulberry32(4));
    for (let i = 0; i < 15; i++) {
      for (const id of ids) d.record(id, id === 'leap' || id === 'tunnel' ? i % 2 === 0 : false);
    }
    let hard = 0;
    for (let i = 0; i < 300; i++) {
      const id = d.pick(0).id;
      if (id === 'leap' || id === 'tunnel') hard++;
    }
    expect(hard).toBeLessThan(30);
  });

  it('never picks the same pattern three times in a row', () => {
    const d = new Director(['a', 'b'], mulberry32(8));
    for (let i = 0; i < 20; i++) d.record('a', false);
    for (let i = 0; i < 20; i++) d.record('b', true);
    const picks = Array.from({ length: 200 }, () => d.pick(0).id);
    for (let i = 2; i < picks.length; i++) {
      expect(picks[i] === picks[i - 1] && picks[i] === picks[i - 2]).toBe(false);
    }
  });

  it('forgets old results so it notices improvement', () => {
    const d = new Director(ids);
    for (let i = 0; i < 10; i++) d.record('zigzag', true);
    const before = d.mean('zigzag');
    for (let i = 0; i < 25; i++) d.record('zigzag', false);
    expect(d.mean('zigzag')).toBeLessThan(before / 2);
  });

  it('a brand-new player gets easy patterns first', () => {
    const d = new Director(ids, mulberry32(11), PRIORS);
    expect(d.mean('gate')).toBeCloseTo(0.06, 5);
    let hard = 0;
    for (let i = 0; i < 300; i++) {
      const id = d.pick(0).id;
      if (id === 'leap' || id === 'tunnel') hard++;
    }
    // Uniform choice would give 2/6 = 33%. The prior keeps it near 15%,
    // with some exploration left so the director can learn.
    expect(hard).toBeLessThan(60);
  });
});
