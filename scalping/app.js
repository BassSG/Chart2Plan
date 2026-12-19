(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.C2PScalpingApp = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DASHBOARD_URL = 'https://script.google.com/macros/s/AKfycbxOGoyqG0_XNeTYUqnnX27GqiITRPYQWVI_ULDVsh18RD6TkB6wSzaO3uzA2bJ2RMkhcg/exec';
  const PUSH_TEST_ID_RE = /^test-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  const PUSH_PATH_RE = /^\/(fcm\/send|wp)\/[\w:%.-]+$/;
  const P256DH_RE = /^[\w-]{87}$/;
  const AUTH_RE = /^[\w-]{22}$/;
  const TEST_STAGES = ['browser', 'browser_blocked', 'android', 'android_blocked', 'android_error'];

  function validateSubscriptionContract(data) {
    if (!data || typeof data.endpoint !== 'string' || data.endpoint.length > 500) {
      return { ok: false, error: 'endpoint ต้องเป็นข้อความยาวไม่เกิน 500 ตัวอักษร' };
    }
    let target;
    try {
      target = new URL(data.endpoint);
    } catch (_) {
      return { ok: false, error: 'รูปแบบ endpoint ไม่ถูกต้อง' };
    }
    if (
      target.origin !== 'https://fcm.googleapis.com' ||
      target.username ||
      target.password ||
      !PUSH_PATH_RE.test(target.pathname) ||
      target.search ||
      target.hash
    ) {
      return { ok: false, error: 'endpoint ต้องเป็น https://fcm.googleapis.com/(fcm/send|wp)/... ตามสัญญา Worker v22' };
    }
    const keys = data.keys || {};
    if (typeof keys.p256dh !== 'string' || !P256DH_RE.test(keys.p256dh)) {
      return { ok: false, error: 'keys.p256dh ต้องเป็น base64url ยาว 87 ตัวอักษร' };
    }
    if (typeof keys.auth !== 'string' || !AUTH_RE.test(keys.auth)) {
      return { ok: false, error: 'keys.auth ต้องเป็น base64url ยาว 22 ตัวอักษร' };
    }
    return { ok: true, endpoint: target.href };
  }

  function createMockUuid() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return '00000000-0000-4000-8000-000000000001';
  }

  function createMockPushClient(options = {}) {
    const loggedIn = options.loggedIn !== false;
    const sameOrigin = options.sameOrigin !== false;
    const nowFn = options.now || (() => Date.now());
    const receipts = new Map();

    async function postPushTest(payload) {
      if (!sameOrigin) {
        return { status: 403, body: { error: 'Origin not allowed (Cross-origin จาก GitHub Pages ไป Worker v22 ถูกปฏิเสธตามนโยบาย Same-Origin)' } };
      }
      if (!loggedIn) {
        return { status: 401, body: { error: 'กรุณาเข้าสู่ระบบ (ต้องมี cookie __Host-c2p แบบ SameSite=Strict)' } };
      }
      const check = validateSubscriptionContract(payload);
      if (!check.ok) {
        return { status: 400, body: { error: check.error } };
      }
      const id = typeof payload.testId === 'string' && PUSH_TEST_ID_RE.test(payload.testId)
        ? payload.testId
        : 'test-' + createMockUuid();
      const deadline = Math.floor(nowFn() / 1000) + 180;
      const receipt = payload.expectAndroid === true
        ? id + '.' + deadline + '.' + '0'.repeat(64)
        : undefined;
      if (receipt) {
        receipts.set(receipt, {
          browser: true,
          mockOnly: true,
          expiresAtMs: deadline * 1000
        });
      }
      return {
        status: 200,
        body: {
          ok: true,
          mock: true,
          id,
          receipt
        }
      };
    }

    async function postPushTestStatus(payload) {
      if (!sameOrigin) {
        return { status: 403, body: { error: 'Origin not allowed' } };
      }
      if (!loggedIn) {
        return { status: 401, body: { error: 'กรุณาเข้าสู่ระบบ' } };
      }
      const receipt = payload && payload.receipt;
      const entry = typeof receipt === 'string' ? receipts.get(receipt) : null;
      if (!entry || entry.expiresAtMs <= nowFn()) {
        return { status: 400, body: { error: 'ข้อความทดสอบหมดเวลา' } };
      }
      return {
        status: 200,
        body: {
          browser: true,
          mock: true
        }
      };
    }

    return { postPushTest, postPushTestStatus };
  }

  function buildSampleMockSubscription() {
    return {
      endpoint: 'https://fcm.googleapis.com/fcm/send/mock-device-token',
      keys: {
        p256dh: 'B' + 'a'.repeat(86),
        auth: 'A' + 'b'.repeat(21)
      },
      expectAndroid: true
    };
  }

  function shouldAutoOpenDashboard(search) {
    const params = new URLSearchParams(search || '');
    return params.get('tab') !== 'notify' && params.get('menu') !== '1';
  }

  function initBrowserUi() {
    if (typeof document === 'undefined') return;

    if (shouldAutoOpenDashboard(window.location.search)) {
      window.location.replace(DASHBOARD_URL);
      return;
    }

    const tabDashboard = document.getElementById('tab-dashboard');
    const tabNotify = document.getElementById('tab-notify');
    const panelDashboard = document.getElementById('panel-dashboard');
    const panelNotify = document.getElementById('panel-notify');
    const btnInstall = document.getElementById('btn-install');
    const btnLocalNotif = document.getElementById('btn-local-notif');
    const btnMockTest = document.getElementById('btn-mock-test');
    const btnMockCrossOrigin = document.getElementById('btn-mock-cross-origin');
    const swStatusEl = document.getElementById('sw-status');
    const notifPermEl = document.getElementById('notif-perm');
    const installStateEl = document.getElementById('install-state');
    const mockOutputEl = document.getElementById('mock-output');
    const localOutputEl = document.getElementById('local-output');

    let deferredPrompt = null;
    let swRegistration = null;

    function setActiveTab(name) {
      const showNotify = name === 'notify';
      panelDashboard.hidden = showNotify;
      panelNotify.hidden = !showNotify;
      tabDashboard.setAttribute('aria-selected', String(!showNotify));
      tabNotify.setAttribute('aria-selected', String(showNotify));
      tabDashboard.classList.toggle('active', !showNotify);
      tabNotify.classList.toggle('active', showNotify);
    }

    function updateEnvStatus() {
      const isStandalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
      if (installStateEl) {
        installStateEl.textContent = isStandalone ? 'ติดตั้งแล้ว (Standalone)' : 'เปิดในเบราว์เซอร์';
      }
      if (notifPermEl) {
        if (!('Notification' in window)) {
          notifPermEl.textContent = 'เบราว์เซอร์นี้ไม่รองรับ';
        } else if (Notification.permission === 'granted') {
          notifPermEl.textContent = 'อนุญาตแล้ว';
        } else if (Notification.permission === 'denied') {
          notifPermEl.textContent = 'ถูกปิดกั้น';
        } else {
          notifPermEl.textContent = 'ยังไม่ขอสิทธิ์';
        }
      }
    }

    function showResult(el, text, tone) {
      if (!el) return;
      el.textContent = text;
      el.dataset.tone = tone || 'info';
    }

    if (tabDashboard) tabDashboard.addEventListener('click', () => setActiveTab('dashboard'));
    if (tabNotify) tabNotify.addEventListener('click', () => setActiveTab('notify'));

    if (new URLSearchParams(window.location.search).get('tab') === 'notify') {
      setActiveTab('notify');
    }

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      deferredPrompt = event;
      if (btnInstall) btnInstall.disabled = false;
    });

    window.addEventListener('appinstalled', () => {
      deferredPrompt = null;
      updateEnvStatus();
    });

    if (btnInstall) {
      btnInstall.addEventListener('click', async () => {
        if (deferredPrompt) {
          deferredPrompt.prompt();
          await deferredPrompt.userChoice.catch(() => null);
          deferredPrompt = null;
          updateEnvStatus();
        } else {
          setActiveTab('notify');
          showResult(
            localOutputEl,
            'บน Chrome (Android): แตะเมนู ⋮ มุมขวาบน แล้วเลือก "ติดตั้งแอป" หรือ "เพิ่มลงในหน้าจอหลัก"',
            'info'
          );
        }
      });
    }

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', async () => {
        try {
          swRegistration = await navigator.serviceWorker.register('./sw.js', { scope: './' });
          if (swStatusEl) swStatusEl.textContent = 'พร้อมใช้งาน (scope: /scalping/)';
        } catch (err) {
          if (swStatusEl) swStatusEl.textContent = 'ลงทะเบียนไม่สำเร็จ: ' + (err && err.message ? err.message : 'ไม่ทราบสาเหตุ');
        }
      });
    } else if (swStatusEl) {
      swStatusEl.textContent = 'เบราว์เซอร์นี้ไม่รองรับ Service Worker';
    }

    if (btnLocalNotif) {
      btnLocalNotif.addEventListener('click', async () => {
        if (!('Notification' in window)) {
          showResult(localOutputEl, 'เบราว์เซอร์นี้ไม่รองรับ Notification API', 'warn');
          return;
        }
        try {
          let permission = Notification.permission;
          if (permission === 'default') {
            permission = await Notification.requestPermission();
          }
          updateEnvStatus();
          if (permission !== 'granted') {
            showResult(localOutputEl, 'ยังไม่ได้รับสิทธิ์แจ้งเตือน (' + permission + ') จึงแสดงข้อความในเครื่องไม่ได้', 'warn');
            return;
          }
          const title = 'Chart2Plan Scalping (ในเครื่อง)';
          const options = {
            body: 'ทดสอบแสดงแจ้งเตือนเฉพาะเครื่องนี้เท่านั้น — ไม่ใช่ Push จากเซิร์ฟเวอร์',
            tag: 'c2p-local-check',
            icon: './icon-192.png'
          };
          if (swRegistration && typeof swRegistration.showNotification === 'function') {
            await swRegistration.showNotification(title, options);
          } else {
            new Notification(title, options);
          }
          showResult(localOutputEl, 'ส่งแจ้งเตือนในเครื่องแล้ว (ยืนยันเฉพาะสิทธิ์และ UI ของอุปกรณ์ ไม่ยืนยัน FCM Push จาก Worker)', 'ok');
        } catch (err) {
          showResult(localOutputEl, 'แสดงแจ้งเตือนไม่สำเร็จ: ' + (err && err.message ? err.message : 'ไม่ทราบสาเหตุ'), 'warn');
        }
      });
    }

    if (btnMockTest) {
      btnMockTest.addEventListener('click', async () => {
        const client = createMockPushClient({ sameOrigin: true, loggedIn: true });
        const payload = buildSampleMockSubscription();
        const res = await client.postPushTest(payload);
        let statusRes = null;
        if (res.status === 200 && res.body.receipt) {
          statusRes = await client.postPushTestStatus({ receipt: res.body.receipt });
        }
        showResult(
          mockOutputEl,
          [
            '[MOCK เท่านั้น — ไม่ได้ยิงไปเซิร์ฟเวอร์จริง]',
            'POST /api/push/test -> HTTP ' + res.status + ' ' + JSON.stringify(res.body),
            statusRes ? 'POST /api/push/test/status -> HTTP ' + statusRes.status + ' ' + JSON.stringify(statusRes.body) : ''
          ].filter(Boolean).join('\n'),
          res.status === 200 ? 'ok' : 'warn'
        );
      });
    }

    if (btnMockCrossOrigin) {
      btnMockCrossOrigin.addEventListener('click', async () => {
        const client = createMockPushClient({ sameOrigin: false, loggedIn: false });
        const res = await client.postPushTest(buildSampleMockSubscription());
        showResult(
          mockOutputEl,
          [
            '[MOCK สัญญา Worker v22 เมื่อเรียกข้าม Origin]',
            'POST /api/push/test -> HTTP ' + res.status + ' ' + JSON.stringify(res.body),
            'เหตุผล: Worker ตรวจ Origin === url.origin และ cookie __Host-c2p (SameSite=Strict)'
          ].join('\n'),
          'warn'
        );
      });
    }

    updateEnvStatus();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initBrowserUi);
    } else {
      initBrowserUi();
    }
  }

  return {
    DASHBOARD_URL,
    PUSH_TEST_ID_RE,
    TEST_STAGES,
    shouldAutoOpenDashboard,
    validateSubscriptionContract,
    createMockPushClient,
    buildSampleMockSubscription
  };
});
