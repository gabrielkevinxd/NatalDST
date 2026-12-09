// Diagnóstico/verificação de responsividade: capturas de cada cena em vários dispositivos e orientações.
// uso: node resp-shots.mjs --prefix=antes|depois [--only=se,iphone14]
import { chromium } from 'playwright';
import path from 'node:path';
import { startServer, watchPage, SHOTS, sleep } from './lib.mjs';
const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
const arg = (k, d) => ((process.argv.find(a => a.startsWith('--' + k + '=')) || '').split('=')[1]) || d;
const prefix = arg('prefix', 'antes'), only = arg('only', '').split(',').filter(Boolean);
const UA_I = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const UA_A = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';
// w,h em retrato (a altura já descontada da barra do browser)
const DEV = [
  { id: 'se', w: 375, h: 667, dpr: 2, ua: UA_I, mobile: true },
  { id: 'iphone14', w: 390, h: 844, dpr: 3, ua: UA_I, mobile: true },
  { id: 'android', w: 412, h: 915, dpr: 2.6, ua: UA_A, mobile: true },
  { id: 'tablet', w: 768, h: 1024, dpr: 2, ua: UA_A, mobile: true },
  { id: 'desktop', w: 1080, h: 1920, dpr: 1, mobile: false, landscapeOnly: true }
].filter(d => !only.length || only.includes(d.id));
const SCENES = ['title', 'intro', 'game', 'pdo', 'end', 'mplobby', 'mpend'];
const bag = {};
const srv = await startServer(3931);
const browser = await chromium.launch({ headless: true, args: GPU });
const report = [];
async function goto(page, k) {
  await page.evaluate(k => {
    const f = window.__fibra, sm = f.game.scene;
    sm.getScenes(true).forEach(s => sm.stop(s.sys.settings.key));
    f.State.player = 'Maria Joana'; f.State.finished = false; f.State.pdoOpen = false;
    if (k === 'intro') sm.start('Intro');
    if (k === 'game') { sm.start('Game'); setTimeout(() => f.State.toast('PDO ligado! Puxa o cabo drop até à casa do Pai Natal.', 9000), 1200); }
    if (k === 'pdo') { sm.start('Game'); setTimeout(() => { sm.getScene('Game').scene.launch('PDO'); f.State.pdoOpen = true; }, 800); }
    if (k === 'end') { f.State.timeMs = 205000; f.State.deerHits = 1; f.State.remEnd = 22;
      localStorage.setItem('fibraNatalRanking', JSON.stringify(['Ana','Bruno','Carla','Diogo','Eva','Filipe','Gil','Helena','Inês'].map((n, i) => ({ id: 'x' + i, name: n, score: 900 - i * 37, timeMs: 180000 + i * 9000, ts: i })))); sm.start('End'); }
    if (k === 'mplobby') { const M = f.MP; M.joined = true; M.connected = true; M.name = 'Maria Joana'; M.phase = 'lobby'; M.n = 5; M.names = ['Maria Joana', 'Diogo', 'Bruno', 'Sara', 'Rui']; sm.start('MPLobby'); }
    if (k === 'mpend') { const M = f.MP; M.joined = true; M.connected = true; M.name = 'Maria Joana'; M.pid = 'p1'; M.phase = 'ended';
      M.results = ['Diogo', 'Maria Joana', 'Bruno', 'Sara', 'Rui', 'Ana', 'Luís', 'Marta', 'Nuno', 'Eva', 'Tiago'].map((n, i) => ({ id: n === 'Maria Joana' ? 'p1' : 'q' + i, name: n, pos: i + 1, arrival: i + 1, finished: i < 9, score: 900 - i * 40, timeMs: 190000 + i * 7000 }));
      M.ack = { place: 2, score: 860, timeMs: 197000, of: 11, parts: { time: 700, deer: 40, cable: 200 } }; sm.start('MPEnd'); }
  }, k);
}
for (const d of DEV) for (const ori of d.landscapeOnly ? ['paisagem'] : ['retrato', 'paisagem']) {
  const vp = ori === 'retrato' ? { width: d.w, height: d.h } : { width: d.h, height: d.w };
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: d.dpr, isMobile: d.mobile, hasTouch: d.mobile, userAgent: d.ua });
  const page = await ctx.newPage(); const label = d.id + '-' + ori; watchPage(page, label, bag);
  await page.goto('http://127.0.0.1:3931/?touch=' + (d.mobile ? 1 : 0), { waitUntil: 'load' });
  await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
  for (const k of SCENES) {
    if (k === 'title') { await page.fill('#nome', 'Maria Joana').catch(() => {}); await sleep(700); }
    else { if (k === 'mplobby' || k === 'mpend') { await page.evaluate(() => { try { window.__fibra.MP.room = window.__fibra.MP.room || 'TESTE'; } catch (e) {} }); } await goto(page, k); await sleep(k === 'game' ? 2500 : k === 'end' ? 3500 : 1500); }
    const file = path.join(SHOTS, `resp-${prefix}-${d.id}-${ori}-${k}.png`);
    await page.screenshot({ path: file });
    const m = await page.evaluate(() => { const c = window.__fibra.game.canvas.getBoundingClientRect(); return { cw: Math.round(c.width), ch: Math.round(c.height), cl: Math.round(c.left), ct: Math.round(c.top), iw: innerWidth, ih: innerHeight, sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight, rot: getComputedStyle(document.getElementById('rotate')).display }; });
    report.push({ label, k, ...m, scale: +(m.cw / 960).toFixed(2), fontMin12: +(12 * m.cw / 960).toFixed(1) });
  }
  await ctx.close();
}
await browser.close(); srv.stop();
console.log(report.filter(r => r.k === 'game' || r.k === 'title').map(r => `${r.label} ${r.k}: canvas ${r.cw}x${r.ch} @${r.cl},${r.ct} vp ${r.iw}x${r.ih} escala ${r.scale} (12px jogo = ${r.fontMin12}px reais) rot=${r.rot} scroll=${r.sw}x${r.sh}`).join('\n'));
console.log('erros:', JSON.stringify(bag).slice(0, 1500));
