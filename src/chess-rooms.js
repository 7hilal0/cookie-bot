import crypto from 'node:crypto';
import '../web/chess.js'; // يعرّف globalThis.Chess
import { verifyToken, avatarUrl } from './arcade-auth.js';

const C = globalThis.Chess;
const rooms = new Map();
const MAX_ROOMS = 300;
const IDLE_MS = 3 * 3600_000;
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const rid = () => Array.from(crypto.randomBytes(6), (b) => ALPHA[b % ALPHA.length]).join('');
const newSeat = () => crypto.randomBytes(12).toString('hex');
const cleanName = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 20);

// حد إنشاء الغرف لكل IP
const hits = new Map();
function limited(ip, max = 20) {
  const now = Date.now(), arr = (hits.get(ip) ?? []).filter((t) => now - t < 3600_000);
  arr.push(now); hits.set(ip, arr);
  return arr.length > max;
}

function fresh(room) {
  room.state = C.startState();
  room.last = null; room.result = null; room.status = 'playing'; room.moves = 0;
}

const roleOf = (room, seat) =>
  seat && room.seats.w?.seat === seat ? 1 : seat && room.seats.b?.seat === seat ? -1 : 0;

function snapshot(room, role) {
  const s = room.state;
  return {
    id: room.id, role, rev: room.rev,
    state: { board: s.board, turn: s.turn, castle: s.castle, ep: s.ep, half: s.half, full: s.full },
    last: room.last, result: room.result, status: room.status, moves: room.moves,
    players: { w: room.seats.w ? { n: room.seats.w.name, a: room.seats.w.avatar } : null, b: room.seats.b ? { n: room.seats.b.name, a: room.seats.b.avatar } : null },
  };
}

function broadcast(room) {
  room.rev++; room.touched = Date.now();
  for (const cl of room.clients) {
    try { cl.res.write(`data: ${JSON.stringify(snapshot(room, roleOf(room, cl.seat)))}\n\n`); } catch { room.clients.delete(cl); }
  }
}

function updateStatus(room) {
  room.status = C.status(room.state);
  if (room.status === 'checkmate') room.result = { type: 'checkmate', winner: -room.state.turn };
  else if (room.status !== 'playing') room.result = { type: 'draw', reason: room.status };
}

// تنظيف الغرف الخاملة + نبضة للحفاظ على اتصال SSE
setInterval(() => {
  const now = Date.now();
  for (const [id, r] of rooms) {
    if (now - r.touched > IDLE_MS) {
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

// ctx.invite({ guildId, hostId, hostName, query, roomId }) → { ok, name } | { error }
export async function handleApi(req, res, ctx = {}) {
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
  if (parts[1] !== 'room') return json(res, 404, { error: 'not found' });

  // ===== إنشاء غرفة =====
  if (parts.length === 2 && req.method === 'POST') {
    if (rooms.size >= MAX_ROOMS) return json(res, 503, { error: 'السيرفر ممتلئ، جرب بعد شوي' });
    if (limited(ip)) return json(res, 429, { error: 'كثرت الغرف، انتظر شوي' });
    const b = await readBody(req);
    if (!b) return json(res, 400, { error: 'bad request' });
    const tok = verifyToken(b.t);
    let id; do { id = rid(); } while (rooms.has(id));
    const color = b.color === 'w' ? 1 : b.color === 'b' ? -1 : Math.random() < 0.5 ? 1 : -1;
    const seat = newSeat();
    const room = { id, created: Date.now(), touched: Date.now(), rev: 0, seats: { w: null, b: null }, clients: new Set(), invites: 0 };
    room.seats[color === 1 ? 'w' : 'b'] = { seat, name: tok?.n ?? (cleanName(b.name) || 'ضيف'), uid: tok?.u ?? null, avatar: avatarUrl(tok?.a) };
    fresh(room); rooms.set(id, room);
    return json(res, 200, { id, seat, role: color });
  }

  const room = rooms.get(String(parts[2] ?? '').toUpperCase());
  if (!room) return json(res, 404, { error: 'الغرفة مو موجودة أو انتهت' });
  const action = parts[3];

  // ===== لقطة الحالة =====
  if (!action && req.method === 'GET') {
    return json(res, 200, snapshot(room, roleOf(room, url.searchParams.get('seat'))));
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
    const seat = newSeat();
    room.seats[free] = { seat, name: tok?.n ?? (cleanName(b.name) || 'ضيف'), uid: tok?.u ?? null, avatar: avatarUrl(tok?.a) };
    broadcast(room);
    return json(res, 200, { seat, role: free === 'w' ? 1 : -1 });
  }

  const role = roleOf(room, b.seat);
  if (!role) return json(res, 403, { error: 'مو لاعب في هذي الغرفة' });

  // ===== حركة =====
  if (action === 'move') {
    if (room.result) return json(res, 409, { error: 'انتهت اللعبة' });
    if (!room.seats.w || !room.seats.b) return json(res, 409, { error: 'بانتظار الخصم' });
    if (room.state.turn !== role) return json(res, 409, { error: 'مو دورك' });
    const from = Number(b.from), to = Number(b.to), promo = b.promo ? Number(b.promo) : undefined;
    const m = C.legal(room.state).find((x) => x.from === from && x.to === to && (x.promo ?? undefined) === promo);
    if (!m) return json(res, 400, { error: 'حركة غير قانونية' });
    room.state = C.makeMove(room.state, m);
    room.last = { from: m.from, to: m.to }; room.moves++;
    updateStatus(room); broadcast(room);
    return json(res, 200, { ok: true });
  }

  // ===== استسلام =====
  if (action === 'resign') {
    if (room.result) return json(res, 409, { error: 'انتهت اللعبة' });
    room.result = { type: 'resign', winner: -role };
    broadcast(room);
    return json(res, 200, { ok: true });
  }

  // ===== جولة جديدة (تتبدل الألوان) =====
  if (action === 'rematch') {
    if (!room.result) return json(res, 409, { error: 'اللعبة ما انتهت' });
    [room.seats.w, room.seats.b] = [room.seats.b, room.seats.w];
    fresh(room); broadcast(room);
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
    const r = await ctx.invite({ guildId: tok.g, hostId: tok.u, hostName: tok.n, query, uid, roomId: room.id });
    return json(res, r.ok ? 200 : 400, r);
  }

  return json(res, 404, { error: 'not found' });
}
