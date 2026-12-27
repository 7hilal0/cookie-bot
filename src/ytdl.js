// تشغيل من رابط: يوتيوب وساوند كلاود عن طريق yt-dlp (ينزل لحاله ويتحدث، لأن المواقع تتغير دايم)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const DIR = path.join(process.env.DATA_DIR || './data', 'bin');
const NAME = process.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
const BIN = path.resolve(DIR, 'yt-dlp');
const BASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/';
const REFRESH_MS = 3 * 24 * 3600_000;
export const MAX_SECONDS = 2 * 3600;

// مواقع محددة بس: ما نخلي أحد يفتح روابط عشوائية من سيرفر كوكي
const HOSTS = /^(?:(?:www|m|music|on)\.)?(?:youtube\.com|youtu\.be|soundcloud\.com)$/i;
export function mediaLink(text) {
  for (const [raw] of String(text ?? '').matchAll(/https?:\/\/[^\s<>|]+/gi)) {
    try {
      const u = new URL(raw);
      if (HOSTS.test(u.hostname) && !u.port && !u.username && u.pathname !== '/') { u.protocol = 'https:'; return u.href; }
    } catch {}
  }
  return null;
}

let pending;
export function ensureBin() {
  return (pending ??= (async () => {
    const age = fs.existsSync(BIN) ? Date.now() - fs.statSync(BIN).mtimeMs : Infinity;
    if (age < REFRESH_MS) return BIN;
    try {
      const get = async (f, ms) => {
        const r = await fetch(BASE + f, { signal: AbortSignal.timeout(ms) });
        if (!r.ok) throw new Error(`${f}: ${r.status}`);
        return Buffer.from(await r.arrayBuffer());
      };
      const [bin, sums] = await Promise.all([get(NAME, 90_000), get('SHA2-256SUMS', 20_000)]);
      const want = sums.toString().split('\n').map((l) => l.trim().split(/\s+/)).find((p) => p[1] === NAME)?.[0];
      if (!want || crypto.createHash('sha256').update(bin).digest('hex') !== want) throw new Error('بصمة الملف غلط');
      fs.mkdirSync(DIR, { recursive: true });
      fs.writeFileSync(`${BIN}.tmp`, bin, { mode: 0o755 });
      fs.renameSync(`${BIN}.tmp`, BIN);
    } catch (e) {
      if (age === Infinity) throw e;
      console.warn('[yt] update:', e.message); // نكمل بالنسخة القديمة
    }
    return BIN;
  })().finally(() => { pending = null; }));
}

// بيئة نظيفة: مفاتيح البوت ما توصل للبرنامج
const env = () => Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'HTTPS_PROXY', 'SSL_CERT_FILE'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
const ARGS = ['--ignore-config', '--no-playlist', '--playlist-items', '1', '--no-warnings', '--no-progress', '--no-cache-dir',
  '--js-runtimes', `node:${process.execPath}`, '--socket-timeout', '15', '-f', 'ba/b'];

// معلومات المقطع اللي جهزناها مسبقاً: ننزّل بها مباشرة بدون ما نطلب من الموقع مرة ثانية (فكرة من muse)
// لو انتهت صلاحيتها، yt-dlp يرجع للرابط الأصلي لحاله
export function openStream({ link, info }) {
  if (!info) return spawn(BIN, [...ARGS, '-o', '-', '--', link], { env: env(), stdio: ['ignore', 'pipe', 'pipe'] });
  const p = spawn(BIN, [...ARGS, '-o', '-', '--load-info-json', '-'], { env: env(), stdio: ['pipe', 'pipe', 'pipe'] });
  p.stdin.on('error', () => {});
  p.stdin.end(info);
  return p;
}

const cleanTitle = (t) => String(t ?? 'مقطع').replace(/[*_`~|<>@]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

// يشغّل yt-dlp ويرجع سطور JSON، أو يرمي خطأ فيه kind
async function run(args) {
  await ensureBin();
  return new Promise((resolve, reject) => {
    const p = spawn(BIN, args, { env: env(), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const t = setTimeout(() => p.kill('SIGKILL'), 40_000);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', (code) => {
      clearTimeout(t);
      const rows = out.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
      if (rows.length || code === 0) return resolve(rows);
      const e = new Error(err.trim().slice(-300) || 'انتهى الوقت');
      e.kind = /DRM/.test(err) ? 'drm' : /not a bot|\b429\b|\b403\b/i.test(err) ? 'blocked' : /private|unavailable|removed|copyright|age|country/i.test(err) ? 'gone' : 'fail';
      reject(e);
    });
  });
}

const HEAVY = ['automatic_captions', 'subtitles', 'thumbnails', 'heatmap', 'description', 'tags', 'chapters', 'comments'];
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
// يرجع { title, seconds, live, preview, info } أو يرمي خطأ فيه kind
export async function linkInfo(link) {
  let j;
  for (let n = 1; ; n++) {
    try { [j] = await run([...ARGS, '--dump-json', '--', link]); break; } catch (e) {
      // يوتيوب يرفض بشكل عشوائي: نعيد مرتين بس
      if (e.kind !== 'blocked' || !isYouTube(link) || n >= 3) throw e;
      await wait(1500 * n);
    }
  }
  if (!j) throw Object.assign(new Error('ما فيه مقطع'), { kind: 'gone' });
  for (const k of HEAVY) delete j[k];
  return { title: cleanTitle(j.title), seconds: Number(j.duration) || 0, live: Boolean(j.is_live), preview: /preview/i.test(j.format_id ?? ''), info: JSON.stringify(j) };
}

export const isYouTube = (link) => /(^|\.)(youtube\.com|youtu\.be)$/i.test(new URL(link).hostname);

// اسم مقطع يوتيوب من خدمة oEmbed الرسمية (تشتغل حتى لو رفض يعطينا الصوت). null لو خاص أو محذوف
export async function youtubeTitle(link) {
  const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(link)}`, { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) return null;
  const j = await r.json();
  return { title: String(j.title ?? ''), author: String(j.author_name ?? '').replace(/\s*-\s*Topic$|VEVO$/i, '') };
}

const words = (t) => [...new Set(String(t).normalize('NFKC').toLowerCase().replace(/[\u064B-\u065F\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه')
  .match(/[\p{L}\p{N}]+/gu) ?? [])];
// يشيل الزوائد من عنوان يوتيوب: (Official Video) [4K] ...
export const songName = (t) => {
  const s = String(t).replace(/[([{][^)\]}]*(official|video|audio|lyrics?|clip|hd|4k|كليب|كلمات|حصري|فيديو|رسمي)[^)\]}]*[)\]}]/gi, ' ')
    .replace(/\b(official|music video|lyrics?|video ?clip|audio)\b|فيديو كليب|حصرياً?/gi, ' ').replace(/\s(ft|feat|featuring)\b\.?.*$/i, ' ').replace(/\s+/g, ' ').trim();
  return (s || String(t)).slice(0, 120);
};
const EDITS = /^(remix|mix|mashup|bootleg|cover|nightcore|hardstyle|slowed|reverb|sped|speed|karaoke|instrumental|edit|8d|ريمكس|كفر|كاريوكي|مسرع|بطيء|بطيئ)$/;
// أقرب نتيجة: كم كلمة من الاسم المطلوب موجودة فيها. أقل من النصف = مو هي
export function rankMatches(name, rows, min = 0.5) {
  const want = words(name);
  return rows.map((r) => {
    const have = new Set(words(`${r.title} ${r.uploader ?? ''}`));
    const score = want.length ? want.filter((w) => have.has(w)).length / want.length : 0;
    // الكلمات الزايدة (ريمكس، كفر، نايتكور...) تنزّل النتيجة، فالأصلية تفوز
    const extra = words(r.title).filter((w) => !want.includes(w));
    const rank = score - Math.min(0.3, extra.length * 0.04) - (extra.some((w) => EDITS.test(w)) ? 0.6 : 0);
    return { ...r, score, rank };
  }).filter((r) => r.score >= min).sort((x, y) => y.rank - x.rank);
}

// يدور أغنية بالاسم في ساوند كلاود. يرجع { link, title } أو null
export async function searchSong(name) {
  const q = songName(name).replace(/[\r\n]+/g, ' ');
  const rows = await run(['--ignore-config', '--no-warnings', '--no-cache-dir', '--socket-timeout', '15', '--flat-playlist',
    '--print', '%(.{title,uploader,url,webpage_url,duration})j', '--', `scsearch15:${q}`]);
  const ok = rows.map((r) => ({ ...r, link: mediaLink(r.webpage_url) ?? mediaLink(r.url) }))
    .filter((r) => r.link && r.title && !(r.duration > MAX_SECONDS));
  // النسخ الرسمية غالباً محمية (DRM) أو مقطع 30 ثانية: نفحص كل نسخة ونختار أول وحدة تشتغل
  const list = rankMatches(q, ok).slice(0, 9);
  for (let k = 0; k < list.length; k += 3) {
    const part = list.slice(k, k + 3);
    const infos = await Promise.all(part.map((r) => linkInfo(r.link).catch((e) => { console.warn('[music] skip:', r.link, e.kind); return null; })));
    const n = infos.findIndex((x) => x && !x.live && !x.preview && x.seconds <= MAX_SECONDS);
    if (n >= 0) return { link: part[n].link, title: infos[n].title, seconds: infos[n].seconds, info: infos[n].info };
  }
  return null;
}
