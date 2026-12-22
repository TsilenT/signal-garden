import {
  dailySeed, dateKey, generatePuzzle, createState, rotateAt,
  computePowered, litCount, findHint, normalizeSeed,
  loadProgress, saveProgress, recordCompletion, completedDailyCount,
  STORAGE_KEY,
} from './game.js';

const $ = (sel) => document.querySelector(sel);
const gridEl = $('#grid');
const statusEl = $('#status');
const movesEl = $('#moves');
const bloomsEl = $('#blooms');
const seedInput = $('#seed-input');
const titleEl = $('#puzzle-title');
const liveEl = $('#live');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

let storage = null;
try { storage = window.localStorage; } catch { storage = null; }
let progress = loadProgress(storage, STORAGE_KEY);

// Identity of the puzzle currently loaded. Captured at load time so a win
// after midnight is still attributed to the date/seed that was played.
let mode = 'daily';
let seed = dailySeed();
let loadedId = dateKey();
let puzzle = null;
let state = null;
let cursor = 0;
let hintTarget = -1;
let hintTimer = null;
let hintGeneration = 0;

const BASE_MASKS = { source: 2, bloom: 1, straight: 5, elbow: 3, tee: 7, cross: 15 };

function openingsFromRotation(type, rotation) {
  let mask = BASE_MASKS[type];
  for (let s = 0; s < rotation; s++) {
    let out = 0;
    for (let d = 0; d < 4; d++) if (mask & (1 << d)) out |= 1 << ((d + 1) % 4);
    mask = out;
  }
  return mask;
}

function pipePath(mask) {
  const parts = [];
  if (mask & 1) parts.push('M50 50 L50 12');
  if (mask & 2) parts.push('M50 50 L88 50');
  if (mask & 4) parts.push('M50 50 L50 88');
  if (mask & 8) parts.push('M50 50 L12 50');
  return parts.join(' ');
}

function petals(lit) {
  const colors = lit ? ['#ff5da2', '#ffb347', '#ffe066'] : ['#5a6b5d', '#47584c', '#3b4a40'];
  return Array.from({ length: 5 }, (_, k) => {
    const a = ((k * 72 - 90) * Math.PI) / 180;
    const x = (Math.cos(a) * 16).toFixed(1);
    const y = (Math.sin(a) * 16).toFixed(1);
    return `<ellipse cx="${x}" cy="${y}" rx="10" ry="7" fill="${colors[k % 3]}" transform="rotate(${k * 72 - 90} ${x} ${y})"/>`;
  }).join('') + `<circle r="6" fill="${lit ? '#fff3b0' : '#6b7d6e'}"/>`;
}

function tileElements() {
  return gridEl.querySelectorAll('.tile');
}

// Rebuild the grid. By default, focus returns to whichever tile had it
// (rendering destroys and recreates the focused node); pass focusIndex to
// deliberately move focus, e.g. after arrow-key navigation.
function render(focusIndex = -1) {
  const activeTile = document.activeElement?.closest?.('.tile') ?? null;
  const restoreIndex = focusIndex >= 0 ? focusIndex : (activeTile ? Number(activeTile.dataset.index) : -1);
  const powered = computePowered(puzzle, state);
  gridEl.innerHTML = '';
  gridEl.style.gridTemplateColumns = `repeat(${puzzle.size}, minmax(0, 1fr))`;
  puzzle.tiles.forEach((tile, i) => {
    const r = state.rotations[i];
    const mask = openingsFromRotation(tile.type, r);
    const isPowered = powered.has(i);
    const isBloom = puzzle.blooms.includes(i);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `tile ${tile.type}${isPowered ? ' powered' : ''}${isBloom ? ' bloom-tile' : ''}${i === cursor ? ' cursor' : ''}${hintTarget === i ? ' hint' : ''}`;
    btn.dataset.index = String(i);
    btn.setAttribute('aria-label', `${tile.type} tile row ${Math.floor(i / puzzle.size) + 1} column ${i % puzzle.size + 1}, rotation ${r}${isPowered ? ', powered' : ''}${isBloom ? ', bloom' : ''}`);
    btn.innerHTML = `
      <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <circle class="hub" cx="50" cy="50" r="9"/>
        <path class="pipe" d="${pipePath(mask)}"/>
        ${i === puzzle.source ? '<circle class="source-core" cx="50" cy="50" r="14"/><text class="source-mark" x="50" y="55" text-anchor="middle">⚡</text>' : ''}
        ${isBloom ? `<g class="bloom" transform="translate(50 50)">${petals(isPowered)}</g>` : ''}
      </svg>`;
    gridEl.appendChild(btn);
  });
  movesEl.textContent = String(state.moves);
  bloomsEl.textContent = `${litCount(puzzle, state)}/${puzzle.blooms.length}`;
  titleEl.textContent = mode === 'daily' ? `Daily · ${loadedId}` : `Practice · ${seed}`;
  statusEl.textContent = state.won
    ? 'Garden blooming — all blooms are lit!'
    : `${litCount(puzzle, state)} of ${puzzle.blooms.length} blooms lit. Rotate tiles to conduct power.`;
  liveEl.textContent = statusEl.textContent;
  gridEl.dataset.size = String(puzzle.size);
  if (restoreIndex >= 0) {
    const target = tileElements()[restoreIndex];
    if (target) target.focus({ preventScroll: true });
  }
}

function cancelHintTimer() {
  hintGeneration += 1;
  if (hintTimer !== null) { clearTimeout(hintTimer); hintTimer = null; }
}

// Clear the visual hint without touching focus; the next render shows it gone.
function clearHint() {
  cancelHintTimer();
  hintTarget = -1;
}

function showHint() {
  if (!state || state.won) return;
  const idx = findHint(puzzle, state);
  if (idx < 0) return;
  cancelHintTimer();
  hintTarget = idx;
  render();
  const generation = hintGeneration;
  hintTimer = setTimeout(() => {
    // Ignore stale timers from an earlier hint.
    if (generation !== hintGeneration || hintTarget === -1) return;
    hintTarget = -1;
    hintTimer = null;
    render(); // restores focus to the previously focused tile
  }, reducedMotion.matches ? 3000 : 1600);
}

function doRotate(index, direction = 1) {
  if (!state || !Number.isInteger(index)) return;
  clearHint();
  const next = rotateAt(state, puzzle, index, direction);
  if (next === state) return;
  state = next;
  cursor = index;
  render(index); // keep focus on the tile that was rotated
  if (state.won) onWin();
}

function onWin() {
  const moves = state.moves;
  const previous = progress[mode]?.[loadedId];
  if (previous && Number.isInteger(previous.moves) && moves >= previous.moves) {
    statusEl.textContent = `Solved in ${moves} moves — your best of ${previous.moves} moves is kept.`;
    liveEl.textContent = statusEl.textContent;
    return;
  }
  const nextProgress = recordCompletion(progress, { section: mode, id: loadedId, seed, moves });
  if (saveProgress(storage, nextProgress, STORAGE_KEY)) {
    progress = nextProgress;
    updateProgressBadge();
    statusEl.textContent = `Solved in ${moves} moves — saved to your garden.`;
  } else {
    statusEl.textContent = `Solved in ${moves} moves — progress could not be saved in this browser.`;
  }
  liveEl.textContent = statusEl.textContent;
}

function updateProgressBadge() {
  $('#progress-badge').textContent = `${completedDailyCount(progress)} daily ${completedDailyCount(progress) === 1 ? 'garden' : 'gardens'} completed`;
}

function loadPuzzle(newMode, newSeed) {
  const now = new Date();
  mode = newMode;
  if (newMode === 'daily') {
    loadedId = dateKey(now);
    seed = dailySeed(now);
  } else {
    seed = normalizeSeed(newSeed);
    loadedId = seed;
  }
  seedInput.value = seed;
  puzzle = generatePuzzle(seed);
  state = createState(puzzle);
  cursor = 0;
  clearHint();
  render(0);
  if (mode === 'daily') {
    const entry = progress.daily?.[loadedId];
    if (entry) statusEl.textContent = `You already bloomed this garden in ${entry.moves} moves. Play again to improve — your best is kept.`;
    liveEl.textContent = statusEl.textContent;
  }
}

function moveCursor(fromIndex, dr, dc) {
  const size = puzzle.size;
  const r = Math.max(0, Math.min(size - 1, Math.floor(fromIndex / size) + dr));
  const c = Math.max(0, Math.min(size - 1, (fromIndex % size) + dc));
  const next = r * size + c;
  if (next === fromIndex) return;
  cursor = next;
  render(next);
}

// Single delegated click handler: covers mouse, touch, and the native
// click fired by Enter/Space keyup on a focused button (once, no duplicate).
gridEl.addEventListener('click', (e) => {
  const tile = e.target.closest?.('.tile');
  if (!tile) return;
  doRotate(Number(tile.dataset.index), 1);
});

gridEl.addEventListener('focusin', (e) => {
  const tile = e.target.closest?.('.tile');
  if (tile) cursor = Number(tile.dataset.index);
});

// Grid-scoped shortcuts only: keys pressed while focus is on a button,
// input, or anywhere else keep their native behaviour.
gridEl.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const tile = e.target.closest?.('.tile');
  if (!tile) return;
  const index = Number(tile.dataset.index);
  const key = e.key.toLowerCase();
  if (key === 'arrowup' || key === 'w') { e.preventDefault(); moveCursor(index, -1, 0); }
  else if (key === 'arrowdown' || key === 's') { e.preventDefault(); moveCursor(index, 1, 0); }
  else if (key === 'arrowleft' || key === 'a') { e.preventDefault(); moveCursor(index, 0, -1); }
  else if (key === 'arrowright' || key === 'd') { e.preventDefault(); moveCursor(index, 0, 1); }
  else if (key === ' ') { e.preventDefault(); doRotate(index, 1); }
  else if (key === 'r') { e.preventDefault(); doRotate(index, 1); }
  else if (key === 'h') { e.preventDefault(); showHint(); }
  else if (key === 'u') { e.preventDefault(); clearHint(); state = createState(puzzle); cursor = index; render(index); }
  // Enter is intentionally unhandled: the button's native click rotates once.
});

$('#daily-btn').addEventListener('click', () => loadPuzzle('daily', dailySeed()));
$('#practice-btn').addEventListener('click', () => loadPuzzle('practice', seedInput.value.trim() || 'garden'));
seedInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); $('#practice-btn').click(); }
});
$('#shuffle-btn').addEventListener('click', () => {
  const next = `garden-${Math.floor(Math.random() * 9000 + 1000)}`;
  seedInput.value = next;
  loadPuzzle('practice', next);
});
$('#hint-btn').addEventListener('click', showHint);
$('#reset-btn').addEventListener('click', () => {
  clearHint();
  state = createState(puzzle);
  cursor = 0;
  render(0);
});

updateProgressBadge();
loadPuzzle('daily', dailySeed());
