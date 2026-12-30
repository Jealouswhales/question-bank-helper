(() => {
  let keys = { scan: '1', submit: '2', capture: '3', search: '4', import: '5' };
  chrome.storage.local.get('shortcutKeys').then(data => { keys = { ...keys, ...data.shortcutKeys }; });
  chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.shortcutKeys) keys = { ...keys, ...changes.shortcutKeys.newValue }; });
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.repeat || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const el = event.target;
    if (el instanceof Element && el.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return;
    if (event.key.toLowerCase() === keys.scan) {
      event.preventDefault();
      chrome.runtime.sendMessage({type: 'question-helper-shortcut', action: 'scan'}).catch(() => {});
    } else if (event.key.toLowerCase() === keys.submit) {
      const buttons = [...document.querySelectorAll('button')].filter(button => button.textContent.trim() === '提交' && !button.disabled && button.getClientRects().length);
      if (buttons.length === 1) { event.preventDefault(); buttons[0].click(); }
    } else {
      const action = ['capture','search','import'].find(name => keys[name] && keys[name] === event.key.toLowerCase());
      if (action) { event.preventDefault(); chrome.runtime.sendMessage({type:'question-helper-shortcut', action}).catch(() => {}); }
    }
  }, true);
})();
