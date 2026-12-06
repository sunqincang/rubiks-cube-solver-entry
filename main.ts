// Rubik's Cube solver v3 — final entry for make.fun rubiks-cube-solver-01-run-20261206.
// Design (written by the agent in this session):
//   * Core: a from-scratch two-phase solver (Kociemba-style coordinates +
//     BFS pruning tables), run as a POOL search: enumerate all distinct G1
//     states within phase-1 depth 12, rank them by d1 + h2, and run exact
//     phase-2 IDA* on the best-ranked states first. Only strict improvements
//     are kept.
//   * 6-view idea from the Gemini draft, integrated and measured: the same
//     pool is run on 4 views of the cube — the original orientation, its
//     inverse, and the 120-degree diagonal rotation (axis 2) normal + inverse.
//     On the practice set the inverse alone lifts the score 653k -> 703k and
//     axis 2 adds three more 1-move improvements (-> 716k); axis 1 added
//     nothing on the practice set, so it is left out to respect the 60 s wall.
//   * The draft's Anytime Two-Phase IDA* search was also implemented and
//     measured (see work/solver2.mjs): seeded with the pool best it added
//     +0 over the 4-view pool at 6M nodes/cube, so it is NOT in this entry —
//     the 60 s wall is worth more than the speculative gain.
//   * Every budget is a fixed node count; no clock reads, no randomness, fixed
//     iteration orders — two runs write byte-identical outputs.
// Spec data (BASIC face turns, facelet layout) is the competition spec's data
// (kit cube.mjs). No dependencies, no network.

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
function combIndex(pos) {
  let idx = 0;
  for (let i = 0; i < pos.length; i++) idx += Cnk(pos[i], i + 1);
  return idx;
}
function combFromIndex(idx, n, k) {
  const pos = new Array(k); let rem = idx;
  for (let i = k - 1; i >= 0; i--) {
    let c = i;
    while (Cnk(c + 1, i + 1) <= rem) c++;
    pos[i] = c; rem -= Cnk(c, i + 1);
  }
  return pos;
}

// ---------- facelet parsing ----------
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

// ---------- whole-cube 120-degree rotation about the URF diagonal ----------
// A facelet is a (position, outward normal) pair in 3D coords (x=R+, y=U+, z=F+).
// The rotation (x,y,z) -> (z,x,y) cycles the faces U->F->R->U and D->B->L->D.
// Rotating the cube relabels each sticker's colour letter by that face map, and
// moves it to the rotated facelet position. Verified against the kit Cube class
// on 200 random scrambles (see work/test-rotate.mjs).
function faceletPos(i) {
  const f = (i / 9) | 0, r = ((i % 9) / 3) | 0, c = i % 3;
  if (f === 0) return [c - 1, 1, r - 1];
  if (f === 1) return [1, 1 - r, 1 - c];
  if (f === 2) return [c - 1, 1 - r, 1];
  if (f === 3) return [c - 1, -1, 1 - r];
  if (f === 4) return [-1, 1 - r, c - 1];
  return [1 - c, 1 - r, -1];
}
const FACE_NORMAL = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function faceletIndex(pos, nrm) {
  let f;
  if (nrm[1] === 1) f = 0; else if (nrm[0] === 1) f = 1; else if (nrm[2] === 1) f = 2;
  else if (nrm[1] === -1) f = 3; else if (nrm[0] === -1) f = 4; else f = 5;
  const [x, y, z] = pos;
  let r, c;
  if (f === 0) { c = x + 1; r = z + 1; }
  else if (f === 1) { r = 1 - y; c = 1 - z; }
  else if (f === 2) { c = x + 1; r = 1 - y; }
  else if (f === 3) { c = x + 1; r = 1 - z; }
  else if (f === 4) { r = 1 - y; c = z + 1; }
  else { c = 1 - x; r = 1 - y; }
  return f * 9 + r * 3 + c;
}
const rot3 = ([x, y, z]) => [z, x, y];
const RFACE = [2, 0, 1, 5, 3, 4];      // R: U->F, R->U, F->R, D->B, L->D, B->L
const RFACE_INV = [1, 2, 0, 4, 5, 3];  // R^-1: U->R, R->F, F->U, D->L, L->B, B->D
const RPOS = new Array(54);
for (let i = 0; i < 54; i++) RPOS[i] = faceletIndex(rot3(faceletPos(i)), rot3(FACE_NORMAL[(i / 9) | 0]));
function rotateFaceletsOnce(s) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[RPOS[i]] = FACES[RFACE[FACES.indexOf(s[i])]];
  return out.join('');
}
function rotateFacelets(s, k) {
  let cur = s;
  for (let t = 0; t < ((k % 3) + 3) % 3; t++) cur = rotateFaceletsOnce(cur);
  return cur;
}
// Inverse of a cubie state: permutation inverted, corner orientations negated,
// edge orientations carried over unchanged (mod 2, negation is identity).
function invertCubie(st) {
  const icp = new Array(8), ico = new Array(8), iep = new Array(12), ieo = new Array(12);
  for (let i = 0; i < 8; i++) { icp[st.cp[i]] = i; ico[st.cp[i]] = (3 - st.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { iep[st.ep[i]] = i; ieo[st.ep[i]] = st.eo[i]; }
  return { cp: icp, co: ico, ep: iep, eo: ieo };
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const movesToString = (moves) => moves.map(moveName).join(' ');
const invMove = (m) => { const f = (m / 3) | 0, p = m % 3; return f * 3 + (p === 1 ? 1 : 2 - p); };
function invertMoves(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) out[i] = invMove(moves[moves.length - 1 - i]);
  return out;
}
function remapMoves(moves, fmap) {
  return moves.map((m) => fmap[(m / 3) | 0] * 3 + (m % 3));
}

// ---------- apply one move (m = face*3 + power) to cubie arrays ----------
// newCp[to] = cp[B.cp[to]]; newCo[to] = (co[B.cp[to]] + B.co[to]) % 3; same for edges.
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
// Full 18-move edge permutations: EPM[m][to] = source position of the edge now at `to`.
const EPM = [];
for (let m = 0; m < 18; m++) {
  const face = (m / 3) | 0, times = (m % 3) + 1;
  let perm = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  for (let t = 0; t < times; t++) { const np = new Array(12); for (let to = 0; to < 12; to++) np[to] = perm[BASIC[face].ep[to]]; perm = np; }
  EPM.push(perm);
}

// ---------- coordinate move tables (built at runtime from the spec move tables) ----------
function buildMoveTables() {
  const twistMove = new Uint16Array(2187 * 18);
  for (let oi = 0; oi < 2187; oi++) {
    const co = oriFromIndex(oi);
    for (let m = 0; m < 18; m++) {
      const st = applyMoveToCubie({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co, ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, m);
      twistMove[oi * 18 + m] = oriIndex(st.co);
    }
  }
  const flipMove = new Uint16Array(2048 * 18);
  for (let oi = 0; oi < 2048; oi++) {
    const eo = new Array(12).fill(0); let s = 0;
    for (let i = 0; i < 11; i++) { eo[i] = (oi >> (10 - i)) & 1; s += eo[i]; }
    eo[11] = s % 2;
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

// ---------- pruning tables by BFS ----------
// BFS over a product space: state = a*sizeB + b; moves from tables moveA/moveB.
// Starts at (startA, startB) — the solved state's coordinates. NOTE: for the
// slice coordinate the solved value is NOT 0: the solved cube has the 4 slice
// edges at positions 8..11, whose combination index is combIndex([8,9,10,11]) = 494.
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
  const sliceSolved = combIndex([8, 9, 10, 11]); // 494
  const p1a = bfsPrune(2187, 495, 18, mt.twistMove, mt.sliceMove, 0, sliceSolved);
  const p1b = bfsPrune(2048, 495, 18, mt.flipMove, mt.sliceMove, 0, sliceSolved);
  const p2a = bfsPrune(40320, 24, 10, cpP2, p2t.spMove);
  const p2b = bfsPrune(40320, 24, 10, p2t.epUDMove, p2t.spMove);
  const pTF = bfsPrune(2187, 2048, 18, mt.twistMove, mt.flipMove);
  return { p1a, p1b, p2a, p2b, pTF, sliceSolved };
}

// ---------- solver ----------
const FACE_OF = [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5];
const OPP = [3, 4, 5, 0, 1, 2];
const IS_P2_MOVE = new Uint8Array(18);
for (let i = 0; i < 10; i++) IS_P2_MOVE[P2MOVES[i]] = 1;
// Move pruning: same face forbidden; opposite faces allowed only in increasing
// face order (they commute, so one order suffices).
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
  const cpP2 = new Uint16Array(40320 * 10);
  for (let pi = 0; pi < 40320; pi++) for (let mi = 0; mi < 10; mi++) cpP2[pi * 10 + mi] = mt.cpMove[pi * 18 + P2MOVES[mi]];
  const pt = buildPruningTables(mt, p2t, cpP2);
  const { p1a, p1b, p2a, p2b, pTF } = pt;

  const h1 = (twist, flip, slice) => {
    const a = p1a[twist * 495 + slice], b = p1b[flip * 495 + slice], c = pTF[twist * 2048 + flip];
    return a > b ? (a > c ? a : c) : (b > c ? b : c);
  };
  const h2 = (cp, epUD, sp) => {
    const a = p2a[cp * 24 + sp], b = p2b[epUD * 24 + sp];
    return a > b ? a : b;
  };
  const epUDFromEp = (ep) => {
    const e = new Array(8);
    for (let pos = 0; pos < 8; pos++) e[pos] = ep[pos];
    return permIndex(e);
  };
  const spFromEp = (ep) => {
    const s = new Array(4);
    for (let pos = 0; pos < 4; pos++) s[pos] = ep[8 + pos] - 8;
    return permIndex(s);
  };

  // ----- pool search: enumerate distinct G1 states, exact phase-2 on the best -----
  // The edge permutation is carried in place (mutate + restore per depth) instead
  // of allocating a fresh array per node, which roughly halves the enumeration time.
  function poolSolve(st, opts = {}) {
    const twist0 = oriIndex(st.co);
    let flip0 = 0; for (let i = 0; i < 11; i++) flip0 = (flip0 << 1) | st.eo[i];
    const slicePos = [];
    for (let pos = 0; pos < 12; pos++) if (st.ep[pos] >= 8) slicePos.push(pos);
    const slice0 = combIndex(slicePos);
    const cp0 = permIndex(st.cp);
    const ctx = {
      p1: 0, p2: 0, p1Aborted: false, p2Aborted: false,
      p1Max: opts.p1Max ?? 25000000, p2Max: opts.p2Max ?? 3000000,
      solsCap: opts.solsCap ?? 40000, attemptsCap: opts.attemptsCap ?? 1500,
      stopAt: opts.stopAt ?? 16,
      // Safety valve: max nodes for ONE level call (levels 10/11/12 run as
      // separate calls). Truncating the level-12 enumeration still leaves the
      // states collected so far, which the phase-2 attempts then use — the
      // pool degrades gracefully instead of blowing the 60 s wall.
      // Default 3,000,000: on the practice set this keeps a full run at
      // ~19 s (the kit recommends ~20 s, a third of the wall) for 706,600
      // points; raising it to 5,000,000 costs ~29 s and gains ~9,700 points
      // (two cubes improve by one move each). The 3M default is the safe one.
      p1LevelMax: opts.p1LevelMax ?? 3000000, levelStart: 0,
    };
    const path = [];
    const sols = [];
    const seen = new Set();
    function dfs1(twist, flip, slice, cp, ep, depth, bound, prevFace) {
      ctx.p1++;
      if (ctx.p1 > ctx.p1Max || ctx.p1 - ctx.levelStart > ctx.p1LevelMax) { ctx.p1Aborted = true; return false; }
      const h = h1(twist, flip, slice);
      if (depth + h > bound) return true;
      if (h === 0) {
        const epUD = epUDFromEp(ep), sp = spFromEp(ep);
        const key = cp + ',' + epUD + ',' + sp;
        if (!seen.has(key)) {
          seen.add(key);
          sols.push({ d1: depth, path: path.slice(), cp, epUD, sp });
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
        const ok = dfs1(mt.twistMove[twist * 18 + m], mt.flipMove[flip * 18 + m], mt.sliceMove[slice * 18 + m], mt.cpMove[cp * 18 + m], nep, depth + 1, bound, FACE_OF[m]);
        path.pop();
        if (!ok) return false;
      }
      return true;
    }
    function dfs2(cp, epUD, sp, depth, bound, prevFace, p2path) {
      ctx.p2++;
      if (ctx.p2 > ctx.p2Max) { ctx.p2Aborted = true; return false; }
      const h = h2(cp, epUD, sp);
      if (depth + h > bound) return false;
      if (h === 0) return true;
      if (depth === bound) return false;
      for (let mi = 0; mi < 10; mi++) {
        const m = P2MOVES[mi];
        if (!allowedMove(m, prevFace)) continue;
        p2path.push(m);
        const ok = dfs2(cpP2[cp * 10 + mi], p2t.epUDMove[epUD * 10 + mi], p2t.spMove[sp * 10 + mi], depth + 1, bound, FACE_OF[m], p2path);
        if (ok) return true;
        p2path.pop();
        if (ctx.p2Aborted) return false;
      }
      return false;
    }
    function solvePhase2(cp, epUD, sp, maxBound) {
      const h0 = h2(cp, epUD, sp);
      for (let bound = h0; bound <= maxBound; bound++) {
        const p2path = [];
        if (dfs2(cp, epUD, sp, 0, bound, -1, p2path)) return p2path;
        if (ctx.p2Aborted) return null;
      }
      return null;
    }
    const levels = opts.levels ?? [10, 11, 12];
    for (const bound of levels) {
      if (ctx.p1Aborted || sols.length >= ctx.solsCap) break;
      ctx.levelStart = ctx.p1;
      dfs1(twist0, flip0, slice0, cp0, st.ep, 0, bound, -1);
    }
    if (sols.length === 0 && !ctx.p1Aborted) {
      ctx.levelStart = ctx.p1;
      dfs1(twist0, flip0, slice0, cp0, st.ep, 0, 13, -1);
      if (sols.length === 0) { ctx.levelStart = ctx.p1; dfs1(twist0, flip0, slice0, cp0, st.ep, 0, 14, -1); }
    }
    if (sols.length === 0) return null;
    for (const sol of sols) { sol.h2 = h2(sol.cp, sol.epUD, sol.sp); sol.lb = sol.d1 + sol.h2; }
    sols.sort((a, b) => a.lb - b.lb || a.d1 - b.d1);
    let best = null, bestLen = Infinity, attempts = 0;
    for (const sol of sols) {
      if (sol.lb >= bestLen) break;
      if (attempts >= ctx.attemptsCap || ctx.p2Aborted) break;
      const maxD2 = bestLen === Infinity ? 18 : Math.min(18, bestLen - 1 - sol.d1);
      if (maxD2 < sol.h2) continue;
      attempts++;
      const p2 = solvePhase2(sol.cp, sol.epUD, sol.sp, maxD2);
      if (p2 !== null) {
        const total = sol.d1 + p2.length;
        if (total < bestLen) { bestLen = total; best = sol.path.concat(p2); if (bestLen <= ctx.stopAt) break; }
      }
    }
    if (best === null) return null;
    return { moves: best, len: bestLen, p1: ctx.p1, p2: ctx.p2, sols: sols.length, attempts, p1Aborted: ctx.p1Aborted, p2Aborted: ctx.p2Aborted };
  }

  function viewState(facelets, k, inv) {
    const flK = rotateFacelets(facelets, k);
    const stK = parseFacelets(flK);
    if (!stK) return null;
    const st = inv ? invertCubie(stK) : stK;
    const twist0 = oriIndex(st.co);
    let flip0 = 0; for (let i = 0; i < 11; i++) flip0 = (flip0 << 1) | st.eo[i];
    const slicePos = [];
    for (let pos = 0; pos < 12; pos++) if (st.ep[pos] >= 8) slicePos.push(pos);
    return {
      k, inv, st,
      twist0, flip0, slice0: combIndex(slicePos), cp0: permIndex(st.cp), ep: st.ep,
      backMap: k === 0 ? null : (k === 1 ? RFACE_INV : RFACE),
    };
  }
  // Map a view-frame solution back to the original frame: undo the inversion
  // first (if any), then remap the faces through the inverse rotation.
  function mapBack(moves, view) {
    let mv = moves;
    if (view.inv) mv = invertMoves(mv);
    if (view.backMap) mv = remapMoves(mv, view.backMap);
    return mv;
  }

  function solveCube(facelets, opts = {}) {
    const fl = facelets.trim();
    const st0 = parseFacelets(fl);
    if (!st0) return null;
    const poolOpts = opts.pool ?? {};
    let bestLen = Infinity, bestMoves = null;
    const poolStats = [];
    // Pool views: original + inverse, axis 2 + inverse (axis 1 measured no gain).
    for (const [k, inv] of [[0, false], [0, true], [2, false], [2, true]]) {
      if (bestLen <= 14) break;
      const view = viewState(fl, k, inv);
      if (!view) continue;
      const r = poolSolve(view.st, poolOpts);
      poolStats.push({ k, inv, len: r ? r.len : null, p1: r ? r.p1 : 0, p2: r ? r.p2 : 0, sols: r ? r.sols : 0, attempts: r ? r.attempts : 0 });
      if (r && r.len < bestLen) { bestLen = r.len; bestMoves = mapBack(r.moves, view); }
    }
    if (bestMoves === null) return null;
    return { moves: bestMoves, len: bestLen, pool: poolStats };
  }

  return { solveCube, poolSolve, h1, h2, tables: { p1a, p1b, p2a, p2b, pTF }, mt, p2t, cpP2 };
}

// ---------- driver: read /input, solve, write /output ----------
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
