// المنشن في ردود كوكي: بابا هلال وحده يقدر يطلب منه منشن شخص.
// لغير بابا: ما يصير أي منشن (حتى لو كتب النموذج @اسم).
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// reply = { text, gif } — known: Map(اسم صغير -> id) لمن منشنهم بابا في رسالته
export function prepareMentions(reply, isDad, guild, known = new Map()) {
  const base = { parse: [], repliedUser: true };
  if (!isDad || !reply?.text) return { reply, allowed: base };
  const people = new Map(known);
  for (const mem of guild?.members?.cache?.values?.() ?? []) {
    for (const n of [mem.displayName, mem.user?.username, mem.user?.globalName]) {
      const k = n?.toLowerCase();
      if (k && !people.has(k)) people.set(k, mem.id);
    }
  }
  let text = reply.text;
  const ids = new Set();
  for (const k of [...people.keys()].sort((a, b) => b.length - a.length)) {
    text = text.replace(new RegExp('@' + esc(k), 'gi'), () => {
      ids.add(people.get(k));
      return `<@${people.get(k)}>`;
    });
  }
  return { reply: { ...reply, text }, allowed: { ...base, users: [...ids] } };
}
