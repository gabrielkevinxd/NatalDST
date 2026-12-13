// Capturas dos textos v3 (telemóvel paisagem 844x390): ecrã inicial solo, ecrã de grupo (sem campo de sala), placa final e "Jogo encerrado pelo anfitrião". Grava em verificacao\textos-v3\.
import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { startServer, ROOT, sleep } from './lib.mjs';
const OUT = path.join(ROOT, 'verificacao', 'textos-v3'); fs.mkdirSync(OUT, { recursive: true });
const PORT = parseInt(process.env.E2E_PORT, 10) || 3981;
const srv = await startServer(PORT, { FIXED_ROOM: 'DSTELECOM', INTRO_S: '3', COUNTDOWN_S: '2' });
const browser = await chromium.launch({ headless: true });
try {
  const mk = () => browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const ready = (p, sc) => p.waitForFunction(s => window.__fibra && window.__fibra.game.scene.isActive(s), sc, { timeout: 30000 });
  const solo = await (await mk()).newPage();
  await solo.goto(`http://127.0.0.1:${PORT}/`); await ready(solo, 'Title'); await sleep(1500);
  await solo.screenshot({ path: path.join(OUT, '1-inicio-solo.png') });
  // placa final (a cena de jogo mostra a placa quando a fibra chega)
  await solo.fill('#nome', 'Ana'); await solo.evaluate(() => { const g = window.__fibra.game; g.scene.start('Game'); });
  await ready(solo, 'Game'); await sleep(800);
  await solo.evaluate(() => { const s = window.__fibra.game.scene.getScene('Game'); s.sign.setScale(1, 1); s.player.setPosition(s.sign.x - 120, s.player.y); s.cameras.main.stopFollow(); s.cameras.main.scrollX = s.sign.x - 400; });
  await sleep(600); await solo.screenshot({ path: path.join(OUT, '3-placa-final.png') });
  const host = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await host.goto(`http://127.0.0.1:${PORT}/host`); await host.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 });
  const url = (await host.evaluate(() => window.__host.H.ready)).joinUrl;
  const ph = await (await mk()).newPage();
  await ph.goto(url); await ready(ph, 'Title'); await sleep(1500);
  await ph.screenshot({ path: path.join(OUT, '2-inicio-grupo.png') });
  await ph.fill('#nome', 'Ana'); await ph.press('#nome', 'Enter');
  await ph.waitForFunction(() => window.__fibra.MP.joined && window.__fibra.game.scene.isActive('MPLobby'), null, { timeout: 15000 });
  await host.waitForFunction(() => window.__host.state && window.__host.state.players.length === 1);
  await host.click('#btnStart'); await sleep(1500);
  await host.click('#btnEnd'); await sleep(300); await host.click('#btnEnd');
  await host.waitForFunction(() => window.__host.state && window.__host.state.phase === 'ended', null, { timeout: 20000 }); await sleep(1200);
  await host.screenshot({ path: path.join(OUT, '4-encerrado-host.png') });
  console.log('endReason:', await host.evaluate(() => document.getElementById('endReason').textContent));
  console.log('título grupo:', await ph.evaluate(() => window.__fibra.game.scene.getScene('Title') ? 'ok' : ''));
} finally { await browser.close(); srv.stop(); }
