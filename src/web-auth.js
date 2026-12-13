// Phinist WMS — вход через Google и связь с сервером (Apps Script как JSON API).
// Подключается сборкой (tools/build.mjs) перед адаптером данных. Настройки — window.__WMS_CFG из web/config.json.
(function () {
  const CFG = window.__WMS_CFG || {};
  const SK = 'phinist-wms-session', NK = 'phinist-wms-login';
  const here = () => location.origin + location.pathname;
  const b64json = s => { try { return JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '\/'))))); } catch (e) { return null; } };
  const rnd = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
  let session = null;
  try { session = JSON.parse(localStorage.getItem(SK)); } catch (e) {}
  const saveSession = s => { session = s; try { s ? localStorage.setItem(SK, JSON.stringify(s)) : localStorage.removeItem(SK); } catch (e) {} };

  /* ---------- Ответ Google после входа: #id_token=…&state=… ---------- */
  let pendingToken = null, loginError = '';
  if (/[#&]id_token=|[#&]error=/.test(location.hash)) {
    const p = new URLSearchParams(location.hash.slice(1));
    let want = null; try { want = JSON.parse(localStorage.getItem(NK)); } catch (e) {}
    localStorage.removeItem(NK);
    if (p.get('error')) loginError = p.get('error') === 'access_denied' ? 'Вход отменён.' : 'Google не выполнил вход: ' + p.get('error');
    else if (!want || p.get('state') !== want.state) loginError = 'Вход устарел, попробуйте ещё раз.';
    else {
      const tok = p.get('id_token'), pl = b64json((tok || '').split('.')[1] || '');
      if (!pl || pl.nonce !== want.nonce) loginError = 'Ответ Google не прошёл проверку, попробуйте ещё раз.';
      else pendingToken = tok;
    }
    history.replaceState(null, '', here() + ((want && want.hash) || ''));
  }

  function login(hint) {
    if (!CFG.clientId) { showLogin('Вход ещё не настроен: не задан Google Client ID в web/config.json.'); return; }
    const st = {state: rnd(), nonce: rnd(), hash: location.hash};
    localStorage.setItem(NK, JSON.stringify(st));
    const q = new URLSearchParams({client_id: CFG.clientId, redirect_uri: here(), response_type: 'id_token', scope: 'openid email profile', nonce: st.nonce, state: st.state, prompt: 'select_account'});
    if (hint) q.set('login_hint', hint);
    location.assign('https:\/\/accounts.google.com\/o\/oauth2\/v2\/auth?' + q);
  }
  function logout() {
    saveSession(null);
    try { localStorage.removeItem('phinist-wms-cache-v1'); } catch (e) {}
    location.replace(here());
  }

  /* ---------- Запрос к серверу ---------- */
  class AuthError extends Error {}
  async function rpc(fn, args, raw) {
    if (!CFG.apiUrl) throw new Error('Не задан адрес сервера (apiUrl в web/config.json).');
    let r;
    try { r = await fetch(CFG.apiUrl, {method: 'POST', body: JSON.stringify({fn, args, session: raw || (session && session.token)}), redirect: 'follow'}); }
    catch (e) { throw new Error(navigator.onLine === false ? 'Нет интернета' : 'Сервер Google недоступен'); }
    let d; try { d = await r.json(); } catch (e) { throw new Error('Сервер ответил ошибкой (' + r.status + ')'); }
    if (d.session) saveSession(Object.assign({}, session, {token: d.session}));
    if (!d.ok) { if (d.auth) { saveSession(null); throw new AuthError(d.error || 'Нужно войти заново'); } throw new Error(d.error || 'Ошибка сервера'); }
    return d.result;
  }
  window.__wmsCall = (fn, ...args) => rpc(fn, args).catch(e => {
    if (e instanceof AuthError) { showLogin(e.message); }
    throw e;
  });

  /* ---------- Экран входа ---------- */
  const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isMacSafari = !isIOS && /Macintosh/.test(navigator.userAgent) && /Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Edg|Firefox/.test(navigator.userAgent);
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredPrompt = e; document.querySelectorAll('.inst-btn').forEach(b => b.hidden = false); });
  function installHint() {
    if (standalone()) return '';
    if (isIOS) return '<p class="inst">Чтобы открывать как приложение: нажмите <b>Поделиться</b> <span aria-hidden="true">⬆︎</span> внизу Safari и выберите <b>«На экран „Домой“»</b>.</p>';
    if (isMacSafari) return '<p class="inst">Чтобы открывать как приложение: в меню Safari <b>Файл → Добавить в Dock</b>.</p>';
    return '<p class="inst">Можно установить как приложение: <button type="button" class="inst-btn" hidden data-inst>Установить</button> или значок установки в адресной строке браузера.</p>';
  }
  const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
  function showLogin(msg) {
    let el = document.getElementById('login');
    if (!el) { el = document.createElement('div'); el.id = 'login'; document.body.appendChild(el); }
    el.innerHTML = `<div class="lg-card"><img src="assets/phinist-logo.png" alt="Phinist" width="193" height="50"><h1>Склад зоны ремонта</h1>
      <p class="mut">Войдите рабочим Google-аккаунтом (Gmail). Доступ выдаёт руководитель на листе «Пользователи».</p>
      ${msg ? `<p class="lg-err">${esc(msg)}</p>` : ''}
      <button type="button" class="lg-btn" data-login><svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.2l7.8 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4 7.1-10 7.1-17.5z"/><path fill="#FBBC05" d="M10.5 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.8-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.8l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg>Войти через Google</button>
      ${installHint()}</div>`;
    el.hidden = false;
    if (deferredPrompt) el.querySelectorAll('.inst-btn').forEach(b => b.hidden = false);
  }
  document.addEventListener('click', async e => {
    if (e.target.closest('[data-login]')) login(session && session.email);
    else if (e.target.closest('[data-logout]')) logout();
    else if (e.target.closest('[data-inst]') && deferredPrompt) { deferredPrompt.prompt(); deferredPrompt = null; }
  });
  window.__wmsLogout = logout;
  window.__wmsLogin = login;
  window.__wmsShowLogin = showLogin;

  /* Ворота перед запуском: адаптер ждёт window.__wmsAuthReady() === true */
  window.__wmsAuthReady = function () {
    if (pendingToken) return false;
    if (session && session.token) return true;
    showLogin(loginError);
    return false;
  };
  window.__wmsAuthPending = pendingToken && (async () => {
    showLogin('');
    const el = document.querySelector('#login [data-login]'); if (el) { el.disabled = true; el.lastChild.textContent = 'Проверяю вход…'; }
    try {
      const r = await rpc('auth', [pendingToken], '-');
      saveSession({token: r.session, email: r.user.email});
      pendingToken = null; const lg = document.getElementById('login'); if (lg) lg.hidden = true; return true;
    } catch (e) { pendingToken = null; saveSession(null); showLogin(e.message); return false; }
  });

  /* ---------- Офлайн-кэш приложения ---------- */
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW', e)));
  }
})();
