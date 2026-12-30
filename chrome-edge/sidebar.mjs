import { decodeExamFont } from './font-decode.mjs';
import { answerForPage, bankStorageKey, choiceKeyFor, indexBank, isFillQuestion, questionRows, similarQuestions, sourceStorageKey, stem, uniqueBankRows } from './bank.mjs';
import { inspectExercise } from './page.mjs';
import { lookupKey, sidebarEnabledKey } from './sidebar-state.mjs';
import { installScreenshotControls } from './screenshot.mjs';
import { matchScreenshot, readScreenshot } from './screenshot-match.mjs';
import { recognizeScreenshot, clarifyLightScreenshot } from './screenshot.mjs';

const api = globalThis.browser || globalThis.chrome;
const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const modeKey = 'answerMode';
const submitAfterSelectKey = 'submitAfterSelect';
let mode = 'manual';
let bank = [];
let index = indexBank(bank);
let busy = true;
let windowId;
let tabRevision = 0;
function setBank(rows, source) {
  bank = rows.map(row => ({ ...row, key: stem(row.question) }));
  index = indexBank(bank);
  const label = [source?.kind, rows.length ? `${rows.length} 道题` : '尚未导入题库'];
  if (source?.skipped) label.push(`${source.skipped} 条未识别`);
  if (source?.blankPages) label.push(`${source.blankPages} 页无文字`);
  ui['bank-status'].textContent = label.filter(Boolean).join(' · ');
}

function setBusy(value) {
  busy = value;
  ui.mode.disabled = value;
  ui.scan.disabled = value || !bank.length;
  ui.search.disabled = value || !bank.length;
}

function setMode(value) {
  mode = value === 'auto' ? 'auto' : 'manual';
  ui.mode.querySelector(`input[value=${mode}]`).checked = true;
  ui.scan.textContent = mode === 'auto' ? '识别并勾选当前页面' : '显示匹配答案';
}

function makeCard(target, question, answer, note, options = []) {
  const card = document.createElement('article');
  card.className = 'result';
  const title = document.createElement('h2');
  title.textContent = question;
  card.append(title);
  for (const [className, content] of [['answer', answer], ['note', note]]) {
    if (!content) continue;
    const text = document.createElement('p');
    text.className = className;
    text.textContent = content;
    card.append(text);
  }
  if (options.length) {
    const list = document.createElement('ul');
    list.className = 'choices';
    list.setAttribute('aria-label', '匹配选项');
    for (const option of options) {
      const line = document.createElement('li');
      const label = option.label ? `${option.label}. ` : '';
      line.textContent = `${label}${option.text}${option.unverified ? '（待核对）' : ''}`;
      if (option.correct) line.className = 'choice-correct';
      list.append(line);
    }
    card.append(list);
  }
  target.append(card);
  return card.querySelector('.note');
}

// A short Latin acronym followed by a Chinese expansion is one of several accepted forms.
// Preserve other slashes, such as fractions or paths, whose meaning is ambiguous.
function fillAnswerValues(row) {
  return row.texts.map(value => {
    const match = /^([A-Za-z][A-Za-z0-9-]{1,15})\s*[/／]\s*(?=\p{Script=Han})/u.exec(value);
    return match ? match[1] : value;
  });
}

function bankAnswer(row) {
  if (!row.texts.length) return `题库原选项 ${row.labels.join('、')}`;
  if (isFillQuestion(row) && row.texts.length > 1) return row.texts.map((text, index) => `第 ${index + 1} 空 · ${text}`).join(' / ');
  return row.texts.join(' / ');
}

function bankCard(target, row, note, showAnswer = true, choices) {
  const key = choiceKeyFor(row);
  const answers = new Set(row.texts.map(key));
  const options = choices || Object.entries(row.options).map(([label, text]) => ({ label, text }));
  const display = options.map(option => ({ ...option, correct: showAnswer && !option.unverified && (answers.has(key(option.text)) || (!row.texts.length && row.labels.includes(option.label))) }));
  let answer = '';
  const notes = [note];
  if (showAnswer) {
    if (choices) {
      const confirmed = display.filter(option => option.correct);
      const missing = row.texts.filter(text => !confirmed.some(option => key(option.text) === key(text)));
      answer = confirmed.map(option => option.label ? `${option.label} · ${option.text}` : option.text).join(' / ');
      if (missing.length) {
        if (!confirmed.length) {
          answer = `题库答案文字 · ${missing.join(' / ')}`;
          notes.push('截图中的答案字母待核对');
        } else {
          notes.push(`未定位字母的答案文字：${missing.join(' / ')}`);
        }
      }
      if (!row.texts.length) notes.push('题库只有答案字母，无法核对截图中的选项');
    } else {
      answer = bankAnswer(row);
    }
  }
  makeCard(target, row.question, answer, notes.filter(Boolean).join(' · '), display);
}

function renderMatches(query, status, results, emptyMessage, ocr = false, circledChoices) {
  results.replaceChildren();
  if (!bank.length && !ocr) {
    status.textContent = '请先导入题库';
    return 'empty';
  }
  if (!query) {
    status.textContent = emptyMessage;
    return 'empty';
  }
  const match = matchScreenshot(query, index, ocr, circledChoices);
  const messages = {
    empty: emptyMessage,
    missing: '题库中未找到匹配题干',
    verified: '已核对题干和全部选项',
    similarVerified: '选项一致，题干相近，请核对题干',
    similarPartial: '部分选项一致，题干相近，请核对题干',
    partial: '已核对截图中的部分选项',
    reference: '题干已匹配，部分选项识别有差异，请核对',
    ambiguous: '找到多个候选版本，当前信息无法确认答案',
    mismatch: '题干匹配，但选项与题库有差异，无法确认答案',
    stem: '已匹配题干',
    similar: '题干相近，请核对题干和选项'
  };
  status.textContent = messages[match.kind];
  if (match.kind === 'missing' || match.kind === 'empty') return match.kind;
  const showAnswer = !['ambiguous', 'mismatch'].includes(match.kind);
  if (match.observed?.some(option => option.label)) {
    makeCard(results, '截图选项', '', '', match.observed);
    for (const row of match.rows.slice(0, 20)) {
      bankCard(results, row, '相似候选，请核对题干和选项', true, Object.values(row.options).map(text => ({ text })));
    }
    return match.kind;
  }
  for (const row of match.rows.slice(0, 20)) {
    const note = !match.choices && Object.keys(row.options).length ? '题库选项' :
      !match.choices && showAnswer && !row.texts.length ? '题库仅含字母，请核对选项顺序' : '';
    bankCard(results, row, note, showAnswer, match.choices);
  }
  return match.kind;
}

async function addCandidateActions(text, target, status, ocr = false, choices) {
  const matches = matchScreenshot(text, index, ocr, choices).rows || [];
  if (!matches.length) return;
  try {
    const [tab] = await api.tabs.query({active:true,currentWindow:true});
    if (!tab?.id) return;
    const sources = await inPage(tab.id, {kind:'scan'});
    const blanks = sources.flatMap(source => (source.blanks || []).map(blank => ({source,blank})));
    for (const row of matches.slice(0,4)) {
      if (!isFillQuestion(row) || blanks.length !== 1 || row.texts.length !== blanks[0].blank.count) continue;
      const {source,blank} = blanks[0];
      const card = document.createElement('article'); card.className='result';
      const title = document.createElement('h2'); title.textContent=row.question;
      const answer = document.createElement('p'); answer.className='answer'; answer.textContent=bankAnswer(row);
      card.append(title,answer);
      for (const submit of [false,true]) {
        const button=document.createElement('button'); button.type='button'; button.textContent=submit?'填入并提交':'填入';
        button.addEventListener('click', async () => {
          button.disabled=true;
          try {
            const [active]=await api.tabs.query({active:true,currentWindow:true});
            if (active?.id!==tab.id) throw new Error('页面已切换，请重新查询');
            const answers=fillAnswerValues(row);
            const [filled]=await inPage(tab.id,{kind:'fillBlanks',url:source.url,raw:blank.raw,answers},source.frameId);
            if (!filled?.ok) throw new Error(filled?.error || '填入失败');
            status.textContent='已填入所选答案';
            if (submit) {
              const [done]=await inPage(tab.id,{kind:'submitBlanks',url:source.url,raw:blank.raw,answers},source.frameId);
              status.textContent=done?.ok?'网页已确认提交成功':(done?.error || '无法确认提交结果');
            }
          } catch(error) { status.textContent=error?.message || '操作失败，请核对页面'; }
          finally { button.disabled=false; }
        });
        card.append(button, document.createTextNode(' '));
      }
      target.append(card);
    }
    const selectable = sources.flatMap(source => (source.groups || []).filter(group => group.selectable).map(group => ({source, group})));
    if (selectable.length === 1) for (const row of matches.slice(0,4)) {
      if (isFillQuestion(row) || !row.texts.length) continue;
      const {source, group} = selectable[0];
      let mapped = answerForPage([row], group.choices);
      if (!mapped && ocr) {
        const candidate = screenshotCandidate(text, [source], choices);
        if (candidate?.match?.rows?.length === 1 && candidate.match.rows[0].key === row.key) mapped = { indexes: candidate.indexes };
      }
      if (!mapped || (group.mode === 'radio' && mapped.indexes.length !== 1)) continue;
      const card = document.createElement('article'); card.className = 'result';
      const title = document.createElement('h2'); title.textContent = row.question;
      const answer = document.createElement('p'); answer.className = 'answer'; answer.textContent = bankAnswer(row);
      card.append(title, answer);
      for (const submit of [false,true]) {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = submit ? '勾选并提交' : '勾选';
        button.addEventListener('click', async () => {
          button.disabled = true;
          try {
            const [active] = await api.tabs.query({active:true,currentWindow:true});
            if (active?.id !== tab.id) throw new Error('页面已切换，请重新查询');
            const job = {print:group.print, indexes:mapped.indexes};
            const [selected] = await inPage(tab.id, {kind:'select',url:source.url,...job}, source.frameId);
            if (!selected?.ok) throw new Error(selected?.error || '勾选失败');
            status.textContent = '已勾选所选候选答案';
            if (submit) {
              const [done] = await inPage(tab.id, {kind:'submitVerified',url:source.url,...job}, source.frameId);
              status.textContent = done?.ok ? '网页已确认提交成功' : (done?.error || '无法确认提交结果');
            }
          } catch (error) { status.textContent = error?.message || '操作失败，请核对页面'; }
          finally { button.disabled = false; }
        });
        card.append(button, document.createTextNode(' '));
      }
      target.append(card);
    }
  } catch (error) { console.warn('无法建立候选操作',error); }
}

async function search() {
  const query = ui.query.value.trim();
  const kind = renderMatches(query, ui['query-status'], ui['query-results'], '请输入题干');
  if (query && !['missing','empty'].includes(kind)) addCandidateActions(query, ui['query-results'], ui['query-status']);
  if (!query) return;
  try {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    const pages = await inPage(tab.id, {kind:'scan'});
    for (const page of pages) for (const url of (page.fontUrls || []).slice(-1)) {
      const map = await decodeExamFont(url);
      const [converted] = await inPage(tab.id, {kind:'decodeQuery', query, fontMap:map}, page.frameId);
      const decoded = converted?.text;
      if (!decoded || decoded === query || ui.query.value.trim() !== query) continue;
      ui.query.value = decoded;
      const outcome = renderMatches(decoded, ui['query-status'], ui['query-results'], '请输入题干');
      if (!['missing','empty'].includes(outcome)) addCandidateActions(decoded, ui['query-results'], ui['query-status']);
      ui['query-status'].textContent = outcome === 'missing' ? '已还原文字，但题库中未找到候选题' : '已还原网页文字；请核对匹配题干';
      return;
    }
  } catch (error) { console.warn('查询文字还原不可用', error); }
}

async function inPage(tabId, request, frameId) {
  const target = frameId === undefined ? { tabId, allFrames: true } : { tabId, frameIds: [frameId] };
  const injected = await api.scripting.executeScript({ target, func: inspectExercise, args: [request] });
  if (!injected.length) throw new Error('读取不到页面结果，请刷新雨课堂页面后再试');
  return injected.filter(item => item.result && (frameId !== undefined || !item.result.error)).map(item => ({ ...item.result, frameId: item.frameId }));
}

let scanScreenshot;
async function captureVisibleOcr(tabId, region, enhance = false, singleLine = false) {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  if (tab?.id !== tabId) throw new Error('当前标签页已切换，请重新识别');
  if (!scanScreenshot) {
    try { scanScreenshot = await api.tabs.captureVisibleTab(tab.windowId, { format: 'png' }); }
    catch (error) {
      if (!/MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND|quota/i.test(String(error?.message || error))) throw error;
      await new Promise(resolve => setTimeout(resolve, 1050));
      const [current] = await api.tabs.query({ active: true, currentWindow: true });
      if (current?.id !== tabId) throw new Error('当前标签页已切换，请重新识别');
      scanScreenshot = await api.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    }
  }
  const source = await createImageBitmap(await (await fetch(scanScreenshot)).blob());
  let blob;
  try {
    const sx = region ? source.width / region.viewportWidth : 1;
    const sy = region ? source.height / region.viewportHeight : 1;
    const x = Math.max(0, Math.floor((region?.x ?? source.width * 0.24) * sx));
    const y = Math.max(0, Math.floor((region?.y ?? source.height * 0.12) * sy));
    const width = Math.max(1, Math.min(source.width - x, Math.ceil((region?.width ?? source.width * 0.76) * sx)));
    const height = Math.max(1, Math.min(source.height - y, Math.ceil((region?.height ?? source.height * 0.84) * sy)));
    const scale = Math.min(2.5, 2600 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, x, y, width, height, 0, 0, canvas.width, canvas.height);
    if (enhance) clarifyLightScreenshot(context, canvas.width, canvas.height);
    blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  } finally {
    source.close();
  }
  if (!blob) throw new Error('无法裁取当前题目区域');
  return recognizeScreenshot(blob, api, fraction => {
    ui['page-status'].textContent = `网页文字不可读，正在识别题目区域 ${Math.round(fraction * 100)}%…`;
  }, null, singleLine);
}

function screenshotCandidate(ocrText, pages, circledChoices, bankIndex = index) {
  const groups = pages.flatMap(page => page.groups.filter(group => group.selectable));
  const labels = groups.length === 1 ? groups[0].choices.map(choice => choice.label) : [];
  // Some OCR engines read the circled D as zero. Only repair a final marker
  // after C when the actual page has exactly A–D, then still verify its text.
  if (labels.join('') === 'ABCD' && /[（(]\s*C\s*[）)]/u.test(ocrText) &&
      !/[（(]\s*D\s*[）)]/u.test(ocrText)) {
    ocrText = ocrText.replace(/([（(]\s*C\s*[）)][\s\S]*?)[（(]\s*0\s*[）)](?=[^（(]*$)/u, '$1(D)');
  }
  const match = matchScreenshot(ocrText, bankIndex, true, circledChoices);
  // Rain Classroom's DOM text may be mojibake while OCR can still identify the
  // exact stem. In that case, trust the DOM's complete A-J labels and map the
  // unique bank answer by label; do not require OCR to read the option prose.
  if (!['verified', 'partial', 'reference', 'mismatch', 'stem', 'similarVerified', 'similarPartial', 'similar'].includes(match.kind) ||
      match.rows.length !== 1) return null;
  const row = match.rows[0];
  // Letters in a PDF describe its own option order; the website may shuffle it.
  // Only use positions that OCR matched to the answer text on the live page.
  let verified = (match.choices || []).filter(choice => choice.label && !choice.unverified);
  // On Rain Classroom, the judgment icons are independently identified from
  // their native values and icon names in page.mjs, rather than OCR letters.
  if (groups.length === 1 && groups[0].choices.length === 2 &&
      groups[0].choices[0].text === '正确' && groups[0].choices[1].text === '错误')
    verified = groups[0].choices;
  const keyForAnswer = choiceKeyFor(row);
  const mapped = row.texts.map(answer => verified.filter(choice => keyForAnswer(choice.text) === keyForAnswer(answer)));
  if (!row.texts.length || mapped.some(hits => hits.length !== 1)) return null;
  const answerLabels = mapped.map(hits => hits[0].label);
  const groupCandidates = pages.flatMap(page => page.groups
    .filter(group => group.selectable)
    .map(group => ({ ...group, frameId: page.frameId, frameUrl: page.url })));
  const count = groupCandidates[0]?.choices.length;
  const alphabet = 'ABCDEFGHIJ'.slice(0, count).split('');
  if (groupCandidates.length !== 1 || count < 2 || !Number.isInteger(count)) return null;
  const group = groupCandidates[0];
  const groupLabels = group.choices.map(choice => choice.label);
  if (groupLabels.some(label => !label) || new Set(groupLabels).size !== groupLabels.length ||
      [...groupLabels].sort().join('') !== alphabet.join('')) return null;
  const indices = answerLabels.map(label => groupLabels.indexOf(label));
  if (indices.some(i => i < 0) || new Set(indices).size !== indices.length) return null;
  const answerText = answerLabels.map((label, i) => `${label}. ${row.texts[i]}`).join(' / ');
  return { match, group, indexes: indices, answerText };
}

async function scan(runAuto = false) {
  scanScreenshot = undefined;
  setBusy(true);

  const revision = tabRevision;
  const status = ui['page-status'];
  const target = ui['page-results'];
  status.textContent = '正在识别当前页面…';
  target.replaceChildren();
  try {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    if (tab?.id === undefined) throw new Error('找不到当前标签页');
    let pages = await inPage(tab.id, { kind: 'scan' });
    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      if ((!page.groups.length && !page.blanks?.length) || !page.fontUrls?.length) continue;
      try {
        const fontMap = await decodeExamFont(page.fontUrls.at(-1));
        const decoded = await inPage(tab.id, { kind: 'scan', fontMap }, page.frameId);
        if (decoded.length && decoded[0].url === page.url) pages[i] = decoded[0];
      } catch (error) { console.warn('字体还原不可用，保留截图识别', error); }
    }
    if (revision !== tabRevision) return;
    if (!pages.length) {
      status.textContent = '无法读取页面中的题目，请检查网站权限';
      return;
    }
    const page = { selection: pages.find(p => p.selection)?.selection, groups: pages.flatMap(p => p.groups.map(g => ({ ...g, frameId: p.frameId, frameUrl: p.url }))), lines: pages.flatMap(p => p.lines) };
    if (!ui.query.value.trim() && page.selection && page.selection.length <= 700) {
      ui.query.value = page.selection;
      search();
    }

    const shown = new Set();
    let filledBlanks = 0;
    for (const source of pages) for (const blank of source.blanks || []) {
      const exactRows = uniqueBankRows(questionRows(index, blank.text) || []).filter(isFillQuestion);
      const rows = exactRows.length ? exactRows : uniqueBankRows(similarQuestions([...index.values()].flat().filter(isFillQuestion), blank.text)).filter(row => row.texts.length === blank.count && row.texts.every(value => value.trim())).slice(0, 1);
      if (rows.length !== 1 || rows[0].texts.length !== blank.count || rows[0].texts.some(value => !value.trim())) continue;
      const row = rows[0]; shown.add(row.key);
      const note = makeCard(target, row.question, bankAnswer(row), runAuto ? '等待填写' : '填空题答案');
      if (runAuto) {
        const [result] = await inPage(tab.id, {kind:'fillBlanks', url:source.url, raw:blank.raw, answers:fillAnswerValues(row)}, source.frameId);
        if (result?.ok) {
          filledBlanks++; note.textContent = '已填入，请核对';
          if (ui['submit-after-select'].checked && revision === tabRevision) {
            const [submission] = await inPage(tab.id, {kind:'submitBlanks', url:source.url, raw:blank.raw, answers:fillAnswerValues(row)}, source.frameId);
            note.textContent = submission?.ok ? '网页已确认提交成功' : (submission?.error || '无法确认提交结果');
          }
        } else note.textContent = result?.error || '无法填写，请手动核对';
      }
    }
    const candidates = [];
    let screenshotOnly = false;
    for (const group of page.groups) {
      const keys = [...new Set(group.stems.map(stem).filter(key => index.has(key)))];
      let rows = keys.flatMap(key => index.get(key));
      let recommended = false;
      if (!rows.length) {
        const found = uniqueBankRows(group.stems.flatMap(text => similarQuestions([...index.values()].flat(), text)));
        if (found.length) { rows = [found[0]]; recommended = true; }
      }
      if (!rows.length) continue;
      let match = keys.length === 1 ? answerForPage(rows, group.choices) : null;
      let conflicted = false;
      if (!match && rows.length > 1 && group.selectable) {
        match = rows.map(row => answerForPage([row], group.choices)).find(Boolean) || null;
        if (match) { conflicted = true; recommended = true; }
      }
      if (!match && rows.length === 1 && group.selectable) {
        const row = rows[0], key = choiceKeyFor(row);
        const available = group.choices.map(choice => key(choice.text));
        const answers = row.texts.map(key);
        if (answers.length && new Set(answers).size === answers.length && answers.every(answer => available.filter(item => item === answer).length === 1)) {
          match = { row, indexes: answers.map(answer => available.indexOf(answer)) };
          recommended = true;
        }
      }
      const canSelect = match && group.selectable && (group.mode !== 'radio' || match.indexes.length === 1);
      keys.forEach(key => shown.add(key));
      if (!match) {
        for (const row of rows.slice(0, 4)) {
          bankCard(target, row, '题库选项 · 网页选项无法唯一核对', rows.length === 1);
        }
        continue;
      }
      const answer = match.indexes.map(position => {
        const choice = group.choices[position];
        return choice.label ? `${choice.label} · ${choice.text}` : choice.text;
      }).join(' / ');
      const note = makeCard(target, match.row.question, answer, runAuto
        ? (canSelect ? (recommended ? '推荐答案，等待勾选，请核对题干' : '等待勾选') : '请在网页上手动选择') : '',
      group.choices.map((choice, position) => ({ ...choice, correct: match.indexes.includes(position) })));
      if (runAuto && canSelect) {
        candidates.push({ note, frameId: group.frameId, frameUrl: group.frameUrl, job: { print: group.print, indexes: match.indexes }, direct: !recommended, conflicted });
      }
    }

    if (runAuto && !candidates.length && !filledBlanks) {
      status.textContent = '页面文字不可读，正在逐题识别截图…';
      let possibleGroups = page.groups.filter(group => group.selectable).slice(0, 12);
      // At narrow side-panel widths, the exercise frame may extend past the
      // visible viewport. Temporarily zoom out and remeasure before capture.
      let originalZoom;
      try {
        const zoom = await api.tabs.getZoom(tab.id);
        if (zoom > 0.5 && possibleGroups.length) {
          originalZoom = zoom;
          await api.tabs.setZoom(tab.id, 0.5);
          const resizedPages = await inPage(tab.id, { kind: 'scan' });
          possibleGroups = resizedPages.flatMap(p => p.groups.map(g => ({ ...g, frameId: p.frameId, frameUrl: p.url })))
            .filter(group => group.selectable).slice(0, 12);
        }
      } catch {
        if (originalZoom !== undefined) await api.tabs.setZoom(tab.id, originalZoom).catch(() => {});
        originalZoom = undefined;
      }
      try {
      if (!possibleGroups.length) {
        screenshotOnly = true;
        const originalBlankSources = pages.flatMap(source => (source.blanks || []).map(blank => ({source, blank})));
        const region = originalBlankSources.length === 1 ? originalBlankSources[0].blank.region : null;
        const { text } = await captureVisibleOcr(tab.id, region);
        if (revision !== tabRevision) return;
        if (originalBlankSources.length === 1) {
          const {source, blank} = originalBlankSources[0];
          const [current] = await inPage(tab.id, {kind:'scan'}, source.frameId);
          if (!current || current.url !== source.url || !current.blanks?.some(item => item.raw === blank.raw && item.count === blank.count)) {
            target.replaceChildren(); status.textContent = '题目已变化，请重新识别当前题'; return;
          }
        }
        const result = renderMatches(text, status, target, '截图中未识别到题库题目', true);
        const blanks = pages.flatMap(source => (source.blanks || []).map(blank => ({source, blank})));
        const screenshotMatch = matchScreenshot(text, index, true);
        if (blanks.length === 1) {
          for (const row of (screenshotMatch.rows || []).filter(isFillQuestion).slice(0, 4)) {
            if (row.texts.length !== blanks[0].blank.count || row.texts.some(value => !value.trim())) continue;
            const card = document.createElement('article'); card.className = 'result';
            const title = document.createElement('h2'); title.textContent = row.question;
            const answer = document.createElement('p'); answer.className = 'answer'; answer.textContent = bankAnswer(row);
            const action = document.createElement('button'); action.type = 'button'; action.textContent = '填入此答案';
            action.addEventListener('click', async () => {
              if (busy || revision !== tabRevision) { status.textContent = '页面已切换，请重新识别'; return; }
              action.disabled = true;
              try {
                const [active] = await api.tabs.query({active:true,currentWindow:true});
                if (active?.id !== tab.id) throw new Error('页面已切换，请重新识别');
                const {source, blank} = blanks[0];
                const [filled] = await inPage(tab.id, {kind:'fillBlanks', url:source.url, raw:blank.raw, answers:fillAnswerValues(row)}, source.frameId);
                if (!filled?.ok) throw new Error(filled?.error || '填入失败');
                status.textContent = '已填入所选候选答案';
                if (ui['submit-after-select'].checked) {
                  const [submitted] = await inPage(tab.id, {kind:'submitBlanks', url:source.url, raw:blank.raw, answers:fillAnswerValues(row)}, source.frameId);
                  status.textContent = submitted?.ok ? '网页已确认提交成功' : (submitted?.error || '无法确认提交结果');
                }
              } catch (error) { status.textContent = String(error?.message || error); }
              finally { action.disabled = false; }
            });
            card.append(title, answer, action); target.append(card);
          }
        }
        const query = readScreenshot(text, index, true).query;
        const exactRows = uniqueBankRows(questionRows(index, query, true) || []).filter(isFillQuestion);
        const rankedRows = uniqueBankRows(similarQuestions([...index.values()].flat().filter(isFillQuestion), query));
        const matchingRows = (exactRows.length ? exactRows : rankedRows).filter(row => blanks.length === 1 && row.texts.length === blanks[0].blank.count && row.texts.every(value => value.trim()));
        const isExact = exactRows.length === 1 && matchingRows.length === 1;
        if (blanks.length === 1 && matchingRows.length && (isExact || exactRows.length === 0)) {
          const {source, blank} = blanks[0], row = matchingRows[0];
          const [outcome] = await inPage(tab.id, {kind:'fillBlanks', url:source.url, raw:blank.raw, answers:fillAnswerValues(row)}, source.frameId);
          if (outcome?.ok) {
            filledBlanks++; shown.add(row.key);
            status.textContent = isExact ? '已根据截图精确匹配并填入，请核对' : '已填入最相似的候选答案，请核对';
            if (ui['submit-after-select'].checked && revision === tabRevision) {
              const [submission] = await inPage(tab.id, {kind:'submitBlanks', url:source.url, raw:blank.raw, answers:fillAnswerValues(row)}, source.frameId);
              status.textContent = submission?.ok ? '网页已确认提交成功' : (submission?.error || '无法确认提交结果');
            }
          } else status.textContent = outcome?.error || '匹配成功但无法填入，请核对';
        } else {
          status.textContent = result === 'missing' || result === 'empty'
            ? '页面没有可操作的选项控件，截图也未能匹配题库题目'
            : `截图识别完成（${status.textContent}）；空格或答案无法唯一对应，请核对`;
        }
      }
      for (const group of possibleGroups) {
        let { text, choices: ocrChoices } = await captureVisibleOcr(tab.id, group.region);
        if (revision !== tabRevision) return;
        let fallback = screenshotCandidate(text, [{ groups: [group] }], ocrChoices);
        let optionDiagnostic = '未进入逐项识别';
        if (!fallback && group.optionRegions?.length === group.choices.length &&
            group.choices.every(choice => /^[A-J]$/u.test(choice.label))) {
          const stemRead = readScreenshot(text, index, true);
          const exactRows = questionRows(index, stemRead.query, true);
          const rankedRows = exactRows || uniqueBankRows(matchScreenshot(text, index, true).rows || []);
          const chosenRows = rankedRows.length ? [rankedRows[0]] : [];
          optionDiagnostic = `题干候选 ${exactRows?.length || 0} 条`;
          if (chosenRows.length === 1) {
            const lines = [];
            for (const region of group.optionRegions) {
              const result = await captureVisibleOcr(tab.id, region, false, false);
              if (revision !== tabRevision) return;
              let value = result.text.replace(/\s+/gu, ' ').trim()
                .replace(/^[\[（(\s|]*[A-JＡ-Ｊ][\]）).、\s|]*/u, '').trim();
              const known = Object.values(chosenRows[0].options || {});
              const compact = value.replace(/\s+/gu, '');
              const alternatives = known.filter(option => {
                const a = [...option.replace(/\s+/gu, '')], b = [...compact];
                return a.length >= 3 && a.length === b.length &&
                  a.filter((char, i) => char !== b[i]).length === 1;
              });
              if (alternatives.length === 1 && text.includes(alternatives[0]) &&
                  !chosenRows[0].question.includes(alternatives[0])) value = alternatives[0];
              if (value) lines.push(`${region.label}. ${value}`);
            }
            const perOption = `${stemRead.query}\n${lines.join('\n')}`;
            optionDiagnostic = lines.join(' / ') || '逐项截图未识别到文字';
            fallback = screenshotCandidate(perOption, [{ groups: [group] }], undefined, indexBank(chosenRows));
            if (fallback && exactRows?.length !== 1) fallback.match.kind = 'similar';
            if (fallback) text = perOption;
          }
        }
        if (!fallback) {
          const diagnostic = matchScreenshot(text, index, true);
          const rows = (diagnostic.rows || []).slice(0, 4);
          if (!rows.length) {
            status.textContent = '没有找到可靠的候选题，请截图或粘贴题干查询';
          } else {
            status.textContent = '找到相似题目，请核对题干；推荐答案来自题库';
            for (const row of rows) {
              shown.add(row.key);
              const answer = row.texts.length ? row.texts.join(' / ') :
                row.labels.length ? `题库选项 ${row.labels.join('、')}` : '题库未提供答案';
              const note = row.texts.length ? '相似候选，请按答案文字对照网页选项' :
                '仅有题库选项字母，网页选项顺序可能不同，请核对';
              makeCard(target, row.question, `推荐答案：${answer}`, note);
            }
          }
          continue;
        }
        const { match, indexes, answerText } = fallback;
        shown.add(match.rows[0].key);
        const readableChoices = new Map((match.choices || []).filter(choice => choice.label && !choice.unverified)
          .map(choice => [choice.label, choice.text]));
        if (group.choices.length === 2 && group.choices[0].text === '正确' && group.choices[1].text === '错误') {
          for (const choice of group.choices) readableChoices.set(choice.label, choice.text);
        }
        const note = makeCard(target, match.rows[0].question, answerText, match.kind.startsWith('similar') ? '相似题，已匹配选项，等待勾选；请核对题干' : '截图匹配选项，等待勾选',
          group.choices.map((choice, position) => ({ ...choice,
            text: readableChoices.get(choice.label) || '文字未能核对，请查看网页',
            unverified: !readableChoices.has(choice.label), correct: indexes.includes(position) })));
        candidates.push({ note, frameId: group.frameId, frameUrl: group.frameUrl,
          job: { print: group.print, indexes }, direct: !match.kind.startsWith('similar') && !(match.choices || []).some(choice => choice.fuzzy) });
        break;
      }
      } finally {
        // Preserve a zoom change made by the user while OCR was running.
        if (originalZoom !== undefined && await api.tabs.getZoom(tab.id) === 0.5)
          await api.tabs.setZoom(tab.id, originalZoom);
      }
    }

    for (const line of page.lines) {
      const rows = questionRows(index, line);
      if (!rows?.length || rows.some(row => shown.has(row.key))) continue;
      shown.add(rows[0].key);
      for (const row of rows.slice(0, 4)) {
        bankCard(target, row, rows.length > 1 ? '同题干有多个版本，请核对' : '已匹配题干', rows.length === 1);
      }
      if (shown.size >= 120) break;
    }
    if (!shown.size && !candidates.length) {
      if (!runAuto || (!page.groups.length && !screenshotOnly)) status.textContent = '页面上未匹配到题库题目，可在下方按题干查询';
    } else if (!runAuto) {
      status.textContent = `匹配 ${shown.size} 个题干`;
    } else if (!candidates.length) {
      if (!filledBlanks) status.textContent = `匹配 ${shown.size} 个题干，请按结果手动核对答案`;
    } else {
      status.textContent = `正在核对并勾选 ${candidates.length} 道题…`;
      try {
        const results = [];
        for (const candidate of candidates) {
          const [result] = await inPage(tab.id, { kind: 'auto', url: candidate.frameUrl, jobs: [candidate.job] }, candidate.frameId);
          results.push(result?.results?.[0]);
        }
        if (revision !== tabRevision) return;
        let done = 0;
        candidates.forEach(({ note }, position) => {
          const outcome = results[position];
          if (outcome?.ok) done++;
          note.textContent = outcome?.ok ? (candidates[position].direct ? '已核对勾选' : '已按推荐答案勾选，请核对') : (outcome?.error || '请在网页上核对选项');
        });
        status.textContent = candidates.some((candidate, i) => candidate.conflicted && results[i]?.ok) ? '候选答案有冲突，已勾选首个可对应答案，未自动提交' : `匹配 ${shown.size} 个题干 · 已核对勾选 ${done} 道`;
        if (ui['submit-after-select'].checked && candidates.length === 1 && !candidates[0].conflicted && results[0]?.ok && revision === tabRevision) {
          const candidate = candidates[0];
          const [submission] = await inPage(tab.id, {kind:'submitVerified', url:candidate.frameUrl, ...candidate.job}, candidate.frameId);
          if (submission?.ok) status.textContent = '网页已确认提交成功';
          else status.textContent = submission?.error || '提交状态未知，请查看网页';
        }

      } catch {
        if (revision !== tabRevision) return;
        candidates.forEach(({ note }) => { note.textContent = '页面状态未知，请核对已勾选的选项'; });
        status.textContent = '勾选过程被中断，请在网页上核对当前选择';
      }
    }
  } catch (error) {
    console.error('题目识别失败', error);
    if (revision === tabRevision) {
      const message = String(error?.message || error);
      status.textContent = /context invalidated/i.test(message) ? '扩展已重新加载，请关闭侧栏并重新打开' :
        /cannot access|permission|not allowed/i.test(message) ? '没有页面访问权限，请点工具栏扩展图标后重试' :
        `读取失败：${message.slice(0, 160)}`;
    }
  } finally {
    scanScreenshot = undefined;
    setBusy(false);
  }
}

ui['show-questions'].addEventListener('click', () => { ui['question-panel'].hidden = false; ui['course-panel'].hidden = true; });
ui['show-course'].addEventListener('click', () => { ui['question-panel'].hidden = true; ui['course-panel'].hidden = false; });
async function controlCourse(action) {
  const status = ui['course-status'];
  try {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !/^https:\/\/[^/]*yuketang\.cn\//i.test(tab.url || '')) throw new Error('请打开雨课堂课程视频页面');
    const results = await api.scripting.executeScript({ target:{tabId:tab.id, allFrames:true}, args:[action, Number(ui['course-speed'].value)], func: async (operation, speed) => {
      if ([...document.querySelectorAll('[role=dialog], .el-dialog')].some(el => el.getClientRects().length && /安全核验|验证码/.test(el.innerText || ''))) return {verification:true};
      const videos = [...document.querySelectorAll('video')].filter(video => video.getClientRects().length);
      if (videos.length !== 1) return {count:videos.length};
      const video = videos[0];
      if (operation === 'pause') { video.pause(); return {paused:video.paused}; }
      video.playbackRate = speed; await video.play();
      return {playing:!video.paused, rate:video.playbackRate};
    }});
    if (results.some(item => item.result?.verification)) throw new Error('网页要求安全核验，请手动完成');
    const hits = results.filter(item => item.result?.playing || item.result?.paused);
    if (hits.length !== 1) throw new Error('没有找到唯一可控制的视频，请打开视频页面');
    status.textContent = action === 'pause' ? '已暂停当前视频' : `已播放当前视频 · ${hits[0].result.rate}×`;
  } catch (error) { status.textContent = error?.message || '无法控制当前视频'; }
}
let courseTimer;
function stopCourseMonitor() { if (courseTimer) clearInterval(courseTimer); courseTimer = null; }
ui['course-start'].addEventListener('click', async () => {
  stopCourseMonitor();
  await controlCourse('play');
  if (!ui['course-continuous'].checked || !ui['course-status'].textContent.startsWith('已播放')) return;
  const [initial] = await api.tabs.query({active:true,currentWindow:true});
  if (!initial?.id) return;
  let working = false, moving = null;
  courseTimer = setInterval(async () => {
    if (working) return;
    working = true;
    try {
      const [active] = await api.tabs.query({active:true,currentWindow:true});
      if (active?.id !== initial.id) { stopCourseMonitor(); ui['course-status'].textContent='页面已切换，连播已停止'; return; }
      if (moving) {
        if (Date.now() - moving.started > 15000) { stopCourseMonitor(); ui['course-status'].textContent='下一节未能正常加载，连播已停止'; return; }
        if (active.url === moving.before) return;
        const attempts = await api.scripting.executeScript({target:{tabId:initial.id,allFrames:true},args:[Number(ui['course-speed'].value)],func:async speed => {
          if ([...document.querySelectorAll('[role=dialog], .el-dialog')].some(el=>el.getClientRects().length && /安全核验|验证码/.test(el.innerText||''))) return {verification:true};
          const videos=[...document.querySelectorAll('video')].filter(el=>el.getClientRects().length);
          if (videos.length!==1 || videos[0].readyState<1) return {ready:false};
          videos[0].playbackRate=speed;
          try { await videos[0].play(); return {playing:!videos[0].paused}; } catch { return {ready:false}; }
        }});
        if (attempts.some(item=>item.result?.verification)) { stopCourseMonitor(); ui['course-status'].textContent='请手动完成网页安全核验'; return; }
        if (attempts.filter(item=>item.result?.playing).length===1) { moving=null; ui['course-status'].textContent='已切换并播放下一节'; }
        return;
      }
      const results = await api.scripting.executeScript({target:{tabId:initial.id,allFrames:true},func:() => {
        if ([...document.querySelectorAll('[role=dialog], .el-dialog')].some(el => el.getClientRects().length && /安全核验|验证码/.test(el.innerText || ''))) return {verification:true};
        const videos=[...document.querySelectorAll('video')].filter(el=>el.getClientRects().length);
        return videos.length===1 ? {ended:videos[0].ended} : {count:videos.length};
      }});
      if (results.some(item=>item.result?.verification)) { stopCourseMonitor(); ui['course-status'].textContent='请手动完成网页安全核验'; return; }
      if (!results.some(item=>item.result?.ended)) return;
      const before=active.url;
      const [next]=await api.scripting.executeScript({target:{tabId:initial.id},func:() => {
        const items=[...document.querySelectorAll('.leaf-item')];
        const active=items.findIndex(item=>item.classList.contains('is-active'));
        if (active<0 || active+1>=items.length) return {error:'没有找到下一节'};
        const item=items[active+1], text=(item.innerText||'').trim();
        if (!/视频/.test(text) || /考试|作业|测验|签到|直播/.test(text)) return {error:'下一项不是可确认的视频，已停止'};
        item.click(); return {ok:true};
      }});
      if (!next?.result?.ok) { stopCourseMonitor(); ui['course-status'].textContent=next?.result?.error || '无法切换下一节'; return; }
      moving = {before, started:Date.now()};
      ui['course-status'].textContent='正在等待下一节视频加载';
    } catch (error) { stopCourseMonitor(); ui['course-status'].textContent=error?.message || '连播停止，请查看页面'; }
    finally { working=false; }
  }, 2000);
});
ui['course-pause'].addEventListener('click', () => { stopCourseMonitor(); controlCourse('pause'); });

ui['open-import'].addEventListener('click', async () => {
  const button = ui['open-import'];
  button.disabled = true;
  try {
    await api.tabs.create({ url: api.runtime.getURL('import.html') });
  } catch (error) {
    ui['page-status'].textContent = `无法打开导入页 · ${error.message}`;
  } finally {
    button.disabled = false;
  }
});

ui['sidebar-enabled'].addEventListener('change', () => {
  if (ui['sidebar-enabled'].checked) {
    api.storage.local.set({ [sidebarEnabledKey]: true }).catch(console.error);
    return;
  }
  api.storage.local.set({ [sidebarEnabledKey]: false }).catch(console.error);
  if (api.sidebarAction) {
    api.sidebarAction.close().catch(console.error);
  } else if (api.sidePanel?.close && windowId !== undefined) {
    api.sidePanel.close({ windowId }).catch(console.error);
  } else {
    ui['page-status'].textContent = '可点击浏览器侧栏顶部的 × 关闭结果栏';
  }
});

function showLookup(request) {
  if (!request?.text) return;
  ui.query.value = request.text;
  search();
  ui['query-status'].scrollIntoView({ block: 'nearest' });
}

installScreenshotControls(ui, api, (text, choices) => {
  const status = ui['ocr-status'];
  const results = ui['ocr-results'];
  renderMatches(text, status, results, '没有识别到题干，请重新框选。', true, choices);
  addCandidateActions(text, results, status, true, choices);
  status.textContent = `截图结果（不会随切题更新）：${status.textContent}`;
  (results.firstElementChild || status).scrollIntoView({ block: 'nearest' });
});

ui['submit-after-select'].addEventListener('change', () => { api.storage.local.set({ [submitAfterSelectKey]: ui['submit-after-select'].checked }).catch(console.error); });
ui.mode.addEventListener('change', event => {
  if (busy) return;
  setMode(event.target.value);
  api.storage.local.set({ [modeKey]: mode }).catch(() => {});
});
ui.scan.addEventListener('click', () => { if (!busy) scan(mode === 'auto'); });
const shortcutDefaults = {scan:'1', submit:'2', capture:'3', search:'4', import:'5'};
const shortcutLabels = {scan:'识别并勾选', submit:'提交', capture:'截图查题', search:'查询题库', import:'导入题库'};
let shortcutKeys = { ...shortcutDefaults };
const shortcutSettings = document.getElementById('shortcut-settings');
for (const [action, label] of Object.entries(shortcutLabels)) {
  const wrapper = document.createElement('label');
  wrapper.textContent = label + ' ';
  const input = document.createElement('input'); input.maxLength = 1; input.size = 2; input.value = shortcutKeys[action];
  input.addEventListener('change', async () => {
    const key = input.value.toLowerCase().trim();
    if (key && (!/^[a-z0-9]$/.test(key) || Object.entries(shortcutKeys).some(([name, value]) => name !== action && value === key))) {
      input.value = shortcutKeys[action]; ui['page-status'].textContent = '快捷键须为不同的字母或数字'; return;
    }
    shortcutKeys[action] = key; input.value = key;
    await api.storage.local.set({shortcutKeys});
  });
  wrapper.append(input); shortcutSettings.append(wrapper, document.createElement('br'));
  api.storage.local.get('shortcutKeys').then(saved => { shortcutKeys = {...shortcutDefaults, ...saved.shortcutKeys}; input.value = shortcutKeys[action]; });
}
api.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'question-helper-shortcut' || sender.tab?.windowId !== windowId || busy) return;
  if (message.action === 'scan' && bank.length) scan(true);
  else if (message.action === 'capture') ui.capture.click();
  else if (message.action === 'search') { if (ui.query.value.trim() && bank.length) search(); else ui.query.focus(); }
  else if (message.action === 'import') ui['open-import'].click();
});
let queryTimer;
ui.query.addEventListener('input', () => { clearTimeout(queryTimer); queryTimer = setTimeout(() => { if (!busy && bank.length) search(); }, 400); });
ui['search-form'].addEventListener('submit', event => {
  event.preventDefault();
  if (!busy && bank.length) search();
});

try {
  windowId = (await api.windows.getCurrent()).id;
  api.tabs.onActivated.addListener(tab => {
    if (tab.windowId !== windowId) return;
    tabRevision++;
    ui['page-results'].replaceChildren();
    ui['ocr-results'].replaceChildren();
    ui['ocr-status'].textContent = '';
    ui['page-status'].textContent = bank.length ? '已切换标签页，可识别当前页或划词查询' : '';
  });
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'session') showLookup(changes[lookupKey(windowId)]?.newValue);
    if (area === 'local' && changes[bankStorageKey]) {
      setBank(changes[bankStorageKey].newValue || [], changes[sourceStorageKey]?.newValue);
      setBusy(busy);
      if (ui.query.value.trim()) search();
    }
  });
  const saved = await api.storage.local.get([bankStorageKey, sourceStorageKey, modeKey, submitAfterSelectKey]);
  ui['submit-after-select'].checked = saved[submitAfterSelectKey] === true;
  setMode(saved[modeKey]);
  setBank(saved[bankStorageKey] || [], saved[sourceStorageKey]);
  api.storage.local.set({ [sidebarEnabledKey]: true }).catch(console.error);
  const pending = await api.storage.session.get(lookupKey(windowId));
  const lookup = pending[lookupKey(windowId)];
  if (lookup && Date.now() - lookup.stamp < 15000) showLookup(lookup);
  if (bank.length && !ui.query.value.trim()) await scan();
} catch {
  ui['bank-status'].textContent = '未能读取题库，可重新导入';
} finally {
  setBusy(false);
}
