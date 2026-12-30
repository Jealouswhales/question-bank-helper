// This function is serialized into the active webpage, so it has no module dependencies.
export function selectScreenshotRegion() {
  return new Promise(resolve => {
    const host = document.createElement('div');
    host.style.all = 'initial';
    const shadow = host.attachShadow({ mode: 'closed' });
    const dialog = document.createElement('dialog');
    Object.assign(dialog.style, {
      position: 'fixed', inset: '0', width: '100%', height: '100%', maxWidth: 'none', maxHeight: 'none',
      margin: '0', padding: '0', border: '0', background: 'transparent', overflow: 'hidden',
      cursor: 'crosshair', userSelect: 'none', touchAction: 'none', boxSizing: 'border-box'
    });
    dialog.setAttribute('aria-label', '在网页上拖动框选题干和选项，按 Esc 取消');

    const hint = document.createElement('div');
    hint.textContent = '拖动框选题干和选项，松开后查答案 · Esc 取消';
    Object.assign(hint.style, {
      position: 'absolute', top: '14px', left: '50%', transform: 'translateX(-50%)',
      padding: '7px 12px', color: '#fff', background: '#153a33', borderRadius: '6px',
      font: '14px/1.4 system-ui, sans-serif', textAlign: 'center', pointerEvents: 'none'
    });
    const selection = document.createElement('div');
    Object.assign(selection.style, {
      position: 'absolute', display: 'none', pointerEvents: 'none', boxSizing: 'border-box',
      border: '2px solid #5ce3b9', boxShadow: '0 0 0 150vmax #12241c55'
    });
    dialog.append(selection, hint);
    shadow.append(dialog);
    document.documentElement.append(host);
    try {
      dialog.showModal();
    } catch (error) {
      host.remove();
      throw error;
    }

    let start;
    let finished = false;
    const listeners = new AbortController();
    const options = { signal: listeners.signal };

    function finish(rect) {
      if (finished) return;
      finished = true;
      listeners.abort();
      dialog.close();
      host.remove();
      if (!rect) {
        resolve(null);
        return;
      }
      // Let the browser paint the webpage with the selection frame removed before capturing it.
      const fallback = setTimeout(() => resolve(rect), 120);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        clearTimeout(fallback);
        resolve(rect);
      }));
    }

    function point(event) {
      return { x: Math.max(0, Math.min(innerWidth, event.clientX)), y: Math.max(0, Math.min(innerHeight, event.clientY)) };
    }

    function rect(event) {
      const end = point(event);
      return {
        x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
        width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y),
        viewportWidth: innerWidth, viewportHeight: innerHeight
      };
    }

    dialog.addEventListener('pointerdown', event => {
      if (event.button !== 0 || start) return;
      event.preventDefault();
      start = { ...point(event), pointerId: event.pointerId };
      dialog.setPointerCapture(event.pointerId);
      hint.style.display = 'none';
    }, options);
    dialog.addEventListener('pointermove', event => {
      if (start?.pointerId !== event.pointerId) return;
      const area = rect(event);
      Object.assign(selection.style, {
        display: 'block', left: `${area.x}px`, top: `${area.y}px`, width: `${area.width}px`, height: `${area.height}px`
      });
    }, options);
    dialog.addEventListener('pointerup', event => {
      if (start?.pointerId !== event.pointerId) return;
      const area = rect(event);
      if (area.width > 4 && area.height > 4) finish(area);
      else {
        start = undefined;
        hint.style.display = 'block';
        selection.style.display = 'none';
      }
    }, options);
    dialog.addEventListener('pointercancel', () => finish(null), options);
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      finish(null);
    }, options);
    dialog.addEventListener('wheel', event => event.preventDefault(), { ...options, passive: false });
    window.addEventListener('resize', () => finish(null), options);
    document.addEventListener('visibilitychange', () => { if (document.hidden) finish(null); }, options);
  });
}
