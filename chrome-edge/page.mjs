// This function runs in the tab's isolated world. It must be self-contained.
export async function inspectExercise(request) {
  if (!['http:', 'https:'].includes(location.protocol)) {
    return { error: '请打开网页练习，或把题干粘贴到下方查询' };
  }

  let decodeText = false;
  function readableText(element) {
    let text = element.innerText || '';
    if (!decodeText || !request.fontMap || !element.querySelectorAll) return text;
    const spans = [...(element.matches?.('.xuetangx-com-encrypted-font') ? [element] : []), ...element.querySelectorAll('.xuetangx-com-encrypted-font')];
    for (const span of spans) {
      const raw = span.innerText || '';
      if (!raw) continue;
      let complete = true;
      const decoded = Array.from(raw, char => {
        if (!/[\u3400-\u9fff]/u.test(char)) return char;
        if (!request.fontMap[char]) { complete = false; return char; }
        return request.fontMap[char];
      }).join('');
      if (complete) text = text.replace(raw, decoded);
    }
    return text;
  }
  const compact = text => text.replace(/\s+/g, ' ').trim();
  const labelOf = value => value.normalize('NFKC').toUpperCase();
  const marker = /^([A-JＡ-Ｊa-jａ-ｊ])(?:\s*[.．、:：)）]\s*|[ \t]*\n\s*)([\s\S]+)$/;
  const nativeSelector = 'input[type=radio], input[type=checkbox]';
  const roleSelector = '[role=radio], [role=checkbox]';
  const componentSelector = '.ant-radio-wrapper, .ant-checkbox-wrapper, .el-radio, .el-checkbox, .arco-radio, .arco-checkbox';
  const controlSelector = `${nativeSelector}, ${roleSelector}, ${componentSelector}`;

  function visible(element) {
    if (!element.getClientRects().length || element.closest('[hidden], [aria-hidden=true], [inert]')) return false;
    const style = getComputedStyle(element);
    return style.visibility === 'visible' && style.opacity !== '0';
  }

  function optionText(element) {
    const text = readableText(element).trim();
    const match = marker.exec(text);
    if (match) return { label: labelOf(match[1]), text: compact(match[2]) };
    // Some custom options render the letter and text side by side with no whitespace.
    let first = element.firstElementChild;
    for (let depth = 0; first && depth < 3; depth++, first = first.firstElementChild) {
      const content = (first.innerText || '').trim();
      const letter = /^([A-JＡ-Ｊa-jａ-ｊ])[.．、:：)）]?$/.exec(content);
      if (letter && text.startsWith(content) && compact(text.slice(content.length))) {
        return { label: labelOf(letter[1]), text: compact(text.slice(content.length)) };
      }
    }
    const bare = /^([A-JＡ-Ｊ])[ \t]+(.+)$/su.exec(text);
    return { label: '', text: compact(text), bare: bare ? { label: labelOf(bare[1]), text: compact(bare[2]) } : null };
  }

  function optionControl(node) {
    const native = node.matches(nativeSelector);
    const wrapper = node.closest(componentSelector);
    if (!native && node.querySelector(nativeSelector)) return null;
    if (!native && !node.matches(roleSelector) && node.querySelector(roleSelector)) return null;
    const role = node.getAttribute('role');
    const mode = native ? node.type : role || (/checkbox/.test(node.className) ? 'checkbox' : 'radio');
    const element = native
      ? [...(node.labels || [])].find(label => visible(label) && compact(label.innerText)) || wrapper || node.parentElement
      : wrapper || node;
    if (!element || !visible(element)) return null;
    let choice = optionText(element);
    if (!choice.text && native && /(^|\.)yuketang\.cn$/u.test(location.hostname)) {
      const icon = element.querySelector('svg use')?.getAttribute('xlink:href');
      if (node.value === 'true' && icon === '#icon--tiankongtizhengque') choice = { label: 'A', text: '正确' };
      if (node.value === 'false' && icon === '#icon--tiankongticuowu') choice = { label: 'B', text: '错误' };
    }
    if (!choice.text || choice.text.length > 350 || element.querySelectorAll(nativeSelector).length > 1) return null;
    const readChecked = () => {
      if (native) return node.checked;
      const checked = node.getAttribute('aria-checked');
      if (checked === 'true' || checked === 'false') return checked === 'true';
      if (node.matches(componentSelector)) {
        return node.matches('.ant-radio-wrapper-checked, .ant-checkbox-wrapper-checked, .is-checked, .arco-radio-checked, .arco-checkbox-checked') ||
          Boolean(node.querySelector('.ant-radio-checked, .ant-checkbox-checked, .is-checked'));
      }
      return null;
    };
    const canClick = () => node.isConnected && visible(element) && !node.matches(':disabled') &&
      !node.closest('[aria-disabled=true], [inert], .is-disabled, .ant-radio-wrapper-disabled, .ant-checkbox-wrapper-disabled, .arco-radio-disabled, .arco-checkbox-disabled') &&
      readChecked() !== null;
    return { element, node, choice, mode, readChecked, canClick };
  }

  function collect() {
    const controls = [...document.querySelectorAll(controlSelector)].slice(0, 1800)
      .map(optionControl).filter(Boolean);
    const byElement = new Map();
    for (const item of controls) {
      if (!byElement.has(item.element)) byElement.set(item.element, []);
      byElement.get(item.element).push(item);
    }
    const buckets = new Map();
    for (const items of byElement.values()) {
      if (items.length !== 1) continue;
      const item = items[0];
      for (let container = item.element.parentElement; container && container !== document.body; container = container.parentElement) {
        if (!buckets.has(container)) buckets.set(container, []);
        buckets.get(container).push(item);
      }
    }

    function nearbyStems(first, list) {
      const candidates = new Set();
      let branch = first.element;
      for (let depth = 0; branch?.parentElement && branch !== document.body && depth < 8; depth++, branch = branch.parentElement) {
        if ((buckets.get(branch) || []).some(item => !list.includes(item))) break;
        let sibling = branch.previousSibling;
        for (let count = 0; sibling && count < 8; count++, sibling = sibling.previousSibling) {
          if (sibling.nodeType === Node.ELEMENT_NODE) {
            if (!visible(sibling)) continue;
            if (sibling.matches(controlSelector) || sibling.querySelector(controlSelector)) break;
          }
          const raw = sibling.nodeType === Node.ELEMENT_NODE ? readableText(sibling) : sibling.textContent;
          if (sibling.nodeType === Node.COMMENT_NODE || !raw) continue;
          for (const line of [raw, ...raw.split(/\n+/)]) {
            const value = compact(line);
            if (value && value.length <= 700) candidates.add(value);
            if (candidates.size >= 30) return [...candidates];
          }
        }
      }
      return [...candidates];
    }

    const groups = [];
    const used = new Set();
    // Each option belongs to the closest ancestor with at least two supported controls.
    for (const list of buckets.values()) {
      if (list.length < 2 || list.length > 10) continue;
      if (list.some(item => used.has(item) || item.mode !== list[0].mode)) continue;
      const labels = list.map(item => item.choice.label);
      if (labels.filter(Boolean).length >= 2 && new Set(labels.filter(Boolean)).size !== labels.filter(Boolean).length) continue;
      if (list[0].mode === 'radio') {
        const nativeNames = new Set(list.map(item => item.node.name).filter(Boolean));
        const sharedList = list[0].element.closest('ul, ol');
        const elementUiGroup = sharedList && list.every(item => item.element.matches('label.el-radio') &&
          item.element.closest('ul, ol') === sharedList);
        if (nativeNames.size > 1 && !elementUiGroup) continue;
      }
      const stems = nearbyStems(list[0], list);
      if (!stems.length) continue;
      list.forEach(item => used.add(item));
      const possible = list.map(({ choice }) => choice.bare || choice);
      const alphabet = possible.map(choice => choice.label).sort().join('');
      const choices = (alphabet === 'ABCDEFGHIJ'.slice(0, list.length) ? possible : list.map(item => item.choice))
        .map(({ label, text }) => ({ label, text }));
      const mode = list[0].mode;
      const print = JSON.stringify({ stems, choices, mode });
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      for (const item of list) {
        const rect = item.element.getBoundingClientRect();
        left = Math.min(left, rect.left); top = Math.min(top, rect.top);
        right = Math.max(right, rect.right); bottom = Math.max(bottom, rect.bottom);
      }
      let offsetX = 0, offsetY = 0, viewWidth = innerWidth, viewHeight = innerHeight;
      try {
        let current = window;
        while (current !== current.top) {
          const frame = current.frameElement;
          if (!frame) break;
          const rect = frame.getBoundingClientRect();
          offsetX += rect.left; offsetY += rect.top;
          current = current.parent;
        }
        viewWidth = current.innerWidth; viewHeight = current.innerHeight;
      } catch {}
      const region = {
        x: Math.max(0, left + offsetX - 24), y: Math.max(0, top + offsetY - 180),
        // Short option labels can be much narrower than the question stem.
        // Include the rest of the frame so OCR receives the whole question.
        width: Math.max(1, Math.min(viewWidth, innerWidth + offsetX) - Math.max(0, left + offsetX - 24)),
        height: Math.max(1, Math.min(viewHeight, bottom + offsetY + 24) - Math.max(0, top + offsetY - 180)),
        viewportWidth: viewWidth, viewportHeight: viewHeight
      };
      const optionRegions = list.map((item, index) => {
        const textElement = item.element.querySelector('.checkboxText, .radioText, p');
        const rect = (textElement || item.element).getBoundingClientRect();
        return { label: choices[index].label, x: Math.max(0, rect.left + offsetX),
          y: Math.max(0, rect.top + offsetY), width: Math.max(1, rect.width),
          height: Math.max(1, rect.height), viewportWidth: viewWidth, viewportHeight: viewHeight };
      });
      groups.push({ list, stems, choices, mode, print, region, optionRegions });
    }
    return groups;
  }

  function collectBlanks() {
    if (!/(^|\.)yuketang\.cn$/u.test(location.hostname)) return [];
    const inputs = [...document.querySelectorAll('input.blank-item-dynamic[placeholder="输入答案"]')].filter(el => visible(el) && !el.disabled && !el.readOnly && !el.closest('[data-risk-target]'));
    if (!inputs.length || inputs.length > 20) return [];
    let container = inputs[0].parentElement;
    while (container && container !== document.body && (!inputs.every(input => container.contains(input)) || !container.querySelector('.custom_ueditor_cn_body'))) container = container.parentElement;
    if (!container || container === document.body) return [];
    function extract(decoded) {
      let result = '';
      const walk = node => {
        if (node.nodeType === Node.TEXT_NODE) {
          let value = node.nodeValue || '';
          if (decoded && node.parentElement?.closest('.xuetangx-com-encrypted-font') && request.fontMap)
            value = Array.from(value, char => request.fontMap[char] || char).join('');
          result += value;
        } else if (node.nodeType === Node.ELEMENT_NODE) {
          if (inputs.includes(node)) result += ' ____ ';
          else for (const child of node.childNodes) walk(child);
        }
      };
      walk(container); return compact(result);
    }
    const rect = container.getBoundingClientRect();
    let offsetX = 0, offsetY = 0, viewWidth = innerWidth, viewHeight = innerHeight;
    try {
      let current = window;
      while (current !== current.top) {
        const frame = current.frameElement;
        if (!frame) break;
        const bounds = frame.getBoundingClientRect();
        offsetX += bounds.left; offsetY += bounds.top; current = current.parent;
      }
      viewWidth = current.innerWidth; viewHeight = current.innerHeight;
    } catch {}
    const x = Math.max(0, rect.left + offsetX - 24), y = Math.max(0, rect.top + offsetY - 24);
    const right = Math.min(viewWidth, rect.right + offsetX + 24), bottom = Math.min(viewHeight, rect.bottom + offsetY + 24);
    const region = right > x && bottom > y ? { x, y, width: right-x, height: bottom-y, viewportWidth:viewWidth, viewportHeight:viewHeight } : null;
    return [{ inputs, raw: extract(false), text: extract(true), region }];
  }

  if (request.kind === 'decodeQuery') {
    const needle = Array.from(request.query || '').filter(char => !/\s/u.test(char)).join('');
    if (needle.length < 3 || !request.fontMap) return {error:'查询文字过短或缺少字体映射'};
    const found = new Set();
    for (const root of document.querySelectorAll('.custom_ueditor_cn_body')) {
      if (!visible(root)) continue;
      let raw = '', decoded = '', complete = true, touched = false;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode, encrypted = Boolean(node.parentElement?.closest('.xuetangx-com-encrypted-font'));
        for (const char of node.nodeValue || '') {
          if (/\s/u.test(char)) continue;
          raw += char;
          if (encrypted && /[\u3400-\u9fff]/u.test(char)) {
            touched = true;
            if (!request.fontMap[char]) complete = false;
            decoded += request.fontMap[char] || char;
          } else decoded += char;
        }
      }
      let at = raw.indexOf(needle);
      while (at >= 0) {
        if (complete && touched) found.add(decoded.slice(at, at + needle.length));
        at = raw.indexOf(needle, at + 1);
      }
    }
    return found.size === 1 ? {text:[...found][0]} : {error:'当前网页中未找到可唯一还原的所选文字'};
  }

  if (request.kind === 'scan') {
    const groups = collect();
    let displayGroups = groups;
    if (request.fontMap) {
      decodeText = true;
      const decoded = collect();
      if (decoded.length === groups.length && decoded.every((g, i) => g.list.length === groups[i].list.length && g.list.every((item, j) => item.node === groups[i].list[j].node))) displayGroups = decoded;
      decodeText = false;
    }
    const selection = (window.getSelection()?.toString() || '').trim().slice(0, 700);
    const scope = document.querySelector('main, [role=main]') || document.body;
    const lines = (scope?.innerText || '').slice(0, 90000).split(/\n+/).map(compact)
      .filter(line => line && line.length <= 700).slice(0, 1400);
    return {
      url: location.href, selection, lines, querySource: (scope?.innerText || '').slice(0, 90000),
      blanks: collectBlanks().map(item => ({ raw: item.raw, text: item.text, count: item.inputs.length, region: item.region })),
      fontUrls: [...performance.getEntriesByType('resource').map(x => x.name), ...[...document.querySelectorAll('style')].flatMap(style => [...(style.textContent || '').matchAll(/https:\/\/fe-static-yuketang\.yuketang\.cn\/fe_font\/product\/exam_font_[a-z0-9]+\.ttf/gi)].map(match => match[0]))].filter(x => /^https:\/\/fe-static-yuketang\.yuketang\.cn\/fe_font\/product\/exam_font_[a-z0-9]+\.ttf(?:[?#].*)?$/i.test(x)).slice(-5),
      groups: displayGroups.slice(0, 120).map(({ stems, choices, mode, list, region, optionRegions }, i) => ({
        stems, choices, mode, print: groups[i].print, region, optionRegions,
        selectable: groups.filter(group => group.print === groups[i].print).length === 1 && list.every(item => item.canClick())
      }))
    };
  }

  function locate(list, print) {
    if (location.href !== request.url) return null;
    const matching = list.filter(group => group.print === print);
    return matching.length === 1 ? matching[0] : null;
  }

  async function applySelection({ print, indexes }) {
    const group = locate(collect(), print);
    const desired = new Set(indexes);
    if (!group || !desired.size || [...desired].some(index => !Number.isInteger(index) || !group.list[index]) ||
        (group.mode === 'radio' && desired.size !== 1)) {
      return { error: '页面题目或选项已变化，请重新识别' };
    }
    if (group.list.some(item => !item.canClick())) return { error: '选项当前无法可靠操作，请在网页上手动选择' };
    const order = group.mode === 'radio' ? [...desired] : group.list.map((_, index) => index);
    let current = group;
    for (const index of order) {
      const item = current?.list[index];
      if (!item?.canClick()) return { error: '选项状态已变化，请在网页上核对当前选择' };
      if (item.readChecked() === desired.has(index)) continue;
      item.node.click();
      await new Promise(resolve => setTimeout(resolve, 30));
      current = locate(collect(), print);
      if (current?.list[index]?.readChecked() !== desired.has(index)) {
        return { error: '网页未确认本次选择，请在页面上核对已选项' };
      }
    }
    if (current.list.some((item, index) => item.readChecked() !== desired.has(index))) {
      return { error: '网页当前状态与题库答案不一致，请核对已选项' };
    }
    return { ok: true };
  }

  if (request.kind === 'fillBlanks') {
    if (location.href !== request.url) return { error: '页面已变化，请重新识别' };
    const groups = collectBlanks().filter(item => item.raw === request.raw);
    if (groups.length !== 1 || !Array.isArray(request.answers) || groups[0].inputs.length !== request.answers.length)
      return { error: '题目或空格数量不一致，未填写' };
    const inputs = groups[0].inputs;
    if (inputs.some((input, i) => input.value && input.value !== request.answers[i]))
      return { error: '输入框已有不同内容，请手动核对' };
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    for (let i = 0; i < inputs.length; i++) {
      setter.call(inputs[i], request.answers[i]);
      inputs[i].dispatchEvent(new Event('input', { bubbles: true }));
      inputs[i].dispatchEvent(new Event('change', { bubbles: true }));
    }
    return inputs.every((input, i) => input.value === request.answers[i]) ? { ok: true } : { error: '页面未确认填入，请核对' };
  }

  if (request.kind === 'submitBlanks') {
    if (location.href !== request.url || !/(^|\.)yuketang\.cn$/u.test(location.hostname)) return { error: '页面已变化，未提交' };
    const groups = collectBlanks().filter(item => item.raw === request.raw);
    if (groups.length !== 1 || !Array.isArray(request.answers) || groups[0].inputs.length !== request.answers.length || groups[0].inputs.some((input, i) => !request.answers[i] || input.value !== request.answers[i]))
      return { error: '填空题或答案已变化，未提交' };
    const controls = [...document.querySelectorAll('button, [role=button]')];
    const buttons = controls.filter(el => el.textContent.trim() === '提交' && visible(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true');
    if (buttons.length !== 1) return { error: '提交按钮不可用或不唯一，未提交' };
    buttons[0].click();
    const start = Date.now();
    while (Date.now() - start < 1000) {
      await new Promise(resolve => setTimeout(resolve, 100));
      if (location.href !== request.url) return { error: '页面已变化，请核对提交状态' };
      const submitted = [...document.querySelectorAll('button, [role=button]')].some(el => visible(el) && el.textContent.replace(/\s+/g, '') === '已提交' && (el.disabled || el.getAttribute('aria-disabled') === 'true'));
      if (submitted) return { ok: true };
      if ([...document.querySelectorAll('[role=dialog], .el-dialog')].some(el => visible(el) && /安全核验|验证码/.test(el.innerText || ''))) return { error: '网页要求安全核验，请手动完成后核对提交状态' };
    }
    return { error: '已点击提交，1 秒内未收到网页确认，请查看网页状态' };
  }

  if (request.kind === 'submitVerified') {
    if (!/(^|\.)yuketang\.cn$/u.test(location.hostname)) return { error: '当前页面不支持自动提交' };
    const group = locate(collect(), request.print);
    const desired = new Set(request.indexes || []);
    if (!group || !desired.size || group.list.some((item, i) => !item.canClick() || item.readChecked() !== desired.has(i)))
      return { error: '题目或勾选状态已变化，未提交' };
    const buttons = [...document.querySelectorAll('button, [role=button]')].filter(button => button.textContent.trim() === '提交' && visible(button) && !button.disabled && button.getAttribute('aria-disabled') !== 'true');
    if (buttons.length !== 1) return { error: '提交按钮不可用或不唯一，未提交' };
    buttons[0].click();
    const started = Date.now();
    while (Date.now() - started < 1000) {
      await new Promise(resolve => setTimeout(resolve, 100));
      if (location.href !== request.url || !locate(collect(), request.print))
        return { error: '题目已变化，无法确认提交结果，请查看网页' };
      const submitted = [...document.querySelectorAll('button, [role=button]')].some(button =>
        visible(button) && button.textContent.replace(/\s+/g, '') === '已提交' && (button.disabled || button.getAttribute('aria-disabled') === 'true'));
      if (submitted) return { ok: true };
    }
    return { error: '已点击提交，1 秒内未收到网页确认，请查看网页状态' };
  }
  if (request.kind === 'select') return applySelection(request);
  if (request.kind === 'auto') {
    const results = [];
    for (const job of request.jobs) results.push(await applySelection(job));
    return { results };
  }
  return { error: '无法识别此操作' };
}
