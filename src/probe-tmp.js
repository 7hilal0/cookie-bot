// فحص مؤقت
import { resolveSong } from './music.js';
import { openStream } from './ytdl.js';
const one = async (link) => {
  const t0 = Date.now(), r = await resolveSong({ link }), t1 = Date.now();
  if (!r.track) return console.log('[probe]', link, 'NO', r.no);
  let n = 0, err = ''; const p = openStream(r.track);
  p.stdout.on('data', (d) => { n += d.length; }); p.stderr.on('data', (d) => { err += d; });
  const code = await new Promise((ok) => p.on('close', ok));
  console.log('[probe]', link.slice(-11), r.say ? 'بديل' : 'يوتيوب', '|', r.track.title, '|', n, 'bytes exit', code, `| ${t1 - t0}ms + ${Date.now() - t1}ms | info ${r.track.info?.length} | re-extract:`, /Extracting URL/.test(err), code ? err.slice(-150) : '');
};
for (const id of ['rMQiuxivmvw', 'kJQP7kiw5Fk', '9bZkp7q19f0', 'JGwWNGJdvx8', 'fJ9rUzIMcZQ', 'hT_nvWreIhg']) await one(`https://www.youtube.com/watch?v=${id}`).catch((e) => console.log('[probe]', id, 'ERR', e.message));
