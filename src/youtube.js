// تنبيه اليوتيوب: أول ما ينزل مقطع جديد في القناة، كوكي ترسل رابطه في الروم
import fs from 'node:fs';
import path from 'node:path';

const YT_CHANNEL = process.env.YOUTUBE_CHANNEL_ID || 'UC3XeWcdiOhxn-zxnsAFA9zw'; // @the_shooting_star1
const ROOM_ID = process.env.YOUTUBE_ROOM_ID || '1270834337616756778';
const FEED = `https://www.youtube.com/feeds/videos.xml?channel_id=${YT_CHANNEL}`;
const EVERY_MS = 3 * 60_000;

const DIR = process.env.DATA_DIR || './data';
const FILE = path.join(DIR, 'youtube.json');

// المقاطع من خلاصة القناة، الأحدث أولاً
export function parseFeed(xml) {
  return xml.split('<entry>').slice(1).map((e) => ({
    id: e.match(/<yt:videoId>([\w-]+)<\/yt:videoId>/)?.[1],
    published: Date.parse(e.match(/<published>([^<]+)<\/published>/)?.[1] ?? ''),
  })).filter((v) => v.id);
}

const load = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return null; } };
const save = (st) => {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(st));
  fs.renameSync(FILE + '.tmp', FILE);
};

export async function checkYoutube(client) {
  const res = await fetch(FEED, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`خلاصة اليوتيوب رجعت ${res.status}`);
  const videos = parseFeed(await res.text());
  const st = load();
  // أول تشغيل: نحفظ المقاطع القديمة بدون ما نرسلها
  if (!st) {
    save({ since: Date.now(), seen: videos.map((v) => v.id) });
    return console.log(`[youtube] جاهز: ${videos.length} مقطع قديم في القناة`);
  }
  // الجديد فقط: ما انرسل من قبل، ونزل بعد ما اشتغل التنبيه (عشان ما يرجع مقطع قديم)
  const fresh = videos.filter((v) => !st.seen.includes(v.id) && v.published > st.since).reverse();
  if (!fresh.length) return;
  const ch = await client.channels.fetch(ROOM_ID);
  for (const v of fresh) {
    await ch.send({
      content: `@everyone 🎬 نزل مقطع جديد في القناة! روحوا شوفوه 🍪\nhttps://www.youtube.com/watch?v=${v.id}`,
      allowedMentions: { parse: ['everyone'] },
    });
    st.seen = [v.id, ...st.seen].slice(0, 100);
    save(st); // بعد كل إرسال، عشان ما يتكرر لو صار خطأ
    console.log(`[youtube] أرسلت تنبيه المقطع ${v.id}`);
  }
}

export function startYoutube(client) {
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try { await checkYoutube(client); }
    catch (e) { console.warn('[youtube]', e?.message ?? e); }
    finally { busy = false; }
  };
  client.channels.fetch(ROOM_ID)
    .then((ch) => console.log(`[youtube] روم التنبيه: ${ch?.name}`))
    .catch((e) => console.warn('[youtube] ما أقدر أوصل لروم التنبيه:', e?.message ?? e));
  run();
  setInterval(run, EVERY_MS).unref?.();
}
