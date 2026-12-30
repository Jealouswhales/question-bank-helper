import { selectScreenshotRegion } from './screenshot-region.mjs';
import { circledOptionStrip } from './circled-options.mjs';

async function readCircledOptions(worker, strip, failure) {
  await Promise.race([worker.setParameters({ tessedit_char_whitelist: 'ABCDEFGHIJ123456789', tessedit_pageseg_mode: '6' }), failure]);
  const result = await Promise.race([worker.recognize(strip.blob), failure]);
  const tokens = result.data.text.split(/\r?\n/u).map(line => line.replace(/\s+/gu, '')).filter(Boolean);
  const matches = tokens.map(token => /^([A-J])(.*)$/u.exec(token));
  if (matches.length !== strip.rows || matches.some(match => !match) || new Set(matches.map(match => match[1])).size !== strip.rows) return undefined;
  return matches.map(([, label, value]) => {
    const digits = value.replace(/I/gu, '1');
    if (digits.length !== strip.length || !/^[1-9]+$/u.test(digits)) return { label, text: '圈号未读全', unverified: true };
    return { label, text: [...digits].map(digit => String.fromCodePoint(0x245f + Number(digit))).join('') };
  });
}

// Reuse one worker per language configuration while the sidebar is open.
// Serialize requests because OCR settings and progress callbacks belong to a job.
const ocrWorkers = new Map();
let ocrQueue = Promise.resolve();

async function getOcrWorker(api, singleLine, progress) {
  const language = singleLine ? 'chi_sim' : 'chi_sim+eng';
  let slot = ocrWorkers.get(language);
  if (slot) { slot.progress = progress; return slot; }
  const { default: { createWorker } } = await import('./ocr/tesseract.esm.min.js');
  slot = { progress, worker: null, reject: null };
  slot.failure = new Promise((_, reject) => { slot.reject = reject; });
  slot.failure.catch(() => {});
  ocrWorkers.set(language, slot);
  try {
    slot.worker = await Promise.race([createWorker(language, 1, {
      workerBlobURL: false,
      workerPath: api.runtime.getURL('ocr/worker.min.js'),
      corePath: api.runtime.getURL('ocr/tesseract-core-lstm.js'),
      langPath: api.runtime.getURL('ocr/lang'),
      gzip: false,
      cacheMethod: 'none',
      logger: message => { if (message.status === 'recognizing text') slot.progress(message.progress); },
      errorHandler: error => slot.reject(new Error(String(error)))
    }), slot.failure]);
    return slot;
  } catch (error) {
    ocrWorkers.delete(language);
    throw error;
  }
}

export function recognizeScreenshot(blob, api, onProgress = () => {}, strip = null, singleLine = false) {
  const run = async () => {
    const language = singleLine ? 'chi_sim' : 'chi_sim+eng';
    const slot = await getOcrWorker(api, singleLine, onProgress);
    const { worker, failure } = slot;
    try {
      // Circled-option recognition changes both settings; reset for each job.
      await Promise.race([worker.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: singleLine ? '7' : '3' }), failure]);
      const { data: { text } } = await Promise.race([worker.recognize(blob), failure]);
      let choices;
      if (strip) {
        try { choices = await readCircledOptions(worker, strip, failure); }
        catch { /* Ordinary OCR is still useful. */ }
      }
      return { text, choices };
    } catch (error) {
      ocrWorkers.delete(language);
      await worker.terminate().catch(() => {});
      throw error;
    } finally { slot.progress = () => {}; }
  };
  const task = ocrQueue.then(run, run);
  ocrQueue = task.catch(() => {});
  return task;
}

function regionPixels(region, bitmap) {
  if (!region) return { x: 0, y: 0, width: bitmap.width, height: bitmap.height };
  const sx = bitmap.width / region.viewportWidth;
  const sy = bitmap.height / region.viewportHeight;
  const x = Math.max(0, Math.floor(region.x * sx));
  const y = Math.max(0, Math.floor(region.y * sy));
  const right = Math.min(bitmap.width, Math.ceil((region.x + region.width) * sx));
  const bottom = Math.min(bitmap.height, Math.ceil((region.y + region.height) * sy));
  return { x, y, width: right - x, height: bottom - y };
}

export function clarifyLightScreenshot(context, width, height) {
  const image = context.getImageData(0, 0, width, height);
  const { data } = image;
  let samples = 0;
  let light = 0;
  for (let i = 0; i < data.length; i += 124) {
    samples++;
    if (Math.min(data[i], data[i + 1], data[i + 2]) > 225) light++;
  }
  if (light < samples * 0.7) return null;
  for (let i = 0; i < data.length; i += 4) {
    const luma = (data[i] * 54 + data[i + 1] * 183 + data[i + 2] * 19) / 256;
    const value = Math.max(0, Math.min(255, (luma - 105) * 255 / 110));
    data[i] = data[i + 1] = data[i + 2] = value;
  }
  context.putImageData(image, 0, 0);
  return image;
}

async function prepareImage(blob, region) {
  const bitmap = await createImageBitmap(blob);
  try {
    const area = regionPixels(region, bitmap);
    if (area.width < 1 || area.height < 1) throw new Error('框选范围为空，请重新截图');
    const maxSide = Math.max(area.width, area.height);
    const scale = Math.min(maxSide < 1000 || area.height < 180 ? 2 : 1, 2400 / maxSide);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(area.width * scale));
    canvas.height = Math.max(1, Math.round(area.height * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, area.x, area.y, area.width, area.height, 0, 0, canvas.width, canvas.height);
    const strip = circledOptionStrip(clarifyLightScreenshot(context, canvas.width, canvas.height));
    const cropped = await new Promise(resolve => canvas.toBlob(resolve));
    if (!cropped) throw new Error('无法处理截图范围');
    const stripBlob = strip ? await new Promise(resolve => strip.canvas.toBlob(resolve)) : null;
    return { cropped, strip: stripBlob ? { blob: stripBlob, rows: strip.rows, length: strip.length } : null };
  } finally {
    bitmap.close();
  }
}

async function captureSelectedRegion(api) {
  const { id: windowId } = await api.windows.getCurrent();
  const lookup = { active: true, windowId };
  const [tab] = await api.tabs.query(lookup);
  if (tab?.id === undefined) throw new Error('找不到当前网页');
  let result;
  try {
    [result] = await api.scripting.executeScript({ target: { tabId: tab.id }, func: selectScreenshotRegion });
  } catch {
    throw new Error('请在练习页点击一次工具栏扩展图标，再尝试框选截图');
  }
  const region = result?.result;
  if (region === null) return null;
  if (!region) throw new Error('未取得框选范围，请重新截图');
  if ((await api.tabs.query(lookup))[0]?.id !== tab.id) return null;
  const screenshot = await api.tabs.captureVisibleTab(windowId, { format: 'png' });
  if ((await api.tabs.query(lookup))[0]?.id !== tab.id) return null;
  return { blob: await (await fetch(screenshot)).blob(), region };
}

export function installScreenshotControls(ui, api, onText) {
  const file = ui['ocr-file'];
  const status = ui['ocr-status'];
  let busy = false;

  async function run(getImage) {
    if (busy) return;
    busy = ui.capture.disabled = file.disabled = true;
    ui['ocr-results'].replaceChildren();
    status.textContent = '正在准备截图…';
    try {
      const image = await getImage();
      if (!image) {
        status.textContent = '已取消截图';
        return;
      }
      const { cropped, strip } = await prepareImage(image.blob, image.region);
      status.textContent = '正在识别截图…';
      const { text, choices } = await recognizeScreenshot(cropped, api, fraction => {
        status.textContent = `正在识别截图 · ${Math.round(fraction * 100)}%`;
      }, strip);
      await onText(text.trim(), choices, cropped);
    } catch (error) {
      status.textContent = `截图识别失败 · ${error.message || String(error)}`;
    } finally {
      busy = ui.capture.disabled = file.disabled = false;
    }
  }

  ui.capture.addEventListener('click', () => run(() => {
    status.textContent = '在网页上拖动框选题干和选项，按 Esc 取消。';
    return captureSelectedRegion(api);
  }));
  file.addEventListener('change', () => {
    const [blob] = file.files;
    file.value = '';
    if (blob) return run(() => ({ blob }));
  });
  document.addEventListener('paste', event => {
    const blob = [...(event.clipboardData?.items || [])].find(item => item.type.startsWith('image/'))?.getAsFile();
    if (!blob || busy) return;
    event.preventDefault();
    run(() => ({ blob }));
  });
}
