/**
 * Phinist WMS — серверная часть (Google Apps Script).
 * Данные: Google Таблица (один лист на справочник/журнал).
 * Интерфейс: отдельный сайт (PWA, GitHub Pages), сюда ходит за данными через doPost (JSON API).
 * Вход: Google ID token (Gmail) -> проверка у Google -> своя подписанная сессия на 30 дней + белый список на листе «Пользователи».
 * Веб-приложение выполняется от имени владельца, поэтому сотрудникам не нужен доступ к самой таблице.
 * Бэкап: ежедневно xlsx + JSON в папку Drive, контроль каждый час, письмо владельцу при сбое.
 */
const APP = {
  name: 'Phinist WMS',
  ssName: 'Phinist WMS — данные склада',
  folderName: 'Phinist WMS — резервные копии',
  keepDays: 30,          // сколько дней хранить копии
  maxAgeHours: 26,       // после скольких часов без копии считаем бэкап просроченным
  backupHour: 3,         // ежедневный бэкап в 03:00 по Никосии
  roles: ['Руководитель', 'Мастер-приёмщик', 'Кладовщик', 'Приёмщик', 'Закупщик'],
  admin: 'Руководитель'
};

/* Таблицы: ключ состояния -> [лист, ключевое поле, подписи колонок] */
const TABLES = {
  parts:    ['Запчасти', 'id', {id:'ID', sku:'Наш артикул', name:'Наименование', cat:'Категория', fits:'Применимость', cell:'Ячейка', qty:'Остаток', min:'Мин.', max:'Макс.', cost:'Цена закупки', sup:'Осн. поставщик', unit:'Ед.', oem:'OEM', analogs:'Аналоги', pack:'Кратность', hist:'Расход по неделям', lastCount:'Посл. пересчёт', ids:'Идентификаторы', label:'Этикетка', comp:'Совместимость', attrs:'Характеристики', offers:'Предложения поставщиков', special:'Под заказ', photos:'Фото'}],
  sups:     ['Поставщики', 'id', {id:'ID', name:'Название', lead:'Срок, дн.', onTime:'Вовремя, %', terms:'Условия', email:'Email', contact:'Контакт'}],
  models:   ['Модели', 'id', {id:'ID', brand:'Марка', model:'Модель', years:'Годы', engine:'Двигатель', n:'Машин в парке', vin:'Префикс VIN'}],
  cars:     ['Машины', 'plate', {plate:'Госномер', m:'Модель', year:'Год', km:'Пробег', vin:'VIN', st:'Статус'}],
  kits:     ['Комплекты', 'id', {id:'ID', name:'Название', type:'Тип', km:'Пробег ТО', models:'Модели', items:'Состав', ready:'Собрано'}],
  posts:    ['Посты', 'n', {n:'Пост', type:'Тип'}],
  staff:    ['Сотрудники', 'name', {name:'Имя'}],
  repairs:  ['Ремонты', 'id', {id:'Наряд', plate:'Госномер', model:'Модель', km:'Пробег', reason:'Причина', mech:'Механик', status:'Статус', opened:'Открыт', lines:'Запчасти', kind:'Тип', post:'Пост', waitSince:'Ждёт с', client:'Клиент', phone:'Телефон', markup:'Наценка, %', approved:'Смета согласована'}],
  pos:      ['Заказы поставщикам', 'id', {id:'Заказ', sup:'Поставщик', status:'Статус', created:'Создан', sent:'Отправлен', confirmed:'Подтверждён', eta:'Ожидается', lines:'Строки', claims:'Претензии', invoice:'Счёт'}],
  moves:    ['Журнал движений', '_k', {_k:'Ключ', ts:'Время', type:'Операция', p:'Запчасть', q:'Кол-во', ref:'Основание'}],
  responses:['Ответы поставщиков', 'id', {id:'ID', ts:'Время', type:'Тип', po:'Заказ', sup:'Поставщик', eta:'Срок', doc:'Документ', lines:'Строки', comment:'Комментарий', st:'Статус'}],
  remote:   ['Форма поставщиков (входящие)', 'id', {id:'ID', ts:'Время', type:'Тип', po:'Заказ', sup:'Поставщик', eta:'Срок', doc:'Документ', lines:'Строки', comment:'Комментарий', st:'Статус'}],
  tasks:    ['Задачи склада', 'id', {id:'ID', type:'Тип', rep:'Наряд', ref:'Основание', status:'Статус', created:'Создана', who:'Исполнитель', lines:'Строки', put:'Размещение'}],
  counts:   ['Инвентаризации', 'id', {id:'ID', date:'Дата', scope:'Охват', status:'Статус', blind:'Слепая', lines:'Строки'}],
  labels:   ['Этикетки', 'id', {id:'ID', kind:'Вид', p:'Запчасть', q:'Кол-во', rep:'Наряд', cell:'Ячейка', why:'Причина', done:'Напечатана'}]
};
const META_SHEET = 'Настройки';
const USERS_SHEET = 'Пользователи';
const BACKUP_SHEET = 'Бэкапы';
const TEXT_KEYS = {id:1, sku:1, oem:1, plate:1, vin:1, phone:1, doc:1, contact:1, name:1, cell:1, _k:1, p:1, sup:1, po:1, rep:1, ref:1, m:1};
const TZ = 'Asia/Nicosia';
const EMPTY_STR = {oem:1, analogs:1, eta:1, doc:1, comment:1, who:1, contact:1, terms:1, email:1, reason:1};

/* ---------------- Веб-приложение ---------------- */
/** Старый адрес /exec: интерфейс переехал на отдельный сайт, показываем ссылку. */
function doGet() {
  const url = WEB_CONFIG.appUrl;
  return HtmlService.createHtmlOutput('<meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<div style="font:16px system-ui,sans-serif;max-width:480px;margin:60px auto;padding:0 20px">'
    + '<h2>Склад Phinist переехал</h2><p>Теперь приложение открывается по новому адресу. Его можно добавить на экран «Домой» iPhone и iPad или в Dock на Mac.</p>'
    + '<p><a href="' + url + '" target="_top" style="display:inline-block;background:#F2C500;color:#111;padding:12px 20px;border-radius:10px;font-weight:700;text-decoration:none">Открыть склад</a></p>'
    + '<p style="color:#667">' + url + '</p></div>').setTitle('Склад Phinist переехал');
}

/* ---------------- JSON API для сайта ---------------- */
let REQ_EMAIL = null;
const API = {api_bootstrap, api_load, api_init, api_save, api_rev, api_users, api_saveUsers, api_backupCfg, api_saveBackupCfg, api_backupNow, api_backups, api_exportJson, api_restore, api_photoUpload, api_photoGet, api_fileUpload};
const SESSION_DAYS = 30;

function doPost(e) {
  let out;
  try {
    const req = JSON.parse(e.postData.contents);
    if (req.fn === 'auth') out = {ok: true, result: auth_(String(req.args[0] || ''))};
    else {
      const fn = API[req.fn];
      if (!fn) throw new Error('Неизвестная операция: ' + req.fn);
      const s = readSession_(req.session);
      if (!s) out = {ok: false, auth: true, error: 'Сессия истекла, нужно войти заново.'};
      else {
        REQ_EMAIL = s.e;
        out = {ok: true, result: fn.apply(null, req.args || [])};
        if (s.exp - Date.now() < (SESSION_DAYS - 1) * 864e5) out.session = makeSession_(s.e);   // продлеваем раз в сутки
      }
    }
  } catch (err) {
    const msg = String(err && err.message || err);
    out = {ok: false, error: msg};
    if (/Доступ запрещён/.test(msg)) out.auth = false;
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/** Проверка Google ID token у Google и выдача своей сессии. */
function auth_(idToken) {
  if (!WEB_CONFIG.clientId) throw new Error('Вход не настроен: нет Google Client ID.');
  const r = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken), {muteHttpExceptions: true});
  if (r.getResponseCode() !== 200) throw new Error('Google не подтвердил вход, попробуйте ещё раз.');
  const t = JSON.parse(r.getContentText());
  if (t.aud !== WEB_CONFIG.clientId) throw new Error('Вход выполнен не для этого приложения.');
  if (!/^(https:\/\/)?accounts\.google\.com$/.test(t.iss)) throw new Error('Неверный издатель токена.');
  if (String(t.email_verified) !== 'true') throw new Error('Email в Google-аккаунте не подтверждён.');
  if (Number(t.iat) * 1000 < Date.now() - 15 * 60000) throw new Error('Вход устарел, попробуйте ещё раз.');
  REQ_EMAIL = String(t.email).toLowerCase();
  const user = currentUser_();
  return {session: makeSession_(user.email), user: user};
}
function secret_() {
  const p = PropertiesService.getScriptProperties();
  let s = p.getProperty('SESSION_SECRET');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('SESSION_SECRET', s); }
  return s;
}
function sign_(v) { return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(v, secret_())).replace(/=+$/, ''); }
function makeSession_(email) {
  const v = Utilities.base64EncodeWebSafe(JSON.stringify({e: email, exp: Date.now() + SESSION_DAYS * 864e5}), Utilities.Charset.UTF_8).replace(/=+$/, '');
  return v + '.' + sign_(v);
}
function readSession_(tok) {
  const m = String(tok || '').split('.');
  if (m.length !== 2 || sign_(m[0]) !== m[1]) return null;
  try {
    const s = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(m[0] + '==='.slice((m[0].length + 3) % 4))).getDataAsString('UTF-8'));
    return s.exp > Date.now() ? s : null;
  } catch (e) { return null; }
}
/** Выйти на всех устройствах: запустить из редактора, все сессии станут недействительны. */
function logoutEverywhere() { PropertiesService.getScriptProperties().deleteProperty('SESSION_SECRET'); }

/* ---------------- Первичная настройка (запустить один раз из редактора) ---------------- */
function setup() {
  const props = PropertiesService.getScriptProperties();
  const me = Session.getActiveUser().getEmail();
  let ss;
  const id = props.getProperty('SPREADSHEET_ID');
  if (id) ss = SpreadsheetApp.openById(id);
  else { ss = SpreadsheetApp.create(APP.ssName); props.setProperty('SPREADSHEET_ID', ss.getId()); }
  ss.setSpreadsheetTimeZone(TZ);
  Object.keys(TABLES).forEach(k => ensureSheet_(ss, TABLES[k][0], Object.values(TABLES[k][2])
    .map((t, i) => t + ' (' + Object.keys(TABLES[k][2])[i] + ')')));
  ensureSheet_(ss, META_SHEET, ['Параметр (key)', 'Значение (value)']);
  const us = ensureSheet_(ss, USERS_SHEET, ['Email', 'Имя', 'Роль', 'Активен']);
  if (us.getLastRow() < 2 && me) us.appendRow([me, 'Владелец', APP.admin, true]);
  const roleRule = SpreadsheetApp.newDataValidation().requireValueInList(APP.roles, true).build();
  us.getRange('C2:C500').setDataValidation(roleRule);
  us.getRange('D2:D500').insertCheckboxes();
  ensureSheet_(ss, BACKUP_SHEET, ['Время', 'Статус', 'Причина', 'Кто', 'XLSX', 'JSON', 'Размер, КБ', 'Ошибка']);
  const first = ss.getSheetByName('Sheet1') || ss.getSheetByName('Лист1');
  if (first && ss.getSheets().length > 1) ss.deleteSheet(first);
  if (!props.getProperty('OWNER_EMAIL') && me) props.setProperty('OWNER_EMAIL', me);
  backupFolder_();
  installTriggers();
  Logger.log('Готово. Таблица: ' + ss.getUrl());
  return ss.getUrl();
}

/** Обязательный бэкап: ежедневно в 03:00 и проверка каждый час. */
function installTriggers() {
  ScriptApp.getProjectTriggers()
    .filter(t => ['scheduledBackup', 'backupWatchdog'].includes(t.getHandlerFunction()))
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('scheduledBackup').timeBased().everyDays(1).atHour(backupCfg_().hour).inTimezone(TZ).create();
  ScriptApp.newTrigger('backupWatchdog').timeBased().everyHours(1).create();
  PropertiesService.getScriptProperties().setProperty('TRIGGERS_AT', new Date().toISOString());
}

function ensureSheet_(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#F2C500');
    sh.setFrozenRows(1);
  }
  return sh;
}

function ss_() {
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!id) throw new Error('Система не настроена: администратору нужно запустить функцию setup() в редакторе Apps Script.');
  return SpreadsheetApp.openById(id);
}

/* ---------------- Авторизация ---------------- */
function currentUser_() {
  const email = (REQ_EMAIL || Session.getActiveUser().getEmail() || '').toLowerCase();
  if (!email) throw new Error('Не удалось определить Google-аккаунт. Войдите в Google и откройте приложение снова.');
  const rows = ss_().getSheetByName(USERS_SHEET).getDataRange().getValues().slice(1);
  const r = rows.find(x => String(x[0]).trim().toLowerCase() === email && x[3] !== false && String(x[3]).toUpperCase() !== 'FALSE');
  if (!r) throw new Error('Доступ запрещён для ' + email + '. Попросите руководителя добавить вас на лист «Пользователи».');
  const roles = allowedRoles_();
  const role = roles.includes(r[2]) ? r[2] : 'Кладовщик';
  return {email: email, name: String(r[1] || ''), role: role, admin: role === APP.admin};
}
/** Роли: стандартные + созданные в «Настройках» (cfg.roles на листе «Настройки»). */
function allowedRoles_() {
  const cfg = readMeta_(ss_()).cfg || {};
  const set = APP.roles.slice();
  Object.keys(cfg.roles || {}).forEach(k => { if (cfg.roles[k] === null) { const i = set.indexOf(k); if (i > 0) set.splice(i, 1); } else if (!set.includes(k)) set.push(k); });
  return set;
}
function requireAdmin_() { const u = currentUser_(); if (!u.admin) throw new Error('Действие доступно только роли «' + APP.admin + '».'); return u; }

/* ---------------- Чтение / запись таблиц ---------------- */
function keyFromHeader_(h) { const m = String(h).match(/\(([^)]+)\)\s*$/); return m ? m[1] : String(h); }

function fmtDate_(d) {
  const t = d.getHours() || d.getMinutes();
  return Utilities.formatDate(d, TZ, t ? 'yyyy-MM-dd HH:mm' : 'yyyy-MM-dd');
}
function decode_(k, v) {
  if (v === '' || v === null) return EMPTY_STR[k] ? '' : undefined;
  if (v instanceof Date) return fmtDate_(v);
  if (typeof v === 'string') {
    const s = v.trim();
    if ((s[0] === '[' || s[0] === '{') && s.length > 1) { try { return JSON.parse(s); } catch (e) { return v; } }
    const u = s.toUpperCase();
    if (u === 'TRUE' || u === 'FALSE') return u === 'TRUE';
    if (!TEXT_KEYS[k] && /^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  }
  return v;
}
function encode_(v) {
  if (v === undefined || v === null) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return v;
}

function readTable_(ss, key) {
  const sh = ss.getSheetByName(TABLES[key][0]);
  if (!sh || sh.getLastRow() < 2) return [];
  const vals = sh.getDataRange().getValues();
  const keys = vals[0].map(keyFromHeader_);
  const rows = vals.slice(1).filter(r => r.some(c => c !== '')).map(r => {
    const o = {};
    keys.forEach((k, i) => { const v = decode_(k, r[i]); if (v !== undefined) o[k] = v; });
    return o;
  });
  if (key === 'staff') return rows.map(r => r.name);
  if (key === 'moves') rows.forEach(r => delete r._k);
  return rows;
}

function readMeta_(ss) {
  const sh = ss.getSheetByName(META_SHEET); const o = {};
  if (!sh || sh.getLastRow() < 2) return o;
  sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(r => { if (r[0] !== '') o[r[0]] = decode_('', r[1]); });
  return o;
}

function readAll_(ss) {
  const st = {};
  Object.keys(TABLES).forEach(k => st[k] = readTable_(ss, k));
  const meta = readMeta_(ss);
  Object.keys(meta).forEach(k => st[k] = meta[k]);
  return st;
}

/** Upsert строк по ключу и удаление по ключам; новые поля добавляются колонками справа. */
function writeTable_(ss, key, up, del) {
  const [sheetName, pk, labels] = TABLES[key];
  const sh = ss.getSheetByName(sheetName);
  const lastCol = Math.max(1, sh.getLastColumn());
  const data = sh.getLastRow() ? sh.getRange(1, 1, sh.getLastRow(), lastCol).getValues() : [[]];
  const header = data[0].filter(String);
  const keys = header.map(keyFromHeader_);
  up.forEach(r => Object.keys(r).forEach(k => { if (!keys.includes(k)) { keys.push(k); header.push((labels[k] || k) + ' (' + k + ')'); } }));
  const rows = data.slice(1).map(r => { const a = keys.map((_, i) => i < r.length ? r[i] : ''); return a; });
  const pi = keys.indexOf(pk);
  const idx = {}; rows.forEach((r, i) => idx[String(r[pi])] = i);
  const dels = {}; (del || []).forEach(k => dels[String(k)] = 1);
  up.forEach(r => {
    const line = keys.map(k => encode_(r[k]));
    const k = String(r[pk]);
    if (k in idx) rows[idx[k]] = line; else { idx[k] = rows.length; rows.push(line); }
  });
  const out = rows.filter(r => !dels[String(r[pi])]);
  const oldRows = data.length - 1;
  sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold').setBackground('#F2C500');
  if (out.length) {
    const rng = sh.getRange(2, 1, out.length, keys.length);
    rng.setNumberFormat('@');
    rng.setValues(out.map(r => r.map(v => typeof v === 'number' || typeof v === 'boolean' ? String(v) : v)));
  }
  if (oldRows > out.length) sh.getRange(2 + out.length, 1, oldRows - out.length, Math.max(keys.length, lastCol)).clearContent();
}

function writeMeta_(ss, meta) {
  const sh = ss.getSheetByName(META_SHEET);
  const cur = readMeta_(ss); Object.keys(meta).forEach(k => cur[k] = meta[k]);
  const rows = Object.keys(cur).map(k => [k, encode_(cur[k])]);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 2).clearContent();
  if (rows.length) { const r = sh.getRange(2, 1, rows.length, 2); r.setNumberFormat('@'); r.setValues(rows.map(x => [x[0], String(x[1])])); }
}

function normRows_(key, rows) {
  if (key === 'staff') return rows.map(n => ({name: n}));
  if (key === 'moves') return rows.map(r => Object.assign({_k: moveKey_(r)}, r));
  return rows;
}
function moveKey_(r) {
  const s = [r.ts, r.type, r.p, r.q, r.ref, r.u || ''].join('|');
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, s, Utilities.Charset.UTF_8)).slice(0, 16);
}

/* ---------------- API для клиента (через doPost) ---------------- */
function api_bootstrap() {
  const user = currentUser_();
  const ss = ss_();
  const st = readAll_(ss);
  const empty = !st.parts.length && !st.cars.length && !st.sups.length;
  return {user: user, state: empty ? null : st, rev: rev_(), backup: backupStatus_(), ssUrl: user.admin ? ss.getUrl() : ''};
}

function api_load() { currentUser_(); return {state: readAll_(ss_()), rev: rev_()}; }

/** Первая загрузка данных в пустую таблицу (демо или пустой склад). */
function api_init(state) {
  requireAdmin_();
  return withLock_(() => {
    const ss = ss_();
    Object.keys(TABLES).forEach(k => writeTable_(ss, k, normRows_(k, state[k] || []), []));
    const meta = {}; Object.keys(state).forEach(k => { if (!TABLES[k]) meta[k] = state[k]; });
    writeMeta_(ss, meta);
    return bump_();
  });
}

/** patch = {tables:{key:{up:[...], del:[...]}}, meta:{...}} */
function api_save(patch) {
  const user = currentUser_();
  return withLock_(() => {
    const ss = ss_();
    if (!user.admin && patch.meta && patch.meta.cfg) {
      const cur = readMeta_(ss).cfg || {};
      if (JSON.stringify(cur.roles || {}) !== JSON.stringify(patch.meta.cfg.roles || {})) throw new Error('Менять роли может только «' + APP.admin + '».');
    }
    Object.keys(patch.tables || {}).forEach(k => {
      if (!TABLES[k]) return;
      const t = patch.tables[k];
      writeTable_(ss, k, normRows_(k, t.up || []), t.del || []);
    });
    if (patch.meta && Object.keys(patch.meta).length) writeMeta_(ss, patch.meta);
    return {rev: bump_(), by: user.email};
  });
}

function api_rev() { return rev_(); }


/* ---------------- Настройки: пользователи и бэкап ---------------- */
function api_users() {
  requireAdmin_();
  const sh = ss_().getSheetByName(USERS_SHEET);
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues().filter(r => r[0] !== '')
    .map(r => ({email: String(r[0]).trim().toLowerCase(), name: String(r[1] || ''), role: String(r[2] || ''), active: !(r[3] === false || String(r[3]).toUpperCase() === 'FALSE')}));
}
function api_saveUsers(list) {
  const me = requireAdmin_();
  const roles = allowedRoles_();
  const seen = {};
  const rows = (list || []).map(u => {
    const email = String(u.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Неверный email: ' + email);
    if (seen[email]) throw new Error('Email повторяется: ' + email);
    seen[email] = 1;
    if (!roles.includes(u.role)) throw new Error('Неизвестная роль: ' + u.role);
    return [email, String(u.name || ''), u.role, u.active !== false];
  });
  const self = rows.find(r => r[0] === me.email);
  if (!self || self[2] !== APP.admin || !self[3]) throw new Error('Нельзя убрать у себя роль «' + APP.admin + '» или отключить себя.');
  return withLock_(() => {
    const sh = ss_().getSheetByName(USERS_SHEET);
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 4).clearContent();
    if (rows.length) sh.getRange(2, 1, rows.length, 4).setValues(rows);
    sh.getRange('C2:C500').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(roles, true).build());
    return rows.length;
  });
}
function backupCfg_() {
  const p = PropertiesService.getScriptProperties();
  return {hour: Number(p.getProperty('BACKUP_HOUR') || APP.backupHour), keepDays: Number(p.getProperty('KEEP_DAYS') || APP.keepDays), maxAge: Number(p.getProperty('MAX_AGE') || APP.maxAgeHours)};
}
function api_backupCfg() { requireAdmin_(); return backupCfg_(); }
function api_saveBackupCfg(c) {
  requireAdmin_();
  const hour = Math.round(Number(c.hour)), keep = Math.round(Number(c.keepDays)), age = Math.round(Number(c.maxAge));
  if (!(hour >= 0 && hour <= 23)) throw new Error('Час от 0 до 23');
  if (!(keep >= 7 && keep <= 365)) throw new Error('Хранение от 7 до 365 дней');
  if (!(age >= 25 && age <= 168)) throw new Error('Порог тревоги от 25 до 168 часов');
  PropertiesService.getScriptProperties().setProperties({BACKUP_HOUR: String(hour), KEEP_DAYS: String(keep), MAX_AGE: String(age)});
  installTriggers();
  return backupCfg_();
}

function api_backupNow() { const u = requireAdmin_(); return backupNow_('Вручную', u.email); }
function api_backups() {
  requireAdmin_();
  const sh = ss_().getSheetByName(BACKUP_SHEET);
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 8).getDisplayValues().reverse().slice(0, 60)
    .map(r => ({ts: r[0], status: r[1], reason: r[2], who: r[3], xlsx: r[4], json: r[5], kb: r[6], err: r[7]}));
}
/** JSON всех данных для скачивания на компьютер. */
function api_exportJson() { requireAdmin_(); return JSON.stringify({app: APP.name, exported: fmtDate_(new Date()), state: readAll_(ss_())}); }
/** Восстановление из JSON-копии в Drive. Перед восстановлением делается свежая копия. */
function api_restore(fileId) {
  const u = requireAdmin_();
  const data = JSON.parse(DriveApp.getFileById(fileId).getBlob().getDataAsString());
  backupNow_('Перед восстановлением', u.email);
  return withLock_(() => {
    const ss = ss_();
    Object.keys(TABLES).forEach(k => {
      const sh = ss.getSheetByName(TABLES[k][0]);
      if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent();
      writeTable_(ss, k, normRows_(k, data.state[k] || []), []);
    });
    const meta = {}; Object.keys(data.state).forEach(k => { if (!TABLES[k]) meta[k] = data.state[k]; });
    writeMeta_(ss, meta);
    return bump_();
  });
}

/* ---------------- Фото деталей и файлы счетов (Google Drive) ---------------- */
const PHOTO_FOLDER = 'Phinist WMS — фото и документы';
function photoFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('PHOTO_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const f = DriveApp.createFolder(PHOTO_FOLDER);
  props.setProperty('PHOTO_FOLDER_ID', f.getId());
  return f;
}
function saveFile_(b64, mime, name, desc, share) {
  const u = currentUser_();
  if (!b64) throw new Error('Пустой файл');
  if (b64.length > 20e6) throw new Error('Файл больше 15 МБ');
  const stamp = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd_HH-mm-ss');
  const blob = Utilities.newBlob(Utilities.base64Decode(b64), mime, String(name || stamp).replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 120));
  const f = photoFolder_().createFile(blob);
  f.setDescription((desc || '') + ' · ' + u.email + ' · ' + stamp);
  // Фото деталей открываем по ссылке, чтобы они показывались в приложении без лишних запросов. Если домен запрещает, отдаём через api_photoGet.
  if (share) { try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {} }
  return {id: f.getId(), url: f.getUrl()};
}
function api_photoUpload(b64, kind) {
  const stamp = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd_HH-mm-ss');
  return saveFile_(b64, 'image/jpeg', (kind || 'Фото') + ' ' + stamp + '.jpg', kind || 'Фото', true);
}
function api_fileUpload(b64, mime, name) { return saveFile_(b64, mime || 'application/octet-stream', name, 'Счёт поставщика', false); }
function api_photoGet(id) {
  currentUser_();
  const f = DriveApp.getFileById(id);
  const folderId = photoFolder_().getId();
  let ok = false; const it = f.getParents(); while (it.hasNext()) if (it.next().getId() === folderId) ok = true;
  if (!ok) throw new Error('Фото не найдено');
  return Utilities.base64Encode(f.getBlob().getBytes());
}

/* ---------------- Бэкап ---------------- */
function scheduledBackup() { backupNow_('По расписанию', 'триггер'); }
function backupWatchdog() {
  const s = backupStatus_();
  if (s.overdue) backupNow_('Догоняющий (пропущен плановый)', 'контроль');
}

function backupFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('BACKUP_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const f = DriveApp.createFolder(APP.folderName);
  props.setProperty('BACKUP_FOLDER_ID', f.getId());
  return f;
}

function backupNow_(reason, who) {
  const ss = ss_();
  const stamp = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd_HH-mm');
  const log = ss.getSheetByName(BACKUP_SHEET);
  try {
    const folder = backupFolder_();
    const url = 'https://docs.google.com/spreadsheets/d/' + ss.getId() + '/export?format=xlsx';
    const xlsx = UrlFetchApp.fetch(url, {headers: {Authorization: 'Bearer ' + ScriptApp.getOAuthToken()}, muteHttpExceptions: true});
    if (xlsx.getResponseCode() !== 200) throw new Error('Экспорт xlsx: HTTP ' + xlsx.getResponseCode());
    const fx = folder.createFile(xlsx.getBlob().setName('phinist-wms_' + stamp + '.xlsx'));
    const json = JSON.stringify({app: APP.name, exported: stamp, state: readAll_(ss)});
    const fj = folder.createFile('phinist-wms_' + stamp + '.json', json, 'application/json');
    prune_(folder);
    const kb = Math.round((fx.getSize() + fj.getSize()) / 1024);
    log.appendRow([fmtDate_(new Date()), 'OK', reason, who, fx.getUrl(), fj.getId(), kb, '']);
    PropertiesService.getScriptProperties().setProperty('LAST_BACKUP_OK', new Date().toISOString());
    return {ok: true, xlsx: fx.getUrl(), kb: kb};
  } catch (e) {
    log.appendRow([fmtDate_(new Date()), 'ОШИБКА', reason, who, '', '', '', String(e)]);
    const owner = PropertiesService.getScriptProperties().getProperty('OWNER_EMAIL');
    if (owner) MailApp.sendEmail(owner, 'Phinist WMS: бэкап не выполнен', 'Причина: ' + e + '\nТаблица: ' + ss.getUrl());
    throw e;
  }
}

function prune_(folder) {
  const limit = Date.now() - backupCfg_().keepDays * 864e5;
  const it = folder.getFiles();
  while (it.hasNext()) { const f = it.next(); if (f.getDateCreated().getTime() < limit) f.setTrashed(true); }
}

function backupStatus_() {
  const last = PropertiesService.getScriptProperties().getProperty('LAST_BACKUP_OK');
  const hours = last ? (Date.now() - new Date(last).getTime()) / 36e5 : null;
  return {last: last ? fmtDate_(new Date(last)) : '', hours: hours === null ? null : Math.round(hours), overdue: hours === null || hours > backupCfg_().maxAge,
          triggers: !!PropertiesService.getScriptProperties().getProperty('TRIGGERS_AT'), cfg: backupCfg_()};
}

/* ---------------- Служебное ---------------- */
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('Таблица занята другим сохранением, повторите через несколько секунд.');
  try { return fn(); } finally { lock.releaseLock(); }
}
function rev_() { return Number(PropertiesService.getScriptProperties().getProperty('REV') || 0); }
function bump_() { const r = rev_() + 1; PropertiesService.getScriptProperties().setProperty('REV', String(r)); return r; }
