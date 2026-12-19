import crypto from 'node:crypto';
import '../web/chess.js'; // يعرّف globalThis.Chess
import { verifyToken, avatarUrl } from './arcade-auth.js';

const C = globalThis.Chess;
const rooms = new Map();
const MAX_ROOMS = 300;
const IDLE_MS = 3 * 3600_000; // غرفة خاملة
const BOT_IDLE_MS = 20 * 60_000; // لعبة ضد كوكي مهجورة
const CLAIM_MS = Number(process.env.CHESS_CLAIM_MS) || 120_000; // مراهنة: لو الخصم ما تحرك دقيقتين تقدر تطلب الفوز
const MIN_QUIT_PLIES = 6; // استسلام قبل هالعدد من الحركات ما يعطي جائزة (منع التلاعب)
const BET_MIN = 10, BET_MAX = 1_000_000;
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const COOKIE = { name: 'كوكي 🍪', e: '🍪' };

let CTX = {}; // الجسر مع البوت (يُحدَّث مع كل طلب؛ يستخدمه التنظيف الدوري)

const rid = () => Array.from(crypto.randomBytes(6), (b) => ALPHA[b % ALPHA.length]).join('');
const newSeat = () => crypto.randomBytes(12).toString('hex');
const cleanName = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 20);

// حد الطلبات لكل IP
const hits = new Map();
function limited(ip, max = 20) {
  const now = Date.now(), arr = (hits.get(ip) ?? []).filter((t) => now - t < 3600_000);
  arr.push(now); hits.set(ip, arr);
  return arr.length > max;
}

function fresh(room) {
  room.state = C.startState();
  room.last = null; room.result = null; room.status = 'playing'; room.moves = 0;
  room.moveAt = Date.now(); room.settled = false; room.payout = null; room.hist = [];
}

const roleOf = (room, seat) =>
  seat && room.seats.w?.seat === seat ? 1 : seat && room.seats.b?.seat === seat ? -1 : 0;
// نفس الشخص (بحسابه) من جهاز ثاني نعرفه بالتوكن
const roleFor = (room, seat, tok) =>
  roleOf(room, seat) || (tok?.u ? (room.seats.w?.uid === tok.u ? 1 : room.seats.b?.uid === tok.u ? -1 : 0) : 0);

const pub = (s) => (s ? { n: s.name, a: s.avatar, e: s.e } : null);

function snapshot(room, role) {
  const s = room.state;
  return {
    id: room.id, role, rev: room.rev,
    state: { board: s.board, turn: s.turn, castle: s.castle, ep: s.ep, half: s.half, full: s.full },
    last: room.last, result: room.result, status: room.status, moves: room.moves,
    players: { w: pub(room.seats.w), b: pub(room.seats.b) },
    bot: !!room.bot, thinking: !!room.thinking,
    bet: room.bet || 0, betLive: !!room.escrow && !room.settled,
    idle: Date.now() - room.moveAt, payout: room.payout,
  };
}

function broadcast(room) {
  room.rev++; room.touched = Date.now();
  for (const cl of room.clients) {
    try { cl.res.write(`data: ${JSON.stringify(snapshot(room, roleOf(room, cl.seat)))}\n\n`); } catch { room.clients.delete(cl); }
  }
}

// ===== نهاية اللعبة: الرهان + جائزة الفوز (مرة وحدة لكل لعبة) =====
function settle(room) {
  if (room.settled || !room.result) return;
  room.settled = true;
  const r = room.result;
  const draw = r.type === 'draw';
  const win = draw ? null : room.seats[r.winner === 1 ? 'w' : 'b'];
  const lose = draw ? null : room.seats[r.winner === 1 ? 'b' : 'w'];
  let prize = false;
  if (win?.uid) {
    const bothMembers = room.bot ? true : !!lose?.uid; // ضد صديق: الاثنين لازم أعضاء
    const tooQuick = r.type !== 'checkmate' && room.moves < MIN_QUIT_PLIES;
    prize = bothMembers && !tooQuick;
  }
  if (!room.escrow && !prize) return;
  let res = null;
  try { res = CTX.settle?.({ gid: win?.gid ?? room.gid, roomId: room.id, winnerUid: win?.uid ?? null, prize }); }
  catch (e) { console.error('[chess] settle:', e); }
  if (res) room.payout = { winner: draw ? 0 : r.winner, bet: room.bet || 0, pot: res.pot, prize: res.prize, refunded: res.refunded, capped: !!res.capped };
}

function end(room, result) {
  room.result = result;
  settle(room);
}

function updateStatus(room) {
  room.status = C.status(room.state);
  if (room.status === 'checkmate') end(room, { type: 'checkmate', winner: -room.state.turn });
  else if (room.status !== 'playing') end(room, { type: 'draw', reason: room.status });
}

function applyMove(room, m) {
  if (room.bot) room.hist.push({ state: room.state, last: room.last, moves: room.moves });
  room.state = C.makeMove(room.state, m);
  room.last = { from: m.from, to: m.to }; room.moves++; room.moveAt = Date.now();
  updateStatus(room);
}

// ===== كوكي يلعب (على السيرفر، عشان فوزك عليه يكون موثوق) =====
function botTurn(room) {
  if (!room.bot || room.result || room.thinking || !room.seats.w || !room.seats.b) return;
  const botRole = room.seats.w.bot ? 1 : -1;
  if (room.state.turn !== botRole) return;
  room.thinking = true; broadcast(room);
  setTimeout(() => {
    if (rooms.get(room.id) !== room) return;
    room.thinking = false;
    if (!room.result && room.state.turn === botRole) {
      const m = C.bestMove(room.state, room.bot);
      if (m) applyMove(room, m);
    }
    broadcast(room);
  }, 450);
}

// تنظيف الغرف الخاملة + نبضة للحفاظ على اتصال SSE
setInterval(() => {
  const now = Date.now();
  for (const [id, r] of rooms) {
    if (now - r.touched > (r.bot ? BOT_IDLE_MS : IDLE_MS)) {
      if (r.escrow && !r.settled) { // لعبة مراهنة تُركت: نرجّع الرهان للطرفين
        try { CTX.settle?.({ gid: r.gid, roomId: r.id, winnerUid: null, prize: false }); } catch (e) { console.error('[chess] refund:', e); }
      }
      for (const cl of r.clients) { try { cl.res.end(); } catch {} }
      rooms.delete(id);
    } else for (const cl of r.clients) { try { cl.res.write(': ping\n\n'); } catch { r.clients.delete(cl); } }
  }
}, 20_000).unref();

const json = (res, code, obj) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(obj));
};

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 4096) { req.destroy(); resolve(null); } });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}

const dropRoom = (room) => {
  for (const cl of room.clients) { try { cl.res.end(); } catch {} }
  rooms.delete(room.id);
};

// ctx: { invite, members, stats, betOpen, settle } من الجسر (chess-invite.js)
export async function handleApi(req, res, ctx = {}) {
  CTX = ctx;
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean); // api room :id action
  const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
  // بطاقتي: اسمي وصورتي وكوكز وانتصاراتي (لأصحاب التوكن فقط)
  if (parts[1] === 'me' && req.method === 'GET') {
    const tok = verifyToken(url.searchParams.get('t'));
    if (!tok || !ctx.stats) return json(res, 403, { error: 'no auth' });
    if (limited('me:' + ip, 120)) return json(res, 429, { error: 'كثرت الطلبات' });
    const st = ctx.stats(tok.g, tok.u);
    return json(res, 200, { n: tok.n, a: avatarUrl(tok.a), coins: st.coins, wins: st.wins });
  }
  // قائمة أعضاء السيرفر (لأصحاب التوكن فقط)
  if (parts[1] === 'members' && req.method === 'GET') {
    const tok = verifyToken(url.searchParams.get('t'));
    if (!tok || !ctx.members) return json(res, 403, { error: 'لازم تفتح اركيد من لوحة الألعاب في ديسكورد' });
    if (limited('m:' + ip, 60)) return json(res, 429, { error: 'كثرت الطلبات' });
    const list = (await ctx.members(tok.g)).filter((m) => m.id !== tok.u);
    return json(res, 200, { members: list });
  }
  // متجر الأدوات (لأصحاب التوكن فقط، والسيرفر هو اللي يتحقق من الرصيد والسعر)
  if (parts[1] === 'shop') {
    if (!ctx.shop) return json(res, 503, { error: 'المتجر مو جاهز' });
    if (limited('shop:' + ip, 240)) return json(res, 429, { error: 'كثرت الطلبات' });
    const noAuth = 'افتح المتجر من زر متجر في ديسكورد (الرابط ينتهي بعد 12 ساعة)';
    if (parts[2] === 'state' && req.method === 'GET') {
      const tok = verifyToken(url.searchParams.get('t'));
      if (!tok) return json(res, 403, { error: noAuth });
      return json(res, 200, ctx.shop.state(tok.g, tok.u));
    }
    if (parts[2] === 'buy' && req.method === 'POST') {
      const b = await readBody(req);
      const tok = verifyToken(b?.t);
      if (!tok) return json(res, 403, { error: noAuth });
      const r = ctx.shop.buy(tok.g, tok.u, String(b.item ?? ''));
      return json(res, r.error ? 400 : 200, r);
    }
    return json(res, 404, { error: 'not found' });
  }
  if (parts[1] !== 'room') return json(res, 404, { error: 'not found' });

  // ===== إنشاء غرفة (ضد صديق، أو ضد كوكي، أو مراهنة) =====
  if (parts.length === 2 && req.method === 'POST') {
    const b = await readBody(req);
    if (!b) return json(res, 400, { error: 'bad request' });
    const tok = verifyToken(b.t);
    const bot = b.bot ? ([1, 2, 3].includes(Number(b.bot)) ? Number(b.bot) : 2) : 0;
    if (rooms.size >= MAX_ROOMS) return json(res, 503, { error: 'السيرفر ممتلئ، جرب بعد شوي' });
    if (limited(bot ? 'bot:' + ip : ip, bot ? 60 : 20)) return json(res, 429, { error: 'كثرت الغرف، انتظر شوي' });

    let bet = 0;
    if (b.bet) {
      if (bot) return json(res, 400, { error: 'المراهنة بس ضد صديق 🙂' });
      bet = Math.floor(Number(b.bet));
      if (!tok || !ctx.stats || !ctx.betOpen) return json(res, 403, { error: 'المراهنة تحتاج تفتح اركيد من لوحة الألعاب في ديسكورد' });
      if (!(bet >= BET_MIN) || bet > BET_MAX) return json(res, 400, { error: `المراهنة من ${BET_MIN} إلى ${BET_MAX.toLocaleString('en')} Cs` });
      if (ctx.stats(tok.g, tok.u).coins < bet) return json(res, 400, { error: 'رصيدك ما يكفي لهذي المراهنة 😕' });
    }

    // لعبة ضد كوكي سابقة لنفس الشخص تنحذف (ما نخلي غرف مهجورة تتراكم)
    if (bot && tok) for (const r of [...rooms.values()]) if (r.bot && r.owner === tok.u) dropRoom(r);

    let id; do { id = rid(); } while (rooms.has(id));
    const color = b.color === 'w' ? 1 : b.color === 'b' ? -1 : Math.random() < 0.5 ? 1 : -1;
    const seat = newSeat();
    const room = { id, created: Date.now(), touched: Date.now(), rev: 0, seats: { w: null, b: null }, clients: new Set(), invites: 0, bet, gid: tok?.g ?? null, owner: tok?.u ?? null, escrow: false, bot };
    room.seats[color === 1 ? 'w' : 'b'] = { seat, name: tok?.n ?? (cleanName(b.name) || 'ضيف'), uid: tok?.u ?? null, gid: tok?.g ?? null, avatar: avatarUrl(tok?.a) };
    if (bot) room.seats[color === 1 ? 'b' : 'w'] = { seat: null, name: COOKIE.name, e: COOKIE.e, uid: null, gid: null, avatar: null, bot: true };
    fresh(room); rooms.set(id, room);
    if (bot) botTurn(room); // لو كوكي أبيض يبدأ
    return json(res, 200, { id, seat, role: color });
  }

  const room = rooms.get(String(parts[2] ?? '').toUpperCase());
  if (!room) return json(res, 404, { error: 'الغرفة مو موجودة أو انتهت' });
  const action = parts[3];

  // ===== لقطة الحالة (تُستخدم لمعاينة تحدي المراهنة قبل القبول) =====
  if (!action && req.method === 'GET') {
    const tok = verifyToken(url.searchParams.get('t'));
    return json(res, 200, snapshot(room, roleFor(room, url.searchParams.get('seat'), tok)));
  }

  // ===== بث مباشر SSE =====
  if (action === 'events' && req.method === 'GET') {
    const seat = url.searchParams.get('seat');
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const cl = { res, seat };
    room.clients.add(cl);
    res.write(`retry: 2000\ndata: ${JSON.stringify(snapshot(room, roleOf(room, seat)))}\n\n`);
    req.on('close', () => room.clients.delete(cl));
    return;
  }

  if (req.method !== 'POST') return json(res, 405, { error: 'method' });
  const b = await readBody(req);
  if (!b) return json(res, 400, { error: 'bad request' });

  // ===== دخول الغرفة =====
  if (action === 'join') {
    const tok = verifyToken(b.t);
    if (b.seat && roleOf(room, b.seat)) return json(res, 200, { seat: b.seat, role: roleOf(room, b.seat) });
    if (tok) { // نفس الشخص (بحسابه) يرجع لمقعده
      for (const k of ['w', 'b']) if (room.seats[k]?.uid === tok.u) return json(res, 200, { seat: room.seats[k].seat, role: k === 'w' ? 1 : -1 });
    }
    const free = !room.seats.w ? 'w' : !room.seats.b ? 'b' : null;
    if (!free) return json(res, 200, { seat: null, role: 0 });
    const host = room.seats[free === 'w' ? 'b' : 'w'];
    if (room.bet && !room.escrow) {
      // غرفة مراهنة: لازم هوية ديسكورد من نفس السيرفر + قبول صريح + رصيد كافي
      if (!tok || tok.g !== room.gid) return json(res, 403, { error: 'غرفة مراهنة: افتح الرابط من الدعوة اللي وصلتك في الخاص (أو من لوحة الألعاب) من نفس السيرفر' });
      if (b.accept !== true) return json(res, 400, { error: 'لازم تقبل التحدي أول' });
      const o = ctx.betOpen?.(room.gid, room.id, host?.uid, tok.u, room.bet);
      if (!o?.ok) return json(res, 409, { error: o?.who === tok.u ? `رصيدك ما يكفي للمراهنة 😕 (تحتاج ${room.bet.toLocaleString('en')} Cs)` : 'رصيد صاحب الغرفة ما يكفي حالياً، المراهنة ما تمت' });
      room.escrow = true;
    }
    const seat = newSeat();
    room.seats[free] = { seat, name: tok?.n ?? (cleanName(b.name) || 'ضيف'), uid: tok?.u ?? null, gid: tok?.g ?? null, avatar: avatarUrl(tok?.a) };
    room.moveAt = Date.now();
    broadcast(room);
    return json(res, 200, { seat, role: free === 'w' ? 1 : -1 });
  }

  const role = roleOf(room, b.seat);
  if (!role) return json(res, 403, { error: 'مو لاعب في هذي الغرفة' });

  // ===== حركة =====
  if (action === 'move') {
    if (room.result) return json(res, 409, { error: 'انتهت اللعبة' });
    if (!room.seats.w || !room.seats.b) return json(res, 409, { error: 'بانتظار الخصم' });
    if (room.thinking) return json(res, 409, { error: 'كوكي يفكر…' });
    if (room.state.turn !== role) return json(res, 409, { error: 'مو دورك' });
    const from = Number(b.from), to = Number(b.to), promo = b.promo ? Number(b.promo) : undefined;
    const m = C.legal(room.state).find((x) => x.from === from && x.to === to && (x.promo ?? undefined) === promo);
    if (!m) return json(res, 400, { error: 'حركة غير قانونية' });
    applyMove(room, m); broadcast(room);
    botTurn(room);
    return json(res, 200, { ok: true });
  }

  // ===== تراجع (ضد كوكي فقط) =====
  if (action === 'undo') {
    if (!room.bot) return json(res, 400, { error: 'التراجع بس ضد كوكي' });
    if (room.result) return json(res, 409, { error: 'انتهت اللعبة' });
    if (room.thinking) return json(res, 409, { error: 'كوكي يفكر…' });
    if (!room.hist.length) return json(res, 409, { error: 'ما فيه شي تتراجع عنه' });
    let h = room.hist.pop();
    if (h.state.turn !== role && room.hist.length) h = room.hist.pop();
    room.state = h.state; room.last = h.last; room.moves = h.moves; room.status = 'playing'; room.moveAt = Date.now();
    broadcast(room); botTurn(room);
    return json(res, 200, { ok: true });
  }

  // ===== استسلام =====
  if (action === 'resign') {
    if (room.result) return json(res, 409, { error: 'انتهت اللعبة' });
    end(room, { type: 'resign', winner: -role }); broadcast(room);
    return json(res, 200, { ok: true });
  }

  // ===== مراهنة: الخصم ترك اللعب (ما تحرك دقيقتين في دوره) =====
  if (action === 'claim') {
    if (room.result) return json(res, 409, { error: 'انتهت اللعبة' });
    if (!room.escrow) return json(res, 400, { error: 'هذا للمراهنات فقط' });
    if (room.state.turn === role) return json(res, 409, { error: 'الدور دورك أنت 🙂' });
    const left = CLAIM_MS - (Date.now() - room.moveAt);
    if (left > 0) return json(res, 409, { error: `انتظر ${Math.ceil(left / 1000)} ثانية قبل ما تطلب الفوز ⏱️` });
    end(room, { type: 'timeout', winner: role }); broadcast(room);
    return json(res, 200, { ok: true });
  }

  // ===== جولة جديدة (تتبدل الألوان) — بدون رهان =====
  if (action === 'rematch') {
    if (!room.result) return json(res, 409, { error: 'اللعبة ما انتهت' });
    [room.seats.w, room.seats.b] = [room.seats.b, room.seats.w];
    room.bet = 0; room.escrow = false; // الرهان للعبة وحدة؛ الجولة الجديدة ودّية (ولو بغيتوا رهان جديد أنشئوا غرفة)
    fresh(room); broadcast(room);
    botTurn(room);
    return json(res, 200, { ok: true });
  }

  // ===== دعوة صديق من السيرفر (خاص) — تتطلب هوية ديسكورد =====
  if (action === 'invite') {
    const tok = verifyToken(b.t);
    const me = room.seats.w?.seat === b.seat ? room.seats.w : room.seats.b;
    if (!tok || me?.uid !== tok.u || !ctx.invite) return json(res, 403, { error: 'لازم تفتح اركيد من لوحة الألعاب في ديسكورد عشان تدعو أحد' });
    if (room.seats.w && room.seats.b) return json(res, 409, { error: 'الغرفة ممتلئة' });
    if (room.invites >= 25) return json(res, 429, { error: 'وصلت الحد الأقصى للدعوات في هذي الغرفة' });
    const uid = /^\d{5,25}$/.test(String(b.uid ?? '')) ? String(b.uid) : null;
    const query = cleanName(b.query);
    if (!uid && !query) return json(res, 400, { error: 'اختر صديقك من القائمة' });
    room.invites++;
    const r = await ctx.invite({ guildId: tok.g, hostId: tok.u, hostName: tok.n, query, uid, roomId: room.id, bet: room.bet || 0 });
    return json(res, r.ok ? 200 : 400, r);
  }

  return json(res, 404, { error: 'not found' });
}
