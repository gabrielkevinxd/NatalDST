// Fase 1 online, ponto 3: modo SOLO contra produção, telemóvel emulado na horizontal, rede 4G (150 ms, ~5 Mbps), bot por toques.
// Uso: node online-solo.mjs [--url=https://natal.devlopereu.com] [--perfil=android|iphone|ambos]
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { watchPage, check, results, SHOTS, fmt, sleep } from './lib.mjs';
import { TouchDriver, playLevel } from './pilot.mjs';
const arg = (k, d) => (process.argv.find(a => a.startsWith('--' + k + '=')) || '--' + k + '=' + d).split('=')[1];
const URL_ = arg('url', 'https://natal.devlopereu.com').replace(/\/$/, '');
const which = arg('perfil', 'ambos');
const OUT = path.join(SHOTS, 'online'); fs.mkdirSync(OUT, { recursive: true });
// WebKit não está instalado: iPhone = Chromium com o UA/viewport/DPR de iPhone
const PERFIS = {
  iphone: { viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' },
  android: { viewport: { width: 915, height: 412 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36' },
};
const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
const browser = await chromium.launch({ headless: true, args: GPU });
const bag = {}, perf = {};
async function run(label) {
  const ctx = await browser.newContext(PERFIS[label]);
  const page = await ctx.newPage(); watchPage(page, label, bag);
  let wire = 0, nreq = 0;
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 5e6 / 8, uploadThroughput: 5e6 / 8 });
  cdp.on('Network.loadingFinished', e => { wire += e.encodedDataLength || 0; nreq++; });
  const t0 = Date.now();
  await page.goto(URL_ + '/', { waitUntil: 'load', timeout: 90000 });
  await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 60000 });
  perf[label] = { tituloMs: Date.now() - t0, wireTituloMB: +(wire / 1e6).toFixed(2), pedidosTitulo: nreq };
  check(label + ': ecrã inicial carregou em 4G', true, fmt(perf[label].tituloMs) + ', ' + perf[label].wireTituloMB + ' MB, ' + nreq + ' pedidos');
  await page.screenshot({ path: path.join(OUT, `solo-${label}-01-titulo.png`) });
  const rect = () => page.evaluate(() => { const c = window.__fibra.game.canvas.getBoundingClientRect(); return { l: c.left, t: c.top, w: c.width, h: c.height }; });
  const tapG = async (gx, gy) => { const r = await rect(); await page.touchscreen.tap(r.l + gx * r.w / 960, r.t + gy * r.h / 540); };
  const nb = await page.evaluate(() => { const b = document.getElementById('nome').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
  await page.touchscreen.tap(nb.x, nb.y);
  await page.fill('#nome', 'TESTE-' + label);
  await page.evaluate(() => document.getElementById('nome').blur()); await sleep(300);
  await page.screenshot({ path: path.join(OUT, `solo-${label}-02-nome.png`) });
  await tapG(480, await page.evaluate(() => window.__fibra.game.scene.getScene('Title').form[3].y));
  await page.waitForFunction(() => window.__fibra.game.scene.isActive('Intro'), null, { timeout: 20000 });
  check(label + ': JOGAR abre a introdução', true);
  for (let i = 1; i <= 3; i++) {
    await sleep(1500);
    if (i === 2) await page.screenshot({ path: path.join(OUT, `solo-${label}-03-intro.png`) });
    for (let k = 0; k < 10; k++) { await tapG(480, 270); await sleep(1000); if (await page.evaluate(() => window.__fibra.game.scene.isActive('Game'))) break; }
  }
  await page.waitForFunction(() => window.__fibra.game.scene.isActive('Game'), null, { timeout: 20000 });
  await sleep(1500);
  await page.screenshot({ path: path.join(OUT, `solo-${label}-04-jogo.png`) });
  const play = await playLevel(page, { driver: new TouchDriver(page, cdp), style: { pause: 400, avoidDeer: false, skipFirstRefill: true, mistakes: 0.3 }, maxMs: 420000, verbose: label });
  check(label + ': chegou à casa do Pai Natal', play.finished, fmt(Date.now() - t0));
  await page.waitForFunction(() => window.__fibra.game.scene.isActive('End'), null, { timeout: 40000 });
  await sleep(3000);
  await page.screenshot({ path: path.join(OUT, `solo-${label}-05-fim.png`) });
  const info = await page.evaluate(() => { const f = window.__fibra; return { rank: JSON.parse(localStorage.getItem('fibraNatalRanking') || '[]'), calc: f.calcScore(f.State.timeMs, f.State.deerHits, f.State.remEnd).total, bad: f.Voz.log.filter(e => ['error', 'fail'].includes(e.ev)), mp: f.MP.active }; });
  check(label + ': cena final + ranking local com a pontuação da fórmula', info.rank[0] && info.rank[0].score === info.calc && info.rank[0].name === 'TESTE-' + label, JSON.stringify(info.rank[0]));
  check(label + ': voz sem error/fail e modo grupo inativo', info.bad.length === 0 && info.mp === false, JSON.stringify(info.bad));
  perf[label].totalWireMB = +(wire / 1e6).toFixed(2); perf[label].pedidos = nreq; perf[label].duracaoS = Math.round((Date.now() - t0) / 1000);
  await ctx.close();
}
for (const l of Object.keys(PERFIS)) if (which === 'ambos' || which === l) {
  try { await run(l); } catch (e) { check(l + ': execução sem exceção', false, e.stack || String(e)); }
}
for (const k of ['console', 'pageerror', 'http', 'requestfailed']) check('zero ' + k, !(bag[k] && bag[k].length), (bag[k] || []).slice(0, 5).join(' | '));
await browser.close();
const bad = results.filter(r => !r.ok);
console.log('\nPerf:', JSON.stringify(perf));
console.log(`Solo online: ${results.length - bad.length}/${results.length} verificações OK`);
fs.writeFileSync(path.join(OUT, 'solo-resultado.json'), JSON.stringify({ results, perf, bag }, null, 1));
process.exit(bad.length ? 1 : 0);
