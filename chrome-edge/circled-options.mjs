const ink = 238;

function dark(image, x, y) {
  x = Math.round(x);
  y = Math.round(y);
  return x >= 0 && y >= 0 && x < image.width && y < image.height && image.data[(y * image.width + x) * 4] < ink;
}

function hasOutline(image, box) {
  const { x, y, width, height } = box;
  const sample = (fx, fy) => dark(image, x + fx * (width - 1), y + fy * (height - 1));
  const edge = [0, 0.05, 0.1, 0.15];
  const middle = [0.4, 0.5, 0.6];
  const edges = [
    edge.some(i => middle.some(m => sample(i, m))),
    edge.some(i => middle.some(m => sample(1 - i, m))),
    edge.some(i => middle.some(m => sample(m, i))),
    edge.some(i => middle.some(m => sample(m, 1 - i)))
  ];
  return edges.every(Boolean) && [[0, 0], [0, 1], [1, 0], [1, 1]].filter(([a, b]) => !sample(a, b)).length >= 3;
}

function outlineComponents(image) {
  const { width, height, data } = image;
  const visited = new Uint8Array(width * height);
  const rings = [];
  for (let index = 0; index < visited.length; index++) {
    if (visited[index] || data[index * 4] >= ink) continue;
    let left = width, right = 0, top = height, bottom = 0, count = 0;
    const stack = [index];
    visited[index] = 1;
    while (stack.length) {
      const value = stack.pop();
      const x = value % width;
      const y = Math.floor(value / width);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      count++;
      for (let row = Math.max(0, y - 1); row <= Math.min(height - 1, y + 1); row++) {
        for (let column = Math.max(0, x - 1); column <= Math.min(width - 1, x + 1); column++) {
          const next = row * width + column;
          if (visited[next] || data[next * 4] >= ink) continue;
          visited[next] = 1;
          stack.push(next);
        }
      }
    }
    const box = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
    const ratio = box.width / box.height;
    if (box.width >= 18 && box.width <= 140 && ratio > 0.88 && ratio < 1.12 && count < box.width * box.height * 0.26 && hasOutline(image, box)) {
      rings.push(box);
    }
  }
  return rings;
}

function digitsBeside(image, label) {
  const center = label.y + label.height / 2;
  const top = Math.max(0, Math.floor(center - label.height * 0.42));
  const bottom = Math.min(image.height, Math.ceil(center + label.height * 0.42));
  const start = Math.ceil(label.x + label.width * 1.12);
  const finish = Math.min(image.width, Math.floor(start + label.width * 5));
  let left, right, glyphTop = bottom, glyphBottom = top;
  for (let x = start; x < finish; x++) {
    if (left !== undefined && x - right > label.width * 0.2) break;
    for (let y = top; y < bottom; y++) {
      if (!dark(image, x, y)) continue;
      left ??= x;
      right = x;
      glyphTop = Math.min(glyphTop, y);
      glyphBottom = Math.max(glyphBottom, y);
    }
  }
  if (left === undefined || left - start > label.width) return [];
  const height = glyphBottom - glyphTop + 1;
  const width = right - left + 1;
  if (height < label.height * 0.25 || height > label.height * 0.66) return [];
  const count = Math.round(width / height);
  if (count < 2 || count > 8 || Math.abs(width / count / height - 1) > 0.2) return [];
  const symbols = Array.from({ length: count }, (_, index) => ({
    x: left + width * index / count, y: glyphTop, width: width / count, height
  }));
  return symbols.every(box => hasOutline(image, box)) ? symbols : [];
}

function paintGlyph(image, box, target, x, y, numeral) {
  const width = Math.round(box.width);
  const height = Math.round(box.height);
  const sample = document.createElement('canvas');
  sample.width = width;
  sample.height = height;
  const context = sample.getContext('2d');
  const pixels = context.createImageData(width, height);
  pixels.data.fill(255);
  let left = width, right = -1, top = height, bottom = -1;
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const dx = (column + 0.5) / width * 2 - 1;
      const dy = (row + 0.5) / height * 2 - 1;
      const inside = numeral ? Math.abs(dx) < 0.56 && Math.abs(dy) < 0.7 : dx * dx + dy * dy < 0.68;
      if (!inside || !dark(image, box.x + column, box.y + row)) continue;
      const offset = (row * width + column) * 4;
      pixels.data[offset] = pixels.data[offset + 1] = pixels.data[offset + 2] = 0;
      left = Math.min(left, column);
      right = Math.max(right, column);
      top = Math.min(top, row);
      bottom = Math.max(bottom, row);
    }
  }
  if (right < left || bottom <= top) return false;
  context.putImageData(pixels, 0, 0);
  const glyphHeight = bottom - top + 1;
  const glyphWidth = right - left + 1;
  const scaledWidth = Math.min(35, glyphWidth * 34 / glyphHeight);
  target.drawImage(sample, left, top, glyphWidth, glyphHeight, x + (38 - scaledWidth) / 2, y, scaledWidth, 34);
  return true;
}

export function circledOptionStrip(image) {
  if (!image) return null;
  const candidates = outlineComponents(image).map(label => ({ label, digits: digitsBeside(image, label) }))
    .filter(row => row.digits.length);
  let best = [];
  for (const anchor of candidates) {
    const aligned = candidates.filter(row => row.digits.length === anchor.digits.length &&
      Math.abs(row.label.x - anchor.label.x) < anchor.label.width * 0.18 &&
      Math.abs(row.label.width - anchor.label.width) < anchor.label.width * 0.15)
      .sort((a, b) => a.label.y - b.label.y);
    if (aligned.length > best.length && aligned.length <= 10 &&
        aligned.every((row, i) => !i || row.label.y - aligned[i - 1].label.y > anchor.label.height)) best = aligned;
  }
  if (best.length < 2) return null;
  const length = best[0].digits.length;
  const canvas = document.createElement('canvas');
  canvas.width = 44 * (length + 1) + 25;
  canvas.height = 62 * best.length + 14;
  const context = canvas.getContext('2d');
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingEnabled = false;
  for (const [row, { label, digits }] of best.entries()) {
    if (![label, ...digits].every((box, column) => paintGlyph(image, box, context, 9 + column * 44, 10 + row * 62, column > 0))) return null;
  }
  return { canvas, rows: best.length, length };
}
