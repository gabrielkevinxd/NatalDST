// Auditoria de compatibilidade no telemóvel — o que dá para PROVAR em Chromium emulado (WebKit não está instalado no Playwright desta máquina).
// Cada teste diz no resultado o que prova e o que NÃO prova. Não altera o jogo: só lê o DOM/estado e injeta instrumentação na página.
// uso: node compat-ios.mjs        (escreve verificacao\compat\compat-ios-resultado.json + screenshots compat-*.png)
import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { startServer, ROOT, sleep } from './lib.mjs';

const OUT = path.join(ROOT, 'verificacao', 'compat'); fs.mkdirSync(OUT, { recursive: true });
const PORT = 3952;
const UA_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const UA_AND = 'Mozilla/5.0 (Linux; Android 11; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
// --only=T3,T4 corre só esses testes e junta o resultado ao JSON anterior
const ONLY = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const want = id => !ONLY.length || ONLY.some(x => id.startsWith(x));
const JSON_OUT = path.join(OUT, 'compat-ios-resultado.json');
let R = { quando: new Date().toISOString(), navegador: 'Chromium (Playwright 1.65) — NÃO é Safari/WebKit', testes: {} };
if (ONLY.length) { try { R = JSON.parse(fs.readFileSync(JSON_OUT, 'utf8')); R.quando = new Date().toISOString(); } catch (e) {} }
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name) });
const done = (id, o) => { R.testes[id] = o; console.log('\n[' + id + '] ' + JSON.stringify(o, null, 1).slice(0, 1800)); };

const srv = await startServer(PORT);
const browser = await chromium.launch({ headless: true, args: GPU });
const url = `http://127.0.0.1:${PORT}/`;
const mk = async (o, init) => { const ctx = await browser.newContext(Object.assign({ isMobile: true, hasTouch: true }, o)); if (init) await ctx.addInitScript(init); const page = await ctx.newPage(); const errs = []; page.on('pageerror', e => errs.push(String(e.message || e))); page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); }); page.errs = errs; return { ctx, page }; };
const title = page => page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
const rectOf = page => page.evaluate(() => { const c = window.__fibra.game.canvas.getBoundingClientRect(); return { l: c.left, t: c.top, w: c.width, h: c.height }; });

/* ---------------- T1 + T2: "Roda o telemóvel" no iPhone (sem Fullscreen API e sem orientation.lock) ---------------- */
if (want('T1')) try {
  const NO_FS = `try { delete Element.prototype.requestFullscreen; delete Element.prototype.webkitRequestFullscreen; Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get() { return false; } }); delete ScreenOrientation.prototype.lock; } catch (e) {}`;
  const { ctx, page } = await mk({ viewport: { width: 375, height: 667 }, deviceScaleFactor: 2, userAgent: UA_IOS }, NO_FS);
  await page.goto(url, { waitUntil: 'load' });
  await title(page); await sleep(800);
  const surface = await page.evaluate(() => ({ requestFullscreen: typeof document.documentElement.requestFullscreen, webkitRequestFullscreen: typeof document.documentElement.webkitRequestFullscreen, orientationLock: screen.orientation ? typeof screen.orientation.lock : 'sem screen.orientation' }));
  const vis0 = await page.evaluate(() => { const r = document.getElementById('rotate'), cs = getComputedStyle(r); return { display: cs.display, zIndex: cs.zIndex, texto: r.innerText.replace(/\s+/g, ' ') }; });
  await shot(page, 'compat-t1-iphone-se-retrato-roda-o-telemovel.png');
  // toca no botão "Toca aqui para pôr em horizontal" (toque real) e vê se alguma coisa muda
  const b = await page.evaluate(() => { const r = document.getElementById('rodarBtn').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.touchscreen.tap(b.x, b.y); await sleep(700);
  const afterBtn = await page.evaluate(() => ({ display: getComputedStyle(document.getElementById('rotate')).display, fullscreenElement: !!document.fullscreenElement, innerW: innerWidth, innerH: innerHeight }));
  await shot(page, 'compat-t2-iphone-se-retrato-depois-de-tocar-no-botao.png');
  // só rodando mesmo o telemóvel (ou desligando o bloqueio de rotação do iOS) o aviso desaparece
  await page.setViewportSize({ width: 667, height: 375 }); await sleep(900);
  const afterRotate = await page.evaluate(() => ({ display: getComputedStyle(document.getElementById('rotate')).display }));
  await shot(page, 'compat-t2b-iphone-se-paisagem-depois-de-rodar.png');
  // 100vh/dvh: o CSS usa position:fixed + inset, nunca 100vh
  const css = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  done('T1_T2_rodar_sem_fullscreen_nem_lock', { dispositivoEmulado: 'iPhone SE 375x667 retrato, UA iOS 17 (Chromium)', superficieDeAPIsEmulada: surface, avisoEmRetrato: vis0, depoisDeTocarNoBotao: afterBtn, depoisDeRodar: afterRotate,
    usa100vh: /100d?v[hw]/.test(css), errosNaPagina: page.errs,
    conclusao: 'Sem requestFullscreen e sem screen.orientation.lock (como no iPhone), tocar no botão não faz NADA: o aviso fica por cima do jogo até a pessoa rodar o aparelho. Com o bloqueio de rotação do iOS ativo (Centro de Controlo) o ecrã nunca passa a paisagem => preso. O que NÃO se prova aqui: o comportamento real do iOS com Portrait Orientation Lock.' });
  await ctx.close();
} catch (e) { done('T1_T2_rodar_sem_fullscreen_nem_lock', { erro: String(e.stack || e) }); }

/* ---------------- T2c: Android (Pixel 5) — o botão pede ecrã inteiro + lock (só prova que o código tenta; o resultado real depende do Chrome/WebView) ---------------- */
if (want('T2c')) try {
  const { ctx, page } = await mk({ viewport: { width: 393, height: 851 }, deviceScaleFactor: 2.75, userAgent: UA_AND });
  await page.goto(url, { waitUntil: 'load' }); await title(page); await sleep(600);
  const before = await page.evaluate(() => ({ rotate: getComputedStyle(document.getElementById('rotate')).display }));
  await shot(page, 'compat-t2c-pixel5-retrato.png');
  const b = await page.evaluate(() => { const r = document.getElementById('rodarBtn').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const calls = await page.evaluate(() => { window.__fsCalls = []; const rf = Element.prototype.requestFullscreen; Element.prototype.requestFullscreen = function (...a) { window.__fsCalls.push('requestFullscreen'); return rf.apply(this, a); }; if (screen.orientation && screen.orientation.lock) { const l = screen.orientation.lock.bind(screen.orientation); screen.orientation.lock = function (...a) { window.__fsCalls.push('orientation.lock(' + a[0] + ')'); return l(...a); }; } return true; });
  await page.touchscreen.tap(b.x, b.y); await sleep(900);
  const after = await page.evaluate(() => ({ chamadas: window.__fsCalls, fullscreenElement: !!document.fullscreenElement, orientation: screen.orientation && screen.orientation.type }));
  done('T2c_android_botao_rodar', { before, after, nota: 'Em Chromium headless a chamada é feita; num Chrome/Samsung Internet real funciona com gesto do utilizador; em WebView/in-app browser (Instagram, etc.) costuma falhar — NÃO provável aqui.' });
  await ctx.close();
} catch (e) { done('T2c_android_botao_rodar', { erro: String(e.stack || e) }); }

/* ---------------- T3: desbloqueio de áudio (instrumentação + simulação da regra documentada do WebKit/iOS) ---------------- */
const INSTR = `
(() => {
  const A = window.__aud = { g: '', ctx: [], plays: [], resumes: [], tones: { total: 0, suspended: 0 } };
  for (const ev of ['touchend', 'click', 'dblclick', 'keydown']) { window.addEventListener(ev, () => { A.g = ev; }, true); window.addEventListener(ev, () => { A.g = ''; }, false); }
  const frames = () => (new Error().stack || '').split('\\n').slice(2, 9).map(s => s.trim().replace(/https?:\\/\\/[^ )]+\\//g, '').slice(0, 90));
  const AC = window.AudioContext;
  window.AudioContext = new Proxy(AC, { construct(t, args, nt) {
    const c = Reflect.construct(t, args, nt), rec = { t: Math.round(performance.now()), dentroDeGesto: A.g || false, pilha: frames() };
    A.ctx.push(rec);
    if (window.__ios && !A.g) { c.__locked = true; }
    const rs = c.resume.bind(c);
    c.resume = function () { A.resumes.push({ dentroDeGesto: A.g || false, bloqueado: !!c.__locked }); if (!window.__ios) return rs(); if (A.g) { c.__locked = false; return rs(); } return c.__locked ? new Promise(() => {}) : rs(); };
    if (window.__ios) Object.defineProperty(c, 'state', { get() { return c.__locked ? 'suspended' : Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'state').get.call(c); } });
    return c;
  } });
  const pl = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    const rec = { src: (this.currentSrc || this.src || '').split('/').pop(), dentroDeGesto: A.g || false, pilha: frames().slice(0, 4) };
    A.plays.push(rec);
    if (window.__ios && !A.g) { rec.resultado = 'NotAllowedError (simulado)'; return Promise.reject(new DOMException('The request is not allowed by the user agent or the platform in the current context.', 'NotAllowedError')); }
    rec.resultado = 'permitido'; return pl.apply(this, arguments);
  };
})();`;
async function audioRun(ios) {
  const { ctx, page } = await mk({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, userAgent: UA_IOS }, `window.__ios = ${ios ? 'true' : 'false'};\n` + INSTR);
  await page.goto(url, { waitUntil: 'load' }); await title(page); await sleep(900);
  await page.evaluate(() => { const o = Sfx.tone, n = Sfx.noise; Sfx.tone = function (...a) { __aud.tones.total++; if (this.ctx && this.ctx.state === 'suspended') __aud.tones.suspended++; return o.apply(this, a); }; Sfx.noise = function (...a) { __aud.tones.total++; if (this.ctx && this.ctx.state === 'suspended') __aud.tones.suspended++; return n.apply(this, a); }; });
  const r0 = await rectOf(page);
  await page.fill('#nome', 'Teste Audio'); await page.evaluate(() => document.getElementById('nome').blur()); await sleep(300);
  const by = await page.evaluate(() => window.__fibra.game.scene.getScene('Title').form[3].y);
  await page.touchscreen.tap(r0.l + 480 * r0.w / 960, r0.t + by * r0.h / 540);   // JOGAR com um toque (touchstart+touchend)
  await page.waitForFunction(() => window.__fibra.game.scene.isActive('Intro'), null, { timeout: 10000 });
  for (let i = 0; i < 6; i++) { await sleep(900); await page.touchscreen.tap(r0.l + 480 * r0.w / 960, r0.t + 270 * r0.h / 540); if (await page.evaluate(() => window.__fibra.game.scene.isActive('Game'))) break; }
  await sleep(1500);
  const o = await page.evaluate(() => ({ aud: window.__aud, voz: window.__fibra.Voz.log.map(x => x.ev + ':' + x.id + (x.why ? '(' + x.why + ')' : '')), vozPending: window.__fibra.Voz.pending, sfxCtxState: Sfx.ctx ? Sfx.ctx.state : null }));
  const ctxOf = (o.aud.ctx || []);
  const res = { ios, contextosCriados: ctxOf.length, criadoDentroDeGestoTouchendClick: ctxOf.map(c => c.dentroDeGesto), primeiraPilhaDoContexto: (ctxOf[ctxOf.length - 1] || {}).pilha, resumes: o.aud.resumes, tocarMedia: o.aud.plays.map(p => p.src + ' → ' + (p.dentroDeGesto || 'fora de touchend/click/keydown') + ' → ' + p.resultado), eventosVoz: o.voz.filter(v => !/^call/.test(v)), vozPending: o.vozPending, estadoCtxSfx: o.sfxCtxState, efeitosSonorosAgendados: o.aud.tones, erros: page.errs };
  await ctx.close(); return res;
}
if (want('T3')) try {
  const base = await audioRun(false), ios = await audioRun(true);
  done('T3_audio_gesto', { baseline_chromium: base, simulacao_regra_ios: ios,
    conclusao: 'Pelo código: o AudioContext dos efeitos (Sfx.init) e todas as falas (Voz.play) são iniciados a partir de eventos pointerdown/touchstart do Phaser ou de callbacks de cena — nunca de um handler touchend/click/keydown. Segundo o WebKit (blog "New <video> Policies for iOS") só touchend/click/dblclick/keydown contam como gesto. Com essa regra simulada, o jogo nunca desbloqueia o áudio. NÃO provado em iPhone real; o desbloqueio do Phaser (touchend no body) só retoma o contexto DO PHASER, não o Sfx.ctx.' });
} catch (e) { done('T3_audio_gesto', { erro: String(e.stack || e) }); }

/* ---------------- T4: touchcancel com o botão ▶ premido + multitoque ---------------- */
if (want('T4')) try {
  const { ctx, page } = await mk({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, userAgent: UA_IOS });
  const cdp = await ctx.newCDPSession(page);
  await page.goto(url, { waitUntil: 'load' }); await title(page);
  await page.evaluate(() => { const f = window.__fibra, sm = f.game.scene; sm.getScenes(true).forEach(s => sm.stop(s.sys.settings.key)); f.State.player = 'Teste'; sm.start('Game'); });
  await page.waitForFunction(() => { const g = window.__fibra.game.scene.getScene('Game'); return g && g.controlEnabled; }, null, { timeout: 20000 });
  const r = await rectOf(page);
  const P = (gx, gy, id) => ({ x: r.l + gx * r.w / 960, y: r.t + gy * r.h / 540, id, radiusX: 10, radiusY: 10, force: 1 });
  const BTN = { left: [62, 452], right: [190, 452], up: [126, 386], down: [126, 500], jump: [960 - 70, 398], action: [960 - 164, 468] };
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const flags = () => page.evaluate(() => Object.assign({}, window.__fibra.Touch));
  const px = () => page.evaluate(() => Math.round(window.__fibra.game.scene.getScene('Game').player.body.center.x));
  // 1) três dedos ao mesmo tempo
  await touch('touchStart', [P(...BTN.right, 1), P(...BTN.jump, 2), P(...BTN.action, 3)]); await sleep(300);
  const tres = await flags();
  // 2) quarto + quinto dedo
  await touch('touchStart', [P(...BTN.right, 1), P(...BTN.jump, 2), P(...BTN.action, 3), P(...BTN.up, 4), P(...BTN.left, 5)]); await sleep(300);
  const cinco = await flags();
  await touch('touchEnd', []); await sleep(300);
  const solto = await flags();
  // 3) toque cancelado pelo sistema (gesto de borda, Centro de Controlo, notificação, chamada) com ▶ premido
  const x0 = await px();
  await touch('touchStart', [P(...BTN.right, 1)]); await sleep(500);
  const x1 = await px(), premido = await flags();
  await touch('touchCancel', []); await sleep(1200);
  const x2 = await px(); await sleep(800); const x3 = await px(); const depoisCancel = await flags();
  try { await touch('touchEnd', []); } catch (e) { /* já não há dedos: o touchCancel libertou tudo */ } await sleep(300);
  done('T4_multitoque_e_touchcancel', { tresDedos: tres, cincoDedos: cinco, depoisDeSoltar: solto, touchcancel: { xInicial: x0, xComBotaoPremido: x1, flagsPremido: premido, xDepoisDoCancel_1s: x2, xDepoisDoCancel_2s: x3, flagsDepoisDoCancel: depoisCancel, botaoPreso: !!depoisCancel.right, personagemContinuaAAndar: x3 - x2 > 20 }, errosNaPagina: page.errs,
    nota: 'activePointers:4 (index.html:1776): até 4 dedos + rato. touchcancel é o que o iOS/Android enviam quando um gesto do sistema interrompe o toque.' });
  await ctx.close();
} catch (e) { done('T4_multitoque_e_touchcancel', { erro: String(e.stack || e) }); }

/* ---------------- T5: ecrã bloqueado / app em segundo plano — como o relógio de jogo trata uma paragem do ciclo (RAF parado) ---------------- */
if (want('T5')) try {
  const { ctx, page } = await mk({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, userAgent: UA_IOS });
  await page.goto(url, { waitUntil: 'load' }); await title(page);
  await page.evaluate(() => { const f = window.__fibra, sm = f.game.scene; sm.getScenes(true).forEach(s => sm.stop(s.sys.settings.key)); f.State.player = 'Teste'; sm.start('Game'); });
  await page.waitForFunction(() => { const g = window.__fibra.game.scene.getScene('Game'); return g && g.controlEnabled; }, null, { timeout: 20000 });
  const el = () => page.evaluate(() => Math.round(window.__fibra.game.scene.getScene('Game').elapsed));
  const freeze = ms => page.evaluate(ms => { const t = performance.now(); while (performance.now() - t < ms); }, ms);   // bloqueia a thread principal: o RAF pára, como num ecrã bloqueado
  const setHidden = h => page.evaluate(h => { window.__hid = h; if (!window.__hidDef) { window.__hidDef = 1; Object.defineProperty(document, 'hidden', { configurable: true, get() { return window.__hid; } }); Object.defineProperty(document, 'visibilityState', { configurable: true, get() { return window.__hid ? 'hidden' : 'visible'; } }); } document.dispatchEvent(new Event('visibilitychange')); }, h);
  const a0 = await el(); await sleep(1000); const a1 = await el();
  // A) paragem de 6 s SEM eventos de visibilidade (webview que não os envia / aparelho que adormece depressa)
  await freeze(6000); await sleep(400); const aF = await el();
  const loopA = await page.evaluate(() => ({ delta: Math.round(window.__fibra.game.loop.delta), rawDelta: Math.round(window.__fibra.game.loop.rawDelta) }));
  // B) paragem de 6 s COM visibilitychange hidden → visible (o que o Safari/Chrome normalmente enviam)
  await setHidden(true); await freeze(6000); await setHidden(false); await sleep(400); const bF = await el();
  const loopB = await page.evaluate(() => ({ delta: Math.round(window.__fibra.game.loop.delta), rawDelta: Math.round(window.__fibra.game.loop.rawDelta) }));
  const grep = ['visibilitychange', 'pagehide', 'pageshow', 'wakeLock', 'freeze', 'resume'].map(k => [k, (fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').match(new RegExp(k, 'g')) || []).length]);
  done('T5_paragem_do_ciclo_visibilidade', { elapsed_ms: { inicio: a0, depois1sNormal: a1, depoisDeParar6sSemEventos: aF, depoisDeParar6sComVisibilitychange: bF }, saltoSemEventos_ms: aF - a1, saltoComEventos_ms: bF - aF, loopDepoisDeA: loopA, loopDepoisDeB: loopB, ocorrenciasNoIndexHtml: Object.fromEntries(grep),
    conclusao: 'Medido: uma paragem de 6 s do ciclo (com ou sem visibilitychange) só acrescenta ~0,45 s a Game.elapsed — o Phaser limita o delta. Ou seja, o tempo com o ecrã bloqueado NÃO conta no tempo de corrida do jogador (o servidor só impõe tempo <= relógio da ronda + 3 s, server.mjs:239), o que beneficia quem bloqueia o ecrã a meio. O jogo não tem handlers próprios de visibilitychange/pagehide/pageshow (0 ocorrências): não verifica nem refaz a ligação WebSocket ao voltar. Aqui o RAF foi parado à força; NÃO prova o comportamento real do iOS (onde também o WebSocket pode ser cortado).' });
  await ctx.close();
} catch (e) { done('T5_paragem_do_ciclo_visibilidade', { erro: String(e.stack || e) }); }

/* ---------------- T6: localStorage indisponível (modo privado / "bloquear todos os cookies") ---------------- */
if (want('T6')) try {
  const BLOCK = `Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('The operation is insecure.', 'SecurityError'); } });`;
  const QUOTA = `Storage.prototype.setItem = function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); };`;
  const out = {};
  for (const [nome, init] of [['acesso_bloqueado_SecurityError', BLOCK], ['setItem_QuotaExceededError_(Safari_privado_antigo)', QUOTA]]) {
    const { ctx, page } = await mk({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, userAgent: UA_IOS }, init);
    await page.goto(url, { waitUntil: 'load' }); await title(page);
    await page.fill('#nome', 'Sem Storage'); await page.evaluate(() => document.getElementById('nome').blur());
    // vai direto ao fim (cena End grava o ranking) sem jogar
    await page.evaluate(() => { const f = window.__fibra, sm = f.game.scene; sm.getScenes(true).forEach(s => sm.stop(s.sys.settings.key)); f.State.player = 'Sem Storage'; f.State.timeMs = 60000; f.State.remEnd = 50; sm.start('End'); });
    await sleep(1500); await shot(page, 'compat-t6-' + nome.slice(0, 12) + '.png');
    out[nome] = { cenaEnd: await page.evaluate(() => window.__fibra.game.scene.isActive('End')), erros: page.errs };
    await ctx.close();
  }
  done('T6_localStorage_indisponivel', Object.assign(out, { conclusao: 'Todos os acessos a localStorage estão dentro de try/catch (index.html:137,150,158,268,290,410-412,965): sem exceções. Perde-se o nome guardado, o ranking local e o id da sala (MP.saved): depois de recarregar a página em grupo a pessoa entra como jogador NOVO.' }));
} catch (e) { done('T6_localStorage_indisponivel', { erro: String(e.stack || e) }); }

/* ---------------- T7: notch / safe-area em paisagem (CDP Emulation.setSafeAreaInsetsOverride) ---------------- */
if (want('T7')) try {
  const { ctx, page } = await mk({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, userAgent: UA_IOS });
  const cdp = await ctx.newCDPSession(page);
  let ok = true; try { await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, left: 47, bottom: 21, right: 47 } }); } catch (e) { ok = String(e.message || e); }
  await page.goto(url, { waitUntil: 'load' }); await title(page); await sleep(900);
  const lay = await page.evaluate(() => { const g = document.getElementById('game').getBoundingClientRect(), c = window.__fibra.game.canvas.getBoundingClientRect(); return { insetsAplicados: ok0(), game: { l: g.left, t: g.top, r: innerWidth - g.right, b: innerHeight - g.bottom }, canvas: { l: Math.round(c.left), t: Math.round(c.top), w: Math.round(c.width), h: Math.round(c.height) } }; function ok0() { const d = document.createElement('div'); d.style.cssText = 'position:fixed;left:env(safe-area-inset-left);top:env(safe-area-inset-top);width:env(safe-area-inset-right);height:env(safe-area-inset-bottom)'; document.body.appendChild(d); const r = d.getBoundingClientRect(); d.remove(); return { left: r.left, top: r.top, right: r.width, bottom: r.height }; } });
  await shot(page, 'compat-t7-iphone13-paisagem-notch-titulo.png');
  await page.evaluate(() => { const f = window.__fibra, sm = f.game.scene; sm.getScenes(true).forEach(s => sm.stop(s.sys.settings.key)); f.State.player = 'Teste'; sm.start('Game'); });
  await page.waitForFunction(() => { const g = window.__fibra.game.scene.getScene('Game'); return g && g.controlEnabled; }, null, { timeout: 20000 }); await sleep(800);
  await shot(page, 'compat-t7-iphone13-paisagem-notch-jogo.png');
  const rc = await rectOf(page);
  done('T7_safe_area_notch', { overrideCDP: ok, layout: lay, canvasFinal: rc, nota: 'O contentor #game respeita env(safe-area-inset-*) (index.html:16) e o viewport tem viewport-fit=cover (index.html:5). Os botões ◀ ▶ ficam dentro da área segura. NÃO prova o comportamento real da barra do Safari nem do gesto de voltar (borda do ecrã).' });
  await ctx.close();
} catch (e) { done('T7_safe_area_notch', { erro: String(e.stack || e) }); }

/* ---------------- T11: Wake Lock num URL http:// da rede local (modo LAN) ---------------- */
if (want('T11')) try {
  const ips = Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address)).map(i => i.address);
  const ctx = await browser.newContext({ isMobile: true, hasTouch: true, viewport: { width: 844, height: 390 }, userAgent: UA_AND }); const page = await ctx.newPage();
  const res = {};
  for (const [nome, u] of [['localhost (considerado seguro)', url], ['IP da LAN http:// (o que o QR usa no modo LAN)', ips[0] ? `http://${ips[0]}:${PORT}/` : null], ['(HTTPS: não testado aqui; no VPS com certificado Let\'s Encrypt é seguro)', null]]) {
    if (!u) { res[nome] = 'n/d'; continue; }
    try { await page.goto(u, { waitUntil: 'domcontentloaded', timeout: 15000 }); res[nome] = await page.evaluate(() => ({ isSecureContext, wakeLockNoNavigator: 'wakeLock' in navigator })); } catch (e) { res[nome] = 'falhou: ' + String(e.message).slice(0, 80); }
  }
  done('T11_wake_lock_http_vs_https', Object.assign(res, { conclusao: 'navigator.wakeLock só existe em contexto seguro (HTTPS/localhost). No modo LAN (http://192.168.x.x) NÃO existe — mas o jogo também não o usa em lado nenhum (grep wakeLock = 0 ocorrências).' }));
  await ctx.close();
} catch (e) { done('T11_wake_lock_http_vs_https', { erro: String(e.stack || e) }); }

await browser.close(); srv.stop();
fs.writeFileSync(JSON_OUT, JSON.stringify(R, null, 1));
console.log('\nresultado em verificacao\\compat\\compat-ios-resultado.json');
