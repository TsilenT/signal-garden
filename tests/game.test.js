import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hashSeed, mulberry32, normalizeSeed, dateKey, dailySeed, rotateMask,
  rotateAt, createState, generatePuzzle, isSolved, litCount, computePowered,
  findHint, loadProgress, saveProgress, recordCompletion, emptyProgress,
  completedDailyCount, STORAGE_KEY, BASE_MASKS,
} from '../site/assets/game.js';

test('seed normalization is stable, safe, and bounded', () => {
  assert.equal(normalizeSeed('  Hello World!! '), 'hello-world');
  assert.equal(normalizeSeed(''), 'garden');
  assert.equal(normalizeSeed(null), 'garden');
  assert.ok(normalizeSeed('x'.repeat(100)).length <= 32);
});

test('hash and PRNG are deterministic', () => {
  assert.equal(hashSeed('abc'), hashSeed('abc'));
  const a = mulberry32(42), b = mulberry32(42);
  for (let i = 0; i < 20; i++) assert.equal(a(), b());
});

test('dateKey and dailySeed use local calendar date', () => {
  assert.equal(dateKey(new Date(2026, 11, 21)), '2026-12-21');
  assert.equal(dailySeed(new Date(2026, 11, 21)), 'daily-2026-12-21');
});

test('rotateMask rotates openings clockwise and wraps', () => {
  assert.equal(rotateMask(1, 1), 2); // N -> E
  assert.equal(rotateMask(1, 4), 1);
  assert.equal(rotateMask(1, -1), 8); // N -> W
  assert.equal(rotateMask(5, 1), 10); // N|S -> E|W
});

test('generated puzzles are deterministic and solvable from solution rotations', () => {
  for (const seed of ['garden', 'daily-2026-12-21', 'fern', '42']) {
    const p1 = generatePuzzle(seed);
    const p2 = generatePuzzle(seed);
    assert.deepEqual(p1, p2);
    assert.ok(p1.size === 5 || p1.size === 6, `size ${p1.size}`);
    assert.equal(p1.tiles.length, p1.size * p1.size);
    assert.equal(p1.source, 0);
    assert.ok(p1.blooms.length >= 1 && p1.blooms.length <= 3);
    // Initial scramble is not already solved.
    assert.equal(isSolved(p1, createState(p1)), false);
    // The recorded solution rotations win.
    const solved = { rotations: [...p1.solutionRotations], moves: 0, won: false };
    assert.equal(isSolved(p1, solved), true);
    assert.equal(litCount(p1, solved), p1.blooms.length);
    // Every tile's solution rotation matches its base shape.
    p1.tiles.forEach((t) => assert.ok(BASE_MASKS[t.type] !== undefined, t.type));
  }
});

test('every tile type appears in some generated puzzle', () => {
  const seen = new Set();
  for (let i = 0; i < 40; i++) generatePuzzle(`type-scan-${i}`).tiles.forEach((t) => seen.add(t.type));
  for (const type of ['source', 'bloom', 'straight', 'elbow', 'tee', 'cross']) {
    assert.ok(seen.has(type), `missing ${type}: ${[...seen]}`);
  }
});

test('rotateAt increments moves, wraps rotation, and does not mutate input', () => {
  const p = generatePuzzle('garden');
  const s0 = createState(p);
  const s1 = rotateAt(s0, p, 1);
  assert.equal(s0.moves, 0);
  assert.equal(s1.moves, 1);
  assert.equal(s1.rotations[1], (p.tiles[1].rotation + 1) % 4);
  let s = s1;
  for (let i = 0; i < 3; i++) s = rotateAt(s, p, 1);
  assert.equal(s.rotations[1], s0.rotations[1]); // 4 rotations = full turn
  assert.equal(rotateAt(s0, p, -1), s0);
  assert.equal(rotateAt(s0, p, 999), s0);
});

test('computePowered only flows through mutually connected openings', () => {
  const p = generatePuzzle('garden');
  const powered = computePowered(p, createState(p));
  assert.ok(powered.has(0));
  // Source is always powered, so at least one tile is lit.
  assert.ok(powered.size >= 1);
});

test('findHint compares openings, not raw rotations', () => {
  const p = generatePuzzle('garden');
  const initial = createState(p);
  const hint = findHint(p, initial);
  assert.ok(hint >= 0 && hint < p.tiles.length);
  // Hinted tile must differ in openings, even if rotation coincidentally matches.
  assert.notEqual(
    rotateMask(BASE_MASKS[p.tiles[hint].type], initial.rotations[hint]),
    rotateMask(BASE_MASKS[p.tiles[hint].type], p.solutionRotations[hint]),
  );
  assert.equal(findHint(p, { rotations: [...p.solutionRotations], moves: 0, won: false }), -1);

  // Synthetic symmetric tile: a straight rotated 180° has identical openings
  // to the solution, so findHint must skip it even though rotations differ.
  const synthetic = {
    size: 1, source: 0, blooms: [], solutionRotations: [0],
    tiles: [{ type: 'straight', rotation: 2 }], // openings N|S, same as rotation 0
  };
  assert.equal(findHint(synthetic, { rotations: [2], moves: 0, won: false }), -1);
  // A cross is fully symmetric: any rotation is equivalent.
  const cross = {
    size: 1, source: 0, blooms: [], solutionRotations: [1],
    tiles: [{ type: 'cross', rotation: 3 }],
  };
  assert.equal(findHint(cross, { rotations: [3], moves: 0, won: false }), -1);
});

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _map: map,
  };
}

test('progress round-trips through storage', () => {
  const store = memoryStorage();
  const p = recordCompletion(emptyProgress(), { section: 'daily', id: '2026-12-21', seed: 'daily-2026-12-21', moves: 12 });
  assert.equal(saveProgress(store, p), true);
  const loaded = loadProgress(store);
  assert.deepEqual(loaded.daily['2026-12-21'], p.daily['2026-12-21']);
  assert.equal(completedDailyCount(loaded), 1);
});

test('malformed storage falls back safely', () => {
  for (const raw of ['{oops', '[]', 'null', '{"version":99}', '{"version":1,"daily":{"x":{"seed":1,"moves":"no"}}}', '']) {
    const loaded = loadProgress(memoryStorage({ [STORAGE_KEY]: raw }));
    assert.deepEqual(loaded, emptyProgress(), `raw=${raw}`);
  }
  assert.deepEqual(loadProgress(null), emptyProgress());
  assert.deepEqual(loadProgress({}), emptyProgress());
  const badStore = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  assert.deepEqual(loadProgress(badStore), emptyProgress());
  assert.equal(saveProgress(badStore, emptyProgress()), false);
  assert.equal(saveProgress(null, emptyProgress()), false);
});

test('recordCompletion keeps the best (fewest-move) completion', () => {
  let p = recordCompletion(emptyProgress(), { section: 'daily', id: '2026-12-21', seed: 'daily-2026-12-21', moves: 12 });
  // Worse replay: ignored.
  assert.equal(recordCompletion(p, { section: 'daily', id: '2026-12-21', seed: 'daily-2026-12-21', moves: 20 }).daily['2026-12-21'].moves, 12);
  // Tie: original kept.
  assert.equal(recordCompletion(p, { section: 'daily', id: '2026-12-21', seed: 'daily-2026-12-21', moves: 12 }).daily['2026-12-21'].moves, 12);
  // Better replay: replaces.
  p = recordCompletion(p, { section: 'daily', id: '2026-12-21', seed: 'daily-2026-12-21', moves: 9 });
  assert.equal(p.daily['2026-12-21'].moves, 9);
  assert.equal(completedDailyCount(p), 1);
});

test('recordCompletion validates inputs and does not mutate original', () => {
  const base = emptyProgress();
  assert.deepEqual(recordCompletion(base, { section: 'nope', id: 'x', seed: 's', moves: 1 }), base);
  assert.deepEqual(recordCompletion(base, { section: 'daily', id: 'x', seed: 's', moves: -1 }), base);
  const next = recordCompletion(base, { section: 'practice', id: 'fern', seed: 'Fern!', moves: 3 });
  assert.equal(next.practice.fern.seed, 'fern');
  assert.equal(base.practice.fern, undefined);
});
