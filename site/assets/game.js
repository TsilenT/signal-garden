// Signal Garden — pure game logic (no DOM, no storage globals).
// Directions: N=0, E=1, S=2, W=3. Opening masks are bit flags.
export const N = 0, E = 1, S = 2, W = 3;
export const DIR_BITS = [1, 2, 4, 8]; // N, E, S, W
export const OPPOSITE = [S, W, N, E];
export const BASE_MASKS = Object.freeze({
  source: 2,   // E
  bloom: 1,    // N
  straight: 5, // N|S
  elbow: 3,    // N|E
  tee: 7,      // N|E|S
  cross: 15,   // N|E|S|W
});
export const STORAGE_KEY = 'signal-garden:v1';
export const STORAGE_VERSION = 1;
export const MAX_SEED_LENGTH = 32;

export function hashSeed(str) {
  let h = 2166136261 >>> 0;
  const s = String(str ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function normalizeSeed(input) {
  const s = String(input ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, MAX_SEED_LENGTH);
  return s || 'garden';
}

export function dateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function dailySeed(date = new Date()) {
  return `daily-${dateKey(date)}`;
}

export function rotateMask(mask, steps) {
  const s = ((steps % 4) + 4) % 4;
  let out = 0;
  for (let d = 0; d < 4; d++) {
    if (mask & DIR_BITS[d]) out |= DIR_BITS[(d + s) % 4];
  }
  return out;
}

export function maskToType(mask, role) {
  if (role === 'source') return 'source';
  if (role === 'bloom') return 'bloom';
  const count = [1, 2, 4, 8].filter((b) => mask & b).length;
  if (count === 4) return 'cross';
  if (count === 3) return 'tee';
  if (count === 2) {
    const isOpposite = (mask & 5) === 5 || (mask & 10) === 10;
    return isOpposite ? 'straight' : 'elbow';
  }
  return 'elbow'; // unreachable for generated trees (degree >= 1)
}

export function rotationForMask(type, desiredMask) {
  for (let r = 0; r < 4; r++) {
    if (rotateMask(BASE_MASKS[type], r) === desiredMask) return r;
  }
  return 0;
}

export function getOpenings(tile) {
  return rotateMask(BASE_MASKS[tile.type], tile.rotation);
}

export function makeTile(type, rotation) {
  return { type, rotation: ((rotation % 4) + 4) % 4 };
}

export function createState(puzzle) {
  return { rotations: puzzle.tiles.map((t) => t.rotation), moves: 0, won: false };
}

export function rotateAt(state, puzzle, index, direction = 1) {
  if (!Number.isInteger(index) || index < 0 || index >= puzzle.tiles.length) return state;
  if (state.won) return state;
  const rotations = state.rotations.slice();
  rotations[index] = ((rotations[index] + direction) % 4 + 4) % 4;
  const next = { rotations, moves: state.moves + 1, won: false };
  next.won = isSolved(puzzle, next);
  return next;
}

export function computePowered(puzzle, state) {
  const { size } = puzzle;
  const powered = new Set();
  const start = puzzle.source;
  powered.add(start);
  const queue = [start];
  while (queue.length) {
    const idx = queue.shift();
    const r = Math.floor(idx / size), c = idx % size;
    const tile = puzzle.tiles[idx];
    const openings = rotateMask(BASE_MASKS[tile.type], state.rotations[idx]);
    for (let d = 0; d < 4; d++) {
      if (!(openings & DIR_BITS[d])) continue;
      const nr = r + [ -1, 0, 1, 0 ][d];
      const nc = c + [ 0, 1, 0, -1 ][d];
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
      const nIdx = nr * size + nc;
      if (powered.has(nIdx)) continue;
      const nOpenings = rotateMask(BASE_MASKS[puzzle.tiles[nIdx].type], state.rotations[nIdx]);
      if (nOpenings & DIR_BITS[OPPOSITE[d]]) {
        powered.add(nIdx);
        queue.push(nIdx);
      }
    }
  }
  return powered;
}

export function bloomCount(puzzle) { return puzzle.blooms.length; }
export function litCount(puzzle, state) {
  const powered = computePowered(puzzle, state);
  return puzzle.blooms.filter((i) => powered.has(i)).length;
}
export function isSolved(puzzle, state) {
  const powered = computePowered(puzzle, state);
  return puzzle.blooms.length > 0 && puzzle.blooms.every((i) => powered.has(i));
}

export function generatePuzzle(seedInput, sizeOverride) {
  const seed = normalizeSeed(seedInput);
  const rand = mulberry32(hashSeed(seed));
  const size = sizeOverride ?? (hashSeed(seed) % 2 === 0 ? 5 : 6);
  if (size !== 5 && size !== 6) throw new RangeError('Puzzle size must be 5 or 6');

  // Randomized DFS spanning tree from the source corner.
  const visited = new Set([0]);
  const stack = [0];
  const edges = new Map(); // idx -> Set of neighbor idx
  const link = (a, b) => {
    if (!edges.has(a)) edges.set(a, new Set());
    if (!edges.has(b)) edges.set(b, new Set());
    edges.get(a).add(b); edges.get(b).add(a);
  };
  const neighbors = (idx) => {
    const r = Math.floor(idx / size), c = idx % size;
    const out = [];
    if (r > 0) out.push(idx - size);
    if (r < size - 1) out.push(idx + size);
    if (c > 0) out.push(idx - 1);
    if (c < size - 1) out.push(idx + 1);
    return out;
  };
  while (stack.length) {
    const idx = stack[stack.length - 1];
    // Source is a single-opening tile, so it may have exactly one tree edge.
    if (idx === 0 && edges.get(0)?.size) { stack.pop(); continue; }
    const unvisited = neighbors(idx).filter((n) => !visited.has(n));
    if (!unvisited.length) { stack.pop(); continue; }
    const next = unvisited[Math.floor(rand() * unvisited.length)];
    link(idx, next);
    visited.add(next);
    stack.push(next);
  }

  // Blooms: farthest cell from source plus extra tree leaves (2-3 total).
  const dist = new Array(size * size).fill(-1);
  dist[0] = 0;
  const q = [0];
  while (q.length) {
    const cur = q.shift();
    for (const n of edges.get(cur) ?? []) if (dist[n] < 0) { dist[n] = dist[cur] + 1; q.push(n); }
  }
  const farthest = dist.indexOf(Math.max(...dist));
  const leaves = [...edges.keys()].filter((i) => i !== 0 && i !== farthest && edges.get(i).size === 1);
  for (let i = leaves.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [leaves[i], leaves[j]] = [leaves[j], leaves[i]];
  }
  const bloomCountTarget = Math.min(3, 1 + Math.floor(rand() * 2), 1 + leaves.length);
  const blooms = [farthest, ...leaves.slice(0, bloomCountTarget - 1)].sort((a, b) => a - b);

  // Occasionally close a loop between two non-bloom, non-source nodes so
  // degree-4 crosses appear. Loops are still solvable by power propagation.
  const special = new Set([0, ...blooms]);
  for (let idx = 1; idx < size * size; idx++) {
    if (special.has(idx) || (edges.get(idx)?.size ?? 0) !== 3 || rand() >= 0.5) continue;
    const candidate = neighbors(idx).find((n) => !special.has(n) && !edges.get(idx).has(n) && (edges.get(n)?.size ?? 0) < 4);
    if (candidate !== undefined) link(idx, candidate);
  }

  const dirOf = (a, b) => {
    const ra = Math.floor(a / size), ca = a % size;
    const rb = Math.floor(b / size), cb = b % size;
    if (rb === ra - 1) return N; if (rb === ra + 1) return S;
    if (cb === ca + 1) return E; return W;
  };

  const tiles = [];
  for (let idx = 0; idx < size * size; idx++) {
    const role = idx === 0 ? 'source' : blooms.includes(idx) ? 'bloom' : null;
    let mask = 0;
    for (const n of edges.get(idx) ?? []) mask |= DIR_BITS[dirOf(idx, n)];
    const type = maskToType(mask, role);
    tiles.push(makeTile(type, rotationForMask(type, mask)));
  }

  // Scramble: offset each tile, re-rolling deterministically until unsolved.
  let scrambleRand = mulberry32(hashSeed(`${seed}:scramble`));
  let puzzle, state;
  for (let attempt = 0; attempt < 64; attempt++) {
    const scrambled = tiles.map((t, i) => {
      const offset = i === 0 ? 0 : Math.floor(scrambleRand() * 4);
      return makeTile(t.type, t.rotation + offset);
    });
    puzzle = { seed, size, source: 0, blooms: [...blooms], tiles: scrambled, solutionRotations: tiles.map((t) => t.rotation) };
    state = createState(puzzle);
    if (!isSolved(puzzle, state)) break;
    scrambleRand = mulberry32(hashSeed(`${seed}:scramble:${attempt + 1}`));
    if (attempt === 63) throw new Error('Failed to generate an unsolved puzzle');
  }
  return puzzle;
}

export function findHint(puzzle, state) {
  // Compare openings, not raw rotations: symmetric tiles (e.g. a cross, or a
  // straight rotated by 180°) can differ in rotation yet conduct identically.
  for (let i = 0; i < puzzle.tiles.length; i++) {
    const type = puzzle.tiles[i].type;
    if (rotateMask(BASE_MASKS[type], state.rotations[i]) !== rotateMask(BASE_MASKS[type], puzzle.solutionRotations[i])) {
      return i;
    }
  }
  return -1;
}

// ---- Persistent progress (storage-adapter based, defensive) ----
export function emptyProgress() {
  return { version: STORAGE_VERSION, daily: {}, practice: {} };
}

export function isRecord(v) { return typeof v === 'object' && v !== null && !Array.isArray(v); }

export function sanitizeEntry(v) {
  if (!isRecord(v)) return null;
  if (typeof v.seed !== 'string' || !v.seed) return null;
  const moves = Number.isInteger(v.moves) && v.moves >= 0 ? v.moves : null;
  if (moves === null) return null;
  const completedAt = typeof v.completedAt === 'string' && !Number.isNaN(Date.parse(v.completedAt)) ? v.completedAt : new Date(0).toISOString();
  return { seed: normalizeSeed(v.seed), moves, completedAt };
}

export function loadProgress(storage, key = STORAGE_KEY) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return emptyProgress();
    const raw = storage.getItem(key);
    if (raw == null || raw === '') return emptyProgress();
    const parsed = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== STORAGE_VERSION) return emptyProgress();
    const out = emptyProgress();
    for (const section of ['daily', 'practice']) {
      if (!isRecord(parsed[section])) continue;
      for (const [k, v] of Object.entries(parsed[section])) {
        const entry = sanitizeEntry(v);
        if (entry && k.length <= 64) out[section][k] = entry;
      }
    }
    return out;
  } catch {
    return emptyProgress();
  }
}

export function saveProgress(storage, progress, key = STORAGE_KEY) {
  try {
    if (!storage || typeof storage.setItem !== 'function') return false;
    const safe = { version: STORAGE_VERSION, daily: isRecord(progress?.daily) ? progress.daily : {}, practice: isRecord(progress?.practice) ? progress.practice : {} };
    storage.setItem(key, JSON.stringify(safe));
    return true;
  } catch {
    return false;
  }
}

export function recordCompletion(progress, { section, id, seed, moves }) {
  const next = { version: STORAGE_VERSION, daily: { ...(progress?.daily ?? {}) }, practice: { ...(progress?.practice ?? {}) } };
  if (section !== 'daily' && section !== 'practice') return next;
  if (typeof id !== 'string' || !id || !Number.isInteger(moves) || moves < 0) return next;
  // Keep the best (fewest-move) completion; a worse replay never overwrites it.
  const existing = next[section][id];
  if (existing && Number.isInteger(existing.moves) && moves >= existing.moves) return next;
  next[section][id] = { seed: normalizeSeed(seed), moves, completedAt: new Date().toISOString() };
  return next;
}

export function completedDailyCount(progress) {
  return Object.keys(progress?.daily ?? {}).length;
}
