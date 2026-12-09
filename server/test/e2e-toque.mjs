// Partida individual completa num telemóvel emulado (iPhone SE em paisagem), só com toques:
// nome (campo tocado; o texto entra como o teclado virtual faria), JOGAR por toque, painéis por toque,
// jogo com multitoque nos botões do HUD, PDO por toque e ranking final.
import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { startServer, watchPage, check, results, SHOTS, fmt, sleep } from './lib.mjs';
import { TouchDriver, playLevel } from './pilot.mjs';
const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
const PORT = 3932;
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const srv = await startServer(PORT);
const browser = await chromium.launch({ headless: true, args: GPU });
const bag = {};
try {
  const ctx = await browser.newContext({ viewport: { width: 667, height: 375 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: UA });
  const page = await ctx.newPage(); watchPage(page, 'se', bag);
  const t0 = Date.now();
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
  const rect = () => page.evaluate(() => { const c = window.__fibra.game.canvas.getBoundingClientRect(); return { l: c.left, t: c.top, w: c.width, h: c.height }; });
  const tapG = async (gx, gy) => { const r = await rect(); await page.touchscreen.tap(r.l + gx * r.w / 960, r.t + gy * r.h / 540); };
  const box = await page.evaluate(() => { const b = document.getElementById('nome').getBoundingClientRect(); return { h: b.height }; });
  check('campo do nome com ≥ 44 px reais de altura', box.h >= 43.5, box.h + ' px');
  // toca no campo (abre o "teclado") e escreve o nome
  const nb = await page.evaluate(() => { const b = document.getElementById('nome').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
  await page.touchscreen.tap(nb.x, nb.y);
  await page.fill('#nome', 'Teste Toque');
  await page.screenshot({ path: path.join(SHOTS, 'resp-depois-toque-01-nome.png') });
  await page.evaluate(() => document.getElementById('nome').blur()); await sleep(300);
  await tapG(480, await page.evaluate(() => window.__fibra.game.scene.getScene('Title').form[3].y));   // JOGAR (posição real do botão)
  await page.waitForFunction(() => window.__fibra.game.scene.isActive('Intro'), null, { timeout: 10000 });
  check('JOGAR por toque abre a introdução', true);
  for (let i = 1; i <= 3; i++) {
    await sleep(1200);
    for (let k = 0; k < 8; k++) { await tapG(480, 270); await sleep(900); const done = await page.evaluate(() => window.__fibra.game.scene.isActive('Game')); if (done) break; }
  }
  await page.waitForFunction(() => window.__fibra.game.scene.isActive('Game'), null, { timeout: 15000 });
  await sleep(1500);
  await page.screenshot({ path: path.join(SHOTS, 'resp-depois-toque-02-jogo.png') });
  const cdp = await ctx.newCDPSession(page);
  const play = await playLevel(page, { driver: new TouchDriver(page, cdp), style: { pause: 400, avoidDeer: false, skipFirstRefill: true, mistakes: 0.3 }, maxMs: 420000, verbose: 'se' });
  check('chegou à casa do Pai Natal só com toques', play.finished, fmt(Date.now() - t0));
  await page.waitForFunction(() => window.__fibra.game.scene.isActive('End'), null, { timeout: 25000 });
  await sleep(3000);
  await page.screenshot({ path: path.join(SHOTS, 'resp-depois-toque-03-ranking.png') });
  const info = await page.evaluate(() => { const f = window.__fibra; return { rank: JSON.parse(localStorage.getItem('fibraNatalRanking') || '[]'), calc: f.calcScore(f.State.timeMs, f.State.deerHits, f.State.remEnd).total }; });
  check('ranking com o nome e a pontuação da fórmula', info.rank[0] && info.rank[0].name === 'Teste Toque' && info.rank[0].score === info.calc, JSON.stringify(info.rank[0]) + ' calc ' + info.calc);
  const sc = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, sh: document.documentElement.scrollHeight, ih: innerHeight }));
  check('sem scroll', sc.sw <= sc.iw && sc.sh <= sc.ih, JSON.stringify(sc));
  await ctx.close();
} catch (e) { check('execução sem exceção', false, e.stack || String(e)); }
for (const k of ['console', 'pageerror', 'http', 'requestfailed']) check('zero ' + k, !(bag[k] && bag[k].length), (bag[k] || []).slice(0, 5).join(' | '));
await browser.close(); srv.stop();
const bad = results.filter(r => !r.ok);
results.forEach(r => console.log((r.ok ? 'OK  ' : 'FALHA ') + r.name + (r.detail ? ' — ' + r.detail : '')));
console.log(`\nToque: ${results.length - bad.length}/${results.length} verificações OK`);
fs.writeFileSync(path.join(SHOTS, 'resp-toque-resultado.json'), JSON.stringify(results, null, 1));
process.exit(bad.length ? 1 : 0);
