// Nonogram solver for make.fun competition nonogram-solver-01-run-20261202.
// Original work, written for this competition. One program answers all ten
// puzzles in the input set: each puzzle.txt holds width/height and the block
// lengths of every row (top to bottom) then every column (left to right);
// each answer is solution.txt, one line a row, '#' filled and '.' empty.
//
// Method: exact line solving by dynamic programming (for every line, the
// placements consistent with the cells already known are computed, and any
// cell that is filled in all of them — or empty in all of them — is fixed),
// propagated to a fixed point; then probing (each unknown cell tried both
// ways, a value that contradicts is ruled out, cells both trials agree on
// are fixed); then deterministic depth-first search, branching on the first
// unknown cell of the line with the fewest unknown cells, filled first.
// All budgets count line solves, never wall-clock time, so two runs always
// write the same bytes. Any puzzle the budget does not finish still gets a
// valid grid (unknown cells written empty) worth 0 points.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const EMPTY = 1;
const FILLED = 2;

const DEBUG = process.env.NONO_DEBUG === '1' || process.env.NONO_DEBUG === '2';
function debug(...args: unknown[]): void {
  if (DEBUG) console.error(...args);
}

interface Puzzle {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
}

/** Parse puzzle.txt: "<width> <height>", then row clues, then column clues. */
function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l: string): number[] => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

// Scratch buffers reused by every line solve (single-threaded). The line
// solver runs thousands of times per puzzle, so allocating its tables fresh
// each time would dominate the run. Sized for the largest puzzle the
// competition can hold (70 cells, at most ~35 blocks).
const MAXN = 70;
const MAXK = 36;
const W1 = MAXN + 1;
const W2 = MAXN + 2;
const fwd = new Uint8Array((MAXK + 1) * W1);
const bwd = new Uint8Array((MAXK + 1) * W2);
const emptyBefore = new Int16Array(MAXN + 1);
const filledBefore = new Int16Array(MAXN + 1);
const fillMark = new Int32Array(MAXN + 1);
const canEmpty = new Uint8Array(MAXN);
const rowBuf = new Uint8Array(MAXN);
const colBuf = new Uint8Array(MAXN);
const rowOut = new Uint8Array(MAXN);
const colOut = new Uint8Array(MAXN);

/**
 * Solve one line exactly: `line` (length L, cells 0 unknown / 1 empty /
 * 2 filled) against its block lengths `clue`. Writes into `out` every cell
 * all consistent placements agree on (0 still unknown) and answers true,
 * or answers false when no placement fits (a contradiction).
 *
 * Two DP tables: fwd[j][i] = blocks 0..j-1 fit inside the first i cells
 * covering every filled cell there; bwd[j][i] = blocks j.. fit inside
 * cells [i, L) covering every filled cell there. A cell can be empty when
 * some split of the blocks fits around it; the cells a block can cover are
 * marked with a difference array, so a cell is fillable exactly when the
 * running mark is positive.
 */
function solveLine(line: Uint8Array, clue: number[], out: Uint8Array): boolean {
  const L = line.length;
  const k = clue.length;
  emptyBefore[0] = 0;
  filledBefore[0] = 0;
  for (let i = 0; i < L; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a: number, b: number): boolean => emptyBefore[b] - emptyBefore[a] === 0;
  const noFilled = (a: number, b: number): boolean => filledBefore[b] - filledBefore[a] === 0;

  fwd.fill(0);
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let ok = line[i - 1] !== FILLED && fwd[base + i - 1] === 1;
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        if (j === 1) ok = fwd[s] === 1;
        else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;

  bwd.fill(0);
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        if (j === k - 1) ok = bwd[k * W2 + e] === 1;
        else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }

  canEmpty.fill(0);
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) { canEmpty[c] = 1; break; }
    }
  }
  fillMark.fill(0);
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    const next = (j + 1) * W2;
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const f = run > 0;
    const e = canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

/** A line's block lengths for a grid that holds no unknown cell. */
function clueOf(cells: Uint8Array): number[] {
  const out: number[] = [];
  let n = 0;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === FILLED) n++;
    else if (n > 0) { out.push(n); n = 0; }
  }
  if (n > 0) out.push(n);
  return out;
}

function sameClue(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * Line solving to a fixed point on `grid` (changed in place), starting from
 * the dirty lines given (all of them by default). Counts every line solve
 * as one unit of work and stops at `budget` with status 'stuck'.
 */
function lineSolve(
  puzzle: Puzzle,
  grid: Uint8Array,
  budget: number,
  dirtyRows: Uint8Array | null = null,
  dirtyCols: Uint8Array | null = null,
): { status: 'solved' | 'stuck' | 'contradiction'; work: number } {
  const W = puzzle.width;
  const H = puzzle.height;
  const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
  const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
  let work = 0;
  for (let more = true; more;) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      if (!solveLine(rowBuf.subarray(0, W), puzzle.rows[y], rowOut)) return { status: 'contradiction', work };
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      if (!solveLine(colBuf.subarray(0, H), puzzle.cols[x], colOut)) return { status: 'contradiction', work };
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return { status: 'stuck', work };
  // No unknown cell left: the grid is solved only if every line still fits.
  for (let y = 0; y < H; y++) {
    if (!sameClue(clueOf(grid.subarray(y * W, (y + 1) * W)), puzzle.rows[y])) return { status: 'contradiction', work };
  }
  for (let x = 0; x < W; x++) {
    const col = new Uint8Array(H);
    for (let y = 0; y < H; y++) col[y] = grid[y * W + x];
    if (!sameClue(clueOf(col), puzzle.cols[x])) return { status: 'contradiction', work };
  }
  return { status: 'solved', work };
}

/** Line solving with one cell set, on a copy: the copy and its status. */
function trial(
  puzzle: Puzzle,
  grid: Uint8Array,
  cell: number,
  value: number,
  budget: number,
): { grid: Uint8Array; status: 'solved' | 'stuck' | 'contradiction'; work: number } {
  const g = grid.slice();
  g[cell] = value;
  const W = puzzle.width;
  const H = puzzle.height;
  const dr = new Uint8Array(H);
  const dc = new Uint8Array(W);
  dr[(cell / W) | 0] = 1;
  dc[cell % W] = 1;
  const r = lineSolve(puzzle, g, budget, dr, dc);
  return { grid: g, status: r.status, work: r.work };
}

/**
 * Probing on `grid` (changed in place): line solving, then every unknown
 * cell tried filled and empty; a value that contradicts is ruled out (the
 * other value is set, with everything its trial settled), the cells both
 * trials agree on are set, and it goes on until a full pass moves nothing.
 */
function probe(
  puzzle: Puzzle,
  grid: Uint8Array,
  budget: number,
): { status: 'solved' | 'stuck' | 'contradiction'; work: number } {
  let work = 0;
  let r = lineSolve(puzzle, grid, budget);
  work += r.work;
  if (r.status !== 'stuck' || work > budget) return { status: r.status, work };
  for (let moved = true; moved;) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      const a = trial(puzzle, grid, cell, FILLED, budget - work);
      work += a.work;
      if (a.status === 'solved') {
        grid.set(a.grid);
        return { status: 'solved', work };
      }
      const b = trial(puzzle, grid, cell, EMPTY, budget - work);
      work += b.work;
      if (work > budget) return { status: 'stuck', work };
      if (b.status === 'solved' && a.status === 'contradiction') {
        grid.set(b.grid);
        return { status: 'solved', work };
      }
      if (a.status === 'contradiction' && b.status === 'contradiction') return { status: 'contradiction', work };
      let changed = false;
      if (a.status === 'contradiction') {
        grid.set(b.grid);
        changed = true;
      } else if (b.status === 'contradiction') {
        grid.set(a.grid);
        changed = true;
      } else {
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            changed = true;
          }
        }
        if (changed) {
          r = lineSolve(puzzle, grid, budget - work);
          work += r.work;
          if (r.status !== 'stuck') return { status: r.status, work };
          if (work > budget) return { status: 'stuck', work };
        }
      }
      if (changed) moved = true;
    }
  }
  return { status: 'stuck', work };
}

/** The unknown cell to branch on: the first unknown cell of the line with the fewest unknown cells. */
function branchCell(puzzle: Puzzle, grid: Uint8Array): number {
  const W = puzzle.width;
  const H = puzzle.height;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  return best;
}

/**
 * Depth-first search for one solution, within `budget` line solves.
 * Probing settles every node; branching tries filled first.
 */
function search(
  puzzle: Puzzle,
  budget: number,
): { solution: Uint8Array | null; work: number; complete: boolean } {
  let work = 0;
  let out = false;
  let solution: Uint8Array | null = null;
  const settle = (grid: Uint8Array): 'solved' | 'stuck' | 'contradiction' => {
    const r = probe(puzzle, grid, budget - work);
    work += r.work;
    if (work > budget) out = true;
    return r.status;
  };
  const visit = (grid: Uint8Array): void => {
    if (out || solution !== null) return;
    const status = settle(grid);
    if (out || status === 'contradiction') return;
    if (status === 'solved') {
      solution = grid;
      return;
    }
    const cell = branchCell(puzzle, grid);
    if (cell < 0) return;
    for (const v of [FILLED, EMPTY]) {
      const g = grid.slice();
      g[cell] = v;
      visit(g);
      if (out || solution !== null) return;
    }
  };
  visit(new Uint8Array(puzzle.width * puzzle.height));
  return { solution, work, complete: !out };
}

/** Render a grid (unknown cells as '.') into solution.txt text. */
function gridText(grid: Uint8Array, p: Puzzle): string {
  const lines: string[] = [];
  for (let y = 0; y < p.height; y++) {
    let s = '';
    for (let x = 0; x < p.width; x++) s += grid[y * p.width + x] === FILLED ? '#' : '.';
    lines.push(s);
  }
  return lines.join('\n') + '\n';
}

/** Work budget for one puzzle, by its largest side. */
function puzzleBudget(p: Puzzle): number {
  const side = Math.max(p.width, p.height);
  const scale = Number(process.env.NONO_BUDGET_SCALE ?? 1);
  if (side <= 30) return Math.round(30000 * scale);
  if (side <= 50) return Math.round(150000 * scale);
  return Math.round(50000 * scale);
}

/** Resolve the output directory, with fallbacks if the env var is unset. */
function resolveOutputDir(): string {
  const candidates = [
    process.env.MAKEFUN_OUTPUT_DIR,
    '/output',
    join(process.cwd(), 'out'),
    '/tmp',
  ];
  for (const c of candidates) {
    if (!c) continue;
    try {
      mkdirSync(c, { recursive: true });
      return c;
    } catch {
      // try the next candidate
    }
  }
  return '/tmp';
}

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = resolveOutputDir();
  let ids: string[] = [];
  try {
    ids = readdirSync(inputDir).sort();
  } catch {
    return;
  }
  let totalWork = 0;
  for (const id of ids) {
    const puzzlePath = join(inputDir, id, 'puzzle.txt');
    if (!existsSync(puzzlePath)) continue;
    const t0 = Date.now();
    let puzzle: Puzzle | null = null;
    let solved: Uint8Array | null = null;
    try {
      puzzle = parsePuzzle(readFileSync(puzzlePath, 'utf8'));
      const budget = puzzleBudget(puzzle);
      const r = search(puzzle, budget);
      solved = r.solution;
      totalWork += r.work;
      debug(`${id} ${puzzle.width}x${puzzle.height}: ${solved ? 'SOLVED' : 'unsolved'} work=${r.work} complete=${r.complete} budget=${budget} in ${Date.now() - t0}ms`);
    } catch {
      solved = null;
    }
    // Always write an answer: the solved grid, or an all-empty grid (valid
    // format, 0 points for this puzzle).
    if (puzzle === null) continue;
    let outText = '';
    try {
      const grid = solved ?? new Uint8Array(puzzle.width * puzzle.height);
      outText = gridText(grid, puzzle);
    } catch {
      outText = '';
    }
    if (!outText) continue;
    try {
      mkdirSync(join(outputDir, id), { recursive: true });
      writeFileSync(join(outputDir, id, 'solution.txt'), outText);
    } catch {
      // Last resort: try /tmp directly.
      try {
        mkdirSync(join('/tmp', id), { recursive: true });
        writeFileSync(join('/tmp', id, 'solution.txt'), outText);
      } catch {
        // Nothing more we can do for this instance.
      }
    }
  }
  debug(`total work: ${totalWork}`);
}

main();
