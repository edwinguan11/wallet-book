/* ===== 荷包記 · sync.js — 裝置同步（GitHub 私有 Gist）=====
   一部裝置建立備份，另一部貼上同一組「權杖 + 備份 ID」即可互通。
   合併以 id + updatedAt 為準，刪除以 tombstone 傳播。 */
(function (global) {
  'use strict';

  const API = 'https://api.github.com';
  const FILE = 'wallet-book.json';
  let busy = false;
  let status = 'off';
  let lastErr = '';
  let timer = null;
  let lastPullAt = 0;

  function cfg() { return Store.get().settings; }
  function syncCfg() {
    if (!cfg().sync) cfg().sync = { token: '', gistId: '', auto: true };
    if (cfg().sync.auto === undefined) cfg().sync.auto = true;
    return cfg().sync;
  }
  function configured() { return !!(syncCfg().token && syncCfg().gistId); }
  function hasToken() { return !!syncCfg().token; }
  function code() { return syncCfg().gistId || ''; }

  function setStatus(s, msg) {
    status = s;
    if (msg !== undefined) lastErr = msg;
    if (global.UI && UI.updateSyncDot) UI.updateSyncDot(s);
  }

  function headers() {
    return {
      'Authorization': 'Bearer ' + syncCfg().token,
      'Accept': 'application/vnd.github+json',
      'Content-Type': 'application/json'
    };
  }

  function payload() {
    const db = Store.get();
    return JSON.stringify({
      app: 'wallet-book',
      version: 3,
      savedAt: Date.now(),
      data: db
    });
  }

  function parseBody(text) {
    const obj = JSON.parse(text);
    if (obj && obj.data && Array.isArray(obj.data.txns)) return obj.data;
    if (obj && Array.isArray(obj.txns)) return obj;
    return null;
  }

  /* 建立一個新的私有 Gist，並立即上傳目前資料 */
  async function createGist() {
    const t = syncCfg().token;
    if (!t) throw new Error('請先貼上 GitHub 權杖');
    const res = await fetch(API + '/gists', {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({
        description: '荷包記同步備份 ' + new Date().toISOString().slice(0, 10),
        public: false,
        files: { [FILE]: { content: payload() } }
      })
    });
    if (res.status === 401) throw new Error('權杖無效或已過期');
    if (!res.ok) throw new Error('建立備份失敗（HTTP ' + res.status + '）');
    const g = await res.json();
    syncCfg().gistId = g.id;
    syncCfg().lastSync = Date.now();
    Store.save({ silent: true });
    return g.id;
  }

  /* 上傳（覆寫 Gist 內的檔案） */
  async function push(opts) {
    opts = opts || {};
    if (!configured()) return { ok: false, msg: '尚未連接同步' };
    if (busy) return { ok: false, msg: '正在同步中' };
    if (!navigator.onLine) { setStatus('off'); return { ok: false, msg: '目前離線' }; }
    busy = true;
    setStatus('busy');
    try {
      const res = await fetch(API + '/gists/' + syncCfg().gistId, {
        method: 'PATCH',
        headers: headers(),
        body: JSON.stringify({ files: { [FILE]: { content: payload() } } })
      });
      if (res.status === 401) throw new Error('權杖無效或已過期');
      if (res.status === 404) throw new Error('找不到備份，可能已被刪除');
      if (!res.ok) throw new Error('上傳失敗（HTTP ' + res.status + '）');
      syncCfg().lastSync = Date.now();
      Store.save({ silent: true });
      busy = false;
      setStatus('ok');
      if (!opts.quiet) { UI.toast('已同步'); UI.render(); }
      return { ok: true, msg: '已同步' };
    } catch (e) {
      busy = false;
      setStatus('err', e.message);
      if (!opts.quiet) UI.toast('同步失敗：' + e.message, 3200);
      return { ok: false, msg: e.message };
    }
  }

  /* 下載並合併 */
  async function pull(opts) {
    opts = opts || {};
    if (!configured()) return { ok: false, msg: '尚未連接同步' };
    if (!navigator.onLine) return { ok: false, msg: '目前離線' };
    try {
      const res = await fetch(API + '/gists/' + syncCfg().gistId + '?t=' + Date.now(), {
        headers: headers(), cache: 'no-store'
      });
      if (res.status === 401) return { ok: false, msg: '權杖無效或已過期' };
      if (res.status === 404) return { ok: false, msg: '找不到備份' };
      if (!res.ok) return { ok: false, msg: '讀取失敗（HTTP ' + res.status + '）' };
      const g = await res.json();
      const file = g.files && g.files[FILE];
      let text = file && file.content;
      if (file && file.truncated && file.raw_url) {
        const raw = await fetch(file.raw_url, { headers: { 'Authorization': 'Bearer ' + syncCfg().token } });
        text = await raw.text();
      }
      if (!text) return { ok: true, empty: true };
      const remote = parseBody(text);
      if (!remote) return { ok: false, msg: '備份格式不正確' };
      const before = Store.get().txns.length;
      Store.replace(DBmerge.mergeData(Store.get(), remote));
      Store.save({ silent: true });
      lastPullAt = Date.now();
      setStatus('ok');
      const added = Math.max(0, Store.get().txns.length - before);
      if (!opts.quiet) { UI.toast(added ? '已取回 ' + added + ' 筆新記錄' : '已是最新'); UI.render(); }
      return { ok: true, added: added };
    } catch (e) {
      setStatus('err', e.message);
      return { ok: false, msg: e.message || '讀取失敗' };
    }
  }

  async function sync(opts) {
    opts = opts || {};
    const p = await pull({ quiet: true });
    if (!p.ok) { if (!opts.quiet) UI.toast('同步失敗：' + p.msg, 3200); return p; }
    return push(opts);
  }

  function schedule() {
    if (!configured() || !syncCfg().auto || !navigator.onLine) return;
    clearTimeout(timer);
    timer = setTimeout(function () { sync({ quiet: true }); }, 5000);
  }

  async function autoStart() {
    if (!configured() || !navigator.onLine) return;
    if (Date.now() - lastPullAt < 3 * 60e3) return;
    const r = await pull({ quiet: true });
    if (r.ok) { await push({ quiet: true }); setStatus('ok'); }
  }

  function saveConfig(token, gistId) {
    const c = syncCfg();
    if (token !== undefined) c.token = String(token || '').trim();
    if (gistId !== undefined) c.gistId = String(gistId || '').trim();
    c.auto = true;
    Store.save({ silent: true });
  }

  function unlink(keepToken) {
    const c = syncCfg();
    c.gistId = '';
    if (!keepToken) c.token = '';
    c.lastSync = 0;
    Store.save({ silent: true });
    setStatus('off');
  }

  function label() {
    const c = syncCfg();
    if (!c.token) return '未啟用';
    if (!c.gistId) return '已貼上權杖，尚未建立備份';
    if (status === 'err') return '同步失敗：' + lastErr;
    if (c.lastSync) {
      const d = new Date(c.lastSync);
      const p = function (n) { return String(n).padStart(2, '0'); };
      return '上次同步：' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }
    return '已連接，尚未同步';
  }

  /* 配對連結／QR：帶權杖與備份 ID */
  function pairURL() {
    const c = syncCfg();
    if (!c.token || !c.gistId) return '';
    const raw = JSON.stringify({ t: c.token, g: c.gistId });
    const b64 = btoa(unescape(encodeURIComponent(raw)));
    return location.origin + location.pathname + '#sync=' + encodeURIComponent(b64);
  }

  function applyPair(hash) {
    const m = String(hash || '').match(/sync=([^&]+)/);
    if (!m) return false;
    try {
      const obj = JSON.parse(decodeURIComponent(escape(atob(decodeURIComponent(m[1])))));
      if (!obj.t || !obj.g) return false;
      saveConfig(obj.t, obj.g);
      return true;
    } catch (e) { return false; }
  }

  global.Sync = {
    configured: configured,
    hasToken: hasToken,
    code: code,
    createGist: createGist,
    saveConfig: saveConfig,
    pairURL: pairURL,
    applyPair: applyPair,
    unlink: unlink,
    sync: sync,
    backup: push,
    restore: pull,
    pull: pull,
    push: push,
    schedule: schedule,
    autoStart: autoStart,
    label: label,
    statusText: label,
    get status() { return status; }
  };

  window.addEventListener('online', function () { if (configured()) sync({ quiet: true }); });
})(window);
