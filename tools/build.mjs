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
// Apps Script при публикации вырезает из скриптов то, что считает комментариями «//…» и «/*…*/», и ошибается
// внутри строк и шаблонов: «//» в base64 логотипа и «image/*» съедали код до конца строки или до «*/»
// (ошибка «__wmsBoot is not a function»). Поэтому внутри <script> экранируем «/» там, где получаются «//» и «/*»,
// и проверяем, что после грубого вырезания всех комментариев скрипты остаются валидным JS.
html = html.replace(/(<script[^>]*>)([\s\S]*?)(<\/script>)/g, (m, a, body, z) => a + body
  .replace(/base64,[A-Za-z0-9+\/=]+/g, b => b.replace(/\//g, '\\/'))
  .replace(/:\/\//g, ':\\/\\/')
  .replace(/image\/\*/g, 'image\\/\\x2a') + z);
{
  const vm = await import('node:vm');
  const stripped = html.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  for (const m of stripped.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) {
    try { new vm.Script(m[1]); } catch (e) { throw new Error('Скрипт сломается в Apps Script (вырезание комментариев): ' + e.message); }
  }
}
writeFileSync(root + 'gas/index.html', html);
console.log('gas/index.html', Math.round(html.length / 1024), 'КБ');
