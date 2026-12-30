const cache = new Map();
let indexPromise;

function fontTables(view) {
  const tables = new Map();
  const count = view.getUint16(4);
  for (let i = 0; i < count; i++) {
    const p = 12 + 16 * i;
    const name = String.fromCharCode(...Array.from({ length: 4 }, (_, j) => view.getUint8(p + j)));
    tables.set(name, { offset: view.getUint32(p + 8), length: view.getUint32(p + 12) });
  }
  for (const name of ['head', 'maxp', 'loca', 'glyf', 'cmap']) if (!tables.has(name)) throw new Error('不支持的字体格式');
  return tables;
}

function fontCharacters(view, table) {
  const base = table.offset, count = view.getUint16(base + 2);
  let chosen, rank = -1;
  for (let i = 0; i < count; i++) {
    const p = base + 4 + 8 * i, platform = view.getUint16(p), encoding = view.getUint16(p + 2);
    const offset = base + view.getUint32(p + 4), format = view.getUint16(offset);
    const score = format === 12 ? 10 : format === 4 ? 5 : -1;
    if ((platform === 0 || platform === 3) && score > rank && (platform !== 3 || [1, 10].includes(encoding))) {
      chosen = { offset, format }; rank = score;
    }
  }
  if (!chosen) throw new Error('字体缺少字符映射');
  const chars = new Map(), p = chosen.offset;
  if (chosen.format === 12) {
    const count = view.getUint32(p + 12);
    for (let i = 0; i < count; i++) {
      const at = p + 16 + 12 * i, start = view.getUint32(at), end = view.getUint32(at + 4), gid = view.getUint32(at + 8);
      for (let code = Math.max(start, 0x3400); code <= Math.min(end, 0x9fff); code++) chars.set(code, gid + code - start);
    }
  } else {
    const n = view.getUint16(p + 6) / 2, endBase = p + 14, startBase = endBase + 2 * n + 2;
    const deltaBase = startBase + 2 * n, rangeBase = deltaBase + 2 * n;
    for (let i = 0; i < n; i++) {
      const start = view.getUint16(startBase + 2 * i), end = view.getUint16(endBase + 2 * i);
      const delta = view.getInt16(deltaBase + 2 * i), range = view.getUint16(rangeBase + 2 * i);
      for (let code = Math.max(start, 0x3400); code <= Math.min(end, 0x9fff); code++) {
        let gid = range ? view.getUint16(rangeBase + 2 * i + range + 2 * (code - start)) : code;
        if (gid) gid = (gid + delta) & 0xffff;
        if (gid) chars.set(code, gid);
      }
    }
  }
  return chars;
}

async function getIndex() {
  indexPromise ||= (async () => {
    const response = await fetch(chrome.runtime.getURL('font-index.json.gz'));
    if (!response.ok) throw new Error('无法加载字体索引');
    const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
    return JSON.parse(await new Response(stream).text());
  })();
  return indexPromise;
}

export async function decodeExamFont(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'fe-static-yuketang.yuketang.cn' || !/\/exam_font_[a-z0-9]+\.ttf$/i.test(parsed.pathname)) throw new Error('未知字体来源');
  if (cache.has(url)) return cache.get(url);
  const work = (async () => {
    const [response, index] = await Promise.all([fetch(url), getIndex()]);
    if (!response.ok) throw new Error('无法读取网页字体');
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > 4 * 1024 * 1024) throw new Error('字体文件过大');
    const view = new DataView(buffer), tables = fontTables(view);
    const chars = fontCharacters(view, tables.get('cmap'));
    const short = view.getInt16(tables.get('head').offset + 50) === 0;
    const glyphCount = view.getUint16(tables.get('maxp').offset + 4);
    const loca = tables.get('loca'), glyf = tables.get('glyf');
    const glyphOffset = id => short ? view.getUint16(loca.offset + id * 2) * 2 : view.getUint32(loca.offset + id * 4);
    const result = {}, entries = [...chars.entries()];
    for (let start = 0; start < entries.length; start += 128) {
      await Promise.all(entries.slice(start, start + 128).map(async ([code, gid]) => {
        if (gid >= glyphCount) return;
        const from = glyphOffset(gid), to = glyphOffset(gid + 1);
        if (to <= from || to > glyf.length) return;
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer.slice(glyf.offset + from, glyf.offset + to)));
        const hash = Array.from(digest.slice(0, 16), x => x.toString(16).padStart(2, '0')).join('');
        if (index[hash] > 0) result[String.fromCodePoint(code)] = String.fromCodePoint(index[hash]);
      }));
    }
    if (!Object.keys(result).length) throw new Error('字体不匹配，需使用备用识别');
    return result;
  })();
  cache.set(url, work);
  try { return await work; } catch (error) { cache.delete(url); throw error; }
}
