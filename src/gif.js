// بحث GIF: KLIPY (بديل Tenor بعد إغلاقه) أو GIPHY — حسب المفتاح الموجود
const KLIPY = process.env.KLIPY_API_KEY;
const GIPHY = process.env.GIPHY_API_KEY;
export const gifEnabled = () => Boolean(KLIPY || GIPHY);

// يجمع كل روابط GIF من رد الـ API بغض النظر عن شكله
function collectGifUrls(obj, out = []) {
  if (!obj || typeof obj !== 'object') return out;
  for (const v of Object.values(obj)) {
    if (typeof v === 'string' && /^https:\/\/\S+\.gif(\?|$)/i.test(v)) out.push(v);
    else if (typeof v === 'object') collectGifUrls(v, out);
  }
  return out;
}

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export async function searchGif(query) {
  if (!query || !gifEnabled()) return null;
  const q = encodeURIComponent(String(query).slice(0, 60));
  try {
    let items = [];
    if (KLIPY) {
      const d = await getJson(`https://api.klipy.com/api/v1/${KLIPY}/gifs/search?q=${q}&per_page=10&customer_id=cookie-bot&content_filter=medium`);
      items = d?.data?.data ?? d?.data ?? d?.results ?? [];
    } else {
      const d = await getJson(`https://api.giphy.com/v1/gifs/search?api_key=${GIPHY}&q=${q}&limit=10&rating=pg`);
      items = (d?.data ?? []).map((g) => g?.images?.downsized_medium ?? g?.images?.original ?? g);
    }
    if (!Array.isArray(items) || !items.length) {
      console.log('[gif] empty/unknown response shape:', JSON.stringify(items).slice(0, 300));
      return null;
    }
    const pick = items[Math.floor(Math.random() * Math.min(items.length, 8))];
    const urls = collectGifUrls(pick);
    // نفضّل الحجم المتوسط إن وُجد
    return urls.find((u) => /\/(md|medium|downsized)/i.test(u)) ?? urls[0] ?? null;
  } catch (e) {
    console.error('[gif] search failed:', e?.message ?? e);
    return null;
  }
}
