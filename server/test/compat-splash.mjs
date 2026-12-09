// Auditoria: o que vê a pessoa enquanto o Phaser (script bloqueante no <head>) ainda está a descarregar numa rede lenta?
// Capturas com 2 s, 5 s e 9 s depois de abrir o URL (4G congestionada, CPU 6x). Não altera o jogo.
// uso: node compat-splash.mjs      resultado: verificacao\compat\compat-splash-*.png + compat-splash-resultado.json
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { startServer, ROOT, sleep } from './lib.mjs';

const OUT = path.join(ROOT, 'verificacao', 'compat'); fs.mkdirSync(OUT, { recursive: true });
const PORT = 3959;
const UA = 'Mozilla/5.0 (Linux; Android 11; SM-A125F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const srv = await startServer(PORT);
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 800, height: 360 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: UA });
const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page);
await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 300, downloadThroughput: 2e6 / 8, uploadThroughput: 2e6 / 32 });
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
const t0 = Date.now(), out = [];
await page.goto(`http://127.0.0.1:${PORT}/?sala=ABCD`, { waitUntil: 'commit' });
for (const [s, nome] of [[2, 'compat-splash-2s.png'], [5, 'compat-splash-5s.png'], [9, 'compat-splash-9s.png']]) {
  await sleep(Math.max(0, s * 1000 - (Date.now() - t0)));
  const info = await page.evaluate(() => ({ readyState: document.readyState, phaser: typeof Phaser !== 'undefined', fibra: !!window.__fibra, bodyBg: document.body ? getComputedStyle(document.body).backgroundColor : null, bodyTexto: document.body ? document.body.innerText.replace(/\s+/g, ' ').slice(0, 80) : null })).catch(e => ({ erro: String(e.message).slice(0, 80) }));
  await page.screenshot({ path: path.join(OUT, nome) }).catch(() => {});
  out.push({ aposSegundos: s, ...info }); console.log(JSON.stringify(out[out.length - 1]));
}
await browser.close(); srv.stop();
fs.writeFileSync(path.join(OUT, 'compat-splash-resultado.json'), JSON.stringify({ quando: new Date().toISOString(), rede: '2 Mbit/s, 300 ms', cpu: '6x', capturas: out }, null, 1));
