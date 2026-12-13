// Сборка gas/index.html из прототипа: встраивает логотип и адаптер Google Таблицы.
// Запуск: node tools/build.mjs
import {readFileSync, writeFileSync} from 'node:fs';
const root = new URL('..', import.meta.url).pathname;
let html = readFileSync(root + 'prototype/index.html', 'utf8');
const logo = 'data:image/png;base64,' + readFileSync(root + 'prototype/assets/phinist-logo.png').toString('base64');
html = html.replaceAll('src="assets/phinist-logo.png"', `src="${logo}"`);
const adapter = readFileSync(root + 'src/gas-adapter.js', 'utf8');
const mark = '<script>\nwindow.__wmsBoot=function(){';
if (!html.includes(mark)) throw new Error('Не найден основной скрипт прототипа');
html = html.replace(mark, `<script>\n${adapter}\n</script>\n${mark}`);
html = html.replace(/<meta name="claude:search"[^>]*>\n?/, '');
// Apps Script (HtmlService) вырезает и подменяет теги <title> по всей странице, даже внутри скриптов,
// и ломает JS (ошибка «__wmsBoot is not a function»). Внутри <script> прячем такие теги за \x74.
html = html.replace(/(<script[^>]*>)([\s\S]*?)(<\/script>)/g, (m, a, body, z) => a + body.replace(/<(\/?)title/gi, (t, sl) => '<' + (sl ? '\\/' : '') + '\\x74itle') + z);
writeFileSync(root + 'gas/index.html', html);
console.log('gas/index.html', Math.round(html.length / 1024), 'КБ');
