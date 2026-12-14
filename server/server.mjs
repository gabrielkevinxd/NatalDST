// Fibra para o Pai Natal — servidor do modo de grupo (corrida multijogador).
// Serve o jogo por HTTP e gere salas por WebSocket. As salas vivem em memória e são gravadas em ficheiro (DATA_DIR/rooms.json)
// para sobreviverem a um reinício (pm2, Docker, deploy a meio do evento).
//   node server\server.mjs                 (porta 3000)
//   PORT=8080 node server\server.mjs       (outra porta; também: --port 8080)
//   MAX_PLAYERS=400 node server\server.mjs   (jogadores por sala; por omissão 300; também: --max 400)
//   PUBLIC_URL=https://jogo.exemplo.pt     (alojamento na Internet: URL que vai no QR code)
//   FIXED_ROOM=DSTELECOM                   (sala única com nome fixo; por omissão DSTELECOM; FIXED_ROOM=off volta aos códigos aleatórios)
//   HOST_TOKEN=segredo                     (só quem abrir /host#t=segredo cria/assume a sala; obrigatório em produção com sala fixa)
//   AUTH_ENABLED=1 ...                      (login por código enviado ao email @dstelecom.pt; ver .env.example e DEPLOY.md)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import QRCode from 'qrcode';
import { createAuth } from './auth.mjs';

// carrega um ficheiro .env (server\.env ou o da pasta do jogo) sem dependências; as variáveis já definidas no ambiente têm prioridade
(function loadDotEnv() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const f of [path.join(here, '.env'), path.join(here, '..', '.env')]) {
    let txt; try { txt = fs.readFileSync(f, 'utf8'); } catch (e) { continue; }
    for (const line of txt.split(/\r?\n/)) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line); if (!m || line.trim().startsWith('#')) continue;
      let v = m[2]; if (/^(['"]).*\1$/.test(v)) v = v.slice(1, -1); else v = v.replace(/\s+#.*$/, '');
      if (process.env[m[1]] === undefined) process.env[m[1]] = v;
    }
  }
})();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');           // pasta do jogo (index.html, host.html, audio\voz)
const argOf = k => process.argv.indexOf(k) > -1 ? process.argv[process.argv.indexOf(k) + 1] : null;
const argPort = argOf('--port');
const argMax = argOf('--max');
const envInt = (k, d) => { const v = parseInt(process.env[k], 10); return Number.isFinite(v) && v > 0 ? v : d; };
const envBool = (k, d) => { const v = process.env[k]; if (v == null || String(v).trim() === '') return d; return !/^(0|false|no|nao|não|off)$/i.test(String(v).trim()); };
// texto vindo da rede: só strings e números contam (um objeto como {"toString":1} faria String() lançar uma exceção por mensagem)
const str = v => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
// código de sala "normalizado": maiúsculas, sem acentos, espaços nem hífenes (quem escreve "dstelecom", "DS-Telecom" ou " DSTELECOM " entra na mesma sala)
const normRoom = v => str(v).slice(0, 64).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 24);
const ROOM_RE = /^[A-Z0-9]{4,16}$/;
const TOKEN_RE = /^[A-Za-z0-9._~-]{12,}$/;                  // HOST_TOKEN: vai num endereço (/host#t=…), por isso só caracteres que não precisam de escape
// Sala FIXA do evento: em vez de um código aleatório de 4 letras, a sala chama-se sempre FIXED_ROOM (por omissão DSTELECOM) e o QR/link é <PUBLIC_URL>/?sala=DSTELECOM.
// FIXED_ROOM=off (ou vazio) volta aos códigos aleatórios.
function fixedRoomCfg() {
  const raw = process.env.FIXED_ROOM;
  if (raw === undefined) return 'DSTELECOM';
  const v = String(raw).trim();
  if (v === '') return 'DSTELECOM';                         // vazio = valor por omissão (como o resto do .env); só "off"/"none"/… desligam a sala fixa
  if (/^(0|off|false|no|nao|não|none|random|aleatoria|aleatória)$/i.test(v)) return '';
  const c = normRoom(v);
  if (ROOM_RE.test(c)) return c;
  console.error('FIXED_ROOM="' + v + '" não é válido (4 a 16 letras ou números, sem espaços): a usar DSTELECOM');
  return 'DSTELECOM';
}

const CFG = {
  port: envInt('PORT', parseInt(argPort, 10) || 3000),
  host: process.env.HOST || '0.0.0.0',
  publicUrl: (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, ''),
  maxPlayers: parseInt(argMax, 10) > 0 ? parseInt(argMax, 10) : envInt('MAX_PLAYERS', envInt('MAX_JOGADORES', 300)),   // por sala; também: --max 400
  countdownMs: envInt('COUNTDOWN_S', 5) * 1000,
  introMs: (() => { const v = parseInt(process.env.INTRO_S, 10); return (Number.isFinite(v) && v >= 0 ? Math.min(v, 60) : 20) * 1000; })(),    // tempo reservado à história (3 painéis + narração) nos telemóveis ANTES da contagem; 0 = sem história. Todos veem-na ao mesmo tempo, por isso ninguém parte à frente
  roundLimitMs: envInt('ROUND_LIMIT_S', 12 * 60) * 1000,   // tempo limite da corrida
  minFinishMs: envInt('MIN_FINISH_S', 35) * 1000,         // tempo mínimo plausível para terminar a fase (só a andar são ≈ 30,5 s a 175 px/s)
  goneAfterMs: envInt('GONE_AFTER_S', 150) * 1000,        // quem está desligado há mais tempo deixa de bloquear o fim da ronda (telemóvel bloqueado, corte de Wi-Fi)
  purgeAfterMs: envInt('PURGE_AFTER_S', 30 * 60) * 1000,  // só quem está desligado há mais tempo do que isto é apagado da sala ao começar/repetir a ronda
  finishGraceMs: envInt('FINISH_GRACE_S', 120) * 1000,    // depois do fim da ronda ainda se aceita o resultado de quem estava desligado nesse instante
  idleRoomMs: 3 * 60 * 60 * 1000,
  emptyRoomMs: envInt('EMPTY_ROOM_S', 10 * 60) * 1000,    // sala sem anfitrião nem jogadores é apagada ao fim deste tempo
  maxRooms: envInt('MAX_ROOMS', 20),                       // salas em simultâneo (impede encher a memória com salas vazias)
  hostToken: (process.env.HOST_TOKEN || '').trim(),        // exigido a quem cria/assume a sala (retomar uma sala também se faz só com a chave dela). Obrigatório em produção com sala fixa
  fixedRoom: fixedRoomCfg(),                               // nome da sala única do evento ('' = códigos aleatórios)
  joinTimeoutMs: envInt('JOIN_TIMEOUT_S', 10) * 1000,     // ligações que não fazem join/host:create neste tempo são fechadas
  pingMs: envInt('WS_PING_S', 15) * 1000,                  // ping do servidor (tem de ser bem menor que o proxy_read_timeout do nginx e os 100 s do Cloudflare)
  dataDir: path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data')),
  persist: envBool('PERSIST_ROOMS', true)
};

// Sala fixa na Internet (NODE_ENV=production, ou PUBLIC_URL https) sem um HOST_TOKEN válido = qualquer pessoa podia abrir /host antes do organizador e ficar com a sala DSTELECOM,
// ou o token não abria o /host#t=… (caracteres que o endereço estraga): não arranca (a falha aparece no deploy, não no dia do evento).
if ((process.env.NODE_ENV === 'production' || /^https:/i.test(CFG.publicUrl)) && CFG.fixedRoom && !TOKEN_RE.test(CFG.hostToken)) {
  console.error(`\nERRO: com a sala fixa ${CFG.fixedRoom} na Internet é obrigatório definir HOST_TOKEN (≥ 12 caracteres: letras, números e . _ ~ - ): é ele que impede que alguém de fora crie ou sequestre a sala` +
    `${CFG.hostToken ? ' (o que está definido é curto demais ou tem caracteres que o endereço /host#t=… estraga)' : ''}.\n` +
    `Gera um segredo e põe-no no .env:\n  node -e "console.log(require('crypto').randomBytes(18).toString('base64url'))"\n  HOST_TOKEN=<o segredo>\nO ecrã principal abre-se com  https://O_TEU_DOMINIO/host#t=<o segredo>\n`);
  process.exit(1);
}

/* ============ regras do jogo (iguais às de index.html: calcScore e LV) ============ */
const CAP = 100;                                          // metros de uma bobina cheia
const SCORE = { base: 5000, perSec: 10, perDeer: 150, perMeter: 25 };
function calcScore(timeMs, deerHits, remMeters) {
  const secs = Math.floor((timeMs || 0) / 1000);
  const time = Math.max(0, SCORE.base - SCORE.perSec * secs), deer = SCORE.perDeer * (deerHits || 0), cable = SCORE.perMeter * Math.max(0, Math.round(remMeters || 0));
  return { time, deer, cable, total: Math.max(0, time - deer + cable) };
}
const LV = { roe: 480, poles: [900, 1700, 2500, 3300, 4100], pdo: 4500, door: 5332, end: 5364 };
const WORLD_MAX = 5800;
// posição máxima que conta para a corrida, consoante a etapa (não vale passar um poste sem o fixar)
function gateX(st, pl) {
  if (st <= 0) return LV.roe;
  if (st === 1) return LV.poles[Math.min(pl, LV.poles.length - 1)];
  if (st === 2) return LV.pdo;
  if (st === 3) return LV.door;
  return LV.end;
}

/* ================================ rede local ================================ */
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const i of list || []) {
      if ((i.family !== 'IPv4' && i.family !== 4) || i.internal || i.address.startsWith('169.254.')) continue;
      const virtual = /vEthernet|VirtualBox|VMware|WSL|Hyper-V|Loopback|Bluetooth|docker|veth|tailscale|zerotier|vpn/i.test(name);
      const priv = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address);
      const score = (priv ? 10 : 0) - (virtual ? 20 : 0) + (/wi-?fi|wlan|wireless/i.test(name) ? 3 : 0) + (/^(ethernet|eth|en\d)/i.test(name) ? 2 : 0);
      out.push({ name, address: i.address, score });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}
const lan = lanAddresses();
const LAN_IP = process.env.LAN_IP || (lan[0] && lan[0].address) || '';
const BASE_URL = CFG.publicUrl || `http://${LAN_IP || 'localhost'}:${CFG.port}`;
const BASE_ORIGIN = (() => { try { return new URL(BASE_URL).host; } catch (e) { return ''; } })();

const auth = createAuth({ env: process.env, rootDir: ROOT, log: (...a) => console.log(new Date().toLocaleTimeString('pt-PT'), ...a), calcScore, minFinishMs: CFG.minFinishMs, publicUrl: CFG.publicUrl });

/* ================================== utilitários ================================== */
const NAME_MAX = 16;
const BAD_CHARS = /[<>&"'`\\\u{0}-\u{1f}\u{7f}-\u{9f}\u{200b}-\u{200f}\u{2028}-\u{202e}\u{2066}-\u{2069}\u{feff}]/gu;
const LONE_SURROGATES = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const SEG = (() => { try { return typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null; } catch (e) { return null; } })();
// corta em n caracteres VISÍVEIS: nunca a meio de um emoji (par de substituição) nem de um emoji com cor de pele/bandeira
function clip(s, n) {
  if (s.length <= n) return s;                                  // ≤ n unidades UTF-16 ⇒ ≤ n caracteres
  let out = '', len = 0;
  for (const g of (SEG ? Array.from(SEG.segment(s), x => x.segment) : Array.from(s))) { const l = Array.from(g).length; if (len + l > n) break; out += g; len += l; }
  return out;
}
const cleanName = v => clip(str(v).replace(LONE_SURROGATES, '').replace(BAD_CHARS, '').replace(/\s+/g, ' ').trim(), NAME_MAX).trim();
const clampInt = (v, lo, hi, d = lo) => { v = Math.round(Number(v)); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
const rid = n => crypto.randomBytes(n).toString('base64url').slice(0, n);
const safeEq = (a, b) => { const x = Buffer.from(str(a)), y = Buffer.from(str(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const ROOM_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ';              // sem vogais: nunca forma palavras
const now = () => Date.now();
const log = (...a) => console.log(new Date().toLocaleTimeString('pt-PT'), ...a);

/* ==================================== salas ==================================== */
const rooms = new Map();
const PALETTE = 12;                                         // número de cores de avatar
const SNAP_FILE = path.join(CFG.dataDir, 'rooms.json');

// Tira uma sala vazia e sem anfitrião há mais de minAge ms (limpeza de salas esquecidas ou criadas por abuso).
function pruneRooms(minAge = CFG.emptyRoomMs) {
  const t = now();
  for (const [code, r] of rooms) if (code !== CFG.fixedRoom && !r.hostWs && !r.players.size && t - r.lastActive > minAge) { rooms.delete(code); log('sala removida (vazia)', code); }   // a sala fixa nunca é apagada
}
// fixedCode: cria a sala fixa do evento (sem sorteio e sem o limite de salas); sem ele, código aleatório de 4 letras
function newRoom(fixedCode) {
  let code = fixedCode;
  if (!code) {
    if (rooms.size >= CFG.maxRooms) { pruneRooms(60 * 1000); if (rooms.size >= CFG.maxRooms) return null; }   // limite de salas: nunca cresce sem fim
    do { code = Array.from({ length: 4 }, () => ROOM_ALPHABET[crypto.randomInt(ROOM_ALPHABET.length)]).join(''); } while (rooms.has(code));
  }
  const r = { code, hostKey: rid(16), hostWs: null, players: new Map(), phase: 'lobby', round: 1, startAt: 0, limitAt: 0, results: null,
    finishCount: 0, joinSeq: 0, dirty: true, lastActive: now(), lastBroadcast: 0 };
  rooms.set(code, r); log('sala criada', code, '— recuperação do ecrã principal: ' + BASE_URL + '/host#r=' + code + '&k=' + r.hostKey); snapSoon(300); return r;
}
// "limpar a sala" (/host#t=…&nova=1, só com o HOST_TOKEN): tira os jogadores que NÃO estão ligados (sobras de um ensaio) e, se a ronda anterior já acabou, volta ao lobby.
// Nunca mexe em quem está ligado nem numa corrida em curso.
function freshRoom(r) {
  if (r.phase === 'countdown' || r.phase === 'racing') return false;
  let n = 0; for (const [id, p] of r.players) if (!p.ws) { r.players.delete(id); n++; }
  if (r.phase === 'ended') newRound(r); else { markRoster(r); r.dirty = true; }
  log('sala', r.code, 'limpa pelo anfitrião:', n, 'jogador(es) desligado(s) removido(s)'); snapSoon(100); return true;
}
// contadores para o teste de carga (STATS=1 expõe /api/stats); custo desprezável
const STATS = { inMsgs: 0, inBytes: 0, outMsgs: 0, outBytes: 0, lagMax: 0 };
const sendRaw = (ws, txt) => { if (ws && ws.readyState === 1) { try { ws.send(txt); STATS.outMsgs++; STATS.outBytes += txt.length; } catch (e) {} } };
const send = (ws, o) => { if (ws && ws.readyState === 1) sendRaw(ws, JSON.stringify(o)); };
const racers = r => [...r.players.values()].filter(p => !p.late);
const isGone = (p, t = now()) => !p.ws && p.goneSince && t - p.goneSince > CFG.goneAfterMs;                 // deixa de bloquear o fim da ronda
// lobby: quem está desligado há mais de GONE_AFTER_S deixa de aparecer e de contar (o lugar fica guardado até PURGE_AFTER_S e, se voltar, reaparece)
const lobbyList = (r, t = now()) => racers(r).filter(p => !isGone(p, t));
const isPurgeable = (p, t = now()) => !p.ws && p.goneSince && t - p.goneSince > CFG.purgeAfterMs;           // só estes são apagados da sala

function uniqueName(r, name, selfId) {
  const base = name || 'Anónimo'; let n = base, k = 2;
  const t0 = now(), taken = x => [...r.players.values()].some(p => p.id !== selfId && !isGone(p, t0) && p.name.toLowerCase() === x.toLowerCase());
  while (taken(n)) { const suf = ' (' + k++ + ')'; n = clip(base, NAME_MAX - suf.length) + suf; }
  return n;
}
// id público (aparece no ranking e no ecrã principal) ≠ id secreto de sessão (pid, só vai para o próprio telemóvel)
function uniquePub(r) { const used = new Set([...r.players.values()].map(p => p.pub)); let s; do { s = rid(8); } while (used.has(s)); return s; }
const findByPub = (r, pub) => { for (const p of r.players.values()) if (p.pub === pub) return p; return null; };

// classificação ao vivo: quem já chegou (por ordem de chegada), depois pelo progresso
function standings(r) {
  const list = racers(r);
  list.sort((a, b) => (b.fin - a.fin) || (a.fin && b.fin ? a.place - b.place : (b.prog - a.prog) || (b.st - a.st) || (a.order - b.order)));
  list.forEach((p, i) => { p.pos = i + 1; });
  return list;
}
// classificação final: por pontos (desempate pelo tempo); quem não terminou vem no fim
function finalRanking(r) {
  const list = racers(r);
  list.sort((a, b) => (b.fin - a.fin) || (a.fin && b.fin ? (b.score - a.score) || (a.timeMs - b.timeMs) || (a.place - b.place) : (b.prog - a.prog) || (a.order - b.order)));
  let pos = 0;
  return list.map(p => ({ id: p.pub, name: p.name, color: p.color, finished: p.fin, pos: p.fin ? ++pos : null, arrival: p.fin ? p.place : null,
    score: p.fin ? p.score : 0, timeMs: p.fin ? p.timeMs : null, deerHits: p.dh, rem: p.fin ? p.rem : null, prog: Math.round(p.prog) }));
}
const pubPlayer = p => ({ id: p.pub, name: p.name, color: p.color, x: Math.round(p.x), prog: Math.round(p.prog), st: p.st, pl: p.pl, pdo: p.pdo ? 1 : 0, dh: p.dh, rem: Math.round(p.rem),
  fin: p.fin, place: p.place || 0, score: p.fin ? p.score : 0, timeMs: p.fin ? p.timeMs : 0, conn: !!p.ws, late: !!p.late, pos: p.pos || 0 });

function hostState(r) {
  standings(r);
  const t0 = now(), list = [...r.players.values()].filter(p => r.phase !== 'lobby' || p.late || !isGone(p, t0)).sort((a, b) => a.order - b.order);
  const st = { t: 'h:state', now: now(), room: r.code, phase: r.phase, round: r.round, startAt: r.startAt, limitAt: r.limitAt, introMs: CFG.introMs, cdMs: CFG.countdownMs, max: CFG.maxPlayers,
    players: list.map(pubPlayer), total: r.phase === 'lobby' ? lobbyList(r, t0).length : racers(r).length, finished: racers(r).filter(p => p.fin).length };
  if (r.phase === 'ended' && r.results) { st.ranking = r.results.ranking; st.reason = r.results.reason; }
  return st;
}
function playerState(r, p) {
  const o = { t: 'state', now: now(), room: r.code, phase: r.phase, round: r.round, startAt: r.startAt, introMs: CFG.introMs, cdMs: CFG.countdownMs, late: !!p.late, me: { id: p.pub, name: p.name, fin: p.fin, place: p.place || 0, score: p.score, timeMs: p.timeMs, rem: p.rem, dh: p.dh }, players: racers(r).length };
  if (r.phase === 'racing' || r.phase === 'countdown') { standings(r); o.pos = p.pos || 0; }
  if (r.phase === 'ended' && r.results) { o.results = r.results.ranking; o.reason = r.results.reason; }   // o motivo (anfitriao, tempo-limite…) também chega a quem volta a ligar-se depois do fim: o telemóvel mostra "Jogo encerrado pelo anfitrião"
  if (r.phase === 'lobby') { const vis = lobbyList(r); o.names = vis.map(q => q.name).slice(0, 40); o.players = vis.length; }
  return o;
}
function toHost(r, o) { send(r.hostWs, o); }
function toPlayers(r, o) { const txt = JSON.stringify(o); for (const p of r.players.values()) sendRaw(p.ws, txt); }   // serializa uma só vez, não uma por jogador
// o ecrã principal não recebe estado novo enquanto não tiver despachado o anterior (TV em Wi-Fi saturado); no fim (ranking completo) no máximo 1 por segundo
function pushHost(r) {
  r.dirty = false; r.lastBroadcast = now();
  if (r.hostWs && r.hostWs.bufferedAmount > 512 * 1024) { r.dirty = true; return; }
  toHost(r, hostState(r));
}
const markHost = r => { r.dirty = true; };            // entradas/saídas em massa: o relógio de 250 ms junta tudo num só envio
const markRoster = r => { r.rosterDirty = true; };     // idem para a lista de nomes dos telemóveis (no máximo 2 por segundo)
function pushRoster(r) { // lobby: lista de nomes para os telemóveis
  if (r.phase !== 'lobby') return;
  const names = lobbyList(r).map(q => q.name);
  toPlayers(r, { t: 'roster', n: names.length, names: names.slice(0, 40) });
}

function resetPlayer(p) {
  Object.assign(p, { lastPos: -1, lastDone: -1, x: 0, prog: 0, st: 0, pl: 0, pdo: false, dh: 0, rem: CAP, fin: false, finishedAt: 0, place: 0, score: 0, timeMs: 0, pos: 0, late: false, parts: null, offDuring: false, missedEnd: false });
}
function addPlayer(r, name, ws) {
  const p = { id: rid(12), pub: uniquePub(r), email: ws && ws.user ? ws.user.email : '', name: uniqueName(r, cleanName(name) || 'Anónimo'), color: r.joinSeq % PALETTE, order: r.joinSeq++, ws, goneSince: ws ? 0 : now(), lastSeen: now() };
  resetPlayer(p); r.players.set(p.id, p); return p;
}

function startRound(r) {
  const t0 = now();
  for (const [id, p] of r.players) if (isGone(p, t0) || (!p.ws && p.late)) r.players.delete(id);   // quem está desligado há mais de GONE_AFTER_S não entra na ronda e liberta o nome (um ecrã bloqueado há menos tempo NÃO sai da sala)
  if (!racers(r).length) return false;
  for (const p of r.players.values()) resetPlayer(p);
  r.finishCount = 0; r.results = null; r.amendCount = 0; r.phase = 'countdown'; r.startAt = now() + CFG.introMs + CFG.countdownMs; r.limitAt = r.startAt + CFG.roundLimitMs;
  log('sala', r.code, 'ronda', r.round, 'a começar com', racers(r).length, 'jogadores');
  toPlayers(r, { t: 'countdown', now: now(), startAt: r.startAt, round: r.round, introMs: CFG.introMs, cdMs: CFG.countdownMs });
  pushHost(r); snapSoon(100); return true;
}
function endRound(r, reason) {
  if (r.phase !== 'racing' && r.phase !== 'countdown') return;
  r.phase = 'ended';
  for (const p of racers(r)) p.missedEnd = !p.fin;       // quem não tinha terminado nesta altura (desligado, ou com a ligação a morrer sem o servidor ter dado por isso): ainda se aceita o resultado durante a janela de graça se o tempo dele for anterior ao fim
  r.results = { ranking: finalRanking(r), reason, endedAt: now() };
  log('sala', r.code, 'ronda', r.round, 'terminada (' + reason + ')');
  if (auth.enabled) for (const p of racers(r)) if (p.fin && p.email) auth.recordScore(p.email, p.name, p.score, p.timeMs, 'grupo');   // ranking persistente
  toPlayers(r, { t: 'results', now: now(), round: r.round, reason, ranking: r.results.ranking });
  pushHost(r); snapSoon(100);
}
// resultado de quem estava desligado quando a ronda fechou chegou dentro da janela de graça: refaz o ranking e volta a enviá-lo (juntando vários num só envio).
// O ranking completo pesa ~55 KB × 300 telemóveis = 16 MB por envio: reenvia-se a todos no máximo 10× por ronda; depois disso só ao ecrã principal e a quem acabou de entrar no ranking.
function amendResults(r, p) {
  if (r.phase !== 'ended' || !r.results) return;
  r.results.ranking = finalRanking(r); r.dirty = true;
  (r.amendWho = r.amendWho || new Set()).add(p.id);
  if (r.amendT) return;
  r.amendT = setTimeout(() => {
    r.amendT = null; const who = r.amendWho; r.amendWho = null;
    if (r.phase !== 'ended' || !r.results) return;
    const msg = { t: 'results', now: now(), round: r.round, reason: r.results.reason, ranking: r.results.ranking };
    if ((r.amendCount = (r.amendCount || 0) + 1) <= 10) toPlayers(r, msg);
    else { const txt = JSON.stringify(msg); for (const id of who) { const q = r.players.get(id); if (q) sendRaw(q.ws, txt); } }
    pushHost(r);
  }, 2500);
  r.amendT.unref();
}
function newRound(r) {
  if (r.phase !== 'ended') return;
  const t0 = now();
  for (const [id, p] of r.players) if (isGone(p, t0)) r.players.delete(id);   // Nova ronda: os desligados há mais de GONE_AFTER_S saem da sala
  for (const p of r.players.values()) resetPlayer(p);
  r.round++; r.phase = 'lobby'; r.startAt = 0; r.results = null; r.finishCount = 0;
  toPlayers(r, { t: 'newround', now: now(), round: r.round });
  pushRoster(r); pushHost(r); snapSoon(100);
}

/* ============================ mensagens de jogadores ============================ */
function adopt(ws, r, p) { ws.meta = { role: 'player', room: r.code, pid: p.id }; clearTimeout(ws.joinT); }
function onJoin(ws, m) {
  if (ws.meta) return;                                        // esta ligação já está numa sala (ou é anfitriã): um join repetido não cria jogadores-fantasma
  const r = rooms.get(normRoom(m.room));                      // sem distinção de maiúsculas/acentos/hífenes: "dstelecom" = "DSTELECOM"
  if (!r) return send(ws, { t: 'error', code: 'no_room', msg: 'Sala não encontrada.' });
  if (auth.enabled && !ws.user) return send(ws, { t: 'error', code: 'auth', msg: 'Inicia sessão com o teu email para jogar.' });
  let p = m.pid && r.players.get(str(m.pid));
  if (p && auth.enabled && p.email !== ws.user.email) p = null;                      // um id de jogador só serve a quem o criou
  if (!p && auth.enabled) p = [...r.players.values()].find(q => q.email === ws.user.email);   // a mesma conta não joga duas vezes na mesma sala
  if (p) {                                                  // reconexão com o mesmo id
    if (p.ws && p.ws !== ws) { p.ws.meta = null; try { p.ws.close(4000, 'substituido'); } catch (e) {} }
    p.ws = ws; p.goneSince = 0;
    if (r.phase === 'racing' || r.phase === 'countdown') p.offDuring = true;   // voltou a meio da ronda: os `p` enviados enquanto estava fora podem ter-se perdido (não exigir progresso no fim)
    if (r.phase === 'lobby' && m.name) p.name = uniqueName(r, cleanName(m.name) || p.name, p.id);
  } else {
    if (r.players.size >= CFG.maxPlayers) {                 // sala cheia: no lobby, sacrifica o "fantasma" (desligado) mais antigo em vez de recusar uma pessoa real
      let g = null; if (r.phase === 'lobby') for (const q of r.players.values()) if (!q.ws && (!g || q.goneSince < g.goneSince)) g = q;
      if (g) { r.players.delete(g.id); log('sala', r.code, 'vaga libertada por', g.name, '(desligado)'); }
      else return send(ws, { t: 'error', code: 'full', msg: 'A sala está cheia (' + CFG.maxPlayers + ' jogadores).' });
    }
    p = addPlayer(r, m.name, ws);
    if (r.phase !== 'lobby') p.late = true;                  // chegou com a corrida em curso: entra na próxima ronda
    log('sala', r.code, '+', p.name, p.late ? '(a meio da ronda)' : '');
  }
  p.lastSeen = now(); adopt(ws, r, p);
  send(ws, Object.assign(playerState(r, p), { t: 'joined', pid: p.id, pub: p.pub }));
  r.lastActive = now(); markRoster(r); markHost(r); snapSoon();
}
function onProgress(r, p, m) {
  if (r.phase !== 'racing' || p.fin || p.late) return;
  const st = Math.max(p.st, clampInt(m.st, 0, 3)), pl = Math.max(p.pl, clampInt(m.pl, 0, LV.poles.length));
  p.st = st; p.pl = pl; p.pdo = !!m.pdo;
  p.x = Math.min(clampInt(m.x, 0, WORLD_MAX), gateX(st, pl));
  if (p.x > p.prog) p.prog = p.x;
  p.dh = Math.max(p.dh, clampInt(m.dh, 0, 99)); p.rem = clampInt(m.rem, 0, CAP);
  r.dirty = true; snapDirty = true;
}
function onFinish(r, p, m) {
  if (p.fin) return send(p.ws, ackMsg(r, p));
  if (p.late) return send(p.ws, { t: 'finish:reject', reason: 'not_racing' });
  const t = now();
  const lateOk = r.phase === 'ended' && r.results && p.missedEnd && t - r.results.endedAt <= CFG.finishGraceMs;   // não tinha terminado quando a ronda fechou (ex.: estava desligado)
  if (r.phase !== 'racing' && !lateOk) return send(p.ws, { t: 'finish:reject', reason: 'not_racing' });
  const timeMs = clampInt(m.timeMs, 0, 24 * 3600 * 1000), wall = (lateOk ? r.results.endedAt : t) - r.startAt;
  if (timeMs < CFG.minFinishMs) return send(p.ws, { t: 'finish:reject', reason: 'too_fast' });
  if (timeMs > wall + 3000) return send(p.ws, { t: 'finish:reject', reason: lateOk ? 'not_racing' : 'clock' });   // depois do fim, um tempo posterior ao fim é só "a corrida já tinha terminado"
  // não vale "terminar" sem ter corrido: o servidor tem de ter visto o jogador na etapa final, junto à casa (a menos que tenha estado desligado e os `p` se tenham perdido)
  if (!p.offDuring && (p.st < 3 || p.prog < LV.door - 400)) return send(p.ws, { t: 'finish:reject', reason: 'not_done' });   // 400 px ≈ 2,3 s de margem à velocidade máxima: nem um telemóvel muito lento é recusado
  p.dh = clampInt(m.dh, 0, 99); p.rem = clampInt(m.rem, 0, CAP); p.timeMs = timeMs;
  p.parts = calcScore(p.timeMs, p.dh, p.rem); p.score = p.parts.total;
  p.fin = true; p.finishedAt = t; p.place = ++r.finishCount; p.st = 4; p.x = LV.end; p.prog = LV.end; p.pdo = false; p.missedEnd = false;
  log('sala', r.code, p.name, 'terminou em', Math.round(timeMs / 1000) + 's,', p.score, 'pontos' + (lateOk ? ' (depois do fim da ronda, estava desligado)' : ''));
  send(p.ws, ackMsg(r, p)); r.dirty = true; snapSoon(150);
  if (lateOk) { if (auth.enabled && p.email) auth.recordScore(p.email, p.name, p.score, p.timeMs, 'grupo'); amendResults(r, p); }
  else checkEnd(r);
}
const ackMsg = (r, p) => ({ t: 'finish:ack', now: now(), place: p.place, of: racers(r).length, score: p.score, timeMs: p.timeMs, dh: p.dh, rem: p.rem, parts: p.parts });

function checkEnd(r) {
  if (r.phase !== 'racing') return;
  const t = now(), all = racers(r);
  if (!all.length) return endRound(r, 'todos-desligados');
  const live = all.filter(p => !isGone(p, t));
  if (live.length && live.every(p => p.fin)) return endRound(r, 'todos-terminaram');
  if (!live.length && !r.hostWs) return endRound(r, 'todos-desligados');   // com o anfitrião ligado a ronda espera (um corte de Wi-Fi não acaba a corrida): o limite de tempo e "Encerrar" continuam a valer
  if (t >= r.limitAt) endRound(r, 'tempo-limite');
}

/* ============================ mensagens do anfitrião ============================ */
function onHost(ws, m) {
  let r = ws.meta && ws.meta.role === 'host' ? rooms.get(ws.meta.room) : null;
  if (m.t === 'host:create') {
    if (ws.meta && ws.meta.role === 'player') return;                                                  // um telemóvel não vira anfitrião
    const fixed = CFG.fixedRoom, tokenOk = !CFG.hostToken || safeEq(m.token, CFG.hostToken);
    const old = fixed ? rooms.get(fixed) : (m.room && rooms.get(normRoom(m.room)));
    const keyOk = !!(old && typeof m.key === 'string' && safeEq(m.key, old.hostKey));
    if (ws.meta && ws.meta.role === 'host' && !(old && old === r && keyOk)) return send(ws, { t: 'error', code: 'already_host', msg: 'Esta ligação já tem uma sala.' });   // uma ligação = no máximo uma sala nova
    if (fixed) {
      // sala única e fixa (DSTELECOM): quem tem a chave dela ou o HOST_TOKEN assume-a (refresh, TV que reiniciou, outro PC, servidor que reiniciou); ninguém de fora cria nem sequestra
      if (!keyOk && !tokenOk) return send(ws, { t: 'error', code: 'host_token', msg: 'Este ecrã precisa do link do anfitrião (com o código de acesso).' });
      r = old || newRoom(fixed);
      if (m.fresh === true && CFG.hostToken && tokenOk) freshRoom(r);
    } else if (keyOk) r = old;                                                                          // retomar a sala (refresh, TV que reiniciou, servidor que reiniciou)
    else {
      if (!tokenOk) return send(ws, { t: 'error', code: 'host_token', msg: 'Este ecrã precisa do link do anfitrião (com o código de acesso).' });
      r = newRoom();
      if (!r) return send(ws, { t: 'error', code: 'rooms_full', msg: 'Limite de salas atingido (' + CFG.maxRooms + ').' });
    }
    if (r.hostWs && r.hostWs !== ws) { r.hostWs.meta = null; try { r.hostWs.close(4000, 'substituido'); } catch (e) {} }
    r.hostWs = ws; ws.meta = { role: 'host', room: r.code }; clearTimeout(ws.joinT); r.lastActive = now();
    const joinUrl = `${BASE_URL}/?sala=${r.code}`;
    send(ws, { t: 'h:ready', room: r.code, key: r.hostKey, joinUrl, qr: `/qr/${r.code}.svg`, base: BASE_URL, lan: !CFG.publicUrl, max: CFG.maxPlayers, countdownMs: CFG.countdownMs, introMs: CFG.introMs, fixed: !!CFG.fixedRoom });
    return pushHost(r);
  }
  if (!r) return send(ws, { t: 'error', code: 'no_host', msg: 'Ecrã principal sem sala.' });
  r.lastActive = now();
  if (m.t === 'host:start') { if (r.phase === 'lobby') { if (!startRound(r)) send(ws, { t: 'error', code: 'no_players', msg: 'Ainda não há jogadores na sala.' }); } }
  else if (m.t === 'host:end') endRound(r, 'anfitriao');
  else if (m.t === 'host:newround') newRound(r);
  else if (m.t === 'host:kick') {
    const p = findByPub(r, str(m.id));
    if (p) { send(p.ws, { t: 'error', code: 'kicked', msg: 'Foste removido da sala.' }); if (p.ws) { p.ws.meta = null; try { p.ws.close(4001, 'removido'); } catch (e) {} } r.players.delete(p.id); markRoster(r); pushHost(r); snapSoon(); }
  }
}

/* ================================== persistência ================================== */
// As salas são gravadas (escrita atómica: ficheiro temporário + rename) e recarregadas no arranque: um reinício a meio do evento
// mantém sala, ronda, resultados e jogadores; os telemóveis e o ecrã principal voltam sozinhos com o pid/a chave que já têm.
let snapDirty = false, snapT = null, snapErrs = 0;
function snapSoon(ms = 500) { snapDirty = true; if (!CFG.persist || snapT) return; snapT = setTimeout(() => { snapT = null; snapshot(); }, ms); snapT.unref(); }
function snapshot() {
  if (!CFG.persist) return;
  if (snapT) { clearTimeout(snapT); snapT = null; }
  snapDirty = false;
  try {
    fs.mkdirSync(CFG.dataDir, { recursive: true });
    const out = { v: 1, savedAt: now(), rooms: [...rooms.values()].map(r => ({ code: r.code, hostKey: r.hostKey, phase: r.phase, round: r.round, startAt: r.startAt, limitAt: r.limitAt, results: r.results,
      finishCount: r.finishCount, joinSeq: r.joinSeq, lastActive: r.lastActive, players: [...r.players.values()].map(({ ws, ...p }) => p) })) };
    const tmp = SNAP_FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 }); fs.renameSync(tmp, SNAP_FILE);
  } catch (e) { if (++snapErrs <= 5) console.error('snapshot das salas falhou:', e && e.message); snapDirty = true; }
}
function restoreRooms() {
  if (!CFG.persist) return 0;
  // o ficheiro é reescrito logo a seguir ao arranque: se alguma coisa dele vai ser ignorada (ilegível, ou salas que já não são a fixa), guarda-se uma cópia antes
  const keepCopy = why => { try { const f = SNAP_FILE + '.' + why + '-' + Date.now(); fs.copyFileSync(SNAP_FILE, f); log('rooms.json:', why, '— cópia guardada em', f); } catch (e) {} };
  let j; try { j = JSON.parse(fs.readFileSync(SNAP_FILE, 'utf8')); } catch (e) { if (e && e.code !== 'ENOENT') { console.error('rooms.json ilegível (ignorado):', e && e.message); keepCopy('ilegivel'); } return 0; }
  const t = now(), num = (v, d = 0) => Number.isFinite(Number(v)) ? Number(v) : d; let n = 0, ignored = 0;
  for (const s of (j && Array.isArray(j.rooms) ? j.rooms : [])) {
    try {
      if (!s || !ROOM_RE.test(String(s.code)) || typeof s.hostKey !== 'string' || !s.hostKey || rooms.has(s.code)) continue;
      if (CFG.fixedRoom && s.code !== CFG.fixedRoom) { log('sala', s.code, 'ignorada no arranque (só existe a sala fixa ' + CFG.fixedRoom + ')'); ignored++; continue; }
      const last = num(s.lastActive, num(j.savedAt)); if (s.code !== CFG.fixedRoom && t - last > CFG.idleRoomMs) continue;   // sala aleatória de um ensaio antigo: não ressuscita (a sala fixa volta sempre)
      const r = { code: s.code, hostKey: s.hostKey, hostWs: null, players: new Map(), phase: ['lobby', 'countdown', 'racing', 'ended'].includes(s.phase) ? s.phase : 'lobby', round: Math.max(1, num(s.round, 1)),
        startAt: num(s.startAt), limitAt: num(s.limitAt), results: s.results && Array.isArray(s.results.ranking) ? s.results : null, finishCount: num(s.finishCount), joinSeq: num(s.joinSeq),
        dirty: true, rosterDirty: true, lastActive: t, lastBroadcast: 0 };   // lastActive = agora: o anfitrião ainda tem de voltar a ligar-se (uma sala vazia não pode ser apagada antes disso); o filtro de 3 h usa o valor gravado
      for (const sp of Array.isArray(s.players) ? s.players : []) {
        if (!sp || typeof sp.id !== 'string' || !sp.id || sp.late === undefined && sp.name === undefined) continue;
        const p = Object.assign({}, sp, { ws: null, goneSince: num(sp.goneSince) || t, lastSeen: t });   // quem já estava desligado antes mantém o relógio da purga (30 min); quem estava ligado começa agora
        p.name = cleanName(p.name) || 'Anónimo'; p.email = typeof p.email === 'string' ? p.email : '';
        for (const k of ['x', 'prog', 'st', 'pl', 'dh', 'score', 'timeMs', 'place', 'pos', 'order', 'color', 'finishedAt']) p[k] = num(p[k]);
        p.rem = num(p.rem, CAP); p.fin = !!p.fin; p.late = !!p.late; p.pdo = !!p.pdo; p.lastPos = -1; p.lastDone = -1; p.parts = p.parts && typeof p.parts === 'object' ? p.parts : null;
        p.pub = typeof p.pub === 'string' && p.pub ? p.pub : uniquePub(r);
        p.missedEnd = !!p.missedEnd; p.offDuring = !!p.offDuring || r.phase === 'racing' || r.phase === 'countdown';   // os `p` desta fase podem ter-se perdido: não exigir progresso ao fim
        r.players.set(p.id, p);
      }
      rooms.set(r.code, r); n++; log('sala restaurada', r.code, r.phase, r.players.size + ' jogadores');
      if (r.code === CFG.fixedRoom) log('sala', r.code, '— recuperação do ecrã principal: ' + BASE_URL + '/host#r=' + r.code + '&k=' + r.hostKey);   // também no log de cada arranque: um contentor novo não tem o log em que a sala foi criada
    } catch (e) { console.error('sala do snapshot ignorada:', e && e.message); }
  }
  if (ignored) keepCopy('ignorado');
  return n;
}
let crashTimes = [];
process.on('uncaughtException', (e, origin) => {   // um erro isolado não derruba a sala; uma avalanche (≥ 30 por minuto) é um ciclo: sai para o pm2/Docker reiniciar (o estado volta do ficheiro)
  console.error(new Date().toISOString(), 'uncaughtException (' + origin + '):', e && e.stack || e);
  const t = Date.now(); crashTimes = crashTimes.filter(x => t - x < 60000); crashTimes.push(t);
  if (crashTimes.length >= 30) { console.error('demasiados erros seguidos: a reiniciar'); try { snapshot(); } catch (x) {} process.exit(1); }
});
process.on('unhandledRejection', e => { console.error(new Date().toISOString(), 'unhandledRejection:', e && e.stack || e); });

/* ================================== WebSocket ================================== */
const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024, perMessageDeflate: false });
wss.on('connection', ws => {
  ws.isAlive = true; ws.meta = null; ws.bucket = 0; ws.bucketAt = now(); ws.pre = 0;
  // uma ligação que não entra numa sala nem cria uma sala em poucos segundos não serve para nada: fecha-a (liberta memória e descritores)
  ws.joinT = setTimeout(() => { if (!ws.meta) { try { ws.close(1008, 'sem join'); } catch (e) {} setTimeout(() => { try { ws.terminate(); } catch (e) {} }, 2000).unref(); } }, CFG.joinTimeoutMs); ws.joinT.unref();
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => {
    STATS.inMsgs++; STATS.inBytes += raw.length;
    const t = now(); if (t - ws.bucketAt > 1000) { ws.bucketAt = t; ws.bucket = 0; }
    if (++ws.bucket > 60) { try { ws.close(1008, 'demasiadas mensagens'); } catch (e) {} return; }
    if (!ws.meta && ++ws.pre > 20) { try { ws.close(1008, 'sem join'); } catch (e) {} return; }   // antes do join só se esperam 2-3 mensagens (join/host:create e ping)
    let m; try { m = JSON.parse(raw.toString()); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;
    try {
      if (m.t === 'ping') return send(ws, { t: 'pong', c: m.c, s: now() });
      if (m.t === 'join') return onJoin(ws, m);
      if (m.t.startsWith('host:')) return onHost(ws, m);
      if (ws.meta && ws.meta.role === 'player') {
        const r = rooms.get(ws.meta.room), p = r && r.players.get(ws.meta.pid); if (!p || p.ws !== ws) return;
        p.lastSeen = t; r.lastActive = t;
        if (m.t === 'p') onProgress(r, p, m);
        else if (m.t === 'finish') onFinish(r, p, m);
      }
    } catch (e) { console.error('erro a tratar mensagem', m.t, e); }
  });
  ws.on('close', () => {
    clearTimeout(ws.joinT);
    const meta = ws.meta; if (!meta) return;
    const r = rooms.get(meta.room); if (!r) return;
    if (meta.role === 'host') { if (r.hostWs === ws) r.hostWs = null; return; }
    const p = r.players.get(meta.pid);
    if (p && p.ws === ws) { p.ws = null; p.goneSince = now(); if (r.phase === 'racing' || r.phase === 'countdown') p.offDuring = true; markHost(r); if (r.phase === 'lobby') markRoster(r); log('sala', r.code, '-', p.name, '(desligado)'); }
  });
  ws.on('error', () => {});
});
setInterval(() => { wss.clients.forEach(ws => { if (!ws.isAlive) return ws.terminate(); ws.isAlive = false; try { ws.ping(); } catch (e) {} }); }, CFG.pingMs).unref();

if (process.env.STATS === '1') { let last = Date.now(); setInterval(() => { const t = Date.now(); STATS.lagMax = Math.max(STATS.lagMax, t - last - 100); last = t; }, 100).unref(); }   // atraso do ciclo de eventos
// relógio do servidor: passa de contagem a corrida, fecha a ronda, envia o estado a 4 Hz
setInterval(() => {
  const t = now();
  for (const [code, r] of rooms) {
    if (r.hostWs && r.hostWs.readyState > 1) r.hostWs = null;   // ligação do anfitrião já fechada (o evento 'close' só limpa a sala atual dessa ligação)
    if (r.phase === 'countdown' && t >= r.startAt) {
      r.phase = 'racing'; toPlayers(r, { t: 'phase', phase: 'racing', now: t }); r.dirty = true; snapSoon();
    }
    if (r.phase === 'racing') {
      checkEnd(r);
      if (r.phase === 'racing') {
        const list = standings(r), done = list.filter(p => p.fin).length;
        for (const p of list) if (p.ws && (p.lastPos !== p.pos || p.lastDone !== done)) { p.lastPos = p.pos; p.lastDone = done; send(p.ws, { t: 'me', now: t, pos: p.pos, of: list.length, done, prog: Math.round(p.prog) }); }
      }
    }
    if (r.phase === 'lobby' || r.phase === 'ended') {   // sem ronda a decorrer: apaga quem está desligado há mais de PURGE_AFTER_S e atualiza as listas quando alguém passa a 'desaparecido' (GONE_AFTER_S)
      let purged = 0; for (const [id, p] of r.players) if (isPurgeable(p, t)) { r.players.delete(id); purged++; }
      const vis = r.phase === 'lobby' ? lobbyList(r, t).length : r.lobbyVis; if (purged || vis !== r.lobbyVis) { r.lobbyVis = vis; r.rosterDirty = true; r.dirty = true; snapSoon(); if (purged) log('sala', r.code, 'purga em lobby:', purged, 'desligado(s) removido(s)'); }
    }
    if (r.rosterDirty && t - (r.lastRoster || 0) >= 500) { r.rosterDirty = false; r.lastRoster = t; pushRoster(r); }
    if (r.dirty && t - r.lastBroadcast >= (r.phase === 'ended' ? 1000 : 240)) pushHost(r);
    if (code === CFG.fixedRoom) continue;                      // a sala fixa do evento nunca é apagada (nem vazia, nem sem anfitrião): sobrevive a horas de pausa e a reinícios
    if (!r.hostWs && ![...r.players.values()].some(p => p.ws) && t - r.lastActive > CFG.idleRoomMs) { rooms.delete(code); log('sala removida', code); }
    else if (!r.hostWs && !r.players.size && t - r.lastActive > CFG.emptyRoomMs) { rooms.delete(code); log('sala removida (vazia)', code); }
  }
}, 250).unref();
setInterval(() => { if (snapDirty) snapshot(); }, 2000).unref();

/* =================================== HTTP =================================== */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.mp3': 'audio/mpeg', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.png': 'image/png' };
const CDN_PHASER = 'https://cdnjs.cloudflare.com/ajax/libs/phaser/3.80.1/phaser.min.js';
const VENDOR_PHASER = path.join(__dirname, 'vendor', 'phaser.min.js');
const SEC = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
const QR_CACHE = new Map();                                 // URL da sala → SVG do QR (no máximo 50 entradas)

// Ficheiros do jogo (HTML e Phaser) em memória, já comprimidos (brotli e gzip, preparados em segundo plano) e com ETag: o telemóvel descarrega ≈ 0,35 MB em vez de 1,3 MB
// e, ao recarregar, recebe um 304 sem corpo. Reconstrói-se sozinho quando o ficheiro muda.
const assets = new Map();
const sha = buf => crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20);
function getAsset(key, spec) {
  let st; try { st = fs.statSync(spec.file); } catch (e) { return null; }
  const dep = spec.dep ? spec.dep() : '', sig = st.mtimeMs + ':' + st.size + ':' + dep;
  let a = assets.get(key); if (a && a.sig === sig) return a;
  let raw; try { raw = fs.readFileSync(spec.file); } catch (e) { return null; }
  if (spec.transform) raw = Buffer.from(spec.transform(raw.toString('utf8')), 'utf8');
  a = { sig, raw, type: spec.type, cache: spec.cache, etag: sha(raw), gz: null, br: null }; assets.set(key, a);
  zlib.gzip(raw, { level: 9 }, (e, b) => { if (!e && assets.get(key) === a) a.gz = b; });
  zlib.brotliCompress(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } }, (e, b) => { if (!e && assets.get(key) === a) a.br = b; });
  return a;
}
const PHASER_SPEC = { file: VENDOR_PHASER, type: MIME['.js'], cache: 'public, max-age=31536000, immutable' };   // imutável: o HTML pede /vendor/phaser.min.js?v=<hash>, por isso uma versão nova tem URL novo
const phaserVer = () => { const a = getAsset('phaser', PHASER_SPEC); return a ? a.etag : ''; };
// versões das falas: hash curto do conteúdo de cada audio/voz/<id>.mp3, injetado no HTML (marcador /*VOZV*/{}) para o cliente pedir ?v=<hash>.
// O URL muda quando o mp3 muda, por isso telemóveis e Cloudflare nunca ficam com a voz antiga (o mesmo nome de ficheiro já não prende a cache).
const VOZ_DIR = path.join(ROOT, 'audio', 'voz');
let vozCache = { sig: '', map: {} };
function vozVers() {
  let names; try { names = fs.readdirSync(VOZ_DIR).filter(n => /^[a-z0-9_]+\.mp3$/.test(n)); } catch (e) { return vozCache.map; }
  let sig = ''; for (const n of names) { try { const st = fs.statSync(path.join(VOZ_DIR, n)); sig += n + st.size + ':' + Math.round(st.mtimeMs) + ';'; } catch (e) {} }
  if (sig === vozCache.sig) return vozCache.map;
  const map = {}; for (const n of names) { try { map[n.slice(0, -4)] = sha(fs.readFileSync(path.join(VOZ_DIR, n))).slice(0, 8); } catch (e) {} }
  vozCache = { sig, map }; return map;
}
const HTML_SPEC = f => ({ file: path.join(ROOT, f), type: MIME['.html'], cache: 'no-cache', dep: () => phaserVer() + '|' + JSON.stringify(vozVers()),
  transform: txt => { const v = phaserVer(); txt = v ? txt.replace(CDN_PHASER, '/vendor/phaser.min.js?v=' + v) : txt; return txt.replace('/*VOZV*/{}', JSON.stringify(vozVers())); } });   // funciona sem Internet
const etagMatch = (hdr, etag) => { const e = String(etag).replace(/^W\//, ''); return !!hdr && String(hdr).split(',').some(x => { x = x.trim().replace(/^W\//, ''); return x === '*' || x === e; }); };
function sendAsset(req, res, a) {
  const ae = String(req.headers['accept-encoding'] || '');
  let body = a.raw, enc = '';
  if (a.br && /\bbr\b/.test(ae)) { body = a.br; enc = 'br'; } else if (a.gz && /\bgzip\b/.test(ae)) { body = a.gz; enc = 'gzip'; }
  const etag = '"' + a.etag + (enc ? '-' + enc : '') + '"';
  const head = Object.assign({ 'Content-Type': a.type, 'Cache-Control': a.cache, ETag: etag, Vary: 'Accept-Encoding' }, SEC);
  if (enc) head['Content-Encoding'] = enc;
  if (etagMatch(req.headers['if-none-match'], etag)) { res.writeHead(304, head); return res.end(); }
  head['Content-Length'] = body.length; res.writeHead(200, head);
  if (req.method === 'HEAD') return res.end();
  res.end(body);
}
function sendHtml(req, res, name) {
  const a = getAsset(name, HTML_SPEC(name + '.html'));
  if (!a) { res.writeHead(404, SEC); return res.end('Não encontrado'); }
  sendAsset(req, res, a);
}
function sendVendor(req, res) {
  const a = getAsset('phaser', PHASER_SPEC);
  if (!a) { res.writeHead(404, SEC); return res.end('Não encontrado'); }
  sendAsset(req, res, a);
}

// ficheiros grandes servidos do disco (mp3 da narração): Range, ETag/Last-Modified e a descarga abortada liberta o ficheiro
function sendFile(req, res, file, type, cache) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, SEC); return res.end('Não encontrado'); }
    const etag = 'W/"' + st.size.toString(16) + '-' + Math.round(st.mtimeMs).toString(16) + '"', lm = st.mtime.toUTCString();
    const head = Object.assign({ 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': cache, ETag: etag, 'Last-Modified': lm }, SEC);
    if (!req.headers.range && (etagMatch(req.headers['if-none-match'], etag) || (!req.headers['if-none-match'] && req.headers['if-modified-since'] === lm))) { res.writeHead(304, head); return res.end(); }
    let start = 0, end = st.size - 1, status = 200;
    const rg = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (rg && (rg[1] || rg[2])) {
      if (rg[1]) { start = parseInt(rg[1], 10); if (rg[2]) end = Math.min(end, parseInt(rg[2], 10)); } else { start = Math.max(0, st.size - parseInt(rg[2], 10)); }
      if (start > end || start >= st.size) { res.writeHead(416, Object.assign({ 'Content-Range': 'bytes */' + st.size }, SEC)); return res.end(); }
      status = 206; head['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
    }
    head['Content-Length'] = end - start + 1; res.writeHead(status, head);
    if (req.method === 'HEAD') return res.end();
    pipeline(fs.createReadStream(file, { start, end }), res, () => {});   // se o telemóvel abortar, o ficheiro fecha-se (antes ficava aberto e acabava por esgotar os descritores)
  });
}

const server = http.createServer((req, res) => {
  res.on('error', () => {});
  try {
    let u; try { u = new URL(req.url, 'http://x'); } catch (e) { res.writeHead(400, SEC); return res.end(); }
    let p; try { p = decodeURIComponent(u.pathname.replace(/%00/g, '')); } catch (e) { res.writeHead(400, SEC); return res.end(); }
    if (p.startsWith('/api/')) {
      if (p === '/api/auth/config' && !auth.enabled) { res.writeHead(200, Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, SEC)); return res.end('{"enabled":false}'); }
      if (auth.handle(req, res, p)) return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, SEC); return res.end(); }
    let m;
    if (p === '/' || p === '/index.html') return sendHtml(req, res, 'index');
    if (p === '/host' || p === '/host.html') return sendHtml(req, res, 'host');
    if (p === '/api/stats' && process.env.STATS === '1') {
      if (u.searchParams.get('gc') === '1' && typeof globalThis.gc === 'function') globalThis.gc();   // só nos testes (node --expose-gc): mede o heap RETIDO, sem o lixo ainda por recolher
      const o = Object.assign({ cpu: process.cpuUsage(), mem: process.memoryUsage(), t: Date.now(), clients: wss.clients.size, rooms: rooms.size }, STATS); STATS.lagMax = 0;
      res.writeHead(200, Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' }, SEC)); return res.end(JSON.stringify(o));
    }
    if (p === '/healthz') { res.writeHead(200, Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, SEC)); return res.end(JSON.stringify({ ok: true, rooms: rooms.size, up: Math.round(process.uptime()) })); }
    if (p === '/api/info') { res.writeHead(200, Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' }, SEC)); return res.end(JSON.stringify({ base: BASE_URL, lan: LAN_IP, port: CFG.port })); }
    if (p === '/vendor/phaser.min.js') return sendVendor(req, res);
    if ((m = /^\/audio\/voz\/([a-z0-9_]+\.mp3)$/.exec(p))) return sendFile(req, res, path.join(ROOT, 'audio', 'voz', m[1]), MIME['.mp3'], u.searchParams.get('v') ? 'public, max-age=31536000, immutable' : 'no-cache');   // com ?v=<hash> o URL é imutável; sem versão revalida sempre (ETag)
    if ((m = /^\/qr\/([A-Za-z0-9]{4,16})\.svg$/.exec(p))) {
      m[1] = normRoom(m[1]);
      if (!rooms.has(m[1])) { res.writeHead(404, SEC); return res.end('Sala não encontrada'); }
      const qrUrl = `${BASE_URL}/?sala=${m[1]}`, qrHead = Object.assign({ 'Content-Type': MIME['.svg'], 'Cache-Control': 'no-cache' }, SEC);
      const cached = QR_CACHE.get(qrUrl); if (cached) { res.writeHead(200, qrHead); return res.end(cached); }   // o QR da sala fixa é sempre o mesmo: gerá-lo a cada pedido gastava o único fio de execução do jogo
      return QRCode.toString(qrUrl, { type: 'svg', errorCorrectionLevel: 'M', margin: 2, color: { dark: '#01112B', light: '#FFFFFF' } }, (err, svg) => {
        if (err) { res.writeHead(500, SEC); return res.end(); }
        if (QR_CACHE.size < 50) QR_CACHE.set(qrUrl, svg);
        res.writeHead(200, qrHead); res.end(svg);
      });
    }
    if ((m = /^\/([A-Za-z0-9]{4,16})$/.exec(p)) && (/^[A-Za-z]{4}$/.test(m[1]) || rooms.has(normRoom(m[1])) || normRoom(m[1]) === CFG.fixedRoom)) { res.writeHead(302, Object.assign({ Location: '/?sala=' + normRoom(m[1]) }, SEC)); return res.end(); }   // atalho curto: /DSTELECOM (ou /BCDF)
    res.writeHead(404, SEC); res.end('Não encontrado');
  } catch (e) {
    console.error('erro HTTP', req.method, req.url, e && e.stack || e);
    try { if (!res.headersSent) res.writeHead(500, SEC); res.end(); } catch (x) {}
  }
});
server.keepAliveTimeout = 65 * 1000; server.headersTimeout = 70 * 1000;   // acima dos 60 s do keepalive do nginx para o servidor (evita 502 raros)
server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => {});                              // um reset durante o handshake não pode ser uma exceção por tratar
  let ok = false;
  try {
    const u = new URL(req.url, 'http://x'); const origin = req.headers.origin;
    ok = u.pathname === '/ws' && (!origin || new URL(origin).host === req.headers.host || new URL(origin).host === BASE_ORIGIN);   // só aceita ligações da própria página
  } catch (e) {}
  if (!ok) { try { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); } catch (e) {} return socket.destroy(); }
  let user = null; try { user = auth.enabled ? auth.userFromReq(req) : null; } catch (e) { user = null; }
  try { wss.handleUpgrade(req, socket, head, ws => { ws.user = user; wss.emit('connection', ws, req); }); } catch (e) { console.error('erro no upgrade', e); try { socket.destroy(); } catch (x) {} }
});

server.on('error', e => {
  if (!server.listening) {
    if (e.code === 'EADDRINUSE') console.error(`\nA porta ${CFG.port} já está a ser usada. Fecha o outro programa ou usa outra porta:  node server\\server.mjs --port ${CFG.port + 1}\n`);
    else console.error(e);
    process.exit(1);
  }
  console.error('erro no servidor HTTP:', e && e.message);   // em funcionamento (ex.: EMFILE): regista e continua
});
const restored = restoreRooms();
if (CFG.fixedRoom && !rooms.has(CFG.fixedRoom)) newRoom(CFG.fixedRoom);   // a sala fixa existe desde o arranque: os telemóveis já podem entrar antes de o anfitrião abrir o ecrã, e a chave dela nunca depende de quem chega primeiro
server.listen(CFG.port, CFG.host, () => {
  const line = '─'.repeat(64);
  console.log(`\n${line}\n  Fibra ótica em casa do Pai Natal — modo de grupo\n${line}`);
  console.log(`  ECRÃ PRINCIPAL (abre no PC ligado à TV/projetor):`);
  console.log(`      http://localhost:${CFG.port}/host${CFG.hostToken ? '#t=<HOST_TOKEN>' : ''}`);
  console.log(`  JOGADORES (QR code no ecrã principal ou este link):`);
  console.log(`      ${BASE_URL}${CFG.fixedRoom ? '/?sala=' + CFG.fixedRoom + '   (sala fixa do evento)' : ''}`);
  if (CFG.hostToken && !TOKEN_RE.test(CFG.hostToken)) console.error('  ⚠ HOST_TOKEN fora do formato: usa ≥ 12 caracteres, só letras, números e . _ ~ - (vai no endereço /host#t=…). Gera um com: node -e "console.log(require(\'crypto\').randomBytes(18).toString(\'base64url\'))"');
  if (!CFG.publicUrl && !LAN_IP) console.log('  ⚠ Não encontrei o IP da rede local. Liga-te ao Wi-Fi ou define LAN_IP=192.168.x.x');
  if (!CFG.publicUrl && lan.length > 1) console.log('  (outras interfaces: ' + lan.slice(1).map(a => a.address).join(', ') + ' — define LAN_IP para escolher)');
  if (process.env.NODE_ENV === 'production' && !CFG.publicUrl) console.error('  ⚠ PUBLIC_URL em falta: o QR vai apontar para ' + BASE_URL + ' (endereço privado). Define PUBLIC_URL=https://o-teu-dominio');
  if (!CFG.hostToken) console.error(process.env.NODE_ENV === 'production'
    ? '  ⚠ HOST_TOKEN não definido: qualquer pessoa com acesso a /ws pode ocupar as ' + CFG.maxRooms + ' salas e impedir-te de criar a tua. Define HOST_TOKEN=… e abre /host#t=… (ou cria a sala cedo).'
    : '  ⚠ HOST_TOKEN não definido: qualquer ecrã que abra /host fica anfitrião da sala' + (CFG.fixedRoom ? ' ' + CFG.fixedRoom : 's') + ' (ok para testes; em produção é obrigatório).');
  console.log(`  Limite: ${CFG.maxPlayers} jogadores por sala, ${CFG.fixedRoom ? 'sala única ' + CFG.fixedRoom : CFG.maxRooms + ' salas'}. Para parar: Ctrl+C`);
  console.log(`  Salas ${CFG.persist ? 'gravadas em ' + SNAP_FILE + (restored ? ' (' + restored + ' restaurada(s))' : '') : 'só em memória (PERSIST_ROOMS=0)'}${CFG.hostToken ? ' · criar sala exige HOST_TOKEN' : ''}\n${line}\n`);
  try { getAsset('index', HTML_SPEC('index.html')); getAsset('host', HTML_SPEC('host.html')); } catch (e) {}   // aquece a cache (a compressão corre em segundo plano)
});
const bye = () => { log('a terminar…'); try { snapshot(); } catch (e) {} wss.clients.forEach(ws => { try { ws.close(1001); } catch (e) {} }); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 1500).unref(); };
process.on('SIGINT', bye); process.on('SIGTERM', bye);

export { calcScore, cleanName };
