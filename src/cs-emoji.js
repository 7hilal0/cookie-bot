import { createCanvas } from '@napi-rs/canvas';

// إيموجي العملة :Cs: — يُنشأ تلقائياً كإيموجي للتطبيق (يشتغل في كل السيرفرات)
let tag = '🍪';
export const csEmoji = () => tag;

function drawIcon() {
  const c = createCanvas(128, 128);
  const x = c.getContext('2d');
  const g = x.createRadialGradient(50, 45, 8, 64, 64, 64);
  g.addColorStop(0, '#ffe27a'); g.addColorStop(1, '#e0a010');
  x.fillStyle = g; x.beginPath(); x.arc(64, 64, 60, 0, Math.PI * 2); x.fill();
  x.lineWidth = 6; x.strokeStyle = '#b87808'; x.stroke();
  x.fillStyle = '#7a4a00'; x.font = 'bold 58px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('Cs', 64, 68);
  return c.toBuffer('image/png');
}

export async function setupCsEmoji(client) {
  try {
    const list = await client.application.emojis.fetch();
    let em = list.find((e) => e.name === 'Cs');
    em ??= await client.application.emojis.create({ attachment: drawIcon(), name: 'Cs' });
    tag = `<:${em.name}:${em.id}>`;
    console.log('[emoji] Cs =', tag);
  } catch (e) {
    console.error('[emoji] تعذر إنشاء إيموجي Cs:', e?.message ?? e);
  }
}
