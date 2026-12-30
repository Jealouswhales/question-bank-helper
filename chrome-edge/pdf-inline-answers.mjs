import { normalize, parseBank, stem } from './bank.mjs';

const numberOnly = /^(\d{1,4})[.．、)）]$/u;
const numberPrefix = /^\s*(\d{1,4})[.．、)）]\s+/u;

export function taggedPdfListEntries(tree, items) {
  const entries = [];
  const content = new Map();

  function visit(node, entry, emphasis) {
    if (node.role === 'LI') {
      const parent = entry;
      entry = { number: null, parts: [], children: [] };
      (parent ? parent.children : entries).push(entry);
    }
    if (node.role === 'Strong') emphasis = node;
    if (node.type === 'content' && entry) content.set(node.id, { entry, emphasis });
    for (const child of node.children || []) visit(child, entry, emphasis);
  }
  if (!tree) return entries;
  visit(tree, null, null);
  if (!content.size) return [];

  const stack = [];
  let pendingNumber;
  for (const item of items) {
    if (item.type === 'beginMarkedContent' || item.type === 'beginMarkedContentProps') {
      stack.push(item.id ? content.get(item.id) : stack.at(-1));
    } else if (item.type === 'endMarkedContent') {
      stack.pop();
    } else if (typeof item.str === 'string' && item.str) {
      const tagged = stack.at(-1);
      const baseline = item.transform[5];
      if (!tagged) {
        const match = numberOnly.exec(normalize(item.str));
        if (match) pendingNumber = { value: Number(match[1]), baseline };
        else if (item.str.trim()) pendingNumber = undefined;
        continue;
      }
      const { entry, emphasis } = tagged;
      if (!entry.parts.length && pendingNumber && Math.abs(baseline - pendingNumber.baseline) < 2) {
        entry.number = pendingNumber.value;
        pendingNumber = undefined;
      }
      const previous = entry.parts.at(-1);
      const lineBreak = previous && Math.abs(baseline - previous.baseline) > Math.max(2, Math.abs(item.transform[3]) * 0.65);
      entry.parts.push({ text: `${lineBreak ? ' ' : ''}${item.str}`, emphasis, baseline });
    }
  }
  return entries.filter(entry => entry.parts.length);
}

function tidy(text) {
  return normalize(text).replace(/(?<=\p{Script=Han}) (?=[\p{Script=Han}\p{P}])|(?<=\p{P}) (?=\p{Script=Han})/gu, '');
}

export function inlineFillRows(pages) {
  const entries = [];
  for (const page of pages) {
    for (const [index, entry] of page.entries()) {
      const first = entry.parts[0];
      const numbered = !first.emphasis && (numberPrefix.exec(first.text) || numberOnly.exec(first.text.trim()));
      if (numbered) {
        entry.number ??= Number(numbered[1]);
        first.text = first.text.slice(numbered[0].length);
      }
      if (entry.number !== null) {
        entries.push(entry);
      } else if (index === 0 && entries.length && page[1]?.number === entries.at(-1).number + 1) {
        // A list item continuing across a page boundary has no second list label.
        const normal = entries.at(-1).parts;
        normal.push({ ...first, text: ` ${first.text}` }, ...entry.parts.slice(1));
      }
    }
  }

  const rows = [];
  for (const { parts, children } of entries) {
    const runs = [];
    for (const part of parts) {
      const prior = runs.at(-1);
      if (prior && prior.emphasis === part.emphasis) prior.text += part.text;
      else runs.push({ text: part.text, emphasis: part.emphasis });
    }
    const question = [];
    const answers = [];
    for (const run of runs) {
      const text = tidy(run.text);
      if (run.emphasis && /[\p{L}\p{N}]/u.test(text)) {
        question.push(' ____ ');
        answers.push(text);
      } else {
        question.push(run.text);
      }
    }
    if (!answers.length && children.length && /(?:包括|分为|分成|有哪些)\s*[:：]?$/u.test(tidy(question.join('')))) {
      const list = children.map(child => {
        const plain = child.parts.filter(part => !part.emphasis).map(part => part.text).join('');
        if (/[\p{L}\p{N}]/u.test(plain)) return '';
        return tidy(child.parts.map(part => part.text).join(''));
      });
      if (list.every(Boolean)) {
        answers.push(...list);
        question.push(` ${list.map(() => '____').join('、')}`);
      }
    }
    const prompt = tidy(question.join(''));
    const plain = stem(prompt.replace(/_+/gu, ''));
    if (!answers.length || !/[\p{L}\p{N}]/u.test(plain)) continue;
    rows.push({ question: prompt, answerText: answers });
  }
  return { rows: rows.length ? parseBank(JSON.stringify(rows)) : [], skipped: entries.length - rows.length };
}
