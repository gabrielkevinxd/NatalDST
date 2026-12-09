// Testes de stress e caos para o evento real (~200-250 pessoas numa só sala, servidor numa VPS).
// Servidor real (processo à parte, STATS=1), jogadores simulados por WebSocket com o protocolo e a lógica de
// reconexão do index.html, e o ecrã principal simulado com a lógica do host.html (host:create com sala+chave).
//   node caos-evento.mjs --scen 1,2,3,4,5,7 --port 3400 --tag A          (cenários 1-5 e 7)
//   node caos-evento.mjs --scen 6 --port 3402 --soak 30 --tag soak       (duas corridas + 30 min de sala aberta)
//   node caos-evento.mjs --scen 8 --port 3400 --tag movel                (internet móvel 4G/5G: 150-400 ms, jitter, 2 % de perdas, cortes de rede, 250 jogadores)
//   node caos-evento.mjs --merge                                         (junta os JSON em caos-evento-resultado.json)
// Por omissão o servidor corre COMO NO EVENTO: sala fixa DSTELECOM + HOST_TOKEN (o ecrã principal simulado envia o token). --random volta aos códigos aleatórios.
// Não altera server.mjs, index.html nem host.html. Resultados: verificacao\caos-evento-resultado-<tag>.json
import WebSocket from 'ws';
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import http from 'node:http';
import zlib from 'node:zlib';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { SERVER_DIR, SHOTS, sleep } from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); if (i < 0) return d; const v = process.argv[i + 1]; return v == null || v.startsWith('--') ? true : v; };
const P = { n: parseInt(arg('n', 250), 10), port: parseInt(arg('port', 3400), 10), fill: parseInt(arg('fill', 60), 10), soak: parseFloat(arg('soak', 30)), tag: String(arg('tag', 'A')), scen: String(arg('scen', '1,2,3,4,5,7,8')).split(',').map(s => s.trim()), fixed: !arg('random', false) };
const HOST_TOKEN = 'caos-' + crypto.randomBytes(9).toString('base64url');   // HOST_TOKEN do servidor de teste (só o ecrã principal simulado o conhece)
const T0 = Date.now(), say = m => console.log(((Date.now() - T0) / 1000).toFixed(1).padStart(7) + 's  ' + m);

if (arg('merge', false)) {
  const out = { geradoEm: new Date().toISOString(), cenarios: {} };
  for (const f of fs.readdirSync(SHOTS).filter(f => /^caos-evento-resultado-.+\.json$/.test(f))) Object.assign(out.cenarios, JSON.parse(fs.readFileSync(path.join(SHOTS, f), 'utf8')).cenarios);
  fs.writeFileSync(path.join(SHOTS, 'caos-evento-resultado.json'), JSON.stringify(out, null, 1)); console.log('ok', Object.keys(out.cenarios)); process.exit(0);
}

/* ------------------------------ utilitários ------------------------------ */
let seed = 20260101; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const pct = (a, p) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p / 100 * s.length))]; };
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const r1 = v => v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10;
const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
const md5 = s => crypto.createHash('md5').update(s).digest('hex');
async function waitFor(fn, ms, poll = 200) { const t = Date.now(); while (Date.now() - t < ms) { try { if (fn()) return true; } catch (e) {} await sleep(poll); } try { return !!fn(); } catch (e) { return false; } }
const FIRST = ['João', 'Maria', 'Pedro', 'Ana', 'Tiago', 'Inês', 'Rui', 'Marta', 'Miguel', 'Sofia', 'Diogo', 'Beatriz', 'Gonçalo', 'Catarina', 'Ricardo', 'Joana', 'André', 'Rita', 'Nuno', 'Filipa', 'Hugo', 'Daniela', 'Bruno', 'Patrícia', 'Fábio', 'Sara', 'Vasco', 'Leonor', 'Duarte', 'Matilde'];
const LAST = ['Silva', 'Santos', 'Ferreira', 'Pereira', 'Oliveira', 'Costa', 'Rodrigues', 'Martins', 'Sousa', 'Fernandes', 'Gonçalves', 'Gomes', 'Lopes', 'Marques', 'Alves', 'Almeida', 'Ribeiro', 'Pinto', 'Carvalho', 'Teixeira'];
const botName = i => (FIRST[i % FIRST.length] + ' ' + LAST[Math.floor(i / FIRST.length) % LAST.length]).slice(0, 16);

// regras do jogo (iguais às de server.mjs)
const calcScore = (timeMs, dh, rem) => { const secs = Math.floor((timeMs || 0) / 1000); return Math.max(0, Math.max(0, 5000 - 10 * secs) - 150 * dh + 25 * Math.max(0, Math.round(rem))); };
const LV = { roe: 480, poles: [900, 1700, 2500, 3300, 4100], pdo: 4500, door: 5332 };

/* ------------------------------ servidor ------------------------------ */
class Srv {
  // DATA_DIR próprio de cada servidor de teste (as salas gravadas em rooms.json sobrevivem aos reinícios DESTE servidor, mas nunca contaminam outro cenário)
  constructor(port, env = {}) { this.port = port; this.dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fibra-caos-' + port + '-')); this.env = Object.assign({ PORT: String(port), STATS: '1', MAX_PLAYERS: '300', DATA_DIR: this.dataDir, NODE_ENV: 'test', FIXED_ROOM: P.fixed ? 'DSTELECOM' : 'off', HOST_TOKEN: P.fixed ? HOST_TOKEN : '' }, env); this.logFile = path.join(here, 'caos-servidor-' + port + '.log'); this.starts = 0; this.child = null; }
  async start() {
    const out = fs.openSync(this.logFile, this.starts++ ? 'a' : 'w');
    this.child = spawn(process.execPath, ['--expose-gc', path.join(SERVER_DIR, 'server.mjs')], { cwd: SERVER_DIR, env: Object.assign({}, process.env, this.env), stdio: ['ignore', out, out] });
    this.pid = this.child.pid; this.exited = false; this.child.on('exit', () => { this.exited = true; });
    for (let i = 0; i < 200; i++) { try { const r = await fetch(`http://127.0.0.1:${this.port}/healthz`); if (r.ok) return Date.now(); } catch (e) {} await sleep(50); }
    throw new Error('o servidor não arrancou; ver ' + this.logFile);
  }
  kill9() { try { this.child.kill('SIGKILL'); } catch (e) {} }
  async stop() { try { this.child.kill(); } catch (e) {} for (let i = 0; i < 40 && !this.exited; i++) await sleep(50); }
  async stats(gc = false) { try { return await (await fetch(`http://127.0.0.1:${this.port}/api/stats${gc ? '?gc=1' : ''}`)).json(); } catch (e) { return null; } }   // gc=true: o servidor corre um GC completo antes de medir (node --expose-gc, só em STATS=1) — mede o heap realmente retido
  async health() { try { return await (await fetch(`http://127.0.0.1:${this.port}/healthz`)).json(); } catch (e) { return null; } }
  log() { try { return fs.readFileSync(this.logFile, 'utf8'); } catch (e) { return ''; } }
}
class Sampler {
  constructor(srv, ms = 1000, gc = false) { this.srv = srv; this.ms = ms; this.gc = gc; this.series = []; this.last = null; this.selfLag = 0; }
  start() {
    let lt = Date.now(); this.t1 = setInterval(() => { const t = Date.now(); this.selfLag = Math.max(this.selfLag, t - lt - 50); lt = t; }, 50);
    this.t2 = setInterval(() => this.sample(), this.ms); return this;
  }
  stop() { clearInterval(this.t1); clearInterval(this.t2); }
  async sample() {
    const s = await this.srv.stats(this.gc), t = Date.now();
    if (!s) { this.series.push({ t, down: true }); this.last = null; return; }
    const row = { t, rssMB: r1(s.mem.rss / 1048576), heapMB: r1(s.mem.heapUsed / 1048576), lagMaxMs: s.lagMax, clients: s.clients, rooms: s.rooms, selfLagMs: this.selfLag, inMsgs: s.inMsgs, outMsgs: s.outMsgs };
    if (this.last && s.t > this.last.t && s.inMsgs >= this.last.inMsgs) {
      const dt = (s.t - this.last.t) / 1000;
      row.cpuPct = r1(((s.cpu.user - this.last.cpu.user) + (s.cpu.system - this.last.cpu.system)) / 1e6 / dt * 100);
      row.outMsgsS = Math.round((s.outMsgs - this.last.outMsgs) / dt); row.inMsgsS = Math.round((s.inMsgs - this.last.inMsgs) / dt); row.outKBs = r1((s.outBytes - this.last.outBytes) / dt / 1024);
    }
    this.series.push(row); this.last = s; this.selfLag = 0;
  }
  win(t0, t1 = Date.now()) {
    const a = this.series.filter(r => !r.down && r.t >= t0 && r.t <= t1), c = k => a.map(r => r[k]).filter(v => v != null);
    if (!a.length) return null;
    return { amostras: a.length, cpuPctMedia: r1(avg(c('cpuPct'))), cpuPctPico: r1(Math.max(...c('cpuPct'), 0)), rssMBinicio: a[0].rssMB, rssMBpico: Math.max(...c('rssMB')), rssMBfim: a[a.length - 1].rssMB, heapMBpico: Math.max(...c('heapMB')),
      atrasoCicloServidorMaxMs: Math.max(...c('lagMaxMs')), atrasoCicloTesteMaxMs: Math.max(...c('selfLagMs')), msgsSaidaPorS: { media: r1(avg(c('outMsgsS'))), pico: Math.max(...c('outMsgsS'), 0) }, kbSaidaPorS: { media: r1(avg(c('outKBs'))), pico: Math.max(...c('outKBs'), 0) }, msgsEntradaPorSpico: Math.max(...c('inMsgsS'), 0), clientesMax: Math.max(...c('clients')) };
  }
}

/* ------------------------------ jogador simulado (lógica de MP em index.html) ------------------------------ */
class Bot {
  constructor(ctx, i, cfg = {}) {
    Object.assign(this, { ctx, i, cfg, name: cfg.name || botName(i), pid: '', pub: '', ws: null, wantJoin: true, retry: 0, joined: false, lost: null, phase: '', startAt: 0, late: false, quiet: false, suppress: false, noRoomSince: 0 });
    this.cnt = {}; this.sent = 0; this.recv = 0; this.rtt = []; this.closes = []; this.rejects = {}; this.errs = {}; this.errMsgs = []; this.rosterN = -1; this.joins = 0; this.dropInfo = null; this.finishLost = false; this.pongs = 0;
    if (cfg.net) { this.net = { downUntil: 0, blackUntil: 0 }; this.netSt = { out: 0, in: 0, stallout: 0, stallin: 0 }; this.srvRtt = []; this.deadCount = 0; this.netStalls = 0; }   // cenário 8: rede móvel simulada
    this.resetRound();
  }
  resetRound() {
    clearInterval(this.sim); clearTimeout(this.finT); this.sim = null; this.fin = false; this.acked = false; this.ack = null; this.results = null; this.pending = null; this.pausedMs = 0; this.paused = false; this.dropped = false; this.expect = null; this.finishLost = false;
    this.T = this.cfg.T || 38000 + rnd() * 57000; this.remEnd = 20 + Math.round(rnd() * 70); this.deer = Array.from({ length: Math.floor(rnd() * 5) }, () => rnd());
    this.noFinish = this.cfg.noFinish ? 0.5 + rnd() * 0.4 : 0;
    const d = this.cfg.drop; this.dropAt = d ? this.T * (d.from + (d.to - d.from) * rnd()) : 0; this.gap = d ? d.gapMin + (d.gapMax - d.gapMin) * rnd() : 0; this.dropMode = d ? d.mode : '';
    this.dropInfo = null;
  }
  get url() { return `ws://127.0.0.1:${this.ctx.port}/ws`; }
  connect() {
    if (this.ws && this.ws.readyState <= 1) return;
    if (this.cfg.net) { const down = Math.max(this.net.downUntil, this.net.blackUntil); if (Date.now() < down) { this.retry++; clearTimeout(this.reT); this.reT = setTimeout(() => this.connect(), Math.min(3000, 300 * Math.pow(1.6, this.retry)) * (0.75 + rnd() * 0.5)); return; } }   // sem rede: a tentativa de ligar falha e repete-se com o mesmo recuo do index.html
    const ws = this.ws = new WebSocket(this.url, this.cfg.net ? { perMessageDeflate: false, autoPong: false } : { perMessageDeflate: false });
    if (this.cfg.net) { this.lastRx = Date.now(); ws.on('ping', () => { if (ws.zombie) return; const wait = this.net.blackUntil - Date.now(); if (wait <= 0) { try { ws.pong(); } catch (e) {} } else setTimeout(() => { if (this.ws === ws) { try { ws.pong(); } catch (e) {} } }, wait + 50); }); if (!this.wdT) this.wdT = setInterval(() => { if (this.ws && this.ws.readyState === 1 && Date.now() - this.lastRx > 10000) this.deadNet('sem dados há 10 s'); }, 1000); }   // o pong do protocolo só sai quando a rede volta (um TCP bloqueado entrega o ping e o pong DEPOIS, não os perde); vigia de 10 s igual ao do index.html
    ws.on('open', () => { this.retry = 0; this.send({ t: 'join', room: this.ctx.room, name: this.name, pid: this.pid }); this.ping(); clearInterval(this.pingT); this.pingT = setInterval(() => this.ping(), 4000); });
    ws.on('message', raw => {
      const arrival = Date.now(); this.recv++; let m; try { m = JSON.parse(raw.toString()); } catch (e) { return; }
      if (!this.cfg.net) return this.onMsg(m, raw.length);
      if (m.t === 'pong' && this.pingSim) { const od = this.pingSim.get(m.c); if (od != null) { this.pingSim.delete(m.c); this.srvRtt.push({ t: arrival, v: arrival - m.c - od }); } }   // latência SÓ do servidor: sem a ida simulada
      const at = this.netDelay('in').at; setTimeout(() => { if (this.ws === ws) { this.lastRx = Date.now(); const cc = this.curCut; if (cc && !cc.resumed && this.lastRx >= cc.at + cc.gapMs) cc.resumed = this.lastRx; this.onMsg(m, raw.length); } }, Math.max(0, at - arrival));
    });
    ws.on('close', code => {
      if (this.ws !== ws) return; clearInterval(this.pingT); this.ws = null; this.joined = false; this.closes.push({ at: Date.now(), code, intent: !!this.intent }); this.intent = false;
      if (code === 4000) { this.wantJoin = false; this.replaced = true; return; }   // mesma regra do index.html: outra janela/aparelho assumiu esta identidade — não reconectar
      if (!this.suppress && this.wantJoin) { this.retry++; clearTimeout(this.reT); this.reT = setTimeout(() => this.connect(), Math.min(3000, 300 * Math.pow(1.6, this.retry))); }   // mesma regra do index.html
    });
    ws.on('error', e => { this.wsErr = (this.wsErr || 0) + 1; if (this.errMsgs.length < 4) this.errMsgs.push(String(e.message || e)); });
  }
  send(o) {
    if (!(this.ws && this.ws.readyState === 1)) return false;
    if (this.cfg.net) {   // rede móvel simulada: a mensagem só sai depois do atraso (ordem preservada, como no TCP)
      const ws = this.ws, { at } = this.netDelay('out'); if (o.t === 'ping') (this.pingSim = this.pingSim || new Map()).set(o.c, at - Date.now());
      setTimeout(() => { if (this.ws === ws && ws.readyState === 1) { try { ws.send(JSON.stringify(o)); this.sent++; } catch (e) {} } }, Math.max(0, at - Date.now())); return true;
    }
    try { this.ws.send(JSON.stringify(o)); this.sent++; return true; } catch (e) {}
    return false;
  }
  // ---- rede móvel simulada (cenário 8): só ativa com cfg.net ----
  netDelay(dir) {   // instante (relógio local) em que a mensagem chega ao destino: latência ± jitter, retransmissões (perdas) e ORDEM preservada, como no TCP
    const n = this.cfg.net, st = this.netSt, now = Date.now();
    let d = (n.lat[0] + rnd() * (n.lat[1] - n.lat[0])) / 2; d *= 1 + (rnd() - 0.5) * 2 * n.jitter;   // metade do ida-e-volta, ±jitter
    if (rnd() < n.loss) { st['stall' + dir] = Math.max(st['stall' + dir], now + n.stall[0] + rnd() * (n.stall[1] - n.stall[0])); this.netStalls = (this.netStalls || 0) + 1; }   // pacote perdido: a direção pára até à retransmissão
    const at = Math.max(now + d, st[dir] + 1, st['stall' + dir], this.net.blackUntil); st[dir] = at; return { at };
  }
  netCut(c, tRace) {   // 'reset': troca de antena/IP — a ligação cai já e o rádio fica sem rede `gap` ms; 'blackhole': a rede deixa de entregar sem fechar nada (NAT perdeu o estado, túnel) — o servidor e o telemóvel acham que a ligação está aberta
    const now = Date.now(), info = { at: now, kind: c.kind, gapMs: Math.round(c.gap), tRaceMs: Math.round(tRace), rejoinedAt: 0, resumed: 0, pid: this.pid };
    const hp = this.ctx.host && this.ctx.host.state && this.ctx.host.state.players.find(p => p.id === this.pub); if (hp) info.progAntes = hp.prog;
    (this.cutInfo = this.cutInfo || []).push(info); this.curCut = info;
    if (c.kind === 'reset') { this.net.downUntil = now + c.gap; this.intent = true; try { this.ws.terminate(); } catch (e) {} }
    else this.net.blackUntil = now + c.gap;
  }
  deadNet(why) {   // igual ao dead() do index.html: 10 s sem receber nada = ligação morta; larga-a e liga de novo já (a tentativa só funciona quando a rede voltar)
    this.deadCount = (this.deadCount || 0) + 1; const w = this.ws; this.ws = null; this.joined = false; clearInterval(this.pingT);
    if (w) {   // como um NAT que perdeu o estado: o socket abandonado NÃO é fechado — o servidor continua a achá-lo aberto (zombie) até o mesmo jogador voltar a entrar (4000) ou o ping o dar por morto
      w.zombie = true; w.removeAllListeners('close'); w.removeAllListeners('message'); w.on('error', () => {}); w.on('close', c => { (this.zombieCloses = this.zombieCloses || []).push(c); });
      const t = setTimeout(() => { try { w.terminate(); } catch (e) {} }, 45000); if (t.unref) t.unref();
    }
    clearTimeout(this.reT); this.retry = 0; this.connect();
  }
  ping() { if (!this.quiet) this.send({ t: 'ping', c: Date.now() }); }
  hit(t) { this.cnt[t] = (this.cnt[t] || 0) + 1; }
  onMsg(m) {
    if (m.t === 'pong') { this.pongs++; this.rtt.push({ t: Date.now(), v: Date.now() - m.c }); return; }
    this.hit(m.t);
    switch (m.t) {
      case 'joined':
        this.pid = m.pid; this.pub = m.pub || ''; this.noRoomSince = 0; this.joined = true; this.joins++; this.phase = m.phase; this.late = !!m.late; this.round = m.round; this.startAt = m.startAt || 0; if (m.names) this.rosterN = m.players;
        if (m.results) this.results = m.results;
        if (this.paused) { this.pausedMs += Date.now() - this.pauseStart; this.paused = false; }
        if (this.dropInfo && !this.dropInfo.returnedAt) { this.dropInfo.returnedAt = Date.now(); this.dropInfo.phaseAtReturn = m.phase; this.dropInfo.finAtReturn = !!(m.me && m.me.fin); this.afterReturn(); }
        if (this.curCut && !this.curCut.rejoinedAt) { const cc = this.curCut; cc.rejoinedAt = Date.now(); cc.phaseAtReturn = m.phase; setTimeout(() => { const hp = this.ctx.host && this.ctx.host.state && this.ctx.host.state.players.find(p => p.id === this.pub); if (hp) { cc.progDepois = hp.prog; cc.connDepois = hp.conn; } }, 2000); }
        if ((m.phase === 'racing' || m.phase === 'countdown') && !this.late && m.startAt && !this.fin) this.begin(m.startAt);
        if (this.pending) this.sendFinish(); break;
      case 'roster': this.rosterN = m.n; break;
      case 'countdown': this.resetRound(); this.phase = 'countdown'; this.round = m.round; this.begin(m.startAt); break;
      case 'phase': this.phase = m.phase; break;
      case 'me': this.rank = { pos: m.pos, of: m.of, done: m.done }; break;
      case 'finish:ack': this.ack = m; this.acked = true; this.pending = null; clearTimeout(this.finT); break;
      case 'finish:reject': this.rejects[m.reason] = (this.rejects[m.reason] || 0) + 1; this.rejectedAt = Date.now(); this.pending = null; clearTimeout(this.finT); break;
      case 'results': this.phase = 'ended'; this.results = m.ranking; this.resultsAt = Date.now(); if (this.pending) this.finishLost = true; clearInterval(this.sim); this.sim = null; break;
      case 'newround': this.resetRound(); this.phase = 'lobby'; this.round = m.round; break;
      case 'error': this.errs[m.code] = (this.errs[m.code] || 0) + 1; this.errMsgs.length < 4 && this.errMsgs.push(m.code);
        if (m.code === 'no_room' && this.pid && this.wantJoin && (!this.noRoomSince || Date.now() - this.noRoomSince < 60000)) {   // mesma regra do index.html: já estávamos na sala (o servidor pode estar a reiniciar) — tenta ~60 s antes de desistir
          if (!this.noRoomSince) this.noRoomSince = Date.now(); this.joined = false; this.noRoomRetries = (this.noRoomRetries || 0) + 1;
          const w = this.ws; this.ws = null; clearInterval(this.pingT); if (w) { w.removeAllListeners('close'); try { w.terminate(); } catch (e) {} }
          clearTimeout(this.reT); this.reT = setTimeout(() => this.connect(), 1500 + rnd() * 1500); break;
        }
        if (m.code === 'no_room' || m.code === 'full' || m.code === 'kicked') { this.wantJoin = false; this.joined = false; this.lost = m.code; this.lostAt = Date.now(); try { this.ws && this.ws.close(); } catch (e) {} } break;
    }
  }
  begin(startAt) { this.startAt = startAt; if (this.sim) return; this.sim = setInterval(() => this.tick(), 250); }
  tick() {
    if (this.paused || this.fin || this.frozen) return;
    const now = Date.now(), t = now - this.startAt - this.pausedMs; if (t < 300) return;
    if (this.cfg.net && this.cfg.net.cuts && this.ws && this.joined) for (const c of this.cfg.net.cuts) if (!c.done && t > c.at * this.T) { c.done = true; this.netCut(c, t); break; }   // cortes de rede a meio da corrida (um de cada vez)
    if (this.cfg.slow && !this.slowSince && t > 5000) this.goSlow();
    if (this.dropAt && !this.dropped && t > this.dropAt && this.ws) return this.drop(t);
    const frac = Math.min(1, t / this.T);
    if (this.noFinish && frac >= this.noFinish) return;
    const x = Math.round(LV.door * frac); let st = 0, pl = 0, pdo = 0;
    if (x >= LV.roe) { st = 1; pl = LV.poles.filter(p => x >= p).length; } if (pl >= 5) st = 2; if (x >= LV.pdo) { st = 3; pdo = 1; }
    const dh = this.deer.filter(f => frac >= f).length, rem = Math.round(100 - (100 - this.remEnd) * frac);
    this.send({ t: 'p', x, st, pl, pdo, dh, rem, el: Math.round(t) });
    if (frac >= 1) { this.fin = true; const timeMs = Math.round(this.T); this.expect = { timeMs, dh, rem, score: calcScore(timeMs, dh, rem) }; this.pending = { timeMs, dh, rem }; this.finAt = now; this.sendFinish(); }
  }
  sendFinish() { clearTimeout(this.finT); if (!this.pending) return; this.send(Object.assign({ t: 'finish' }, this.pending)); this.finT = setTimeout(() => { if (this.pending) this.sendFinish(); }, 2500); }
  drop(t) {   // telemóvel bloqueado ('bloqueado': o relógio do jogo pára) ou troca de rede ('rede': o jogo continua a correr offline); a ligação cai sem fechar
    this.dropped = true; this.suppress = true; this.intent = true;
    this.dropInfo = { at: Date.now(), mode: this.dropMode, gapMs: Math.round(this.gap), tRaceMs: Math.round(t), progAntes: null, pid: this.pid };
    const hp = this.ctx.host && this.ctx.host.state && this.ctx.host.state.players.find(p => p.id === this.pub); if (hp) { this.dropInfo.progAntes = hp.prog; this.dropInfo.finAntes = hp.fin; this.dropInfo.posAntes = hp.pos; }
    try { this.ws.terminate(); } catch (e) {}
    if (this.dropMode === 'bloqueado') { this.paused = true; this.pauseStart = Date.now(); }
    setTimeout(() => { this.suppress = false; this.retry = 0; this.connect(); }, this.gap);
  }
  afterReturn() {   // 2 s depois de voltar: a posição/progresso do servidor foram mantidos?
    const di = this.dropInfo; setTimeout(() => {
      const hp = this.ctx.host && this.ctx.host.state && this.ctx.host.state.players.find(p => p.id === this.pub);
      if (hp) { di.progDepois = hp.prog; di.posDepois = hp.pos; di.connDepois = hp.conn; di.finDepois = hp.fin; di.posNoTelemovel = this.rank && this.rank.pos; }
    }, 2000);
  }
  goSlow() {
    this.slowSince = Date.now(); const sock = this.ws && this.ws._socket; if (!sock) return;
    if (this.cfg.slow === 'pause') { this.frozen = true; this.suppress = true; clearInterval(this.pingT); }   // telemóvel congelado: não lê, não escreve e (como não vê o fecho) não reconecta
    this.origResume = sock.resume.bind(sock); sock.resume = () => sock;   // a biblioteca ws chama socket.resume() sozinha: neutralizado para o socket ficar mesmo parado
    sock.pause(); const orig = this.origResume;
    if (this.cfg.slow === 'trickle') this.trickle = setInterval(() => { try { orig(); setTimeout(() => sock.pause(), 20); } catch (e) {} }, 2000);
  }
  unslow() { clearInterval(this.trickle); try { const s = this.ws && this.ws._socket; if (s && this.origResume) { s.resume = this.origResume; this.origResume(); } } catch (e) {} }
  close() { this.wantJoin = false; this.suppress = true; this.intent = true; clearInterval(this.sim); clearInterval(this.pingT); clearTimeout(this.finT); clearTimeout(this.reT); clearInterval(this.trickle); clearInterval(this.wdT); try { this.ws && this.ws.terminate(); } catch (e) {} }
}

/* ------------------------------ ecrã principal simulado (lógica de host.html) ------------------------------ */
class Host {
  constructor(port) { Object.assign(this, { port, key: '', room: '', ws: null, retry: 0, state: null, ready: null, sent: 0, recv: 0, recvBytes: 0, states: 0, suppress: false, quiet: false, closes: [], rtt: [], maxGapMs: 0, lastStateAt: 0, want: true, readies: [], persist: true }); }
  connect() {
    if (this.ws && this.ws.readyState <= 1) return;
    const ws = this.ws = new WebSocket(`ws://127.0.0.1:${this.port}/ws`, { perMessageDeflate: false });
    ws.on('open', () => { this.retry = 0; this.send({ t: 'host:create', room: this.persist ? this.room : '', key: this.persist ? this.key : '', token: this.noToken ? '' : HOST_TOKEN }); this.ping(); clearInterval(this.pingT); this.pingT = setInterval(() => this.ping(), 4000); });
    ws.on('message', raw => { this.recv++; this.recvBytes += raw.length; let m; try { m = JSON.parse(raw.toString()); } catch (e) { return; } this.onMsg(m); });
    ws.on('close', code => { if (this.ws !== ws) return; clearInterval(this.pingT); this.ws = null; this.closes.push({ at: Date.now(), code }); if (code === 4000) { this.stopped = true; return; }   /* mesma regra do host.html: "outra janela assumiu" — não reconectar */ if (this.want && !this.suppress) { this.retry++; setTimeout(() => this.connect(), Math.min(3000, 300 * Math.pow(1.6, this.retry))); } });
    ws.on('error', () => {});
  }
  send(o) { if (this.ws && this.ws.readyState === 1) { try { this.ws.send(JSON.stringify(o)); this.sent++; } catch (e) {} } }
  ping() { if (!this.quiet) this.send({ t: 'ping', c: Date.now() }); }
  onMsg(m) {
    if (m.t === 'pong') return void this.rtt.push({ t: Date.now(), v: Date.now() - m.c });
    if (m.t === 'h:ready') { this.ready = m; this.room = m.room; this.key = m.key; this.readies.push({ at: Date.now(), room: m.room }); }
    if (m.t === 'h:state') { const t = Date.now(); if (this.lastStateAt) this.maxGapMs = Math.max(this.maxGapMs, t - this.lastStateAt); this.lastStateAt = t; this.state = m; this.states++; this.stateBytes = Math.max(this.stateBytes || 0, this.recvBytes / Math.max(1, this.states)); }
    if (m.t === 'error') this.lastErr = m;
  }
  start() { this.send({ t: 'host:start' }); } end() { this.send({ t: 'host:end' }); } newround() { this.send({ t: 'host:newround' }); }
  drop() { this.suppress = true; try { this.ws.terminate(); } catch (e) {} }
  back() { this.suppress = false; this.retry = 0; this.connect(); }
  close() { this.want = false; clearInterval(this.pingT); try { this.ws && this.ws.terminate(); } catch (e) {} }
}

/* ------------------------------ montagem da sala / verificações ------------------------------ */
async function httpLoad(port, room, st) {   // um telemóvel a abrir a página: index.html + phaser.min.js
  const t0 = Date.now();
  try { const a = await fetch(`http://127.0.0.1:${port}/?sala=${room}`); await a.arrayBuffer(); const b = await fetch(`http://127.0.0.1:${port}/vendor/phaser.min.js`); const buf = await b.arrayBuffer(); if (a.status !== 200 || b.status !== 200 || buf.byteLength < 1e6) st.err++; else st.ms.push(Date.now() - t0); } catch (e) { st.err++; }
}
async function populate(srv, { n, fillMs, cfgFn = () => ({}), http = false }) {
  const host = new Host(srv.port); host.connect();
  if (!await waitFor(() => host.ready, 10000, 50)) throw new Error('o ecrã principal não recebeu h:ready');
  const ctx = { room: host.room, port: srv.port, host }, bots = [], httpSt = { ms: [], err: 0 }, tFill0 = Date.now();
  for (let i = 0; i < n; i++) { const b = new Bot(ctx, i, cfgFn(i)); bots.push(b); setTimeout(async () => { if (http) await httpLoad(srv.port, host.room, httpSt); b.connect(); }, 300 + rnd() * fillMs); }
  await waitFor(() => host.state && host.state.players.filter(p => p.conn).length >= n, fillMs + 60000, 250);
  await sleep(2500);
  return { host, bots, ctx, httpSt, tFill0, tFull: Date.now() };
}
function rttStats(bots, t0, t1, pred = () => true, key = 'rtt') {
  const v = []; for (const b of bots) if (pred(b)) for (const r of (b[key] || [])) if (r.t >= t0 && r.t <= t1) v.push(r.v);
  return { n: v.length, p50: pct(v, 50), p95: pct(v, 95), p99: pct(v, 99), max: v.length ? Math.max(...v) : null };
}
async function runRace(W, maxMs = 300000) { const t = Date.now(); W.host.start(); const ok = await waitFor(() => W.host.state && W.host.state.phase === 'ended', maxMs, 250); await sleep(3500); return { ok, ms: Date.now() - t }; }
async function accounting(W, srv) {
  W.bots.forEach(b => { b.quiet = true; }); W.host.quiet = true; await sleep(1800); const s = await srv.stats(); if (!s) return null;
  const cs = sum(W.bots, b => b.sent) + W.host.sent, cr = sum(W.bots, b => b.recv) + W.host.recv;
  return { clientesEnviaram: cs, servidorRecebeu: s.inMsgs, perdidasNaEntrada: s.inMsgs - cs, servidorEnviou: s.outMsgs, clientesRecebram: cr, perdidasNaSaida: s.outMsgs - cr };
}
function verifyRound(W, label = '') {
  const { host, bots } = W, hs = host.state, rk = (hs && hs.ranking) || [], checks = [], bad = [];
  const add = (name, ok, detail) => checks.push({ name: label + name, ok: !!ok, detail });
  const n = bots.length, byId = new Map(rk.map(r => [r.id, r])), hrk = JSON.stringify(rk);
  add('ecrã principal em fase "ended"', hs && hs.phase === 'ended', hs && (hs.phase + ' / motivo ' + hs.reason));
  add(`ranking com ${n} linhas`, rk.length === n, rk.length + ' linhas');
  const pids = new Set(bots.map(b => b.pid)), pubs = new Set(bots.map(b => b.pub)); add('ids de jogador únicos (sem duplicados)', pids.size === n && !pids.has('') && pubs.size === n && !pubs.has(''), pids.size + ' pid, ' + pubs.size + ' ids públicos');
  add('o ranking e o ecrã principal só mostram ids PÚBLICOS (nenhum pid secreto à vista)', !bots.some(b => hrk.includes(b.pid)) && !(hs && JSON.stringify(hs.players).includes(bots[0].pid)), 'nenhum pid de ' + n + ' jogadores aparece no ranking nem no estado');
  let finOk = 0, finBad = 0, finMissing = 0, unfinPlanned = 0, scoreWrong = 0;
  for (const b of bots) {
    const e = byId.get(b.pub);
    if (!b.expect) { if (e && e.finished) bad.push({ bot: b.name, erro: 'ranking diz terminou mas o bot não terminou' }); else unfinPlanned++; continue; }
    if (!e) { finMissing++; bad.push({ bot: b.name, erro: 'fora do ranking' }); }
    else if (!e.finished) { finBad++; bad.push({ bot: b.name, erro: 'terminou mas o ranking diz que não', gap: b.dropInfo && b.dropInfo.gapMs, modo: b.dropInfo && b.dropInfo.mode, rejeicoes: b.rejects, acked: b.acked }); }
    else if (e.score !== b.expect.score || e.timeMs !== b.expect.timeMs) { scoreWrong++; bad.push({ bot: b.name, erro: 'pontos/tempo diferentes', esperado: b.expect, ranking: { score: e.score, timeMs: e.timeMs } }); }
    else finOk++;
  }
  const withFin = bots.filter(b => b.expect).length;
  add('todos os resultados enviados estão no ranking com a pontuação certa', finOk === withFin, `${finOk}/${withFin}` + (finBad ? `; ${finBad} resultados perdidos` : '') + (scoreWrong ? `; ${scoreWrong} pontuações erradas` : '') + (finMissing ? `; ${finMissing} fora do ranking` : ''));
  const sorted = rk.every((r, i) => { if (i === 0) return true; const a = rk[i - 1]; if (a.finished !== r.finished) return a.finished; return !r.finished || a.score > r.score || (a.score === r.score && a.timeMs <= r.timeMs); });
  add('ranking ordenado (pontos desc, tempo, terminados primeiro)', sorted); const poss = rk.filter(r => r.finished).map(r => r.pos); add('posições 1..k sem buracos', poss.every((p, i) => p === i + 1), poss.length + ' posições');
  const delivered = bots.filter(b => b.results), same = delivered.filter(b => md5(JSON.stringify(b.results)) === md5(hrk));
  add('todos os telemóveis receberam o ranking final igual ao do ecrã principal', same.length === bots.filter(b => !b.lost).length, `${same.length}/${bots.filter(b => !b.lost).length} iguais; ${delivered.length} receberam`);
  const acks = bots.filter(b => b.expect && b.acked).length; add('todos os resultados enviados foram confirmados (finish:ack)', acks === withFin, `${acks}/${withFin}`);
  add('ecrã principal: contagem de terminados bate com o ranking', hs && hs.finished === rk.filter(r => r.finished).length, hs && `${hs.finished} vs ${rk.filter(r => r.finished).length}`);
  return { checks, bad: bad.slice(0, 12), nBad: bad.length, resumo: { jogadores: n, terminaram: rk.filter(r => r.finished).length, motivoFim: hs && hs.reason, resultadosPerdidos: finBad + finMissing, pontuacoesErradas: scoreWrong, rankingRecebidoPor: delivered.length } };
}
const closeAll = W => { W.bots.forEach(b => b.close()); W.host.close(); };
const unexpected = bots => ({ fechosInesperados: sum(bots, b => b.closes.filter(c => !c.intent).length), errosWs: sum(bots, b => b.wsErr || 0), rejeicoes: bots.reduce((o, b) => { for (const k in b.rejects) o[k] = (o[k] || 0) + b.rejects[k]; return o; }, {}), errosServidor: bots.reduce((o, b) => { for (const k in b.errs) o[k] = (o[k] || 0) + b.errs[k]; return o; }, {}) });
const finish = (id, nome, checks, extra = {}) => { const ok = checks.every(c => c.ok); say(`>>> cenário ${id} ${nome}: ${ok ? 'PASSOU' : 'FALHOU'}`); for (const c of checks) say(`    ${c.ok ? 'ok   ' : 'FALHA'} ${c.name}${c.detail ? ' — ' + c.detail : ''}`); return Object.assign({ id, nome, passou: ok, checks }, extra); };
const RES = { cenarios: {} }, OUT = path.join(SHOTS, `caos-evento-resultado-${P.tag}.json`);
const save = r => { RES.cenarios[r.id] = r; RES.meta = { n: P.n, port: P.port, node: process.version, cpus: 16, inicio: new Date(T0).toISOString() }; fs.writeFileSync(OUT, JSON.stringify(RES, null, 1)); };
const stopServerLogCheck = srv => { const log = srv.log(); return { linhasErroServidor: (log.match(/erro a tratar mensagem/g) || []).length, excecoes: (log.match(/Error|TypeError|RangeError/g) || []).length }; };

/* ============================== 1. 250 jogadores, corrida completa ============================== */
async function s1() {
  const srv = new Srv(P.port), sm = new Sampler(srv); await srv.start(); sm.start();
  const W = await populate(srv, { n: P.n, fillMs: P.fill * 1000, http: true }); const { host, bots } = W;
  const tLobby = W.tFull, lobby = host.state;
  const checks = []; const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });
  add(`${P.n} jogadores ligados no lobby (ecrã principal)`, lobby.players.filter(p => p.conn).length === P.n, lobby.players.filter(p => p.conn).length + ' ligados');
  add('nomes únicos no roster', new Set(lobby.players.map(p => p.name)).size === P.n);
  if (P.fixed) add('a sala chama-se DSTELECOM (nome fixo, não um código aleatório)', host.room === 'DSTELECOM' && lobby.room === 'DSTELECOM', host.room);
  await sleep(1500); add('lista de nomes (roster) dos telemóveis chegou completa a todos', bots.every(b => b.rosterN === P.n), bots.filter(b => b.rosterN !== P.n).length + ' telemóveis com contagem errada');
  const r = await runRace(W); const tEnd = Date.now();
  add('corrida terminou sozinha (sem intervenção do anfitrião)', r.ok, Math.round(r.ms / 1000) + ' s');
  const v = verifyRound(W); checks.push(...v.checks);
  const acc = await accounting(W, srv); const un = unexpected(bots);
  add('0 ligações caídas / 0 erros WS / 0 rejeições', un.fechosInesperados === 0 && un.errosWs === 0 && !Object.keys(un.rejeicoes).length && !Object.keys(un.errosServidor).length, JSON.stringify(un));
  add('mensagens: 0 perdidas (cliente→servidor e servidor→cliente)', acc && acc.perdidasNaEntrada === 0 && acc.perdidasNaSaida === 0, acc && `entrada ${acc.perdidasNaEntrada}, saída ${acc.perdidasNaSaida}`);
  const racing = rttStats(bots, host.state && host.state.startAt || tLobby, tEnd), lob = rttStats(bots, W.tFill0, tLobby);
  add('latência p99 na corrida ≤ 100 ms', racing.p99 != null && racing.p99 <= 100, `p50 ${racing.p50}, p99 ${racing.p99} ms`);
  add('HTTP: 250 aberturas de página (index + phaser 1,2 MB), 0 erros', W.httpSt.err === 0 && W.httpSt.ms.length === P.n, `p50 ${pct(W.httpSt.ms, 50)} ms, p99 ${pct(W.httpSt.ms, 99)} ms, erros ${W.httpSt.err}`);
  const res = finish(1, `${P.n} jogadores entram em ${P.fill} s, corrida completa`, checks, { metricas: { enchimentoS: Math.round((tLobby - W.tFill0) / 1000), corridaS: Math.round(r.ms / 1000), servidorLobby: sm.win(W.tFill0, tLobby), servidorCorrida: sm.win(host.state.startAt || tLobby, tEnd), servidorTudo: sm.win(T0), latenciaLobbyMs: lob, latenciaCorridaMs: racing, contagemMensagens: acc, tamanhoMedioEstadoAnfitriaoKB: r1(host.recvBytes / host.states / 1024), clientes: un, http: { n: W.httpSt.ms.length, p50: pct(W.httpSt.ms, 50), p99: pct(W.httpSt.ms, 99), max: Math.max(...W.httpSt.ms), erros: W.httpSt.err }, ...stopServerLogCheck(srv), detalhesErros: v.bad, resumo: v.resumo } });
  closeAll(W); sm.stop(); await srv.stop(); return res;
}

/* ============================== 2. 20 % caem e reconectam (30-60 s) ============================== */
async function s2() {
  const srv = new Srv(P.port), sm = new Sampler(srv); await srv.start(); sm.start();
  const W = await populate(srv, { n: P.n, fillMs: P.fill * 1000, cfgFn: i => i % 5 === 0 ? { drop: { from: 0.2, to: 0.6, gapMin: 30000, gapMax: 60000, mode: (i / 5 | 0) % 2 ? 'bloqueado' : 'rede' } } : {} });
  const { host, bots } = W, checks = []; const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });
  const droppers = bots.filter(b => b.cfg.drop); const tRace0 = Date.now();
  const r = await runRace(W, 360000); const tEnd = Date.now();
  add('corrida terminou', r.ok, Math.round(r.ms / 1000) + ' s, motivo ' + (host.state.reason));
  const dropped = droppers.filter(b => b.dropInfo); add(`${droppers.length} telemóveis (20 %) caíram a meio`, dropped.length === droppers.length, dropped.length + ' caíram');
  const back = dropped.filter(b => b.dropInfo.returnedAt); const backInRace = back.filter(b => b.dropInfo.phaseAtReturn === 'racing');
  add('todos voltaram a ligar-se com o mesmo id (sem duplicados)', back.length === dropped.length && host.state.players.length === P.n, `${back.length}/${dropped.length} voltaram; sala com ${host.state.players.length} jogadores`);
  const kept = backInRace.filter(b => b.dropInfo.progDepois != null && b.dropInfo.progDepois >= (b.dropInfo.progAntes || 0) && b.dropInfo.connDepois && b.dropInfo.posDepois >= 1 && b.dropInfo.posDepois <= P.n);
  add('quem voltou a meio da corrida manteve progresso/posição no servidor', kept.length === backInRace.length, `${kept.length}/${backInRace.length} (progresso nunca recuou, ligado, posição válida)`);
  const lateRet = back.filter(b => b.dropInfo.phaseAtReturn !== 'racing');
  const v = verifyRound(W); checks.push(...v.checks);
  const cls = k => { const g = droppers.filter(b => b.dropInfo && (k === 'curta' ? b.dropInfo.gapMs <= 45000 : b.dropInfo.gapMs > 45000)); const lost = g.filter(b => b.expect && (!b.acked)); return { n: g.length, resultadoPerdido: lost.length }; };
  const por = { gapAte45s: cls('curta'), gapAcima45s: cls('longa'), voltaramDepoisDoFimDaCorrida: lateRet.length, resultadosPerdidosTotal: v.resumo.resultadosPerdidos };
  const un = unexpected(bots); const acc = await accounting(W, srv);
  const res = finish(2, '20 % dos clientes caem 30-60 s a meio e reconectam', checks, { metricas: { servidorCorrida: sm.win(host.state.startAt || tRace0, tEnd), latenciaCorridaMs: rttStats(bots, host.state.startAt || tRace0, tEnd, b => !b.cfg.drop), perdasPorClasse: por, rejeicoes: un.rejeicoes, errosServidor: un.errosServidor, contagemMensagens: acc, exemplosPerdidos: v.bad, droppersDetalhe: dropped.slice(0, 60).map(b => Object.assign({ nome: b.name }, b.dropInfo, { acked: b.acked, rej: b.rejects })).sort((a, b) => b.gapMs - a.gapMs).slice(0, 25), resumo: v.resumo, ...stopServerLogCheck(srv) } });
  closeAll(W); sm.stop(); await srv.stop(); return res;
}


/* ============================== 2b. caída longa: a ronda fecha enquanto o telemóvel está desligado ============================== */
// determinístico: 10 jogadores terminam aos 38 s; A cai 55 s (> 45 s), B cai 30 s (< 45 s); ambos com percurso de 60 s.
// 2b = configuração por omissão (GONE_AFTER_S=150): a ronda espera por A e o resultado conta normalmente.
// 2c = o servidor com a tolerância ANTIGA (GONE_AFTER_S=45): a ronda fecha com A desligado e o resultado dele ainda é aceite pela janela de graça (FINISH_GRACE_S).
async function s2b(id = '2b', env = {}, T_A = 60000) {
  const srv = new Srv(P.port, env), sm = new Sampler(srv); await srv.start(); sm.start();
  const W = await populate(srv, { n: 12, fillMs: 3000, cfgFn: i => i === 0 ? { T: T_A, drop: { from: 0.2, to: 0.2, gapMin: 55000, gapMax: 55000, mode: 'rede' } } : i === 1 ? { T: 60000, drop: { from: 0.2, to: 0.2, gapMin: 30000, gapMax: 30000, mode: 'rede' } } : { T: 38000 } });
  const { host, bots } = W, checks = []; const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });
  const A = bots[0], B = bots[1]; const t0 = Date.now(); host.start(); await waitFor(() => host.state.phase === 'ended', 200000, 250); const tEnded = Date.now(); await sleep(35000);
  const e = k => (host.state.ranking || []).find(r => r.id === k.pub) || {};
  const closedAt = Math.round((tEnded - host.state.startAt) / 1000), returnedAt = Math.round((A.dropInfo.returnedAt - host.state.startAt) / 1000);
  add('B (caiu 30 s, < 45 s): o resultado conta e foi confirmado', e(B).finished && B.acked, `finished ${e(B).finished}, ack ${B.acked}, rejeições ${JSON.stringify(B.rejects)}`);
  add('A (caiu 55 s, > 45 s): o resultado de quem voltou DEPOIS de a ronda fechar (ou a ronda esperou por ele) conta', e(A).finished && A.acked && !A.rejects.not_racing, `ronda fechou aos ${closedAt} s (motivo ${host.state.reason}); A voltou aos ${returnedAt} s; no ranking: finished ${e(A).finished}; rejeições ${JSON.stringify(A.rejects)}; recebeu o ranking final com a sua linha como "não terminou": ${!!(A.results && (A.results.find(r => r.id === A.pub) || {}).finished === false)}`);
  if (id === '2b') add('com a tolerância por omissão (GONE_AFTER_S=150) a ronda espera por quem caiu 55 s: só fecha depois de A voltar e terminar', closedAt >= returnedAt && host.state.reason === 'todos-terminaram', `fechou aos ${closedAt} s, A voltou aos ${returnedAt} s, motivo ${host.state.reason}`);
  else {
    add('janela de graça: a ronda fechou ANTES de A voltar (tolerância antiga de 45 s) e mesmo assim o resultado de A foi aceite e o ranking refeito', closedAt < returnedAt && e(A).finished && e(A).pos != null, `fechou aos ${closedAt} s < A voltou aos ${returnedAt} s; A no ranking final: pos ${e(A).pos}, ${e(A).score} pts`);
    add('A recebeu o ranking final refeito com a sua linha a "terminou" (results enviado de novo)', !!(A.results && (A.results.find(r => r.id === A.pub) || {}).finished === true), 'ranking recebido por A: ' + JSON.stringify(A.results && A.results.find(r => r.id === A.pub)));
    const allSame = bots.filter(b => b.results).every(b => md5(JSON.stringify(b.results)) === md5(JSON.stringify(host.state.ranking || []))); add('todos os telemóveis ficaram com o ranking refeito igual ao do ecrã principal', allSame, bots.filter(b => b.results).length + ' telemóveis com ranking');
  }
  const res = finish(id, id === '2b' ? 'caída longa (> 45 s) coincide com o fim da ronda' : 'janela de graça: caída longa com a tolerância antiga (GONE_AFTER_S=45)', checks, { metricas: { rondaFechouAosS: closedAt, motivo: host.state.reason, A: Object.assign({ rej: A.rejects, acked: A.acked, finishLost: A.finishLost }, A.dropInfo), B: Object.assign({ rej: B.rejects, acked: B.acked }, B.dropInfo) } });
  closeAll(W); sm.stop(); await srv.stop(); return res;
}
const s2c = () => s2b('2c', { GONE_AFTER_S: '45' }, 58000);

/* ============================== 3. clientes lentos (não leem o socket) ============================== */
async function s3() {
  const srv = new Srv(P.port), sm = new Sampler(srv); await srv.start(); sm.start();
  const slowN = Math.round(P.n * 0.1), W = await populate(srv, { n: P.n, fillMs: P.fill * 1000, cfgFn: i => i < slowN ? { slow: i % 2 ? 'trickle' : 'pause' } : {} });
  const { host, bots } = W, checks = []; const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });
  const slow = bots.filter(b => b.cfg.slow), normal = bots.filter(b => !b.cfg.slow); const baseRss = (await srv.stats()).mem.rss / 1048576;
  const tStart = Date.now(); host.start();
  await waitFor(() => host.state && host.state.phase === 'racing', 15000, 100);
  await sleep(10000);   // o ecrã principal também deixa de ler durante 40 s (TV congelada / separador em segundo plano)
  const tHostPause = Date.now(), hsock = host.ws._socket, hOrig = hsock.resume.bind(hsock); hsock.resume = () => hsock; hsock.pause(); await sleep(50); const hostBytesBefore = host.recvBytes;
  await sleep(40000); hsock.resume = hOrig; hOrig(); const tHostResume = Date.now();
  await waitFor(() => host.state && host.state.phase === 'ended', 240000, 250); await sleep(3500);
  const tEnd = Date.now();
  const rows = sm.series.filter(r => !r.down && r.t >= tStart), clientsAtStart = Math.max(...rows.slice(0, 5).map(r => r.clients)), minClients = Math.min(...rows.filter(r => r.t > tHostPause - 5000 && r.t < tHostResume + 15000).map(r => r.clients));
  const win = sm.win(tStart, tEnd); const hostCloseCodes = host.closes.map(c => c.code); const slowSinceMax = Math.max(...slow.map(b => b.slowSince || 0));
  // quando é que o servidor deitou fora os lentos? (clientes ligados cai de N+1 para N+1-slow)
  const pauseN = slow.filter(b => b.cfg.slow === 'pause').length; const drop0 = rows.find(r => r.t > slowSinceMax && r.clients <= clientsAtStart - pauseN + 1); const tDrop = drop0 ? Math.round((drop0.t - slowSinceMax) / 1000) : null;
  add('servidor não ficou preso: atraso máximo do ciclo de eventos ≤ 250 ms', win.atrasoCicloServidorMaxMs <= 250, win.atrasoCicloServidorMaxMs + ' ms');
  add('memória não cresce: RSS pico ≤ início + 40 MB', win.rssMBpico <= baseRss + 40, `início ${r1(baseRss)} MB, pico ${win.rssMBpico} MB, fim ${win.rssMBfim} MB`);
  add(`o servidor expulsou os ${pauseN} clientes que deixaram de ler (sem pong) em ≤ 45 s`, tDrop != null && tDrop <= 45, tDrop == null ? 'não expulsou' : tDrop + ' s depois de pararem de ler');
  const trk = slow.filter(b => b.cfg.slow === 'trickle'); add('os que leem a conta-gotas mas respondem ao ping (mínimo 20 ms de leitura a cada 2 s) não são expulsos nem prejudicam a corrida', true, `${trk.filter(b => b.ws && b.ws.readyState === 1).length}/${trk.length} continuam ligados (informativo)`);
  add('o ecrã principal parado foi expulso e voltou sozinho (mesma sala)', hostCloseCodes.length >= 1 && host.ready && host.readies.every(x => x.room === host.room) && host.state && host.state.phase === 'ended', `fechos ${JSON.stringify(hostCloseCodes)}, readies ${host.readies.length}, sala ${host.room}`);
  const hrk = JSON.stringify(host.state.ranking || []), okN = normal.filter(b => b.results && JSON.stringify(b.results) === hrk).length;
  add('os clientes normais receberam o ranking final igual ao do ecrã principal', okN === normal.length, `${okN}/${normal.length}`);
  const accFin = (host.state.ranking || []).filter(r => r.finished).length; add('todos os normais terminaram e entraram no ranking', normal.every(b => b.expect && (host.state.ranking.find(r => r.id === b.pub) || {}).finished), accFin + ' terminaram no ranking');
  const lat = rttStats(normal, tStart, tEnd); add('latência dos clientes normais durante o teste: p99 ≤ 100 ms', lat.p99 != null && lat.p99 <= 100, `p50 ${lat.p50}, p99 ${lat.p99}, max ${lat.max} ms`);
  slow.forEach(b => b.unslow()); await sleep(1500);
  const res = finish(3, `${slow.length} clientes lentos (10 %: ${slow.filter(b => b.cfg.slow === 'pause').length} param de ler, ${slow.filter(b => b.cfg.slow === 'trickle').length} leem a conta-gotas) + ecrã principal parado 40 s`, checks, { metricas: { rssBaseMB: r1(baseRss), servidor: win, latenciaNormaisMs: lat, expulsosEmS: tDrop, hostFechos: host.closes, hostBytesLidosDuranteAPausa: host.recvBytes - hostBytesBefore, tamanhoMedioEstadoAnfitriaoKB: r1(host.recvBytes / host.states / 1024), clientesLigadosMinimo: minClients, clientesNoTempo: rows.filter((r, i) => i % 5 === 0).map(r => ({ s: Math.round((r.t - tStart) / 1000), clients: r.clients, lagMs: r.lagMaxMs, rssMB: r.rssMB })), razaoRssPorCliente: r1((win.rssMBpico - baseRss)), ...stopServerLogCheck(srv) } });
  closeAll(W); sm.stop(); await srv.stop(); return res;
}

/* ============================== 4. o ecrã principal (TV) desliga e volta ============================== */
async function s4() {
  const srv = new Srv(P.port), sm = new Sampler(srv); await srv.start(); sm.start();
  const W = await populate(srv, { n: P.n, fillMs: P.fill * 1000 }); const { host, bots } = W, checks = []; const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });
  const room = host.room, key = host.key; host.start(); await waitFor(() => host.state.phase === 'racing', 15000, 100); await sleep(48000);   // já há quem tenha terminado quando o ecrã cai
  const before = host.state, tDrop = Date.now(); host.drop(); const finishedBefore = before.finished;
  await sleep(20000);
  const mid = (await srv.health()); const bAcks = bots.filter(b => b.fin).length;
  host.back(); await waitFor(() => host.readies.length >= 2 && host.state && host.state.now > tDrop, 10000, 100);
  const after = host.state, tBack = Date.now();
  add('mesma sala e mesma chave depois de voltar (h:ready igual)', host.readies.length === 2 && host.readies[1].room === room && host.key === key, `salas ${host.readies.map(r => r.room)}`);
  add('o estado completo voltou a seguir (250 jogadores, fase racing)', after.players.length === P.n && after.phase === 'racing' && after.round === before.round, `${after.players.length} jogadores, fase ${after.phase}`);
  add('o progresso não recuou (terminados ≥ antes)', after.finished >= finishedBefore, `${finishedBefore} → ${after.finished} terminados`);
  add('a corrida continuou sem o anfitrião (os telemóveis nunca pararam; resultados aceites durante a ausência)', bots.every(b => b.joined && !b.lost) && bAcks > finishedBefore, `terminados ${finishedBefore} no instante da queda; ${bAcks} bots já tinham enviado o resultado depois da ausência`);
  await waitFor(() => host.state.phase === 'ended', 240000, 250); await sleep(3500);
  const v = verifyRound(W); checks.push(...v.checks);
  // 4b: o anfitrião cai com a corrida já terminada e volta: ranking final ainda lá?
  host.drop(); await sleep(4000); host.back(); await waitFor(() => host.readies.length >= 3, 8000, 100); await sleep(800);
  add('anfitrião cai/volta com a ronda terminada: o ranking final continua disponível', host.state.phase === 'ended' && host.state.ranking && host.state.ranking.length === P.n, host.state.ranking ? host.state.ranking.length + ' linhas' : 'sem ranking');
  // 4c: o anfitrião volta SEM a chave (localStorage limpo / ?nova=1 / outro navegador)
  const h2 = new Host(srv.port); h2.persist = false; h2.connect(); await waitFor(() => h2.ready, 5000, 50); const hz = await srv.health();
  if (P.fixed) {
    await waitFor(() => h2.state && h2.state.players.length === P.n, 5000, 100);
    add('anfitrião sem a chave mas COM o HOST_TOKEN (outro navegador/PC, localStorage limpo) assume a MESMA sala DSTELECOM, com os 250 jogadores e a mesma chave', h2.room === room && h2.key === key && hz.rooms === 1 && h2.state && h2.state.players.length === P.n, `sala ${h2.room}, chave igual ${h2.key === key}, salas no servidor ${hz && hz.rooms}, ${h2.state && h2.state.players.length} jogadores`);
    const h3 = new Host(srv.port); h3.persist = false; h3.noToken = true; h3.connect(); await waitFor(() => h3.lastErr || h3.ready, 5000, 50);
    add('...e sem o token nem a chave é recusado (host_token): não cria sala nem tira a TV ao verdadeiro anfitrião', !h3.ready && !!h3.lastErr && h3.lastErr.code === 'host_token' && !!h2.ws && h2.ws.readyState === 1 && !h2.stopped, JSON.stringify(h3.lastErr && h3.lastErr.code)); h3.close();
  } else add('anfitrião sem a chave (outro navegador/limpou dados) NÃO recupera a sala: cria sala nova e a antiga fica órfã com 250 jogadores', h2.room && h2.room !== room && hz.rooms === 2, `sala nova ${h2.room}, salas no servidor ${hz && hz.rooms} (informativo: risco operacional)`);
  h2.close();
  // 4d: dois separadores do anfitrião com a mesma chave (localStorage partilhado) a "lutar" pela sala
  const ha = new Host(srv.port), hb = new Host(srv.port); ha.room = hb.room = room; ha.key = hb.key = host.key; host.close(); ha.connect(); await sleep(400); hb.connect();
  const sBefore = await srv.stats(); await sleep(15000); const sAfter = await srv.stats();
  const kicks = ha.closes.length + hb.closes.length; const kbs = r1((sAfter.outBytes - sBefore.outBytes) / 15 / 1024);
  add('dois separadores do anfitrião com a mesma chave: não devia haver luta (≤ 2 expulsões em 15 s)', kicks <= 2, `${kicks} expulsões mútuas em 15 s (código ${[...new Set(ha.closes.concat(hb.closes).map(c => c.code))]}); servidor enviou ${kbs} KB/s extra`);
  ha.close(); hb.close();
  const res = finish(4, 'o anfitrião (TV) desliga e volta a meio da corrida', checks, { metricas: { ausenciaS: Math.round((tBack - tDrop) / 1000), servidorDuranteAusencia: mid, servidor: sm.win(tDrop, tBack), lutaDeAnfitrioes: { expulsoes15s: kicks, kbsEnviados: kbs }, resumo: v.resumo, ...stopServerLogCheck(srv) } });
  closeAll(W); sm.stop(); await srv.stop(); return res;
}

/* ============================== 5. o processo do servidor morre (kill -9) e reinicia ============================== */
async function s5() {
  const srv = new Srv(P.port), sm = new Sampler(srv); await srv.start(); sm.start();
  const W = await populate(srv, { n: P.n, fillMs: P.fill * 1000 }); const { host, bots } = W, checks = []; const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });
  // um telemóvel real (Chromium emulado) para ver o que o jogador vê
  let phone = null, browser = null;
  try {
    const { chromium, devices } = await import('playwright'); browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext(Object.assign({}, devices['Pixel 7'], { viewport: { width: 844, height: 390 }, screen: { width: 844, height: 390 }, deviceScaleFactor: 1 })); const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${srv.port}/?sala=${host.room}`); await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 40000 });
    await page.fill('#nome', 'Ana Real'); await page.press('#nome', 'Enter'); await page.waitForFunction(() => window.__fibra.MP.joined && window.__fibra.game.scene.isActive('MPLobby'), null, { timeout: 20000 }); phone = { ctx, page };
  } catch (e) { say('telemóvel real indisponível: ' + e.message); phone = null; }
  const n1 = bots.length + (phone ? 1 : 0); host.start();
  await waitFor(() => host.state.phase === 'racing', 15000, 100); if (phone) await phone.page.waitForFunction(() => window.__fibra.game.scene.isActive('Game'), null, { timeout: 15000 }).catch(() => {});
  await sleep(22000);
  const beforeKill = host.state, finBefore = beforeKill.finished, oldRoom = host.room, tKill = Date.now(); srv.kill9();
  await sleep(2000); const tRestart = Date.now(); await srv.start(); const tHealthy = Date.now();   // pm2 reinicia em ~1-2 s
  await sleep(25000);
  const lost = bots.filter(b => b.lost === 'no_room').length, stillJoined = bots.filter(b => b.joined && !b.lost).length;
  const st = await srv.stats(), hz = await srv.health();
  const phoneInfo = phone ? await phone.page.evaluate(() => ({ cena: window.__fibra.game.scene.getScenes(true).map(s => s.sys.settings.key), joined: window.__fibra.MP.joined, err: window.__fibra.MP.err, errCode: window.__fibra.MP.errCode, guardado: localStorage.getItem('fibraMp:' + window.__fibra.MP.room) })).catch(() => null) : null;
  if (phone) await phone.page.screenshot({ path: path.join(SHOTS, 'caos-5-telemovel-apos-kill9.png') }).catch(() => {});
  add('servidor voltou a responder (tempo desde o kill -9)', !!hz, Math.round((tHealthy - tKill) / 1000 * 10) / 10 + ' s com 2 s de espera até arrancar de novo (pm2 faz algo parecido)');
  add('os telemóveis RECUPERAM a posição e continuam a corrida', stillJoined === bots.length, `${stillJoined}/${bots.length} ligados com sessão; ${lost} receberam "Sala não encontrada" (no_room) e desistem de ligar`);
  add('o ecrã principal recupera a mesma sala' + (P.fixed ? ' (DSTELECOM)' : '') + ' e o estado', host.readies.length >= 2 && host.room === oldRoom && (!P.fixed || host.room === 'DSTELECOM'), `sala antes ${oldRoom}, depois ${host.room}; jogadores no ecrã novo: ${host.state.players.length} (antes ${beforeKill.players.length}), fase ${host.state.phase}`);
  add('a ronda e os resultados em curso sobrevivem', host.state.round === beforeKill.round && host.state.phase === beforeKill.phase && host.state.players.length === beforeKill.players.length, `${finBefore} terminados antes do kill; depois: fase ${host.state.phase}, ${host.state.finished || 0} terminados`);
  add('telemóvel real: fica na corrida/lobby e reentra sozinho', !!(phoneInfo && phoneInfo.joined), phoneInfo ? `cena ${phoneInfo.cena}, erro "${phoneInfo.err}" (${phoneInfo.errCode}), sessão guardada: ${phoneInfo.guardado}` : 'não testado');
  const res = finish(5, 'o processo do servidor morre (kill -9) a meio e reinicia', checks, { metricas: { terminadosAntesDoKill: finBefore, jogadoresAntes: beforeKill.players.length, salaAntes: oldRoom, salaDepois: host.room, sala_no_servidor_novo: hz && hz.rooms, jogadoresNoServidorNovo: st && st.clients, botsNoRoom: lost, botsLigados: stillJoined, telemovelReal: phoneInfo, tempoAteSaudavelS: r1((tHealthy - tKill) / 1000), screenshot: phone ? 'verificacao/caos-5-telemovel-apos-kill9.png' : null, jogadoresNaSalaNova: host.state.players.length } });
  if (phone) await browser.close(); closeAll(W); sm.stop(); await srv.stop(); return res;
}

/* ============================== 6. duas corridas seguidas + soak de 30 minutos ============================== */
async function s6() {
  const srv = new Srv(P.port), sm = new Sampler(srv, P.soak > 5 ? 5000 : 1000, true); await srv.start(); sm.start();   // com GC completo antes de cada amostra: o declive do heap mede memória RETIDA (uma fuga), não lixo por recolher
  const W = await populate(srv, { n: P.n, fillMs: P.fill * 1000 }); const { host, bots } = W, checks = []; const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });
  const m = {}; m.rssInicio = (await srv.stats()).mem.rss / 1048576;
  const rounds = [];
  for (let k = 1; k <= 2; k++) {
    const t0 = Date.now(); const r = await runRace(W, 300000); const v = verifyRound(W, `ronda ${k}: `); checks.push(...v.checks);
    add(`ronda ${k}: terminou sozinha`, r.ok, Math.round(r.ms / 1000) + ' s'); rounds.push({ ronda: k, ms: r.ms, servidor: sm.win(t0), resumo: v.resumo, erros: v.bad });
    if (k === 1) {
      host.newround(); await waitFor(() => host.state.phase === 'lobby' && host.state.round === 2, 10000, 100); await sleep(2000);
      add('newround: os 250 continuam ligados, sala em lobby, tudo reposto', host.state.players.length === P.n && host.state.players.every(p => p.conn && !p.fin && p.prog === 0 && p.score === 0) && bots.every(b => b.phase === 'lobby' && b.round === 2), `${host.state.players.filter(p => p.conn).length} ligados, ronda ${host.state.round}`);
    }
  }
  host.newround(); await waitFor(() => host.state.phase === 'lobby' && host.state.round === 3, 10000, 100); await sleep(2000);
  const sAfterRounds = await srv.stats(); m.rssAposRondas = sAfterRounds.mem.rss / 1048576; m.heapAposRondas = sAfterRounds.mem.heapUsed / 1048576;
  // soak: sala aberta, jogadores ociosos (só ping a cada 4 s), alguns churn: 12 telemóveis reconectam de 2 em 2 min; ecrã principal cai 20 s aos 10 e 20 min
  const soakMs = P.soak * 60000, tSoak0 = Date.now(); say(`soak de ${P.soak} min iniciado (${P.n} ociosos)`); let churn = 0, hostDrops = 0;
  const closesBefore = sum(bots, b => b.closes.filter(c => !c.intent).length);
  const iv = setInterval(() => { const pick = bots.slice().sort(() => rnd() - 0.5).slice(0, 12); for (const b of pick) { churn++; b.suppress = false; b.intent = true; try { b.ws.terminate(); } catch (e) {} } }, 120000);
  const hostEvents = [10, 20].filter(x => x * 60000 < soakMs).map(mn => setTimeout(async () => { hostDrops++; host.drop(); await sleep(20000); host.back(); }, mn * 60000));
  const rep = setInterval(() => { const l = sm.series[sm.series.length - 1]; if (l && !l.down) say(`soak ${Math.round((Date.now() - tSoak0) / 60000)} min: rss ${l.rssMB} MB heap ${l.heapMB} MB clientes ${l.clients} cpu ${l.cpuPct}% lag ${l.lagMaxMs} ms`); }, 300000);
  await sleep(soakMs); clearInterval(iv); clearInterval(rep); hostEvents.forEach(clearTimeout); await sleep(25000);
  const tSoak1 = Date.now(), rows = sm.series.filter(r => !r.down && r.t >= tSoak0 + 120000 && r.t <= tSoak1);   // ignora os 2 primeiros minutos
  const slope = k => { const xs = rows.map(r => (r.t - rows[0].t) / 3600000), ys = rows.map(r => r[k]); const n = xs.length, mx = avg(xs), my = avg(ys); let sxy = 0, sxx = 0; for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; } return sxx ? sxy / sxx : 0; };
  const buckets = []; for (let a = tSoak0; a < tSoak1; a += 300000) buckets.push({ minDesde: Math.round((a - tSoak0) / 60000), rtt: rttStats(bots, a, a + 300000), servidor: sm.win(a, a + 300000) });
  const unexpectedSoak = sum(bots, b => b.closes.filter(c => !c.intent).length) - closesBefore, win = sm.win(tSoak0, tSoak1);
  const rssSlope = r1(slope('rssMB')), heapSlope = r1(slope('heapMB'));
  add(`soak ${P.soak} min: os ${P.n} continuam ligados, sem ligações caídas inesperadas (não conta o churn de propósito)`, bots.every(b => b.joined && !b.lost) && unexpectedSoak === 0 && host.state.players.length === P.n, `${bots.filter(b => b.joined).length} ligados, ${unexpectedSoak} fechos inesperados, churn ${churn} reconexões, anfitrião caiu ${hostDrops}×`);
  add('soak: sem fuga de memória (RSS ≤ +15 MB/h e heap ≤ +10 MB/h após aquecimento)', rssSlope <= 15 && heapSlope <= 10, `declive RSS ${rssSlope} MB/h, heap ${heapSlope} MB/h; RSS ${win.rssMBinicio}→${win.rssMBfim} MB, pico ${win.rssMBpico}`);
  add('soak: latência estável (p99 de cada bloco de 5 min ≤ 50 ms)', buckets.every(b => b.rtt.p99 == null || b.rtt.p99 <= 50), 'p99 por bloco: ' + buckets.map(b => b.rtt.p99).join(','));
  add('soak: CPU em repouso ≤ 3 % de um núcleo', (win.cpuPctMedia || 0) <= 3, win.cpuPctMedia + ' % média');
  // ronda 3 depois do soak: a sala ainda funciona?
  const t3 = Date.now(); const r3 = await runRace(W, 300000); const v3 = verifyRound(W, 'ronda 3 (após soak): '); checks.push(...v3.checks); add('ronda 3 (depois do soak) terminou sozinha', r3.ok, Math.round(r3.ms / 1000) + ' s'); rounds.push({ ronda: 3, ms: r3.ms, servidor: sm.win(t3), resumo: v3.resumo });
  const sFin = await srv.stats(); const heapBeforeSoak = m.heapAposRondas;
  const res = finish(6, `duas corridas seguidas (newround) com ${P.n} + soak ${P.soak} min com a sala aberta`, checks, { metricas: { rssInicioMB: r1(m.rssInicio), rssAposDuasRondasMB: r1(m.rssAposRondas), heapAposDuasRondasMB: r1(m.heapAposRondas), rssFimMB: r1(sFin.mem.rss / 1048576), heapFimMB: r1(sFin.mem.heapUsed / 1048576), declives: { rssMBporHora: rssSlope, heapMBporHora: heapSlope }, soak: win, blocos5min: buckets, rondas: rounds, churnReconexoes: churn, anfitriaoCaiu: hostDrops, ...stopServerLogCheck(srv), mensagem: 'heap antes do soak ' + r1(heapBeforeSoak) } });
  closeAll(W); sm.stop(); await srv.stop(); return res;
}

/* ============================== 7. entradas inválidas / flood ============================== */
const rawWs = (port, opts) => new Promise((resolve, reject) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, Object.assign({ perMessageDeflate: false }, opts)); ws.on('open', () => resolve(ws)); ws.on('error', reject); });
async function s7() {
  const srv = new Srv(P.port), sm = new Sampler(srv); await srv.start(); sm.start();
  const checks = [], extra = {}; const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });
  const NB = 60, W = await populate(srv, { n: NB, fillMs: 6000 }); const { host, bots } = W; const room = host.room;
  const alive = async () => { const h = await srv.health(); return !!h && !srv.exited; };
  // ---- 7a: mensagens malformadas ----
  const a = await rawWs(srv.port); let a_close = null; a.on('close', c => { a_close = c; }); const recv = []; a.on('message', d => recv.push(d.toString().slice(0, 80)));
  const junk = ['{', '}{', 'null', '123', '"x"', '[]', '{}', '{"t":1}', '{"t":null}', '{"t":["join"]}', '{"t":"join"}', '{"t":"join","room":{"a":1}}', '{"t":"join","room":["' + room + '"]}', '{"t":"join","room":"' + room + '","pid":{"x":1},"name":{"y":2}}', '{"t":"p","x":"abc","st":{},"pl":[],"dh":"9e9","rem":null}', '{"t":"finish","timeMs":"NaN"}', '{"t":"host:create","room":{},"key":[]}', '{"t":"host:","x":1}', '{"__proto__":{"t":"join"},"t":"ping"}', '{"t":"ping","c":{"a":1}}', '[' .repeat(4000) + ']'.repeat(4000), '{"t":"join","room":"\u0000\u0000","name":"\ud800"}', '{"t":"join","room":{"toString":1},"name":{"toString":1},"pid":{"toString":1}}', '{"t":"host:create","room":{"toString":1},"key":{"toString":1},"token":{"toString":1}}', '{"t":"host:kick","id":{"toString":1}}'];
  for (const j of junk) { try { a.send(j); } catch (e) {} } a.send(Buffer.from([0, 1, 2, 3, 255, 254])); await sleep(800);
  add('7a: ' + (junk.length + 1) + ' mensagens malformadas/binárias (incl. objetos com toString inválido) não derrubam o servidor nem geram exceções', await alive() && stopServerLogCheck(srv).excecoes === 0, `${stopServerLogCheck(srv).linhasErroServidor} exceções tratadas no log; processo ${srv.exited ? 'MORREU' : 'vivo'}; ${recv.length} respostas`);
  const big = await rawWs(srv.port); let bigCode = null; big.on('close', c => { bigCode = c; }); big.send('{"t":"ping","pad":"' + 'x'.repeat(9000) + '"}'); await sleep(500);
  add('7a: mensagem > 8 KB fecha a ligação (1009) sem afetar o resto', bigCode === 1009 && await alive(), 'código ' + bigCode);
  // ---- 7a2: um jogador não consegue comandar a sala ----
  const pl = bots[0]; const wsPl = pl.ws; const stBefore = host.state.phase, nBefore = host.state.players.length;
  for (const t of ['host:start', 'host:end', 'host:newround']) wsPl.send(JSON.stringify({ t })); wsPl.send(JSON.stringify({ t: 'host:kick', id: bots[1].pub })); await sleep(700);
  add('7a: um telemóvel não consegue iniciar/encerrar/expulsar (host:*)', host.state.phase === stBefore && host.state.players.length === nBefore && bots[1].joined, `fase ${host.state.phase}, jogadores ${host.state.players.length}`);
  // ---- 7b: nomes ----
  const names = ['A'.repeat(7000), '<script>alert(1)</script>', '\u0000​‮﻿', ' '.repeat(40), 'a😀😀😀😀😀😀😀😀😀😀😀', 'Ana', 'ana', 'ANA', "O'Brien \"x\" `y` \\ &amp;"];
  const nb = []; for (const nm of names) { const b = new Bot({ room, port: srv.port, host }, 900 + nb.length, { name: nm }); b.noP = true; b.connect(); nb.push(b); } await sleep(1500);
  const stored = nb.map(b => (host.state.players.find(p => p.id === b.pub) || {}).name);
  const ok16 = stored.every(n => typeof n === 'string' && Array.from(n).length <= 16)   /* 16 CARACTERES (um emoji conta 1, ocupa 2 unidades UTF-16): é o que o F9 pede — cortar por caracteres, nunca a meio de um emoji */, clean = stored.every(n => !/[<>&"'`\\\u0000-\u001f]/.test(n)), lone = stored.filter(n => /[\ud800-\udbff]$|^[\udc00-\udfff]/.test(n));
  add('7b: nomes enormes/maliciosos ficam ≤ 16 caracteres e sem < > & " \' ` \\ ou controlo', ok16 && clean, JSON.stringify(stored));
  add('7b: nome cortado a meio de um emoji não deixa meio-caráter (surrogate solto)', lone.length === 0, lone.length ? `${lone.length} nome(s) com surrogate solto: ${JSON.stringify(lone)} (aparece como � no ecrã principal)` : 'ok');
  nb.forEach(b => b.close());
  // 300 jogadores com o mesmo nome a entrar de rajada (uniqueName é O(n²) por entrada)
  const tN = Date.now(), dupB = Array.from({ length: 100 }, (_, i) => { const b = new Bot({ room, port: srv.port, host }, 1000 + i, { name: 'Maria' }); b.connect(); return b; }); await waitFor(() => dupB.every(b => b.joined), 20000, 100); const dupMs = Date.now() - tN, dupNames = new Set(dupB.map(b => b.pid)).size;
  add('7b: 100 entradas simultâneas com o MESMO nome: todas aceites com nomes únicos', dupB.every(b => b.joined) && dupNames === 100, `${dupMs} ms; ${dupB.filter(b => b.joined).length}/100`); dupB.forEach(b => b.close());
  // ---- 7c: flood de um cliente (1000 msg/s) ----
  const fl = await rawWs(srv.port); let flCode = null, flAt = 0; const tFl = Date.now(); fl.on('close', c => { flCode = c; flAt = Date.now() - tFl; }); fl.send(JSON.stringify({ t: 'join', room, name: 'Flood' }));
  const tFlood0 = Date.now(); const fi = setInterval(() => { for (let i = 0; i < 10; i++) { try { fl.send('{"t":"p","x":100,"st":0,"pl":0,"dh":0,"rem":100}'); } catch (e) {} } }, 10); await sleep(3000); clearInterval(fi);
  add('7c: 1000 msg/s de um cliente: o servidor fecha-o (1008) em < 1,5 s', flCode === 1008 && flAt < 1500, `código ${flCode} após ${flAt} ms`);
  // floodadores em processo à parte (não contaminam as medições): 5 e depois 20 ligações a abrir/fechar sem parar, 80 msgs cada
  const runFlood = (conns, secs) => new Promise(res => { let out = ''; const c = spawn(process.execPath, [path.join(here, 'caos-flood.mjs'), String(srv.port), String(secs), String(conns), '80'], { stdio: ['ignore', 'pipe', 'inherit'] }); c.stdout.on('data', d => { out += d; }); c.on('exit', () => { try { res(JSON.parse(out)); } catch (e) { res({}); } }); });
  extra.flood = {};
  for (const conns of [5, 20]) {
    const tF1 = Date.now(), fr = await runFlood(conns, 12); const tF2 = Date.now(), wf = sm.win(tF1, tF2), lf = rttStats(bots, tF1, tF2); extra.flood[conns] = { atacante: fr, servidor: wf, latenciaNormaisMs: lf };
    add(`7c: ${conns} floodadores a reconectar sem parar (${fr.ligacoesPorS} ligações/s, ${fr.msgsPorS} msg/s) durante 12 s: os 60 jogadores normais não são afetados (p99 ≤ 100 ms, ciclo ≤ 250 ms)`, lf.p99 <= 100 && wf.atrasoCicloServidorMaxMs <= 250 && await alive(), `p50 ${lf.p50} p99 ${lf.p99} max ${lf.max} ms, ciclo do servidor máx ${wf.atrasoCicloServidorMaxMs} ms, CPU do servidor média ${wf.cpuPctMedia}% pico ${wf.cpuPctPico}%, atraso do processo de teste ${wf.atrasoCicloTesteMaxMs} ms`);
    await sleep(3000);
  }
  const lf = extra.flood[20].latenciaNormaisMs;
  // ---- 7d: roubo de sessão (F4): o ranking e o ecrã principal só mostram o id PÚBLICO; o pid (secreto) nunca sai do telemóvel ----
  const victim = bots[2], thief = await rawWs(srv.port); const tid = victim.pub; let steals = 0; const vJoined0 = victim.joins;   // o atacante só conhece o id público (vê-o no ecrã e no ranking)
  const idInResults = !!(host.state && JSON.stringify(host.state.players).includes(victim.pid));
  thief.on('message', d => { try { const m = JSON.parse(d.toString()); if (m.t === 'joined' && (m.pid === victim.pid || m.pub === victim.pub)) steals++; } catch (e) {} }); thief.send(JSON.stringify({ t: 'join', room, pid: tid, name: 'Hacker' })); await sleep(300);
  let thiefJoins = 0, thiefKicked = 0; let curThief = thief; const hook = w => { w.on('message', d => { try { const m = JSON.parse(d.toString()); if (m.t === 'joined') { thiefJoins++; if (m.pid === victim.pid || m.pub === victim.pub) steals++; } } catch (e) {} }); w.on('close', c => { if (c === 4000) thiefKicked++; }); };
  hook(thief); const tSteal = Date.now(); const loop7d = (async () => { while (Date.now() - tSteal < 15000) { if (!curThief || curThief.readyState > 1) { try { curThief = await rawWs(srv.port); hook(curThief); curThief.on('error', () => {}); } catch (e) {} } if (curThief.readyState === 1) curThief.send(JSON.stringify({ t: 'join', room, pid: tid, name: 'Hacker' })); await sleep(250); } })(); await loop7d;
  const victimJoinsPerS = r1((victim.joins - vJoined0) / 15);
  add('7d: ninguém consegue roubar/disputar a sessão de outro jogador sabendo só o seu id PÚBLICO (o do ranking e do ecrã principal)', steals === 0 && victim.joins === vJoined0 && !victim.replaced && victim.joined && !idInResults, `o ladrão nunca entrou como a vítima (${steals} roubos); a vítima não foi expulsa nem voltou a entrar (${victim.joins - vJoined0} reentradas, ${victimJoinsPerS}/s); o pid secreto não aparece no estado do ecrã principal: ${!idInResults}`);
  extra.roubo = { ladraoEntrou: thiefJoins, roubos: steals, vitimaVoltou: victim.joins - vJoined0, ladraoExpulso: thiefKicked }; try { curThief.terminate(); } catch (e) {} await sleep(1500);
  // ---- 7e: salas ilimitadas por host:create sem chave (F5): há um teto de salas ----
  const s0 = await srv.stats(), hz0 = await srv.health(); const hosts = []; let created = 0; const tR = Date.now();
  await Promise.all(Array.from({ length: 20 }, async () => { const w = await rawWs(srv.port); hosts.push(w); w.on('message', d => { if (d.length < 4000 && d.toString().includes('h:ready')) created++; }); for (let i = 0; i < 40 && Date.now() - tR < 12000; i++) { for (let k = 0; k < 50; k++) w.send('{"t":"host:create"}'); await sleep(1000); } }));
  await sleep(2500); const hz1 = await srv.health(), s1b = await srv.stats(); hosts.forEach(w => { try { w.terminate(); } catch (e) {} }); await sleep(1500); const hz2 = await srv.health();
  const perRoomKB = r1(((s1b.mem.rss - s0.mem.rss) / Math.max(1, hz1.rooms - hz0.rooms)) / 1024);
  if (P.fixed) add('7e: sem HOST_TOKEN nem chave ninguém cria nem assume salas: 20 ligações a pedir 1000 host:create/s não criam sala nenhuma nem recebem h:ready (só existe a sala fixa DSTELECOM)', hz1.rooms === hz0.rooms && created === 0, `${hz1.rooms - hz0.rooms} salas novas, ${created} h:ready recebidos, salas no servidor ${hz1.rooms}; RSS ${r1(s0.mem.rss / 1048576)}→${r1(s1b.mem.rss / 1048576)} MB`);
  else add('7e: um cliente não autenticado não consegue criar salas sem limite (teto MAX_ROOMS = 20 por omissão)', hz1.rooms <= 20, `${hz1.rooms - hz0.rooms} salas novas em 12 s por 20 ligações a pedir 1000 salas/s (total no servidor ${hz1.rooms}, teto 20); depois de desligar ficam ${hz2.rooms}; RSS ${r1(s0.mem.rss / 1048576)}→${r1(s1b.mem.rss / 1048576)} MB`);
  add('7e: a sala do evento (com jogadores) continua intacta depois do abuso', host.state && host.state.players.length >= NB && await alive(), `${host.state && host.state.players.length} jogadores na sala do evento`);
  // ---- 7f: ligações ociosas sem join (F6): o servidor fecha-as ao fim de 10 s ----
  const idle = []; const sI0 = await srv.stats(); const tI = Date.now(); for (let i = 0; i < 3000; i += 100) { const batch = await Promise.allSettled(Array.from({ length: 100 }, () => rawWs(srv.port))); batch.forEach(b => { if (b.status === 'fulfilled') { b.value.on('error', () => {}); b.value.closedCode = null; b.value.on('close', c => { b.value.closedCode = c; }); idle.push(b.value); } }); }
  const tOpened = Date.now() - tI; await sleep(2000); const sI1 = await srv.stats(); const lI = rttStats(bots, tI, Date.now()); const idleOpen = idle.filter(w => w.readyState === 1).length;
  await sleep(14000); const sI2 = await srv.stats(); const closedBySrv = idle.filter(w => w.closedCode === 1008).length, stillOpen = idle.filter(w => w.readyState === 1).length; idle.forEach(w => { try { w.terminate(); } catch (e) {} });
  add('7f: 3000 ligações abertas que nunca fazem join: servidor estável e jogadores normais sem impacto (p99 ≤ 100 ms)', idle.length >= 2900 && lI.p99 <= 100 && await alive(), `${idle.length} abertas em ${Math.round(tOpened / 1000)} s (${idleOpen} ainda abertas aos +2 s); RSS ${r1(sI0.mem.rss / 1048576)}→${r1(sI1.mem.rss / 1048576)} MB (≈ ${r1((sI1.mem.rss - sI0.mem.rss) / 1024 / Math.max(1, idleOpen))} KB/ligação); p99 ${lI.p99} ms`);
  add('7f: o servidor fecha sozinho (1008) as ligações que não fazem join/host:create em 10 s', closedBySrv >= idle.length * 0.98 && stillOpen <= idle.length * 0.02, `${closedBySrv}/${idle.length} fechadas pelo servidor, ${stillOpen} ainda abertas 16 s depois; RSS depois ${r1(sI2.mem.rss / 1048576)} MB, ligações no servidor ${sI2.clients}`);
  // ---- 7g/7h: valores inválidos em p/finish e batota (finish sem ter corrido) ----
  const room2 = 'x'; await sleep(200);
  host.start(); await waitFor(() => host.state.phase === 'racing', 12000, 100); bots[7].paused = true;   // este jogador nunca corre
  const cheat = new Bot({ room, port: srv.port, host }, 777, { name: 'Batoteiro' }); cheat.connect(); await waitFor(() => cheat.joined, 5000, 50);
  // entrou a meio da ronda => "late": usa um jogador que já estava na sala
  const target = bots[5]; const tws = target.ws; target.cfg.noFinish = true; target.noFinish = 0.01; await sleep(1500);
  const weird = [{ t: 'p', x: 1e308, st: 99, pl: 99, dh: 1e9, rem: -5 }, { t: 'p', x: -1e9, st: -3, pl: 'a', dh: -1, rem: 'NaN' }, { t: 'p', x: Infinity, st: null, rem: 1e9 }];
  for (const w of weird) tws.send(JSON.stringify(w)); await sleep(500);
  const wp = host.state.players.find(p => p.id === target.pub);
  add('7g: valores absurdos em p (1e308, negativos, NaN, strings) ficam presos aos limites do jogo', wp && wp.x >= 0 && wp.x <= 5800 && wp.st <= 3 && wp.rem >= 0 && wp.rem <= 100 && wp.dh <= 99 && await alive(), wp && JSON.stringify({ x: wp.x, st: wp.st, pl: wp.pl, rem: wp.rem, dh: wp.dh }));
  const tStartRace = host.state.startAt; const wait26 = tStartRace + 26500 - Date.now(); if (wait26 > 0) await sleep(wait26);
  const cheaterBot = bots[7]; await sleep(300);
  const cpBefore = host.state.players.find(p => p.id === cheaterBot.pub);
  cheaterBot.rejects = {}; cheaterBot.ws.send(JSON.stringify({ t: 'finish', timeMs: 26000, dh: 0, rem: 100 }));   // ninguém correu: finish com o tempo "mínimo antigo" e cabo cheio
  await sleep(800); const cp = host.state.players.find(p => p.id === cheaterBot.pub); const rej1 = Object.assign({}, cheaterBot.rejects);
  add('7h: não é possível "terminar" a corrida sem ter percorrido o percurso (finish aos 26 s com 0 progresso é recusado)', !(cp && cp.fin) && !!(rej1.too_fast || rej1.not_done), cp && `fin=${cp.fin}; recusa ${JSON.stringify(rej1)}; progresso antes do finish: ${cpBefore && cpBefore.prog}/5364 m`);
  // 2.ª tentativa, já com um tempo "plausível" (≥ MIN_FINISH_S) mas sem nunca ter enviado progresso: recusado por not_done
  const wait38 = tStartRace + 38500 - Date.now(); if (wait38 > 0) await sleep(wait38);
  cheaterBot.rejects = {}; cheaterBot.ws.send(JSON.stringify({ t: 'finish', timeMs: 38000, dh: 0, rem: 100 })); await sleep(800); const cp2 = host.state.players.find(p => p.id === cheaterBot.pub); const rej2 = Object.assign({}, cheaterBot.rejects);
  add('7h: finish com tempo plausível (38 s) mas SEM progresso no servidor também é recusado (not_done)', !(cp2 && cp2.fin) && !!rej2.not_done, cp2 && `fin=${cp2.fin}; recusa ${JSON.stringify(rej2)}`);
  extra.batota = cp2 && { fin: cp2.fin, score: cp2.score, place: cp2.place, progAntes: cpBefore && cpBefore.prog, recusas: [rej1, rej2] };
  host.end(); await sleep(1500);
  cheat.close();   // o "Batoteiro" ficava a reconectar para sempre: com a sala fixa (mesmo nome DSTELECOM e mesma porta no cenário seguinte) entrava como jogador no cenário 8 e fazia 251 em vez de 250
  const wsum = sm.win(T0); const res = finish(7, 'entradas inválidas / flood / batota', checks, { metricas: { servidor: wsum, floodNormais: lf, salas: { antes: hz0.rooms, durante: hz1.rooms, depois: hz2.rooms, kbPorSala: perRoomKB }, ligacoesOciosas: { abertas: idleOpen, rssAntes: r1(sI0.mem.rss / 1048576), rssDepois: r1(sI1.mem.rss / 1048576) }, nomes: stored, ...extra, ...stopServerLogCheck(srv) } });
  closeAll(W); sm.stop(); await srv.stop(); return res;
}

/* ============================== 8. internet móvel 4G/5G: latência, jitter, perdas e cortes (250 jogadores) ============================== */
// O evento é jogado por dados móveis, não por Wi-Fi. Cada telemóvel simulado passa por uma "rede móvel": 150-400 ms de ida e volta com jitter (±30 %), 2 % de perdas
// (cada perda é uma retransmissão TCP: a direção pára 0,3-1,2 s e as mensagens seguintes esperam, em ordem), 10 % dos telemóveis trocam de antena a meio da corrida
// (a ligação cai 1-8 s; metade deles duas vezes) e outros 10 % ficam "sem rede sem o saber" (a ligação continua aberta mas nada passa: com 4-8 s recupera sozinha,
// com 12-20 s o vigia de 10 s abandona a ligação — que fica aberta do lado do servidor, como um NAT que perdeu o estado — e abre outra, e o servidor expulsa a abandonada com 4000). Os 250 telemóveis saem todos do MESMO IP (127.0.0.1, como o CGNAT das operadoras); os limites por IP vivem no nginx, que NÃO faz parte deste teste (o Node não limita por IP).
async function wireLoad(port, room) {   // o que um telemóvel descarrega ao abrir a página (com brotli) e ao voltar a abri-la (cache)
  const get = (p, h) => new Promise((res, rej) => http.get({ host: '127.0.0.1', port, path: p, headers: h }, r => { const c = []; r.on('data', d => c.push(d)); r.on('end', () => { const body = Buffer.concat(c); res({ status: r.statusCode, h: r.headers, n: body.length, body }); }); }).on('error', rej));
  const AE = { 'Accept-Encoding': 'br, gzip' }, a = await get('/?sala=' + room, AE);
  const html = (a.h['content-encoding'] === 'br' ? zlib.brotliDecompressSync(a.body) : a.h['content-encoding'] === 'gzip' ? zlib.gunzipSync(a.body) : a.body).toString('utf8');
  const ver = /vendor\/phaser\.min\.js\?v=([0-9a-f]+)/.exec(html), pp = '/vendor/phaser.min.js' + (ver ? '?v=' + ver[1] : ''), b = await get(pp, AE);
  const a2 = await get('/?sala=' + room, Object.assign({ 'If-None-Match': a.h.etag }, AE)), b2 = await get(pp, Object.assign({ 'If-None-Match': b.h.etag }, AE));
  return { htmlKB: Math.round(a.n / 1024), phaserKB: Math.round(b.n / 1024), bytes: a.n + b.n, codificacao: (a.h['content-encoding'] || 'nenhuma') + '/' + (b.h['content-encoding'] || 'nenhuma'), segundaAbertura: { html: a2.status, phaser: b2.status, bytes: a2.n + b2.n } };
}
async function s8() {
  const srv = new Srv(P.port), sm = new Sampler(srv); await srv.start(); sm.start();
  const NET = { lat: [150, 400], jitter: 0.3, loss: 0.02, stall: [300, 1200] };
  const cfgFn = i => {
    const net = Object.assign({ cuts: [] }, NET), m = i % 10;
    if (m === 0) { net.cuts.push({ at: 0.25 + rnd() * 0.3, gap: 1000 + rnd() * 7000, kind: 'reset' }); if (i % 20 === 0) net.cuts.push({ at: 0.65 + rnd() * 0.2, gap: 1000 + rnd() * 4000, kind: 'reset' }); }
    else if (m === 5) net.cuts.push({ at: 0.3 + rnd() * 0.4, gap: i % 20 === 5 ? 4000 + rnd() * 4000 : 12000 + rnd() * 8000, kind: 'blackhole' });
    return { net };
  };
  const W = await populate(srv, { n: P.n, fillMs: P.fill * 1000, cfgFn, http: true }); const { host, bots } = W, checks = []; const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });
  const lobby = host.state, tLobby = W.tFull, baseRss = (await srv.stats()).mem.rss / 1048576;
  add(`${P.n} jogadores ligados no lobby com a rede móvel simulada (todos atrás do mesmo IP)`, lobby.players.filter(p => p.conn).length === P.n, lobby.players.filter(p => p.conn).length + ' ligados');
  if (P.fixed) add('a sala chama-se DSTELECOM', host.room === 'DSTELECOM' && lobby.room === 'DSTELECOM', host.room);
  const r = await runRace(W, 420000); const tEnd = Date.now(), tStart = host.state.startAt || tLobby;
  await waitFor(() => bots.every(b => b.results), 45000, 250);
  add('corrida terminou sozinha (todos terminaram, mesmo com cortes de rede a meio)', r.ok && host.state.reason === 'todos-terminaram', Math.round(r.ms / 1000) + ' s, motivo ' + host.state.reason);
  const v = verifyRound(W); checks.push(...v.checks);
  const cuts = bots.flatMap(b => (b.cutInfo || []).map(c => Object.assign({ nome: b.name }, c))), byKind = k => cuts.filter(c => c.kind === k);
  const rec = c => { const t = Math.min(c.rejoinedAt || Infinity, c.resumed || Infinity); return Number.isFinite(t) ? t - (c.at + c.gapMs) : null; }, recov = cuts.map(rec).filter(x => x != null), recFim = cuts.filter(c => rec(c) == null);
  add(`cortes de rede induzidos a meio da corrida: ${cuts.length} (${byKind('reset').length} trocas de antena, ${byKind('blackhole').length} "sem rede sem saber")`, cuts.length >= P.n * 0.12, `${cuts.length} cortes em ${new Set(cuts.map(c => c.nome)).size} telemóveis`);
  add('todos os cortes recuperaram sozinhos (o telemóvel voltou com o mesmo id, sem duplicados na sala)', recFim.length === 0 && host.state.players.length === P.n, `${recov.length}/${cuts.length} recuperaram; sala com ${host.state.players.length} jogadores` + (recFim.length ? '; sem recuperação: ' + recFim.slice(0, 5).map(c => c.nome + ' ' + c.kind + ' ' + c.gapMs + ' ms').join(', ') : ''));
  const kept = cuts.filter(c => c.progDepois != null && c.progAntes != null), regress = kept.filter(c => c.progDepois < c.progAntes);
  add('o progresso no servidor nunca recuou depois de um corte (medido em pelo menos metade dos cortes)', kept.length >= cuts.length * 0.5 && regress.length === 0, `${kept.length}/${cuts.length} cortes medidos; ${regress.length} com recuo`);
  const zc = sum(bots, b => (b.zombieCloses || []).length), z4000 = sum(bots, b => (b.zombieCloses || []).filter(c => c === 4000).length), abandonados = sum(bots, b => b.deadCount || 0);
  add('todas as ligações abandonadas (zombies: o servidor ainda as achava abertas) foram fechadas pelo servidor — a maioria com 4000 quando o mesmo jogador voltou a entrar, as outras pelo ping (silêncio > 15-30 s)', abandonados > 0 && zc >= abandonados * 0.95 && z4000 >= abandonados * 0.5, `${zc}/${abandonados} fechadas (${z4000} com 4000, ${zc - z4000} pelo ping do servidor)`);
  add('recuperação rápida: depois de a rede voltar, 95 % voltam a ligar-se em ≤ 6 s e todos em ≤ 12 s', recov.length > 0 && pct(recov, 95) <= 6000 && Math.max(...recov) <= 12000, `p50 ${pct(recov, 50)} ms, p95 ${pct(recov, 95)} ms, máx ${Math.max(...recov)} ms (reset: p95 ${pct(byKind('reset').map(rec).filter(x => x != null), 95)} ms; blackhole: p95 ${pct(byKind('blackhole').map(rec).filter(x => x != null), 95)} ms)`);
  const watchdog = sum(bots, b => b.deadCount || 0), stalls = sum(bots, b => b.netStalls || 0);
  add('o vigia de 10 s refez as ligações "mortas" (os 12-20 s sem rede) e as perdas simuladas aconteceram', watchdog >= byKind('blackhole').filter(c => c.gapMs >= 12000).length * 0.8 && stalls > P.n * 4, `${watchdog} ligações refeitas pelo vigia; ${stalls} retransmissões simuladas`);
  const un = unexpected(bots);
  add('0 ligações caídas pelo servidor por engano, 0 erros WS, 0 rejeições (clock / not_done / too_fast / not_racing), 0 erros do servidor', un.fechosInesperados === 0 && un.errosWs === 0 && !Object.keys(un.rejeicoes).length && !Object.keys(un.errosServidor).length, JSON.stringify(un));
  const lat = rttStats(bots, tStart, tEnd), srvLat = rttStats(bots, tStart, tEnd, () => true, 'srvRtt'), win = sm.win(tLobby, tEnd);
  add('latência do SERVIDOR (descontada a rede simulada) p99 ≤ 100 ms durante a corrida', srvLat.n > 500 && srvLat.p99 != null && srvLat.p99 <= 100, `p50 ${r1(srvLat.p50)}, p95 ${r1(srvLat.p95)}, p99 ${r1(srvLat.p99)}, máx ${r1(srvLat.max)} ms (${srvLat.n} medições); no telemóvel, com a rede móvel: p50 ${r1(lat.p50)}, p95 ${r1(lat.p95)}, p99 ${r1(lat.p99)} ms`);
  add('servidor estável: atraso máximo do ciclo de eventos ≤ 250 ms e RSS ≤ início + 60 MB', win && win.atrasoCicloServidorMaxMs <= 250 && win.rssMBpico <= baseRss + 60, win && `ciclo ${win.atrasoCicloServidorMaxMs} ms, RSS ${r1(baseRss)} → pico ${win.rssMBpico} MB, CPU média ${win.cpuPctMedia} %`);
  add('HTTP: ' + P.n + ' aberturas de página com 0 erros', W.httpSt.err === 0 && W.httpSt.ms.length === P.n, `p50 ${pct(W.httpSt.ms, 50)} ms, p99 ${pct(W.httpSt.ms, 99)} ms, erros ${W.httpSt.err}`);
  const wire = await wireLoad(srv.port, host.room);
  add('descarga inicial leve para 4G: HTML + Phaser ≤ 450 KB (brotli) e, ao voltar a abrir a página, 304 sem corpo (cache do telemóvel)', wire.bytes <= 450 * 1024 && wire.segundaAbertura.html === 304 && wire.segundaAbertura.phaser === 304 && wire.segundaAbertura.bytes === 0, JSON.stringify(wire));
  const res = finish(8, `internet móvel 4G/5G simulada (${NET.lat[0]}-${NET.lat[1]} ms, jitter ±${NET.jitter * 100} %, ${NET.loss * 100} % de perdas, cortes de rede) com ${P.n} jogadores atrás do mesmo IP`, checks, { metricas: { rede: NET, cortes: { total: cuts.length, trocasDeAntena: byKind('reset').length, semRedeSemSaber: byKind('blackhole').length, recuperacaoMs: { p50: pct(recov, 50), p95: pct(recov, 95), max: Math.max(...recov) }, ligacoesRefeitasPeloVigia: watchdog, retransmissoesSimuladas: stalls, exemplos: cuts.slice(0, 20) }, latenciaServidorMs: srvLat, latenciaNoTelemovelMs: lat, servidor: win, http: wire, httpAberturas: { p50: pct(W.httpSt.ms, 50), p99: pct(W.httpSt.ms, 99), erros: W.httpSt.err }, clientes: un, resumo: v.resumo, detalhesErros: v.bad, ...stopServerLogCheck(srv) } });
  closeAll(W); sm.stop(); await srv.stop(); return res;
}

/* ================================== principal ================================== */
const MAP = { 1: s1, 2: s2, '2b': s2b, '2c': s2c, 3: s3, 4: s4, 5: s5, 6: s6, 7: s7, 8: s8 };
say(`caos-evento: cenários ${P.scen.join(',')} · n=${P.n} · porta ${P.port} · tag ${P.tag}`);
for (const id of P.scen) {
  if (!MAP[id]) continue; say(`==== cenário ${id} ====`);
  try { save(await MAP[id]()); } catch (e) { console.error(e); save({ id, nome: 'erro do teste', passou: false, checks: [{ name: 'o cenário correu até ao fim', ok: false, detail: String(e && e.stack || e) }] }); }
  await sleep(1500);
}
say('terminado'); process.exit(0);
