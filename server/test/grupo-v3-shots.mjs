// Capturas do grupo v3 (telemóvel paisagem 844x390 e ecrã principal 1280x720) em verificacao\grupo-v3\:
//   inicio-grupo, lobby, intro-telemovel-1/2/3, intro-host-1/2/3 (+ intro-host-sem-som: o botão "Ativar som"), fim-cena-final, fim-ranking-telemovel, fim-ranking-host, encerramento-telemovel, encerramento-host.
// Corre o jogo a sério (INTRO_S = 20, como em produção): 1 jogador, ronda 1 até ao fim (cena final + ranking), ronda 2 encerrada pelo anfitrião.
//   node grupo-v3-shots.mjs   (E2E_PORT muda a porta)
import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { startServer, watchPage, check, results, ROOT, fmt, sleep } from './lib.mjs';
import { KbDriver, playLevel } from './pilot.mjs';

const OUT = path.join(ROOT, 'verificacao', 'grupo-v3'); fs.mkdirSync(OUT, { recursive: true });
const PORT = parseInt(process.env.E2E_PORT, 10) || 3993, INTRO = 20, F = [0.27, 0.61, 1];
const T0 = Date.now(), say = m => console.log(((Date.now() - T0) / 1000).toFixed(0).padStart(4) + 's  ' + m);
const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--autoplay-policy=no-user-gesture-required'];
const HT = 'shots-' + Math.random().toString(36).slice(2, 12) + '-token';
const srv = await startServer(PORT, { FIXED_ROOM: 'DSTELECOM', HOST_TOKEN: HT, INTRO_S: String(INTRO) });
const browser = await chromium.launch({ headless: true, args: GPU });
const bag = {};
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });
const srvNow = page => page.evaluate(() => Date.now() + (window.__host ? window.__host.H.offset : window.__fibra.MP.offset));
try {
  const hctx = await browser.newContext({ viewport: { width: 1280, height: 720 } }), host = await hctx.newPage(); watchPage(host, 'host', bag);
  await host.goto(`http://127.0.0.1:${PORT}/host#t=${HT}`);
  await host.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 });
  const url = (await host.evaluate(() => window.__host.H.ready)).joinUrl;
  const pctx = await browser.newContext({ viewport: { width: 844, height: 390 }, screen: { width: 844, height: 390 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const phone = await pctx.newPage(); watchPage(phone, 'telemóvel', bag);
  await phone.goto(url); await phone.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
  await sleep(1500); await shot(phone, 'inicio-grupo');
  await phone.fill('#nome', 'Ana'); await phone.press('#nome', 'Enter');
  await phone.waitForFunction(() => window.__fibra.MP.joined && window.__fibra.game.scene.isActive('MPLobby'), null, { timeout: 15000 });
  await host.waitForFunction(() => window.__host.state && window.__host.state.players.length === 1, null, { timeout: 8000 });
  await sleep(1500); await shot(phone, 'lobby'); await shot(host, 'lobby-host');

  /* ---------- ronda 1: história (host sem som → "Ativar som" → com som), contagem, corrida até ao fim ---------- */
  await host.evaluate(() => window.__host.H.ws.send(JSON.stringify({ t: 'host:start' })));   // sem clique: o som do ecrã principal fica por ativar (o botão "Começar corrida" é um gesto e ativá-lo-ia)
  await host.waitForFunction(() => document.body.dataset.phase === 'countdown' && window.__host.state.startAt > 0, null, { timeout: 5000 });
  const st = await host.evaluate(() => window.__host.state), i0 = st.startAt - st.cdMs - st.introMs;
  const at = async ms => { const w = i0 + ms - await srvNow(host); if (w > 0) await sleep(w); };
  await at(1000); await shot(host, 'intro-host-sem-som');
  const bt = await host.evaluate(() => ({ disp: getComputedStyle(document.getElementById('storySound')).display, unl: window.__host.Voz.unlocked }));
  check('antes de ativar o som o ecrã principal mostra o botão "Ativar som" e a história continua', bt.disp !== 'none' && !bt.unl);
  await host.click('#storySound'); await at(2600);
  await shot(host, 'intro-host-1'); await shot(phone, 'intro-telemovel-1');
  await at((F[0] + 0.12) * INTRO * 1000); await shot(host, 'intro-host-2'); await shot(phone, 'intro-telemovel-2');
  await at((F[1] + 0.2) * INTRO * 1000); await shot(host, 'intro-host-3'); await shot(phone, 'intro-telemovel-3');
  const played = await host.evaluate(() => window.__host.Voz.log.filter(e => e.ev === 'playing').map(e => e.id));
  check('o ecrã principal falou: intro_2 e intro_3 depois de o som ser ativado (intro_1 já tinha passado a meio do painel 1)', played.includes('intro_2') && played.includes('intro_3'), JSON.stringify(played));
  await phone.waitForFunction(() => window.__fibra.game.scene.isActive('Game') && window.__fibra.game.scene.getScene('Game').controlEnabled, null, { timeout: 30000 });
  const ac = new AbortController();
  const pilot = playLevel(phone, { driver: new KbDriver(phone), style: { pause: 0 }, signal: ac.signal, maxMs: 300000, verbose: 'Ana' });
  await sleep(15000); await shot(host, 'corrida-host');   // ecrã principal durante a corrida (pistas, sem pílula da sala)
  await phone.waitForFunction(() => window.__fibra.game.scene.isActive('End'), null, { timeout: 300000, polling: 250 });
  await sleep(3200); await shot(phone, 'fim-cena-final');
  const vozFim = await phone.evaluate(() => window.__fibra.Voz.log.filter(e => e.ev === 'playing').length);
  check('a cena final do telemóvel passa sem voz', vozFim === 0, vozFim + ' falas');
  await phone.waitForFunction(() => window.__fibra.game.scene.isActive('MPEnd'), null, { timeout: 20000 }); await sleep(1200);
  await shot(phone, 'fim-ranking-telemovel'); await shot(host, 'fim-ranking-host');
  const vh = await host.evaluate(() => window.__host.Voz.log.filter(e => e.ev === 'playing' && e.id === 'vitoria').length);
  check('o ecrã principal diz "Natal ligado!" (vitoria) quando alguém chegou à casa do Pai Natal', vh >= 1, vh + ' vezes');
  ac.abort(); await Promise.allSettled([pilot]);

  /* ---------- ronda 2: o anfitrião encerra o jogo ---------- */
  await host.click('#btnNew'); await host.waitForFunction(() => document.body.dataset.phase === 'lobby', null, { timeout: 8000 });
  await phone.waitForFunction(() => window.__fibra.game.scene.isActive('MPLobby'), null, { timeout: 10000 });
  await host.click('#btnStart');
  await phone.waitForFunction(() => window.__fibra.game.scene.isActive('Game') && window.__fibra.game.scene.getScene('Game').controlEnabled, null, { timeout: 45000, polling: 100 });
  await sleep(1500);
  await host.click('#btnEnd'); await sleep(300); await host.click('#btnEnd');
  await phone.waitForFunction(() => window.__fibra.game.scene.isActive('MPEnd') && window.__fibra.MP.reason === 'anfitriao', null, { timeout: 15000 }); await sleep(1200);
  await shot(phone, 'encerramento-telemovel'); await shot(host, 'encerramento-host');
  check('encerramento: o telemóvel e o ecrã principal dizem "Jogo encerrado pelo anfitrião"', (await host.textContent('#endReason')).trim() === 'Jogo encerrado pelo anfitrião' && await phone.evaluate(() => { const o = []; const w = x => { if (x && typeof x.text === 'string') o.push(x.text); if (x && x.list) x.list.forEach(w); }; window.__fibra.game.scene.getScene('MPEnd').children.list.forEach(w); return o.some(t => t.includes('Jogo encerrado')); }));
  await hctx.close(); await pctx.close();
} catch (e) { check('execução sem exceção', false, e.stack || String(e)); }
for (const k of ['console', 'pageerror', 'http', 'requestfailed']) check('zero ' + k, !(bag[k] || []).length, (bag[k] || []).slice(0, 4).join(' | '));
await browser.close(); srv.stop();
const bad = results.filter(r => !r.ok);
console.log(`\ngrupo-v3-shots: ${results.length - bad.length}/${results.length} OK em ${fmt(Date.now() - T0)}`);
fs.writeFileSync(path.join(OUT, 'grupo-v3-shots-resultado.json'), JSON.stringify(results, null, 1));
process.exit(bad.length ? 1 : 0);
