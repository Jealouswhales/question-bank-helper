// This function runs in the tab's isolated world. It must be self-contained.
export async function inspectExercise(request) {
  if (!['http:', 'https:'].includes(location.protocol)) {
    return { error: '请打开网页练习，或把题干粘贴到下方查询' };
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
    const text = (element.innerText || '').trim();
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
    const choice = optionText(element);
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
          const raw = sibling.nodeType === Node.ELEMENT_NODE ? sibling.innerText : sibling.textContent;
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
        if (nativeNames.size > 1) continue;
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
      groups.push({ list, stems, choices, mode, print });
    }
    return groups;
  }

  if (request.kind === 'scan') {
    const groups = collect();
    const selection = (window.getSelection()?.toString() || '').trim().slice(0, 700);
    const scope = document.querySelector('main, [role=main]') || document.body;
    const lines = (scope?.innerText || '').slice(0, 90000).split(/\n+/).map(compact)
      .filter(line => line && line.length <= 700).slice(0, 1400);
    return {
      url: location.href, selection, lines,
      groups: groups.slice(0, 120).map(({ stems, choices, mode, print, list }) => ({
        stems, choices, mode, print,
        selectable: groups.filter(group => group.print === print).length === 1 && list.every(item => item.canClick())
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

  if (request.kind === 'select') return applySelection(request);
  if (request.kind === 'auto') {
    const results = [];
    for (const job of request.jobs) results.push(await applySelection(job));
    return { results };
  }
  return { error: '无法识别此操作' };
}
