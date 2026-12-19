(function () {
  'use strict';

  const SUMMARY_URL = 'https://chart2plan-scalping.bass1135.workers.dev/api/public/summary';
  let deferredPrompt = null;
  let swReg = null;
  const $ = (id) => document.getElementById(id);

  function showTab(name) {
    ['overview', 'rules', 'notify'].forEach((t) => {
      const btn = $('tab-' + t);
      const panel = $('panel-' + t);
      if (btn) btn.setAttribute('aria-selected', t === name ? 'true' : 'false');
      if (panel) panel.hidden = t !== name;
    });
    if (name === 'notify') updatePwaStatus();
  }

  function fmtPrice(v) {
    return Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';
  }

  function fmtTime(ms) {
    if (!Number.isFinite(ms)) return '—';
    return new Date(ms).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', hour12: false }) + ' น.';
  }

  function renderSummary(data) {
    const errEl = $('summary-error');
    errEl.hidden = true;

    const q = data && data.quote;
    const qStatus = data?.quoteStatus || 'UNAVAILABLE';
    const qBadge = $('quote-badge');
    if (qStatus === 'LIVE') {
      qBadge.className = 'badge ok';
      qBadge.textContent = 'ราคาล่าสุด (LIVE)';
    } else if (qStatus === 'STALE') {
      qBadge.className = 'badge warn';
      qBadge.textContent = 'ราคาเก่า / ตลาดปิด (STALE)';
    } else {
      qBadge.className = 'badge';
      qBadge.textContent = 'ไม่มีราคาสด (UNAVAILABLE)';
    }

    $('val-bid').textContent = fmtPrice(q?.bid);
    $('val-ask').textContent = fmtPrice(q?.ask);
    $('val-quote-time').textContent = fmtTime(q?.timestampMs);

    const p = data && data.plan;
    const pStatus = data?.planStatus || 'NO_PLAN';
    const pBadge = $('plan-badge');
    if (pStatus === 'OK') {
      pBadge.className = 'badge ok';
      pBadge.textContent = 'มีแผนล่าสุด';
    } else if (pStatus === 'UNAVAILABLE') {
      pBadge.className = 'badge';
      pBadge.textContent = 'เชื่อมต่อหลังบ้านไม่ได้';
    } else {
      pBadge.className = 'badge warn';
      pBadge.textContent = pStatus === 'SKIP' ? 'ไม่มีแผน (SKIP)' : 'ไม่มีแผนล่าสุด';
    }

    $('val-side').textContent = p?.side || '—';
    $('val-status').textContent = p?.status || pStatus || '—';
    $('val-entry').textContent = fmtPrice(p?.entry);
    $('val-sl').textContent = fmtPrice(p?.sl);
    $('val-tp').textContent = fmtPrice(p?.tp);
    $('val-round-time').textContent = 'เวลารอบ: ' + (p?.roundTime || '—');
  }

  async function loadSummary() {
    const errEl = $('summary-error');
    try {
      const res = await fetch(SUMMARY_URL, { method: 'GET', cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      renderSummary(data);
    } catch (err) {
      errEl.textContent = 'โหลดข้อมูลไม่สำเร็จ: ' + err.message;
      errEl.hidden = false;
      $('quote-badge').className = 'badge';
      $('quote-badge').textContent = 'เชื่อมต่อไม่สำเร็จ';
      $('plan-badge').className = 'badge';
      $('plan-badge').textContent = 'เชื่อมต่อไม่สำเร็จ';
    }
  }

  function updatePwaStatus() {
    if ($('sw-status')) $('sw-status').textContent = swReg ? 'พร้อมใช้งาน (/scalping/)' : 'ยังไม่ลงทะเบียน';
    if ($('notif-perm')) {
      const p = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
      $('notif-perm').textContent = p === 'granted' ? 'อนุญาตแล้ว' : p === 'denied' ? 'ถูกปิดกั้น' : 'ยังไม่ได้ขอสิทธิ์';
    }
  }

  function init() {
    ['overview', 'rules', 'notify'].forEach((t) => {
      const btn = $('tab-' + t);
      if (btn) btn.addEventListener('click', () => showTab(t));
    });
    if ($('btn-refresh')) $('btn-refresh').addEventListener('click', loadSummary);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').then((reg) => {
        swReg = reg;
        updatePwaStatus();
      }).catch(() => updatePwaStatus());
    }
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e;
      if ($('btn-install')) $('btn-install').hidden = false;
    });
    if ($('btn-install')) {
      $('btn-install').addEventListener('click', async () => {
        if (!deferredPrompt) return;
        deferredPrompt.prompt();
        await deferredPrompt.userChoice.catch(() => {});
        deferredPrompt = null;
        $('btn-install').hidden = true;
      });
    }
    if ($('btn-local-notif')) {
      $('btn-local-notif').addEventListener('click', async () => {
        const out = $('local-output');
        if (typeof Notification === 'undefined') { out.textContent = 'เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือน'; return; }
        const perm = await Notification.requestPermission();
        updatePwaStatus();
        if (perm === 'granted' && swReg) {
          await swReg.showNotification('Chart2Plan Scalping', { body: 'ทดสอบแจ้งเตือนในเครื่องสำเร็จ', icon: './icon.svg' });
          out.textContent = 'ส่งแจ้งเตือนในเครื่องสำเร็จแล้ว';
        } else {
          out.textContent = 'สิทธิ์แจ้งเตือน: ' + perm;
        }
      });
    }

    const params = new URLSearchParams(window.location.search);
    showTab(params.get('tab') === 'notify' ? 'notify' : 'overview');
    loadSummary();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
