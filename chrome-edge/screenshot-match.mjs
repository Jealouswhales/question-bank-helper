import { choiceKeyFor, normalize, questionRows, similarQuestions, stem, uniqueBankRows } from './bank.mjs';

const marker = /(?:^|(?<=[\s？?！!。；;：:]))[ \t]*(?:[○◯〇●◉⭕□☐☑✓»][ \t]*)?(?:[（(\[【][ \t]*([A-Ja-j])[ \t]*[）)\]】]|([A-Ja-j])[ \t]*[.．、:：,，)）\]])[ \t]*|^(?:[○◯〇●◉⭕□☐☑✓»][ \t]*)?(?:([A-J])(?:[ \t]+|$)|([A-J])(?=[\p{Script=Han}\d]))/gmu;
const bareInline = /(?:^|(?<=[ \t]))([A-J])[ \t]+(?=\S)/gmu;
const ignoredLine = /^(?:上一题|下一题|提交|答题卡|剩余时间|你的答案|正确答案|参考答案|查看解析|收起解析|本题得分)(?:$|\s|[:：])/u;
const screenshotHeading = /^(?:[|丨lI1]\s*)?\d{1,4}[.．、]\s*(?:单选题|多选题|判断题|填空题|不定项选择题)[\p{P}\s\d分]*$/u;

function choicesFromLabels(text, optionArea = false) {
  const labels = [...text.matchAll(marker)].filter(match => optionArea || match.index !== 0 || !(match[3] || match[4])).map(match => ({
    label: (match[1] || match[2] || match[3] || match[4]).toUpperCase(), at: match.index,
    end: match.index + match[0].length, fused: Boolean(match[4])
  }));
  if (optionArea && labels.length < 2) {
    const bare = [...text.matchAll(bareInline)];
    if (bare.length > 1 && bare[0].index === 0 && new Set(bare.map(match => match[1])).size === bare.length) {
      labels.splice(0, labels.length, ...bare.map(match => ({ label: match[1], at: match.index, end: match.index + match[0].length })));
    }
  }
  if (optionArea && labels.length >= 2) {
    const gaps = labels.slice(1).flatMap((next, index) => {
      const prior = labels[index];
      if (next.label.charCodeAt(0) - prior.label.charCodeAt(0) !== 2) return [];
      const missing = String.fromCharCode(prior.label.charCodeAt(0) + 1);
      if (labels.some(item => item.label === missing)) return [];
      const matches = [...text.matchAll(bareInline)].filter(match => match[1] === missing && match.index > prior.end && match.index < next.at);
      return matches.length === 1 ? [{ label: missing, at: matches[0].index, end: matches[0].index + matches[0][0].length }] : [];
    });
    labels.push(...gaps);
    labels.sort((a, b) => a.at - b.at);
  }
  const options = [];
  const seen = new Set();
  for (const [index, current] of labels.entries()) {
    if (seen.has(current.label)) break;
    seen.add(current.label);
    const value = text.slice(current.end, labels[index + 1]?.at)
      .split('\n').filter(line => !ignoredLine.test(line)).join(' ').trim();
    if (!value) continue;
    options.push(current.fused ? { label: current.label, text: value, originalText: current.label + value } : { label: current.label, text: value });
  }
  if (!options.length) return null;
  return { heading: text.slice(0, labels[0].at).trim(), choices: options, optionStart: labels[0].at };
}

function readOptions(text) {
  const labeled = choicesFromLabels(text, true);
  const unlabeled = (labeled?.heading ?? text).split('\n').filter(line => line && !ignoredLine.test(line) && !/^[（(]\s*[）)]$/u.test(line))
    .map(line => ({ label: '', text: line }));
  return [...unlabeled, ...(labeled?.choices || [])];
}

export function readScreenshot(raw, bankIndex, ocr = false) {
  const text = raw.split(/\r?\n/).map(line => normalize(line.replace(/([Ⓐ-Ⓙⓐ-ⓙ])([.．、:：,，)]?)/gu,
    (_, char, separator) => char.normalize('NFKC') + (separator || '.')))).filter(line => line && !screenshotHeading.test(line)).join('\n');
  const hasQuestion = query => Boolean(questionRows(bankIndex, query, ocr));
  if (hasQuestion(text)) return { query: text, choices: [] };
  const rawLines = text.split('\n');
  const prefix = rawLines.findLastIndex((_, i) => hasQuestion(rawLines.slice(0, i + 1).join(' ')));
  if (prefix >= 0) return { query: rawLines.slice(0, prefix + 1).join(' '), choices: readOptions(rawLines.slice(prefix + 1).join('\n')) };
  const labeled = choicesFromLabels(text);
  if (labeled?.heading && hasQuestion(labeled.heading)) {
    return { query: labeled.heading, choices: readOptions(text.slice(labeled.optionStart).trimStart()) };
  }
  const boundary = [...text.matchAll(/[?？!！]/gu)].map(match => match.index + 1).reverse()
    .find(index => hasQuestion(text.slice(0, index)));
  if (boundary !== undefined) return { query: text.slice(0, boundary), choices: readOptions(text.slice(boundary).trim()) };
  const lines = (labeled?.heading || text).split('\n');
  const heading = lines.join(' ');
  if (hasQuestion(heading)) return { query: heading, choices: labeled?.choices || [] };
  const lineMatch = lines.find(hasQuestion);
  if (lineMatch) {
    return { query: lineMatch, choices: labeled?.choices || readOptions(lines.slice(lines.indexOf(lineMatch) + 1).join('\n')) };
  }
  return { query: heading.slice(0, 700), choices: labeled?.choices || [] };
}

function verifyOptions(row, observed, ocr) {
  const key = choiceKeyFor(row);
  const known = Object.values(row.options);
  const expected = known.length ? known : row.texts;
  const keys = expected.map(key);
  const candidates = observed.map(item => {
    if (item.unverified) return null;
    const direct = key(ocr ? item.text.replace(/^[|丨]\s*(?=\p{Script=Han})/u, '') : item.text);
    const withoutGraphic = ocr && !item.label ? key(item.text.replace(/^[A-Za-z0-9()]{1,5}\s+(?=\p{Script=Han})/u, '')) : direct;
    const choices = keys.flatMap((value, index) => {
      if (value === direct || value === withoutGraphic) return [{ index, label: item.label }];
      if (item.originalText && value === key(item.originalText)) return [{ index, label: '' }];
      return [];
    });
    if (choices.length === 1) return choices[0];
    if (ocr && !choices.length && direct.length >= 12) {
      const similar = keys.flatMap((value, index) => {
        const a = [...value], b = [...direct];
        return a.length === b.length && a.filter((char, i) => char !== b[i]).length === 1
          ? [{ index, label: item.label, fuzzy: true }] : [];
      });
      if (similar.length === 1) return similar[0];
    }
    return null;
  });
  const positions = new Set();
  const choices = observed.map((item, position) => {
    const candidate = candidates[position];
    if (!candidate || candidates.some((other, index) => index !== position && other?.index === candidate.index)) {
      return { label: item.label, text: item.text, unverified: true };
    }
    positions.add(position);
    return { label: candidate.label, text: expected[candidate.index], fuzzy: Boolean(candidate.fuzzy) };
  });
  const full = known.length > 0 && positions.size === known.length && positions.size === observed.length;
  if (ocr && full && choices.length >= 3 && choices.filter(choice => !choice.label).length === 1 &&
      choices.every((choice, index) => !choice.label || choice.label === 'ABCDEFGHIJ'[index])) {
    const missing = choices.findIndex(choice => !choice.label);
    choices[missing].label = 'ABCDEFGHIJ'[missing];
  }
  return { row, choices, positions, hits: positions.size, full, known: known.length > 0 };
}

export function matchScreenshot(text, bankIndex, ocr = false, circledChoices) {
  const unbroken = questionRows(bankIndex, text, ocr);
  const { query, choices: parsedChoices } = unbroken ? { query: text, choices: [] } : readScreenshot(text, bankIndex, ocr);
  if (!query) return { kind: 'empty', rows: [] };
  const exact = unbroken || questionRows(bankIndex, query, ocr);
  const rows = uniqueBankRows(exact || similarQuestions([...bankIndex.values()].map(group => group[0]), query)
    .flatMap(row => bankIndex.get(row.key)));
  const readable = circledChoices?.filter(choice => !choice.unverified).length || 0;
  const circled = readable >= 2 ? rows.map(row => verifyOptions(row, circledChoices, ocr)) : null;
  const useCircled = circled?.some(match => match.known && match.hits === readable);
  const choices = useCircled ? circledChoices : parsedChoices;
  if (!rows.length) return { kind: 'missing', rows, observed: choices };

  const pick = (kind, match) => ({ kind, rows: [match.row], choices: match.choices.length ? match.choices : undefined });
  const ambiguous = candidates => ({ kind: 'ambiguous', rows: candidates, observed: choices });
  const compared = useCircled ? circled : rows.map(row => verifyOptions(row, choices, ocr));
  const full = compared.filter(match => match.full);
  const consistent = compared.filter(match => match.known && match.hits >= 2 && match.hits === (useCircled ? readable : choices.length));
  if (full.length && consistent.length > 1) return ambiguous(consistent.map(match => match.row));
  if (full.length === 1) return pick(exact ? 'verified' : 'similarVerified', full[0]);
  if (consistent.length === 1 && compared.every(match => match.known)) {
    return pick(exact ? 'partial' : 'similarPartial', consistent[0]);
  }

  if (exact) {
    if (rows.length > 1) {
      // A noisy option can be left unverified when the other exact matches uniquely identify the version.
      const winner = compared.find(match => match.known && match.hits >= 2 && compared.every(other => other === match ||
        (other.known && other.hits < match.hits && [...other.positions].every(position => match.positions.has(position)))));
      if (winner) return pick('reference', winner);
      return ambiguous(consistent.length > 1 ? consistent.map(match => match.row) : rows);
    }
    const [match] = compared;
    if (choices.length && match.known) {
      return pick(match.hits === choices.length ? 'partial' : match.hits >= 2 ? 'reference' : 'mismatch', match);
    }
    return pick('stem', match);
  }
  if (new Set(rows.map(row => row.key)).size < rows.length) return ambiguous(rows);
  if (compared.length === 1) return pick('similar', compared[0]);
  return { kind: 'similar', rows, observed: choices };
}
