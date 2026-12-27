// فحص مؤقت: مقارنة إعدادات muse مع إعداداتنا
import { spawn } from 'node:child_process';
import { ensureBin, linkInfo } from './ytdl.js';
const run = (bin, id) => new Promise((ok) => {
  const p = spawn(bin, ['--dump-single-json', '--no-playlist', '--check-formats', '--skip-download', '--no-warnings', '--no-cache-dir', '--js-runtimes', 'node', '-f', 'bestaudio/best', '-S', 'proto:https', `https://www.youtube.com/watch?v=${id}`],
    { env: { PATH: process.env.PATH, HOME: process.env.HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
  let e = '', n = 0; const t = setTimeout(() => p.kill('SIGKILL'), 45_000);
  p.stdout.on('data', (d) => { n += d.length; }); p.stderr.on('data', (d) => { e += d; });
  p.on('close', (c) => { clearTimeout(t); ok(c === 0 && n ? 'OK' : `FAIL ${e.slice(0, 90)}`); });
});
const bin = await ensureBin();
for (const id of ['rMQiuxivmvw', 'kJQP7kiw5Fk', 'dQw4w9WgXcQ', 'JGwWNGJdvx8', '9bZkp7q19f0']) {
  const [muse, ours] = [await run(bin, id), await linkInfo(`https://www.youtube.com/watch?v=${id}`).then(() => 'OK', (e) => `FAIL ${e.kind}`)];
  console.log(`[probe] ${id} | muse: ${muse} | كوكي: ${ours}`);
}
