/* ===== 記賬本 · boot.js — 啟動 ===== */
(function (global) {
  'use strict';

  let pinBuf = '';

  UI.updateSyncDot = function (st) {
    const dot = document.getElementById('syncDot');
    if (!dot) return;
    dot.className = 'sync-dot' + (st === 'ok' ? ' on' : st === 'err' ? ' err' : st === 'busy' ? ' busy' : '');
  };

  function buildShell() {
    const tabs = [
      { id: 'add', label: '記賬', icon: '✏️' },
      { id: 'list', label: '記錄', icon: '📋' },
      { id: 'stats', label: '圖表', icon: '📊' },
      { id: 'settle', label: '結算', icon: '🧮' },
      { id: 'setting', label: '設定', icon: '⚙️' }
    ];
    const nav = document.getElementById('tabbar');
    nav.innerHTML = tabs.map(function (t) {
      return '<button data-tab="' + t.id + '"><span class="ti">' + t.icon + '</span>' + t.label + '</button>';
    }).join('');
    nav.querySelectorAll('button').forEach(function (b) {
      b.onclick = function () { UI.go(b.dataset.tab); };
    });

    document.getElementById('themeBtnTop').onclick = UI.toggleTheme;
    document.getElementById('syncBtnTop').onclick = function () {
      if (!Sync.configured()) {
        UI.go('setting');
        setTimeout(function () { if (UI.syncHub) UI.syncHub(); }, 140);
        return;
      }
      Sync.sync();
    };
  }

  /* ---------- 密碼鎖 ---------- */
  function showLock(onOk) {
    const el = document.getElementById('lock');
    el.classList.remove('hidden');
    pinBuf = '';
    const dots = el.querySelector('.dots');
    const draw = function () {
      dots.innerHTML = [0, 1, 2, 3].map(function (i) {
        return '<i class="' + (i < pinBuf.length ? 'f' : '') + '"></i>';
      }).join('');
    };
    draw();
    const kp = el.querySelector('.kp');
    kp.innerHTML = '';
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].forEach(function (k) {
      const b = document.createElement('button');
      b.textContent = k;
      if (!k) b.style.visibility = 'hidden';
      b.onclick = function () {
        if (k === '⌫') pinBuf = pinBuf.slice(0, -1);
        else if (k) {
          if (pinBuf.length < 4) pinBuf += k;
          if (pinBuf.length === 4) {
            if (pinBuf === Store.get().settings.pin) {
              el.classList.add('hidden');
              onOk && onOk();
              return;
            } else {
              pinBuf = '';
              el.querySelector('.lg').style.transform = 'translateX(-6px)';
              setTimeout(function () { el.querySelector('.lg').style.transform = ''; }, 160);
              if (navigator.vibrate) navigator.vibrate([25, 40, 25]);
            }
          }
        }
        draw();
      };
      kp.appendChild(b);
    });
  }

  /* ---------- 以一鍵連結／ QR 碼套用同步碼 ---------- */
  function applyHashPair() {
    const h = location.hash || '';
    const m = h.match(/pair=([A-Za-z0-9_-]{10,64})/);
    if (!m) return false;
    const db = Store.get();
    if (!db.settings.cloud) db.settings.cloud = { code: '', lastSync: 0, auto: true };
    db.settings.cloud.code = m[1];
    db.settings.cloud.auto = true;
    db.settingsUpdatedAt = U.nowMs();
    Store.save({ silent: true });
    history.replaceState(null, '', location.pathname + location.search);
    return true;
  }

  /* ---------- 啟動 ---------- */
  function boot() {
    Store.load();
    const hashApplied = applyHashPair();
    UI.applyTheme(Store.get().settings.theme);
    UI.state.month = U.thisMonth();
    buildShell();

    const start = function () {
      UI.render();
      UI.updateSyncDot(Sync.configured() ? (Sync.status === 'ok' ? 'ok' : '') : 'off');
      if (hashApplied) {
        UI.toast('已套用同步碼，正在合併資料…', 2400);
        setTimeout(function () {
          Sync.connect(Store.get().settings.cloud.code).then(function (r) {
            UI.render();
            UI.toast(r.ok ? '已連接，兩部裝置同步完成' : ('同步失敗：' + r.msg), 3000);
          });
        }, 500);
      } else if (Sync.configured()) {
        setTimeout(function () { Sync.autoStart(); }, 1200);
      }
      if (global.Rates) Rates.auto();
      try {
        const n = Data.runRecurring();
        if (n > 0) { UI.toast('已自動記錄 ' + n + ' 筆週期性支出', 3000); UI.render(); }
      } catch (e) {}
      if (global.Backup) Backup.auto();
      // 桌面小工具的暫存記錄
      try {
        if (window.AndroidBridge && AndroidBridge.takeQuick) {
          const raw = AndroidBridge.takeQuick();
          const list = JSON.parse(raw || '[]');
          if (list && list.length) {
            let n = 0;
            list.forEach(function (q) {
              if (!q || !(q.a > 0)) return;
              Data.addTxn({
                type: 'expense', amount: q.a, hkd: q.a,
                date: (function (ts) {
                  const d = new Date(ts || Date.now());
                  const p2 = function (x) { return String(x).padStart(2, '0'); };
                  return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
                })(q.t),
                categoryId: q.c || 'c_food', walletId: q.w || 'w_octopus',
                note: q.l || '小工具記賬'
              });
              n++;
            });
            if (n) { UI.render(); UI.toast('已匯入 ' + n + ' 筆小工具記錄', 3000); }
          }
          if (typeof AndroidBridge.setWidgetPresets === 'function') {
            const st = Store.get().settings;
            AndroidBridge.setWidgetPresets(JSON.stringify(Array.isArray(st.widgetPresets) ? st.widgetPresets : []));
          }
        }
      } catch (e) {}
      if (!Store.get().settings.onboarded) {
        setTimeout(showWelcome, 700);
      }
    };

    if (Store.get().settings.pin) showLock(start);
    else start();

    // Service worker
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    }

    // 回到前景時自動同步
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && Sync.configured()) Sync.sync({ quiet: true });
    });

    // 避免 iOS 雙擊放大
    let lastTouch = 0;
    document.addEventListener('touchend', function (e) {
      const now = Date.now();
      if (now - lastTouch <= 300) e.preventDefault();
      lastTouch = now;
    }, { passive: false });
  }

  function showWelcome() {
    const html = '<h3>歡迎使用荷包記</h3>' +
      '<div class="help">' +
      '<b>三個步驟開始記賬：</b><br>' +
      '1. 輸入金額<br>' +
      '2. 選擇分類與付款的錢包（八達通、PayMe、AlipayHK 等）<br>' +
      '3. 按「記一筆」<br><br>' +
      '<b>幾個重要觀念：</b><br>' +
      '· 八達通「增值」請記為轉賬，不要記成支出，否則會重複計算。<br>' +
      '· 信用卡簽賬時記錄支出，找卡數時記轉賬。<br>' +
      '· 在「結算 → 朋友分賬」可以處理聚餐、旅行的 AA 分賬。<br><br>' +
      '想手機與 iPad 共用同一份資料，請到「設定 → 裝置同步」建立同步碼。' +
      '</div><div class="sheet-actions"><button class="btn primary" id="okGo">開始使用</button></div>';
    UI.sheet(html, function (root) {
      root.querySelector('#okGo').onclick = function () {
        Store.get().settings.onboarded = true;
        Store.get().settingsUpdatedAt = U.nowMs();
        Store.save({ silent: true });
        UI.closeSheet();
      };
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
