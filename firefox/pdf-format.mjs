import { normalize, parseBank } from './bank.mjs';

const type = '单项选择题|多项选择题|不定项选择题|单选题?|多选题?|判断题?|填空题|选择题|简答题';
const typedHeading = new RegExp(`^(?:第\\s*(\\d+)\\s*题\\s*|(?:\\d+)[.、．)）]\\s*)[【\\[(（]\\s*(${type})\\s*[】\\])）]\\s*(?:[（(]\\s*\\d+(?:\\.\\d+)?\\s*分\\s*[）)]\\s*)?(.*)$`);
const numberedHeading = /^(?:第\s*\d+\s*题\s*[:：]?\s*|\d{1,4}[.、．)）]\s*)(\D.*)?$/;
const optionStart = /^([A-Ja-j])[.．、:：)）]\s*(.*)$/;
const answerStart = /^(?:【\s*)?(?:正确答案|参考答案|标准答案|答案)\s*(?:】\s*[:：]?|[:：])\s*(.*)$/;
const footer = /^(?:\d+\s*\/\s*\d+|第\s*\d+\s*页(?:\s*共\s*\d+\s*页)?|第[一二三四五六七八九十百\d]+讲\s*[:：].*)$/;
const instruction = /^(?:【\s*)?(?:答案解析|解析|解答|得分|你的答案|我的答案|学生答案)\s*[】:：]/;
const pointLine = /^[（(]\s*\d+(?:\.\d+)?\s*分\s*[）)]$/;

export function parsePdfLines(lines) {
  const rows = [];
  let current;
  let skipped = 0;

  function finish() {
    if (!current) return;
    const question = current.question.join(' ');
    const answers = current.answers.join(' ').replace(/\s*[（(][^()（）]*(?:少选|漏选|错选|选错|多选|不得分)[^()（）]*[）)]\s*$/, '').trim();
    if (!question || !answers || current.invalid) {
      skipped++;
      current = null;
      return;
    }
    const options = Object.fromEntries(Object.entries(current.options).map(([key, pieces]) => [key, pieces.join(' ')]));
    const hasOptions = Object.keys(options).length > 0;
    const row = { question };
    if (hasOptions) row.options = options;
    if (current.type !== '填空题' && /^[A-J](?:\s*[,，、;；/]?\s*[A-J])*$/i.test(answers)) {
      row.answer = answers.toUpperCase().match(/[A-J]/g);
    } else {
      row.answerText = answers;
    }
    try {
      rows.push(parseBank(JSON.stringify([row]))[0]);
    } catch {
      skipped++;
    }
    current = null;
  }

  function addOption(match) {
    const label = match[1].toUpperCase();
    if (Object.hasOwn(current.options, label)) {
      current.invalid = true;
      return;
    }
    current.options[label] = match[2] ? [match[2]] : [];
    current.tail = current.options[label];
  }

  for (const raw of lines) {
    let line = normalize(raw);
    if (!line || footer.test(line) || pointLine.test(line)) continue;
    const headed = typedHeading.exec(line);
    const numbered = !headed && numberedHeading.exec(line);
    if (headed || numbered) {
      finish();
      current = { type: headed?.[2], question: [], options: {}, answers: [], tail: null, answered: false, invalid: false };
      current.tail = current.question;
      line = (headed?.[3] || numbered?.[1] || '').trim();
      if (!line) continue;
    }
    if (!current) continue;
    const answer = answerStart.exec(line);
    if (answer) {
      if (current.answered) current.invalid = true;
      current.answered = true;
      current.tail = answer[1] ? null : current.answers;
      if (answer[1]) current.answers.push(answer[1]);
      continue;
    }
    if (instruction.test(line)) {
      current.tail = null;
      continue;
    }
    if (!current.answered && optionStart.test(line)) {
      const segments = line.split(/\s+(?=[A-Ja-j][.．、:：)）]\s*)/);
      for (const segment of segments) addOption(optionStart.exec(segment));
      continue;
    }
    if (current.tail) {
      current.tail.push(line);
      if (current.answered) current.tail = null;
    }
  }
  finish();
  return { rows, skipped };
}

export function pdfTextLines(items) {
  const lines = [];
  let parts = [];
  let y;
  const flush = () => {
    if (parts.length) lines.push(parts.join(''));
    parts = [];
    y = undefined;
  };
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    const baseline = item.transform[5];
    const height = Math.abs(item.transform[3]);
    if (item.str.trim() && y !== undefined && Math.abs(baseline - y) > Math.max(2, height * 0.65)) flush();
    if (item.str) {
      parts.push(item.str);
      if (y === undefined && item.str.trim()) y = baseline;
    }
    if (item.hasEOL) flush();
  }
  flush();
  return lines;
}
