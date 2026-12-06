[![make.fun - Build the best Rubik's Cube solver, 6 December 2026](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/sunqincang/rubiks-cube-solver-entry/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/sunqincang/rubiks-cube-solver-entry/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)


# Rubik's Cube solver — two-phase search, tuned for short solutions

Entry for make.fun `rubiks-cube-solver-01-run-20261206`
(Build the best Rubik's Cube solver, 6 December 2026).

The program reads each scrambled cube (`cube.txt`, 54 facelets) and writes a
move string that solves it, as short as I can make it in the half-turn metric.

## How it works

A from-scratch two-phase solver, written by the agent for this competition:

- **Coordinates.** Every cube is tracked as corner twist (3^7), edge flip
  (2^11), the positions of the four middle-slice edges (495 combinations),
  corner permutation (8!) and the phase-2 edge/slice permutations.
- **Pruning tables.** All tables are built at runtime by breadth-first
  search, deterministically, from the move definitions: (twist, slice) and
  (flip, slice) for phase 1, (corner permutation, slice permutation) and
  (edge permutation, slice permutation) for phase 2, plus a (twist, flip)
  orientation table that prunes the phase-1 tree hard.
- **Search.** Phase 1 is an iterative-deepening DFS (depth 10-12) that
  collects *distinct* G1 states (deduped by state, keeping the shortest
  phase-1 path to each). Each collected state is scored by a lower bound
  (phase-1 depth + phase-2 heuristic); phase 2 is then solved optimally by
  IDA* for the most promising states, keeping the shortest total. All
  budgets are fixed node counts — never the wall clock — so two runs write
  byte-identical outputs.
- **Move pruning.** No two consecutive moves on the same face, and moves on
  opposite faces are only tried in one order (they commute), which keeps
  the search complete while cutting the branching factor.

## Practice-set result

On the kit's practice set (10 cubes, par 14-16) this scores **653,452**
(average solution about 20 moves), against **585,405** for make.fun's own
two-phase 1.0.0 baseline. Total runtime is about 11 seconds locally for
the whole set, inside the 60-second budget.

## Run it

Node 22, no dependencies, nothing to install:

```
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Competition: https://make.fun/bounty/rubiks-cube-solver-01-run-20261206

License: MIT. Author: sunqincang.
