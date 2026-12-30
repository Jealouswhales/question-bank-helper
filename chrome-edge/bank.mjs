export const bankStorageKey = 'questionBank';
export const sourceStorageKey = 'questionBankSource';
// These CJK Radicals Supplement glyphs can occur in PDF text in place of the unified characters.
const pdfRadicals = { '⻅': '见', '⻆': '角', '⻓': '长', '⻔': '门', '⻛': '风', '⻢': '马', '⻬': '齐' };

export function normalize(text) {
  return text.normalize('NFC')
    .replace(/[\u2e80-\u2fdf\uf900-\ufaff]/g, char => pdfRadicals[char] || char.normalize('NFKC'))
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/[ \t\r\n\u00a0\u3000]+/g, ' ').trim();
}

const punctuation = { '，': ',', '。': '.', '？': '?', '！': '!', '；': ';', '：': ':', '（': '(', '）': ')', '“': '"', '”': '"', '‘': "'", '’': "'", '．': '.' };

function textKey(text) {
  return normalize(text).replace(/[，。？！；：（）“”‘’．]/g, char => punctuation[char])
    .replace(/戶/g, '户')
    .replace(/(?<=\p{Script=Han}) (?=[\p{Script=Han}\p{P}\d])|(?<=[\p{P}\d]) (?=\p{Script=Han})/gu, '');
}

export function stem(text) {
  const content = normalize(text)
    .replace(/^(?:[【\[(（]\s*)?(?:单选题?|多选题?|不定项选择题|判断题?|填空题|选择题)(?:\s*[】\])）:：]|\s+)/, '').trim()
    .replace(/^(?:第\s*\d+\s*题\s*[:：.、]?\s*|\d{1,4}[、．]\s*|\d{1,4}\.\s+)/, '')
    .replace(/^(?:[【\[(（]\s*)?(?:单选题?|多选题?|不定项选择题|判断题?|填空题|选择题)(?:\s*[】\])）:：]|\s+)/, '')
    .replace(/^\s*[（(]\s*\d+(?:\.\d+)?\s*分\s*[）)]\s*/, '');
  return textKey(content).replace(/\s*\(\s*\)\s*([.?!])?$/, '$1');
}

const fillGap = /[_＿]{2,}|(?<![A-Za-z0-9_])[_＿](?![A-Za-z0-9_])|[—–]{2,}|-{3,}|[…⋯]+|\.{3,}|[（(]\s*[）)]|\[\s*\]|【\s*】/gu;
const fillCluster = /____(?:\s*(?:[,，、；;]|和|与|及)?\s*____)+/gu;
const fillAliases = new WeakMap();

function fillKey(text) {
  return stem(normalize(text).replace(fillGap, ' ____ '))
    .replace(/\s*____\s*/gu, '____')
    .replace(/(?<=\p{Script=Han}) (?=[A-Za-z\d])|(?<=[A-Za-z\d]) (?=\p{Script=Han})/gu, '')
    .replace(/(?<![A-Za-z])ai(?![A-Za-z])/gi, 'AI');
}

function screenshotKey(text) {
  return stem(normalize(text).replace(/[“”‘’"'`´]/gu, '')
    .replace(/人类和干涉/gu, '人类干涉')
    .replace(/[_＿]+\s*[。.]?(?=\s*[,，])/gu, '____')
    .replace(/[_＿]+/gu, '____'))
    .replace(/\s*(?:[_＿]+|[—–]{2,})\s*$/u, '').trimEnd();
}

export function isFillQuestion(row) {
  return !Object.keys(row.options).length && fillKey(row.question).includes('____');
}

export function questionRows(index, text, ocr = false) {
  const direct = index.get(stem(text));
  if (direct) return direct;
  const aliases = fillAliases.get(index);
  if (!aliases) return undefined;
  const lookup = key => key.includes('____')
    ? aliases.exact.get(key) || aliases.grouped.get(key.replace(fillCluster, '____'))
    : aliases.plain.get(key);
  const found = lookup(fillKey(text));
  if (found || !ocr) return found;
  const screenshot = aliases.screenshot.get(screenshotKey(text));
  if (screenshot) return screenshot;
  // OCR sometimes reads the I in the standalone label AI as a lowercase L or a 1.
  const corrected = normalize(text).replace(/(?<![A-Za-z0-9])A[l1](?![A-Za-z0-9])/gu, 'AI');
  return lookup(fillKey(corrected));
}

const letterPattern = /^[A-J]$/i;

function strings(value, field, allowRepeats = false) {
  const list = Array.isArray(value) ? value : [value];
  if (!list.length || list.some(item => typeof item !== 'string' || !normalize(item))) {
    throw new Error(`${field}须为非空文字或文字数组`);
  }
  const result = list.map(normalize);
  if (!allowRepeats && new Set(result).size !== result.length) throw new Error(`${field}包含重复项`);
  return result;
}

function readOptions(value) {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('options 须为以 A、B 等字母为键的对象');
  }
  const entries = Object.entries(value);
  if (entries.length < 2) throw new Error('options 至少需要两个选项');
  const options = {};
  for (const [label, text] of entries) {
    const key = label.toUpperCase();
    if (!letterPattern.test(key) || Object.hasOwn(options, key) || typeof text !== 'string' || !normalize(text)) {
      throw new Error('options 包含无效或重复的选项');
    }
    options[key] = normalize(text);
  }
  return options;
}

export function parseBank(source) {
  let rows;
  try {
    rows = JSON.parse(source.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('无法读取 JSON。请参照示例题库检查格式');
  }
  if (!Array.isArray(rows) || !rows.length) throw new Error('题库须为包含至少一道题的 JSON 数组');

  return rows.map((row, index) => {
    try {
      if (!row || typeof row.question !== 'string' || !stem(row.question)) {
        throw new Error('缺少题干 question');
      }
      const options = readOptions(row.options);
      if ((row.answer === undefined) === (row.answerText === undefined)) {
        throw new Error('请填写 answer 或 answerText 中的一项');
      }
      const labels = row.answer === undefined ? [] : strings(row.answer, 'answer').map(label => label.toUpperCase());
      if (labels.some(label => !letterPattern.test(label)) || new Set(labels).size !== labels.length) {
        throw new Error('answer 须为 A–J 中的单个字母或字母数组');
      }
      if (Object.keys(options).length && labels.some(label => !Object.hasOwn(options, label))) {
        throw new Error('answer 引用了 options 中没有的选项');
      }
      const texts = row.answerText === undefined
        ? labels.map(label => options[label]).filter(Boolean)
        : strings(row.answerText, 'answerText', !Object.keys(options).length);
      if (Object.keys(options).length && texts.some(answer => !Object.values(options).includes(answer))) {
        throw new Error('answerText 须与 options 中的选项文字一致');
      }
      return { question: row.question.trim(), key: stem(row.question), options, labels, texts };
    } catch (error) {
      throw new Error(`第 ${index + 1} 条题目 · ${error.message}`);
    }
  });
}

export function indexBank(bank) {
  const index = new Map();
  const aliases = { exact: new Map(), grouped: new Map(), plain: new Map(), screenshot: new Map() };
  function append(map, key, row) {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(row);
  }
  for (const row of bank) {
    append(index, row.key, row);
    append(aliases.screenshot, screenshotKey(row.question), row);
    if (!isFillQuestion(row)) continue;
    const key = fillKey(row.question);
    const grouped = key.replace(fillCluster, '____');
    append(aliases.exact, key, row);
    append(aliases.grouped, grouped, row);
    for (const plain of new Set([key.replaceAll('____', ''), grouped.replaceAll('____', '')])) append(aliases.plain, stem(plain), row);
  }
  fillAliases.set(index, aliases);
  return index;
}

function bigrams(value) {
  const chars = [...value.replace(/\s/g, '')];
  return new Set(chars.slice(1).map((char, index) => chars[index] + char));
}

export function similarQuestions(bank, query) {
  const key = stem(query);
  if ([...key].length < 5) return [];
  const needles = bigrams(key);
  const ranked = bank.map(row => {
    const words = bigrams(row.key);
    const common = [...needles].filter(word => words.has(word)).length;
    const base = Math.max(2 * common / (needles.size + words.size), needles.size ? common / needles.size * 0.85 : 0);
    const clean = value => value.replace(/[\s_＿\p{P}]/gu, '');
    const a = [...clean(key)], b = [...clean(row.key)];
    let prefix = 0;
    while (prefix < Math.min(a.length, b.length) && a[prefix] === b[prefix]) prefix++;
    const lengthRatio = Math.min(a.length, b.length) / Math.max(a.length, b.length, 1);
    const bonus = prefix >= 2 ? Math.min(prefix, 8) / 8 * 0.15 * lengthRatio : 0;
    return { row, score: base + bonus };
  });
  return ranked.filter(entry => entry.score >= 0.25)
    .sort((a, b) => b.score - a.score).slice(0, 4).map(entry => entry.row);
}

function signature(values) {
  return JSON.stringify([...values].sort());
}

export function choiceKeyFor(row) {
  const truth = signature(Object.values(row.options).map(textKey)) === signature(['正确', '错误']) || (!Object.keys(row.options).length && row.texts.length === 1 && /^(?:正确|错误|对|错|对的|错的|是|否|√|✓|×|✗)$/u.test(textKey(row.texts[0])));
  return text => {
    const key = textKey(text).replace(/[.!?;]+$/u, '');
    if (truth && /^(?:正确|对|对的|是|√|✓)$/u.test(key)) return '正确';
    if (truth && /^(?:错误|错|错的|否|×|✗)$/u.test(key)) return '错误';
    return key;
  };
}

export function uniqueBankRows(rows) {
  const seen = new Set();
  return rows.filter(row => {
    const key = choiceKeyFor(row);
    const answers = row.texts.map(key);
    const identity = JSON.stringify([stem(row.question), Object.values(row.options).map(key).sort(),
      isFillQuestion(row) ? answers : answers.sort(), row.texts.length ? [] : [...row.labels].sort()]);
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
}

export function answerForPage(rows, choices) {
  const matches = [];
  for (const row of rows) {
    const key = choiceKeyFor(row);
    const options = Object.values(row.options).map(key);
    const available = choices.map(choice => key(choice.text));
    if (options.length && signature(options) !== signature(available)) continue;
    const answers = row.texts.map(key);
    if (!answers.length || new Set(answers).size !== answers.length ||
        answers.some(text => available.filter(option => option === text).length !== 1)) continue;
    matches.push({ row, indexes: answers.map(text => available.indexOf(text)) });
  }
  return matches.length && matches.every(match => signature(match.indexes) === signature(matches[0].indexes)) ? matches[0] : null;
}
