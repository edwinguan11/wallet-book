/* ===== 荷包記 · sync.js — 裝置同步（同步碼，免登入）=====
   雲端只存一份加密前的 JSON，以隨機「同步碼」作鑰匙；
   兩部裝置輸入同一組碼即可互通。合併以 id + updatedAt 為準。 */
(function (global) {
  'use strict';

  const ROOT = 'https://kvdb.io/';
  const DATA_KEY = 'ledger';
  let busy = false;
  let status = 'off';
  let lastErr = '';
  let timer = null;
  let lastPullAt = 0;

  function cfg() { return Store.get().settings; }
  function cloud() {
    if (!cfg().cloud) cfg().cloud = { code: '', lastSync: 0, auto: true };
    if (cfg().cloud.auto === undefined) cfg().cloud.auto = true;
    return cfg().cloud;
  }
  function configured() { return !!cloud().code; }
  function code() { return cloud().code; }

  function setStatus(s, msg) {
    status = s;
    if (msg !== undefined) lastErr = msg;
    if (global.UI && UI.updateSyncDot) UI.updateSyncDot(s);
  }

  function url() { return ROOT + encodeURIComponent(cloud().code) + '/' + DATA_KEY; }

  /* 建立一組新的同步碼（伺服器產生） */
  async function createCode() {
    const res = await fetch(ROOT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'email=wallet-book@example.com'
    });
    if (!res.ok) throw new Error('建立同步碼失敗（HTTP ' + res.status + '）');
    const id = (await res.text()).trim();
    if (!/^[A-Za-z0-9_-]{10,64}$/.test(id)) throw new Error('伺服器回應不正確');
    const c = cloud();
    c.code = id;
    c.lastSync = 0;
    Store.save({ silent: true });
    return id;
  }

  /* 上傳（覆寫雲端） */
  async function push(opts) {
    opts = opts || {};
    if (!configured()) return { ok: false, msg: '尚未建立同步碼' };
    if (busy) return { ok: false, msg: '正在同步中' };
    if (!navigator.onLine) { setStatus('off'); return { ok: false, msg: '目前離線' }; }
    busy = true;
    setStatus('busy');
    try {
      const payload = Store.get();
      const res = await fetch(url(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!res.ok) throw new Error('上傳失敗（HTTP ' + res.status + '）');
      cloud().lastSync = Date.now();
      Store.save({ silent: true });
      busy = false;
      setStatus('ok');
      if (!opts.quiet) { UI.toast('已同步到雲端'); UI.render(); }
      return { ok: true, msg: '已同步' };
    } catch (e) {
      busy = false;
      setStatus('err', e.message);
      if (!opts.quiet) UI.toast('同步失敗：' + e.message, 3000);
      return { ok: false, msg: e.message };
    }
  }

  /* 下載並合併（雲端沒有資料時視為成功） */
  async function pull(opts) {
    opts = opts || {};
    if (!configured()) return { ok: false, msg: '尚未建立同步碼' };
    if (!navigator.onLine) return { ok: false, msg: '目前離線' };
    try {
      const res = await fetch(url() + '?t=' + Date.now(), { cache: 'no-store' });
      if (res.status === 404 || res.status === 204) { lastPullAt = Date.now(); return { ok: true, empty: true, msg: '雲端尚未有資料' }; }
      if (!res.ok) return { ok: false, msg: '讀取失敗（HTTP ' + res.status + '）' };
      const text = await res.text();
      if (!text || text === 'null' || text === '') { lastPullAt = Date.now(); return { ok: true, empty: true }; }
      const obj = JSON.parse(text);
      if (!obj || !Array.isArray(obj.txns)) return { ok: false, msg: '雲端資料格式不正確' };
      const before = Store.get().txns.length;
      Store.replace(DBmerge.mergeData(Store.get(), obj));
      Store.save({ silent: true });
      lastPullAt = Date.now();
      setStatus('ok');
      if (!opts.quiet) {
        const added = Math.max(0, Store.get().txns.length - before);
        UI.toast(added ? '已取回 ' + added + ' 筆新記錄' : '已是最新');
        UI.render();
      }
      return { ok: true, added: Math.max(0, Store.get().txns.length - before) };
    } catch (e) {
      setStatus('err', e.message);
      return { ok: false, msg: e.message || '讀取失敗' };
    }
  }

  /* 立即雙向同步：先合併雲端，再把本地推上去 */
  async function sync(opts) {
    opts = opts || {};
    const p = await pull({ quiet: true });
    if (!p.ok) { if (!opts.quiet) UI.toast('同步失敗：' + p.msg, 3000); return p; }
    const q = await push({ quiet: true });
    if (q.ok && !opts.quiet) { UI.toast('已同步'); UI.render(); }
    return q;
  }

  /* 用別部裝置的碼連接：拉一次、推一次 */
  async function connect(newCode) {
    const c = String(newCode || '').trim();
    if (!c) return { ok: false, msg: '請輸入同步碼' };
    const parsed = parseCode(c);
    if (!parsed) return { ok: false, msg: '同步碼格式不正確' };
    cloud().code = parsed;
    Store.save({ silent: true });
    const p = await pull({ quiet: true });
    if (!p.ok) return p;
    const q = await push({ quiet: true });
    return q;
  }

  /* 從貼上的連結或文字抽出同步碼 */
  function parseCode(input) {
    let s = String(input || '').trim();
    const m = s.match(/[?&#]pair=([A-Za-z0-9_-]{10,64})/);
    if (m) return m[1];
    s = s.replace(/\s+/g, '');
    return /^[A-Za-z0-9_-]{10,64}$/.test(s) ? s : '';
  }

  function unlink() {
    const c = cloud();
    c.code = '';
    c.lastSync = 0;
    Store.save({ silent: true });
    setStatus('off');
  }

  function schedule() {
    if (!configured() || !cfg().cloud.auto || !navigator.onLine) return;
    clearTimeout(timer);
    timer = setTimeout(function () { sync({ quiet: true }); }, 5000);
  }

  function label() {
    const c = cloud();
    if (!c.code) return '未啟用';
    if (status === 'err') return '同步失敗：' + lastErr;
    if (c.lastSync) {
      const d = new Date(c.lastSync);
      const p = function (n) { return String(n).padStart(2, '0'); };
      return '上次同步：' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }
    return '已建立同步碼，尚未上傳';
  }

  /* 啟動時自動合併一次（每 5 分鐘最多一次） */
  async function autoStart() {
    if (!configured() || !navigator.onLine) return;
    if (Date.now() - lastPullAt < 5 * 60e3) return;
    const r = await pull({ quiet: true });
    if (r.ok) {
      const q = await push({ quiet: true });
      if (q.ok) setStatus('ok');
    }
  }

  global.Sync = {
    configured: configured,
    code: code,
    createCode: createCode,
    connect: connect,
    parseCode: parseCode,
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
