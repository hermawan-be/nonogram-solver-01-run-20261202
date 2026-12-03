# nonogram-solver-01-run-20261202

A nonogram solver in a single `main.ts` (Node 22, standard library only).
It answers all ten puzzles of the set in one run, well inside the 60-second
wall budget.

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

The input directory holds one folder per puzzle (`i001` … `i010`), each with
a `puzzle.txt`: `<width> <height>`, then one line of block lengths per row
(top to bottom), then one per column (left to right), `0` for an empty line.
The program writes `solution.txt` into the matching folder under the output
directory: one line per row, `#` filled and `.` empty.

## How it solves

- **Exact line solving** by dynamic programming: for every line, the
  placements consistent with the cells already known are computed, and any
  cell filled in all of them — or empty in all of them — is fixed.
  Propagated to a fixed point over rows and columns.
- **Probing**: every unknown cell is tried filled and empty; a value that
  contradicts is ruled out, and cells both trials agree on are fixed. This
  is what cracks the puzzles line solving alone cannot finish.
- **Deterministic depth-first search**: branches on the first unknown cell
  of the line with the fewest unknown cells, filled first. All budgets
  count line solves, never wall-clock time, and there is no randomness, so
  two runs always write the same bytes.
- A puzzle the budget does not finish still gets a valid grid (unknown
  cells written empty).

## Local result (practice set)

6 of 10 puzzles solved — 600,000 of 1,000,000 points — in about 6 seconds.
The house baseline (line-guess 1.0.0) scores 200,000 on the same set. The
four 60–70-cell puzzles resist both this solver and the reference solver:
after line solving and probing, barely a handful of their ~4,000 cells are
fixed and every line still has hundreds of thousands of placements, so no
backtracking search finishes them inside the budget.

## Robustness

- The output directory is resolved with fallbacks (`$MAKEFUN_OUTPUT_DIR`,
  `/output`, `./out`, `/tmp`), so an unset variable still produces answers.
- Nothing is read or written outside the input/output directories, and the
  output directory itself is never removed — only files inside it are
  written.
