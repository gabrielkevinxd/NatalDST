// Corrida em grupo de ponta a ponta, com browsers reais (Chromium) e o servidor a correr de verdade:
//   1 ecrã principal 1920x1080  +  5 telemóveis emulados (toque, paisagem)  que entram pelo URL descodificado do QR.
// Duas rondas na mesma sala. Ritmos diferentes, uma queda de ligação a meio, um jogador que não termina.
// Fluxo v2: ao carregar em Começar os telemóveis veem a HISTÓRIA (Intro com painéis + narração) sincronizada pelo servidor (INTRO_S, aqui 20 s) e só depois a contagem;
// quem recarrega a meio da história volta ao painel certo, quem salta espera no lobby até à mesma hora de partida; ao chegar à casa o telemóvel mostra a cena final
// ("Natal ligado!" + narração + jingle) ANTES do resultado/ranking, e o resultado vai para o servidor logo ao chegar.
// A sala é a FIXA do evento (DSTELECOM, com HOST_TOKEN): o ecrã principal abre-se com /host#t=TOKEN, um telemóvel entra com o código em minúsculas,
// um intruso sem token não consegue assumir a sala, e o servidor é morto e reiniciado entre as duas rondas (a sala, a chave e o ranking sobrevivem).
import { chromium, devices } from 'playwright';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import path from 'node:path';
import fs from 'node:fs';
// aceleração por GPU (D3D11): com renderização por software, 6 páginas Phaser em simultâneo ficam a ~6 FPS e a corrida arrasta-se
const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--autoplay-policy=no-user-gesture-required'];   // (sem política de autoplay as falas esperariam por um toque, como num telemóvel antes do primeiro gesto)
import { startServer, watchPage, check, results, SHOTS, fmt, sleep } from './lib.mjs';
import { KbDriver, TouchDriver, playLevel, readState, LV } from './pilot.mjs';

const PORT = parseInt(process.env.E2E_PORT, 10) || 3917;
const T0 = Date.now();
const say = m => console.log(((Date.now() - T0) / 1000).toFixed(0).padStart(4) + 's  ' + m);
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, name) });
const gate = (st, pl) => st <= 0 ? LV.roe : st === 1 ? LV.poles[Math.min(pl, 4)] : st === 2 ? LV.pdo : st === 3 ? LV.door : 5364;

const SALA = 'DSTELECOM', HT = 'e2e-' + Math.random().toString(36).slice(2, 12) + '-token';   // sala fixa do evento e HOST_TOKEN deste teste
const INTRO = 20;   // = INTRO_S de produção
let srv = await startServer(PORT, { FIXED_ROOM: SALA, HOST_TOKEN: HT, INTRO_S: String(INTRO) });
const browser = await chromium.launch({ headless: true, args: GPU });
const bag = {}, expectedOffline = [], restartNoise = [];

const PHONES = [
  { name: 'Ana', w: 844, h: 390, input: 'toque', r1: { pause: 0 }, r2: { pause: 0 } },
  { name: 'Bruno', w: 844, h: 390, input: 'teclado', r1: { pause: 1200, stall: 0.3 }, r2: { pause: 300 } },
  { name: 'Carla', w: 667, h: 375, input: 'teclado', r1: { pause: 2500, stall: 0.5, mistakes: 0.7 }, r2: { pause: 500, mistakes: 0.4 } },
  { name: 'Diogo', w: 844, h: 390, input: 'teclado', r1: { pause: 800 }, r2: { pause: 0 } },
  { name: 'Eva', w: 568, h: 320, input: 'teclado', r1: { pause: 600 }, r2: { pause: 100 }, stop1: 2 }   // iPhone SE em paisagem
];

try {
  /* ---------------- ecrã principal ---------------- */
  const hctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const host = await hctx.newPage(); watchPage(host, 'host', bag);
  await host.goto(`http://127.0.0.1:${PORT}/host#t=${HT}`);
  await host.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 });
  const ready = await host.evaluate(() => window.__host.H.ready);
  say('sala ' + ready.room + ' criada; URL do QR: ' + ready.joinUrl);
  await host.waitForFunction(() => document.getElementById('qr').complete && document.getElementById('qr').naturalWidth > 0);
  const qrPng = PNG.sync.read(await host.locator('#qrbox').screenshot());
  const dec = jsQR(new Uint8ClampedArray(qrPng.data), qrPng.width, qrPng.height);
  const qrUrl = dec && dec.data;
  check('QR descodificado do ecrã principal', !!qrUrl, qrUrl);
  check('o QR aponta para o URL da sala fixa (…/?sala=DSTELECOM)', qrUrl === ready.joinUrl && /^http:\/\/[^/]+\/\?sala=DSTELECOM$/.test(qrUrl) && ready.room === SALA, 'esperado ' + ready.joinUrl);
  check('o URL do QR usa o IP da rede local (não localhost) e a porta do servidor', !/localhost|127\.0\.0\.1/.test(qrUrl) && qrUrl.includes(':' + PORT), qrUrl);
  check('o servidor imprimiu o mesmo endereço base ao arrancar', srv.log().includes(ready.base), ready.base);
  check('texto do URL no ecrã = URL do QR', (await host.textContent('#joinUrl')) === qrUrl.replace('http://', '') && (await host.textContent('#roomCode')) === ready.room);
  { // o nome da sala está bem à vista no ecrã principal (lobby): código grande dentro do cartão do QR e pílula no topo
    const box = await host.evaluate(() => { const r = document.getElementById('roomCode').getBoundingClientRect(), c = document.getElementById('join').getBoundingClientRect(), p = document.getElementById('roomPill'); return { w: r.width, cw: c.width, l: r.left - c.left, rt: c.right - r.right, pill: getComputedStyle(p).display !== 'none' && p.textContent.trim(), sw: document.getElementById('roomCode').scrollWidth, cl: document.getElementById('roomCode').clientWidth }; });
    check('ecrã principal (lobby): "DSTELECOM" em letras grandes dentro do cartão do QR (não corta) e pílula "Sala DSTELECOM" no topo', box.w > 0 && box.l >= 0 && box.rt >= 0 && box.sw <= box.cl + 1 && box.pill === 'Sala DSTELECOM', JSON.stringify(box));
    await shot(host, 'mp-00-lobby-sala-dstelecom.png');
    // intruso: sem HOST_TOKEN nem chave não cria nem assume a sala fixa, e o ecrã principal verdadeiro não é derrubado
    const ictx = await browser.newContext({ viewport: { width: 1280, height: 720 } }), ip = await ictx.newPage();
    await ip.goto(`http://127.0.0.1:${PORT}/host`);
    await ip.waitForFunction(() => { const w = document.getElementById('warn'); return w.style.display === 'block' && /código de acesso/.test(w.textContent); }, null, { timeout: 15000 });
    const intr = await ip.evaluate(() => ({ ready: !!window.__host.H.ready, warn: document.getElementById('warn').textContent }));
    const hostOk = await host.evaluate(() => ({ stopped: window.__host.H.stopped, open: !!(window.__host.H.ws && window.__host.H.ws.readyState === 1), subst: getComputedStyle(document.getElementById('subst')).display }));
    check('intruso: abrir /host sem o HOST_TOKEN nem a chave NÃO cria nem assume a sala DSTELECOM (aviso no ecrã) e o ecrã principal verdadeiro continua ligado', !intr.ready && hostOk.open && !hostOk.stopped && hostOk.subst === 'none', JSON.stringify({ intr, hostOk }));
    await ictx.close();
    const { default: WS } = await import('ws'); const raw = await new Promise((res, rej) => { const w = new WS(`ws://127.0.0.1:${PORT}/ws`); w.on('open', () => res(w)); w.on('error', rej); }), got = []; raw.on('message', d => { try { got.push(JSON.parse(d.toString())); } catch (e) {} });
    raw.send(JSON.stringify({ t: 'host:create', room: SALA, key: 'chave-errada', token: 'token-errado' })); await sleep(500); raw.close();
    check('intruso por WebSocket (chave e token errados): recebe host_token e nunca h:ready', got.some(m => m.t === 'error' && m.code === 'host_token') && !got.some(m => m.t === 'h:ready'), JSON.stringify(got.map(m => m.t + (m.code ? ':' + m.code : ''))));
  }
  await host.click('#btnSound');
  await host.waitForFunction(() => window.__host.Voz.log.some(e => e.ev === 'playing' && e.id === 'titulo_abertura'), null, { timeout: 15000 }).catch(() => {});
  check('ecrã principal: narração de abertura toca depois do gesto do anfitrião', await host.evaluate(() => window.__host.Voz.log.some(e => e.ev === 'playing' && e.id === 'titulo_abertura')));

  /* ---------------- telemóveis ---------------- */
  const phones = [];
  const voiceLog = [];   // tudo o que um telemóvel de grupo faria de voz: <audio>.play, new Audio, fetch e pedidos de rede a /audio/voz/ (acumulado no Node: sobrevive às recargas de página)
  async function newPhone(spec) {
    const ctx = await browser.newContext(Object.assign({}, devices['Pixel 7'], { viewport: { width: spec.w, height: spec.h }, screen: { width: spec.w, height: spec.h }, deviceScaleFactor: 2 }));
    await ctx.exposeBinding('__voiceEvt', (src, e) => { voiceLog.push(spec.name + ': ' + e); });
    await ctx.addInitScript(() => {
      const op = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { if (this.tagName !== 'VIDEO') window.__voiceEvt('play ' + this.tagName + ' ' + (this.currentSrc || this.src)); return op.apply(this, arguments); };
      const OA = window.Audio; window.Audio = new Proxy(OA, { construct(t, a) { window.__voiceEvt('new Audio ' + String(a[0] || '').slice(0, 40)); return Reflect.construct(t, a); } });
      const of = window.fetch; window.fetch = function (u) { try { const x = String(u && u.url || u); if (/\/audio\//.test(x)) window.__voiceEvt('fetch ' + x); } catch (e) {} return of.apply(this, arguments); };
    });
    const page = await ctx.newPage(); watchPage(page, spec.name, bag);
    page.on('request', r => { if (/\/audio\/voz\//.test(r.url())) voiceLog.push(spec.name + ': pedido ' + r.url()); });
    return { spec, ctx, page };
  }
  // aviso de rotação em retrato e ausência de scroll
  {
    const ctx = await browser.newContext(Object.assign({}, devices['Pixel 7'])), pg = await ctx.newPage(); watchPage(pg, 'retrato', bag);
    await pg.goto(qrUrl); await pg.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
    const d = await pg.evaluate(() => ({ disp: getComputedStyle(document.getElementById('rotate')).display, sw: document.documentElement.scrollWidth, iw: innerWidth, sh: document.documentElement.scrollHeight, ih: innerHeight }));
    check('telemóvel em retrato mostra o aviso "roda o telemóvel" a ocupar o ecrã', d.disp === 'flex');
    check('sem scroll horizontal/vertical acidental', d.sw <= d.iw && d.sh <= d.ih, JSON.stringify(d));
    await shot(pg, 'mp-extra-aviso-rodar.png'); await ctx.close();
  }
  for (const spec of PHONES) phones.push(await newPhone(spec));
  // entram todos pelo URL descodificado do QR
  await Promise.all(phones.map(async (ph, i) => {
    const { page, spec } = ph;
    await page.goto(i === 2 ? qrUrl.replace(SALA, SALA.toLowerCase()) : qrUrl);   // a Carla escreve o código em minúsculas (…?sala=dstelecom): tem de entrar na mesma sala
    await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
    if (i === 2) check('código em minúsculas (?sala=dstelecom) é aceite: o telemóvel fica na sala DSTELECOM', (await page.evaluate(() => window.__fibra.MP.room)) === SALA, await page.evaluate(() => window.__fibra.MP.room));
    if (i === 0) {
      check('ecrã inicial do telemóvel NÃO mostra "Sala DSTELECOM" (nem DSTELECOM) e o botão/texto dizem JOGAR', await page.evaluate(() => { const T = window.__fibra.game.scene.getScene('Title'), all = [T.sub.text].concat(T.form.filter(o => typeof o.text === 'string').map(o => o.text)).join('|'); return !/DSTELECOM/i.test(T.sub.text) && /Escreve o teu nome e clica em JOGAR/.test(all) && !/ENTRAR/.test(all); }));
      ph.cdp = await ph.ctx.newCDPSession(page);
      const vp = await page.evaluate(() => ({ iw: innerWidth, ih: innerHeight, touch: window.__fibra.game.scale.canvas ? ('ontouchstart' in window) : false }));
      check('telemóvel emulado: toque, paisagem ' + vp.iw + 'x' + vp.ih, vp.touch && vp.iw > vp.ih);
      await page.focus('#nome');
      const kb = await page.evaluate(() => { const e = document.getElementById('nome'); const b = e.getBoundingClientRect(); return { cls: e.classList.contains('kb'), top: b.top, bottom: b.bottom, ih: innerHeight }; });
      check('campo do nome com o teclado virtual: classe kb e totalmente visível (acima do teclado, ver resp-v2.mjs)', kb.cls && kb.top >= 0 && kb.bottom <= kb.ih, JSON.stringify(kb));
      await shot(page, 'mp-02-telemovel-entrada.png');
    }
    await page.fill('#nome', spec.name);
    if (spec.input === 'toque') { const r = await readState(page); await page.touchscreen.tap(r.rect.l + 480 * r.rect.w / 960, r.rect.t + (await page.evaluate(() => window.__fibra.game.scene.getScene('Title').form[3].y)) * r.rect.h / 540); }
    else await page.press('#nome', 'Enter');
    await page.waitForFunction(() => window.__fibra.MP.joined && window.__fibra.game.scene.isActive('MPLobby'), null, { timeout: 15000 });
    if (i === 0) await page.evaluate(() => { window.__multiTouch = 0; setInterval(() => { const T = window.__fibra.Touch; if (T.right && (T.jump || T.action || T.up)) window.__multiTouch++; }, 8); });
  }));
  await host.waitForFunction(n => window.__host.state && window.__host.state.players.length === n, PHONES.length, { timeout: 10000 });
  const lobbyNames = await host.$$eval('#chips .chip span', els => els.map(e => e.textContent));
  check('sala de espera do ecrã principal lista os 5 jogadores em tempo real', PHONES.every(p => lobbyNames.includes(p.name)), lobbyNames.join(', '));
  // a lista de nomes (roster) dos telemóveis é enviada no máximo 2×/s, por isso pode chegar até 500 ms depois de o ecrã principal já ver os 5: espera por ela
  await phones[0].page.waitForFunction(() => window.__fibra.MP.n === 5, null, { timeout: 4000 }).catch(() => {});
  const ph0 = await phones[0].page.evaluate(() => ({ n: window.__fibra.MP.n, scene: window.__fibra.game.scene.getScenes(true).map(s => s.sys.settings.key) }));
  check('telemóvel mostra "à espera do início" (MPLobby) com a lista da sala', ph0.scene.includes('MPLobby') && ph0.n === 5, JSON.stringify(ph0));
  const lobTxt = await phones[0].page.evaluate(() => window.__fibra.game.scene.getScene('MPLobby').children.list.filter(o => typeof o.text === 'string').map(o => o.text));
  check('telemóvel (lobby): "Olá, Ana!" e NENHUM "Sala DSTELECOM"', lobTxt.includes('Olá, Ana!') && !lobTxt.some(x => /^Salab|DSTELECOM/.test(x)), lobTxt.slice(0, 4).join(' | '));
  await sleep(700);
  await shot(host, 'mp-01-sala-de-espera-qr.png'); await shot(phones[0].page, 'mp-03-telemovel-espera.png');

  /* ---------------- uma ronda ---------------- */
  const stats = { avatarErr: [], posMatch: 0, posTotal: 0, orderOk: 0, orderTotal: 0, domMatch: 0, domTotal: 0, hostSeenOff: false, multi: 0 };
  // vigia em cada telemóvel: instante (relógio do servidor) em que a Game fica ativa/com controlo, sequência de cenas e instante do ack; reinstala-se depois de um reload
  const poll = ph => ph.page.evaluate(() => { window.__gameAt = 0; window.__sceneAt = 0; window.__ackAt = 0; window.__seq = []; let last = ''; clearInterval(window.__gt); window.__gt = setInterval(() => {
    const f = window.__fibra, sm = f.game.scene, g = sm.getScene('Game'), ia = sm.isActive('Game'), nowS = Date.now() + f.MP.offset;
    if (!window.__sceneAt && ia) window.__sceneAt = Date.now(); if (!window.__gameAt && ia && g.controlEnabled) window.__gameAt = Date.now();
    if (!window.__ackAt && f.MP.ack) window.__ackAt = nowS;
    const it = sm.getScene('Intro'), sc = sm.getScenes(true).map(s => s.sys.settings.key).filter(k => k !== 'HUD' && k !== 'PDO').join('+'), k = sc + (sc === 'Intro' && it ? '#' + it.idx : '');
    if (k !== last) { last = k; window.__seq.push({ t: nowS, k }); } }, 5); });
  async function round(no) {
    say('--- ronda ' + no + ': a carregar em "Começar corrida"');
    for (const ph of phones) await poll(ph);
    await host.click('#btnStart');
    await host.waitForFunction(() => document.body.dataset.phase === 'countdown', null, { timeout: 5000 });
    // ---- a história: o ecrã principal mostra-a e os telemóveis passam-na ao mesmo tempo
    const hi = await host.evaluate(() => ({ intro: document.getElementById('count').classList.contains('intro'), txt: document.getElementById('storyTxt').textContent, disp: getComputedStyle(document.getElementById('story')).display }));
    check('ronda ' + no + ': ecrã principal mostra a história (painéis + legenda, com a narração) antes da contagem', hi.intro && hi.disp !== 'none' && hi.txt.length > 20, JSON.stringify(hi));
    await Promise.all(phones.map(ph => ph.page.waitForFunction(() => window.__fibra.game.scene.isActive('Intro') || window.__fibra.game.scene.isActive('MPLobby') && window.__fibra.MP.phase === 'countdown', null, { timeout: 4000 })));
    await sleep(1500);
    const iPh = await Promise.all(phones.map(ph => ph.page.evaluate(() => { const sm = window.__fibra.game.scene, it = sm.getScene('Intro'); return { intro: sm.isActive('Intro'), group: !!(it && it.group), idx: it && it.idx, introMs: window.__fibra.MP.introMs }; })));
    check('ronda ' + no + ': os 5 telemóveis estão na história (Intro de grupo, painel 1) com INTRO_S = ' + INTRO + ' s', iPh.every(p => p.intro && p.group && p.idx === 0 && p.introMs === INTRO * 1000), JSON.stringify(iPh));
    if (no === 1) {   // a Carla salta a história (vai para o lobby até à contagem) e o Bruno recarrega a página a meio: voltam no sítio certo
      const car = phones[2], bru = phones[1], r = await readState(car.page);
      await car.page.touchscreen.tap(r.rect.l + 800 * r.rect.w / 960, r.rect.t + 38 * r.rect.h / 540);
      await car.page.waitForFunction(() => window.__fibra.game.scene.isActive('MPLobby') && window.__fibra.MP.skipRound === window.__fibra.MP.round, null, { timeout: 4000 });
      const sk = await car.page.evaluate(() => ({ txt: window.__fibra.game.scene.getScene('MPLobby').big.text, intro: window.__fibra.game.scene.isActive('Intro') }));
      check('Carla: "Saltar" leva ao ecrã de espera ("Prepara-te!") e não volta à história (a partida continua a ser à mesma hora para todos)', sk.txt === 'Prepara-te!' && !sk.intro, JSON.stringify(sk));
      await sleep(INTRO * 1000 * 0.36 - 1500 - 300);
      say('Bruno: a recarregar a página a meio da história');
      await bru.page.reload({ waitUntil: 'load' });
      await bru.page.waitForFunction(() => window.__fibra && window.__fibra.MP.joined && window.__fibra.game.scene.isActive('Intro'), null, { timeout: 20000 });
      await poll(bru);
      const rl = await bru.page.evaluate(() => ({ idx: window.__fibra.game.scene.getScene('Intro').idx, tocou: window.__fibra.Voz.log.filter(e => e.ev === 'playing').map(e => e.id) }));
      check('Bruno: recarregou a meio da história e voltou ao painel certo (não ao 1.º) sem repetir a fala que já passou', rl.idx >= 1 && rl.tocou.length === 0, JSON.stringify(rl));
    }
    // sequência de painéis no Ana (tem de ver os 3 painéis por ordem e depois a contagem, nos instantes do servidor)
    await Promise.all(phones.map(ph => ph.page.waitForFunction(() => window.__fibra.game.scene.isActive('MPLobby') && window.__fibra.MP.startAt - window.__fibra.MP.now() <= 4500, null, { timeout: 40000, polling: 50 })));
    const cnPh = await phones[1].page.evaluate(() => ({ phase: window.__fibra.MP.phase, num: window.__fibra.game.scene.getScene('MPLobby').lastN }));
    check('ronda ' + no + ': depois da história os telemóveis passam à contagem decrescente (MPLobby)', cnPh.phase === 'countdown' && cnPh.num >= 1 && cnPh.num <= 5, JSON.stringify(cnPh));
    await shot(phones[0].page, 'mp-03b-contagem-telemovel.png');
    const cn = await host.textContent('#cn');
    check('ronda ' + no + ': contagem decrescente visível no ecrã principal (depois da história)', /^[1-5]$/.test(cn.trim()) && !(await host.evaluate(() => document.getElementById('count').classList.contains('intro'))), 'mostra ' + cn);
    await Promise.all(phones.map(ph => ph.page.waitForFunction(() => window.__gameAt > 0, null, { timeout: 15000, polling: 20 })));
    const at = await Promise.all(phones.map(ph => ph.page.evaluate(() => ({ at: window.__gameAt, start: window.__fibra.MP.startAt, off: window.__fibra.MP.offset, seq: window.__seq, i0: window.__fibra.MP.introStart, ie: window.__fibra.MP.introEnd }))));
    {   // Ana (nunca recarregou, não saltou): painéis 0 → 1 → 2 → contagem → jogo, nos instantes do servidor
      const a = at[0], ks = a.seq.map(x => x.k), t1 = a.seq.find(x => x.k === 'Intro#1'), t2 = a.seq.find(x => x.k === 'Intro#2'), tl = a.seq.slice().reverse().find(x => x.k === 'MPLobby');
      const d = [t1.t - a.i0, t2.t - a.i0, tl.t - a.i0].map(v => Math.round(v / 100) / 10);
      check('ronda ' + no + ': Ana vê Intro#0 → #1 → #2 → MPLobby (contagem) → Game, nos instantes do servidor (27 % / 61 % / 100 % de ' + INTRO + ' s, ±0,8 s)', /Intro#0.*Intro#1.*Intro#2.*MPLobby.*Game/.test(ks.join('>')) && Math.abs(d[0] - INTRO * 0.27) < 0.8 && Math.abs(d[1] - INTRO * 0.61) < 0.8 && Math.abs(d[2] - INTRO) < 0.8, ks.join(' > ') + ' | ' + d.join(' / ') + ' s');
      check('ronda ' + no + ': ninguém parte antes da hora do servidor (controlo ativo ≥ startAt + 1,3 s em todos, incluindo quem saltou e quem recarregou)', at.every(x => x.at + x.off >= x.start + 1300 - 40), at.map(x => Math.round(x.at + x.off - x.start - 1300) + 'ms').join(', '));
    }
    const spread = Math.round(Math.max(...at.map(a => a.at + a.off)) - Math.min(...at.map(a => a.at + a.off)));
    const lateness = at.map(a => Math.round(a.at + a.off - a.start));   // instante local corrigido com o desvio do relógio do servidor
    const sceneSpread = await Promise.all(phones.map(ph => ph.page.evaluate(() => window.__sceneAt))).then(v => Math.max(...v) - Math.min(...v));
    check('ronda ' + no + ': arranque sincronizado (depois da história, da contagem, do salto e do reload) — controlo ativo em todos os telemóveis com diferença ≤ 250 ms', spread <= 250, 'dispersão ' + spread + ' ms (criação da cena: ' + sceneSpread + ' ms); controlo ativo ' + lateness.map(v => (v - 1300) + 'ms').join(', ') + ' depois do instante do servidor (+1,3 s de cena de saída da carrinha)');
    say('arrancou; dispersão ' + spread + ' ms');

    const ac = new AbortController(); let shotMid = false, shotPhone = false, dropDone = false, reloadDone = false, finishedAt = {};
    const pilots = phones.map((ph, idx) => {
      const spec = ph.spec, style = Object.assign({}, no === 1 ? spec.r1 : spec.r2);
      const driver = spec.input === 'toque' ? new TouchDriver(ph.page, ph.cdp) : new KbDriver(ph.page);
      return playLevel(ph.page, {
        driver, style, signal: ac.signal, maxMs: 560000, verbose: spec.name, stopAfterPole: no === 1 && spec.stop1 ? spec.stop1 : undefined,
        hook: async s => {
          if (no === 1 && spec.name === 'Diogo' && !dropDone && s.stage === 1 && s.polesDone === 2) {   // queda de ligação a meio da corrida
            dropDone = true;
            (async () => {
              const pid = await ph.page.evaluate(() => window.__fibra.MP.pid); ph.pidBefore = pid;
              say('Diogo: a desligar a rede (queda simulada) a meio da corrida');
              await ph.ctx.setOffline(true); await ph.page.evaluate(() => window.__fibra.MP.ws && window.__fibra.MP.ws.close());
              const t1 = Date.now(); let seenOff = false;
              while (Date.now() - t1 < 7000) { const hs = await host.evaluate(() => window.__host.state); const me = hs.players.find(p => p.name === 'Diogo'); if (me && !me.conn) seenOff = true; await sleep(250); }
              stats.hostSeenOff = seenOff;
              await ph.ctx.setOffline(false); say('Diogo: rede de volta');
              await ph.page.waitForFunction(() => window.__fibra.MP.connected, null, { timeout: 20000 });
              ph.pidAfter = await ph.page.evaluate(() => window.__fibra.MP.pid);
              ph.reconnectedAt = Date.now();
            })().catch(e => say('erro na queda: ' + e.message));
            expectedOffline.push('Diogo');
          }
          if (no === 2 && spec.name === 'Bruno' && !reloadDone && s.stage === 1 && s.polesDone === 1) {  // recarrega a página a meio (telemóvel que "morre" e volta)
            reloadDone = true; ph.pidBeforeReload = await ph.page.evaluate(() => window.__fibra.MP.pid);
            say('Bruno: a recarregar a página a meio da corrida');
            await ph.page.reload({ waitUntil: 'load' });
            await ph.page.waitForFunction(() => window.__fibra && window.__fibra.MP.joined, null, { timeout: 20000 });
            ph.pidAfterReload = await ph.page.evaluate(() => window.__fibra.MP.pid); await poll(ph);
            await ph.page.waitForFunction(() => window.__fibra.game.scene.isActive('Game'), null, { timeout: 20000 });
          }
        }
      }).then(r => { finishedAt[spec.name] = Date.now() - T0; say(spec.name + (r.finished ? ' chegou' : ' parado')); return r; });
    });
    // monitor: compara ecrã principal e telemóveis enquanto a corrida decorre
    const monitor = (async () => {
      while (!ac.signal.aborted) {
        await sleep(900);
        const hs = await host.evaluate(() => window.__host.state); if (!hs || hs.phase !== 'racing') continue;
        if (Date.now() - (stats.lastDiag || 0) > 30000) { stats.lastDiag = Date.now(); const sm = []; for (const ph of phones) { const q = await readState(ph.page).catch(() => null); sm.push(ph.spec.name + ':' + (q ? q.scenes.join('+') + ' e' + q.stage + ' p' + q.polesDone + (q.game ? ' x' + Math.round(q.game.x) + (q.game.ctl ? '' : ' !ctl') + (q.game.cableOut ? ' semcabo' : '') : '') : '?')); } say('estado: ' + sm.join(' | ')); }
        const dom = await host.evaluate(() => [...document.querySelectorAll('#lanes .lane')].map(l => ({ id: l.dataset.id, x: +l.dataset.x, left: parseFloat(l.querySelector('.av').style.left) })));
        const lb = await host.evaluate(() => [...document.querySelectorAll('#lb .row')].map(r => ({ id: r.dataset.id, pos: +r.dataset.pos, top: parseFloat(r.style.top) })));
        const sorted = lb.slice().sort((a, b) => a.top - b.top); stats.orderTotal++; if (sorted.every((r, i) => r.pos === i + 1)) stats.orderOk++;
        for (const d of dom) { const p = hs.players.find(q => q.id === d.id); if (!p) continue; stats.domTotal++; if (d.x === p.x && Math.abs(d.left - Math.min(100, p.x / 5400 * 100)) < 0.2) stats.domMatch++; }
        let best = 0;
        for (const ph of phones) {
          const s = await readState(ph.page).catch(() => null); if (!s || !s.game) continue;
          const me = hs.players.find(p => p.name === ph.spec.name); if (!me) continue;
          if (me.conn) { const g = Math.min(s.game.x, gate(s.stage, s.polesDone)); stats.avatarErr.push(Math.abs(g - me.x)); }
          const mp = await ph.page.evaluate(() => ({ r: window.__fibra.MP.rank, c: window.__fibra.MP.connected })).catch(() => null);
          if (mp && mp.c && me.conn && mp.r.pos) { stats.posTotal++; if (mp.r.pos === me.pos && mp.r.of === hs.total) stats.posMatch++; }
          best = Math.max(best, s.stage * 10 + s.polesDone);
        }
        if (!shotMid && no === 1 && best >= 14) { shotMid = true; await shot(host, 'mp-04-corrida-ecra-principal.png'); say('captura da corrida a meio (ecrã principal)'); }
        if (!shotPhone && no === 1 && best >= 14) { shotPhone = true; await shot(phones[0].page, 'mp-05-telemovel-a-jogar.png'); await shot(phones[2].page, 'mp-05b-telemovel-pequeno-a-jogar.png'); }
      }
    })();

    // espera que a ronda termine
    if (no === 1) {
      await host.waitForFunction(() => window.__host.state.finished >= 4, null, { timeout: 200000, polling: 1000 });
      const eva = await readState(phones[4].page);
      const hs0 = await host.evaluate(() => window.__host.state);
      check('ronda 1: com 4 de 5 chegados a corrida continua (Eva ainda por terminar)', hs0.phase === 'racing' && !hs0.players.find(p => p.name === 'Eva').fin && eva.polesDone === 2, 'poste ' + eva.polesDone);
      await phones[0].page.waitForFunction(() => window.__fibra.game.scene.isActive('MPEnd'), null, { timeout: 45000 });   // a cena final do Pai Natal passa primeiro (≈ 10 s)
      await sleep(1500); await shot(phones[0].page, 'mp-06-telemovel-espera-outros.png');
      const waitTxt = await phones[0].page.evaluate(() => ({ s: window.__fibra.game.scene.getScenes(true).map(x => x.sys.settings.key), ack: window.__fibra.MP.ack && window.__fibra.MP.ack.place }));
      check('quem chegou vê o seu resultado e espera pelos outros (MPEnd com confirmação do servidor)', waitTxt.s.includes('MPEnd') && waitTxt.ack >= 1, JSON.stringify(waitTxt));
      await host.click('#btnEnd'); await sleep(300); await host.click('#btnEnd');
    }
    await host.waitForFunction(() => window.__host.state.phase === 'ended', null, { timeout: 200000, polling: 500 });
    ac.abort(); await Promise.allSettled(pilots); await monitor;
    const final = await host.evaluate(() => ({ ranking: window.__host.state.ranking, reason: window.__host.state.reason, round: window.__host.state.round }));
    say('ronda ' + no + ' terminada (' + final.reason + ')');
    await sleep(1800);
    return { final, finishedAt };
  }

  async function verifyEnd(no, final, expectDnf) {
    const rk = final.ranking;
    await Promise.all(phones.map(ph => ph.page.waitForFunction(() => window.__fibra.MP.phase === 'ended' && window.__fibra.MP.results && window.__fibra.game.scene.isActive('MPEnd'), null, { timeout: 45000 })));   // quem acabou há pouco ainda vê a cena final: o ranking só aparece depois dela
    const per = await Promise.all(phones.map(async ph => ({ name: ph.spec.name, d: await ph.page.evaluate(() => { const f = window.__fibra; return { results: f.MP.results, ack: f.MP.ack, pid: f.MP.pid, pub: f.MP.pub, local: { t: Math.round(f.State.timeMs), d: f.State.deerHits, r: f.State.remEnd, fin: f.State.finished }, calc: f.calcScore }; }) })));
    const norm = r => JSON.stringify(r.map(x => [x.id, x.name, x.pos, x.score, x.timeMs, x.finished]));
    check('ronda ' + no + ': ranking final igual nos 5 telemóveis e no ecrã principal', per.every(p => norm(p.d.results) === norm(rk)), rk.map(r => (r.pos || '–') + '.' + r.name + ' ' + r.score).join(' | '));
    // fórmula: pontos do servidor = calcScore(tempo, renas, cabo) do cliente
    const calc = await phones[0].page.evaluate(rows => rows.filter(r => r.finished).map(r => [r.score, window.__fibra.calcScore(r.timeMs, r.deerHits, r.rem).total]), rk);
    check('ronda ' + no + ': pontos de cada jogador = fórmula 5000 − 10/s − 150/rena + 25/m (recalculada no servidor)', calc.length > 0 && calc.every(([a, b]) => a === b), calc.map(c => c.join('=')).join(' '));
    const own = per.filter(p => p.d.local.fin).map(p => { const row = rk.find(r => r.id === p.d.pub); return row && row.timeMs === p.d.local.t && row.deerHits === p.d.local.d && row.rem === p.d.local.r && p.d.ack && p.d.ack.score === row.score; });
    check('ronda ' + no + ': resultado do servidor coincide com o que cada telemóvel mediu e com a sua confirmação (ack)', own.length >= 1 && own.every(Boolean), own.length + ' jogadores comparados');
    const fin = rk.filter(r => r.finished), sortedOk = fin.every((r, i) => i === 0 || fin[i - 1].score > r.score || (fin[i - 1].score === r.score && fin[i - 1].timeMs <= r.timeMs));
    check('ronda ' + no + ': ordenado por pontos (desempate pelo tempo); posições 1..n', sortedOk && fin.every((r, i) => r.pos === i + 1));
    const dnf = rk.filter(r => !r.finished).map(r => r.name);
    check('ronda ' + no + ': quem não terminou aparece no fim como "não terminou"' + (expectDnf.length ? '' : ' (ninguém ficou por terminar)'), JSON.stringify(dnf) === JSON.stringify(expectDnf) && rk.slice(rk.length - dnf.length).every(r => !r.finished), 'não terminaram: ' + (dnf.join(', ') || 'ninguém'));
    const rows = await host.$$eval('#ranking .rrow', els => els.map(e => ({ nm: e.querySelector('.nm').textContent, pts: e.querySelector('.pts').textContent, pos: e.querySelector('.pos').textContent })));
    check('ronda ' + no + ': tabela do ecrã principal mostra o mesmo ranking (posição, nome, pontos)', rows.length === rk.length && rows.every((r, i) => r.nm === rk[i].name && r.pos === (rk[i].pos ? String(rk[i].pos) : '–') && (rk[i].finished ? r.pts.replace(/\s/g, '') === rk[i].score.toLocaleString('pt-PT').replace(/\s/g, '') : /não terminou/.test(r.pts))), rows.map(r => r.pos + ' ' + r.nm + ' ' + r.pts).join(' | '));
    const vit = await host.evaluate(() => window.__host.Voz.log.filter(e => e.ev === 'playing' && e.id === 'vitoria').length);
    check('ronda ' + no + ': narração de vitória no ecrã principal', vit >= 1);
    const vozTel = await Promise.all(phones.map(ph => ph.page.evaluate(() => ({ playing: window.__fibra.Voz.log.filter(e => e.ev === 'playing').map(e => e.id), fin: window.__fibra.State.finished }))));
    check('ronda ' + no + ': os telemóveis ficam em silêncio (nenhuma fala de voz: nem a história, nem a vitória, nem os avisos) e ninguém tocou/criou/pediu mp3 de voz (' + voiceLog.length + ' eventos de voz em todo o teste até agora)', vozTel.every(v => v.playing.length === 0) && vozTel.filter(v => v.fin).length >= 1 && voiceLog.length === 0, JSON.stringify({ playing: vozTel.map(v => v.playing.join('+')), voiceLog: voiceLog.slice(0, 4) }));
    // cena final antes do resultado: nos telemóveis que terminaram e não recarregaram a página, Game → End → MPEnd, com o ack do servidor ANTES de a cena final começar e a cena final a durar o jingle (≈ 6,5 s, sem voz no telemóvel)
    const seqs = await Promise.all(phones.map(ph => ph.page.evaluate(() => { const q = window.__seq || [], e = q.findIndex(x => x.k === 'End'), m = q.findIndex(x => x.k === 'MPEnd'); return { k: q.map(x => x.k), end: e >= 0 ? q[e].t : 0, mp: m >= 0 ? q[m].t : 0, ack: window.__ackAt, fin: window.__fibra.State.finished }; })));
    const okSeq = seqs.map((s, i) => ({ n: phones[i].spec.name, s })).filter(x => x.s.fin && !(no === 2 && x.n === 'Bruno'));
    check('ronda ' + no + ': quem terminou vê a cena final (End) ANTES do ranking (MPEnd), com o resultado já confirmado pelo servidor quando ela começa: ' + okSeq.map(x => x.n).join(', '),
      okSeq.length >= 1 && okSeq.every(x => /Game.*End.*MPEnd/.test(x.s.k.join('>')) && x.s.ack > 0 && x.s.ack <= x.s.end + 50 && x.s.mp - x.s.end >= 5500), okSeq.map(x => x.n + ': ack ' + (x.s.ack - x.s.end) + ' ms vs End, End dura ' + (x.s.mp - x.s.end) + ' ms').join(' | '));
  }

  const r1 = await round(1);
  await shot(host, 'mp-07-ranking-final-ecra-principal.png');
  await shot(phones[0].page, 'mp-08-ranking-final-telemovel.png'); await shot(phones[4].page, 'mp-08b-telemovel-nao-terminou.png'); await shot(phones[2].page, 'mp-08c-ranking-telemovel-pequeno.png');
  await verifyEnd(1, r1.final, ['Eva']);
  const d = phones[3];
  check('Diogo: perdeu a ligação a meio e o ecrã principal viu-o como desligado', stats.hostSeenOff);
  check('Diogo: reconectou com o mesmo id guardado no telemóvel (sem duplicar jogador)', d.pidBefore && d.pidBefore === d.pidAfter && r1.final.ranking.filter(r => r.name.startsWith('Diogo')).length === 1, d.pidBefore + ' → ' + d.pidAfter);
  check('Diogo: acabou e consta do ranking depois da queda', !!r1.final.ranking.find(r => r.name === 'Diogo' && r.finished));

  /* ---------------- o servidor morre (kill) com a ronda 1 terminada e volta: a sala DSTELECOM sobrevive ---------------- */
  {
    const nb = { console: (bag.console || []).length, requestfailed: (bag.requestfailed || []).length };
    const keyBefore = ready.key, nRank = await host.evaluate(() => { window.__r0 = window.__host.H.ready; return window.__host.state.ranking.length; });
    const pidsBefore = await Promise.all(phones.map(ph => ph.page.evaluate(() => window.__fibra.MP.pid)));
    say('a matar o servidor com a ronda 1 terminada e a reiniciá-lo…');
    const dataDir = srv.dataDir; srv.stop(); await sleep(2500);
    srv = await startServer(PORT, { FIXED_ROOM: SALA, HOST_TOKEN: HT, DATA_DIR: dataDir, INTRO_S: String(INTRO) });
    await host.waitForFunction(() => window.__host.H.ready && window.__host.H.ready !== window.__r0, null, { timeout: 30000 });
    const rd = await host.evaluate(() => ({ room: window.__host.H.ready.room, key: window.__host.H.ready.key, phase: window.__host.state && window.__host.state.phase, rk: window.__host.state && window.__host.state.ranking && window.__host.state.ranking.length, round: window.__host.state && window.__host.state.round }));
    check('servidor morto e reiniciado: o ecrã principal volta sozinho à MESMA sala DSTELECOM, com a mesma chave, a ronda 1 e o ranking', rd.room === SALA && rd.key === keyBefore && rd.phase === 'ended' && rd.rk === nRank && rd.round === 1, JSON.stringify(rd));
    await Promise.all(phones.map(ph => ph.page.waitForFunction(() => window.__fibra.MP.joined && window.__fibra.MP.connected, null, { timeout: 30000 })));
    const pidsAfter = await Promise.all(phones.map(ph => ph.page.evaluate(() => window.__fibra.MP.pid))), scenesAfter = await Promise.all(phones.map(ph => ph.page.evaluate(() => window.__fibra.game.scene.isActive('MPEnd'))));
    check('...e os 5 telemóveis voltam sozinhos com o mesmo id (sem duplicar jogadores) e continuam no ecrã de resultados', JSON.stringify(pidsBefore) === JSON.stringify(pidsAfter) && scenesAfter.every(Boolean), JSON.stringify({ iguais: JSON.stringify(pidsBefore) === JSON.stringify(pidsAfter), emResultados: scenesAfter }));
    await host.waitForFunction(n => window.__host.state.players.filter(p => p.conn).length === n && window.__host.state.players.length === n, PHONES.length, { timeout: 15000 });
    check('...e o ecrã principal vê os 5 jogadores ligados (nenhum duplicado)', true);
    // as mensagens de consola/pedidos falhados desta janela (browser a falhar a ligar ao servidor que estava em baixo) são esperadas
    for (const k of ['console', 'requestfailed']) restartNoise.push(...(bag[k] || []).slice(nb[k]).filter(m => /WebSocket|ERR_CONNECTION|ERR_EMPTY|ERR_ABORTED|net::ERR/.test(m)));
  }

  /* ---------------- segunda ronda, mesma sala ---------------- */
  await host.click('#btnNew');
  await Promise.all(phones.map(ph => ph.page.waitForFunction(() => window.__fibra.MP.phase === 'lobby' && window.__fibra.game.scene.isActive('MPLobby'), null, { timeout: 10000 })));
  const chips2 = await host.$$eval('#chips .chip span', els => els.map(e => e.textContent));
  check('segunda ronda na mesma sala (DSTELECOM): todos voltam à sala de espera (telemóveis e ecrã principal)', PHONES.every(p => chips2.includes(p.name)) && (await host.evaluate(() => window.__host.state.round)) === 2 && (await host.evaluate(() => window.__host.H.ready.room)) === SALA, chips2.join(', '));
  await sleep(500);
  const r2 = await round(2);
  await shot(host, 'mp-09-ronda2-ranking-ecra-principal.png'); await shot(phones[3].page, 'mp-10-ronda2-ranking-telemovel.png');
  check('ronda 2: terminou sozinha quando todos chegaram', r2.final.reason === 'todos-terminaram', r2.final.reason);
  await verifyEnd(2, r2.final, []);
  const b = phones[1];
  check('Bruno: recarregou a página a meio e voltou à corrida com o mesmo id', b.pidBeforeReload && b.pidBeforeReload === b.pidAfterReload && r2.final.ranking.filter(r => r.name === 'Bruno').length === 1 && r2.final.ranking.find(r => r.name === 'Bruno').finished, b.pidBeforeReload + ' → ' + b.pidAfterReload);

  /* ---------------- estatísticas da corrida ---------------- */
  const errs = stats.avatarErr.slice().sort((a, b) => a - b), med = errs[Math.floor(errs.length / 2)] || 0, p90 = errs[Math.floor(errs.length * 0.9)] || 0;
  check('avatares no ecrã principal seguem a posição real no nível (erro mediano ≤ 60 px de jogo, p90 ≤ 200 px)', errs.length > 20 && med <= 60 && p90 <= 200, errs.length + ' amostras; mediana ' + Math.round(med) + ' px, p90 ' + Math.round(p90) + ' px (de 5800 px)');
  check('posição dos avatares no DOM = progresso enviado (left % = x/5400)', stats.domTotal > 20 && stats.domMatch / stats.domTotal >= 0.9, stats.domMatch + '/' + stats.domTotal);
  check('classificação ao vivo ordenada por posição no ecrã principal', stats.orderTotal > 10 && stats.orderOk / stats.orderTotal >= 0.95, stats.orderOk + '/' + stats.orderTotal + ' amostras');
  check('"n.º de N" nos telemóveis = posição do servidor (≥ 85 % das amostras; difere só em transições)', stats.posTotal > 20 && stats.posMatch / stats.posTotal >= 0.85, stats.posMatch + '/' + stats.posTotal);
  const mAna = await phones[0].page.evaluate(() => window.__multiTouch || 0);
  check('multitoque real (CDP): o telemóvel da Ana andou e saltou/agiu ao mesmo tempo', mAna > 0, mAna + ' amostras com ▶ premido junto com Saltar/E/▲');

  await hctx.close(); for (const p of phones) await p.ctx.close();
} catch (e) { check('execução sem exceção', false, e.stack || String(e)); }

const exp = (bag.console || []).filter(m => /^Diogo:.*(WebSocket connection to|ERR_INTERNET_DISCONNECTED|Failed to load resource: net::ERR_INTERNET)/.test(m));
for (const k of ['console', 'pageerror', 'http', 'requestfailed']) {
  const list = (bag[k] || []).filter(m => !(k === 'console' && exp.includes(m)) && !restartNoise.includes(m));
  check('zero ' + (k === 'console' ? 'erros de consola' : k === 'pageerror' ? 'exceções na página' : k === 'http' ? 'respostas HTTP ≥ 400 (404…)' : 'pedidos falhados'), list.length === 0, list.slice(0, 6).join(' | '));
}
if (exp.length) console.log('  (nota: ' + exp.length + ' mensagem(ns) de consola do Diogo são o erro esperado do browser ao tentar reconectar durante a queda de rede simulada)');
await browser.close();
const log = srv.log(); srv.stop();
fs.writeFileSync(path.join(SHOTS, 'mp-grupo-servidor.log'), log);
const bad = results.filter(r => !r.ok);
console.log(`\nGrupo: ${results.length - bad.length}/${results.length} verificações OK em ${fmt(Date.now() - T0)}`);
fs.writeFileSync(path.join(SHOTS, 'mp-grupo-resultado.json'), JSON.stringify(results, null, 1));
process.exit(bad.length ? 1 : 0);
