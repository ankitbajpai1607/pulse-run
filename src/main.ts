import './style.css';
import { Director, type Decision, type DirectorJSON } from './director';
import { LANES, PATTERNS, PATTERN_BY_ID, PATTERN_GAP, PRIORS, finalize, type Row } from './patterns';

// ---------- world constants (logical pixels; the canvas scales to fit) ----------

const W = 360;
const H = 640;
const LANE_W = W / LANES;
const ROW_H = 24;
const PLAYER_Y = 548;
const PLAYER_H = 40;
const START_SPEED = 300;
const MAX_SPEED = 560;
const STORAGE_KEY = 'pulse-run/v1';
/** #autoplay runs a scripted bot (for demos and screenshots). It never saves. */
const AUTOPLAY = location.hash === '#autoplay';

const IDS = PATTERNS.map((p) => p.id);
/** Run time when the autopilot may move again. */
let botReady = 0;

interface Saved {
  director: DirectorJSON;
  best: number;
  runs: number;
}

function load(): { director: Director; best: number; runs: number } {
  try {
    const raw = AUTOPLAY ? null : localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const s = JSON.parse(raw) as Saved;
      return { director: Director.fromJSON(IDS, s.director, PRIORS), best: s.best || 0, runs: s.runs || 0 };
    }
  } catch {
    localStorage.removeItem(STORAGE_KEY);
  }
  return { director: new Director(IDS, Math.random, PRIORS), best: 0, runs: 0 };
}

const saved = load();
let director = saved.director;
let best = saved.best;
let runs = saved.runs;

function save(): void {
  if (AUTOPLAY) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ director: director.toJSON(), best, runs } satisfies Saved));
  } catch {
    // Storage blocked: the game still works, it just forgets on reload.
  }
}

// ---------- game state ----------

interface Instance {
  id: string;
  name: string;
  color: string;
  crashed: boolean;
}

interface LiveRow {
  y: number;
  mask: number;
  inst: Instance;
  last: boolean;
  passed: boolean;
}

interface Queued {
  row: Row;
  inst: Instance;
  last: boolean;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
}

type Mode = 'title' | 'run' | 'dead';

const game = {
  mode: 'title' as Mode,
  t: 0,
  speed: START_SPEED,
  dist: 0,
  lane: 1,
  x: 1,
  rows: [] as LiveRow[],
  queue: [] as Queued[],
  spawnIn: 1,
  callout: null as null | { text: string; color: string; until: number },
  deadAt: 0,
  crashedOn: null as Instance | null,
  sparks: [] as Spark[],
  trail: [] as number[],
};

const stars = Array.from({ length: 46 }, () => ({ x: Math.random() * W, y: Math.random() * H, s: 0.3 + Math.random() * 0.7 }));

const score = () => Math.floor(game.dist / 40);

function startRun(): void {
  if (game.mode === 'dead' && performance.now() - game.deadAt < 450) return;
  Object.assign(game, {
    mode: 'run',
    t: 0,
    speed: START_SPEED,
    dist: 0,
    lane: 1,
    x: 1,
    rows: [],
    queue: [],
    spawnIn: 1,
    callout: null,
    crashedOn: null,
    sparks: [],
    trail: [],
  });
  botReady = 0;
  runs++;
  renderPanel();
}

function move(dir: -1 | 1): void {
  if (game.mode !== 'run') return;
  game.lane = Math.max(0, Math.min(LANES - 1, game.lane + dir));
}

function nextPattern(): void {
  const d = director.pick(game.t);
  const def = PATTERN_BY_ID.get(d.id)!;
  // Rows come a little faster as the run goes on, but never faster than a human can react.
  const tempo = Math.max(0.72, 1 - game.t * 0.0035);
  const rows = finalize(def.build(Math.random), tempo);
  const inst: Instance = { id: def.id, name: def.name, color: def.color, crashed: false };
  game.queue = rows.map((row, i) => ({ row, inst, last: i === rows.length - 1 }));
  game.callout = { text: def.name.toUpperCase(), color: def.color, until: game.t + 1.1 };
  logDecision(d);
  renderPanel();
}

function crash(row: LiveRow): void {
  row.inst.crashed = true;
  director.record(row.inst.id, true);
  game.mode = 'dead';
  game.deadAt = performance.now();
  game.crashedOn = row.inst;
  best = Math.max(best, score());
  const px = game.x * LANE_W + LANE_W / 2;
  for (let i = 0; i < 26; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = 60 + Math.random() * 220;
    game.sparks.push({ x: px, y: PLAYER_Y + 18, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.6 + Math.random() * 0.4, color: i % 2 ? '#22d3ee' : row.inst.color });
  }
  logCrash(row.inst);
  save();
  renderPanel();
}

function update(dt: number): void {
  for (const s of stars) {
    s.y += (game.mode === 'run' ? game.speed : 60) * s.s * dt * 0.5;
    if (s.y > H) {
      s.y -= H;
      s.x = Math.random() * W;
    }
  }
  for (const p of game.sparks) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= 0.96;
    p.vy *= 0.96;
    p.life -= dt;
  }
  game.sparks = game.sparks.filter((p) => p.life > 0);
  if (game.mode !== 'run') return;

  game.t += dt;
  game.speed = Math.min(MAX_SPEED, START_SPEED + game.t * 4);
  game.dist += game.speed * dt;
  game.x += (game.lane - game.x) * Math.min(1, dt * 22);
  game.trail.unshift(game.x);
  if (game.trail.length > 7) game.trail.pop();

  game.spawnIn -= dt;
  while (game.spawnIn <= 0) {
    if (game.queue.length === 0) nextPattern();
    const q = game.queue.shift()!;
    game.rows.push({ y: -ROW_H, mask: q.row.mask, inst: q.inst, last: q.last, passed: false });
    game.spawnIn += game.queue.length ? game.queue[0].row.dt : PATTERN_GAP;
  }

  const lane = Math.round(game.x);
  for (const row of game.rows) {
    row.y += game.speed * dt;
    const overlaps = row.y + ROW_H > PLAYER_Y + 8 && row.y < PLAYER_Y + PLAYER_H - 8;
    if (!row.passed && overlaps && row.mask & (1 << lane)) {
      crash(row);
      return;
    }
    if (!row.passed && row.y > PLAYER_Y + PLAYER_H) {
      row.passed = true;
      if (row.last && !row.inst.crashed) {
        director.record(row.inst.id, false);
        renderPanel();
      }
    }
  }
  game.rows = game.rows.filter((r) => r.y < H + ROW_H);

  if (AUTOPLAY) autopilot();
}

// ---------- autopilot bot (#autoplay) ----------
// It sees only a short way ahead, so it struggles with patterns that need two
// quick moves (Leap, Tunnel exits). Good for showing the director learn.

function autopilot(): void {
  if (game.t < botReady) return;
  const ahead = game.rows.find((r) => !r.passed && r.y > PLAYER_Y - 150 && r.y < PLAYER_Y);
  if (!ahead) return;
  const open = [0, 1, 2].filter((l) => !(ahead.mask & (1 << l)));
  if (open.includes(game.lane)) return;
  const goal = open.reduce((a, b) => (Math.abs(b - game.lane) < Math.abs(a - game.lane) ? b : a));
  move(goal > game.lane ? 1 : -1);
  botReady = game.t + 0.2;
}

// ---------- drawing ----------

const canvas = document.getElementById('game') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;

function fit(): void {
  const r = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
}

function roundRect(x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function text(s: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'center', weight = 800): void {
  ctx.font = `${weight} ${size}px Inter, system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.fillStyle = color;
  ctx.fillText(s, x, y);
}

function drawPlayer(x: number, alpha: number): void {
  const cx = x * LANE_W + LANE_W / 2;
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.moveTo(cx, PLAYER_Y);
  ctx.lineTo(cx + 20, PLAYER_Y + PLAYER_H);
  ctx.lineTo(cx, PLAYER_Y + PLAYER_H - 10);
  ctx.lineTo(cx - 20, PLAYER_Y + PLAYER_H);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
}

function draw(): void {
  const k = canvas.width / W;
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.fillStyle = '#0a0818';
  ctx.fillRect(0, 0, W, H);

  for (const s of stars) {
    ctx.fillStyle = `rgba(200,200,255,${0.15 + s.s * 0.35})`;
    ctx.fillRect(s.x, s.y, 1.5, 2 + s.s * 6);
  }

  ctx.strokeStyle = 'rgba(120,110,220,0.35)';
  ctx.lineWidth = 2;
  ctx.setLineDash([18, 22]);
  ctx.lineDashOffset = -game.dist % 40;
  for (let l = 1; l < LANES; l++) {
    ctx.beginPath();
    ctx.moveTo(l * LANE_W, 0);
    ctx.lineTo(l * LANE_W, H);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  for (const row of game.rows) {
    ctx.fillStyle = row.inst.color;
    ctx.shadowColor = row.inst.color;
    ctx.shadowBlur = 14;
    for (let l = 0; l < LANES; l++) {
      if (!(row.mask & (1 << l))) continue;
      roundRect(l * LANE_W + 10, row.y, LANE_W - 20, ROW_H, 7);
      ctx.fill();
    }
  }
  ctx.shadowBlur = 0;

  if (game.mode !== 'dead') {
    ctx.fillStyle = '#22d3ee';
    game.trail.forEach((x, i) => drawPlayer(x, 0.12 * (1 - i / game.trail.length)));
    ctx.shadowColor = '#22d3ee';
    ctx.shadowBlur = 18;
    drawPlayer(game.x, 1);
    ctx.shadowBlur = 0;
  }

  for (const p of game.sparks) {
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
  }
  ctx.globalAlpha = 1;

  if (game.mode === 'run') {
    text(String(score()), 16, 40, 30, '#ecebff', 'left');
    text(`best ${best}`, W - 16, 34, 13, '#8f8bb8', 'right', 600);
    if (game.callout && game.t < game.callout.until) {
      const a = Math.min(1, (game.callout.until - game.t) / 0.4);
      ctx.globalAlpha = a;
      ctx.fillStyle = 'rgba(10,8,24,0.85)';
      roundRect(W / 2 - 78, 66, 156, 52, 12);
      ctx.fill();
      ctx.strokeStyle = game.callout.color;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      text('DIRECTOR ▸', W / 2, 84, 11, '#8f8bb8', 'center', 700);
      text(game.callout.text, W / 2, 108, 20, game.callout.color);
      ctx.globalAlpha = 1;
    }
  }

  if (game.mode === 'title') {
    ctx.fillStyle = 'rgba(7,6,15,0.7)';
    ctx.fillRect(0, 0, W, H);
    text('PULSE RUN', W / 2, 230, 40, '#22d3ee');
    text('Tap left or right to switch lanes', W / 2, 280, 15, '#ecebff', 'center', 600);
    text('The Director learns where you crash', W / 2, 306, 14, '#8f8bb8', 'center', 500);
    text('and builds the track around it.', W / 2, 326, 14, '#8f8bb8', 'center', 500);
    const pulse = 0.6 + 0.4 * Math.sin(performance.now() / 300);
    ctx.globalAlpha = pulse;
    text('TAP TO START', W / 2, 410, 18, '#f472b6');
    ctx.globalAlpha = 1;
  }

  if (game.mode === 'dead' && game.crashedOn) {
    ctx.fillStyle = 'rgba(7,6,15,0.72)';
    ctx.fillRect(0, 0, W, H);
    text('CRASHED ON', W / 2, 200, 13, '#8f8bb8', 'center', 700);
    text(game.crashedOn.name.toUpperCase(), W / 2, 238, 32, game.crashedOn.color);
    text(String(score()), W / 2, 320, 56, '#ecebff');
    text(score() >= best && score() > 0 ? 'new best!' : `best ${best}`, W / 2, 350, 14, '#8f8bb8', 'center', 600);
    text('The Director took note.', W / 2, 410, 14, '#ecebff', 'center', 500);
    if (performance.now() - game.deadAt > 450) text('TAP TO RUN AGAIN', W / 2, 470, 16, '#f472b6');
  }
}

// ---------- director panel ----------

const $ = (id: string) => document.getElementById(id)!;
const armsEl = $('arms');
const logEl = $('log');
const pct = (v: number) => `${Math.round(v * 100)}%`;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

armsEl.innerHTML = PATTERNS.map(
  (p) => `<li class="arm" data-id="${p.id}" title="${p.blurb}">
    <span class="dot" style="background:${p.color}"></span>
    <span class="name">${p.name}</span>
    <span class="belief"><span class="mean" style="background:${p.color}"></span><span class="whisker"></span><span class="tmark"></span><span class="sample" hidden></span></span>
    <span class="meta"></span>
  </li>`,
).join('');

const logLines: string[] = [];
function pushLog(html: string): void {
  logLines.unshift(`<li>${html}</li>`);
  if (logLines.length > 5) logLines.pop();
  logEl.innerHTML = logLines.join('');
}

function logDecision(d: Decision): void {
  const def = PATTERN_BY_ID.get(d.id)!;
  pushLog(`Picked <b style="color:${def.color}">${def.name}</b>: drew ${pct(d.samples[d.id])}, target ${pct(d.target)}`);
}

function logCrash(inst: Instance): void {
  pushLog(`You crashed on <b style="color:${inst.color}">${inst.name}</b>. Belief now ${pct(director.mean(inst.id))}.`);
}

function renderPanel(): void {
  const target = Director.target(game.mode === 'run' ? game.t : 0);
  $('target-fill').style.width = pct(target);
  $('target-val').textContent = pct(target);
  const last = director.last;
  for (const li of armsEl.children as HTMLCollectionOf<HTMLElement>) {
    const id = li.dataset.id!;
    const m = director.mean(id);
    const sd = director.sd(id);
    (li.querySelector('.mean') as HTMLElement).style.width = pct(m);
    const wh = li.querySelector('.whisker') as HTMLElement;
    wh.style.left = pct(clamp01(m - sd));
    wh.style.width = pct(clamp01(m + sd) - clamp01(m - sd));
    (li.querySelector('.tmark') as HTMLElement).style.left = pct(target);
    const sample = li.querySelector('.sample') as HTMLElement;
    sample.hidden = !last;
    if (last) sample.style.left = pct(last.samples[id]);
    li.querySelector('.meta')!.textContent = `${pct(m)} · ${director.seen(id).toFixed(0)} seen`;
    li.classList.toggle('picked', last?.id === id && game.mode === 'run');
  }
  const weak = director.weakSpot();
  const weakEl = $('weak');
  if (weak) {
    const def = PATTERN_BY_ID.get(weak)!;
    weakEl.textContent = `${def.name} · ${pct(director.mean(weak))}`;
    weakEl.style.color = def.color;
  } else {
    weakEl.textContent = 'Still learning';
    weakEl.style.color = '';
  }
  $('best').textContent = String(best);
  const live = $('live');
  live.textContent = game.mode === 'run' ? `run ${runs} · live` : runs ? `${runs} run${runs === 1 ? '' : 's'}` : 'idle';
  live.classList.toggle('on', game.mode === 'run');
}

// ---------- input ----------

canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (game.mode !== 'run') {
    startRun();
    return;
  }
  const r = canvas.getBoundingClientRect();
  move(e.clientX - r.left < r.width / 2 ? -1 : 1);
});

window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === 'arrowleft' || key === 'a') move(-1);
  else if (key === 'arrowright' || key === 'd') move(1);
  else if ((key === ' ' || key === 'enter') && game.mode !== 'run') startRun();
  else return;
  if (e.target === document.body || e.target === canvas) e.preventDefault();
});

$('reset').addEventListener('click', () => {
  director = new Director(IDS, Math.random, PRIORS);
  best = 0;
  runs = 0;
  localStorage.removeItem(STORAGE_KEY);
  logLines.length = 0;
  logEl.innerHTML = '<li>The Director forgot everything about you.</li>';
  renderPanel();
});

// Re-fit whenever the canvas changes size (layout, rotation, zoom).
new ResizeObserver(fit).observe(canvas);

// ---------- main loop ----------

let lastFrame = performance.now();
let lastPanel = 0;
function frame(now: number): void {
  const dt = Math.min(1 / 30, (now - lastFrame) / 1000);
  lastFrame = now;
  update(dt);
  draw();
  if (game.mode === 'run' && now - lastPanel > 500) {
    lastPanel = now;
    renderPanel();
  }
  if (AUTOPLAY && game.mode !== 'run' && (game.mode === 'title' || now - game.deadAt > 700)) startRun();
  schedule();
}

// Autoplay uses a timer so headless browsers (screenshots) still advance the game.
const schedule = AUTOPLAY ? () => setTimeout(() => frame(performance.now()), 16) : () => requestAnimationFrame(frame);

fit();
renderPanel();
if (runs > 0) pushLog(`Welcome back. The Director remembers ${runs} runs.`);
schedule();
