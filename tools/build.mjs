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
// Apps Script вырезает из страницы всё от «/*» до «*/», не глядя на строки. Поэтому «image/*» в шаблоне
// съедал кусок кода до ближайшего «*/» (ошибка «__wmsBoot is not a function»). Прячем «/*» внутри строк
// и проверяем, что после такой же грубой чистки скрипты остаются валидным JS.
html = html.replace(/image\/\*/g, 'image/\\x2a');
{
  const vm = await import('node:vm');
  const stripped = html.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of stripped.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) {
    try { new vm.Script(m[1]); } catch (e) { throw new Error('Скрипт сломается в Apps Script (вырезание /* */): ' + e.message); }
  }
}
writeFileSync(root + 'gas/index.html', html);
console.log('gas/index.html', Math.round(html.length / 1024), 'КБ');
