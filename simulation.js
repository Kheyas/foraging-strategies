"use strict";
// Arena dimensions, inference cohorts, and simulated cost schedules.
const W = 1000,
  H = 600,
  TYPES = ["Fixed rule", "Lookup", "Linear regression", "Neural net", "Adaptive"],
  COLORS = ["#f2c56b", "#6fcee1", "#c4a4fd", "#f48c8a", "#c1ee91"],
  FEES = [0.1, 0.2, 0.42, 0.84],
  SEASON_FEE = 0.1;
const DEFINITIONS = [
  "Predefined scoring.",
  "Remembers similar outcomes.",
  "Learns weighted inputs.",
  "Learns nonlinear patterns.",
  "Switches inference levels.",
];
const clamp = (v, l, h) => Math.max(l, Math.min(h, v)),
  D = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
let seed = 20261230;
function rnd() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}
const rr = (a, b) => a + (b - a) * rnd();
let histories = [],
  nextHistory = 0,
  metric = "mass",
  openDetailsIndex = null,
  agents = [],
  pendingRespawns = [],
  food = [],
  stats = [],
  t = 0,
  mode = 0,
  seasonStart = 0,
  paused = false,
  godMode = false,
  player = null,
  target = null,
  nextSpawn = 0,
  nextStats = 0,
  hot = [
    { x: 250, y: 180 },
    { x: 750, y: 430 },
  ];
const canvas = document.getElementById("arena"),
  ctx = canvas.getContext("2d"),
  ui = (id) => document.getElementById(id);
const START_MASS = 24,
  MAX_AGENT_SPAWN_ATTEMPTS = 24,
  RESPAWN_RETRY_SECONDS = 1;
function make(type, position, state = null, slot = null) {
  const a = {
    type,
    slot,
    x: position.x,
    y: position.y,
    mass: START_MASS,
    heading: rr(0, Math.PI * 2),
    vx: 0,
    vy: 0,
    brain: state?.brain ?? (type === 4 ? 2 : type),
    think: 0,
    tx: 0,
    ty: 0,
    lastEval: t,
    m0: START_MASS,
    food0: 0,
    eaten: 0,
    age: 0,
    models: state?.models ?? newModels(),
    previous: null,
  };
  return a;
}
// A candidate must fit completely outside all live blobs. If no place is found,
// the vacant cohort slot waits without injecting mass or resetting its learned model.
function findAgentSpawnPosition() {
  const spawnRadius = radius({ mass: START_MASS });
  const blockers = agents.concat(player ? [player] : []).map((a) => ({
    x: a.x,
    y: a.y,
    reach: radius(a) + spawnRadius,
  }));
  if (coversArena(blockers)) return null;
  for (let attempt = 0; attempt < MAX_AGENT_SPAWN_ATTEMPTS; attempt++) {
    const position = { x: rr(35, W - 35), y: rr(35, H - 35) };
    if (
      blockers.every(
        (b) => (position.x - b.x) ** 2 + (position.y - b.y) ** 2 >= b.reach ** 2,
      )
    )
      return position;
  }
  return null;
}
function tryPendingRespawns() {
  if (!pendingRespawns.length) return;
  const waiting = [];
  let added = false;
  for (const entry of pendingRespawns) {
    if (t < entry.nextTry) {
      waiting.push(entry);
      continue;
    }
    const position = findAgentSpawnPosition();
    if (!position) {
      entry.nextTry = t + RESPAWN_RETRY_SECONDS;
      waiting.push(entry);
      continue;
    }
    agents.push(make(entry.type, position, entry.state, entry.slot));
    if (entry.respawn) stats[entry.type].respawns++;
    added = true;
  }
  pendingRespawns = waiting;
  // Preserve the original ordering of cohort slots during fixed-step updates.
  if (added) agents.sort((a, b) => a.slot - b.slot);
}
let leadSince = 0,
  lastLead = -1;
const SEASON_LENGTH = 40,
  SEASONS = [
    { name: "Spring", subtitle: "Abundant, uniform nutrition", bg: "#142619" },
    { name: "Summer", subtitle: "Recurring food patches", bg: "#26291a" },
    { name: "Autumn", subtitle: "Nutrition gradient", bg: "#2a2119" },
    { name: "Winter", subtitle: "Color × local climate", bg: "#182433" },
  ];
// Seasonal reward functions share the same world and observations.
function seasonIndex() {
  return mode ? Math.floor(Math.max(0, t - seasonStart) / SEASON_LENGTH) % 4 : 0;
}
const PLANT_RADIUS = 2.4,
  MAX_PLANT_ATTEMPTS = 24;
function pelletCandidate() {
  let x,
    y,
    k = 0;
  const se = seasonIndex();
  if (mode && se === 1 && rnd() < 0.84) {
    let h = hot[Math.floor(rnd() * hot.length)];
    x = clamp(h.x + (rnd() + rnd() - 1) * 125, 13, W - 13);
    y = clamp(h.y + (rnd() + rnd() - 1) * 125, 13, H - 13);
    k = h.x < W / 2 ? 0 : 1;
  } else {
    x = rr(13, W - 13);
    y = rr(13, H - 13);
    k = rnd() < 0.5 ? 0 : 1;
  }
  return { x, y, m: rr(0.8, 2.1), k };
}
// Sample the current season's distribution, but never spawn food beneath a living blob.
function plantSpawnBlockers() {
  return agents.concat(player ? [player] : []).map((a) => ({
    x: a.x,
    y: a.y,
    reach: radius(a) + PLANT_RADIUS,
  }));
}
function coversArena(blockers) {
  return blockers.some(
    (b) =>
      Math.hypot(
        Math.max(Math.abs(b.x), Math.abs(W - b.x)),
        Math.max(Math.abs(b.y), Math.abs(H - b.y)),
      ) <= b.reach,
  );
}
function pellet(blockers = plantSpawnBlockers()) {
  if (coversArena(blockers)) return null;
  for (let attempt = 0; attempt < MAX_PLANT_ATTEMPTS; attempt++) {
    const f = pelletCandidate();
    if (blockers.every((b) => (f.x - b.x) ** 2 + (f.y - b.y) ** 2 >= b.reach ** 2))
      return f;
  }
  // When open space is scarce, skip this spawn rather than retry indefinitely.
  return null;
}
function seedFood(count) {
  const blockers = plantSpawnBlockers(),
    plants = [];
  if (coversArena(blockers)) return plants;
  for (let i = 0; i < count; i++) {
    const f = pellet(blockers);
    if (f) plants.push(f);
  }
  return plants;
}
function nutrition(f) {
  if (!mode) return f.m;
  switch (seasonIndex()) {
    case 0:
      return f.m;
    case 1:
      return f.m * (f.k === 0 ? 1.6 : 0.3);
    case 2:
      return f.m * (0.25 + (2 * f.x) / W);
    case 3:
      return f.m * (f.x >= W / 2 === (f.k === 1) ? 2.45 : -1.25);
    default:
      return f.m;
  }
}
function refreshSeason() {
  let display = mode ? SEASONS[seasonIndex()] : null;
  ui("mode").textContent = mode ? "Return to stable" : "Try seasons";
  ui("seasonbadge").innerHTML = display
    ? display.name +
      " · " +
      Math.ceil(SEASON_LENGTH - ((t - seasonStart) % SEASON_LENGTH)) +
      "s<small>" +
      display.subtitle +
      "</small>"
    : "Stable<small>Uniform nutrition · tiered fees</small>";
}
function reset() {
  clearAbsorptionVisuals();
  resetFieldRendering();
  godMode = false;
  openDetailsIndex = null;
  refreshGodMode();
  seed = 20261230;
  t = 0;
  seasonStart = 0;
  leadSince = 0;
  lastLead = -1;
  nextSpawn = 0;
  nextStats = 0;
  hot = [
    { x: 250, y: 180 },
    { x: 750, y: 430 },
  ];
  stats = TYPES.map(() => ({ food: 0, cost: 0, deaths: 0, respawns: 0, sw: 0 }));
  histories = TYPES.map(() => []);
  nextHistory = 0;
  agents = [];
  pendingRespawns = [];
  player = null;
  target = null;
  for (let i = 0; i < 5; i++)
    for (let j = 0; j < 4; j++)
      pendingRespawns.push({
        type: i,
        slot: i * 4 + j,
        state: null,
        respawn: false,
        nextTry: t,
      });
  tryPendingRespawns();
  food = seedFood(220);
  ui("join").textContent = "Join arena";
  ui("hint").textContent =
    "Watch inference methods compete. Join to steer with mouse or touch.";
  sampleHistory();
  renderStats();
  draw();
}
// Mass affects physical size and movement; overlap is measured by circle intersection.
function radius(a) {
  return 6 + Math.sqrt(Math.max(0, a.mass)) * 1.65;
}
function moveSpeed(m) {
  return 92 / (1 + Math.sqrt(Math.max(0, m)) / 14);
}
const ABSORB_AREA = 0.6,
  MASS_RATIO = 1.1;
function overlapFraction(big, small) {
  const R = radius(big),
    r = radius(small),
    d = D(big, small);
  if (d >= R + r) return 0;
  if (d <= R - r) return 1;
  if (d <= Math.abs(R - r)) return Math.min(1, (R * R) / (r * r));
  const c1 = clamp((d * d + r * r - R * R) / (2 * d * r), -1, 1),
    c2 = clamp((d * d + R * R - r * r) / (2 * d * R), -1, 1);
  const radical = Math.max(0, (-d + r + R) * (d + r - R) * (d - r + R) * (d + r + R));
  return clamp(
    (r * r * Math.acos(c1) + R * R * Math.acos(c2) - 0.5 * Math.sqrt(radical)) /
      (Math.PI * r * r),
    0,
    1,
  );
}
function canAbsorb(big, small) {
  return big.mass >= small.mass * MASS_RATIO && overlapFraction(big, small) >= ABSORB_AREA;
}

function bin(x, y) {
  return clamp(Math.floor((x / W) * 6), 0, 5) + 6 * clamp(Math.floor((y / H) * 4), 0, 3);
}
// Each architecture scores candidates from exactly the same six features.
const PRIOR = [0, 2.1, -3.3, 1.3, -1.7, 0.25, 0, 0, 0, 0, 0, 0];
const DOT = (w, x) => w.reduce((s, v, i) => s + v * x[i], 0);
// Every agent retains all model states for online learning and adaptive model selection.
function newModels() {
  return {
    table: Object.create(null),
    w: PRIOR.slice(),
    h: Array.from({ length: 6 }, () =>
      Array.from({ length: PRIOR.length }, () => rr(-0.45, 0.45)),
    ),
    out: Array.from({ length: 6 }, () => rr(-0.1, 0.1)),
    bias: 0,
  };
}
function key(x) {
  return [
    x[1] > 0.3 ? 1 : 0,
    x[2] > 0.2 ? 1 : 0,
    x[3] > 0.3 ? 1 : 0,
    x[4] > 0.3 ? 1 : 0,
    x[6] > 0.5 ? 1 : 0,
    Math.min(2, Math.floor(x[7] * 3)),
    x[8],
    x[9],
    x[10],
    x[11],
  ].join("");
}
function predict(m, kind, x) {
  let prior = DOT(PRIOR, x);
  if (kind === 0) return prior;
  if (kind === 1) {
    const cell = m.table[key(x)];
    return cell ? 0.65 * cell.mean + 0.35 * prior : prior;
  }
  if (kind === 2) return DOT(m.w, x);
  return (
    prior +
    m.bias +
    DOT(
      m.out,
      m.h.map((w) => Math.tanh(DOT(w, x))),
    )
  );
}
function learn(m, kind, x, y) {
  if (kind === 1) {
    let k = key(x),
      q = (m.table[k] ??= { mean: DOT(PRIOR, x), n: 0 });
    q.mean += (y - q.mean) / Math.min(++q.n + 2, 18);
  } else if (kind === 2) {
    let e = clamp(y - DOT(m.w, x), -5, 5);
    m.w = m.w.map((v, i) => clamp(v + 0.035 * e * x[i], -10, 10));
  } else if (kind === 3) {
    let h = m.h.map((w) => Math.tanh(DOT(w, x))),
      e = clamp(y - predict(m, kind, x), -5, 5),
      out = m.out.slice();
    m.bias = clamp(m.bias + 0.018 * e, -5, 5);
    for (let i = 0; i < 6; i++) {
      m.out[i] = clamp(m.out[i] + 0.024 * e * h[i], -6, 6);
      for (let j = 0; j < x.length; j++)
        m.h[i][j] = clamp(m.h[i][j] + 0.012 * e * out[i] * (1 - h[i] * h[i]) * x[j], -5, 5);
    }
  }
}
// Score the same eight candidate directions with identical observations for every model.
function decide(a) {
  const vis = 160,
    near = food.filter((f) => D(a, f) < vis),
    others = agents.concat(player ? [player] : []).filter((b) => b !== a && D(a, b) < vis);
  if (a.previous) {
    let y = clamp(a.mass - a.previous.mass, -6, 8);
    learn(a.models, a.previous.kind, a.previous.x, y);
  }
  let candidates = [];
  for (let i = 0; i < 8; i++) {
    let theta = (i * Math.PI) / 4,
      dx = Math.cos(theta),
      dy = Math.sin(theta),
      x = a.x + dx * 42,
      y = a.y + dy * 42,
      nearFood = 0,
      blueFood = 0,
      danger = 0,
      prey = 0;
    for (const f of near) {
      let d = Math.hypot(f.x - x, f.y - y);
      let visible = (Math.max(0, 1 - d / 100) * f.m) / 5;
      nearFood += visible;
      if (f.k === 1) blueFood += visible;
    }
    for (const b of others) {
      let closeness = Math.max(0, 1 - Math.hypot(b.x - x, b.y - y) / 110);
      if (b.mass >= a.mass * MASS_RATIO) danger = Math.max(danger, closeness);
      else if (a.mass >= b.mass * MASS_RATIO) prey = Math.max(prey, closeness);
    }
    let wall = 1 - clamp(Math.min(x, W - x, y, H - y) / 65, 0, 1);
    const features = [
      1,
      clamp(nearFood, 0, 1),
      danger,
      prey,
      wall,
      (1 + Math.cos(theta - a.heading)) / 2,
      nearFood > 0 ? blueFood / nearFood : 0.5,
      clamp(x / W, 0, 1),
      mode && seasonIndex() === 0 ? 1 : 0,
      mode && seasonIndex() === 1 ? 1 : 0,
      mode && seasonIndex() === 2 ? 1 : 0,
      mode && seasonIndex() === 3 ? 1 : 0,
    ];
    candidates.push({ theta, x: features, score: predict(a.models, a.brain, features) });
  }
  let choice =
    rnd() < 0.08
      ? candidates[Math.floor(rnd() * 8)]
      : candidates.reduce((b, c) => (c.score > b.score ? c : b));
  a.heading = choice.theta;
  a.previous = { kind: a.brain, x: choice.x, mass: a.mass };
}
// Advance fixed-step physics, nutrition, model feedback, and respawn accounting.
function step(dt) {
  let prevSeason = seasonIndex();
  t += dt;
  if (mode && seasonIndex() !== prevSeason) {
    food = seedFood(220);
    for (const a of agents) {
      a.think = 0;
      a.previous = null;
    }
    refreshSeason();
  }
  nextSpawn += dt * 24;
  while (nextSpawn >= 1) {
    if (food.length < 270) {
      const f = pellet();
      if (f) food.push(f);
    }
    nextSpawn--;
  }
  const all = agents.concat(player ? [player] : []);
  for (const a of all) {
    a.age += dt;
    if (a.type !== 5) {
      let s = stats[a.type];
      let fee = inferenceFee(a.brain) * dt;
      s.cost += fee;
      a.mass -= fee;
      if (a.type === 4 && t - a.lastEval >= 9) {
        const gain = a.mass - a.m0;
        let previous = a.brain;
        if (gain < 1.2 && a.brain < 3) a.brain++;
        else if (gain > 9 && a.brain > 0) a.brain--;
        if (previous !== a.brain) s.sw++;
        a.m0 = a.mass;
        a.lastEval = t;
      }
      a.think -= dt;
      if (a.think <= 0) {
        decide(a);
        a.think = brainInterval(a.brain);
      }
    } else if (target) {
      const dis = D(a, target);
      if (dis > 8) a.heading = Math.atan2(target.y - a.y, target.x - a.x);
    }
    let speed = moveSpeed(a.mass);
    if (a === player && (!target || D(a, target) < 8)) speed = 0;
    a.mass -= 0.16 * dt + (godMode ? 0 : sizeUpkeep(a.mass) * dt);
    const r = radius(a);
    a.vx += (Math.cos(a.heading) * speed - a.vx) * Math.min(1, dt * 9);
    a.vy += (Math.sin(a.heading) * speed - a.vy) * Math.min(1, dt * 9);
    a.x = clamp(a.x + a.vx * dt, r, W - r);
    a.y = clamp(a.y + a.vy * dt, r, H - r);
    if (a.x <= r + 0.1 || a.x >= W - r - 0.1 || a.y <= r + 0.1 || a.y >= H - r - 0.1) {
      if (a.type !== 5) {
        a.think = 0;
      }
    }
    for (let i = food.length - 1; i >= 0; i--)
      if (D(a, food[i]) < r + 2) {
        const f = food.splice(i, 1)[0];
        a.mass += nutrition(f);
        a.eaten++;
        if (a.type !== 5) {
          stats[a.type].food++;
        }
      }
  }
  const dead = new Set();
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) {
      let a = all[i],
        b = all[j];
      if (dead.has(a) || dead.has(b)) continue;
      let big = a.mass > b.mass ? a : b,
        small = big === a ? b : a;
      if (canAbsorb(big, small)) {
        recordAbsorption(big, small);
        big.mass += small.mass * 0.65;
        dead.add(small);
      }
    }
  for (const a of all) if (a.mass <= 6) dead.add(a);
  for (const a of dead) {
    if (a === player) {
      player = null;
      target = null;
      ui("join").textContent = "Rejoin arena";
      ui("hint").textContent = "You were absorbed. Rejoin whenever you want.";
    } else {
      stats[a.type].deaths++;
      if (a.previous) learn(a.models, a.previous.kind, a.previous.x, -6);
      pendingRespawns.push({
        type: a.type,
        slot: a.slot,
        state: { models: a.models, brain: a.brain },
        respawn: true,
        nextTry: t,
      });
    }
  }
  if (dead.size) agents = agents.filter((a) => !dead.has(a));
  tryPendingRespawns();
}
function refreshGodMode() {
  ui("godmode").setAttribute("aria-pressed", String(godMode));
}
// Universal size-dependent upkeep, independent of inference cost and season.
function sizeUpkeep(mass) {
  return 0.00003 * Math.pow(Math.max(0, mass), 1.5);
}
function inferenceFee(brain) {
  return mode ? SEASON_FEE : FEES[brain];
}
function brainInterval(b) {
  return 0.55;
}
// Absorption visuals use render-clock milliseconds only. They are never part of physics.
const ABSORPTION_DURATION_MS = 240,
  GROWTH_DURATION_MS = 180,
  MAX_ABSORPTION_GHOSTS = 32,
  MAX_FIELD_PIXELS = 48000,
  MAX_FIELD_CHECKS = 160000,
  MIN_FIELD_SCALE = 0.05,
  FIELD_RECOVERY_SCALE = 0.12,
  FIELD_TRANSITION_MS = 200,
  FIELD_RECOVERY_MS = 450;
let visualClock = 0,
  absorptionGhosts = [],
  growthVisuals = new WeakMap(),
  fieldCanvas = null,
  fieldContext = null,
  fieldImage = null,
  contourSamples = null,
  renderOverrun = false,
  overloadUntil = 0,
  visualLinks = new WeakMap(),
  fieldCache = new Map(),
  fieldBudgetBlocked = false,
  fieldFadeStart = 0,
  fieldRecoverySince = null,
  fieldRestoredAt = -Infinity;
function clearAbsorptionVisuals() {
  absorptionGhosts = [];
  growthVisuals = new WeakMap();
}
function blobColor(a) {
  return a.type === 5 ? "#fff" : COLORS[a.type];
}
function easeOut(t) {
  return 1 - (1 - t) ** 3;
}
function displayedRadius(a) {
  const growth = growthVisuals.get(a),
    actual = radius(a);
  if (!growth) return actual;
  const progress = clamp((visualClock - growth.start) / GROWTH_DURATION_MS, 0, 1);
  if (progress >= 1) {
    growthVisuals.delete(a);
    return actual;
  }
  return growth.from + (actual - growth.from) * easeOut(progress);
}
function recordAbsorption(eater, victim) {
  // Capture the victim before its removal and the eater before its mass changes.
  if (simpleRendering() || fieldBudgetBlocked) return;
  const from = displayedRadius(eater);
  growthVisuals.set(eater, { from, start: visualClock });
  if (absorptionGhosts.length >= MAX_ABSORPTION_GHOSTS) absorptionGhosts.shift();
  absorptionGhosts.push({
    dx: victim.x - eater.x,
    dy: victim.y - eater.y,
    r: displayedRadius(victim),
    color: blobColor(victim),
    eater,
    start: visualClock,
  });
}
// Connected eligible blobs are rendered as one local metaball color field, not
// overlapping bridge polygons. The compact influence kernel is exactly 1 at
// a blob's visible radius and vanishes at its invisible outer radius.
function visualInfluence(r) {
  return r + Math.min(20, Math.max(5, r * 0.34));
}
function fieldReach(a, b) {
  const big = Math.max(a.r, b.r),
    small = Math.min(a.r, b.r),
    defaultGap = visualInfluence(a.r) + visualInfluence(b.r) - a.r - b.r;
  return a.r + b.r + (big / small > 3.5 ? Math.min(defaultGap, small * 0.65) : defaultGap);
}
function fieldsOverlap(a, b, held = false) {
  const reach = fieldReach(a, b),
    small = Math.min(a.r, b.r);
  return D(a, b) < reach + (held ? Math.min(5, Math.max(2, small * 0.15)) : 0);
}
// Enter at the ordinary limits, leave only beyond a small hysteresis margin.
function comparableVisualRadii(a, b, held = false) {
  const big = Math.max(a.r, b.r),
    small = Math.min(a.r, b.r);
  return small > 0 && big <= H * (held ? 0.42 : 0.4) && big / small <= (held ? 7.5 : 7);
}
function eligibleMetaballPair(a, b, held = false) {
  return (
    comparableVisualRadii(a, b, held) &&
    Math.max(a.agent.mass, b.agent.mass) >=
      Math.min(a.agent.mass, b.agent.mass) * (held ? 1.07 : MASS_RATIO)
  );
}
function linkStrength(a, b) {
  let links = visualLinks.get(a.agent);
  if (!links) {
    links = new WeakMap();
    visualLinks.set(a.agent, links);
  }
  let state = links.get(b.agent);
  if (!state) {
    state = { target: false, strength: 0, last: visualClock };
    links.set(b.agent, state);
  }
  const elapsed = Math.max(0, Math.min(FIELD_TRANSITION_MS, visualClock - state.last));
  state.last = visualClock;
  // Once linked, overlapping reasonable bodies do not lose their blend merely
  // because mass ordering or the eligibility ratio changes during contact.
  const touching = D(a, b) <= radius(a.agent) + radius(b.agent);
  const heldContact =
    (state.target || state.strength > 0) && touching && comparableVisualRadii(a, b, true);
  const active =
    heldContact ||
    (eligibleMetaballPair(a, b, state.target) &&
      (touching || fieldsOverlap(a, b, state.target)));
  state.target = active;
  state.strength = clamp(
    state.strength +
      ((active ? 1 : -1) * elapsed) / (active && touching ? 110 : FIELD_TRANSITION_MS),
    0,
    1,
  );
  // Already-separated shapes have no visible neck, so do not allocate a huge ROI.
  if (D(a, b) > fieldReach(a, b) + Math.max(12, Math.min(a.r, b.r) * 0.8))
    state.strength = 0;
  return state.strength;
}
function resetFieldRendering() {
  visualLinks = new WeakMap();
  fieldCache.clear();
  fieldBudgetBlocked = false;
  fieldRecoverySince = null;
  fieldRestoredAt = -Infinity;
  overloadUntil = 0;
}
function simpleRendering() {
  return (
    (Number.isFinite(deviceLimit) && speed >= deviceLimit) ||
    (speed >= 8 && (renderOverrun || visualClock < overloadUntil))
  );
}
function circleVisual(a) {
  ctx.globalAlpha = 1;
  ctx.fillStyle = a.color;
  ctx.beginPath();
  ctx.arc(a.x, a.y, a.r, 0, Math.PI * 2);
  ctx.fill();
}
function colorChannels(color) {
  const hex = color.slice(1);
  return hex.length === 3
    ? Array.from(hex, (s) => parseInt(s + s, 16))
    : [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
      ];
}
function fieldNodes(group) {
  return group.map((a) => {
    const reach = visualInfluence(a.r);
    return {
      ...a,
      reach,
      reach2: reach * reach,
      margin: reach - a.r,
      rgb: colorChannels(a.color),
      weight: a.alpha ?? 1,
    };
  });
}
function evaluateField(nodes, x, y, extendColor = false) {
  let sum = 0,
    red = 0,
    green = 0,
    blue = 0,
    nearest = null,
    nearestDistance = Infinity;
  for (const a of nodes) {
    const d2 = (x - a.x) ** 2 + (y - a.y) ** 2;
    if (extendColor && d2 < nearestDistance) {
      nearestDistance = d2;
      nearest = a.rgb;
    }
    if (d2 >= a.reach2) continue;
    const f = ((a.reach - Math.sqrt(d2)) / a.margin) ** 2 * a.weight;
    sum += f;
    red += a.rgb[0] * f;
    green += a.rgb[1] * f;
    blue += a.rgb[2] * f;
  }
  return sum > 0
    ? { sum, red: red / sum, green: green / sum, blue: blue / sum }
    : { sum: 0, red: nearest?.[0] ?? 0, green: nearest?.[1] ?? 0, blue: nearest?.[2] ?? 0 };
}
// A low-resolution color field is cheap, but scaling its alpha creates blocky
// edges. Interpolate the threshold contour with marching squares, then clip
// the color texture against a full-resolution, rounded vector silhouette.
function fieldContour(samples, w, h, left, top, px, py) {
  if (typeof Path2D !== "function") return null;
  const vertices = new Map(),
    edges = new Map(),
    value = (x, y) => (x >= 0 && x < w && y >= 0 && y < h ? samples[y * w + x] : 0);
  function crossing(x1, y1, x2, y2, v1, v2) {
    const key =
      x1 === x2 ? "v" + x1 + "," + Math.min(y1, y2) : "h" + Math.min(x1, x2) + "," + y1;
    if (!vertices.has(key)) {
      const f = clamp((1 - v1) / (v2 - v1), 0, 1);
      vertices.set(key, {
        x: left + (x1 + 0.5 + (x2 - x1) * f) * px,
        y: top + (y1 + 0.5 + (y2 - y1) * f) * py,
      });
    }
    return key;
  }
  function connect(a, b) {
    if (!edges.has(a)) edges.set(a, []);
    if (!edges.has(b)) edges.set(b, []);
    edges.get(a).push(b);
    edges.get(b).push(a);
  }
  // Padded zero samples close loops that touch the clipped canvas boundary.
  for (let y = -1; y < h; y++)
    for (let x = -1; x < w; x++) {
      const tl = value(x, y),
        tr = value(x + 1, y),
        br = value(x + 1, y + 1),
        bl = value(x, y + 1),
        inside = [tl >= 1, tr >= 1, br >= 1, bl >= 1];
      const keys = [];
      if (inside[0] !== inside[1]) keys.push(crossing(x, y, x + 1, y, tl, tr));
      if (inside[1] !== inside[2]) keys.push(crossing(x + 1, y, x + 1, y + 1, tr, br));
      if (inside[2] !== inside[3]) keys.push(crossing(x, y + 1, x + 1, y + 1, bl, br));
      if (inside[3] !== inside[0]) keys.push(crossing(x, y, x, y + 1, tl, bl));
      if (keys.length === 2) connect(keys[0], keys[1]);
      else if (keys.length === 4) {
        const center = (tl + tr + br + bl) / 4 >= 1;
        if (inside[0] === center) {
          connect(keys[0], keys[1]);
          connect(keys[2], keys[3]);
        } else {
          connect(keys[0], keys[3]);
          connect(keys[1], keys[2]);
        }
      }
    }
  const path = new Path2D(),
    visited = new Set();
  let loops = 0;
  for (const start of edges.keys()) {
    if (visited.has(start)) continue;
    const loop = [];
    let current = start,
      previous = null;
    while (current !== undefined && !visited.has(current)) {
      visited.add(current);
      loop.push(vertices.get(current));
      const next = edges.get(current)?.find((k) => k !== previous);
      previous = current;
      current = next;
    }
    if (current !== start || loop.length < 3) continue;
    const last = loop.at(-1),
      first = loop[0];
    path.moveTo((last.x + first.x) / 2, (last.y + first.y) / 2);
    for (let i = 0; i < loop.length; i++) {
      const p = loop[i],
        next = loop[(i + 1) % loop.length];
      path.quadraticCurveTo(p.x, p.y, (p.x + next.x) / 2, (p.y + next.y) / 2);
    }
    path.closePath();
    loops++;
  }
  return loops ? path : null;
}
function fieldBounds(group) {
  const nodes = fieldNodes(group),
    left = Math.max(0, Math.floor(Math.min(...nodes.map((a) => a.x - a.reach)))),
    top = Math.max(0, Math.floor(Math.min(...nodes.map((a) => a.y - a.reach))));
  const right = Math.min(W, Math.ceil(Math.max(...nodes.map((a) => a.x + a.reach)))),
    bottom = Math.min(H, Math.ceil(Math.max(...nodes.map((a) => a.y + a.reach))));
  const width = Math.max(0, right - left),
    height = Math.max(0, bottom - top);
  return { nodes, left, top, width, height, area: width * height };
}
function planFieldRendering(groups) {
  const plans = groups
    .filter((g) => g.length > 1 && g.blendAlpha > 0)
    .map((group) => ({ group, ...fieldBounds(group) }));
  const area = plans.reduce((sum, p) => sum + p.area, 0),
    checks = plans.reduce((sum, p) => sum + p.area * p.nodes.length, 0);
  const scale = Math.min(
    1,
    Math.sqrt(MAX_FIELD_PIXELS / Math.max(1, area)),
    Math.sqrt(MAX_FIELD_CHECKS / Math.max(1, checks)),
  );
  return { plans, scale };
}
function cacheField(plan, w, h, nextCache, opacity, contour) {
  const live = plan.group.filter((a) => a.agent);
  if (!live.length) return;
  const key = live.map((a) => (a.agent.type === 5 ? "player" : a.agent.slot)).join(",");
  let entry = fieldCache.get(key);
  if (!entry) {
    const canvas = document.createElement("canvas");
    entry = { canvas, context: canvas.getContext("2d") };
  }
  if (!entry.context) return;
  if (entry.canvas.width !== w || entry.canvas.height !== h) {
    entry.canvas.width = w;
    entry.canvas.height = h;
  }
  entry.context.clearRect(0, 0, w, h);
  entry.context.drawImage(fieldCanvas, 0, 0);
  Object.assign(entry, {
    left: plan.left,
    top: plan.top,
    width: plan.width,
    height: plan.height,
    opacity,
    contour,
    members: live.map((a) => a.agent),
    cx: live.reduce((s, a) => s + a.x, 0) / live.length,
    cy: live.reduce((s, a) => s + a.y, 0) / live.length,
  });
  nextCache.set(key, entry);
}
function drawCachedFields(live) {
  const opacity = 1 - clamp((visualClock - fieldFadeStart) / FIELD_TRANSITION_MS, 0, 1);
  if (opacity <= 0) {
    fieldCache.clear();
    return;
  }
  const living = new Set(live.map((a) => a.agent));
  for (const entry of fieldCache.values()) {
    if (!entry.members.every((a) => living.has(a))) continue;
    const cx = entry.members.reduce((s, a) => s + a.x, 0) / entry.members.length,
      cy = entry.members.reduce((s, a) => s + a.y, 0) / entry.members.length;
    ctx.globalAlpha = opacity * entry.opacity;
    if (entry.contour) {
      ctx.save();
      ctx.translate(cx - entry.cx, cy - entry.cy);
      ctx.clip(entry.contour, "evenodd");
      ctx.drawImage(entry.canvas, entry.left, entry.top, entry.width, entry.height);
      ctx.restore();
    } else
      ctx.drawImage(
        entry.canvas,
        entry.left + cx - entry.cx,
        entry.top + cy - entry.cy,
        entry.width,
        entry.height,
      );
  }
  ctx.globalAlpha = 1;
}
function drawFieldGroup(plan, budget, scale, opacity, nextCache) {
  const { nodes, left, top, width, height } = plan;
  if (width <= 0 || height <= 0) return true;
  const w = Math.max(1, Math.floor(width * scale)),
    h = Math.max(1, Math.floor(height * scale)),
    pixels = w * h;
  if (pixels > budget.pixels || pixels * nodes.length > budget.checks) return false;
  if (!fieldCanvas) {
    if (typeof document.createElement !== "function") return false;
    fieldCanvas = document.createElement("canvas");
    fieldContext = fieldCanvas.getContext("2d");
    if (!fieldContext) {
      fieldCanvas = null;
      return false;
    }
  }
  if (fieldCanvas.width !== w || fieldCanvas.height !== h || !fieldImage) {
    fieldCanvas.width = w;
    fieldCanvas.height = h;
    fieldImage = fieldContext.createImageData(w, h);
  }
  budget.pixels -= pixels;
  budget.checks -= pixels * nodes.length;
  const data = fieldImage.data,
    px = width / w,
    py = height / h,
    minMargin = Math.min(...nodes.map((a) => a.margin)),
    edge = Math.max(0.06, Math.min(0.35, (Math.max(px, py) * 0.85) / minMargin));
  const vectorEdge = Math.max(px, py) > 1.5 && typeof Path2D === "function";
  if (vectorEdge && (!contourSamples || contourSamples.length < pixels))
    contourSamples = new Float32Array(pixels);
  for (let j = 0, k = 0; j < h; j++)
    for (let i = 0; i < w; i++, k += 4) {
      const { sum, red, green, blue } = evaluateField(
        nodes,
        left + (i + 0.5) * px,
        top + (j + 0.5) * py,
        vectorEdge,
      );
      if (vectorEdge) contourSamples[k / 4] = sum;
      // Crisp, subpixel anti-aliased exterior edge; color is one weighted mixture, so
      // three-way intersections cannot overpaint one another or leave inner seams.
      const alpha = clamp((sum - 1) / edge + 0.5, 0, 1);
      data[k] = red;
      data[k + 1] = green;
      data[k + 2] = blue;
      data[k + 3] = 255 * alpha;
    }
  const contour = vectorEdge ? fieldContour(contourSamples, w, h, left, top, px, py) : null;
  if (contour) for (let k = 3; k < data.length; k += 4) data[k] = 255;
  fieldContext.putImageData(fieldImage, 0, 0);
  ctx.globalAlpha = opacity;
  if (contour) {
    ctx.save();
    ctx.clip(contour, "evenodd");
    ctx.drawImage(fieldCanvas, left, top, width, height);
    ctx.restore();
  } else ctx.drawImage(fieldCanvas, left, top, width, height);
  ctx.globalAlpha = 1;
  cacheField(plan, w, h, nextCache, opacity, contour);
  return true;
}
function visualComponents(live, ghosts) {
  const nodes = live.concat(ghosts),
    parent = nodes.map((_, i) => i),
    byAgent = new Map(live.map((a, i) => [a.agent, i]));
  function root(i) {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }
  const links = [];
  function join(i, j, strength) {
    const a = root(i),
      b = root(j);
    if (a !== b) parent[b] = a;
    links.push({ i, strength });
  }
  for (let i = 0; i < live.length; i++)
    for (let j = i + 1; j < live.length; j++) {
      const strength = linkStrength(live[i], live[j]);
      if (strength > 0) join(i, j, strength);
    }
  for (let i = 0; i < ghosts.length; i++) {
    const j = byAgent.get(ghosts[i].eater);
    if (j !== undefined && comparableVisualRadii(live[j], ghosts[i]))
      join(j, live.length + i, 1);
  }
  const groups = new Map();
  for (let i = 0; i < nodes.length; i++) {
    const r = root(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(nodes[i]);
  }
  for (const group of groups.values()) group.blendAlpha = 0;
  for (const link of links) {
    const group = groups.get(root(link.i));
    group.blendAlpha = Math.max(group.blendAlpha, link.strength);
  }
  return [...groups.values()];
}
// During absorption growth the visual radius can briefly lag the true radius.
// Keep genuinely touching eligible pairs visually in contact without changing physics.
function stabilizeContactVisuals(live) {
  for (let i = 0; i < live.length; i++)
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i],
        b = live[j];
      if (!eligibleMetaballPair(a, b, true)) continue;
      const distance = D(a, b),
        ra = radius(a.agent),
        rb = radius(b.agent);
      if (distance > ra + rb) continue;
      let missing = distance - a.r - b.r;
      if (missing <= 0) continue;
      const growA = Math.min(missing, Math.max(0, ra - a.r));
      a.r += growA;
      missing -= growA;
      b.r += Math.min(missing, Math.max(0, rb - b.r));
    }
}
function drawBlobVisuals() {
  const simple = simpleRendering();
  const live = agents.concat(player ? [player] : []).map((agent) => ({
    agent,
    x: agent.x,
    y: agent.y,
    r: simple || fieldBudgetBlocked ? radius(agent) : displayedRadius(agent),
    color: blobColor(agent),
  }));
  // At the learned device ceiling (or an overrun at high speed), use plain
  // circles automatically. Resuming slower speed restores the visual field.
  if (simple) {
    clearAbsorptionVisuals();
    visualLinks = new WeakMap();
    fieldCache.clear();
    for (const a of live) circleVisual(a);
    return live;
  }
  stabilizeContactVisuals(live);
  const byAgent = new Map(live.map((a) => [a.agent, a])),
    ghosts = [];
  absorptionGhosts = absorptionGhosts.filter(
    (g) => visualClock - g.start < ABSORPTION_DURATION_MS,
  );
  for (const g of absorptionGhosts) {
    const eater = byAgent.get(g.eater);
    if (!eater) continue;
    const progress = clamp((visualClock - g.start) / ABSORPTION_DURATION_MS, 0, 1);
    const r = g.r * (1 - easeOut(progress));
    if (r > 0.1)
      ghosts.push({
        x: eater.x + g.dx,
        y: eater.y + g.dy,
        r,
        color: g.color,
        alpha: 1 - progress,
        eater: g.eater,
      });
  }
  let groups = visualComponents(live, ghosts),
    plan = planFieldRendering(groups);
  // Optional fading victims are the first visual work to give up. Keep live
  // touching components together at reduced resolution instead of dropping them.
  if (ghosts.length && plan.scale < MIN_FIELD_SCALE) {
    groups = visualComponents(live, []);
    plan = planFieldRendering(groups);
  }
  if (!fieldBudgetBlocked && plan.scale < MIN_FIELD_SCALE) {
    fieldBudgetBlocked = true;
    fieldFadeStart = visualClock;
    fieldRecoverySince = null;
  }
  if (fieldBudgetBlocked) {
    if (plan.scale >= FIELD_RECOVERY_SCALE) {
      if (fieldRecoverySince === null) fieldRecoverySince = visualClock;
      if (visualClock - fieldRecoverySince >= FIELD_RECOVERY_MS) {
        fieldBudgetBlocked = false;
        fieldRecoverySince = null;
        fieldRestoredAt = visualClock;
      }
    } else fieldRecoverySince = null;
    if (fieldBudgetBlocked) {
      clearAbsorptionVisuals();
      for (const a of live) circleVisual(a);
      drawCachedFields(live);
      return live;
    }
  }
  const scale = Math.max(MIN_FIELD_SCALE, Math.floor(plan.scale * 100) / 100),
    budget = { pixels: MAX_FIELD_PIXELS, checks: MAX_FIELD_CHECKS },
    nextCache = new Map(),
    restoration = clamp((visualClock - fieldRestoredAt) / FIELD_TRANSITION_MS, 0, 1);
  const byGroup = new Map(plan.plans.map((p) => [p.group, p]));
  for (const group of groups) {
    const p = byGroup.get(group),
      opacity = group.blendAlpha * restoration;
    if (!p || opacity < 0.999) for (const a of group) if (a.agent) circleVisual(a);
    if (p && opacity > 0 && !drawFieldGroup(p, budget, scale, opacity, nextCache)) {
      if (opacity >= 0.999) for (const a of group) if (a.agent) circleVisual(a);
      fieldBudgetBlocked = true;
      fieldFadeStart = visualClock;
      fieldRecoverySince = null;
    }
  }
  if (!fieldBudgetBlocked) fieldCache = nextCache;
  return live;
}
function draw() {
  ctx.fillStyle = mode ? SEASONS[seasonIndex()].bg : "#132119";
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "#203427";
  ctx.lineWidth = 1;
  for (let i = 0; i < W; i += 40) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, H);
    ctx.stroke();
  }
  for (let i = 0; i < H; i += 40) {
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(W, i);
    ctx.stroke();
  }
  if (mode && seasonIndex() === 1)
    for (const h of hot) {
      let g = ctx.createRadialGradient(h.x, h.y, 0, h.x, h.y, 140);
      g.addColorStop(0, "#506c272c");
      g.addColorStop(1, "#506c2700");
      ctx.fillStyle = g;
      ctx.fillRect(h.x - 140, h.y - 140, 280, 280);
    }
  if (mode && seasonIndex() >= 2) {
    let gradient = ctx.createLinearGradient(0, 0, W, 0);
    gradient.addColorStop(0, "#2a638c30");
    gradient.addColorStop(1, "#be6d382e");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, W, H);
  }
  for (const f of food) {
    ctx.fillStyle = mode ? (f.k === 1 ? "#77c5e0" : "#e4be71") : "#86c576";
    ctx.beginPath();
    ctx.arc(f.x, f.y, PLANT_RADIUS, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const visual of drawBlobVisuals()) {
    const a = visual.agent;
    ctx.fillStyle = "#142019";
    ctx.font = "bold 11px system-ui";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(
      a.type === 5
        ? "YOU"
        : a.type === 4
          ? "A" + ["R", "T", "L", "N"][a.brain]
          : ["R", "T", "L", "N"][a.brain],
      a.x,
      a.y,
    );
  }
}
// Normalize to four cohort slots, counting temporarily vacant slots as zero mass.
function groupMass(i) {
  return agents.filter((a) => a.type === i).reduce((s, a) => s + a.mass, 0) / 4;
}
const RATE_WINDOW_SECONDS = 10;
function sampleHistory() {
  if (t + 1e-6 < nextHistory) return;
  for (let i = 0; i < 5; i++) {
    const h = histories[i],
      prev = h.at(-1),
      v = stats[i],
      dt = prev ? Math.max(0.001, t - prev.t) : 1,
      mass = groupMass(i),
      anchor = h.findLast((p) => p.t <= t - RATE_WINDOW_SECONDS) ?? h[0],
      windowDt = anchor ? Math.max(0.001, t - anchor.t) : 1;
    h.push({
      t,
      mass,
      food: prev ? (v.food - prev.totalFood) / dt / 4 : 0,
      cost: prev ? (v.cost - prev.totalCost) / dt / 4 : 0,
      growth: anchor ? (mass - anchor.mass) / windowDt : 0,
      respawn: anchor ? ((v.respawns - anchor.totalRespawns) / windowDt) * 60 : 0,
      totalFood: v.food,
      totalCost: v.cost,
      totalRespawns: v.respawns,
    });
    if (h.length > 121) h.shift();
  }
  nextHistory = t + 1;
}
// Compact display values keep cards stable; full precision remains in the accessible title.
function metricValue(value, decimals = 0) {
  const exact = value.toFixed(decimals),
    abs = Math.abs(value);
  let display = exact;
  if (exact.length > 5) {
    const unit =
      abs >= 1e12 ? "T" : abs >= 1e9 ? "B" : abs >= 1e6 ? "M" : abs >= 1e3 ? "K" : "";
    if (unit) {
      const divisor = { T: 1e12, B: 1e9, M: 1e6, K: 1e3 }[unit];
      display = (value / divisor).toFixed(1).replace(/\.0$/, "") + unit;
    } else display = value.toFixed(1);
    if (display.length > 6) display = value.toExponential(1);
  }
  return (
    '<span class="metric-value" title="' +
    exact +
    '" aria-label="' +
    exact +
    '">' +
    display +
    "</span>"
  );
}
function statMetric(label, value) {
  return (
    '<div class="stat-metric"><span class="metric-label">' +
    label +
    "</span>" +
    metricValue(value) +
    "</div>"
  );
}
function adaptiveModels() {
  return Array.from({ length: 4 }, (_, j) => {
    const a = agents.find((a) => a.slot === 16 + j),
      label = a ? ["Rule", "Lookup", "Linear", "Net"][a.brain] : "Waiting";
    return '<span title="Slot ' + (j + 1) + ": " + label + '">' + label + "</span>";
  }).join("");
}
const METRIC_NAMES = {
  mass: "Mean mass",
  food: "Food rate",
  growth: "Net growth",
  respawn: "Respawn rate",
};
function metricScale(values, name) {
  const max = Math.max(0.1, ...values.map((v) => (name === "growth" ? Math.abs(v) : v)));
  return name === "mass"
    ? Math.max(30, Math.ceil(max / 10) * 10)
    : Math.max(0.1, Math.ceil(max * 10) / 10);
}
function metricY(value, scale, name) {
  return name === "growth"
    ? 16.5 - clamp(value / scale, -1, 1) * 14.5
    : 31 - clamp(value / scale, 0, 1) * 29;
}
function spark(h, i, scale) {
  const minT = histories[0][0]?.t ?? 0,
    maxT = Math.max(minT + 1, histories[0].at(-1)?.t ?? 0),
    points = h
      .map(
        (p) =>
          (((p.t - minT) / (maxT - minT)) * 100).toFixed(2) +
          "," +
          metricY(p[metric], scale, metric).toFixed(2),
      )
      .join(" "),
    v = h.at(-1)?.[metric] ?? 0;
  const [cx, cy] = (points.split(" ").at(-1) || "0,31").split(",");
  return (
    '<div class="sparkwrap"><svg class="spark" viewBox="0 0 100 34" preserveAspectRatio="none" role="img" aria-label="' +
    TYPES[i] +
    " " +
    METRIC_NAMES[metric] +
    ' history">' +
    (metric === "growth"
      ? '<path d="M0 2H100 M0 31H100" stroke="#354b3c" stroke-width=".6" vector-effect="non-scaling-stroke" fill="none"/><path class="zero-baseline" d="M0 16.5H100" stroke="#728c76" stroke-width=".9" stroke-dasharray="3 2" vector-effect="non-scaling-stroke" fill="none"/>'
      : '<path d="M0 31H100 M0 16H100" stroke="#354b3c" stroke-width=".6" vector-effect="non-scaling-stroke" fill="none"/>') +
    '<polyline points="' +
    points +
    '" fill="none" stroke="' +
    COLORS[i] +
    '" stroke-width="1.7" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/><circle cx="' +
    cx +
    '" cy="' +
    cy +
    '" r="1.6" fill="' +
    COLORS[i] +
    '"/></svg><div class="sparkval' +
    (metric === "mass" ? " is-mass" : "") +
    '"><span>' +
    (h.length < 2 ? "Starting…" : Math.round(maxT - minT) + "s") +
    "</span>" +
    metricValue(v, metric === "mass" ? 0 : 2) +
    "</div></div>"
  );
}
function renderStats() {
  refreshSeason();
  sampleHistory();
  const masses = TYPES.map((_, i) => groupMass(i)),
    scale = metricScale(
      histories.flatMap((h) => h.map((p) => p[metric])),
      metric,
    );
  const unit = {
    mass: " mass",
    food: " food/s per agent",
    growth: " mass/s per agent",
    respawn: " /min per cohort",
  }[metric];
  ui("trendscale").innerHTML =
    "<span>Last 120s &middot; shared scale</span><span>" +
    (metric === "growth" ? "&minus;" + metricValue(scale, 1) + "&ndash;+" : "0&ndash;") +
    metricValue(scale, metric === "mass" ? 0 : 1) +
    unit +
    "</span>";
  const focusedDetails = document.activeElement?.dataset?.strategy;
  ui("legend").innerHTML = TYPES.map((n, i) => {
    const expanded = openDetailsIndex === i;
    return (
      '<div class="stat" style="--cohort:' +
      COLORS[i] +
      '"><b><span class="dot" style="background:' +
      COLORS[i] +
      '"></span>' +
      n +
      "</b>" +
      '<strong class="stat-mass">' +
      metricValue(masses[i]) +
      ' <span class="mass-label">mass</span></strong>' +
      '<div class="def">' +
      DEFINITIONS[i] +
      "</div>" +
      spark(histories[i], i, scale) +
      '<button type="button" class="stat-detail-toggle" data-strategy="' +
      i +
      '" aria-label="Details for ' +
      n +
      '" title="Strategy details" aria-controls="strategy-details-' +
      i +
      '" aria-expanded="' +
      expanded +
      '">&#8943;</button>' +
      '<div class="stat-details-panel" id="strategy-details-' +
      i +
      '" role="region" aria-label="' +
      n +
      ' details"' +
      (expanded ? "" : " hidden") +
      "><strong>Strategy details</strong>" +
      '<div class="stat-meta">' +
      statMetric("Food", stats[i].food) +
      statMetric("Cost", stats[i].cost) +
      statMetric("Respawns", stats[i].respawns) +
      statMetric("Waiting", pendingRespawns.filter((a) => a.type === i).length) +
      "</div>" +
      (i === 4
        ? '<div class="switches"><span>Switches</span>' +
          metricValue(stats[i].sw) +
          '</div><div class="models" aria-label="Adaptive cohort models">' +
          adaptiveModels() +
          "</div>"
        : "") +
      "</div></div>"
    );
  }).join("");
  // Preserve native button focus across the live statistics refresh.
  if (focusedDetails !== undefined)
    ui("legend")
      .querySelector?.('[data-strategy="' + focusedDetails + '"]')
      ?.focus({ preventScroll: true });
  const top = masses.indexOf(Math.max(...masses));
  if (top !== lastLead) {
    lastLead = top;
    leadSince = t;
  }
  const nudge =
    !mode && (t - seasonStart >= 30 || ((top === 0 || top === 2) && t - leadSince >= 12));
  ui("mode").className = nudge ? "experiment-nudge" : "";
  if (nudge)
    ui("seasonbadge").innerHTML = "Stable<small>Ready to change the rules?</small>";
  let causes = [];
  if (t >= 5) {
    let v = stats[top];
    let all = stats.filter((_, i) => i !== top);
    if (all.every((o) => v.cost < o.cost)) causes.push("lowest thinking cost");
    if (all.every((o) => v.food > o.food)) causes.push("most food");
    if (all.every((o) => v.deaths < o.deaths)) causes.push("fewest deaths");
  }
  ui("leader").textContent =
    "Leading: " +
    TYPES[top] +
    (t < 5
      ? " (too early to tell)"
      : causes.length
        ? " (likely: " + causes.slice(0, 2).join(" + ") + ")"
        : " (largest mean mass; cause unclear)");
  ui("status").textContent =
    (paused
      ? "Paused"
      : player
        ? "You · " + player.mass.toFixed(0) + " mass"
        : "Watching") +
    " · " +
    Math.floor(t) +
    "s";
}
function setOpenDetails(index, restoreFocus = false) {
  openDetailsIndex = index;
  renderStats();
  if (restoreFocus !== false)
    ui("legend")
      .querySelector?.('[data-strategy="' + restoreFocus + '"]')
      ?.focus({ preventScroll: true });
}
ui("legend").addEventListener("click", (e) => {
  const button = e.target.closest?.(".stat-detail-toggle");
  if (!button) return;
  const index = Number(button.dataset.strategy);
  setOpenDetails(openDetailsIndex === index ? null : index, index);
});
document.addEventListener?.("click", (e) => {
  if (
    openDetailsIndex === null ||
    e.target.closest?.(".stat-detail-toggle,.stat-details-panel")
  )
    return;
  setOpenDetails(null);
});
document.addEventListener?.("keydown", (e) => {
  if (e.key !== "Escape" || openDetailsIndex === null) return;
  e.preventDefault();
  const previous = openDetailsIndex;
  setOpenDetails(null, previous);
});
ui("godmode").onclick = () => {
  godMode = !godMode;
  refreshGodMode();
};
ui("metric").onchange = (e) => {
  metric = e.target.value;
  renderStats();
};
function pointer(e) {
  const r = canvas.getBoundingClientRect();
  target = {
    x: ((e.clientX - r.left) * W) / r.width,
    y: ((e.clientY - r.top) * H) / r.height,
  };
}
canvas.addEventListener("pointermove", pointer);
canvas.addEventListener("pointerdown", (e) => {
  pointer(e);
  if (player) canvas.setPointerCapture(e.pointerId);
});
ui("mode").onclick = () => {
  mode = 1 - mode;
  seasonStart = t;
  leadSince = t;
  lastLead = -1;
  ui("mode").className = "";
  food = seedFood(220);
  for (const a of agents) {
    a.think = 0;
    a.previous = null;
  }
  refreshSeason();
};
ui("pause").onclick = () => {
  paused = !paused;
  ui("pause").textContent = paused ? "Resume" : "Pause";
  renderStats();
};
ui("reset").onclick = () => reset();
ui("join").onclick = () => {
  if (player) {
    player = null;
    target = null;
    ui("join").textContent = "Join arena";
    ui("hint").textContent = "Watch inference methods compete.";
  } else {
    const position = findAgentSpawnPosition();
    if (!position) {
      ui("hint").textContent = "No open space to join. Try again when the arena has room.";
      return;
    }
    player = make(5, position);
    player.brain = 0;
    target = { x: player.x, y: player.y };
    ui("join").textContent = "Leave arena";
    ui("hint").textContent = "Steer with mouse or touch. Consume food, flee bigger blobs.";
  }
  renderStats();
};
// Fixed-step simulation with a bounded catch-up budget and learned device speed limit.
const FRAME_BUDGET = 12,
  STEP_SECONDS = 1 / 60,
  MAX_STEPS_PER_FRAME = 4096,
  STEP_EPS = 1e-9;
let speed = 1,
  deviceLimit = Infinity,
  measuredTime = 0,
  measuredSim = 0,
  achieved = null,
  last = 0,
  acc = 0;
function canIncrease() {
  const next = speed * 2;
  return (
    Number.isFinite(next) && next <= Number.MAX_SAFE_INTEGER && next <= deviceLimit * 2
  );
}
function refreshSpeed() {
  ui("speedlabel").textContent = speed + "×";
  ui("slower").disabled = speed <= 0.125;
  ui("faster").disabled = !canIncrease();
  ui("faster").title =
    Number.isFinite(deviceLimit) && speed > deviceLimit
      ? "Maximum requested speed; Reset to measure again"
      : Number.isFinite(deviceLimit) && speed === deviceLimit
        ? "Double once more; measured speed may be lower"
        : canIncrease()
          ? "Double speed"
          : "Numeric speed limit";
  ui("speedstate").textContent =
    Number.isFinite(deviceLimit) && speed > deviceLimit
      ? achieved === null
        ? "Measuring…"
        : achieved.toFixed(1) + "× actual"
      : "";
}
function setSpeed(next) {
  if (
    !Number.isFinite(next) ||
    next > Number.MAX_SAFE_INTEGER ||
    (next > speed && next > deviceLimit * 2)
  )
    return;
  const previous = speed;
  speed = Math.max(0.125, next);
  if (speed !== previous) {
    renderOverrun = false;
    overloadUntil = 0;
    acc = 0;
    measuredTime = 0;
    measuredSim = 0;
    achieved = null;
  }
  refreshSpeed();
}
function clearDeviceLimit() {
  deviceLimit = Infinity;
  renderOverrun = false;
  overloadUntil = 0;
  acc = 0;
  measuredTime = 0;
  measuredSim = 0;
  achieved = null;
  refreshSpeed();
}
ui("slower").onclick = () => setSpeed(speed / 2);
ui("faster").onclick = () => {
  if (canIncrease()) setSpeed(speed * 2);
};
ui("reset").onclick = () => {
  clearDeviceLimit();
  reset();
};
setSpeed(1);
// The first actual overrun latches the ceiling; one additional manual doubling is allowed.
function frame(ms) {
  visualClock = ms;
  if (!last) last = ms;
  let delta = Math.max(0, Math.min(0.1, (ms - last) / 1000));
  last = ms;
  if (!paused && delta > 0) {
    const requested = acc + delta * speed,
      cap = Math.min(120, Math.max(0.4, speed * 0.1));
    acc = Math.min(cap, requested);
    const begin = performance.now(),
      before = t;
    let steps = 0;
    while (
      acc + STEP_EPS >= STEP_SECONDS &&
      steps < MAX_STEPS_PER_FRAME &&
      (steps === 0 || performance.now() - begin < FRAME_BUDGET)
    ) {
      step(STEP_SECONDS);
      acc = Math.max(0, acc - STEP_SECONDS);
      steps++;
    }
    const overrun =
      requested > cap + 0.001 ||
      acc + STEP_EPS >= STEP_SECONDS ||
      performance.now() - begin > FRAME_BUDGET;
    renderOverrun = overrun;
    if (overrun && speed >= 8) overloadUntil = visualClock + FIELD_RECOVERY_MS;
    if (overrun && !Number.isFinite(deviceLimit)) deviceLimit = speed;
    measuredTime += delta;
    measuredSim += t - before;
    if (measuredTime >= 0.5) {
      achieved = measuredSim / measuredTime;
      measuredTime = 0;
      measuredSim = 0;
    }
    refreshSpeed();
    if (t >= nextStats) {
      renderStats();
      nextStats = t + 0.5;
    }
  }
  draw();
  requestAnimationFrame(frame);
}
reset();
requestAnimationFrame(frame);
