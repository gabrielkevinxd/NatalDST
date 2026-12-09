// Verificação da 2.ª ronda de responsividade (Title/Game/End): capturas + medição de sobreposições.
// uso: node resp-v2.mjs
import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { startServer, watchPage, SHOTS, sleep } from './lib.mjs';
const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
const UA_I = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const UA_A = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';
// viewport em paisagem (altura já sem a barra do browser)
const DEV = [
  { id: 'se', w: 667, h: 375, dpr: 2, ua: UA_I, mobile: true },
  { id: 'iphone14', w: 844, h: 390, dpr: 3, ua: UA_I, mobile: true },
  { id: 'android', w: 915, h: 412, dpr: 2.6, ua: UA_A, mobile: true },
  { id: 'tablet', w: 1024, h: 768, dpr: 2, ua: UA_A, mobile: true },
  { id: 'desktop', w: 1920, h: 1080, dpr: 1, mobile: false }
];
const bag = {}, report = [];
const srv = await startServer(3941);
const browser = await chromium.launch({ headless: true, args: GPU });
const ov = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

async function measure(page) {
  return page.evaluate(() => {
    const f = window.__fibra, sc = f.game.scene.getScene('Title'), c = f.game.canvas.getBoundingClientRect(), k = c.width / 960;
    const box = o => { const b = o.getBounds(); return { x: c.left + b.x * k, y: c.top + b.y * k, w: b.width * k, h: b.height * k }; };
    const i = document.getElementById('nome').getBoundingClientRect();
    const item = { input: { x: i.left, y: i.top, w: i.width, h: i.height },
      logo: { x: c.left + 285 * k, y: c.top + 12 * k, w: 390 * k, h: 92 * k },
      titulo: null, prompt: box(sc.form[0]), botao: box(sc.form[3]), dica: box(sc.form[5]) };
    sc.children.list.forEach(o => { if (o.type === 'Text' && /Fibra ótica na casa/.test(o.text)) item.titulo = box(o); });
    const vv = window.visualViewport;
    return { item, k: +k.toFixed(3), inp: { l: i.left, t: i.top, r: i.right, b: i.bottom }, ih: innerHeight, iw: innerWidth, vvh: vv ? vv.height : null };
  });
}
function overlaps(m) {
  const names = ['input', 'logo', 'prompt', 'botao', 'dica'], bad = [];
  for (let a = 0; a < names.length; a++) for (let b = a + 1; b < names.length; b++) if (ov(m.item[names[a]], m.item[names[b]])) bad.push(names[a] + '×' + names[b]);
  return bad;
}
for (const d of DEV) {
  const ctx = await browser.newContext({ viewport: { width: d.w, height: d.h }, deviceScaleFactor: d.dpr, isMobile: d.mobile, hasTouch: d.mobile, userAgent: d.ua });
  const page = await ctx.newPage(); watchPage(page, d.id, bag);
  await page.goto('http://127.0.0.1:3941/?touch=' + (d.mobile ? 1 : 0), { waitUntil: 'load' });
  await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
  await sleep(900);
  // 1) título, campo preenchido, sem foco
  await page.fill('#nome', 'Maria Joana').catch(() => {});
  await page.evaluate(() => document.getElementById('nome').blur());
  await sleep(700);
  let m = await measure(page);
  let bad = overlaps(m);
  await page.screenshot({ path: path.join(SHOTS, `resp-v2-${d.id}-paisagem-title.png`) });
  report.push({ d: d.id, cena: 'title', k: m.k, sobreposicoes: bad });
  // 2) teclado virtual simulado: visualViewport reduzido a ~45 % da altura + campo focado
  if (d.mobile) {
    await page.evaluate(() => {
      const h = Math.round(innerHeight * 0.45), l = [];
      Object.defineProperty(window, 'visualViewport', { configurable: true, value: { offsetTop: 0, height: h, width: innerWidth, addEventListener() {}, removeEventListener() {} } });
    });
    await page.evaluate(() => document.getElementById('nome').focus());
    await sleep(900);
    m = await measure(page);
    const logoOk = !ov(m.item.input, m.item.logo), aboveKb = m.inp.b <= m.vvh + 1;
    await page.screenshot({ path: path.join(SHOTS, `resp-v2-${d.id}-paisagem-title-teclado.png`) });
    report.push({ d: d.id, cena: 'title-teclado', vvh: m.vvh, inputBottom: Math.round(m.inp.b), logoLivre: logoOk, acimaDoTeclado: aboveKb, sobreposicoesLogo: ov(m.item.input, m.item.logo) });
    await page.evaluate(() => document.getElementById('nome').blur());
    // 3) rotação/resize: inverte o viewport e confirma que o campo segue o canvas
    await page.setViewportSize({ width: d.h, height: d.w }); await sleep(600);
    await page.setViewportSize({ width: d.w, height: d.h }); await sleep(900);
    m = await measure(page);
    report.push({ d: d.id, cena: 'title-depois-de-rodar', sobreposicoes: overlaps(m) });
  }
  // 4) Game (aviso inicial) e End
  await page.evaluate(() => { const f = window.__fibra, sm = f.game.scene; sm.getScenes(true).forEach(s => sm.stop(s.sys.settings.key)); f.State.player = 'Maria Joana'; sm.start('Game'); });
  await page.waitForFunction(() => window.__fibra.game.scene.isActive('Game'), null, { timeout: 15000 });
  await sleep(2200);
  await page.screenshot({ path: path.join(SHOTS, `resp-v2-${d.id}-paisagem-game.png`) });
  await page.evaluate(() => {
    const f = window.__fibra, sm = f.game.scene;
    sm.getScenes(true).forEach(s => sm.stop(s.sys.settings.key));
    f.State.timeMs = 205000; f.State.deerHits = 1; f.State.remEnd = 22; f.State.player = 'Maria Joana';
    localStorage.setItem('fibraNatalRanking', JSON.stringify(['Ana', 'Bruno', 'Carla', 'Diogo', 'Eva', 'Filipe', 'Gil', 'Helena', 'Inês'].map((n, i) => ({ id: 'x' + i, name: n, score: 900 - i * 37, timeMs: 180000 + i * 9000, ts: i }))));
    sm.start('End');
  });
  await sleep(4500);
  await page.screenshot({ path: path.join(SHOTS, `resp-v2-${d.id}-paisagem-end.png`) });
  await ctx.close();
}
await browser.close(); srv.stop();
console.log(report.map(r => JSON.stringify(r)).join('\n'));
console.log('erros:', JSON.stringify(bag).slice(0, 1500));
fs.writeFileSync(path.join(SHOTS, 'resp-v2-resultado.json'), JSON.stringify({ report, erros: bag }, null, 1));
