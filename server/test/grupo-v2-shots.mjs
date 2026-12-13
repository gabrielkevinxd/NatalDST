// Capturas e verificações do fluxo de grupo v2 (história sincronizada antes da contagem, cena final antes do ranking, texto legível):
//   telemóvel paisagem 844x390 (Android) e iPhone SE paisagem (568x320), 1 ecrã principal 1920x1080. Grava em verificacao\grupo-v2\.
//   node grupo-v2-shots.mjs   (INTRO_S por omissão 20, como em produção; E2E_PORT muda a porta)
import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { startServer, watchPage, check, results, ROOT, fmt, sleep } from './lib.mjs';
import { KbDriver, TouchDriver, playLevel, readState } from './pilot.mjs';

const OUT = path.join(ROOT, 'verificacao', 'grupo-v2'); fs.mkdirSync(OUT, { recursive: true });
const PORT = parseInt(process.env.E2E_PORT, 10) || 3971, INTRO = parseInt(process.env.INTRO_S, 10) || 20;
const T0 = Date.now(), say = m => console.log(((Date.now() - T0) / 1000).toFixed(0).padStart(4) + 's  ' + m);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name) });
const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--autoplay-policy=no-user-gesture-required'];

const srv = await startServer(PORT, { INTRO_S: String(INTRO) });
const browser = await chromium.launch({ headless: true, args: GPU });
const bag = {};
const SPECS = [{ name: 'Ana', tag: '844x390', w: 844, h: 390 }, { name: 'Eva', tag: 'iphone-se', w: 568, h: 320 }];
try {
  const hctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } }), host = await hctx.newPage(); watchPage(host, 'host', bag);
  await host.goto(`http://127.0.0.1:${PORT}/host`);
  await host.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 });
  const url = (await host.evaluate(() => window.__host.H.ready)).joinUrl;
  const ph = [];
  for (const spec of SPECS) {
    const ctx = await browser.newContext({ viewport: { width: spec.w, height: spec.h }, screen: { width: spec.w, height: spec.h }, deviceScaleFactor: 2, hasTouch: true, isMobile: true,
      userAgent: spec.tag === 'iphone-se' ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1' : undefined });
    const page = await ctx.newPage(); watchPage(page, spec.name, bag);
    await page.goto(url); await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
    await page.fill('#nome', spec.name); await page.press('#nome', 'Enter');
    await page.waitForFunction(() => window.__fibra.MP.joined && window.__fibra.game.scene.isActive('MPLobby'), null, { timeout: 15000 });
    ph.push({ spec, ctx, page });
  }
  await sleep(1500);
  for (const p of ph) await shot(p.page, `lobby-${p.spec.tag}.png`);
  await host.waitForFunction(() => window.__host.state && window.__host.state.players.length === 2);
  say('lobby capturado; a começar a corrida (INTRO_S=' + INTRO + ')');

  // ---- início: história sincronizada
  for (const p of ph) await p.page.evaluate(() => { window.__seq = []; window.__gameAt = 0; let last = ''; setInterval(() => { const f = window.__fibra, sm = f.game.scene, sc = sm.getScenes(true).map(s => s.sys.settings.key).filter(k => k !== 'HUD' && k !== 'PDO').join('+'), it = sm.getScene('Intro');
    const k = sc + (sc === 'Intro' && it ? '#' + it.idx : ''); if (k !== last) { last = k; window.__seq.push({ t: Date.now() + f.MP.offset, k }); if (!window.__ackAt && f.MP.ack) window.__ackAt = Date.now() + f.MP.offset; }
    if (!window.__ackAt && f.MP.ack) window.__ackAt = Date.now() + f.MP.offset; const g = sm.getScene('Game'); if (!window.__gameAt && sm.isActive('Game') && g.controlEnabled) window.__gameAt = Date.now() + f.MP.offset; }, 20); });
  await host.click('#btnStart');
  await Promise.all(ph.map(p => p.page.waitForFunction(() => window.__fibra.game.scene.isActive('Intro'), null, { timeout: 4000 })));
  const hi = await host.evaluate(() => ({ intro: document.getElementById('count').classList.contains('intro'), txt: document.getElementById('storyTxt').textContent, vis: getComputedStyle(document.getElementById('story')).display }));
  check('ecrã principal mostra a história (painéis + legenda) durante a intro', hi.intro && hi.vis !== 'none' && hi.txt.length > 20, JSON.stringify(hi));
  await sleep(2200); for (const p of ph) await shot(p.page, `intro-painel1-${p.spec.tag}.png`); await shot(host, 'intro-ecra-principal.png');
  const st = await ph[0].page.evaluate(() => ({ start: window.__fibra.MP.startAt, intro: window.__fibra.MP.introMs, cd: window.__fibra.MP.cdMs }));
  check('o servidor reservou a intro: startAt − agora ≈ INTRO_S + contagem', st.intro === INTRO * 1000 && st.cd === 5000, JSON.stringify(st));
  await sleep(INTRO * 1000 * 0.4); for (const p of ph) await shot(p.page, `intro-painel2-${p.spec.tag}.png`);
  await sleep(INTRO * 1000 * 0.3); for (const p of ph) await shot(p.page, `intro-painel3-${p.spec.tag}.png`);
  await Promise.all(ph.map(p => p.page.waitForFunction(() => window.__fibra.game.scene.isActive('MPLobby') && window.__fibra.MP.startAt - window.__fibra.MP.now() < 4400, null, { timeout: 30000, polling: 50 })));
  await shot(ph[0].page, 'contagem-844x390.png'); await shot(ph[1].page, 'contagem-iphone-se.png');
  await Promise.all(ph.map(p => p.page.waitForFunction(() => window.__gameAt > 0, null, { timeout: 15000, polling: 20 })));
  const seq = await Promise.all(ph.map(p => p.page.evaluate(() => ({ seq: window.__seq, at: window.__gameAt, start: window.__fibra.MP.startAt, i0: window.__fibra.MP.introStart, ie: window.__fibra.MP.introEnd }))));
  for (let i = 0; i < ph.length; i++) {
    const s = seq[i], ks = s.seq.map(x => x.k);
    check(ph[i].spec.name + ': Intro#0 → #1 → #2 → MPLobby (contagem) → Game, por esta ordem', JSON.stringify(ks.filter(k => k !== 'Intro#-1')).includes('"Intro#0","Intro#1","Intro#2","MPLobby","Game"'), ks.join(' > '));
    const t1 = s.seq.find(x => x.k === 'Intro#1'), t2 = s.seq.find(x => x.k === 'Intro#2'), tl = s.seq.slice().reverse().find(x => x.k === 'MPLobby');   // o último MPLobby = a contagem
    const d = [t1.t - s.i0, t2.t - s.i0, tl.t - s.i0].map(v => Math.round(v / 100) / 10);
    check(ph[i].spec.name + ': painéis nos instantes do servidor (27 % / 61 % / 100 % da intro, ±0,7 s)', Math.abs(d[0] - INTRO * 0.27) < 0.7 && Math.abs(d[1] - INTRO * 0.61) < 0.7 && Math.abs(d[2] - INTRO) < 0.7, d.join(' / ') + ' s');
    check(ph[i].spec.name + ': ninguém parte antes do instante do servidor (controlo ativo ≥ startAt + 1,3 s)', s.at >= s.start + 1300 - 30, (s.at - s.start) + ' ms depois do startAt');
  }
  const spread = Math.max(...seq.map(s => s.at)) - Math.min(...seq.map(s => s.at));
  check('arranque sincronizado depois da intro: diferença ≤ 250 ms', spread <= 250, spread + ' ms');
  const voz = await Promise.all(ph.map(p => p.page.evaluate(() => window.__fibra.Voz.log.filter(e => e.ev === 'playing').map(e => e.id))));
  check('grupo v3: a história passa em SILÊNCIO nos telemóveis (nenhuma fala "playing")', voz.every(v => v.length === 0), JSON.stringify(voz));
  await sleep(500);

  // ---- corrida: ambos jogam; o primeiro a acabar vê a cena final e só depois o ranking
  const ac = new AbortController();
  const pilots = ph.map(p => playLevel(p.page, { driver: new KbDriver(p.page), style: { pause: p.spec.name === 'Eva' ? 700 : 0 }, signal: ac.signal, maxMs: 300000, verbose: p.spec.name }));
  const ana = ph[0].page;
  await ana.waitForFunction(() => window.__fibra.State.finished, null, { timeout: 300000, polling: 200 });
  const tFin = await ana.evaluate(() => Date.now() + window.__fibra.MP.offset);
  say('Ana terminou; a verificar que o resultado foi enviado já e a cena final passa antes do ranking');
  await ana.waitForFunction(() => window.__fibra.MP.ack, null, { timeout: 8000 });
  const ackT = await ana.evaluate(() => window.__ackAt);
  await ana.waitForFunction(() => window.__fibra.game.scene.isActive('End'), null, { timeout: 40000 });
  check('o finish foi enviado e confirmado ANTES da cena final começar (tempo e ranking certos)', ackT > 0 && ackT - tFin < 3000, 'ack ' + (ackT - tFin) + ' ms depois de chegar');
  await sleep(3500); await shot(ana, 'fim-cena-final-844x390.png');
  const ev0 = await ana.evaluate(() => ({ phase: window.__fibra.MP.phase, scenes: window.__fibra.game.scene.getScenes(true).map(s => s.sys.settings.key) }));
  check('com o resultado já confirmado a cena final continua (não salta para o ranking)', ev0.scenes.includes('End') && !ev0.scenes.includes('MPEnd'), JSON.stringify(ev0));
  // a Eva chega uns segundos depois da Ana: a ronda fecha (todos terminaram) enquanto a Ana ainda vê a cena final — o ranking chega, mas só se mostra depois dela
  await ana.waitForFunction(() => window.__fibra.MP.phase === 'ended' && window.__fibra.MP.results, null, { timeout: 10000 });
  const ev1 = await ana.evaluate(() => ({ scenes: window.__fibra.game.scene.getScenes(true).map(s => s.sys.settings.key) }));
  check('ranking final chegou durante a cena final e NÃO a corta (End ativo, MPEnd ainda não)', ev1.scenes.includes('End') && !ev1.scenes.includes('MPEnd'), JSON.stringify(ev1));
  await ana.waitForFunction(() => window.__fibra.game.scene.isActive('MPEnd'), null, { timeout: 20000 });
  const seqA = await ana.evaluate(() => window.__seq.map(x => x.k)), endAt = await ana.evaluate(() => { const q = window.__seq, e = q.find(x => x.k === 'End'), m = q.find(x => x.k === 'MPEnd'); return m.t - e.t; });
  check('Ana: Game → End → MPEnd (cena final primeiro, depois resultado/ranking)', /Game.*End.*MPEnd/.test(seqA.join('>')), seqA.join(' > '));
  check('a cena final dura o jingle e a leitura (≈ 6,5 s, sem voz no telemóvel)', endAt >= 5500 && endAt <= 9000, endAt + ' ms');
  const vA = await ana.evaluate(() => window.__fibra.Voz.log.filter(e => e.ev === 'playing').map(e => e.id));
  check('a "vitoria" NÃO toca no telemóvel (é do ecrã principal)', !vA.includes('vitoria') && vA.length === 0, JSON.stringify(vA));
  await sleep(1200);
  await shot(ana, 'ranking-844x390.png');
  const eva = ph[1].page; await eva.waitForFunction(() => window.__fibra.game.scene.isActive('MPEnd'), null, { timeout: 90000 }).catch(() => {});
  await sleep(800); await shot(eva, 'ranking-iphone-se.png');
  const evaScenes = await eva.evaluate(() => window.__fibra.game.scene.getScenes(true).map(s => s.sys.settings.key));
  say('Eva em ' + evaScenes.join('+'));
  ac.abort(); await Promise.allSettled(pilots);
  await shot(host, 'ranking-ecra-principal.png');
  await hctx.close(); for (const p of ph) await p.ctx.close();
} catch (e) { check('execução sem exceção', false, e.stack || String(e)); }
for (const k of ['console', 'pageerror', 'http', 'requestfailed']) check('zero ' + k, !(bag[k] || []).length, (bag[k] || []).slice(0, 4).join(' | '));
await browser.close(); srv.stop();
const bad = results.filter(r => !r.ok);
console.log(`\ngrupo-v2: ${results.length - bad.length}/${results.length} OK em ${fmt(Date.now() - T0)}`);
fs.writeFileSync(path.join(OUT, 'grupo-v2-resultado.json'), JSON.stringify(results, null, 1));
process.exit(bad.length ? 1 : 0);
