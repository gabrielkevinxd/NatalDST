// Prova, com browsers reais (Chromium, emulação de iPhone/Pixel), das correções do telemóvel (index.html) e do ecrã principal (host.html):
//   rotação no iPhone · desbloqueio de áudio iOS (antes/depois) · Wake Lock + vídeo de reserva · ligação "zombie" (antes/depois) · reconexão ao voltar ao primeiro plano
//   no_room: tenta ~60 s e recupera depois de um kill -9 · 4000 sem guerra de substituições · login: falha de rede ≠ "sem login" · host: 4000, link de recuperação, ?nova=1,
//   HOST_TOKEN, 300 fichas no lobby, paginação do ranking (antes/depois), aviso de PUBLIC_URL privado
//   sala fixa DSTELECOM: #t=TOKEN, recuperação, nova (limpar), nome da sala no ecrã principal e no telemóvel (?sala=Ds-Telecom)
//   node correcoes-cliente.mjs           → verificacao\correcoes\correcoes-cliente.json + capturas
import { chromium, devices } from 'playwright';
import WebSocket from 'ws';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, check, results, sleep, ROOT, SHOTS } from './lib.mjs';

const OUT = path.join(SHOTS, 'correcoes'); fs.mkdirSync(OUT, { recursive: true });
// "ANTES": a pilha ORIGINAL (server.backup3.mjs, auth.backup.mjs, index.backup8.html, host.backup3.html) a correr num servidor à parte, numa pasta temporária
// (um documento servido por route.fulfill não pode abrir WebSockets para 127.0.0.1: o Chromium bloqueia por 'local network access', por isso é um servidor a sério)
import { spawn } from 'node:child_process';
async function startOldStack(port, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fibra-antes-')); fs.mkdirSync(path.join(dir, 'server', 'vendor'), { recursive: true });
  const cp = (a, b) => fs.copyFileSync(path.join(ROOT, a), path.join(dir, b));
  cp('server/server.backup3.mjs', 'server/server.mjs'); cp('server/auth.backup.mjs', 'server/auth.mjs'); cp('server/package.json', 'server/package.json'); cp('server/vendor/phaser.min.js', 'server/vendor/phaser.min.js'); cp('index.backup8.html', 'index.html'); cp('host.backup3.html', 'host.html');
  fs.symlinkSync(path.join(ROOT, 'server', 'node_modules'), path.join(dir, 'server', 'node_modules'), 'junction'); fs.symlinkSync(path.join(ROOT, 'audio'), path.join(dir, 'audio'), 'junction');
  const log = fs.openSync(path.join(dir, 'servidor.log'), 'w');
  const child = spawn(process.execPath, [path.join(dir, 'server', 'server.mjs')], { cwd: path.join(dir, 'server'), env: Object.assign({}, process.env, { PORT: String(port), DATA_DIR: path.join(dir, 'data') }, env), stdio: ['ignore', log, log] });
  for (let i = 0; i < 60; i++) { try { if ((await fetch('http://127.0.0.1:' + port + '/healthz')).ok) return { base: 'http://127.0.0.1:' + port, stop: () => { try { child.kill(); } catch (e) {} } }; } catch (e) {} await sleep(150); }
  throw new Error('servidor antigo não arrancou');
}
const browser = await chromium.launch({ headless: true, args: ['--host-resolver-rules=MAP fibra.test 127.0.0.1'] });
const bag = [];
const dataDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fibra-cli-'));
const dev = name => { const { defaultBrowserType, ...r } = devices[name]; return r; };   // o descritor do iPhone traz defaultBrowserType: 'webkit', que o Chromium não aceita como opção
const L = dev('Pixel 7');
const phoneCtx = (extra = {}) => browser.newContext(Object.assign({}, L, { viewport: { width: 844, height: 390 }, screen: { width: 844, height: 390 }, deviceScaleFactor: 1 }, extra));
const watch = (page, label) => { page.on('pageerror', e => bag.push(label + ': ' + e.message)); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_|net::|WebSocket connection/.test(m.text())) bag.push(label + ' console: ' + m.text()); }); };
const open = port => new Promise((res, rej) => { const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws', { perMessageDeflate: false }); ws.msgs = []; ws.closed = null; ws.on('message', d => ws.msgs.push(JSON.parse(d.toString()))); ws.on('open', () => res(ws)); ws.on('error', rej); ws.on('close', c => { ws.closed = c; }); });
const J = (ws, o) => ws.send(JSON.stringify(o));
const wait = async (ws, pred, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { const m = ws.msgs.find(pred); if (m) return m; await sleep(30); } return null; };
const last = (ws, t) => { for (let i = ws.msgs.length - 1; i >= 0; i--) if (ws.msgs[i].t === t) return ws.msgs[i]; return null; };
async function mkHost(port, extra = {}) { const h = await open(port); J(h, Object.assign({ t: 'host:create' }, extra)); const ready = await wait(h, m => m.t === 'h:ready' || m.t === 'error'); return { h, ready }; }
async function joinPhone(ctx, base, room, name) {
  const page = await ctx.newPage(); watch(page, 'tel-' + name); await page.goto(`${base}/?sala=${room}`);
  await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
  await page.fill('#nome', name); await page.press('#nome', 'Enter');
  await page.waitForFunction(() => window.__fibra.MP.joined && window.__fibra.game.scene.isActive('MPLobby'), null, { timeout: 15000 });
  return page;
}
const mp = (page, fn) => page.evaluate(fn);

/* ===================== 1. aviso de rotação por sistema (iPhone não tem fullscreen/orientation.lock) ===================== */
{
  console.log('— Rotação: instrução certa em cada sistema —');
  const srv = await startServer(3640, {}), base = 'http://127.0.0.1:3640';
  for (const [label, device] of [['iphone', dev('iPhone 13')], ['pixel', dev('Pixel 7')]]) {
    const ctx = await browser.newContext(device), page = await ctx.newPage(); watch(page, 'rot-' + label); await page.goto(base + '/?sala=ABCD'); await page.waitForFunction(() => window.__fibra, null, { timeout: 30000 });
    const d = await page.evaluate(() => { const q = s => getComputedStyle(document.querySelector(s)).display; return { rotate: q('#rotate'), ios: q('#rotate .dica.ios'), and: q('#rotate .dica.android'), btn: q('#rodarBtn'), cls: document.documentElement.className }; });
    await page.screenshot({ path: path.join(OUT, 'rotacao-' + label + '.png') });
    if (label === 'iphone') check('iPhone em retrato: aviso com a instrução do Centro de Controlo (cadeado de rotação) e SEM o botão inútil de ecrã inteiro', d.rotate === 'flex' && d.ios === 'block' && d.and === 'none' && d.btn === 'none' && /\bios\b/.test(d.cls), JSON.stringify(d));
    else check('Android em retrato: aviso com a instrução da rotação automática e o botão de ecrã inteiro', d.rotate === 'flex' && d.and === 'block' && d.ios === 'none' && d.btn !== 'none' && /\bandroid\b/.test(d.cls), JSON.stringify(d));
    if (label === 'iphone') { await page.setViewportSize({ width: 844, height: 390 }); await sleep(300); const g = await page.evaluate(() => getComputedStyle(document.querySelector('#rotate')).display); check('...e o aviso desaparece sozinho quando o telemóvel passa a paisagem (sem ficar preso)', g === 'none', 'display ' + g); }
    await ctx.close();
  }
  // último recurso: iPhone com o cadeado de orientação e sem maneira de o desligar → jogar na vertical (jogo mais pequeno), sem ficar preso
  {
    const H = await mkHost(3640), ctx = await browser.newContext(dev('iPhone 13')), page = await ctx.newPage(); watch(page, 'vertical');
    await page.goto(`${base}/?sala=${H.ready.room}`); await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
    await page.click('#verticalBtn'); await sleep(700);
    const v = await page.evaluate(() => { const c = window.__fibra.game.canvas.getBoundingClientRect(); return { rotate: getComputedStyle(document.getElementById('rotate')).display, w: Math.round(c.width), h: Math.round(c.height), iw: innerWidth, ih: innerHeight, cls: document.documentElement.className }; });
    await page.screenshot({ path: path.join(OUT, 'vertical-titulo.png') });
    await page.fill('#nome', 'Vertical'); await page.press('#nome', 'Enter'); await page.waitForFunction(() => window.__fibra.MP.joined && window.__fibra.game.scene.isActive('MPLobby'), null, { timeout: 15000 }); await sleep(500);
    await page.screenshot({ path: path.join(OUT, 'vertical-lobby.png') });
    check('último recurso: "Não consigo rodar → jogar na vertical" esconde o aviso, o jogo ocupa a largura do ecrã (mais pequeno) e dá para entrar na sala (nunca fica preso)', v.rotate === 'none' && v.w >= v.iw - 2 && v.h < v.ih && /vertical/.test(v.cls), JSON.stringify(v));
    await page.reload(); await page.waitForFunction(() => window.__fibra && window.__fibra.MP.joined, null, { timeout: 20000 }); const after = await page.evaluate(() => getComputedStyle(document.getElementById('rotate')).display);
    check('...e a escolha fica guardada na sessão (recarregar a página não volta a prender no aviso)', after === 'none', 'display ' + after);
    H.h.close(); await ctx.close();
  }
  srv.stop();
}

/* ===================== 2. desbloqueio de áudio iOS (antes/depois com a regra do iOS emulada) ===================== */
{
  console.log('— Áudio iOS: AudioContext só retoma dentro de touchend/click —');
  const srv = await startServer(3641, {}), base = 'http://127.0.0.1:3641', oldStack = await startOldStack(3651);
  const IOS_RULE = () => {   // emula a regra do WebKit: os contextos nascem suspensos e resume() só funciona durante touchend/click/keydown (não em pointerdown/touchstart nem fora de um evento)
    window.__inGesture = false; window.__resumeDenied = 0;
    const on = () => { window.__inGesture = true; setTimeout(() => { window.__inGesture = false; }, 0); };
    ['touchend', 'click', 'keydown', 'dblclick'].forEach(ev => window.addEventListener(ev, on, true));
    const AC = window.AudioContext;
    function IOSAC(...a) { const c = new AC(...a); c.suspend(); const orig = c.resume.bind(c); c.resume = () => window.__inGesture ? orig() : (window.__resumeDenied++, Promise.reject(new DOMException('NotAllowedError', 'NotAllowedError'))); return c; }
    IOSAC.prototype = AC.prototype; window.AudioContext = IOSAC;
  };
  const tapCenter = async page => { const r = await page.evaluate(() => { const c = window.__fibra.game.canvas.getBoundingClientRect(), by = window.__fibra.game.scene.getScene('Title').form[3].y; return { x: c.left + c.width / 2, y: c.top + by * c.height / 540 }; }); await page.touchscreen.tap(r.x, r.y); await sleep(600); };   // toca no botão ENTRAR NA SALA (o Phaser trata o pointerdown fora do gesto do DOM e chama Sfx.init)
  for (const [label, old] of [['antes (index.backup8.html)', true], ['depois (index.html corrigido)', false]]) {
    const ctx = await browser.newContext(Object.assign({}, dev('iPhone 13'), { viewport: { width: 844, height: 390 }, screen: { width: 844, height: 390 } })); await ctx.addInitScript(IOS_RULE);
    const page = await ctx.newPage(); await page.goto((old ? oldStack.base : base) + '/?sala=ABCD'); await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
    await tapCenter(page); await page.touchscreen.tap(30, 30); await sleep(400);
    const st = await page.evaluate(() => ({ state: Sfx.ctx && Sfx.ctx.state, denied: window.__resumeDenied, gestured: !!Sfx.gestured }));
    if (old) check('ANTES: com a regra do iOS o áudio dos efeitos fica suspenso depois de tocar no ecrã (Phaser trata o toque fora do gesto)', st.state !== 'running', JSON.stringify(st));
    else check('DEPOIS: o desbloqueio no DOM (touchend/click, em captura) põe o AudioContext a "running" no primeiro toque', st.state === 'running' && st.gestured, JSON.stringify(st));
    if (!old) {
      await page.evaluate(() => { Sfx.ctx.suspend(); }); await sleep(300);   // chamada/Siri/alarme: o iOS suspende ("interrupted") o contexto
      const s1 = await page.evaluate(() => Sfx.ctx.state); await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await sleep(600);
      const s2 = await page.evaluate(() => Sfx.ctx.state);
      await page.evaluate(() => { Sfx.ctx.suspend(); }); await sleep(300); await page.touchscreen.tap(60, 60); await sleep(500); const s3 = await page.evaluate(() => Sfx.ctx.state);
      check('DEPOIS: se o contexto for interrompido volta a "running" no próximo toque (e onstatechange tenta retomar)', s1 !== 'running' && s3 === 'running', `suspenso→${s1}; após visibilitychange (sem gesto)→${s2}; após toque→${s3}`);
      await page.evaluate(() => { Sfx.ctx.suspend(); }); await sleep(1800);
      const shown = await page.evaluate(() => ({ cls: document.documentElement.className, on: document.getElementById('somDica').classList.contains('on') }));
      check('DEPOIS: no iOS, se o áudio continuar parado aparece "Toca aqui para ativar o som"', /\bios\b/.test(shown.cls) && shown.on, JSON.stringify(shown));
      await page.screenshot({ path: path.join(OUT, 'audio-ios-toca-para-ativar.png') });
    }
    await ctx.close();
  }
  srv.stop(); oldStack.stop();
}

/* ===================== 3. Wake Lock (e vídeo de reserva) ===================== */
{
  console.log('— Wake Lock: pede o ecrã ligado no 1.º toque, repete ao voltar, e usa o vídeo se não houver API —');
  const srv = await startServer(3642, {}), base = 'http://127.0.0.1:3642';
  const WL = () => { window.__wl = []; Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async t => { const s = new EventTarget(); s.type = t; s.released = false; s.release = async () => { s.released = true; s.dispatchEvent(new Event('release')); }; window.__wl.push(s); return s; } } }); };   // (navigator.wakeLock é só de leitura: tem de ser defineProperty)
  const NOWL = () => { Object.defineProperty(navigator, 'wakeLock', { value: undefined, configurable: true }); };
  let ctx = await phoneCtx(); await ctx.addInitScript(WL); let page = await ctx.newPage(); watch(page, 'wl'); await page.goto(base + '/?sala=ABCD'); await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
  check('antes do primeiro toque ainda não pede o Wake Lock (precisa de gesto)', (await page.evaluate(() => window.__wl.length)) === 0);
  await page.touchscreen.tap(400, 300); await sleep(500);
  check('grupo: o primeiro toque pede navigator.wakeLock.request("screen")', (await page.evaluate(() => window.__wl.length)) === 1 && (await page.evaluate(() => window.__wl[0].type)) === 'screen');
  await page.evaluate(() => window.__wl[0].release()); await sleep(100); await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await sleep(500);
  check('quando o sistema liberta o Wake Lock e o jogador volta ao primeiro plano (visibilitychange) pede-o outra vez', (await page.evaluate(() => window.__wl.length)) === 2, 'pedidos: ' + (await page.evaluate(() => window.__wl.length)));
  await ctx.close();
  ctx = await phoneCtx(); await ctx.addInitScript(WL); page = await ctx.newPage(); await page.goto(base + '/'); await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 }); await page.touchscreen.tap(400, 300); await sleep(400);
  check('modo individual (sem ?sala=): não pede Wake Lock', (await page.evaluate(() => window.__wl.length)) === 0); await ctx.close();
  ctx = await phoneCtx(); await ctx.addInitScript(NOWL); page = await ctx.newPage(); watch(page, 'wl2'); await page.goto(base + '/?sala=ABCD'); await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
  await page.touchscreen.tap(400, 300); await sleep(900);
  const v = await page.evaluate(() => { const e = document.querySelector('video'); return e ? { sources: [...e.querySelectorAll('source')].map(s => s.type), loop: e.loop, muted: e.muted, inline: e.hasAttribute('playsinline'), paused: e.paused, size: e.querySelector('source').src.length } : null; });
  check('sem Wake Lock (iOS < 16.4, http://): vídeo mudo em ciclo (mp4 + webm embutidos, ~3 KB) para manter o ecrã ligado', !!v && v.sources.join() === 'video/mp4,video/webm' && v.loop && v.muted && v.inline, JSON.stringify(v));
  check('...e o vídeo está mesmo a reproduzir (webm no Chromium)', !!v && v.paused === false, v ? 'paused=' + v.paused : '');
  await ctx.close(); srv.stop();
}

/* ===================== 4. ligação zombie, voltar ao primeiro plano, 4000, no_room, kill -9 ===================== */
{
  console.log('— Ligação: zombie (antes/depois), reconexão ao voltar, 4000, no_room (~60 s), kill -9 —');
  const D = dataDir(); let srv = await startServer(3643, { DATA_DIR: D }); const base = 'http://127.0.0.1:3643';
  const H = await mkHost(3643), room = H.ready.room;
  // --- ANTES: com o index antigo uma ligação que deixa de receber nada nunca é detetada
  { const old = await startOldStack(3652); const OH = await mkHost(3652); const ctx = await phoneCtx(); const page = await ctx.newPage(); watch(page, 'old'); await page.goto(`${old.base}/?sala=${OH.ready.room}`); await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
    await page.fill('#nome', 'Antigo'); await page.press('#nome', 'Enter'); await page.waitForFunction(() => window.__fibra.MP.joined, null, { timeout: 15000 });
    await page.evaluate(() => { MP.ws.onmessage = null; }); await sleep(16000);
    const o = await page.evaluate(() => ({ rs: MP.ws && MP.ws.readyState, connected: MP.connected, retry: MP.retry }));
    check('ANTES (index.backup8.html + server.backup3.mjs): ligação que deixa de receber fica "ligada" para sempre, sem aviso nem reconexão (zombie)', o.rs === 1 && o.connected === true && o.retry === 0, JSON.stringify(o)); OH.h.terminate(); await ctx.close(); old.stop(); }
  // --- DEPOIS
  const ctx = await phoneCtx(); const page = await joinPhone(ctx, base, room, 'Zé');
  const pid0 = await page.evaluate(() => MP.pid), pub0 = await page.evaluate(() => MP.pub);
  check('o telemóvel recebe pid (secreto) e pub (público) diferentes', pid0 && pub0 && pid0 !== pub0, pid0 + ' / ' + pub0);
  await page.evaluate(() => { MP.ws.onmessage = null; }); const t0 = Date.now();
  await page.waitForFunction(() => MP.log.some(e => e.ev === 'dead') && MP.connected && MP.joined, null, { timeout: 20000 }); const tZ = Date.now() - t0;
  check('DEPOIS: ligação zombie (sem receber nada) é detetada e reaberta sozinha em ≤ 15 s (10 s de silêncio + ligação nova)', tZ <= 15000 && (await page.evaluate(() => MP.pid)) === pid0, tZ + ' ms; mesmo pid ' + ((await page.evaluate(() => MP.pid)) === pid0));
  await page.evaluate(() => { MP.log.length = 0; MP.ws.onmessage = null; }); const t1 = Date.now(); await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(() => MP.log.some(e => e.ev === 'dead') && MP.connected && MP.joined, null, { timeout: 15000 }); const tW = Date.now() - t1;
  check('DEPOIS: ao voltar ao primeiro plano (visibilitychange) com a ligação morta, reabre em ≤ 6 s (ping de confirmação de 2,5 s) em vez de esperar 10 s', tW <= 6000, tW + ' ms');
  await page.evaluate(() => { MP.log.length = 0; MP.ws.close(); MP.ws.onclose = null; }); // fecha por baixo sem o cliente saber (onclose anulado)
  await sleep(500); await page.evaluate(() => { window.dispatchEvent(new Event('pageshow')); }); await page.waitForFunction(() => MP.log.some(e => e.ev === 'open') && MP.joined, null, { timeout: 8000 });
  check('pageshow com a ligação fechada reabre logo (sem backoff)', true);
  // --- 4000: segundo separador do mesmo browser (mesmo localStorage = mesmo pid) assume a identidade
  const page2 = await ctx.newPage(); watch(page2, 'tab2'); await page2.goto(`${base}/?sala=${room}`); await page2.waitForFunction(() => window.__fibra && window.__fibra.MP.joined, null, { timeout: 20000 });
  await sleep(1500); const opens0 = await page.evaluate(() => MP.log.filter(e => e.ev === 'open').length); await sleep(6000); const opens1 = await page.evaluate(() => MP.log.filter(e => e.ev === 'open').length);
  const rep = await page.evaluate(() => ({ code: MP.errCode, want: MP.wantJoin, scene: window.__fibra.game.scene.getScenes(true).map(s => s.sys.settings.key), err: MP.err }));
  check('4000: o separador antigo mostra "sessão aberta noutro separador", pára de reconectar e não há guerra de substituições (0 reaberturas em 6 s)', rep.code === 'replaced' && rep.want === false && opens1 === opens0 && rep.scene.includes('Title'), JSON.stringify(rep) + ` reaberturas ${opens1 - opens0}`);
  await page.screenshot({ path: path.join(OUT, 'separador-substituido.png') }); await page.close();
  const hsNow = last(H.h, 'h:state'); check('o novo separador ficou com a sessão (1 só jogador "Zé" no ecrã principal, ligado)', hsNow && hsNow.players.filter(p => p.name.startsWith('Zé')).length === 1 && hsNow.players.find(p => p.name.startsWith('Zé')).conn);
  // --- F1 lado do telemóvel: kill -9 com persistência → volta à mesma sala e ao mesmo jogador
  const pid2 = await page2.evaluate(() => MP.pid); srv.child.kill('SIGKILL'); await sleep(2000); const tk = Date.now(); srv = await startServer(3643, { DATA_DIR: D });
  await page2.waitForFunction(() => MP.joined && MP.connected, null, { timeout: 30000 }).catch(() => {}); const info = await page2.evaluate(() => ({ joined: MP.joined, connected: MP.connected, pid: MP.pid, scene: window.__fibra.game.scene.getScenes(true).map(s => s.sys.settings.key), noRoom: MP.noRoomSince, err: MP.err }));
  check('F1 (telemóvel): depois de um kill -9 o servidor restaura a sala e o telemóvel volta sozinho com o MESMO jogador, sem voltar ao ecrã inicial', info.joined && info.connected && info.pid === pid2 && info.scene.includes('MPLobby') && !info.err, JSON.stringify(info) + ` ${Date.now() - tk} ms depois do reinício`);
  // --- no_room: servidor reiniciado SEM persistência → tenta ~60 s e só depois desiste
  srv.child.kill('SIGKILL'); await sleep(1500); const D2 = dataDir(); srv = await startServer(3643, { DATA_DIR: D2, PERSIST_ROOMS: '0' });
  await page2.waitForFunction(() => MP.noRoomSince > 0, null, { timeout: 20000 }); await sleep(9000);
  const r8 = await page2.evaluate(() => ({ want: MP.wantJoin, err: MP.err, scene: window.__fibra.game.scene.getScenes(true).map(s => s.sys.settings.key), saved: !!MP.saved(), conn: window.__fibra.game.scene.getScene('MPLobby') && window.__fibra.game.scene.getScene('MPLobby').conn && window.__fibra.game.scene.getScene('MPLobby').conn.text }));
  check('no_room: aos ~10 s o telemóvel NÃO desistiu: continua na sala de espera a tentar, com a sessão guardada e o aviso "a sala está a ser restaurada — a tentar de novo"', r8.want && !r8.err && r8.scene.includes('MPLobby') && r8.saved && /restaurada/.test(r8.conn || ''), JSON.stringify(r8));
  await page2.screenshot({ path: path.join(OUT, 'no-room-a-tentar.png') });
  await page2.evaluate(() => { MP.noRoomSince = Date.now() - 61000; }); await page2.waitForFunction(() => MP.errCode === 'no_room' && window.__fibra.game.scene.isActive('Title'), null, { timeout: 15000 });
  const r9 = await page2.evaluate(() => ({ want: MP.wantJoin, saved: !!MP.saved(), txt: window.__fibra.game.scene.getScene('Title').err.text }));
  check('no_room: passados os 60 s desiste, esquece a sessão e mostra "Sala não encontrada. Pede um novo QR ao anfitrião."', !r9.want && !r9.saved && /Pede um novo QR/.test(r9.txt), JSON.stringify(r9));
  await page2.screenshot({ path: path.join(OUT, 'no-room-desistiu.png') });
  H.h.terminate(); await ctx.close(); srv.stop();
}

/* ===================== 5. login: falha de rede/5xx não é "sem login" ===================== */
{
  console.log('— Login: /api/auth/config a falhar não faz o jogo arrancar sem login —');
  const srv = await startServer(3644, {}), base = 'http://127.0.0.1:3644'; let n = 0;
  const ctx = await phoneCtx(); const page = await ctx.newPage(); watch(page, 'auth');
  await page.route('**/api/auth/config', r => { n++; if (n <= 2) return r.fulfill({ status: 503, body: 'Service Unavailable' }); r.fulfill({ status: 200, contentType: 'application/json', body: '{"enabled":true,"domain":"dstelecom.pt"}' }); });
  await page.route('**/api/auth/me', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":false}' }));
  await page.goto(base + '/'); await page.waitForSelector('#login.on', { timeout: 15000 }).catch(() => {}); const shown = await page.evaluate(() => document.getElementById('login').classList.contains('on'));
  check('2 respostas 503 em /api/auth/config e à 3.ª tentativa "login ligado": o ecrã de login aparece (antes o jogo arrancava sem login)', shown && n === 3, 'pedidos a /config: ' + n + ', login visível: ' + shown);
  await ctx.close();
  const ctx2 = await phoneCtx(); const p2 = await ctx2.newPage(); let m = 0;
  await p2.route('**/api/auth/config', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"enabled":true,"domain":"dstelecom.pt"}' }));
  await p2.route('**/api/auth/me', r => { m++; if (m <= 2) return r.abort('failed'); r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"email":"ana@dstelecom.pt","name":"Ana"}' }); });
  await p2.goto(base + '/'); await p2.waitForFunction(() => window.__fibra && window.__fibra.AUTH.user, null, { timeout: 15000 }).catch(() => {});
  const lg = await p2.evaluate(() => ({ user: window.__fibra.AUTH.user && window.__fibra.AUTH.user.email, login: document.getElementById('login').classList.contains('on') }));
  check('/api/auth/me a falhar 2× com sessão válida: não mostra o formulário de login, tenta de novo e entra', lg.user === 'ana@dstelecom.pt' && !lg.login, JSON.stringify(lg) + ' pedidos a /me: ' + m);
  await ctx2.close(); srv.stop();
}

/* ===================== 6. nomes e mensagens no cliente ===================== */
{
  console.log('— Cliente: nomes com emoji e mensagem de resultado tardio —');
  const srv = await startServer(3645, {}), base = 'http://127.0.0.1:3645'; const H = await mkHost(3645);
  const ctx = await phoneCtx(); const page = await joinPhone(ctx, base, H.ready.room, 'Msg');
  const nm = await page.evaluate(() => [cleanName('a' + '😀'.repeat(20)), cleanName('\ud83dab'), cleanName('x'.repeat(30))]);
  const lone = s => /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s);
  check('cliente: cleanName corta por caracteres (nunca deixa meio emoji nem substituto solto)', nm.every(s => !lone(s) && Array.from(s).length <= 16), JSON.stringify(nm));
  const txt = await page.evaluate(() => { const G = window.__fibra.game; goScene('MPEnd'); return new Promise(res => setTimeout(() => { MP.reject = 'not_racing'; MP.results = null; MP.ack = null; const sc = G.scene.getScene('MPEnd'); sc.render(); const a = sc.dyn.list.filter(o => o.text).map(o => o.text); MP.reject = 'not_done'; sc.render(); const b = sc.dyn.list.filter(o => o.text).map(o => o.text); res({ a, b }); }, 800)); });
  check('um resultado que chega depois do fim mostra "A corrida já tinha terminado" (e não "O tempo enviado não é válido")', txt.a.some(s => /já tinha terminado/.test(s)) && !txt.a.some(s => /não é válido/.test(s)) && txt.b.some(s => /Resultado não aceite/.test(s)), JSON.stringify(txt.a.slice(0, 3)));
  H.h.close(); await ctx.close(); srv.stop();
}

/* ===================== 7. ecrã principal (host.html) ===================== */
{
  console.log('— Ecrã principal: 4000, link de recuperação, ?nova=1, token, URL privado, 300 fichas, paginação —');
  const D = dataDir(); const srv = await startServer(3646, { DATA_DIR: D }), base = 'http://127.0.0.1:3646';
  // dois separadores do anfitrião no mesmo browser (mesmo localStorage)
  const hctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } }); const h1 = await hctx.newPage(); watch(h1, 'host1');
  let wsCount = 0; h1.on('websocket', () => { wsCount++; });
  await h1.goto(base + '/host'); await h1.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 }); const ready = await h1.evaluate(() => window.__host.H.ready);
  const h2 = await hctx.newPage(); watch(h2, 'host2'); h2.on('websocket', () => { wsCount++; }); await h2.goto(base + '/host'); await h2.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 }); wsCount = 0;
  await sleep(12000);
  const subst = await h1.evaluate(() => ({ stopped: window.__host.H.stopped, shown: getComputedStyle(document.getElementById('subst')).display, ready: window.__host.H.ready.room })), r2 = await h2.evaluate(() => window.__host.H.ready.room);
  check('F7: com 2 separadores do anfitrião o 1.º mostra "substituído por outra janela" e pára; o 2.º fica com a MESMA sala; ≤ 1 ligação nova em 12 s (antes: 12 em CADA separador)', subst.stopped && subst.shown === 'block' && subst.ready === r2 && wsCount <= 1, JSON.stringify(subst) + ` ligações WS novas em 12 s: ${wsCount}`);
  await h1.screenshot({ path: path.join(OUT, 'host-substituido.png') });
  // link de recuperação noutro browser (sem localStorage)
  const key = await h2.evaluate(() => window.__host.H.ready.key); const nctx = await browser.newContext({ viewport: { width: 1280, height: 720 } }); const rp = await nctx.newPage(); watch(rp, 'recup');
  await rp.goto(`${base}/host#r=${ready.room}&k=${key}`); await rp.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 });
  const rec = await rp.evaluate(() => ({ room: window.__host.H.ready.room, search: location.search + location.hash, ls: JSON.parse(localStorage.getItem('fibraHost')) }));
  check('F8: o URL de recuperação /host#r=SALA&k=CHAVE (fragmento: não vai para os logs) retoma a MESMA sala noutro browser e limpa a chave do endereço', rec.room === ready.room && rec.search === '' && rec.ls.key === key, JSON.stringify({ room: rec.room, search: rec.search }));
  await rp.evaluate(() => { window.__host.H.ws.close(); }); await rp.waitForFunction(() => window.__host.H.ws && window.__host.H.ws.readyState === 1 && window.__host.H.ready, null, { timeout: 10000 }); await sleep(800);
  check('...e depois de uma reconexão continua na mesma sala', (await rp.evaluate(() => window.__host.H.ready.room)) === ready.room);
  await nctx.close();
  // botão de recuperação copia o link
  await hctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base }).catch(() => {}); await h2.click('#btnRecov'); await sleep(400); const clip = await h2.evaluate(() => navigator.clipboard.readText().catch(() => '')); const toastTxt = await h2.textContent('#toast').catch(() => '');
  check('F8: o botão "🔑 Link de recuperação" copia o link (nunca o mostra no ecrã da TV)', clip === `${base}/host#r=${ready.room}&k=${key}` || /copiado/i.test(toastTxt), 'clipboard: ' + (clip ? clip.replace(key, '***') : '(sem permissão)') + ' | ' + toastTxt);
  // ?nova=1 cria UMA sala e o endereço fica limpo
  const nv = await browser.newContext({ viewport: { width: 1280, height: 720 } }); const np = await nv.newPage();
  await np.addInitScript(([r, k]) => { try { if (!localStorage.getItem('fibraHost')) localStorage.setItem('fibraHost', JSON.stringify({ room: r, key: k })); } catch (e) {} }, [ready.room, key]);
  await np.goto(base + '/host?nova=1'); await np.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 }); const novaRoom = await np.evaluate(() => window.__host.H.ready.room);
  await np.evaluate(() => window.__host.H.ws.close()); await sleep(2500); const novaRoom2 = await np.evaluate(() => window.__host.H.ready.room), srch = await np.evaluate(() => location.search);
  check('?nova=1 força UMA sala nova e não cria outra a cada reconexão (antes criava uma sala nova em cada reconexão)', novaRoom !== ready.room && novaRoom === novaRoom2 && srch === '', `sala nova ${novaRoom}, depois de reconectar ${novaRoom2}, endereço "${srch}"`);
  await nv.close(); await hctx.close();
  // PUBLIC_URL privado com a página aberta por um nome público
  const srvP = await startServer(3647, { PUBLIC_URL: 'http://192.168.1.50:3647' }); const wctx = await browser.newContext({ viewport: { width: 1280, height: 720 } }); const wp = await wctx.newPage();
  await wp.goto('http://fibra.test:3647/host'); await wp.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 }); const w1 = await wp.evaluate(() => ({ disp: getComputedStyle(document.getElementById('warn')).display, txt: document.getElementById('warn').textContent }));
  check('M6: QR a apontar para um IP privado quando a página foi aberta por um endereço público: aviso laranja com a correção (PUBLIC_URL)', w1.disp === 'block' && /PUBLIC_URL=https:\/\/fibra\.test:3647/.test(w1.txt), w1.txt);
  await wp.screenshot({ path: path.join(OUT, 'host-aviso-public-url.png') }); await wctx.close(); srvP.stop();
  const wctx2 = await browser.newContext({ viewport: { width: 1280, height: 720 } }); const wp2 = await wctx2.newPage(); await wp2.goto(base + '/host?nova=1'); await wp2.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 });
  check('...e em modo LAN normal (localhost → QR com o IP da rede) não há aviso', (await wp2.evaluate(() => getComputedStyle(document.getElementById('warn')).display)) === 'none'); await wctx2.close();
  // HOST_TOKEN pelo URL
  const srvT = await startServer(3648, { HOST_TOKEN: 'segredo123' }); const tctx = await browser.newContext({ viewport: { width: 1280, height: 720 } }); const tp = await tctx.newPage();
  await tp.goto('http://127.0.0.1:3648/host'); await sleep(2500); const noTok = await tp.evaluate(() => ({ ready: !!window.__host.H.ready, warn: getComputedStyle(document.getElementById('warn')).display, txt: document.getElementById('warn').textContent }));
  check('F5: com HOST_TOKEN, /host sem token não cria sala e explica como abrir', !noTok.ready && noTok.warn === 'block' && /HOST_TOKEN|código de acesso/.test(noTok.txt), noTok.txt);
  await tp.goto('http://127.0.0.1:3648/host?t=segredo123'); await tp.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 }); const withTok = await tp.evaluate(() => ({ ready: !!window.__host.H.ready, search: location.search, tok: localStorage.getItem('fibraHostToken') }));
  check('F5: /host?t=segredo cria a sala e guarda o token neste browser (e tira-o do endereço)', withTok.ready && withTok.search === '' && withTok.tok === 'segredo123', JSON.stringify(withTok)); await tctx.close(); srvT.stop();
  srv.stop();
}

/* ===================== 8. lobby com 300 e ranking paginado ===================== */
{
  console.log('— Ecrã principal com 250/300 jogadores e paginação do ranking —');
  const srv = await startServer(3649, { MIN_FINISH_S: '1', COUNTDOWN_S: '1' }), base = 'http://127.0.0.1:3649';
  const hctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } }); const hp = await hctx.newPage(); watch(hp, 'host300'); await hp.goto(base + '/host'); await hp.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 });
  const room = await hp.evaluate(() => window.__host.H.ready.room); const bots = [];
  for (let i = 0; i < 300; i++) { const w = await open(3649); w.name = 'Jogador ' + String(i + 1).padStart(3, '0'); J(w, { t: 'join', room, name: w.name }); bots.push(w); }
  await hp.waitForFunction(() => window.__host.state && window.__host.state.players.length === 300, null, { timeout: 20000 }); await sleep(1500);
  const geo = n => hp.evaluate(n => { const c = document.getElementById('chips'), cr = c.getBoundingClientRect(), chips = [...c.children]; const vis = chips.filter(e => { const r = e.getBoundingClientRect(); return r.bottom <= cr.bottom + 1 && r.right <= cr.right + 1 && r.top >= cr.top - 1; }).length; return { total: chips.length, visiveis: vis, dense: document.body.classList.contains('dense'), compact: document.body.classList.contains('compact'), cnt: document.getElementById('pcount').textContent, fs: getComputedStyle(chips[0]).fontSize }; }, n);
  const g300 = await geo(300); await hp.screenshot({ path: path.join(OUT, 'host-lobby-300.png') });
  check('host.html com 300 jogadores: as 300 fichas do lobby cabem no ecrã (1920×1080, modo denso) e o contador diz 300 / 300', g300.total === 300 && g300.visiveis === 300 && g300.dense && /300 \/ 300/.test(g300.cnt), JSON.stringify(g300));
  for (let i = 250; i < 300; i++) { bots[i].terminate(); } await sleep(2500);
  // 250: remove os últimos 50 do lobby (kick pelo id público via o anfitrião real)
  const ids = await hp.evaluate(() => window.__host.state.players.slice(250).map(p => p.id)); await hp.evaluate(ids => ids.forEach(id => window.__host.H.ws.send(JSON.stringify({ t: 'host:kick', id }))), ids); await hp.waitForFunction(() => window.__host.state.players.length === 250, null, { timeout: 15000 }); await sleep(800);
  const g250 = await geo(250); await hp.screenshot({ path: path.join(OUT, 'host-lobby-250.png') });
  check('...e com 250 também (ecrã 1080p)', g250.total === 250 && g250.visiveis === 250, JSON.stringify(g250));
  // corrida de 250 + fim com ranking paginado, com reconexões constantes a marcar o estado como "sujo"
  const live = bots.slice(0, 250); await hp.click('#btnStart'); await hp.waitForFunction(() => document.body.dataset.phase === 'racing', null, { timeout: 10000 });
  await sleep(1200); for (const w of live) { J(w, { t: 'p', x: 5332, st: 3, pl: 5, pdo: 1, dh: 0, rem: 80 }); } await sleep(300); for (const w of live) { J(w, { t: 'finish', timeMs: 2000 + Math.floor(Math.random() * 500), dh: 0, rem: 80 }); }
  await hp.waitForFunction(() => document.body.dataset.phase === 'ended', null, { timeout: 15000 });
  // churn: 6 telemóveis reconectam por segundo durante o resto do teste (cada um suja o estado do ecrã principal)
  const mkChurn = (port, room, live) => { let on = true; const done = (async () => { while (on) { for (let k = 0; k < 6; k++) { const i = Math.floor(Math.random() * live.length), w = live[i]; const pid = (w.msgs.find(m => m.t === 'joined') || {}).pid; try { w.terminate(); } catch (e) {} const nw = await open(port).catch(() => null); if (nw) { J(nw, { t: 'join', room, name: w.name, pid }); nw.msgs.push({ t: 'joined', pid }); nw.name = w.name; live[i] = nw; } } await sleep(1000); } })(); return { stop: async () => { on = false; await done; } }; };
  const ch1 = mkChurn(3649, room, live);
  const pages = new Set(); const t0 = Date.now(); while (Date.now() - t0 < 20000) { pages.add(await hp.evaluate(() => rkPage)); await sleep(500); }
  await hp.screenshot({ path: path.join(OUT, 'host-ranking-250.png') });
  check('M1: o ranking final (250 linhas) avança de página sozinho (6 s) mesmo com reconexões a sujar o estado (páginas vistas em 20 s: ' + [...pages].join(',') + ')', pages.size >= 3, 'páginas distintas ' + pages.size);
  await ch1.stop(); bots.forEach(w => { try { w.terminate(); } catch (e) {} }); live.forEach(w => { try { w.terminate(); } catch (e) {} }); await hctx.close(); srv.stop();
  // ANTES: a pilha ORIGINAL (servidor + host.html antigos) com 100 jogadores e as mesmas reconexões
  const old = await startOldStack(3653, { MIN_FINISH_S: '1', COUNTDOWN_S: '1' });
  const octx = await browser.newContext({ viewport: { width: 1920, height: 1080 } }); const op = await octx.newPage(); await op.goto(old.base + '/host'); await op.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 });
  const oroom = await op.evaluate(() => window.__host.H.ready.room); const obots = [];
  for (let i = 0; i < 100; i++) { const w = await open(3653); w.name = 'Velho ' + String(i + 1).padStart(3, '0'); J(w, { t: 'join', room: oroom, name: w.name }); obots.push(w); }
  await op.waitForFunction(() => window.__host.state && window.__host.state.players.length === 100, null, { timeout: 15000 }); await op.click('#btnStart'); await op.waitForFunction(() => document.body.dataset.phase === 'racing', null, { timeout: 10000 });
  await sleep(1200); for (const w of obots) J(w, { t: 'p', x: 5332, st: 3, pl: 5, pdo: 1, dh: 0, rem: 80 }); await sleep(300); for (const w of obots) J(w, { t: 'finish', timeMs: 2000 + Math.floor(Math.random() * 500), dh: 0, rem: 80 });
  await op.waitForFunction(() => document.body.dataset.phase === 'ended', null, { timeout: 15000 });
  const ch2 = mkChurn(3653, oroom, obots); const pagesOld = new Set(); const t1 = Date.now(); while (Date.now() - t1 < 14000) { pagesOld.add(await op.evaluate(() => rkPage)); await sleep(500); }
  check('ANTES (host.backup3.html + server.backup3.mjs, 100 jogadores, mesmas reconexões): o ranking fica parado na 1.ª página', pagesOld.size === 1, 'páginas distintas ' + pagesOld.size + ' [' + [...pagesOld] + ']');
  await ch2.stop(); obots.forEach(w => { try { w.terminate(); } catch (e) {} }); await octx.close(); old.stop();
}

/* ===================== 9. sala fixa DSTELECOM: ecrã principal e telemóvel ===================== */
{
  console.log('— Sala fixa DSTELECOM: ecrã principal (token no fragmento, recuperação, nova) e telemóvel —');
  const TOK = 'segredo-do-evento-0123456789'; let srv = await startServer(3660, { FIXED_ROOM: undefined, HOST_TOKEN: TOK, DATA_DIR: dataDir(), MIN_FINISH_S: '1', COUNTDOWN_S: '1' }); const base = 'http://127.0.0.1:3660';
  const fitOf = pg => pg.evaluate(() => { const rc = document.getElementById('roomCode'), c = document.getElementById('join').getBoundingClientRect(), r = rc.getBoundingClientRect(); return { sw: rc.scrollWidth, cw: rc.clientWidth, dentro: r.left >= c.left - 1 && r.right <= c.right + 1, fonte: getComputedStyle(rc).fontSize, w: Math.round(r.width), cartao: Math.round(c.width) }; });
  const hctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } }); const h1 = await hctx.newPage(); watch(h1, 'host-fixa');
  await h1.goto(base + '/host#t=' + TOK); await h1.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 });
  const r1 = await h1.evaluate(() => ({ room: window.__host.H.ready.room, key: window.__host.H.ready.key, hash: location.hash, search: location.search, tok: localStorage.getItem('fibraHostToken'), code: document.getElementById('roomCode').textContent, cls: document.getElementById('roomCode').className, pill: document.getElementById('roomPill').textContent, pillDisp: getComputedStyle(document.getElementById('roomPill')).display, join: document.getElementById('joinUrl').textContent }));
  check('host.html#t=TOKEN abre a sala DSTELECOM, guarda o token e limpa o endereço (o token não fica à vista nem nos logs do nginx)', r1.room === 'DSTELECOM' && r1.hash === '' && r1.search === '' && r1.tok === TOK, JSON.stringify({ room: r1.room, hash: r1.hash, search: r1.search, token: r1.tok === TOK }));
  check('ecrã principal (lobby): código grande "DSTELECOM", pílula "Sala DSTELECOM" no topo e link ".../?sala=DSTELECOM"', r1.code === 'DSTELECOM' && /long/.test(r1.cls) && r1.pill === 'Sala DSTELECOM' && r1.pillDisp !== 'none' && /\/\?sala=DSTELECOM$/.test(r1.join), JSON.stringify({ code: r1.code, cls: r1.cls, pill: r1.pill, join: r1.join }));
  const f1080 = await fitOf(h1); await h1.screenshot({ path: path.join(OUT, 'host-sala-dstelecom-lobby.png') });
  await h1.setViewportSize({ width: 1280, height: 720 }); await sleep(400); const f720 = await fitOf(h1); await h1.screenshot({ path: path.join(OUT, 'host-sala-dstelecom-lobby-720p.png') });
  check('"DSTELECOM" cabe no cartão do QR sem cortar (1920×1080 e 1280×720)', f1080.sw <= f1080.cw + 1 && f1080.dentro && f720.sw <= f720.cw + 1 && f720.dentro, JSON.stringify({ f1080, f720 }));
  await hctx.close();
  // só com o token (localStorage limpo, outro PC): a MESMA sala e a mesma chave
  const c2 = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p2 = await c2.newPage(); watch(p2, 'host-token-so');
  await p2.goto(base + '/host#t=' + TOK); await p2.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 });
  const r2 = await p2.evaluate(() => ({ room: window.__host.H.ready.room, key: window.__host.H.ready.key }));
  check('só com #t=TOKEN (localStorage limpo, outro PC) a TV volta à MESMA sala DSTELECOM, com a mesma chave', r2.room === 'DSTELECOM' && r2.key === r1.key, r2.room + ', chave igual ' + (r2.key === r1.key)); await c2.close();
  // link de recuperação (9 letras) sem token
  const c3 = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p3 = await c3.newPage(); watch(p3, 'host-recup-fixa');
  await p3.goto(base + '/host#r=DSTELECOM&k=' + r1.key); await p3.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 });
  const r3 = await p3.evaluate(() => ({ room: window.__host.H.ready.room, hash: location.hash, tok: localStorage.getItem('fibraHostToken') }));
  check('link de recuperação /host#r=DSTELECOM&k=CHAVE (sem token) retoma a sala e limpa o endereço', r3.room === 'DSTELECOM' && r3.hash === '' && !r3.tok, JSON.stringify({ room: r3.room, hash: r3.hash })); await c3.close();
  // sem token nem chave: aviso a dizer como abrir (/host#t=CÓDIGO) e nenhuma sala assumida
  const c4 = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p4 = await c4.newPage(); watch(p4, 'host-intruso');
  await p4.goto(base + '/host'); await sleep(2500); const r4 = await p4.evaluate(() => ({ ready: !!window.__host.H.ready, warn: getComputedStyle(document.getElementById('warn')).display, txt: document.getElementById('warn').textContent, pill: getComputedStyle(document.getElementById('roomPill')).display }));
  check('/host sem token nem chave: não assume a sala; o aviso diz "Abre /host#t=CÓDIGO"', !r4.ready && r4.warn === 'block' && /host#t=/.test(r4.txt) && r4.pill === 'none', JSON.stringify(r4)); await p4.screenshot({ path: path.join(OUT, 'host-sala-dstelecom-sem-token.png') }); await c4.close();
  // "nova": limpa só os desligados e só UMA vez (uma reconexão não volta a limpar)
  const ghost = await open(3660); J(ghost, { t: 'join', room: 'dstelecom', name: 'Fantasma' }); await wait(ghost, m => m.t === 'joined'); const live = await open(3660); J(live, { t: 'join', room: 'DSTELECOM', name: 'Presente' }); await wait(live, m => m.t === 'joined'); ghost.terminate(); await sleep(400);
  const c5 = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p5 = await c5.newPage(); watch(p5, 'host-nova'); const frames = []; p5.on('websocket', w => w.on('framesent', f => { if (/host:create/.test(String(f.payload))) frames.push(String(f.payload)); }));
  await p5.goto(base + '/host#t=' + TOK + '&nova=1'); await p5.waitForFunction(() => window.__host && window.__host.H.ready && window.__host.state, null, { timeout: 15000 }); await sleep(600);
  const n1 = await p5.evaluate(() => window.__host.state.players.map(p => p.name + (p.conn ? '' : '(off)')));
  await p5.evaluate(() => window.__host.H.ws.close()); await p5.waitForFunction(() => window.__host.H.ws && window.__host.H.ws.readyState === 1, null, { timeout: 10000 }); await sleep(800);
  check('/host#t=TOKEN&nova=1 limpa as sobras (o "Fantasma" desligado sai; o "Presente" fica) e o pedido "fresh" vai UMA só vez (uma reconexão não limpa outra vez)', JSON.stringify(n1) === '["Presente"]' && frames.length >= 2 && frames.filter(f => /"fresh":true/.test(f)).length === 1, JSON.stringify({ jogadores: n1, pedidosHostCreate: frames.length, comFresh: frames.filter(f => /"fresh":true/.test(f)).length }));
  await c5.close(); live.terminate();
  // "nova" sem token em sala fixa: o servidor recusa e a chave guardada neste browser NÃO é apagada (o /host seguinte recupera a sala)
  const c6 = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p6 = await c6.newPage(); watch(p6, 'host-nova-sem-token');
  await p6.addInitScript(([k]) => { try { if (!localStorage.getItem('fibraHost')) localStorage.setItem('fibraHost', JSON.stringify({ room: 'DSTELECOM', key: k })); } catch (e) {} }, [r1.key]);
  await p6.goto(base + '/host?nova=1'); await sleep(2500);
  const n6 = await p6.evaluate(() => ({ ready: !!window.__host.H.ready, warn: getComputedStyle(document.getElementById('warn')).display, ls: JSON.parse(localStorage.getItem('fibraHost') || 'null') }));
  await p6.goto(base + '/host'); await p6.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 }); const n6b = await p6.evaluate(() => window.__host.H.ready.room);
  check('"nova" sem token em sala fixa é recusado (aviso) e NÃO apaga a chave guardada: o /host seguinte volta à sala', !n6.ready && n6.warn === 'block' && !!n6.ls && n6.ls.key === r1.key && n6b === 'DSTELECOM', JSON.stringify({ ready: n6.ready, warn: n6.warn, chaveGuardada: !!(n6.ls && n6.ls.key === r1.key), depois: n6b })); await c6.close();
  // telemóvel: código em minúsculas / com hífen / com acento entra na sala; o ecrã do telemóvel mostra a sala
  const tctx = await phoneCtx(), tp = await tctx.newPage(); watch(tp, 'tel-minusculas'); await tp.goto(base + '/?sala=Ds-Telecom');
  await tp.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
  const tt = await tp.evaluate(() => ({ room: window.__fibra.MP.room, sub: window.__fibra.game.scene.getScene('Title').sub.text }));
  await tp.fill('#nome', 'Rita'); await tp.press('#nome', 'Enter'); await tp.waitForFunction(() => window.__fibra.MP.joined && window.__fibra.game.scene.isActive('MPLobby'), null, { timeout: 15000 });
  const lob = await tp.evaluate(() => ({ room: window.__fibra.MP.room, txt: window.__fibra.game.scene.getScene('MPLobby').children.list.filter(o => typeof o.text === 'string').map(o => o.text) }));
  check('telemóvel com ?sala=Ds-Telecom: normaliza para DSTELECOM (MP.room) e NÃO mostra "Sala DSTELECOM" nem no ecrã inicial nem no lobby (só "Olá, Rita!")', tt.room === 'DSTELECOM' && !/DSTELECOM/i.test(tt.sub) && lob.room === 'DSTELECOM' && lob.txt.includes('Olá, Rita!') && !lob.txt.some(x => /^Salab|DSTELECOM/.test(x)), JSON.stringify({ room: tt.room, sub: tt.sub, lobby: lob.txt.slice(0, 3) }));
  await tp.screenshot({ path: path.join(OUT, 'telemovel-sala-dstelecom-lobby.png') });
  // troca de rede (Android): só um "change" que muda o TIPO de rede (wifi/4g/3g…) pede a confirmação da ligação; as variações de rtt/downlink não refazem ligações saudáveis
  const nc = await tp.evaluate(async () => { const o = MP.wake.bind(MP); window.__wakes = 0; MP.wake = () => { window.__wakes++; return o(); }; const c = navigator.connection; if (!c) return { sem: true };
    c.dispatchEvent(new Event('change')); await new Promise(r => setTimeout(r, 1300)); const a = window.__wakes; Object.defineProperty(c, 'effectiveType', { get: () => '3g', configurable: true }); c.dispatchEvent(new Event('change')); await new Promise(r => setTimeout(r, 1300)); return { sem: false, semMudanca: a, comMudanca: window.__wakes }; });
  check('navigator.connection: um "change" sem mudança de tipo de rede NÃO mexe na ligação; com mudança (4g→3g) pede a confirmação (wake) uma vez', nc.sem || (nc.semMudanca === 0 && nc.comMudanca === 1), JSON.stringify(nc));
  await tctx.close();
  // um endereço sem sala continua no modo individual (e códigos curtíssimos também)
  const ictx = await phoneCtx(), ip = await ictx.newPage(); watch(ip, 'tel-individual'); await ip.goto(base + '/?sala=ab');
  await ip.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
  check('?sala=ab (curto demais) não ativa o modo de grupo', (await ip.evaluate(() => window.__fibra.MP.active)) === false); await ictx.close();
  srv.stop();
}

await browser.close();
check('sem exceções nem erros de consola não esperados nas páginas', bag.length === 0, bag.slice(0, 4).join(' | '));
const bad = results.filter(r => !r.ok);
console.log(`\nCorreções (cliente + ecrã principal): ${results.length - bad.length}/${results.length} verificações OK`);
fs.writeFileSync(path.join(OUT, 'correcoes-cliente.json'), JSON.stringify(results, null, 1));
process.exit(bad.length ? 1 : 0);
