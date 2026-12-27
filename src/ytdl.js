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
const HOSTS = /^(?:(?:www|m|music)\.)?(?:youtube\.com|youtu\.be|soundcloud\.com)$/i;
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

export function openStream(link) {
  return spawn(BIN, [...ARGS, '-o', '-', '--', link], { env: env(), stdio: ['ignore', 'pipe', 'pipe'] });
}

// يرجع { title, seconds, live } أو يرمي خطأ فيه kind
export async function linkInfo(link) {
  await ensureBin();
  return new Promise((resolve, reject) => {
    const p = spawn(BIN, [...ARGS, '--print', '%(.{title,duration,is_live})j', '--', link], { env: env(), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const t = setTimeout(() => p.kill('SIGKILL'), 40_000);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', () => {
      clearTimeout(t);
      try {
        const j = JSON.parse(out.trim().split('\n')[0]);
        return resolve({ title: String(j.title ?? 'مقطع').replace(/[*_`~|<>@]/g, ' ').slice(0, 80), seconds: Number(j.duration) || 0, live: Boolean(j.is_live) });
      } catch {}
      const e = new Error(err.trim().slice(-300) || 'انتهى الوقت');
      e.kind = /not a bot|\b429\b|\b403\b/i.test(err) ? 'blocked' : /private|unavailable|removed|copyright|age|country/i.test(err) ? 'gone' : 'fail';
      reject(e);
    });
  });
}
