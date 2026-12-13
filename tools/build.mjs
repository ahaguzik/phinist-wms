// Сборка сайта (PWA) в dist/ из прототипа + генерация gas/Config.js из web/config.json.
// Запуск: node tools/build.mjs
import {readFileSync, writeFileSync, mkdirSync, cpSync, rmSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
const root = new URL('..', import.meta.url).pathname;
const read = p => readFileSync(root + p, 'utf8');
const cfg = JSON.parse(read('web/config.json'));

// 1. Настройки для сервера Apps Script (адрес сайта и Google Client ID)
writeFileSync(root + 'gas/Config.js', `// Создаётся автоматически из web/config.json (node tools/build.mjs). Не править вручную.\nconst WEB_CONFIG = ${JSON.stringify({appUrl: cfg.appUrl, clientId: cfg.clientId}, null, 2)};\n`);

// 2. Страница приложения
let html = read('prototype/index.html');
const mark = '<script>\nwindow.__wmsBoot=function(){';
if (!html.includes(mark)) throw new Error('Не найден основной скрипт прототипа');
const inject = `<script>window.__WMS_CFG=${JSON.stringify(cfg)};window.__WMS_GAS=true;</script>\n<script>\n${read('src/web-auth.js')}\n</script>\n<script>\n${read('src/data-adapter.js')}\n</script>\n`;
html = html.replace(mark, inject + mark);
html = html.replace(/<meta name="claude:search"[^>]*>\n?/, '');
html = html.replace('<meta name="viewport" content="width=device-width,initial-scale=1">', [
  '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">',
  '<link rel="manifest" href="manifest.webmanifest">',
  '<link rel="icon" type="image/png" href="icons/favicon.png">',
  '<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">',
  '<meta name="apple-mobile-web-app-capable" content="yes">',
  '<meta name="mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-title" content="Склад Phinist">',
  '<meta name="apple-mobile-web-app-status-bar-style" content="default">',
  '<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">',
  '<meta name="theme-color" content="#161b21" media="(prefers-color-scheme: dark)">',
  '<meta name="format-detection" content="telephone=no">'
].join('\n'));
html = html.replace('<title>Склад зоны ремонта</title>', '<title>Склад Phinist</title>');
html = html.replace('</style>', read('web/app.css') + '\n</style>');
for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
  try { new vm.Script(m[1]); } catch (e) { throw new Error('Ошибка в скрипте страницы: ' + e.message); }
}
const ver = createHash('sha1').update(html).digest('hex').slice(0, 10);

// 3. dist/
const out = root + 'dist/';
rmSync(out, {recursive: true, force: true});
mkdirSync(out + 'assets', {recursive: true});
writeFileSync(out + 'index.html', html);
cpSync(root + 'prototype/assets/phinist-logo.png', out + 'assets/phinist-logo.png');
cpSync(root + 'web/icons', out + 'icons', {recursive: true});
cpSync(root + 'web/manifest.webmanifest', out + 'manifest.webmanifest');
cpSync(root + 'web/privacy.html', out + 'privacy.html');
writeFileSync(out + 'sw.js', read('web/sw.js').replace('__BUILD__', ver));
writeFileSync(out + '.nojekyll', '');
console.log('dist/ готов, версия', ver, '·', Math.round(html.length / 1024), 'КБ', cfg.clientId ? '' : '· ВНИМАНИЕ: clientId не задан');
