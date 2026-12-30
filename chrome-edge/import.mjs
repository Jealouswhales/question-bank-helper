import { bankStorageKey, parseBank, sourceStorageKey, uniqueBankRows } from './bank.mjs';

const api = globalThis.browser || globalThis.chrome;
const form = document.getElementById('import-form');
const input = document.getElementById('import-file');
const appendBank = document.getElementById('append-bank');
const submit = document.getElementById('import-submit');
const status = document.getElementById('import-status');
const progress = document.getElementById('import-progress');

async function saveBank(rows, source, append) {
  let added = rows.length;
  if (append) {
    const saved = await api.storage.local.get([bankStorageKey, sourceStorageKey]);
    const previous = saved[bankStorageKey] || [];
    const priorSize = uniqueBankRows(previous).length;
    rows = uniqueBankRows([...previous, ...rows]);
    added = rows.length - priorSize;
    const old = saved[sourceStorageKey] || {};
    const kinds = (old.kind || '').split(' + ').filter(Boolean);
    source = {
      kind: [...new Set([...kinds, source.kind])].join(' + '),
      skipped: (old.skipped || 0) + (added ? source.skipped || 0 : 0),
      blankPages: (old.blankPages || 0) + (added ? source.blankPages || 0 : 0)
    };
  }
  await api.storage.local.set({ [bankStorageKey]: rows, [sourceStorageKey]: source });
  return { total: rows.length, added };
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const [file] = input.files;
  if (!file || submit.disabled) return;

  const pdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
  const append = appendBank.checked;
  const source = { kind: pdf ? 'PDF' : 'JSON' };
  input.disabled = appendBank.disabled = submit.disabled = true;
  progress.hidden = !pdf;
  progress.removeAttribute('value');
  status.textContent = `正在读取 ${source.kind} · ${file.name}`;
  try {
    let rows;
    if (pdf) {
      const { importPdf } = await import('./pdf-import.mjs');
      const result = await importPdf(new Uint8Array(await file.arrayBuffer()), (current, total, phase) => {
        progress.max = total;
        progress.value = current;
        status.textContent = `${phase === 'inline' ? '正在提取嵌在题干里的加粗答案' : '正在读取 PDF'} · ${current} / ${total} 页`;
      });
      ({ rows, skipped: source.skipped, blankPages: source.blankPages } = result);
      if (!rows.length) throw new Error('未找到带题号和答案标记的题目，请检查 PDF 的题库格式');
    } else {
      rows = parseBank(await file.text());
    }

    status.textContent = `正在保存 ${rows.length} 道题…`;
    const save = () => saveBank(rows, source, append);
    const { total, added } = await (navigator.locks ? navigator.locks.request('question-bank-write', save) : save());
    const details = append ? [`已追加 ${added} 道题`, `题库共 ${total} 道`] : [`已导入 ${total} 道题`];
    if (source.skipped) details.push(`${source.skipped} 条未识别`);
    if (source.blankPages) details.push(`${source.blankPages} 页无文字`);
    status.textContent = `${details.join(' · ')}。请返回练习标签页，重新打开扩展。`;
    input.value = '';
  } catch (error) {
    status.textContent = `导入失败 · ${error.message || String(error)}`;
  } finally {
    progress.hidden = true;
    input.disabled = appendBank.disabled = submit.disabled = false;
  }
});
