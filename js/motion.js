/* ===== 荷包記 · motion.js — 觸感、過場、細節動畫 ===== */
(function (global) {
  'use strict';

  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const M = {};

  M.haptic = function (p) {
    try { if (navigator.vibrate && !reduce) navigator.vibrate(p || 7); } catch (e) {}
  };

  /* ---------- 按壓水波 ---------- */
  document.addEventListener('pointerdown', function (e) {
    if (reduce) return;
    const t = e.target.closest('.btn, .key, .chip, .tabbar button, .textrow, .txn, .wrow, .seg button');
    if (!t || t.dataset.noRipple) return;
    const r = t.getBoundingClientRect();
    if (!r.width) return;
    const size = Math.max(r.width, r.height) * 1.6;
    const sp = document.createElement('span');
    sp.className = 'm-ripple';
    sp.style.width = sp.style.height = size + 'px';
    sp.style.left = (e.clientX - r.left - size / 2) + 'px';
    sp.style.top = (e.clientY - r.top - size / 2) + 'px';
    t.appendChild(sp);
    setTimeout(function () { sp.remove(); }, 560);
    if (t.classList.contains('key') || t.classList.contains('btn')) M.haptic(6);
  }, { passive: true });

  /* ---------- 記賬成功：打勾動畫 ---------- */
  M.success = function (label) {
    if (reduce) return;
    const el = document.createElement('div');
    el.className = 'm-success';
    el.innerHTML =
      '<svg viewBox="0 0 52 52" aria-hidden="true">' +
      '<circle class="c" cx="26" cy="26" r="22"/>' +
      '<path class="k" d="M15.5 26.5l7.2 7.2L37 18.5"/>' +
      '</svg><b>' + (label || '已記錄') + '</b>';
    document.body.appendChild(el);
    M.haptic([9, 38, 16]);
    setTimeout(function () { el.classList.add('out'); }, 880);
    setTimeout(function () { el.remove(); }, 1240);
  };

  /* ---------- 彈層可下拉關閉 ---------- */
  document.addEventListener('touchstart', function (e) {
    const grab = e.target.closest('.sheet .grab');
    if (!grab) return;
    const sheet = grab.closest('.sheet');
    if (!sheet) return;
    let startY = e.touches[0].clientY, dy = 0, active = true;
    const mask = sheet.parentElement;
    const move = function (ev) {
      if (!active) return;
      dy = Math.max(0, ev.touches[0].clientY - startY);
      sheet.style.transform = 'translateY(' + dy + 'px)';
      sheet.style.transition = 'none';
      if (mask) mask.style.opacity = String(Math.max(0.25, 1 - dy / 320));
    };
    const end = function () {
      active = false;
      document.removeEventListener('touchmove', move);
      document.removeEventListener('touchend', end);
      sheet.style.transition = '';
      if (dy > 90) {
        sheet.style.transform = 'translateY(110%)';
        if (mask) mask.style.opacity = '0';
        M.haptic(8);
        setTimeout(function () { if (window.UI) UI.closeSheet(); }, 180);
      } else {
        sheet.style.transform = '';
        if (mask) mask.style.opacity = '';
      }
    };
    document.addEventListener('touchmove', move, { passive: true });
    document.addEventListener('touchend', end);
  }, { passive: true });

  /* ---------- 每次重繪：逐項延遲 + 圖表入場 ---------- */
  M.decorate = function (root) {
    if (!root) return;
    const items = root.querySelectorAll('.card, .txn, .stat, .wrow, .textrow, .empty');
    for (let i = 0; i < items.length && i < 10; i++) {
      items[i].style.setProperty('--i', String(i));
    }
    const svgs = root.querySelectorAll('svg');
    for (let j = 0; j < svgs.length; j++) {
      if (!svgs[j].closest('.m-success') && !svgs[j].closest('.qrbox')) svgs[j].classList.add('m-chart-in');
    }
  };

  if (global.UI && UI.render) {
    const orig = UI.render;
    UI.render = function () {
      orig.apply(UI, arguments);
      M.decorate(document.getElementById('view'));
    };
    M.decorate(document.getElementById('view'));
  }

  /* ---------- 捲動時的頂欄陰影 ---------- */
  let lastY = 0;
  window.addEventListener('scroll', function () {
    const y = window.scrollY;
    if ((y > 6) !== (lastY > 6)) document.body.classList.toggle('is-scrolled', y > 6);
    lastY = y;
  }, { passive: true });

  global.Motion = M;
})(window);
