import fs from 'node:fs';
import path from 'node:path';

// مكان الحفظ: على Railway نربط Volume على /data ونضع DATA_DIR=/data
const DIR = process.env.DATA_DIR || './data';
const FILE = path.join(DIR, 'knowledge.json');
const MAX_ITEMS = 150;
const MAX_CHARS = 8000;

let items = [];
try {
  items = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {
  items = [];
}

function save() {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(items, null, 2));
  fs.renameSync(tmp, FILE);
}

export function addKnowledge(question, answer) {
  items.push({
    q: question.slice(0, 300),
    a: answer.slice(0, 600),
    at: new Date().toISOString(),
  });
  if (items.length > MAX_ITEMS) items = items.slice(-MAX_ITEMS);
  save();
}

export function allKnowledge() {
  return items;
}

// نص يُضاف لتعليمات النموذج
export function knowledgeBlock() {
  if (!items.length) return '';
  let text = '';
  for (const it of items) text += `- س: ${it.q}\n  ج (من بابا هلال): ${it.a}\n`;
  if (text.length > MAX_CHARS) text = text.slice(-MAX_CHARS);
  return (
    '\n\nمعلومات عن نفسك علّمك إياها أبوك هلال. هذه حقائق عنك واعتمد إجاباته كإجاباتك أنت، ' +
    'وإذا سألك أحد عن نفسك فأجب بها (بأسلوبك العفوي):\n' + text
  );
}
