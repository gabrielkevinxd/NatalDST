// Auditoria: num telemóvel lento (poucos FPS) o jogador anda mais devagar? (justiça do ranking em grupo)
// Segura ▶ durante 3 s (a partir de x=1000, troço livre) (toque real por CDP) com o CPU limitado a 1x / 4x / 6x e mede a distância percorrida e o tempo de jogo contado.
// uso: node compat-vel.mjs      resultado: verificacao\compat\compat-vel-resultado.json
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { startServer, ROOT, sleep } from './lib.mjs';

const OUT = path.join(ROOT, 'verificacao', 'compat'); fs.mkdirSync(OUT, { recursive: true });
const PORT = 3958;
const UA = 'Mozilla/5.0 (Linux; Android 11; SM-A125F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
const srv = await startServer(PORT);
const browser = await chromium.launch({ headless: true, args: GPU });
const rows = [];
for (const cpu of [1, 4, 6]) {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 360 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: UA });
  const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  await page.goto(`http://127.0.0.1:${PORT}/?touch=1`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 120000 });
  await page.evaluate(() => { const f = window.__fibra, sm = f.game.scene; sm.getScenes(true).forEach(s => sm.stop(s.sys.settings.key)); f.State.player = 'Teste'; sm.start('Game'); });
  await page.waitForFunction(() => { const g = window.__fibra.game.scene.getScene('Game'); return g && g.controlEnabled; }, null, { timeout: 120000 });
  await page.evaluate(() => { const g = window.__fibra.game.scene.getScene('Game'); g.player.setPosition(1000, 420); g.player.body.setVelocity(0, 0); });   // troço livre (sem troncos/pedras/renas até x≈2250)
  await sleep(1500);
  const r = await page.evaluate(() => { const c = window.__fibra.game.canvas.getBoundingClientRect(); return { l: c.left, t: c.top, w: c.width, h: c.height }; });
  const st = () => page.evaluate(() => { const g = window.__fibra.game.scene.getScene('Game'); return { x: g.player.body.center.x, elapsed: g.elapsed, t: performance.now() }; });
  const s0 = await st();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: r.l + 190 * r.w / 960, y: r.t + 452 * r.h / 540, id: 1 }] });
  await sleep(3000);
  const s1 = await st();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const wall = (s1.t - s0.t) / 1000, dx = s1.x - s0.x, el = (s1.elapsed - s0.elapsed) / 1000;
  rows.push({ cpu: cpu + 'x', parede_s: +wall.toFixed(2), tempoDeJogoContado_s: +el.toFixed(2), distancia_px: Math.round(dx), velocidade_px_s: Math.round(dx / wall), velocidadeNominal_px_s: 175 });
  console.log(JSON.stringify(rows[rows.length - 1]));
  await ctx.close();
}
await browser.close(); srv.stop();
const base = rows[0].velocidade_px_s;
const j = { quando: new Date().toISOString(), aviso: 'Chromium emulado, GPU de secretária, CPU abrandado por multiplicador (não é um modelo de telemóvel).', medicoes: rows, relativoAo1x: rows.map(r => r.cpu + ': ' + Math.round(100 * r.velocidade_px_s / base) + ' %') };
fs.writeFileSync(path.join(OUT, 'compat-vel-resultado.json'), JSON.stringify(j, null, 1));
console.log(JSON.stringify(j.relativoAo1x));
