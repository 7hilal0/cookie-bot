// محرك شطرنج كامل: حركات قانونية (تبييت، أخذ بالمرور، ترقية) + ذكاء بسيط
(function (root) {
  const P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6;
  const KN = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
  const KG = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
  const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  const ORTH = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const PROMOS = [Q, R, B, N];

  // المربع = صف*8 + عمود. الصف 0 هو الصف الثامن (أعلى الرقعة، قطع السود)
  function startState() {
    const b = new Array(64).fill(0);
    const back = [R, N, B, Q, K, B, N, R];
    for (let c = 0; c < 8; c++) { b[c] = -back[c]; b[8 + c] = -P; b[48 + c] = P; b[56 + c] = back[c]; }
    return { board: b, turn: 1, castle: { wK: true, wQ: true, bK: true, bQ: true }, ep: -1, half: 0, full: 1 };
  }

  function attacked(board, sq, by) {
    const r = sq >> 3, c = sq & 7;
    const pr = by === 1 ? r + 1 : r - 1;
    if (pr >= 0 && pr < 8) {
      for (const dc of [-1, 1]) {
        const cc = c + dc;
        if (cc >= 0 && cc < 8 && board[pr * 8 + cc] === by * P) return true;
      }
    }
    for (const [dr, dc] of KN) {
      const rr = r + dr, cc = c + dc;
      if (rr >= 0 && rr < 8 && cc >= 0 && cc < 8 && board[rr * 8 + cc] === by * N) return true;
    }
    for (const [dr, dc] of KG) {
      const rr = r + dr, cc = c + dc;
      if (rr >= 0 && rr < 8 && cc >= 0 && cc < 8 && board[rr * 8 + cc] === by * K) return true;
    }
    for (const [dr, dc] of DIAG) {
      let rr = r + dr, cc = c + dc;
      while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
        const p = board[rr * 8 + cc];
        if (p) { if (p === by * B || p === by * Q) return true; break; }
        rr += dr; cc += dc;
      }
    }
    for (const [dr, dc] of ORTH) {
      let rr = r + dr, cc = c + dc;
      while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
        const p = board[rr * 8 + cc];
        if (p) { if (p === by * R || p === by * Q) return true; break; }
        rr += dr; cc += dc;
      }
    }
    return false;
  }

  function inCheck(s, color) {
    const k = s.board.indexOf(color * K);
    return k >= 0 && attacked(s.board, k, -color);
  }

  function pseudo(s) {
    const { board, turn, castle, ep } = s;
    const moves = [];
    const add = (from, to, extra) => moves.push(Object.assign({ from, to, piece: board[from], cap: board[to] }, extra));
    for (let from = 0; from < 64; from++) {
      const p = board[from];
      if (!p || Math.sign(p) !== turn) continue;
      const t = Math.abs(p), r = from >> 3, c = from & 7;
      if (t === P) {
        const dir = -turn, startRow = turn === 1 ? 6 : 1, promoRow = turn === 1 ? 0 : 7;
        const r1 = r + dir;
        if (r1 < 0 || r1 > 7) continue;
        if (!board[r1 * 8 + c]) {
          if (r1 === promoRow) for (const pr of PROMOS) add(from, r1 * 8 + c, { promo: pr });
          else {
            add(from, r1 * 8 + c);
            if (r === startRow && !board[(r + 2 * dir) * 8 + c]) add(from, (r + 2 * dir) * 8 + c, { dbl: true });
          }
        }
        for (const dc of [-1, 1]) {
          const cc = c + dc;
          if (cc < 0 || cc > 7) continue;
          const to = r1 * 8 + cc, tp = board[to];
          if (tp && Math.sign(tp) === -turn) {
            if (r1 === promoRow) for (const pr of PROMOS) add(from, to, { promo: pr });
            else add(from, to);
          } else if (to === ep) add(from, to, { ep: true, cap: -turn * P });
        }
      } else if (t === N || t === K) {
        for (const [dr, dc] of t === N ? KN : KG) {
          const rr = r + dr, cc = c + dc;
          if (rr < 0 || rr > 7 || cc < 0 || cc > 7) continue;
          const to = rr * 8 + cc, tp = board[to];
          if (!tp || Math.sign(tp) === -turn) add(from, to);
        }
        if (t === K) {
          const home = turn === 1 ? 60 : 4;
          if (from === home && !attacked(board, home, -turn)) {
            const kr = turn === 1 ? castle.wK : castle.bK, qr = turn === 1 ? castle.wQ : castle.bQ;
            if (kr && !board[home + 1] && !board[home + 2] && board[home + 3] === turn * R &&
                !attacked(board, home + 1, -turn) && !attacked(board, home + 2, -turn)) add(from, home + 2, { castle: 'K' });
            if (qr && !board[home - 1] && !board[home - 2] && !board[home - 3] && board[home - 4] === turn * R &&
                !attacked(board, home - 1, -turn) && !attacked(board, home - 2, -turn)) add(from, home - 2, { castle: 'Q' });
          }
        }
      } else {
        const dirs = t === B ? DIAG : t === R ? ORTH : DIAG.concat(ORTH);
        for (const [dr, dc] of dirs) {
          let rr = r + dr, cc = c + dc;
          while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
            const to = rr * 8 + cc, tp = board[to];
            if (!tp) add(from, to);
            else { if (Math.sign(tp) === -turn) add(from, to); break; }
            rr += dr; cc += dc;
          }
        }
      }
    }
    return moves;
  }

  function makeMove(s, m) {
    const b = s.board.slice(), turn = s.turn, p = b[m.from];
    b[m.from] = 0;
    b[m.to] = m.promo ? turn * m.promo : p;
    if (m.ep) b[m.to + (turn === 1 ? 8 : -8)] = 0;
    if (m.castle === 'K') { b[m.to - 1] = b[m.to + 1]; b[m.to + 1] = 0; }
    if (m.castle === 'Q') { b[m.to + 1] = b[m.to - 2]; b[m.to - 2] = 0; }
    const castle = Object.assign({}, s.castle);
    if (Math.abs(p) === K) { if (turn === 1) castle.wK = castle.wQ = false; else castle.bK = castle.bQ = false; }
    for (const sq of [m.from, m.to]) {
      if (sq === 63) castle.wK = false;
      if (sq === 56) castle.wQ = false;
      if (sq === 7) castle.bK = false;
      if (sq === 0) castle.bQ = false;
    }
    return {
      board: b, turn: -turn, castle,
      ep: m.dbl ? (m.from + m.to) / 2 : -1,
      half: Math.abs(p) === P || m.cap ? 0 : s.half + 1,
      full: s.full + (turn === -1 ? 1 : 0),
    };
  }

  function legal(s) {
    const out = [];
    for (const m of pseudo(s)) {
      const ns = makeMove(s, m);
      if (!inCheck(ns, s.turn)) out.push(m);
    }
    return out;
  }

  function insufficient(board) {
    const minors = [];
    for (const p of board) {
      const t = Math.abs(p);
      if (t === P || t === R || t === Q) return false;
      if (t === N || t === B) minors.push(t);
    }
    return minors.length <= 1;
  }

  // 'playing' | 'checkmate' | 'stalemate' | 'draw50' | 'insufficient'
  function status(s) {
    if (!legal(s).length) return inCheck(s, s.turn) ? 'checkmate' : 'stalemate';
    if (s.half >= 100) return 'draw50';
    if (insufficient(s.board)) return 'insufficient';
    return 'playing';
  }

  function perft(s, d) {
    if (d === 0) return 1;
    let n = 0;
    for (const m of legal(s)) n += perft(makeMove(s, m), d - 1);
    return n;
  }

  // ===== الذكاء =====
  const VAL = [0, 100, 320, 330, 500, 900, 0];
  function evaluate(s) { // من وجهة نظر الأبيض
    let sc = 0;
    const b = s.board;
    for (let i = 0; i < 64; i++) {
      const p = b[i];
      if (!p) continue;
      const t = Math.abs(p), r = i >> 3, c = i & 7;
      const center = 3.5 - Math.max(Math.abs(r - 3.5), Math.abs(c - 3.5)); // 0..3
      let v = VAL[t];
      if (t === N || t === B) v += center * 8;
      else if (t === P) v += (p > 0 ? 6 - r : r - 1) * 6 + (c > 1 && c < 6 ? center * 3 : 0);
      else if (t === Q) v += center * 2;
      sc += p > 0 ? v : -v;
    }
    return sc;
  }

  const order = (moves) => moves.sort((a, b) => {
    const sa = (a.cap ? 10 * VAL[Math.abs(a.cap)] - VAL[Math.abs(a.piece)] : 0) + (a.promo ? 800 : 0);
    const sb = (b.cap ? 10 * VAL[Math.abs(b.cap)] - VAL[Math.abs(b.piece)] : 0) + (b.promo ? 800 : 0);
    return sb - sa;
  });

  function qsearch(s, alpha, beta, qd) {
    const stand = evaluate(s) * s.turn;
    if (qd === 0) return stand;
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    const caps = order(legal(s).filter((m) => m.cap || m.promo));
    for (const m of caps) {
      const sc = -qsearch(makeMove(s, m), -beta, -alpha, qd - 1);
      if (sc >= beta) return sc;
      if (sc > alpha) alpha = sc;
    }
    return alpha;
  }

  function search(s, depth, alpha, beta) {
    const moves = legal(s);
    if (!moves.length) return inCheck(s, s.turn) ? -100000 - depth : 0;
    if (depth === 0) return qsearch(s, alpha, beta, 3);
    for (const m of order(moves)) {
      const sc = -search(makeMove(s, m), depth - 1, -beta, -alpha);
      if (sc >= beta) return sc;
      if (sc > alpha) alpha = sc;
    }
    return alpha;
  }

  // level: 1 سهل، 2 متوسط، 3 صعب
  function bestMove(s, level) {
    const moves = order(legal(s));
    if (!moves.length) return null;
    if (level === 1 && Math.random() < 0.3) return moves[Math.floor(Math.random() * moves.length)];
    const depth = level === 1 ? 1 : level === 2 ? 2 : 3;
    let best = [], bestScore = -Infinity;
    for (const m of moves) {
      const sc = -search(makeMove(s, m), depth - 1, -Infinity, -(bestScore - 1));
      if (sc > bestScore) { bestScore = sc; best = [m]; }
      else if (sc === bestScore) best.push(m);
    }
    return best[Math.floor(Math.random() * best.length)];
  }

  const api = { startState, legal, makeMove, inCheck, status, perft, bestMove, evaluate, P, N, B, R, Q, K };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Chess = api;
})(typeof window !== 'undefined' ? window : globalThis);
