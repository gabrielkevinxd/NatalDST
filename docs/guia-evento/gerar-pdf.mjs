// Gera os PDFs a partir de index.html. Uso: node gerar-pdf.mjs
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
const require = createRequire(new URL('../../tools/package.json', import.meta.url));
const { chromium } = require('playwright');
const dir = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(dir, '..');
const b = await chromium.launch(); const pg = await b.newPage();
await pg.goto(pathToFileURL(path.join(dir, 'index.html')).href); await pg.waitForLoadState('load');
// cartaz sempre na última página
await pg.evaluate(() => { const c = document.querySelector('.cartaz'); document.body.appendChild(c); });
const foot = `<div style="width:100%;font-size:8px;font-family:Verdana,sans-serif;color:#8a9aa6;padding:0 15mm;display:flex;justify-content:space-between"><span>Guia do Evento de Natal · DSTELECOM</span><span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span></div>`;
await pg.pdf({ path: path.join(out, 'Guia-Evento-Natal-DSTELECOM.pdf'), format: 'A4', printBackground: true, margin: { top: '0', bottom: '0', left: '0', right: '0' }, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: foot });
await pg.evaluate(() => { document.querySelectorAll('.page:not(.cartaz)').forEach(e => e.remove()); });
await pg.pdf({ path: path.join(out, 'Cartaz-QR-Natal-DSTELECOM.pdf'), format: 'A4', printBackground: true, margin: { top: '0', bottom: '0', left: '0', right: '0' } });
await b.close(); console.log('ok');
