import { answerForPage, bankStorageKey, choiceKeyFor, indexBank, isFillQuestion, questionRows, sourceStorageKey, stem } from './bank.mjs';
import { inspectExercise } from './page.mjs';
import { lookupKey, sidebarEnabledKey } from './sidebar-state.mjs';
import { installScreenshotControls } from './screenshot.mjs';
import { matchScreenshot } from './screenshot-match.mjs';

const api = globalThis.browser || globalThis.chrome;
const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const modeKey = 'answerMode';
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

function bankAnswer(row) {
  if (!row.texts.length) return `题库原选项 ${row.labels.join('、')}`;
  if (isFillQuestion(row) && row.texts.length > 1) return row.texts.map((text, index) => `第 ${index + 1} 空 · ${text}`).join(' / ');
  return row.texts.join(' / ');
}

function bankCard(target, row, note, showAnswer = true, choices) {
  const key = choiceKeyFor(row);
  const answers = new Set(row.texts.map(key));
  const options = choices || Object.entries(row.options).map(([label, text]) => ({ label, text }));
  const display = options.map(option => ({ ...option, correct: showAnswer && !option.unverified && answers.has(key(option.text)) }));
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
  const showAnswer = match.kind !== 'ambiguous' && match.kind !== 'mismatch';
  if (match.observed?.some(option => option.label)) {
    makeCard(results, '截图选项', '', '', match.observed);
    for (const row of match.rows.slice(0, 20)) {
      bankCard(results, row, '题库候选选项', false, Object.values(row.options).map(text => ({ text })));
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

function search() {
  renderMatches(ui.query.value.trim(), ui['query-status'], ui['query-results'], '请输入题干');
}

async function inPage(tabId, request) {
  const [injected] = await api.scripting.executeScript({
    target: { tabId }, func: inspectExercise, args: [request]
  });
  if (!injected?.result) throw new Error('读取不到页面结果，请刷新雨课堂页面后再试');
  return injected.result;
}

async function scan(runAuto = false) {
  setBusy(true);
  const revision = tabRevision;
  const status = ui['page-status'];
  const target = ui['page-results'];
  status.textContent = '正在识别当前页面…';
  target.replaceChildren();
  try {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    if (tab?.id === undefined) throw new Error('找不到当前标签页');
    const page = await inPage(tab.id, { kind: 'scan' });
    if (revision !== tabRevision) return;
    if (page.error) {
      status.textContent = page.error;
      return;
    }
    if (!ui.query.value.trim() && page.selection && page.selection.length <= 700) {
      ui.query.value = page.selection;
      search();
    }

    const shown = new Set();
    const candidates = [];
    for (const group of page.groups) {
      const keys = [...new Set(group.stems.map(stem).filter(key => index.has(key)))];
      if (!keys.length) continue;
      const rows = keys.flatMap(key => index.get(key));
      const match = keys.length === 1 ? answerForPage(rows, group.choices) : null;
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
        ? (canSelect ? '等待勾选' : '请在网页上手动选择') : '',
      group.choices.map((choice, position) => ({ ...choice, correct: match.indexes.includes(position) })));
      if (runAuto && canSelect) {
        candidates.push({ note, job: { print: group.print, indexes: match.indexes } });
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
    if (!shown.size) {
      status.textContent = '页面上未匹配到题库题目，可在下方按题干查询';
    } else if (!runAuto) {
      status.textContent = `匹配 ${shown.size} 个题干`;
    } else if (!candidates.length) {
      status.textContent = `匹配 ${shown.size} 个题干，请按结果手动核对答案`;
    } else {
      status.textContent = `正在核对并勾选 ${candidates.length} 道题…`;
      try {
        const result = await inPage(tab.id, { kind: 'auto', url: page.url, jobs: candidates.map(candidate => candidate.job) });
        if (revision !== tabRevision) return;
        let done = 0;
        candidates.forEach(({ note }, position) => {
          const outcome = result.results?.[position];
          if (outcome?.ok) done++;
          note.textContent = outcome?.ok ? '已核对勾选' : (outcome?.error || '请在网页上核对选项');
        });
        status.textContent = `匹配 ${shown.size} 个题干 · 已核对勾选 ${done} 道`;
      } catch {
        if (revision !== tabRevision) return;
        candidates.forEach(({ note }) => { note.textContent = '页面状态未知，请核对已勾选的选项'; });
        status.textContent = '勾选过程被中断，请在网页上核对当前选择';
      }
    }
  } catch {
    if (revision === tabRevision) status.textContent = '无法读取当前页。可再点一次工具栏的扩展图标授权，或选中文字后右键查询';
  } finally {
    setBusy(false);
  }
}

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
  (results.firstElementChild || status).scrollIntoView({ block: 'nearest' });
});

ui.mode.addEventListener('change', event => {
  if (busy) return;
  setMode(event.target.value);
  api.storage.local.set({ [modeKey]: mode }).catch(() => {});
});
ui.scan.addEventListener('click', () => { if (!busy) scan(mode === 'auto'); });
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
  const saved = await api.storage.local.get([bankStorageKey, sourceStorageKey, modeKey]);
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
