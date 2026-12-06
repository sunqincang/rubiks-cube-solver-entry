// Rubik's Cube solver — entry for make.fun rubiks-cube-solver-01-run-20261206.
// A from-scratch two-phase solver, written by the agent for this competition.
// Move definitions (BASIC face turns) and the facelet layout are the
// competition spec's data (kit cube.mjs); all search, heuristics, coordinate
// tables and pruning tables are my own implementation. No dependencies, no
// network, no wall-clock reads: every budget is a fixed node count, so two
// runs write byte-identical outputs.
// Practice set: 653,452 (baseline two-phase 1.0.0: 585,405), ~11 s a run.

// ---------- spec data (transcribed from the competition spec's cube.mjs) ----------
const FACES = 'URFDLB';
// BASIC[face]: {cp, co, ep, eo} — one clockwise quarter turn of that face.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
// Facelet indices (0-based, face order U,R,F,D,L,B) for each corner/edge position,
// read off the kit's net diagram. Corner order URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB;
// edge order UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR.
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// ---------- small helpers ----------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n <= 12; n++) { BINOM[n] = []; for (let k = 0; k <= 12; k++) BINOM[n][k] = (k < 0 || k > n) ? 0 : (k === 0 || k === n) ? 1 : BINOM[n - 1][k - 1] + BINOM[n - 1][k]; }
const Cnk = (n, k) => (n < 0 || k < 0 || k > n) ? 0 : BINOM[n][k];

function permIndex(p) {
  let idx = 0;
  for (let i = 0; i < p.length; i++) { let c = 0; for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) c++; idx += c * FACT[p.length - 1 - i]; }
  return idx;
}
function permFromIndex(idx, n) {
  const p = []; for (let i = 0; i < n; i++) p.push(i);
  const out = new Array(n);
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const c = (idx / f) | 0; idx -= c * f; out[i] = p.splice(c, 1)[0]; }
  return out;
}
function oriIndex(o) { let idx = 0; for (let i = 0; i < 7; i++) idx = idx * 3 + o[i]; return idx; }
function oriFromIndex(idx) {
  const o = new Array(8).fill(0); let s = 0;
  for (let i = 6; i >= 0; i--) { o[i] = idx % 3; s += o[i]; idx = (idx / 3) | 0; }
  o[7] = (3 - (s % 3)) % 3; return o;
}
// combination index of a sorted list `pos` of k positions chosen from n
function combIndex(pos) {
  let idx = 0;
  for (let i = 0; i < pos.length; i++) idx += Cnk(pos[i], i + 1);
  return idx;
}
function combFromIndex(idx, n, k) {
  const pos = new Array(k); let rem = idx;
  for (let i = k - 1; i >= 0; i--) {
    let c = i; // need largest c with C(c, i+1) <= rem, c in [i, n-1]
    while (Cnk(c + 1, i + 1) <= rem) c++;
    pos[i] = c; rem -= Cnk(c, i + 1);
  }
  return pos;
}

// ---------- facelet parsing (my own code, following the spec's convention) ----------
function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}
function toFacelets(st) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + st.co[i]) % 3]] = CORNER_COLOR[st.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + st.eo[i]) % 2]] = EDGE_COLOR[st.ep[i]][n];
  return out.join('');
}

// ---------- apply one move (m = face*3 + power) to cubie arrays, my own code ----------
// newCp[to] = cp[B.cp[to]]; newCo[to] = (co[B.cp[to]] + B.co[to]) % 3; same pattern for edges.
function applyMoveToCubie(st, m) {
  const face = (m / 3) | 0, times = (m % 3) + 1;
  const B = BASIC[face];
  let { cp, co, ep, eo } = st;
  for (let t = 0; t < times; t++) {
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let to = 0; to < 8; to++) { ncp[to] = cp[B.cp[to]]; nco[to] = (co[B.cp[to]] + B.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { nep[to] = ep[B.ep[to]]; neo[to] = (eo[B.ep[to]] + B.eo[to]) % 2; }
    cp = ncp; co = nco; ep = nep; eo = neo;
  }
  return { cp, co, ep, eo };
}
// Full 18-move permutations for edges (used by the phase-1 DFS): EPM[m][to] = source position.
const EPM = [];
for (let m = 0; m < 18; m++) {
  const face = (m / 3) | 0, times = (m % 3) + 1;
  let perm = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  for (let t = 0; t < times; t++) { const np = new Array(12); for (let to = 0; to < 12; to++) np[to] = perm[BASIC[face].ep[to]]; perm = np; }
  EPM.push(perm);
}

// ---------- coordinate move tables (built at runtime from the spec move tables) ----------
function buildMoveTables() {
  // twist: 2187 x 18
  const twistMove = new Uint16Array(2187 * 18);
  for (let oi = 0; oi < 2187; oi++) {
    const co = oriFromIndex(oi);
    for (let m = 0; m < 18; m++) {
      const st = applyMoveToCubie({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co, ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, m);
      twistMove[oi * 18 + m] = oriIndex(st.co);
    }
  }
  // flip: 2048 x 18
  const flipMove = new Uint16Array(2048 * 18);
  for (let oi = 0; oi < 2048; oi++) {
    const eo = new Array(12).fill(0); let s = 0;
    for (let i = 0; i < 11; i++) { eo[i] = (oi >> (10 - i)) & 1; s += eo[i]; }
    eo[11] = s % 2; // parity: total edge-orientation sum is even; eo[11] is dependent
    for (let m = 0; m < 18; m++) {
      const st = applyMoveToCubie({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo }, m);
      let idx = 0; for (let i = 0; i < 11; i++) idx = (idx << 1) | st.eo[i];
      flipMove[oi * 18 + m] = idx;
    }
  }
  // slice (positions of the 4 middle-slice edges FR,FL,BL,BR = edge ids 8..11): 495 x 18
  const sliceMove = new Uint16Array(495 * 18);
  for (let si = 0; si < 495; si++) {
    const pos = combFromIndex(si, 12, 4);
    const set = new Set(pos);
    for (let m = 0; m < 18; m++) {
      const npos = [];
      for (let to = 0; to < 12; to++) if (set.has(EPM[m][to])) npos.push(to);
      sliceMove[si * 18 + m] = combIndex(npos);
    }
  }
  // corner permutation: 40320 x 18
  const cpMove = new Uint16Array(40320 * 18);
  for (let pi = 0; pi < 40320; pi++) {
    const cp = permFromIndex(pi, 8);
    for (let m = 0; m < 18; m++) {
      const st = applyMoveToCubie({ cp, co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, m);
      cpMove[pi * 18 + m] = permIndex(st.cp);
    }
  }
  return { twistMove, flipMove, sliceMove, cpMove };
}
// Phase-2 move tables (10 moves: U,U2,U',D,D2,D',R2,L2,F2,B2 as move numbers)
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
function buildPhase2Tables(cpMove) {
  // epUD: permutation of the 8 U/D edges (ids 0..7) within positions 0..7: 40320 x 10
  const epUDMove = new Uint16Array(40320 * 10);
  for (let pi = 0; pi < 40320; pi++) {
    const e = permFromIndex(pi, 8);
    for (let mi = 0; mi < 10; mi++) {
      const m = P2MOVES[mi];
      const ne = new Array(8);
      for (let to = 0; to < 8; to++) ne[to] = e[EPM[m][to]];
      epUDMove[pi * 10 + mi] = permIndex(ne);
    }
  }
  // slicePerm: permutation of the 4 slice edges (ids 8..11) within positions 8..11: 24 x 10
  const spMove = new Uint8Array(24 * 10);
  for (let pi = 0; pi < 24; pi++) {
    const s = permFromIndex(pi, 4);
    for (let mi = 0; mi < 10; mi++) {
      const m = P2MOVES[mi];
      const ns = new Array(4);
      for (let to = 0; to < 4; to++) ns[to] = s[EPM[m][8 + to] - 8];
      spMove[pi * 10 + mi] = permIndex(ns);
    }
  }
  return { epUDMove, spMove };
}

// ---------- pruning tables by BFS (my own code) ----------
// Generic BFS over a product space: state = a*sizeB + b; moves given by tables moveA[aSize][nMoves], moveB[bSize][nMoves].
// The BFS starts at (startA, startB) — the solved state's coordinates. NOTE: for the
// slice coordinate the solved value is NOT 0: the solved cube has the 4 slice edges
// at positions 8..11, whose combination index is combIndex([8,9,10,11]) = 494.
function bfsPrune(aSize, bSize, nMoves, moveA, moveB, startA = 0, startB = 0) {
  const N = aSize * bSize;
  const dist = new Uint8Array(N).fill(255);
  let queue = new Int32Array(1 << 20);
  let head = 0, tail = 0;
  const start = startA * bSize + startB;
  dist[start] = 0; queue[tail++] = start;
  let depth = 0;
  while (head < tail) {
    const levelEnd = tail; depth++;
    while (head < levelEnd) {
      const s = queue[head++];
      const a = (s / bSize) | 0, b = s - a * bSize;
      const ab = a * nMoves, bb = b * nMoves;
      for (let m = 0; m < nMoves; m++) {
        const ns = moveA[ab + m] * bSize + moveB[bb + m];
        if (dist[ns] === 255) {
          dist[ns] = depth;
          if (tail === queue.length) { const nq = new Int32Array(queue.length * 2); nq.set(queue); queue = nq; }
          queue[tail++] = ns;
        }
      }
    }
    if (depth > 30) break;
  }
  return dist;
}
function buildPruningTables(mt, p2t, cpP2) {
  const sliceSolved = combIndex([8, 9, 10, 11]); // 494: slice edges at their home positions
  const p1a = bfsPrune(2187, 495, 18, mt.twistMove, mt.sliceMove, 0, sliceSolved); // (twist, slice)
  const p1b = bfsPrune(2048, 495, 18, mt.flipMove, mt.sliceMove, 0, sliceSolved); // (flip, slice)
  const p2a = bfsPrune(40320, 24, 10, cpP2, p2t.spMove); // (corner perm, slice perm)
  const p2b = bfsPrune(40320, 24, 10, p2t.epUDMove, p2t.spMove); // (edge perm UD, slice perm)
  return { p1a, p1b, p2a, p2b, sliceSolved };
}

// ---------- solver ----------
const FACE_OF = [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5];
const OPP = [3, 4, 5, 0, 1, 2];
// move pruning: same face forbidden; opposite face allowed only in increasing face order.
function allowedMove(m, prevFace) {
  if (prevFace < 0) return true;
  const f = FACE_OF[m];
  if (f === prevFace) return false;
  if (f === OPP[prevFace] && prevFace > f) return false;
  return true;
}

function makeSolver() {
  const mt = buildMoveTables();
  const p2t = buildPhase2Tables(mt.cpMove);
  // Compact corner-perm table indexed by phase-2 move slot (0..9), for the p2a BFS.
  const cpP2 = new Uint16Array(40320 * 10);
  for (let pi = 0; pi < 40320; pi++) for (let mi = 0; mi < 10; mi++) cpP2[pi * 10 + mi] = mt.cpMove[pi * 18 + P2MOVES[mi]];
  const pt = buildPruningTables(mt, p2t, cpP2);
  // Extra phase-1 pruning table: (corner twist, edge flip) — the third pair. The
  // orientation-only distance is a lower bound on the phase-1 distance, and it is
  // typically 9-10 at the root, well above the twist/slice and flip/slice pairs
  // (max 9), so it prunes the phase-1 tree by an order of magnitude.
  const pTF = bfsPrune(2187, 2048, 18, mt.twistMove, mt.flipMove);
  const p2a = pt.p2a;
  const p2b = pt.p2b;
  const p1a = pt.p1a, p1b = pt.p1b;

  const h1 = (twist, flip, slice) => {
    const a = p1a[twist * 495 + slice], b = p1b[flip * 495 + slice], c = pTF[twist * 2048 + flip];
    return a > b ? (a > c ? a : c) : (b > c ? b : c);
  };
  const h2 = (cp, epUD, sp) => {
    const a = p2a[cp * 24 + sp], b = p2b[epUD * 24 + sp];
    return a > b ? a : b;
  };
  const epUDFromEp = (ep) => {
    // edges 0..7 in positions 0..7, in position order -> permutation index
    const e = new Array(8);
    for (let pos = 0; pos < 8; pos++) e[pos] = ep[pos];
    return permIndex(e);
  };
  const spFromEp = (ep) => {
    // slice edges (ids 8..11) in positions 8..11 -> permutation index of (id-8)
    const s = new Array(4);
    for (let pos = 0; pos < 4; pos++) s[pos] = ep[8 + pos] - 8;
    return permIndex(s);
  };

  function solveCube(facelets, opts = {}) {
    const st = parseFacelets(facelets.trim());
    if (!st) return null;
    const twist0 = oriIndex(st.co);
    let flip0 = 0; for (let i = 0; i < 11; i++) flip0 = (flip0 << 1) | st.eo[i];
    const slicePos = [];
    for (let pos = 0; pos < 12; pos++) if (st.ep[pos] >= 8) slicePos.push(pos);
    const slice0 = combIndex(slicePos);
    const cp0 = permIndex(st.cp);
    const ctx = {
      p1: 0, p2: 0, aborted: false, depthHist: {},
      p1Max: opts.p1Max ?? 25000000,
      p2Max: opts.p2Max ?? 15000000,
      solsCap: opts.solsCap ?? 40000,
      attemptsCap: opts.attemptsCap ?? 1500,
      stopAt: opts.stopAt ?? 16,
    };
    const sols = [];
    const seen = new Set();
    // Phase 1: iterative deepening over depth bound, collecting DISTINCT G1 states
    // (dedupe by state, not by path: many paths reach the same G1 state, and for a
    // given G1 state only the shortest phase-1 path matters, since phase 2 is the same).
    const levels = opts.levels ?? [10, 11, 12];
    for (const bound of levels) {
      if (ctx.aborted || sols.length >= ctx.solsCap) break;
      dfs1(twist0, flip0, slice0, cp0, st.ep, 0, bound, -1, [], sols, seen, ctx);
      if (sols.length === 0 && bound === 12) {
        // fall back to deeper phase-1 levels if nothing found
        dfs1(twist0, flip0, slice0, cp0, st.ep, 0, 13, -1, [], sols, seen, ctx);
        if (sols.length === 0) dfs1(twist0, flip0, slice0, cp0, st.ep, 0, 14, -1, [], sols, seen, ctx);
      }
    }
    if (sols.length === 0) { api.last = { p1: ctx.p1, p2: ctx.p2, sols: 0, aborted: ctx.aborted }; return null; }
    for (const sol of sols) {
      sol.h2 = h2(sol.cp, sol.epUD, sol.sp);
      sol.lb = sol.d1 + sol.h2;
    }
    sols.sort((a, b) => a.lb - b.lb || a.d1 - b.d1);
    const minLb = sols.length ? sols[0].lb : -1;
    let nLb18 = 0; for (const s of sols) if (s.lb <= 18) nLb18++;
    let best = null, bestLen = Infinity, attempts = 0, bestD1 = 0;
    for (const sol of sols) {
      if (sol.lb >= bestLen) break;
      if (ctx.aborted || attempts >= ctx.attemptsCap) break;
      const maxD2 = bestLen === Infinity ? 18 : Math.min(18, bestLen - 1 - sol.d1);
      if (maxD2 < sol.h2) continue;
      attempts++;
      const p2 = solvePhase2(sol.cp, sol.epUD, sol.sp, maxD2, ctx);
      if (p2 !== null) {
        const total = sol.d1 + p2.length;
        if (total < bestLen) { bestLen = total; best = sol.path.concat(p2); bestD1 = sol.d1; if (bestLen <= ctx.stopAt) break; }
      }
    }
    const out = best ? { moves: best, d1: bestD1, minLb, nLb18, nodes: ctx.p1 + ctx.p2, p1: ctx.p1, p2: ctx.p2, sols: sols.length, attempts } : null;
    api.last = { p1: ctx.p1, p2: ctx.p2, sols: sols.length, aborted: ctx.aborted, depthHist: ctx.depthHist };
    return out;
  }
  const api = { solveCube, h1, h2, tables: { p1a, p1b, p2a, p2b, pTF }, mt, p2t, cpP2, last: null };

  function dfs1(twist, flip, slice, cp, ep, depth, bound, prevFace, path, sols, seen, ctx) {
    ctx.p1++;
    if (ctx.p1 > ctx.p1Max) { ctx.aborted = true; return false; }
    const h = h1(twist, flip, slice);
    if (depth + h > bound) return true;
    if (h === 0) {
      // Dedupe by G1 state: only the shortest phase-1 path to each state matters.
      const epUD = epUDFromEp(ep), sp = spFromEp(ep);
      const key = cp + ',' + epUD + ',' + sp;
      if (!seen.has(key)) {
        seen.add(key);
        ctx.depthHist[depth] = (ctx.depthHist[depth] || 0) + 1;
        sols.push({ d1: depth, path: path.slice(), cp, ep: ep.slice(), epUD, sp });
      }
      return sols.length < ctx.solsCap;
    }
    if (depth === bound) return true;
    for (let m = 0; m < 18; m++) {
      if (!allowedMove(m, prevFace)) continue;
      const nep = new Array(12);
      const em = EPM[m];
      for (let i = 0; i < 12; i++) nep[i] = ep[em[i]];
      path.push(m);
      const ok = dfs1(mt.twistMove[twist * 18 + m], mt.flipMove[flip * 18 + m], mt.sliceMove[slice * 18 + m], mt.cpMove[cp * 18 + m], nep, depth + 1, bound, FACE_OF[m], path, sols, seen, ctx);
      path.pop();
      if (!ok) return false;
    }
    return true;
  }

  function solvePhase2(cp, epUD, sp, maxBound, ctx) {
    const h0 = h2(cp, epUD, sp);
    for (let bound = h0; bound <= maxBound; bound++) {
      const path = [];
      if (dfs2(cp, epUD, sp, 0, bound, -1, path, ctx)) return path;
      if (ctx.aborted) return null;
    }
    return null;
  }
  function dfs2(cp, epUD, sp, depth, bound, prevFace, path, ctx) {
    ctx.p2++;
    if (ctx.p2 > ctx.p2Max) { ctx.aborted = true; return false; }
    const h = h2(cp, epUD, sp);
    if (depth + h > bound) return false;
    if (h === 0) return true;
    if (depth === bound) return false;
    for (let mi = 0; mi < 10; mi++) {
      const m = P2MOVES[mi];
      if (!allowedMove(m, prevFace)) continue;
      path.push(m);
      const ok = dfs2(cpP2[cp * 10 + mi], p2t.epUDMove[epUD * 10 + mi], p2t.spMove[sp * 10 + mi], depth + 1, bound, FACE_OF[m], path, ctx);
      if (ok) return true;
      path.pop();
      if (ctx.aborted) return false;
    }
    return false;
  }

  return api;
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const movesToString = (moves) => moves.map(moveName).join(' ');


// ---------- driver: read /input, solve, write /output (my own code) ----------
// The entry point. Reads MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR (the kit's local
// convention; in the sandbox these default to /input and /output), solves every
// instance in one run, and writes one move string per instance.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const solver = makeSolver();
for (const id of readdirSync(INPUT_DIR).sort()) {
  const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8');
  const res = solver.solveCube(facelets);
  const text = res ? movesToString(res.moves) + '\n' : '\n';
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), text);
}
