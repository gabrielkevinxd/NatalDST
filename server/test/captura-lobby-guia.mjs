// Captura do lobby do anfitrião (guia) com PUBLIC_URL de produção, para o QR mostrar o link público. node captura-lobby-guia.mjs
import { chromium } from 'playwright';
import path from 'node:path';
import { startServer, ROOT, sleep } from './lib.mjs';
const PORT = 3994, HT = 'guia-' + Math.random().toString(36).slice(2, 12) + '-token';
const srv = await startServer(PORT, { FIXED_ROOM: 'DSTELECOM', HOST_TOKEN: HT, PUBLIC_URL: process.env.GUIA_PUBLIC_URL || 'https://natal.devlopereu.com' });
const b = await chromium.launch({ headless: true });
try {
  const host = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await host.goto(`http://127.0.0.1:${PORT}/host#t=${HT}`);
  await host.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 });
  const r = await host.evaluate(() => window.__host.H.ready); console.log('joinUrl', r.joinUrl);
  const ph = await (await b.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true })).newPage();
  await ph.goto(`http://127.0.0.1:${PORT}/?sala=DSTELECOM`); await ph.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
  await sleep(1000); await ph.fill('#nome', 'Ana'); await ph.press('#nome', 'Enter');
  await host.waitForFunction(() => window.__host.state && window.__host.state.players.length === 1, null, { timeout: 10000 });
  await sleep(1500); await host.screenshot({ path: path.join(ROOT, 'docs', 'guia-evento', 'img', 'lobby-host.png') });
  console.log('joinUrl texto:', await host.locator('#joinUrl').textContent());
} finally { await b.close(); srv.stop(); process.exit(0); }
