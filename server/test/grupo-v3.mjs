// Grupo v3: telemóveis em silêncio, história com voz só no ecrã principal, textos novos e sem "Sala DSTELECOM" no telemóvel.
//   (a) nenhum "Sala DSTELECOM" (nem "DSTELECOM" em maiúsculas) visível no telemóvel, em nenhuma cena do fluxo de grupo (Title, lobby, história, contagem, jogo, cena final, resultado);
//   (b) textos novos do modo grupo e NENHUMA string antiga da lista do dono — no telemóvel (cenas + DOM + mensagens do servidor por WebSocket), no ecrã principal e no código-fonte;
//   (c) em modo grupo o telemóvel não cria nem toca nenhum <audio>/Audio de voz e não pede /audio/voz/ (instrumenta HTMLMediaElement.play, new Audio, fetch e os pedidos de rede);
//   (d) a história do telemóvel avança sozinha pelos 3 painéis, sem nenhum toque/tecla, e acaba na contagem à hora do servidor;
//   (e) o ecrã principal mostra os painéis (mesmas legendas do telemóvel) e chama play de intro_1/2/3 nos tempos certos (URL com ?v=hash); sem som ativado mostra "Ativar som" e continua sincronizado;
//   (f) o modo SOLO continua a tocar voz (titulo_abertura, intro_1…).
//   node grupo-v3.mjs   (E2E_PORT muda a porta; INTRO_S = 12 s para ser rápido: os painéis acabam a 27 % / 61 % / 100 %)
import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { startServer, watchPage, check, results, ROOT, SHOTS, fmt, sleep } from './lib.mjs';

const PORT = parseInt(process.env.E2E_PORT, 10) || 3991, INTRO = 12, F = [0.27, 0.61, 1];
const T0 = Date.now(), say = m => console.log(((Date.now() - T0) / 1000).toFixed(0).padStart(4) + 's  ' + m);
const HT = 'v3-' + Math.random().toString(36).slice(2, 12) + '-token';
const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--autoplay-policy=no-user-gesture-required'];
const srv = await startServer(PORT, { FIXED_ROOM: 'DSTELECOM', HOST_TOKEN: HT, INTRO_S: String(INTRO) });
const browser = await chromium.launch({ headless: true, args: GPU });
const bag = {};

// instrumentação (antes de qualquer script da página): tudo o que toca som, cria Audio, faz fetch, e cada gesto de entrada
const INSTR = () => {
  window.__media = []; window.__audioNew = []; window.__fetches = []; window.__inputs = 0; window.__texts = new Set();
  const op = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    const e = { tag: this.tagName, src: this.currentSrc || this.src || '', t: Date.now(), ct: -1 }; window.__media.push(e);
    setTimeout(() => { try { e.ct = this.currentTime; } catch (x) {} }, 400);
    return op.apply(this, arguments);
  };
  const OA = window.Audio; window.Audio = new Proxy(OA, { construct(t, a) { window.__audioNew.push(String(a[0] || '')); return Reflect.construct(t, a); } });
  const of = window.fetch; window.fetch = function (u) { try { window.__fetches.push(String(u && u.url || u)); } catch (x) {} return of.apply(this, arguments); };
  ['pointerdown', 'touchstart', 'keydown', 'click', 'mousedown'].forEach(ev => addEventListener(ev, () => { window.__inputs++; }, true));
  // todos os textos visíveis do jogo (cenas Phaser, também dentro de contentores) + texto do DOM, acumulados
  const walk = o => { if (!o) return; if (typeof o.text === 'string' && o.text) window.__texts.add(o.text); if (o.list) o.list.forEach(walk); };
  setInterval(() => { try { const f = window.__fibra; if (f && f.game) f.game.scene.getScenes(true).forEach(s => s.children.list.forEach(walk)); window.__texts.add('DOM| ' + document.body.innerText); const n = document.getElementById('nome'); if (n && n.style.display !== 'none') window.__texts.add('INPUT| ' + n.placeholder); window.__texts.add('TITLE| ' + document.title); } catch (x) {} }, 120);
};
const newCtx = (o = {}) => browser.newContext(Object.assign({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }, o));
const hasVoice = u => /\/audio\/voz\//.test(u);
const seqPoller = () => { window.__seq = []; let last = ''; setInterval(() => { try { const f = window.__fibra, sm = f.game.scene, sc = sm.getScenes(true).map(s => s.sys.settings.key).filter(k => k !== 'HUD' && k !== 'PDO').join('+'), it = sm.getScene('Intro'); const k = sc + (sc === 'Intro' && it ? '#' + it.idx : ''); if (k !== last) { last = k; window.__seq.push({ t: Date.now() + f.MP.offset, k }); } } catch (x) {} }, 10); };

// ---------- strings antigas (lista do dono) e frases proibidas ----------
const OLD = [[/esta\s+zona/i, 'esta zona (tem fibra)'], [/Leva a fibra/i, 'Leva a fibra'], [/carrega em JOGAR/i, 'carrega em JOGAR'], [/\(ou Enter\)/i, '(ou Enter)'], [/ENTRAR NA SALA/i, 'ENTRAR NA SALA'],
  [/Corrida encerrada/i, 'Corrida encerrada pelo anfitrião'], [/Fibra ótica na casa do Pai Natal/i, 'Fibra ótica na casa do Pai Natal'], [/Corrida em grupo/i, 'Corrida em grupo'], [/toca em JOGAR/i, 'toca em JOGAR']];
const SALA_RE = /\bSala\s+DSTELECOM\b/i, DST_UP = /\bDSTELECOM\b/;   // "dstelecom" em minúsculas (legenda "técnico da dstelecom") é a marca e fica

let sock = { phone: [], host: [] };
try {
  /* ===================== ecrã principal (desbloqueado: um clique, como o anfitrião faz) ===================== */
  const hctx = await browser.newContext({ viewport: { width: 1280, height: 720 } }); await hctx.addInitScript(INSTR);
  const host = await hctx.newPage(); watchPage(host, 'host', bag);
  host.on('websocket', ws => ws.on('framereceived', f => { if (typeof f.payload === 'string') sock.host.push(f.payload); }));
  await host.goto(`http://127.0.0.1:${PORT}/host#t=${HT}`);
  await host.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 });
  const ready = await host.evaluate(() => window.__host.H.ready);
  await host.click('#btnSound');   // gesto do anfitrião: desbloqueia o som
  await host.evaluate(() => { window.__media.length = 0; });

  /* ===================== telemóvel de grupo (instrumentado) ===================== */
  const pctx = await newCtx(); await pctx.addInitScript(INSTR);
  const phone = await pctx.newPage(); watchPage(phone, 'telemóvel', bag);
  const phoneReq = []; phone.on('request', r => { if (hasVoice(r.url())) phoneReq.push(r.url()); });
  phone.on('websocket', ws => ws.on('framereceived', f => { if (typeof f.payload === 'string') sock.phone.push(f.payload); }));
  await phone.goto(ready.joinUrl); await phone.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
  await sleep(800);
  { // (b) ecrã inicial do grupo
    const t = await phone.evaluate(() => { const T = window.__fibra.game.scene.getScene('Title'); return { title: T.tt.text, sub: T.sub.text, form: T.form.filter(o => typeof o.text === 'string').map(o => o.text), doc: document.title }; });
    check('(b) ecrã inicial do grupo: título "Fibra ótica em casa do Pai Natal - Jogar em Grupo" (no jogo e no separador do browser)', t.title.replace(/\s+/g, ' ') === 'Fibra ótica em casa do Pai Natal - Jogar em Grupo' && t.doc === 'Fibra ótica em casa do Pai Natal - Jogar em Grupo', JSON.stringify({ title: t.title, doc: t.doc }));
    check('(b) ecrã inicial do grupo: "Escreve o teu nome e clica em JOGAR" e o botão diz JOGAR (não ENTRAR NA SALA)', t.form.includes('Escreve o teu nome e clica em JOGAR') && t.form.includes('JOGAR') && !t.form.some(x => /ENTRAR/i.test(x)), JSON.stringify(t.form));
    check('(a) ecrã inicial do grupo: sem "Sala DSTELECOM" no subtítulo (agora "Leva fibra ótica até à aldeia do Pai Natal e salva o Natal!")', t.sub === 'Leva fibra ótica até à aldeia do Pai Natal e salva o Natal!' && !SALA_RE.test(t.sub), t.sub);
  }
  await phone.fill('#nome', 'Ana'); await phone.press('#nome', 'Enter');
  await phone.waitForFunction(() => window.__fibra.MP.joined && window.__fibra.game.scene.isActive('MPLobby'), null, { timeout: 15000 });
  await host.waitForFunction(() => window.__host.state && window.__host.state.players.length === 1, null, { timeout: 10000 });
  await sleep(1200);
  { // (a) lobby: só "Olá, Ana!" (sem "Sala …") e a lista da sala
    const lob = await phone.evaluate(() => window.__fibra.game.scene.getScene('MPLobby').children.list.filter(o => typeof o.text === 'string' && o.text).map(o => o.text));
    check('(a) lobby do telemóvel: "Olá, Ana!" sem "Sala DSTELECOM" por cima', lob.includes('Olá, Ana!') && !lob.some(x => /^Sala\b/i.test(x) || SALA_RE.test(x) || DST_UP.test(x)), JSON.stringify(lob));
  }
  // o host mostra só o logótipo dstelecom: nenhum "Sala DSTELECOM" nem "Sala " em nenhuma fase (innerText = só o que está visível)
  const hostTxt = async () => (await host.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
  const semSala = async fase => { const t = await hostTxt(); check('(host) ' + fase + ': texto visível sem "Sala DSTELECOM" nem "Sala " e sem pílula/código da sala', !/Sala DSTELECOM/i.test(t) && !/Sala /i.test(t) && !(await host.isVisible('#roomPill')) && !(await host.isVisible('#roomCode')) && await host.isVisible('#logoTop') && t.includes('Fibra ótica em casa do Pai Natal - Jogar em Grupo') && t.includes('Link de recuperação'), t.slice(0, 160)); };
  await semSala('lobby');

  /* ===================== ronda 1: história → contagem → corrida → o anfitrião encerra ===================== */
  await phone.evaluate(seqPoller); await phone.evaluate(() => { window.__inputs = 0; });
  await host.click('#btnStart');
  await host.waitForFunction(() => document.body.dataset.phase === 'countdown' && window.__host.state.startAt > 0, null, { timeout: 5000 });
  const hostT = await host.evaluate(() => { const s = window.__host.state; return { startAt: s.startAt, cd: s.cdMs, I: s.introMs }; });
  const i0 = hostT.startAt - hostT.cd - hostT.I;
  check('o servidor reserva INTRO_S = ' + INTRO + ' s para a história', hostT.I === INTRO * 1000 && hostT.cd === 5000, JSON.stringify(hostT));
  await host.waitForFunction(() => document.getElementById('count').classList.contains('intro'), null, { timeout: 4000 });

  // (e) ecrã principal: 3 painéis (canvas diferente em cada um), legendas iguais às do telemóvel, voz nos tempos certos
  const seen = [];
  for (let k = 0; k < 3; k++) {
    const at = i0 + (k ? F[k - 1] * INTRO * 1000 : 0) + (F[k] - (k ? F[k - 1] : 0)) * INTRO * 1000 * 0.6;   // 60 % do painel k (hora do servidor)
    const wait = at - (await host.evaluate(() => Date.now() + window.__host.H.offset));
    if (wait > 0) await sleep(wait);
    const h = await host.evaluate(() => { const cv = document.getElementById('storyCv'), g = cv.getContext('2d'), d = g.getImageData(0, 0, cv.width, cv.height).data; let sum = 0, nz = 0; const cols = new Set(); for (let i = 0; i < d.length; i += 4 * 37) { sum = (sum * 31 + d[i] * 3 + d[i + 1] * 5 + d[i + 2] * 7) | 0; if (d[i + 3]) nz++; cols.add((d[i] >> 4) + ',' + (d[i + 1] >> 4) + ',' + (d[i + 2] >> 4)); }
      const r = cv.getBoundingClientRect(); return { txt: document.getElementById('storyTxt').textContent, idx: document.getElementById('storyTxt').dataset.i, sum, cols: cols.size, w: Math.round(r.width), h: Math.round(r.height), vis: getComputedStyle(document.getElementById('story')).display, dots: [...document.getElementById('storyDots').children].map(d => d.classList.contains('on')).join(',') }; });
    const ph = await phone.evaluate(() => { const it = window.__fibra.game.scene.getScene('Intro'); return it && window.__fibra.game.scene.isActive('Intro') ? { idx: it.idx, cap: it.caption.text } : null; });
    seen.push({ h, ph });
    if (k === 0) { /* (c)(d) o telemóvel não toca nada */ }
  }
  await semSala('história');
  check('(e) ecrã principal: mostra a história (#story visível, painel 1 → 2 → 3 nos instantes do servidor)', seen.every((s, k) => s.h.vis === 'flex' && s.h.idx === String(k) && s.h.dots.split(',')[k] === 'true' && s.h.w >= 500 && s.h.h >= 200), JSON.stringify(seen.map(s => s.h)));
  check('(e) ecrã principal: cada painel é um desenho diferente e não está em branco (canvas)', new Set(seen.map(s => s.h.sum)).size === 3 && seen.every(s => s.h.cols >= 8), seen.map(s => s.h.sum + '/' + s.h.cols + ' cores').join(' | '));
  check('(e) ecrã principal: as legendas são as MESMAS do telemóvel (painel a painel)', seen.every(s => s.ph && s.ph.idx === Number(s.h.idx) && s.ph.cap === s.h.txt), JSON.stringify(seen.map(s => [s.h.txt, s.ph && s.ph.cap])));
  await phone.waitForFunction(() => window.__fibra.game.scene.isActive('MPLobby') && window.__fibra.MP.startAt - window.__fibra.MP.now() <= 4600, null, { timeout: 30000, polling: 40 });
  await host.waitForFunction(() => !document.getElementById('count').classList.contains('intro'), null, { timeout: 8000, polling: 40 });
  const hm = await host.evaluate(() => ({ media: window.__media.map(m => ({ tag: m.tag, src: m.src, t: m.t })), off: window.__host.H.offset, ver: window.__host.Voz.ver, ready: window.__host.Voz.unlocked }));
  const plays = hm.media.filter(m => /intro_\d\.mp3/.test(m.src)).map(m => ({ id: /intro_(\d)/.exec(m.src)[1], at: Math.round((m.t + hm.off - i0) / 100) / 10, url: m.src }));
  const want = [0, F[0] * INTRO, F[1] * INTRO];
  check('(e) ecrã principal chama play() de intro_1, intro_2 e intro_3 uma vez cada, por ordem', plays.map(p => p.id).join() === '1,2,3', JSON.stringify(plays));
  check('(e) …nos tempos certos: início da história, 27 % e 61 % de ' + INTRO + ' s (±0,5 s, relógio do servidor)', plays.length === 3 && plays.every((p, k) => Math.abs(p.at - want[k]) <= 0.5), plays.map(p => p.at + 's').join(' / ') + ' (esperado ' + want.map(v => v.toFixed(1)).join(' / ') + ')');
  { // mapa de versões VOZV: servido no host.html (como no index.html) e usado nas falas
    const mp3 = id => crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'audio', 'voz', id + '.mp3'))).digest('hex').slice(0, 20).slice(0, 8);
    const srvVer = html => { const m = /ver:\s*(\{[^}]*\})/.exec(html); return m ? JSON.parse(m[1]) : null; };
    const hostHtml = await (await fetch(`http://127.0.0.1:${PORT}/host`)).text(), idxHtml = await (await fetch(`http://127.0.0.1:${PORT}/`)).text();
    const vh = srvVer(hostHtml), vi = srvVer(idxHtml);
    check('(e) o mapa VOZV (hash de cada mp3) chega ao host.html e é o mesmo do index.html', vh && vi && ['intro_1', 'intro_2', 'intro_3', 'vitoria', 'titulo_abertura'].every(id => vh[id] && vh[id] === vi[id] && vh[id] === mp3(id)) && JSON.stringify(hm.ver) === JSON.stringify(vh), JSON.stringify(vh && { intro_1: vh.intro_1, intro_2: vh.intro_2, intro_3: vh.intro_3 }));
    check('(e) as vozes da história tocam com o URL versionado ?v=hash', plays.length === 3 && plays.every(p => new RegExp('/audio/voz/intro_' + p.id + '\\.mp3\\?v=' + vh['intro_' + p.id] + '$').test(p.url)), plays.map(p => p.url.replace(/^.*\/audio/, '/audio')).join(' | '));
  }
  // (d) o telemóvel avançou sozinho: Intro#0 → #1 → #2 → MPLobby (contagem) → Game, sem nenhum gesto
  await phone.waitForFunction(() => window.__fibra.game.scene.isActive('Game'), null, { timeout: 20000 });
  const q = await phone.evaluate(() => ({ seq: window.__seq, inputs: window.__inputs }));
  const ks = q.seq.map(x => x.k), t1 = q.seq.find(x => x.k === 'Intro#1'), t2 = q.seq.find(x => x.k === 'Intro#2'), tl = q.seq.slice().reverse().find(x => x.k === 'MPLobby');
  const dd = [t1.t - i0, t2.t - i0, tl.t - i0].map(v => Math.round(v / 100) / 10);
  check('(d) a história do telemóvel avança sozinha pelos 3 painéis (Intro#0 → #1 → #2 → contagem → Game) nos instantes do servidor (±0,8 s)', /Intro#0.*Intro#1.*Intro#2.*MPLobby.*Game/.test(ks.join('>')) && Math.abs(dd[0] - INTRO * F[0]) < 0.8 && Math.abs(dd[1] - INTRO * F[1]) < 0.8 && Math.abs(dd[2] - INTRO) < 0.8, ks.join(' > ') + ' | ' + dd.join(' / ') + ' s');
  check('(d) …sem nenhum toque nem tecla durante a história e a contagem (0 eventos de entrada)', q.inputs === 0, q.inputs + ' eventos');
  const introPh = await phone.evaluate(() => [...window.__texts].filter(t => /Véspera|Wi-Fi|esperança|A corrida começa em/.test(t)));
  check('(b) legendas da história no telemóvel iguais às pedidas ("fibra ótica à casa do Pai Natal", "deles chegarem")', introPh.some(t => t === 'Véspera de Natal. Na aldeia do Pai Natal, a internet deixou de funcionar…') && introPh.some(t => /Sem cobertura de fibra, não há forma deles chegarem!/.test(t)) && introPh.some(t => /levar fibra ótica à casa do Pai Natal!/.test(t)), JSON.stringify(introPh.slice(0, 5)));

  // jogo a correr: placa final e toasts do jogo (todos chamam Voz.play); o telemóvel continua em silêncio
  await phone.waitForFunction(() => { const g = window.__fibra.game.scene.getScene('Game'); return window.__fibra.game.scene.isActive('Game') && g.controlEnabled; }, null, { timeout: 15000 });
  const sign = await phone.evaluate(() => { const found = []; const walk = o => { if (o && typeof o.text === 'string') found.push(o.text); if (o && o.list) o.list.forEach(walk); }; window.__fibra.game.scene.getScene('Game').children.list.forEach(walk); return found.filter(t => /FIBRA|fibra/.test(t)); });
  check('(b) placa final: "A CASA DO PAI NATAL JÁ TEM FIBRA" (e não "esta zona tem fibra")', sign.some(t => t.replace(/\n/g, ' ') === 'A CASA DO PAI NATAL JÁ TEM FIBRA') && !sign.some(t => /esta zona/i.test(t)), JSON.stringify(sign));
  await phone.evaluate(() => { const V = window.__fibra.Voz; ['roe_ligado', 'poste_fixo', 'pdo_ligado', 'renas', 'vento', 'bobina_vazia', 'titulo_abertura', 'intro_1', 'vitoria'].forEach(id => V.play(id)); });   // o que o jogo faz nos toasts: nada pode tocar
  await phone.evaluate(() => { const sm = window.__fibra.game.scene; sm.start('End'); });   // cena final do grupo (chama Voz.play('vitoria'))
  await phone.waitForFunction(() => window.__fibra.game.scene.isActive('End'), null, { timeout: 5000 }); await sleep(1200);

  const snap = () => phone.evaluate(() => ({ media: window.__media, audioNew: window.__audioNew, fetches: window.__fetches, texts: [...window.__texts], log: window.__fibra.Voz.log.map(e => e.ev + ':' + e.id) }));
  const P1 = await snap();   // a recarga da página no fim zera as variáveis da página: guarda-se o balanço antes dela
  // o anfitrião encerra o jogo: o telemóvel mostra "Jogo encerrado pelo anfitrião"
  await host.click('#btnEnd'); await sleep(250); await host.click('#btnEnd');
  await host.waitForFunction(() => document.body.dataset.phase === 'ended', null, { timeout: 10000 });
  await phone.waitForFunction(() => window.__fibra.game.scene.isActive('MPEnd') && window.__fibra.MP.reason === 'anfitriao', null, { timeout: 10000 }); await sleep(900);
  const endTxt = await phone.evaluate(() => { const out = []; const walk = o => { if (o && typeof o.text === 'string') out.push(o.text); if (o && o.list) o.list.forEach(walk); }; window.__fibra.game.scene.getScene('MPEnd').children.list.forEach(walk); return out; });
  check('(b) telemóvel (fim): "Jogo encerrado pelo anfitrião" (e não "Corrida encerrada pelo anfitrião. Ronda N")', endTxt.some(t => t.replace(/\n/g, ' ').includes('Jogo encerrado pelo anfitrião')) && !endTxt.some(t => /Corrida encerrada|Ronda \d/i.test(t)), JSON.stringify(endTxt.filter(t => /encerr|Ronda/i.test(t))));
  check('ecrã principal (fim sem chegadas): o título é "Resultados" (não "Natal ligado!")', (await host.textContent('#endTitle')).trim() === 'Resultados', await host.textContent('#endTitle'));
  check('(b) ecrã principal (fim): "Jogo encerrado pelo anfitrião"', (await host.textContent('#endReason')).trim() === 'Jogo encerrado pelo anfitrião', await host.textContent('#endReason'));
  // quem volta a ligar-se depois do fim também fica a saber o motivo (o servidor envia reason no estado)
  await phone.reload({ waitUntil: 'load' }); await phone.waitForFunction(() => window.__fibra && window.__fibra.MP.joined && window.__fibra.game.scene.isActive('MPEnd'), null, { timeout: 20000 }); await sleep(900);
  const endTxt2 = await phone.evaluate(() => { const out = []; const walk = o => { if (o && typeof o.text === 'string') out.push(o.text); if (o && o.list) o.list.forEach(walk); }; window.__fibra.game.scene.getScene('MPEnd').children.list.forEach(walk); return out; });
  check('(b) depois de recarregar a página no fim, o telemóvel continua a dizer "Jogo encerrado pelo anfitrião" (motivo vem no estado do servidor)', endTxt2.some(t => t.replace(/\n/g, ' ').includes('Jogo encerrado pelo anfitrião')), JSON.stringify(endTxt2.filter(t => /encerr/i.test(t))));
  const hostMedia1 = await host.evaluate(() => window.__media.map(m => m.src));
  check('o ecrã principal NÃO diz "Natal ligado!" (vitoria) quando o anfitrião encerra sem nenhuma chegada', !hostMedia1.some(s => /vitoria/.test(s)), JSON.stringify(hostMedia1.map(s => s.replace(/^.*\/audio\/voz\//, ''))));

  /* ===================== (a)(b)(c) balanço do telemóvel de grupo ===================== */
  const P2 = await snap(), P = { media: P1.media.concat(P2.media), audioNew: P1.audioNew.concat(P2.audioNew), fetches: P1.fetches.concat(P2.fetches), texts: P1.texts.concat(P2.texts), log: P1.log.concat(P2.log) };
  const nonVideo = P.media.filter(m => m.tag !== 'VIDEO');
  check('(c) telemóvel de grupo: nenhum <audio> tocou (HTMLMediaElement.play só no vídeo mudo do ecrã sempre ligado)', nonVideo.length === 0, JSON.stringify(P.media.map(m => m.tag + ' ' + m.src.slice(0, 40))));
  check('(c) telemóvel de grupo: nenhum "new Audio(…)" criado (nem sequer o desbloqueio silencioso de iOS)', P.audioNew.length === 0, JSON.stringify(P.audioNew));
  check('(c) telemóvel de grupo: nenhum fetch nem pedido de rede a /audio/voz/ (não pré-carrega mp3: poupa dados móveis)', !P.fetches.some(hasVoice) && phoneReq.length === 0, JSON.stringify({ fetches: P.fetches.filter(hasVoice), req: phoneReq }));
  check('(c) Voz.play() em grupo só regista "skip" (nenhum "playing" nem "blocked")', P.log.some(x => x === 'skip:intro_1') && !P.log.some(x => /^(playing|blocked|fail):/.test(x)), P.log.slice(0, 16).join(' '));
  const all = P.texts.join('\n');
  check('(a) em NENHUMA cena do telemóvel de grupo apareceu "Sala DSTELECOM" (Title, lobby, história, contagem, jogo, cena final, resultado, DOM)', !SALA_RE.test(all) && !DST_UP.test(all.replace(/dstelecom/g, '')), (all.match(SALA_RE) || all.match(DST_UP) || ['(nada)'])[0] + ' | ' + P.texts.length + ' textos recolhidos');
  const hit = OLD.filter(([re]) => re.test(all)).map(x => x[1]);
  check('(b) nenhuma string antiga da lista no telemóvel de grupo', hit.length === 0, hit.join(', ') || P.texts.length + ' textos verificados');
  const wsAll = sock.phone.join('\n') + '\n' + sock.host.join('\n');
  const wsHit = OLD.filter(([re]) => re.test(wsAll)).map(x => x[1]).concat(SALA_RE.test(wsAll) ? ['Sala DSTELECOM'] : []);
  check('(b) mensagens do servidor por WebSocket (telemóvel e ecrã principal) sem nenhuma string antiga nem "Sala DSTELECOM"', wsHit.length === 0 && sock.phone.length > 5, wsHit.join(', ') + ' | ' + sock.phone.length + '+' + sock.host.length + ' mensagens');
  const hostAll = await host.evaluate(() => document.documentElement.innerText + '\n' + document.title);
  check('(b) ecrã principal sem nenhuma string antiga da lista', !OLD.some(([re]) => re.test(hostAll)), hostAll.length + ' caracteres verificados');
  // o código-fonte também (index.html, host.html, servidor): nenhuma ocorrência antiga fora de comentários de histórico
  const src = ['index.html', 'host.html', 'server/server.mjs'].map(f => [f, fs.readFileSync(path.join(ROOT, f), 'utf8')]);
  const srcHit = []; for (const [f, txt] of src) for (const [re, nm] of OLD) { const m = re.exec(txt); if (m) srcHit.push(f + ': ' + nm); }
  for (const [f, txt] of src) if (/['"`]Sala '\s*\+\s*MP\.room|'Sala ' \+ MP\.room/.test(txt) && f === 'index.html') srcHit.push(f + ': "Sala " + MP.room no telemóvel');
  check('(b) código-fonte (index.html, host.html, server.mjs) sem nenhuma string antiga da lista', srcHit.length === 0, srcHit.join(' | ') || '3 ficheiros');

  /* ===================== ronda 2: ecrã principal SEM som ativado → "Ativar som"; ativa a meio e continua a horas ===================== */
  await host.reload({ waitUntil: 'load' });   // página nova = som por desbloquear (como um browser que bloqueou o autoplay)
  await host.waitForFunction(() => window.__host && window.__host.H.ready && window.__host.state, null, { timeout: 15000 });
  await host.evaluate(() => window.__host.H.ws.send(JSON.stringify({ t: 'host:newround' })));   // (o botão "Nova ronda" é um gesto e desbloquearia o som: usa-se o protocolo, como o botão faria)
  await host.waitForFunction(() => window.__host.state && window.__host.state.phase === 'lobby', null, { timeout: 15000 });
  await phone.waitForFunction(() => window.__fibra.MP.joined && window.__fibra.game.scene.isActive('MPLobby'), null, { timeout: 20000 });
  await host.waitForFunction(() => window.__host.state.players.length === 1, null, { timeout: 8000 });
  check('(e) ecrã principal recarregado: o som volta a estar por ativar (Voz.unlocked = false)', await host.evaluate(() => window.__host.Voz.unlocked === false));
  await host.evaluate(() => { window.__media.length = 0; });
  // o botão de arranque é um gesto do anfitrião (desbloquearia o som): arranca-se a ronda pelo protocolo, como o botão faria
  await host.evaluate(() => window.__host.H.ws.send(JSON.stringify({ t: 'host:start' })));
  await host.waitForFunction(() => document.getElementById('count').classList.contains('intro'), null, { timeout: 5000 });
  const r2 = await host.evaluate(() => { const s = window.__host.state; return { startAt: s.startAt, cd: s.cdMs, I: s.introMs }; }), j0 = r2.startAt - r2.cd - r2.I;
  await sleep(600);
  const bl = await host.evaluate(() => { const b = document.getElementById('storySound'), r = b.getBoundingClientRect(); return { disp: getComputedStyle(b).display, txt: b.textContent, w: Math.round(r.width), h: Math.round(r.height), idx: document.getElementById('storyTxt').dataset.i, played: window.__media.length }; });
  check('(e) sem som ativado: aparece o botão "Ativar som" no ecrã da história e nenhuma voz tocou', bl.disp !== 'none' && /Ativar som/.test(bl.txt) && bl.w > 150 && bl.h > 30 && bl.played === 0, JSON.stringify(bl));
  await sleep(Math.max(0, j0 + F[0] * INTRO * 1000 + 1100 - (await host.evaluate(() => Date.now() + window.__host.H.offset))));   // 1,1 s depois de o painel 2 ter começado
  const mid = await host.evaluate(() => ({ idx: document.getElementById('storyTxt').dataset.i, btn: getComputedStyle(document.getElementById('storySound')).display, media: window.__media.length }));
  check('(e) sem som, o ecrã principal continua sincronizado (já está no painel 2 e ainda nada tocou)', mid.idx === '1' && mid.btn !== 'none' && mid.media === 0, JSON.stringify(mid));
  await host.click('#storySound');
  await sleep(700);
  const af = await host.evaluate(() => ({ btn: getComputedStyle(document.getElementById('storySound')).display, unlocked: window.__host.Voz.unlocked, media: window.__media.map(m => ({ src: m.src.replace(/^.*\/audio\/voz\//, ''), ct: m.ct })) }));
  check('(e) ao carregar em "Ativar som" a meio do painel 2: o botão some e intro_2 toca a partir do ponto certo (≈ 1 s, não do início)', af.btn === 'none' && af.unlocked && af.media.length === 1 && /^intro_2\.mp3/.test(af.media[0].src) && af.media[0].ct >= 0.9, JSON.stringify(af));
  await sleep(Math.max(0, j0 + F[1] * INTRO * 1000 + 700 - (await host.evaluate(() => Date.now() + window.__host.H.offset))));
  const af3 = await host.evaluate(() => window.__media.map(m => m.src.replace(/^.*\/audio\/voz\//, '').replace(/\?.*/, '')));
  check('(e) …e a voz do painel 3 (intro_3) toca a horas a seguir', af3.join() === 'intro_2.mp3,intro_3.mp3', af3.join());
  await phone.waitForFunction(() => window.__fibra.game.scene.isActive('Game'), null, { timeout: 25000 });
  await host.waitForFunction(() => document.body.dataset.phase === 'racing', null, { timeout: 10000 });
  await semSala('corrida');
  await host.evaluate(() => window.__host.H.ws.send(JSON.stringify({ t: 'host:end' })));
  await host.waitForFunction(() => document.body.dataset.phase === 'ended', null, { timeout: 10000 });
  await semSala('fim (ranking)');
  await hctx.close(); await pctx.close();

  /* ===================== (f) modo SOLO: continua a falar ===================== */
  const sctx = await newCtx(); await sctx.addInitScript(INSTR);
  const solo = await sctx.newPage(); watchPage(solo, 'solo', bag);
  const soloReq = []; solo.on('request', r => { if (hasVoice(r.url())) soloReq.push(r.url().replace(/^.*\/audio\/voz\//, '').replace(/\?.*/, '')); });
  await solo.goto(`http://127.0.0.1:${PORT}/`); await solo.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
  await sleep(800);
  const st = await solo.evaluate(() => { const T = window.__fibra.game.scene.getScene('Title'); return { title: T.tt.text, sub: T.sub.text, form: T.form.filter(o => typeof o.text === 'string').map(o => o.text), doc: document.title }; });
  check('(f) solo: ecrã inicial com "Escreve o teu nome e clica em JOGAR", botão JOGAR e título "Fibra ótica em casa do Pai Natal"', st.form.includes('Escreve o teu nome e clica em JOGAR') && st.form.includes('JOGAR') && st.title === 'Fibra ótica em casa do Pai Natal' && st.doc === 'Fibra ótica em casa do Pai Natal' && st.sub === 'Leva fibra ótica até à aldeia do Pai Natal e salva o Natal!', JSON.stringify(st));
  await solo.waitForFunction(() => window.__fibra.Voz.log.some(e => e.ev === 'playing' && e.id === 'titulo_abertura'), null, { timeout: 15000 }).catch(() => {});
  await solo.fill('#nome', 'Solo'); await solo.press('#nome', 'Enter');
  await solo.waitForFunction(() => window.__fibra.game.scene.isActive('Intro'), null, { timeout: 10000 });
  await solo.waitForFunction(() => window.__fibra.Voz.log.some(e => e.ev === 'playing' && e.id === 'intro_1'), null, { timeout: 10000 }).catch(() => {});
  const S = await solo.evaluate(() => ({ playing: window.__fibra.Voz.log.filter(e => e.ev === 'playing').map(e => e.id), media: window.__media.filter(m => m.tag === 'AUDIO').map(m => m.src.replace(/^.*\/audio\/voz\//, '').replace(/\?.*/, '')), audioNew: window.__audioNew.length }));
  check('(f) modo SOLO continua a tocar voz: titulo_abertura e intro_1 (eventos "playing", HTMLMediaElement.play e pedidos a /audio/voz/)', S.playing.includes('titulo_abertura') && S.playing.includes('intro_1') && S.media.includes('titulo_abertura.mp3') && S.media.includes('intro_1.mp3') && S.audioNew >= 2 && soloReq.includes('intro_1.mp3'), JSON.stringify({ playing: S.playing, media: S.media, req: soloReq }));
  await sctx.close();
} catch (e) { check('execução sem exceção', false, e.stack || String(e)); }
for (const k of ['console', 'pageerror', 'http', 'requestfailed']) check('zero ' + k, !(bag[k] || []).length, (bag[k] || []).slice(0, 4).join(' | '));
await browser.close(); srv.stop();
const bad = results.filter(r => !r.ok);
console.log(`\ngrupo-v3: ${results.length - bad.length}/${results.length} OK em ${fmt(Date.now() - T0)}`);
fs.mkdirSync(path.join(SHOTS, 'grupo-v3'), { recursive: true });
fs.writeFileSync(path.join(SHOTS, 'grupo-v3', 'grupo-v3-resultado.json'), JSON.stringify(results, null, 1));
process.exit(bad.length ? 1 : 0);
