/* Phinist WMS — связь интерфейса с Google Таблицей: загрузка, сохранение правок, кэш, бэкапы.
   Запросы к серверу идут через window.__wmsCall (src/web-auth.js). Подключается сборкой перед основным скриптом. */
(function () {
  window.__WMS_GAS = true;
  window.__wmsErrs = [];
  window.addEventListener('error', e => window.__wmsErrs.push((e.message || 'error') + ' [' + (e.lineno || 0) + ':' + (e.colno || 0) + ']'));
  const TABLE_KEYS = {parts:'id', sups:'id', models:'id', cars:'plate', kits:'id', posts:'n', staff:null, repairs:'id', pos:'id', moves:null, responses:'id', remote:'id', tasks:'id', counts:'id', labels:'id'};
  let synced = null, timer = null, saving = false, dirty = false, ext = null, boot = null, rev = 0, status = 'ok';

  const call = (fn, ...args) => window.__wmsCall(fn, ...args);
  /* ---------- Кэш в браузере: интерфейс открывается сразу на последних данных ---------- */
  const CK = 'phinist-wms-cache-v1';
  let fresh = false, dataAt = null;
  const fmtAt = d => d ? new Date(d).toLocaleString('ru-RU', {day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'}) : '—';
  function cacheRead() { try { const c = JSON.parse(localStorage.getItem(CK)); return c && c.state && c.user ? c : null; } catch (e) { return null; } }
  function cacheWrite(st) { try { localStorage.setItem(CK, JSON.stringify({at: dataAt, user: window.__WMS_USER, ss: window.__WMS_SS, backup: B.info, rev, state: st})); } catch (e) { console.warn('Кэш не записан', e); } }
  function cacheClear() { try { localStorage.removeItem(CK); } catch (e) {} }
  function setAge(mode) {
    const el = document.getElementById('dage'); if (!el) return;
    el.dataset.s = mode;
    el.textContent = mode === 'load' ? `Данные на ${fmtAt(dataAt)} · обновляю…` : mode === 'off' ? `Нет связи · данные на ${fmtAt(dataAt)}` : `Данные на ${fmtAt(dataAt)}`;
    el.title = mode === 'off' ? 'Не удалось получить свежие данные из Google Таблицы. Показаны сохранённые в этом браузере. Нажмите, чтобы повторить.' : mode === 'load' ? 'Показаны данные из кэша браузера, свежие загружаются из Google Таблицы' : 'Время последней загрузки из Google Таблицы. Нажмите, чтобы обновить.';
  }
  const rowKey = (t, r) => { const k = TABLE_KEYS[t]; if (t === 'staff') return String(r); if (!k) return JSON.stringify([r.ts, r.type, r.p, r.q, r.ref, r.u || '']); return String(r[k]); };
  function snapshot(st) {
    const s = {tables: {}, meta: {}};
    Object.keys(TABLE_KEYS).forEach(t => { const m = {}; (st[t] || []).forEach(r => m[rowKey(t, r)] = JSON.stringify(r)); s.tables[t] = m; });
    Object.keys(st).forEach(k => { if (!(k in TABLE_KEYS)) s.meta[k] = JSON.stringify(st[k]); });
    return s;
  }
  function diff(st) {
    const now = snapshot(st), patch = {tables: {}, meta: {}}; let n = 0;
    Object.keys(now.tables).forEach(t => {
      const a = now.tables[t], b = (synced && synced.tables[t]) || {}, up = [], del = [];
      Object.keys(a).forEach(k => { if (a[k] !== b[k]) up.push(JSON.parse(a[k])); });
      if (TABLE_KEYS[t]) Object.keys(b).forEach(k => { if (!(k in a)) del.push(k); });
      if (up.length || del.length) { patch.tables[t] = {up, del}; n += up.length + del.length; }
    });
    Object.keys(now.meta).forEach(k => { if (!synced || now.meta[k] !== synced.meta[k]) { patch.meta[k] = JSON.parse(now.meta[k]); n++; } });
    return {patch, n, now};
  }
  function setStatus(s, msg) {
    status = s; const el = document.getElementById('sync');
    if (el) { el.dataset.s = s; el.textContent = msg; el.title = msg; }
  }
  async function flush() {
    timer = null; if (saving || !fresh) { dirty = true; return; }
    const st = ext.getSt(); const d = diff(st); if (!d.n) { setStatus('ok', 'Сохранено'); return; }
    saving = true; setStatus('busy', 'Сохранение…');
    try { const r = await call('api_save', d.patch); synced = d.now; rev = r.rev; dataAt = Date.now(); cacheWrite(st); setAge('ok'); setStatus('ok', 'Сохранено в Google Таблицу'); }
    catch (e) { setStatus('err', 'Не сохранено, повтор через 10 с'); setTimeout(schedule, 10000); console.error(e); }
    finally { saving = false; if (dirty) { dirty = false; schedule(); } }
  }
  function schedule() { clearTimeout(timer); timer = setTimeout(flush, 800); }
  window.__wmsSave = () => { if (ext && synced) { setStatus('busy', fresh ? 'Есть несохранённые изменения' : 'Изменения сохранятся после обновления данных'); schedule(); } };
  window.addEventListener('beforeunload', e => { if (timer || saving) { e.preventDefault(); e.returnValue = ''; } });

  /* Подтягиваем изменения коллег раз в минуту, если пользователь ничего не вводит */
  setInterval(async () => {
    if (!ext || !fresh || timer || saving || document.hidden) return;
    const a = document.activeElement; if (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && a.id !== 'role') return;
    if (document.querySelector('dialog[open]')) return;
    try {
      const r = await call('api_rev'); if (r === rev) return;
      const d = await call('api_load'); rev = d.rev; synced = snapshot(d.state);
      ext.setSt(d.state); ext.clearUndo(); ext.render(); dataAt = Date.now(); cacheWrite(d.state); setAge('ok'); setStatus('ok', 'Обновлено из таблицы');
    } catch (e) { console.error(e); }
  }, 60000);

  /* ---------- Экран «Резервные копии» ---------- */
  let B = {list: null, info: null};
  function vBackup() {
    const esc = ext.esc, u = window.__WMS_USER, bi = B.info || {};
    if (!u.admin) return '<h2>Резервные копии</h2><p class="mut">Раздел доступен роли «Руководитель».</p>';
    if (!B.list) { call('api_backups').then(l => { B.list = l; ext.render(); }).catch(e => ext.toast(String(e.message || e))); }
    const rows = (B.list || []).map(b => `<tr class="${b.status === 'OK' ? 'in' : 'out'}"><td>${esc(b.ts)}</td><td>${b.status === 'OK' ? '<span class="b s">OK</span>' : '<span class="b r">Ошибка</span>'}</td><td>${esc(b.reason)}</td><td>${esc(b.who)}</td><td class="num">${esc(b.kb)}</td><td>${b.xlsx ? `<a href="${esc(b.xlsx)}" target="_blank" rel="noopener">xlsx</a>` : esc(b.err)}</td><td>${b.json ? `<button class="sm" data-a="bkRestore" data-v="${esc(b.json)}">Восстановить</button>` : ''}</td></tr>`).join('');
    return `<div class="top"><h2>Резервные копии</h2><div class="row"><button class="sm" data-a="bkJson">Скачать JSON сейчас</button><button class="pri" data-a="bkNow">Сделать копию сейчас</button></div></div>
    <div class="kpis"><div class="kpi ${bi.overdue ? 'r' : ''}"><b>${bi.hours === null || bi.hours === undefined ? '—' : bi.hours + ' ч'}</b><span>с последней успешной копии${bi.last ? ' (' + esc(bi.last) + ')' : ''}</span></div><div class="kpi"><b>${String((bi.cfg||{}).hour??3).padStart(2,'0')}:00</b><span>ежедневная копия, проверка каждый час</span></div><div class="kpi"><b>${(bi.cfg||{}).keepDays||30} дн.</b><span>хранение копий в Drive</span></div><div class="kpi ${bi.triggers ? '' : 'r'}"><b>${bi.triggers ? 'Вкл.' : 'Выкл.'}</b><span>расписание бэкапа</span></div></div>
    <p class="mut">Время и срок хранения меняются в <a href="#settings">«Настройках»</a>. Копия состоит из двух файлов в папке Drive «Phinist WMS — резервные копии»: таблица целиком в xlsx и все данные в JSON. Если копия не сделалась, владелец получит письмо, а через час система повторит попытку.${window.__WMS_SS ? ` <a href="${esc(window.__WMS_SS)}" target="_blank" rel="noopener">Открыть Google Таблицу</a>` : ''}</p>
    <div class="scroll"><table class="stack"><thead><tr><th>Время</th><th>Статус</th><th>Причина</th><th>Кто</th><th class="num">КБ</th><th>Файл</th><th></th></tr></thead><tbody>${rows || `<tr><td colspan="7">${B.list ? 'Копий пока нет' : 'Загрузка…'}</td></tr>`}</tbody></table></div>`;
  }
  const actions = {
    bkNow: async () => { ext.toast('Делаю копию…'); try { const r = await call('api_backupNow'); B.list = null; B.info = Object.assign({}, B.info, {hours: 0, overdue: false, last: 'только что'}); ext.toast(`Копия готова, ${r.kb} КБ`); ext.render(); } catch (e) { ext.toast('Ошибка: ' + (e.message || e)); } },
    bkJson: async () => { try { const s = await call('api_exportJson'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([s], {type: 'application/json'})); a.download = 'phinist-wms_' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.json'; document.body.appendChild(a); a.click(); a.remove(); } catch (e) { ext.toast('Ошибка: ' + (e.message || e)); } },
    bkRestore: id => ext.openDlg(`<h2>Восстановить из копии?</h2><p>Все текущие данные в таблице заменятся данными из этой копии. Перед заменой система сама сделает свежую копию, так что шаг можно откатить.</p><div class="row"><button class="pri" data-a="bkRestoreGo" data-v="${ext.esc(id)}">Восстановить</button><button data-a="close">Отмена</button></div>`),
    bkRestoreGo: async id => { ext.closeDlg(); ext.toast('Восстанавливаю…'); try { await call('api_restore', id); const d = await call('api_load'); rev = d.rev; synced = snapshot(d.state); ext.setSt(d.state); ext.clearUndo(); B.list = null; ext.render(); ext.toast('Данные восстановлены'); } catch (e) { ext.toast('Ошибка: ' + (e.message || e)); } },
    dataRefresh: () => refresh(),
    initDemo: () => initWith(ext.getSt()),
    initEmpty: () => { const s = ext.getSt(); const e = {}; Object.keys(s).forEach(k => e[k] = Array.isArray(s[k]) && !['posts', 'staff'].includes(k) ? [] : s[k]); initWith(e); }
  };
  async function initWith(state) {
    ext.closeDlg(); ext.toast('Записываю данные в таблицу…');
    try { const r = await call('api_init', state); rev = r; ext.setSt(state); synced = snapshot(state); ext.render(); dataAt = Date.now(); cacheWrite(state); setAge('ok'); ext.toast('Готово, данные в Google Таблице'); setStatus('ok', 'Сохранено'); }
    catch (e) { ext.toast('Ошибка: ' + (e.message || e)); }
  }

  window.__wmsRemote = {
    users: () => call('api_users'),
    saveUsers: l => call('api_saveUsers', l),
    backupCfg: () => call('api_backupCfg'),
    saveBackupCfg: c => call('api_saveBackupCfg', c)
  };
  window.__wmsExt = api => {
    ext = api;
    Object.assign(api.A, actions);
    api.views.backup = ['Резервные копии', vBackup];
    const bell = document.getElementById('bell');
    if (bell && !document.getElementById('sync')) bell.insertAdjacentHTML('beforebegin', '<button type="button" id="dage" class="dage" data-a="dataRefresh"></button><span id="sync" class="sync" data-s="ok">Сохранено</span>');
    if (bell && !document.getElementById('logout')) { const u = window.__WMS_USER || {}; bell.insertAdjacentHTML('afterend', `<button type="button" class="ib" id="logout" data-logout aria-label="Выйти" title="${ext.esc(u.email ? 'Вы вошли как ' + u.email + '. Выйти' : 'Выйти')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/></svg></button>`); }
  };

  function fatal(msg) {
    document.getElementById('main').innerHTML = `<div class="pan" style="max-width:560px;margin:40px auto"><h2>Нет доступа</h2><p>${String(msg).replace(/</g, '&lt;')}</p><p class="mut">Вход выполняется через ваш Google-аккаунт (Gmail).</p><div class="row"><button class="pri" data-logout>Войти под другим аккаунтом</button><button onclick="location.reload()">Обновить</button></div></div>`;
  }

  /* ---------- Запуск ---------- */
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('Google Таблица не ответила за ' + Math.round(ms / 1000) + ' с')), ms))]);
  const EMPTY_DLG = `<h2>Таблица пуста</h2><p>С чего начать склад?</p><ul class="att"><li><span><b>Демо-данные</b><br><span class="mut">500 машин, 19 запчастей, 4 поставщика, ремонты и заказы, чтобы попробовать систему</span></span><button class="pri" data-a="initDemo">Загрузить демо</button></li><li><span><b>Пустой склад</b><br><span class="mut">Только 8 постов и настройки, справочники заполните в таблице или в приложении</span></span><button data-a="initEmpty">Начать с нуля</button></li></ul>`;
  let booted = false, loading = false;
  function bootWith(user, state) {
    window.__WMS_USER = user; window.__WMS_STATE = state;
    try { window.__wmsBoot(); } catch (e) {
      console.error(e);
      const ss = [...document.scripts], big = ss.slice().sort((a, b) => b.text.length - a.text.length)[0];
      throw new Error(String(e && e.message || e) + ' {диагностика: ошибки=' + (window.__wmsErrs.join(' | ') || 'нет') + '; скрипты=' + ss.map(x => x.text.length).join(',') + '; хвост=' + (big ? big.text.slice(-80) : '') + '}');
    }
    booted = true;
    if (state) synced = snapshot(ext.getSt());
  }
  /** Свежие данные с сервера. Если до этого работали на кэше, сначала досохраняем свои правки. */
  async function refresh() {
    if (loading) return; loading = true; if (booted) setAge('load');
    try {
      const b = await withTimeout(call('api_bootstrap'), 30000);
      if (!b || !b.user) throw new Error('Google вернул пустой ответ');
      B.info = b.backup; window.__WMS_SS = b.ssUrl;
      if (booted && synced && (b.user.email !== (window.__WMS_USER || {}).email)) { cacheClear(); location.reload(); return; }
      if (!booted) {
        if (!b.state && !b.user.admin) { fatal('Склад ещё не настроен. Попросите руководителя открыть приложение и загрузить данные.'); return; }
        bootWith(b.user, b.state); rev = b.rev; fresh = true;
        if (!b.state) { ext.openDlg(EMPTY_DLG); return; }
      } else {
        window.__WMS_USER = b.user;
        const pending = synced ? diff(ext.getSt()) : {n: 0};
        if (pending.n) { await call('api_save', pending.patch); }
        const d = pending.n ? await call('api_load') : {state: b.state, rev: b.rev};
        rev = d.rev; fresh = true;
        if (d.state) { synced = snapshot(d.state); const a = document.activeElement; ext.setSt(d.state); ext.clearUndo(); if (!(a && /INPUT|TEXTAREA/.test(a.tagName) && a.id !== 'gs')) ext.render(); }
        if (pending.n) ext.toast('Изменения, сделанные на сохранённых данных, записаны в таблицу');
      }
      dataAt = Date.now(); cacheWrite(ext.getSt()); setAge('ok'); setStatus('ok', 'Данные свежие');
      if (b.user.admin && b.backup.overdue) ext.toast(b.backup.last ? `Внимание: резервной копии не было ${b.backup.hours} ч. Откройте «Резервные копии».` : 'Резервных копий ещё нет. Откройте раздел «Резервные копии» и сделайте первую.');
    } catch (e) {
      const msg = String(e && e.message || e);
      if (/Доступ запрещён|Не удалось определить/.test(msg)) { cacheClear(); fatal(msg); return; }
      if (/войти заново|Сессия/i.test(msg)) return;
      if (!booted) { fatal(msg + '. Проверьте интернет и обновите страницу.'); return; }
      setAge('off'); setStatus('err', 'Нет связи с таблицей, правки сохранятся позже');
      setTimeout(refresh, 30000);
    } finally { loading = false; }
  }
  window.addEventListener('DOMContentLoaded', async () => {
    if (window.__wmsAuthPending && !(await window.__wmsAuthPending())) return;
    if (!window.__wmsAuthReady()) return;
    const c = cacheRead();
    if (c) {
      dataAt = c.at; rev = c.rev || 0; B.info = c.backup || null; window.__WMS_SS = c.ss || '';
      try { bootWith(c.user, c.state); setAge('load'); setStatus('busy', 'Открыто на сохранённых данных'); } catch (e) { cacheClear(); location.reload(); return; }
    } else document.getElementById('main').innerHTML = '<p class="mut" style="padding:40px">Загружаю данные из Google Таблицы…</p>';
    refresh();
  });
})();
