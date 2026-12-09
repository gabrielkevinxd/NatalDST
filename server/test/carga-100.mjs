// Teste de carga do modo de grupo: N jogadores simulados por WebSocket (protocolo real) + alguns telemóveis reais
// (Chromium emulado, toque) + o ecrã principal real (host.html, 1920x1080). Mede CPU/memória/mensagens/latência no servidor
// e FPS/atraso no cliente. Uso:
//   node carga-100.mjs --n 100 --phones 4 --film          (porta 3200 por omissão; --port 3201 …)
//   node carga-100.mjs --n 200 --phones 3 --tag 200
// Resultado: verificacao\carga-<tag>-resultado.json (+ vídeos .webm em gravacao\_carga se --film).
import WebSocket from 'ws';
import { chromium, devices } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { startServer, watchPage, SHOTS, ROOT, sleep } from './lib.mjs';
import { TouchDriver, playLevel, readState, LV } from './pilot.mjs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); if (i < 0) return d; const v = process.argv[i + 1]; return v == null || v.startsWith('--') ? true : v; };
const N = parseInt(arg('n', 100), 10), PHONES = parseInt(arg('phones', 4), 10), PORT = parseInt(arg('port', 3200), 10);
const FILM = !!arg('film', false), TAG = String(arg('tag', N)), FILL_MS = parseInt(arg('fill', FILM ? 30000 : 12000), 10), HOLD_END_MS = parseInt(arg('hold', FILM ? 26000 : 4000), 10);
const SEED = parseInt(arg('seed', 7), 10);
const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
const VIDEO_DIR = path.join(ROOT, 'gravacao', '_carga'); if (FILM) fs.mkdirSync(VIDEO_DIR, { recursive: true });
const T0 = Date.now(), say = m => console.log(((Date.now() - T0) / 1000).toFixed(1).padStart(6) + 's  ' + m);
let seed = SEED; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const pick = a => a[Math.floor(rnd() * a.length)];
const pct = (a, p) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p / 100 * s.length))]; };
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const r1 = v => v == null ? null : Math.round(v * 10) / 10;

const FIRST = ['João', 'Maria', 'Pedro', 'Ana', 'Tiago', 'Inês', 'Rui', 'Marta', 'Miguel', 'Sofia', 'Diogo', 'Beatriz', 'Gonçalo', 'Catarina', 'Ricardo', 'Joana', 'André', 'Rita', 'Nuno', 'Filipa', 'Hugo', 'Daniela', 'Bruno', 'Patrícia', 'Fábio', 'Sara', 'Vasco', 'Leonor', 'Duarte', 'Matilde', 'Rodrigo', 'Carolina', 'Tomás', 'Madalena', 'Simão', 'Mariana', 'Afonso', 'Teresa', 'Luís', 'Raquel', 'Paulo', 'Cláudia', 'Sérgio', 'Helena', 'Jorge', 'Alexandra', 'Carlos', 'Susana', 'Manuel', 'Lúcia', 'Francisco', 'Vera', 'Hélder', 'Isabel', 'Mário', 'Cristina', 'Renato', 'Bárbara', 'Edgar', 'Carmo'];
const LAST = ['Silva', 'Santos', 'Ferreira', 'Pereira', 'Oliveira', 'Costa', 'Rodrigues', 'Martins', 'Sousa', 'Fernandes', 'Gonçalves', 'Gomes', 'Lopes', 'Marques', 'Alves', 'Almeida', 'Ribeiro', 'Pinto', 'Carvalho', 'Teixeira', 'Moreira', 'Correia', 'Mendes', 'Nunes', 'Soares', 'Vieira', 'Monteiro', 'Cardoso', 'Rocha', 'Raposo'];
const REAL_NAMES = ['Ana', 'Bruno', 'Carla', 'Diogo', 'Eva'].slice(0, PHONES);
const usedNames = new Set(REAL_NAMES.map(n => n.toLowerCase()));
function botName() { for (let k = 0; k < 50; k++) { const n = (rnd() < 0.4 ? pick(FIRST) : pick(FIRST) + ' ' + pick(LAST)).slice(0, 16); if (!usedNames.has(n.toLowerCase())) { usedNames.add(n.toLowerCase()); return n; } } return 'Jogador ' + Math.floor(rnd() * 99999); }

/* ---------------- jogadores simulados ---------------- */
const BOT_STATS = { rtt: [], rttRace: [], errors: [], unexpectedClose: 0, wsErrors: 0, joinFail: 0, acks: 0, rejects: {}, reconnects: 0, reconnectOk: 0, finishPlanned: 0, results: 0, serverErrMsgs: {} };
let raceStartedAt = 0;
class Bot {
  constructor(i, room, port) {
    this.i = i; this.room = room; this.port = port; this.name = botName(); this.pid = null; this.ws = null; this.startAt = 0; this.joined = false; this.fin = false; this.intentional = false;
    this.T = 38000 + rnd() * 57000;                                  // tempo de percurso: 38–95 s
    this.noFinish = rnd() < 0.05 ? 0.55 + rnd() * 0.35 : 0;          // ~5% desistem a 55–90 % do percurso
    this.dropAt = !this.noFinish && rnd() < 0.05 ? 8000 + rnd() * 25000 : 0;   // ~5% perdem a ligação durante a corrida
    this.remEnd = 20 + Math.round(rnd() * 70); this.deer = Array.from({ length: Math.floor(rnd() * 5) }, () => rnd());   // frações do percurso onde bate numa rena
    if (this.noFinish) BOT_STATS.finishPlanned--; BOT_STATS.finishPlanned++;
    this.dropped = false; this.t4 = null; this.pingT = null;
  }
  connect() {
    const ws = this.ws = new WebSocket(`ws://127.0.0.1:${this.port}/ws`);
    ws.on('open', () => { ws.send(JSON.stringify({ t: 'join', room: this.room, name: this.name, pid: this.pid || undefined })); this.pingT = setInterval(() => this.ping(), 1500 + rnd() * 1000); });
    ws.on('message', raw => this.onMsg(JSON.parse(raw.toString())));
    ws.on('close', () => { clearInterval(this.pingT); if (!this.intentional) BOT_STATS.unexpectedClose++; });
    ws.on('error', e => { BOT_STATS.wsErrors++; if (BOT_STATS.errors.length < 8) BOT_STATS.errors.push(String(e.message || e)); });
  }
  ping() { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify({ t: 'ping', c: Date.now() })); }
  onMsg(m) {
    if (m.t === 'joined') { this.joined = true; this.pid = m.pid; if (this.reconnecting) { BOT_STATS.reconnectOk++; this.reconnecting = false; } if (m.phase === 'racing' && m.startAt) this.begin(m.startAt); }
    else if (m.t === 'countdown') this.begin(m.startAt);
    else if (m.t === 'pong') { const rtt = Date.now() - m.c; BOT_STATS.rtt.push(rtt); if (raceStartedAt && !this.fin) BOT_STATS.rttRace.push(rtt); }
    else if (m.t === 'finish:ack') { BOT_STATS.acks++; this.fin = true; }
    else if (m.t === 'finish:reject') { BOT_STATS.rejects[m.reason] = (BOT_STATS.rejects[m.reason] || 0) + 1; }
    else if (m.t === 'results') { BOT_STATS.results++; this.stopSim(); }
    else if (m.t === 'error') { BOT_STATS.serverErrMsgs[m.code] = (BOT_STATS.serverErrMsgs[m.code] || 0) + 1; if (m.code === 'full') BOT_STATS.joinFail++; }
  }
  begin(startAt) {
    if (this.sim) return; this.startAt = startAt;
    this.sim = setInterval(() => this.tick(), 250);
  }
  stopSim() { clearInterval(this.sim); this.sim = null; }
  tick() {
    const ws = this.ws, t = Date.now() - this.startAt; if (t < 300 || this.fin) return;
    if (this.dropAt && !this.dropped && t > this.dropAt) {         // queda de ligação: volta ao fim de 3–6 s com o mesmo pid
      this.dropped = true; this.intentional = true; try { ws.close(); } catch (e) {} BOT_STATS.reconnects++;
      setTimeout(() => { this.intentional = false; this.reconnecting = true; this.connect(); }, 3000 + rnd() * 3000); return;
    }
    if (!ws || ws.readyState !== 1) return;
    const frac = Math.min(1, t / this.T), lim = this.noFinish || 1;
    if (frac >= lim && this.noFinish) return;                       // não termina: fica parado, ligado
    const x = Math.round(LV.door * frac);
    let st = 0, pl = 0, pdo = 0;
    if (x >= LV.roe) { st = 1; pl = LV.poles.filter(p => x >= p).length; }
    if (pl >= 5) { st = 2; }
    if (x >= LV.pdo) { st = 3; pdo = 1; }
    const dh = this.deer.filter(f => frac >= f).length, rem = Math.round(100 - (100 - this.remEnd) * frac);
    ws.send(JSON.stringify({ t: 'p', x, st, pl, pdo, dh, rem, el: Math.round(t) }));
    if (frac >= 1) { ws.send(JSON.stringify({ t: 'finish', timeMs: Math.round(t), dh, rem })); this.fin = true; }
  }
  close() { this.intentional = true; this.stopSim(); clearInterval(this.pingT); try { this.ws.close(); } catch (e) {} }
}

/* ---------------- servidor, ecrã principal e telemóveis ---------------- */
const srv = await startServer(PORT, { STATS: '1', MAX_PLAYERS: String(Math.max(150, N + 10)) });
say(`servidor na porta ${PORT} (MAX_PLAYERS ${Math.max(150, N + 10)})`);
const browser = await chromium.launch({ headless: true, args: GPU });
const bag = {}, series = [];
let statsLast = null, statsTimer;
async function sampleStats() {
  try {
    const s = await (await fetch(`http://127.0.0.1:${PORT}/api/stats`)).json();
    if (statsLast) {
      const dt = (s.t - statsLast.t) / 1000, cpu = ((s.cpu.user - statsLast.cpu.user) + (s.cpu.system - statsLast.cpu.system)) / 1000 / (dt * 1000) * 100;
      series.push({ t: +((s.t - T0) / 1000).toFixed(1), cpuPct: r1(cpu), rssMB: r1(s.mem.rss / 1048576), heapMB: r1(s.mem.heapUsed / 1048576), outMsgsS: Math.round((s.outMsgs - statsLast.outMsgs) / dt), outKBs: r1((s.outBytes - statsLast.outBytes) / dt / 1024), inMsgsS: Math.round((s.inMsgs - statsLast.inMsgs) / dt), inKBs: r1((s.inBytes - statsLast.inBytes) / dt / 1024), lagMaxMs: s.lagMax, clients: s.clients, phase: window_phase });
    }
    statsLast = s;
  } catch (e) {}
}
let window_phase = 'lobby';
statsTimer = setInterval(sampleStats, 1000);

const hctx = await browser.newContext(Object.assign({ viewport: { width: 1920, height: 1080 } }, FILM ? { recordVideo: { dir: VIDEO_DIR, size: { width: 1920, height: 1080 } } } : {}));
const host = await hctx.newPage(); watchPage(host, 'host', bag);
await host.goto(`http://127.0.0.1:${PORT}/host`);
await host.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 });
const ready = await host.evaluate(() => window.__host.H.ready);
say('sala ' + ready.room + ' — ' + ready.joinUrl);
const joinUrl = `http://127.0.0.1:${PORT}/?sala=${ready.room}`;
// instrumentação no ecrã principal: FPS e posição (por nome) de cada telemóvel real
await host.evaluate(names => {
  window.__hostLog = { fps: [], pos: [] }; let n = 0, last = performance.now(), lastNow = 0;
  const loop = () => { n++; const t = performance.now(); if (t - last >= 1000) { window.__hostLog.fps.push({ at: Date.now(), fps: n * 1000 / (t - last), phase: document.body.dataset.phase }); n = 0; last = t; } requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  setInterval(() => { const s = window.__host.state; if (!s || s.now === lastNow) return; lastNow = s.now; const o = { at: Date.now() }; for (const p of s.players) if (names.includes(p.name)) o[p.name] = p.x; window.__hostLog.pos.push(o); }, 25);
}, REAL_NAMES);

// telemóveis reais
const gate = (st, pl) => st <= 0 ? LV.roe : st === 1 ? LV.poles[Math.min(pl, 4)] : st === 2 ? LV.pdo : st === 3 ? LV.door : 5364;
const phones = [];
for (let i = 0; i < PHONES; i++) {
  const spec = { name: REAL_NAMES[i], w: i === 2 ? 667 : 844, h: i === 2 ? 375 : 390, rec: FILM && i === 0 };
  const ctx = await browser.newContext(Object.assign({}, devices['Pixel 7'], { viewport: { width: spec.w, height: spec.h }, screen: { width: spec.w, height: spec.h }, deviceScaleFactor: 2 },
    spec.rec ? { recordVideo: { dir: VIDEO_DIR, size: { width: spec.w * 2, height: spec.h * 2 } } } : {}));
  const page = await ctx.newPage(); watchPage(page, spec.name, bag);
  phones.push({ spec, ctx, page });
}
async function joinPhone(ph) {
  await ph.page.goto(joinUrl);
  await ph.page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 40000 });
  ph.cdp = await ph.ctx.newCDPSession(ph.page);
  await ph.page.fill('#nome', ph.spec.name); await ph.page.press('#nome', 'Enter');
  await ph.page.waitForFunction(() => window.__fibra.MP.joined && window.__fibra.game.scene.isActive('MPLobby'), null, { timeout: 20000 });
  await ph.page.evaluate(() => {   // FPS do jogo e posição própria (Date.now + x no jogo)
    window.__log = { fps: [], pos: [] }; let n = 0, last = performance.now();
    const loop = () => { n++; const t = performance.now(); if (t - last >= 1000) { const sm = window.__fibra.game.scene; window.__log.fps.push({ at: Date.now(), fps: n * 1000 / (t - last), game: sm.isActive('Game') }); n = 0; last = t; } requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    setInterval(() => { const sm = window.__fibra.game.scene, g = sm.getScene('Game'); if (sm.isActive('Game') && g && g.player) { const S = window.__fibra.State; window.__log.pos.push({ at: Date.now(), x: g.player.x, st: S.stage, pl: S.polesDone }); } }, 25);
  });
}

// bots entram escalonados ao longo de FILL_MS; telemóveis entram à mistura
const bots = Array.from({ length: Math.max(0, N - PHONES) }, (_, i) => new Bot(i, ready.room, PORT));
bots.forEach(b => setTimeout(() => b.connect(), 300 + rnd() * FILL_MS));
await Promise.all(phones.map((ph, i) => sleep(1000 + i * 2500).then(() => joinPhone(ph))));
say('telemóveis reais ligados: ' + phones.map(p => p.spec.name).join(', '));
await host.waitForFunction(n => window.__host.state && window.__host.state.players.filter(p => p.conn).length >= n, N, { timeout: FILL_MS + 40000, polling: 250 });
const lobbyState = await host.evaluate(() => ({ n: window.__host.state.players.length, max: window.__host.state.max, compact: document.body.classList.contains('compact') }));
say(`lobby cheio: ${lobbyState.n} jogadores (máx ${lobbyState.max}), modo compacto: ${lobbyState.compact}`);
await sleep(FILM ? 3500 : 1500);
if (FILM) await host.screenshot({ path: path.join(SHOTS, `carga-${TAG}-lobby.png`) });
const lobbyMs = Date.now() - T0;

/* ---------------- corrida ---------------- */
const stateAt = Date.now(); window_phase = 'start';
await host.click('#btnStart');
await host.waitForFunction(() => document.body.dataset.phase === 'countdown', null, { timeout: 8000 });
say('contagem decrescente…');
await Promise.all(phones.map(ph => ph.page.waitForFunction(() => window.__fibra.game.scene.isActive('Game') && window.__fibra.game.scene.getScene('Game').controlEnabled, null, { timeout: 30000, polling: 50 })));
raceStartedAt = Date.now(); window_phase = 'racing'; say('a correr');
const ac = new AbortController();
const pilots = phones.map(ph => playLevel(ph.page, { driver: new TouchDriver(ph.page, ph.cdp), style: { pause: 0 }, signal: ac.signal, maxMs: 260000, verbose: '' }).then(r => { say(ph.spec.name + (r.finished ? ' chegou' : ' parado')); return r; }).catch(e => { say(ph.spec.name + ' erro: ' + e.message); return { finished: false, error: e.message }; }));
const expectedFinishers = bots.filter(b => !b.noFinish).length + PHONES;
let shotTimes = FILM ? [0.15, 0.4, 0.7] : [];
let state = null, shots = 0;
const raceStart = Date.now();
while (true) {
  await sleep(1000);
  state = await host.evaluate(() => { const s = window.__host.state; return s && { phase: s.phase, finished: s.finished, total: s.total, players: s.players.length }; });
  if (!state) continue;
  if (FILM && shots < 3 && state.finished >= shotTimes[shots] * expectedFinishers) { await host.screenshot({ path: path.join(SHOTS, `carga-${TAG}-corrida-${shots + 1}.png`) }); shots++; }
  if (state.phase === 'ended') break;
  if (state.finished >= expectedFinishers - 0 || Date.now() - raceStart > 200000) {
    say(`chegaram ${state.finished} de ${state.total}; a encerrar a corrida (os que desistiram nunca chegam)`);
    await sleep(3000); await host.click('#btnEnd'); await sleep(300); await host.click('#btnEnd');
    await host.waitForFunction(() => window.__host.state.phase === 'ended', null, { timeout: 15000 });
    break;
  }
}
window_phase = 'ended'; const raceMs = Date.now() - raceStart;
say('corrida terminada; ranking final no ecrã principal');
await sleep(2500);
const endInfo = await host.evaluate(() => ({ n: window.__host.state.ranking.length, finished: window.__host.state.ranking.filter(r => r.finished).length, reason: window.__host.state.reason, rows: document.querySelectorAll('#ranking .rrow').length, pager: document.getElementById('rkPager').textContent, compact: document.body.classList.contains('compact') }));
if (FILM) await host.screenshot({ path: path.join(SHOTS, `carga-${TAG}-podio-ranking-1.png`) });
await sleep(HOLD_END_MS);
if (FILM) await host.screenshot({ path: path.join(SHOTS, `carga-${TAG}-podio-ranking-2.png`) });
ac.abort(); await Promise.allSettled(pilots);

/* ---------------- medições do cliente ---------------- */
const hostLog = await host.evaluate(() => window.__hostLog);
const phoneRes = [];
for (const ph of phones) {
  const L = await ph.page.evaluate(() => window.__log).catch(() => null); if (!L) continue;
  const fpsGame = L.fps.filter(f => f.game).map(f => f.fps);
  // atraso: para cada amostra do ecrã principal (x do host), quando é que o telemóvel tinha chegado a esse x?
  let mx = 0; const own = L.pos.map(p => { mx = Math.max(mx, Math.min(p.x, gate(p.st, p.pl))); return { at: p.at, x: mx }; }), lags = [];   // máximo acumulado (o jogador pode recuar)
  let hm = 0;
  for (const h of hostLog.pos) { const hx0 = h[ph.spec.name]; if (hx0 == null) continue; if (hx0 <= hm + 5) continue; hm = hx0; const hx = hm; if (hx < 100 || hx > 5200) continue; const o = own.find(q => q.x >= hx - 1); if (o) lags.push(h.at - o.at); }
  phoneRes.push({ name: ph.spec.name, viewport: ph.spec.w + 'x' + ph.spec.h, fpsMean: r1(avg(fpsGame)), fpsMin: r1(Math.min(...fpsGame)), fpsSamples: fpsGame.length, lagHostMs: { n: lags.length, p50: pct(lags, 50), p95: pct(lags, 95), max: lags.length ? Math.max(...lags) : null } });
}
const hostRacing = hostLog.fps.filter(f => f.phase === 'racing').map(f => f.fps), hostEnd = hostLog.fps.filter(f => f.phase === 'ended').map(f => f.fps), hostLobby = hostLog.fps.filter(f => f.phase === 'lobby').map(f => f.fps);
// vídeo do telemóvel gravado: verificar estado final do telemóvel 1
const phone0 = phones[0], p0end = phone0 ? await phone0.page.evaluate(() => ({ scene: window.__fibra.game.scene.getScenes(true).map(s => s.sys.settings.key), phase: window.__fibra.MP.phase, res: window.__fibra.MP.results && window.__fibra.MP.results.length })).catch(() => null) : null;
const phoneFinal = [];
for (const ph of phones) phoneFinal.push(await ph.page.evaluate(() => ({ ack: window.__fibra.MP.ack && window.__fibra.MP.ack.place, score: window.__fibra.MP.ack && window.__fibra.MP.ack.score })).catch(() => null));

clearInterval(statsTimer); await sampleStats();
for (const b of bots) b.close();
const videos = {};
if (FILM) { videos.host = await host.video().path().catch(() => null); videos.phone = phones[0] ? await phones[0].page.video().path().catch(() => null) : null; }
await hctx.close(); for (const ph of phones) await ph.ctx.close();
if (FILM) { videos.host = videos.host && fs.existsSync(videos.host) ? videos.host : null; }
await browser.close();
const srvLog = srv.log(); srv.stop();

/* ---------------- resumo ---------------- */
const race = series.filter(s => s.phase === 'racing'), lobby = series.filter(s => s.phase === 'start' || s.phase === 'lobby'), endS = series.filter(s => s.phase === 'ended');
const col = (a, k) => a.map(s => s[k]).filter(v => v != null);
const rttAll = BOT_STATS.rtt, rttRace = BOT_STATS.rttRace;
const consoleErrs = ['console', 'pageerror', 'http', 'requestfailed'].flatMap(k => (bag[k] || []).map(m => k + ': ' + m));
const summary = {
  tag: TAG, jogadores: N, botsWs: bots.length, telemoveisReais: PHONES, portas: PORT, enchimentoLobbyMs: FILL_MS, duracaoCorridaS: r1(raceMs / 1000), modoCompactoNoLobby: lobbyState.compact, max: lobbyState.max,
  chegaram: endInfo.finished, total: endInfo.n, motivoFim: endInfo.reason, desistiramPlaneado: bots.filter(b => b.noFinish).length, quedasPlaneadas: bots.filter(b => b.dropAt).length,
  fimEcraPrincipal: { linhasVisiveis: endInfo.rows, paginador: endInfo.pager },
  servidor: {
    cpuPctMedia: { lobby: r1(avg(col(lobby, 'cpuPct'))), corrida: r1(avg(col(race, 'cpuPct'))), fim: r1(avg(col(endS, 'cpuPct'))) }, cpuPctPico: r1(Math.max(...col(series, 'cpuPct'))),
    rssMBpico: Math.max(...col(series, 'rssMB')), rssMBfim: series.length ? series[series.length - 1].rssMB : null, heapMBpico: Math.max(...col(series, 'heapMB')),
    msgsSaidaPorS: { media: r1(avg(col(race, 'outMsgsS'))), pico: Math.max(...col(series, 'outMsgsS')) }, msgsEntradaPorS: { media: r1(avg(col(race, 'inMsgsS'))), pico: Math.max(...col(series, 'inMsgsS')) },
    kbSaidaPorS: { media: r1(avg(col(race, 'outKBs'))), pico: Math.max(...col(series, 'outKBs')) }, kbEntradaPorS: { media: r1(avg(col(race, 'inKBs'))), pico: Math.max(...col(series, 'inKBs')) },
    atrasoCicloEventosMaxMs: Math.max(...col(series, 'lagMaxMs')), totalMsgsSaida: statsLast && statsLast.outMsgs, totalMBSaida: statsLast && r1(statsLast.outBytes / 1048576),
  },
  latenciaPingMs: { todas: { n: rttAll.length, p50: pct(rttAll, 50), p95: pct(rttAll, 95), p99: pct(rttAll, 99), max: rttAll.length ? Math.max(...rttAll) : null }, duranteCorrida: { n: rttRace.length, p50: pct(rttRace, 50), p95: pct(rttRace, 95), p99: pct(rttRace, 99), max: rttRace.length ? Math.max(...rttRace) : null } },
  bots: { errosWs: BOT_STATS.wsErrors, fechosInesperados: BOT_STATS.unexpectedClose, reconexoesTentadas: BOT_STATS.reconnects, reconexoesOk: BOT_STATS.reconnectOk, finishAceites: BOT_STATS.acks, finishRejeitados: BOT_STATS.rejects, mensagensErroServidor: BOT_STATS.serverErrMsgs, rejeitadosSalaCheia: BOT_STATS.joinFail, exemplosErro: BOT_STATS.errors },
  ecraPrincipal: { fpsLobby: r1(avg(hostLobby)), fpsCorridaMedia: r1(avg(hostRacing)), fpsCorridaMin: r1(Math.min(...hostRacing)), fpsFimMedia: r1(avg(hostEnd)) },
  telemoveis: phoneRes, telemoveisFinal: phoneFinal, telemovel1Fim: p0end, errosDeConsolaClientes: consoleErrs.slice(0, 10), nErrosConsola: consoleErrs.length,
  videos
};
fs.writeFileSync(path.join(SHOTS, `carga-${TAG}-resultado.json`), JSON.stringify({ summary, series }, null, 1));
fs.writeFileSync(path.join(SHOTS, `carga-${TAG}-servidor.log`), srvLog.split('\n').filter(l => !/ \+ | terminou em | \(desligado\)/.test(l)).slice(-60).join('\n'));
console.log(JSON.stringify(summary, null, 1));
say('tempo total ' + ((Date.now() - T0) / 1000).toFixed(0) + 's');
process.exit(0);
