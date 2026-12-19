// يقرا الرسالة اللي العضو يرد عليها (Reply) عشان كوكي يفهم الموضوع
const MAX = 500;

// منشن الأشخاص يتحول لاسم (عشان النص يقرا طبيعي)
const named = (txt, guild) =>
  txt.replace(/<@!?(\d+)>/g, (_, id) => '@' + (guild?.members?.cache?.get(id)?.displayName ?? 'شخص'));

// يرجع نص السياق، أو '' لو ما فيه رسالة مردود عليها
export function replyContext(ref, botId, guild) {
  if (!ref) return '';
  const mine = ref.author?.id === botId;
  const name = mine ? 'كوكي (أنت)' : (ref.member?.displayName ?? ref.author?.displayName ?? ref.author?.username ?? 'شخص');
  let body = (ref.content ?? '').trim();
  if (!body && ref.embeds?.length) {
    body = ref.embeds.map((e) => [e.title, e.description].filter(Boolean).join(' — ')).filter(Boolean).join(' | ');
  }
  const extras = [];
  if (ref.attachments?.size) extras.push('[مرفق]');
  if (ref.stickers?.size) extras.push('[ملصق]');
  body = named(`${body} ${extras.join(' ')}`.trim(), guild).replace(/\s+/g, ' ');
  if (!body) return '';
  if (body.length > MAX) body = body.slice(0, MAX) + '…';
  return `(العضو يرد على رسالة من ${name}: «${body}»)\n`;
}
