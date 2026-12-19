import { validateAgentOsIndex } from './agent-os-index-contract.mjs?v=2.12.10';

const filename = 'Jarvis-Agent-OS.json';
const folderName = 'Jarvis-Live';
const source = 'Jarvis · Mini';

export function validateLiveIndex(input) {
  const index = validateAgentOsIndex(input);
  if (index.sourceRoot !== source || !index.agents.some(a => a.agentId === 'JARVIS-001')
      || !Array.isArray(index.jarvisTasks) || index.jarvisTasks.length !== index.logs.length) {
    throw new Error('wrong_index');
  }
  const ids = new Set(index.logs.map(log => log.logId));
  if (ids.size !== index.logs.length || index.jarvisTasks.some(row =>
    !/^t_[a-f0-9]{8,24}$/.test(row.id) || !ids.delete(row.id))) throw new Error('bad_tasks');
  return index;
}

// Store only the read-only handle. No token, task body or file content is kept here.
function remember(dbFactory, owner, operation, value) {
  return new Promise((resolve, reject) => {
    const req = dbFactory.open('zos-jarvis-local-v1', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('folders');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('folders', operation === 'get' ? 'readonly' : 'readwrite');
      tx.onabort = () => { db.close(); reject(tx.error); };
      const store = tx.objectStore('folders');
      const item = operation === 'put' ? store.put(value, owner) : store[operation](owner);
      tx.oncomplete = () => { db.close(); resolve(item.result); };
    };
  });
}

export function createJarvisLive({ owner, browser, current, apply, status, storage, isActive }) {
  if (!owner || !browser?.FileSystemObserver || !browser?.showDirectoryPicker) return null;
  const persist = storage || ((...args) => remember(browser.indexedDB, owner, ...args));
  let generation = 0, observer = null, folder = null, active = false;
  let reads = Promise.resolve();
  const valid = id => id === generation && active && isActive();
  function clear() {
    generation++;
    observer?.disconnect();
    observer = folder = null;
  }
  function notify(state, message) { if (active && isActive()) status(state, message); }
  function refresh() {
    const id = generation;
    const dir = folder;
    if (!dir || !valid(id)) return;
    reads = reads.then(async () => {
      if (!valid(id)) return;
      const file = await (await dir.getFileHandle(filename)).getFile();
      if (file.size > 8 * 1024 * 1024) throw new Error('oversize');
      const index = validateLiveIndex(JSON.parse(await file.text()));
      if (!valid(id)) return;
      const before = current();
      if (before && before.sourceRoot !== source) {
        clear();
        notify('paused','当前是其他索引，已暂停同步，保留现有内容。');
        return;
      }
      if (before && Date.parse(index.generatedAt) < Date.parse(before.generatedAt)) {
        notify('watching','已忽略较旧的索引，等待最新变化。');
        return;
      }
      if (!before || JSON.stringify(index) !== JSON.stringify(before)) apply(index);
      if (valid(id)) notify('watching','实时同步中 · '+index.logs.length+' 项任务 · '+new Date(index.generatedAt).toLocaleTimeString('zh-CN',{hour12:false}));
    }).catch(() => {
      if (valid(id)) notify('watching','暂未读到有效索引，保留上次数据，等待下一次变化。');
    });
    return reads;
  }
  async function watch(handle, id, save) {
    if (!valid(id)) return;
    if (handle.name !== folderName || handle.kind !== 'directory') throw new Error('wrong_folder');
    if (await handle.queryPermission({mode:'read'}) !== 'granted') {
      if (valid(id)) notify('paused','请重新授权读取 Jarvis-Live 文件夹。');
      return;
    }
    if (!valid(id)) return;
    const check = await (await handle.getFileHandle(filename)).getFile();
    if (check.size > 8 * 1024 * 1024) throw new Error('oversize');
    validateLiveIndex(JSON.parse(await check.text()));
    if (!valid(id)) return;
    const watcher = new browser.FileSystemObserver(records => {
      if (!valid(id)) return;
      if (records.some(r => r.type === 'errored' || (r.type === 'disappeared' && r.relativePathComponents?.length === 0))) {
        clear();
        notify('paused','监听中断，保留上次数据。请重新连接。');
      } else refresh();
    });
    folder = handle;
    observer = watcher;
    await watcher.observe(handle,{recursive:false});
    if (!valid(id)) { watcher.disconnect(); return; }
    if (save) await persist('put',handle);
    if (valid(id)) await refresh();
  }
  const wake = () => { if (browser.document?.visibilityState !== 'hidden') refresh(); };
  async function start() {
    if (active) return;
    active = true;
    browser.addEventListener('focus',wake);
    browser.addEventListener('pageshow',wake);
    browser.document?.addEventListener('visibilitychange',wake);
    notify('idle','选择专用文件夹 Jarvis-Live 后，任务变化会自动显示。');
    const id = generation;
    try {
      const handle = await persist('get');
      if (handle && valid(id)) await watch(handle,id,false);
    } catch {
      if (valid(id)) { clear(); notify('paused','未能恢复监听，请重新连接 Jarvis-Live。'); }
    }
  }
  async function connect() {
    if (!active || !isActive()) return;
    if (current() && current().sourceRoot !== source) {
      notify('paused','当前使用其他索引，请先核对并切换到 Jarvis 索引。'); return;
    }
    clear();
    const id = generation;
    try {
      const handle = await browser.showDirectoryPicker({id:'zos-jarvis-live',mode:'read'});
      await watch(handle,id,true);
    } catch (error) {
      if (!valid(id)) return;
      clear();
      notify('paused',error.name === 'AbortError' ? '本次连接已取消。' : '请选择只包含脱敏索引的 Jarvis-Live 文件夹。');
    }
  }
  async function disconnect() {
    clear();
    try { await persist('delete'); notify('idle','已断开同步，保留上次数据。'); }
    catch { notify('paused','本页已停止监听，浏览器未能忘记授权。'); }
  }
  function stop() {
    active = false;
    clear();
    browser.removeEventListener('focus',wake);
    browser.removeEventListener('pageshow',wake);
    browser.document?.removeEventListener('visibilitychange',wake);
  }
  return {start,connect,disconnect,stop,refresh};
}
