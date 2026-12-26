import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { fmt, getStats, playSlots, refreshTop, slotCooldown, SLOT_SPINS } from './economy.js';
import { SYMBOLS, PAIR, MIN_BET, MAX_BET, spin } from './slot-core.js';

// ===== فوكه 🍒: واجهة ديسكورد =====
const num = (n) => Number(n).toLocaleString('en');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const eph = (content) => ({ content, flags: MessageFlags.Ephemeral });
const NO_PING = { allowedMentions: { parse: [] } };

const busy = new Set(); // لاعبين لفتهم شغالة
const lastSpin = new Map(); // آخر لفة (منع الضغط السريع)
const lastTop = new Map(); // تحديث الرتب مرة كل 30 ثانية لكل سيرفر
const SPIN_GAP = 1500;

export const PAYTABLE = SYMBOLS.map((y) => `${y.s}×${y.x}`).join('  ') + `  •  ${PAIR.s}${PAIR.s} ×${PAIR.x}`;

const betModal = (id) =>
  new ModalBuilder()
    .setCustomId(id)
    .setTitle('🍒 فوكه — كم تراهن؟')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('bet')
          .setLabel(`الرهان (من ${MIN_BET} إلى ${num(MAX_BET)}) أو اكتب: الكل`)
          .setPlaceholder('مثلاً 500')
          .setStyle(TextInputStyle.Short)
          .setMinLength(1).setMaxLength(12).setRequired(true)
      )
    );

// يقبل أرقام عربية وفواصل، و"الكل" = كل رصيدك (بحد أقصى)
function parseBet(raw, coins) {
  const t = String(raw ?? '').trim().replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[,،٬\s_]/g, '').toLowerCase();
  if (/^(all|الكل|كل)$/.test(t)) return Math.min(coins, MAX_BET);
  return /^\d{1,9}$/.test(t) ? Number(t) : null;
}

const rowText = (r) => r.join(' ┃ ');
function frame({ uid, bet, grid, locked }) {
  const rows = grid.map((r) => rowText(r.map((s, k) => (k < locked ? s : '❔'))));
  return `🎰 **فوكه** — <@${uid}> • الرهان: **${fmt(bet)}**\n\n${rows.join('\n')}`;
}

const coolMsg = (until) => `🍒 خلصت لفّاتك الثلاث، والماكينة تهدّأ ساعة ⏳ ترجع تلعب <t:${Math.ceil(until / 1000)}:R>`;

function finalText(uid, r) {
  const { bet, grid, wins, payout, coins } = r;
  const net = payout - bet;
  const lines = wins.length
    ? wins.map((w) => `✅ ${w.name}: ${w.sym.repeat(w.kind === 'three' ? 3 : 2)} ➜ ×${w.x} = **+${num(w.pay)}**`).join('\n')
    : '😔 ما طلع أي خط فوز';
  const maxX = Math.max(0, ...wins.map((w) => w.x));
  const head = maxX >= 40 ? '🎉🎉 **جاكبوت!** ' : '';
  const sum =
    payout > bet ? `${head}🏆 ربحت **${fmt(payout)}** (صافي +${num(net)})`
    : payout === bet ? '🤝 رجع لك رهانك بالضبط'
    : payout > 0 ? `😅 رجع لك ${fmt(payout)} (صافي -${num(-net)})`
    : `💸 خسرت ${fmt(bet)}`;
  const shield = r.shielded ? `\n🛡️ الدرع حماك ورجّع لك **${fmt(r.shielded)}**` : '';
  return `${frame({ uid, bet, grid, locked: 3 })}\n\n${lines}\n\n${sum}${shield}\n💰 رصيدك: ${fmt(coins)}\n${r.coolUntil ? coolMsg(r.coolUntil) : `🎟️ باقي لك ${r.spinsLeft} من ${SLOT_SPINS} لفّات`}\n-# ${PAYTABLE}`;
}

function buttons(uid, bet, coins) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`gm_slotagain:${uid}:${bet}`).setLabel('لفّة ثانية').setEmoji('🔁').setStyle(ButtonStyle.Success).setDisabled(coins < bet),
      new ButtonBuilder().setCustomId(`gm_slotx2:${uid}:${bet}`).setLabel('ضاعف الرهان ×2').setEmoji('⏫').setStyle(ButtonStyle.Primary).setDisabled(coins < bet * 2 || bet * 2 > MAX_BET),
      new ButtonBuilder().setCustomId(`gm_slotnew:${uid}`).setLabel('رهان جديد').setEmoji('✏️').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`gm_slotstop:${uid}`).setLabel('خلاص').setStyle(ButtonStyle.Secondary)
    ),
  ];
}

// mode: 'reply' (رسالة جديدة) أو 'update' (نعدّل رسالة اللعبة نفسها)
async function runSpin(i, bet, mode, done) {
  const uid = i.user.id;
  if (!(bet >= MIN_BET)) return void (await i.reply(eph(`أقل رهان ${MIN_BET} 🍒`)));
  if (bet > MAX_BET) return void (await i.reply(eph(`أعلى رهان ${num(MAX_BET)} 🍒`)));
  if (busy.has(uid) || Date.now() - (lastSpin.get(uid) ?? 0) < SPIN_GAP) return void (await i.reply(eph('على مهلك، استنى اللفة تخلص 🎰')));
  const r = playSlots(i.guild.id, uid, bet, spin);
  if (!r.ok && r.error === 'cool') return void (await i.reply(eph(coolMsg(Date.now() + r.left))));
  if (!r.ok) return void (await i.reply(eph(r.error === 'funds' ? `رصيدك ${fmt(r.coins)} وما يكفي لرهان ${fmt(bet)} 😕` : 'رهان غير صالح')));

  busy.add(uid);
  try {
    const f = (locked) => ({ content: frame({ uid, bet, grid: r.grid, locked }), components: [], ...NO_PING });
    if (mode === 'update') await i.update(f(0)); else await i.reply(f(0));
    if (mode === 'reply') done?.(i.message); // تختفي لوحة الألعاب بعد الاختيار
    for (const k of [1, 2]) { await sleep(750); await i.editReply(f(k)).catch(() => {}); }
    await sleep(750);
    await i.editReply({ content: finalText(uid, r), components: r.coolUntil ? [] : buttons(uid, bet, r.coins), ...NO_PING });
  } catch (e) {
    console.error('[slots]', e?.message ?? e);
  } finally {
    busy.delete(uid);
    lastSpin.set(uid, Date.now());
  }
  const gid = i.guild.id;
  if (Date.now() - (lastTop.get(gid) ?? 0) > 30_000) {
    lastTop.set(gid, Date.now());
    refreshTop(i.guild).catch(() => {}); // رتبة الأغنى
  }
}

// kinds: gm_slotopen | gm_slotmodal | gm_slotagain | gm_slotx2 | gm_slotnew | gm_slotstop
export async function handleSlots(i, done) {
  const [kind, owner, c] = i.customId.split(':');
  if (i.user.id !== owner) return void (await i.reply(eph('هذي اللعبة مو لك 🔒 اكتب /العاب لتفتح لوحتك')));
  if (kind === 'gm_slotopen' || kind === 'gm_slotnew') {
    const left = slotCooldown(i.guild.id, owner); // لا نفتح خانة الرهان لو الماكينة مهدّأة
    if (left) return void (await i.reply(eph(coolMsg(Date.now() + left))));
  }
  if (kind === 'gm_slotopen') return void (await i.showModal(betModal(`gm_slotmodal:${owner}:p`)));
  if (kind === 'gm_slotnew') return void (await i.showModal(betModal(`gm_slotmodal:${owner}:r`)));
  if (kind === 'gm_slotstop') return void (await i.update({ components: [] }));
  if (kind === 'gm_slotmodal') {
    const bet = parseBet(i.fields.getTextInputValue('bet'), getStats(i.guild.id, owner).coins);
    if (bet === null) return void (await i.reply(eph('اكتب رقم صحيح للرهان، مثلاً 500 🍒')));
    return void (await runSpin(i, bet, c === 'r' && i.isFromMessage?.() ? 'update' : 'reply', done));
  }
  // اختصار *فوكه: الرهان مكتوب مع الأمر
  if (kind === 'gm_slotbet') {
    const bet = c === 'all' ? Math.min(getStats(i.guild.id, owner).coins, MAX_BET) : Number(c);
    return void (await runSpin(i, bet, 'reply', done));
  }
  const prev = Number(c);
  if (!(prev > 0)) return void (await i.reply(eph('رهان غير صالح')));
  return void (await runSpin(i, kind === 'gm_slotx2' ? prev * 2 : prev, 'update', done));
}
