(function () {
  'use strict';

  const WORKER_URL = 'https://chart2plan-scalping.bass1135.workers.dev';
  const SESSION_KEY = 'c2p_scalping_token';
  const READ_ONLY_METHODS = new Set([
    'getScalpingHistory',
    'getScalpingRound',
    'getScalpingAiSettings',
    'getScalpingTotalCost'
  ]);

  let currentToken = '';
  let deferredPrompt = null;
  let swReg = null;

  const $ = (id) => document.getElementById(id);

  function getStoredToken() {
    try { return sessionStorage.getItem(SESSION_KEY) || ''; } catch (_) { return ''; }
  }
  function setStoredToken(token) {
    currentToken = token || '';
    try {
      if (token) sessionStorage.setItem(SESSION_KEY, token);
      else sessionStorage.removeItem(SESSION_KEY);
    } catch (_) {}
  }

  function showTab(name) {
    const loggedIn = Boolean(currentToken);
    const tabs = ['overview', 'history', 'rules', 'notify'];
    for (const t of tabs) {
      const btn = $('tab-' + t);
      if (btn) btn.setAttribute('aria-selected', t === name ? 'true' : 'false');
    }
    const loginView = $('login-view');
    const logoutBtn = $('btn-logout');
    if (logoutBtn) logoutBtn.hidden = !loggedIn;

    if (name === 'notify') {
      if (loginView) loginView.hidden = true;
      $('panel-overview').hidden = true;
      $('panel-history').hidden = true;
      $('panel-rules').hidden = true;
      $('panel-notify').hidden = false;
      updatePwaStatus();
      return;
    }

    if (!loggedIn) {
      if (loginView) loginView.hidden = false;
      $('panel-overview').hidden = true;
      $('panel-history').hidden = true;
      $('panel-rules').hidden = true;
      $('panel-notify').hidden = true;
      return;
    }

    if (loginView) loginView.hidden = true;
    $('panel-overview').hidden = name !== 'overview';
    $('panel-history').hidden = name !== 'history';
    $('panel-rules').hidden = name !== 'rules';
    $('panel-notify').hidden = true;
  }

  async function rpc(name, args) {
    if (!READ_ONLY_METHODS.has(name)) {
      throw new Error('Blocked non-read-only RPC: ' + name);
    }
    const res = await fetch(WORKER_URL + '/api/rpc', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + currentToken
      },
      body: JSON.stringify({ name, args: args || [] })
    });
    if (res.status === 401) {
      setStoredToken('');
      showTab('overview');
      const err = $('login-error');
      if (err) {
        err.textContent = 'เซสชันหมดอายุหรือไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่';
        err.hidden = false;
      }
      throw new Error('UNAUTHORIZED');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
    return data;
  }

  function escapeHtml(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderKv(container, pairs) {
    container.innerHTML = '<div class="kv-list">' +
      pairs.map(([k, v]) => `<div class="kv-row"><span class="kv-key">${escapeHtml(k)}</span><span class="kv-val">${escapeHtml(v)}</span></div>`).join('') +
      '</div>';
  }

  function renderRoundDetail(round) {
    const el = $('latest-round');
    if (!round || typeof round !== 'object') {
      el.textContent = 'ยังไม่มีข้อมูลรอบที่เลือก';
      return;
    }
    const plan = round.plan || round.facts?.plan || null;
    const ai = round.ai || round.facts?.ai || null;
    const pairs = [
      ['แถว (Round)', round.row ?? '—'],
      ['เวลา', round.timeText || round.timestamp || '—'],
      ['สถานะ', round.status || round.facts?.status || '—'],
      ['ฝั่งแผน', plan?.type || plan?.side || '—'],
      ['Entry / SL / TP', plan ? `${plan.entry ?? '—'} / ${plan.sl ?? '—'} / ${plan.tp ?? '—'}` : '—'],
      ['Net RR', Number.isFinite(plan?.netRR) ? plan.netRR.toFixed(2) : '—'],
      ['โมเดล AI', ai?.reportedModel || ai?.model || '—'],
      ['สถานะ AI', ai?.status || '—'],
      ['สรุป / เหตุผล', ai?.summary || round.reason || round.facts?.reason || '—']
    ];
    renderKv(el, pairs);
  }

  function renderHistory(historyData) {
    const tbody = $('history-body');
    const items = Array.isArray(historyData?.rows)
      ? historyData.rows
      : Array.isArray(historyData?.items)
        ? historyData.items
        : Array.isArray(historyData)
          ? historyData
          : [];
    $('stat-rounds').textContent = String(items.length);
    if (!items.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="muted">ยังไม่มีประวัติรอบจากหลังบ้าน</td></tr>';
      return [];
    }
    tbody.innerHTML = items.map((r) => {
      const row = r.row ?? '';
      const time = r.timeText || r.at || r.timestamp || '—';
      const status = r.status || '—';
      const side = r.side || r.type || '—';
      const ai = r.aiStatus || r.ai?.status || '—';
      const outcome = r.outcome || r.trackingStatus || '—';
      return `<tr class="row-click" data-row="${escapeHtml(row)}">
        <td>${escapeHtml(row)}</td>
        <td>${escapeHtml(time)}</td>
        <td>${escapeHtml(status)}</td>
        <td>${escapeHtml(side)}</td>
        <td>${escapeHtml(ai)}</td>
        <td>${escapeHtml(outcome)}</td>
      </tr>`;
    }).join('');
    tbody.querySelectorAll('tr[data-row]').forEach((tr) => {
      tr.addEventListener('click', async () => {
        const rowNum = Number(tr.getAttribute('data-row'));
        if (!Number.isFinite(rowNum)) return;
        showTab('overview');
        $('status-msg').textContent = `กำลังโหลดรายละเอียดรอบ ${rowNum}...`;
        try {
          const detail = await rpc('getScalpingRound', [rowNum]);
          renderRoundDetail(detail);
          $('status-msg').textContent = `แสดงรอบ ${rowNum} (ข้อมูลจริงจาก Worker v23)`;
        } catch (err) {
          if (err.message !== 'UNAUTHORIZED') {
            $('status-msg').textContent = 'โหลดรายละเอียดไม่สำเร็จ: ' + err.message;
          }
        }
      });
    });
    return items;
  }

  async function loadDashboard() {
    if (!currentToken) return;
    $('status-msg').textContent = 'กำลังดึงข้อมูลจริงแบบอ่านอย่างเดียว...';
    const [aiRes, costRes, histRes] = await Promise.allSettled([
      rpc('getScalpingAiSettings', []),
      rpc('getScalpingTotalCost', []),
      rpc('getScalpingHistory', [])
    ]);

    if (aiRes.status === 'fulfilled') {
      const ai = aiRes.value || {};
      $('stat-model').textContent = ai.model || '—';
    }
    if (costRes.status === 'fulfilled') {
      const c = costRes.value || {};
      const usd = Number.isFinite(c.usd) ? c.usd : Number.isFinite(c.totalUsd) ? c.totalUsd : null;
      $('stat-cost').textContent = usd !== null ? '$' + usd.toFixed(4) : '—';
    }
    if (histRes.status === 'fulfilled') {
      const items = renderHistory(histRes.value);
      const firstRow = items[0]?.row;
      if (Number.isFinite(Number(firstRow))) {
        try {
          const detail = await rpc('getScalpingRound', [Number(firstRow)]);
          renderRoundDetail(detail);
        } catch (_) {}
      }
      $('status-msg').textContent = 'อัปเดตล่าสุด ' + new Date().toLocaleTimeString('th-TH') + ' (อ่านอย่างเดียว)';
    } else if (histRes.reason?.message !== 'UNAUTHORIZED') {
      $('status-msg').textContent = 'โหลดประวัติไม่สำเร็จ: ' + (histRes.reason?.message || 'Unknown error');
    }
  }

  function updatePwaStatus() {
    if ($('sw-status')) {
      $('sw-status').textContent = swReg ? 'พร้อมใช้งาน (/scalping/)' : 'ยังไม่ลงทะเบียน';
    }
    if ($('notif-perm')) {
      const p = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
      $('notif-perm').textContent = p === 'granted' ? 'อนุญาตแล้ว' : p === 'denied' ? 'ถูกปิดกั้น' : 'ยังไม่ได้ขอสิทธิ์';
    }
  }

  async function init() {
    currentToken = getStoredToken();

    ['overview', 'history', 'rules', 'notify'].forEach((name) => {
      const btn = $('tab-' + name);
      if (btn) btn.addEventListener('click', () => showTab(name));
    });
    const loginNotifyBtn = $('btn-login-notify');
    if (loginNotifyBtn) loginNotifyBtn.addEventListener('click', () => showTab('notify'));

    const logoutBtn = $('btn-logout');
    if (logoutBtn) logoutBtn.addEventListener('click', () => {
      setStoredToken('');
      showTab('overview');
    });

    const refreshBtn = $('btn-refresh');
    if (refreshBtn) refreshBtn.addEventListener('click', loadDashboard);
    const refreshHistBtn = $('btn-refresh-history');
    if (refreshHistBtn) refreshHistBtn.addEventListener('click', loadDashboard);

    const form = $('login-form');
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const code = ($('login-code').value || '').trim();
        const err = $('login-error');
        err.hidden = true;
        if (!code) return;
        $('btn-login').disabled = true;
        try {
          const res = await fetch(WORKER_URL + '/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.token) {
            err.textContent = data.error || 'รหัสเข้าแอปไม่ถูกต้อง';
            err.hidden = false;
            return;
          }
          setStoredToken(data.token);
          $('login-code').value = '';
          showTab('overview');
          await loadDashboard();
        } catch (ex) {
          err.textContent = 'เชื่อมต่อ Worker ไม่สำเร็จ: ' + ex.message;
          err.hidden = false;
        } finally {
          $('btn-login').disabled = false;
        }
      });
    }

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
        if (typeof Notification === 'undefined') {
          out.textContent = 'เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือน';
          return;
        }
        const perm = await Notification.requestPermission();
        updatePwaStatus();
        if (perm === 'granted' && swReg) {
          await swReg.showNotification('Chart2Plan Scalping', {
            body: 'ทดสอบแจ้งเตือนในเครื่องสำเร็จ',
            icon: './icon.svg'
          });
          out.textContent = 'ส่งแจ้งเตือนในเครื่องสำเร็จแล้ว';
        } else {
          out.textContent = 'สิทธิ์แจ้งเตือน: ' + perm;
        }
      });
    }

    const params = new URLSearchParams(window.location.search);
    if (params.get('tab') === 'notify') showTab('notify');
    else showTab('overview');

    if (currentToken) {
      loadDashboard().catch(() => {});
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
