import { getDocument } from './pdfjs/pdf.min.mjs';
import { parsePdfLines, pdfTextLines } from './pdf-format.mjs';
import { inlineFillRows, taggedPdfListEntries } from './pdf-inline-answers.mjs';

export async function importPdf(data, onProgress = () => {}) {
  const isBrowser = typeof window !== 'undefined';
  // Register PDF.js's bundled parser in this page so its setup also works on extension URLs.
  await import('./pdfjs/pdf.worker.min.mjs');
  const resourcePath = async name => {
    const url = new URL(`./pdfjs/${name}/`, import.meta.url);
    if (isBrowser) return url.href;
    const { fileURLToPath } = await import('node:url');
    return fileURLToPath(url).replaceAll('\\', '/');
  };
  const task = getDocument({
    data, cMapUrl: await resourcePath('cmaps'), cMapPacked: true,
    standardFontDataUrl: await resourcePath('standard_fonts'),
    useWasm: false, useSystemFonts: false, useWorkerFetch: false
  });
  try {
    const pdf = await task.promise;
    const lines = [];
    let blankPages = 0;
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const extracted = pdfTextLines((await page.getTextContent()).items);
      if (extracted.some(line => line.trim())) lines.push(...extracted);
      else blankPages++;
      page.cleanup();
      if (number === 1 || number % 8 === 0 || number === pdf.numPages) {
        onProgress(number, pdf.numPages);
        if (isBrowser) await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    if (!lines.length) throw new Error('PDF 中没有可提取的文字。扫描件请先做 OCR');
    const conventional = parsePdfLines(lines);
    if (!conventional.rows.length || conventional.skipped) {
      const taggedPages = [];
      for (let number = 1; number <= pdf.numPages; number++) {
        const page = await pdf.getPage(number);
        try {
          const tree = await page.getStructTree();
          const items = tree ? (await page.getTextContent({ includeMarkedContent: true })).items : [];
          taggedPages.push(taggedPdfListEntries(tree, items));
        } catch {
          // A malformed structure tree should not discard answers already extracted from plain text.
          taggedPages.push([]);
        } finally {
          page.cleanup();
        }
        if (number === 1 || number % 8 === 0 || number === pdf.numPages) {
          onProgress(number, pdf.numPages, 'inline');
          if (isBrowser) await new Promise(resolve => setTimeout(resolve, 0));
        }
      }
      const inline = inlineFillRows(taggedPages);
      if (inline.rows.length) {
        const known = new Set(conventional.rows.map(row => row.key));
        const added = inline.rows.filter(row => !known.has(row.key));
        const skipped = conventional.rows.length ? Math.max(0, conventional.skipped - added.length) : inline.skipped;
        return { rows: [...conventional.rows, ...added], skipped, blankPages, pageCount: pdf.numPages };
      }
    }
    return { ...conventional, blankPages, pageCount: pdf.numPages };
  } finally {
    await task.destroy();
  }
}
