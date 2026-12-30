import { lookupKey, lookupMenuId, sidebarEnabledKey } from './sidebar-state.mjs';

const api = globalThis.browser || globalThis.chrome;
const menus = api.contextMenus || api.menus;

function openSidebar(tab) {
  if (api.sidebarAction) return api.sidebarAction.open();
  return api.sidePanel.open({ windowId: tab.windowId });
}

api.action.onClicked.addListener(tab => {
  openSidebar(tab).catch(console.error);
});

async function registerMenu() {
  await menus.removeAll();
  const { [sidebarEnabledKey]: enabled } = await api.storage.local.get(sidebarEnabledKey);
  menus.create({ id: lookupMenuId, title: '在题库中识别选中文本', contexts: ['selection'], visible: Boolean(enabled) });
}

api.runtime.onInstalled.addListener(registerMenu);
api.runtime.onStartup.addListener(registerMenu);

api.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[sidebarEnabledKey]) {
    menus.update(lookupMenuId, { visible: Boolean(changes[sidebarEnabledKey].newValue) }).catch(console.error);
  }
});

menus.onClicked.addListener((info, tab) => {
  const text = info.selectionText?.trim().slice(0, 700);
  if (info.menuItemId !== lookupMenuId || !text || tab?.windowId === undefined) return;
  openSidebar(tab).catch(console.error);
  api.storage.session.set({ [lookupKey(tab.windowId)]: { text, stamp: Date.now() } }).catch(console.error);
});
