# Pulse Run

**A one-tap lane runner with an AI director that learns where you crash and builds the track around your weak spots.**
It runs fully in the browser: no server, no API key, no tracking.

![Pulse Run: the track on the left, the AI director's live beliefs on the right](docs/screenshot.png)

**Play:** https://ankitbajpai1607.github.io/pulse-run/ · Watch a scripted bot play while the director learns it: https://ankitbajpai1607.github.io/pulse-run/#autoplay

## The game

Your ship runs up a three-lane neon track. Tap the left or right half of the screen (or press ← → / A D) to switch lanes. Walls come in six patterns: **Gate, Scatter, Zigzag, Sweep, Leap** and **Tunnel**. One hit ends the run. Survive as long as you can.

The track is not random. An AI director chooses every pattern, and it tells you which one it picked.

## How the AI works

The director is a **Bayesian multi-armed bandit** ([`src/director.ts`](src/director.ts)).

| Step | What happens |
|---|---|
| Belief | For each pattern it keeps a Beta distribution over "the chance this player crashes on it". It starts from a designer's guess (Gate 6%, Leap 35%, worth 6 rounds of evidence), so a new player gets warm-up patterns first. |
| Learn | Each pass or crash updates the belief. Old evidence fades by 4% per update, so when you master a pattern the director notices. |
| Target | A challenge target climbs from 8% to 38% over about 75 seconds of a run. |
| Choose | Before each pattern it draws one sample from every belief (**Thompson sampling**) and picks the pattern whose sample is closest to the target. Uncertain patterns get explored; well-known ones are used to hit the target. It never picks the same pattern three times in a row. |
| Stay fair | Every gap between rows must allow 0.18 s of reaction plus 0.26 s per lane switch in the worst case ([`src/patterns.ts`](src/patterns.ts)). Rows speed up during a run, but never past that limit. The director can choose hard patterns, but it cannot build an impossible one. |
| Explain | The panel shows each belief (bar = mean, whisker = ±1 standard deviation), the latest Thompson sample (white tick), the target (dashed line), your weak spot and a decision log. |
| Remember | The director's memory sits in `localStorage`. "Reset the director" wipes it. |

### Why a bandit and not a neural net?

The question the director must answer is "how likely is this player to crash on pattern X?" With a handful of observations per pattern, a Beta posterior is the right tool. It is exact, it learns from 2–3 examples, and its uncertainty drives exploration for free. You can also show it honestly on screen.

## Tech stack

- TypeScript (strict), no runtime dependencies
- Canvas 2D rendering at device pixel ratio, sized by `ResizeObserver`
- Vite for dev and build, Vitest for tests
- GitHub Actions → GitHub Pages

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
npm test
npm run build    # static site in dist/
```

## Tests

[`test/ai.test.ts`](test/ai.test.ts) checks that:

- the Beta sampler has the right mean,
- every pattern always leaves a gap and is reachable by a human at any tempo,
- the gap between patterns covers the worst-case lane change,
- the director finds a weak spot and aims at it late in a run,
- it prefers easy patterns early in a run, and gives a brand-new player mostly easy patterns,
- it never repeats a pattern three times in a row,
- old results fade so it notices improvement.

## Project layout

```
src/rng.ts        seeded PRNG, Gamma and Beta samplers
src/patterns.ts   the six patterns, priors and the fairness rule
src/director.ts   the Thompson-sampling director
src/main.ts       game loop, canvas drawing, input, panel, autoplay bot
test/             Vitest suite
```

## License

MIT © Ankit Bajpai
