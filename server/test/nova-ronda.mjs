// "Nova ronda" não arrasta fantasmas: desligados há mais de GONE_AFTER_S não entram na ronda, nem contam, e libertam o nome.
//   node nova-ronda.mjs
import WebSocket from 'ws';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, check, results, sleep } from './lib.mjs';

const open = port => new Promise((res, rej) => { const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws', { perMessageDeflate: false }); ws.msgs = []; ws.on('message', d => ws.msgs.push(JSON.parse(d.toString()))); ws.on('open', () => res(ws)); ws.on('error', rej); });
const J = (ws, o) => ws.send(JSON.stringify(o));
const wait = async (ws, pred, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const m = ws.msgs.find(pred); if (m) return m; await sleep(30); } return null; };
const last = (ws, t) => { for (let i = ws.msgs.length - 1; i >= 0; i--) if (ws.msgs[i].t === t) return ws.msgs[i]; return null; };
async function host(port, room, key) { const h = await open(port); J(h, room ? { t: 'host:create', room, key } : { t: 'host:create' }); const ready = await wait(h, m => m.t === 'h:ready'); return { h, ready }; }
async function joinP(port, room, name, pid = '') { const w = await open(port); J(w, { t: 'join', room, name, pid }); const j = await wait(w, m => m.t === 'joined'); return { w, j }; }
const waitHost = async (h, pred, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const s = last(h, 'h:state'); if (s && pred(s)) return s; await sleep(100); } return last(h, 'h:state'); };
const P = { t: 'p', x: 5332, st: 3, pl: 5, pdo: 1, dh: 0, rem: 100 };
const names = s => s ? s.players.map(p => p.name).sort().join(',') : '';
const rkNames = s => s && s.ranking ? s.ranking.map(x => x.name).sort().join(',') : '';

async function arranca(H, ws) {
  ws[0].w.msgs.length = 0; J(H.h, { t: 'host:start' }); await wait(ws[0].w, m => m.t === 'phase' && m.phase === 'racing', 8000); await sleep(300);
  for (const x of ws) J(x.w, P);
  await sleep(1300);
}
const fin = (x, ms) => J(x.w, { t: 'finish', timeMs: ms, dh: 0, rem: 100 });
const ENV = D => ({ DATA_DIR: D, COUNTDOWN_S: '1', MIN_FINISH_S: '1', GONE_AFTER_S: '3', PURGE_AFTER_S: '600' });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fibra-nr-'));

async function principal() {
  console.log('— Nova ronda sem fantasmas —');
  const p = 3871, srv = await startServer(p, ENV(tmp()));
  const H = await host(p), room = H.ready.room;
  const A = await joinP(p, room, 'A'), B = await joinP(p, room, 'B'), C = await joinP(p, room, 'C'), Dd = await joinP(p, room, 'D');
  await arranca(H, [A, B, C, Dd]); [A, B, C, Dd].forEach((x, i) => fin(x, 1800 + i * 300));
  const e1 = await waitHost(H.h, s => s.phase === 'ended', 8000);
  check('ronda 1 com A, B, C e D', e1 && rkNames(e1) === 'A,B,C,D', rkNames(e1));
  B.w.terminate(); Dd.w.terminate();
  await sleep(4500);                                              // > GONE_AFTER_S (3 s)
  J(H.h, { t: 'host:newround' });
  const lob = await waitHost(H.h, s => s.phase === 'lobby', 4000);
  check('Nova ronda: o lobby já não tem B nem D (purgados)', names(lob) === 'A,C', names(lob));
  await arranca(H, [A, C]); fin(A, 2000);
  const s2 = await waitHost(H.h, s => s.phase === 'racing' && s.finished === 1, 6000);
  check('ronda 2: "Chegaram 1 de 2"', s2 && s2.total === 2 && s2.finished === 1, s2 && `${s2.finished}/${s2.total}`);
  fin(C, 2500);
  const e = await waitHost(H.h, s => s.phase === 'ended', 6000);
  check('fim automático quando A e C terminam; ranking só com A e C', e && e.phase === 'ended' && rkNames(e) === 'A,C', rkNames(e));
  J(H.h, { t: 'host:newround' }); await waitHost(H.h, s => s.phase === 'lobby', 4000);
  const B2 = await joinP(p, room, 'B');
  check('jogador novo com o nome de um purgado fica "B", sem (2)', B2.j && B2.j.me.name === 'B', B2.j && B2.j.me.name);
  const D2 = await joinP(p, room, 'D', Dd.j.pid);
  check('pid purgado: entra como novo com o nome original', D2.j && D2.j.pub !== Dd.j.pub && D2.j.me.name === 'D', D2.j && D2.j.me.name);
  [A.w, B2.w, C.w, D2.w, H.h].forEach(w => w.close()); srv.stop();
}

async function voltaAntesPurga() {
  console.log('— B volta com o mesmo pid antes da purga —');
  const p = 3872, srv = await startServer(p, ENV(tmp()));
  const H = await host(p), room = H.ready.room;
  const A = await joinP(p, room, 'A'), B = await joinP(p, room, 'B');
  B.w.terminate(); await sleep(4500);                               // > GONE_AFTER_S mas ainda longe de PURGE_AFTER_S (lobby)
  const B2 = await joinP(p, room, 'B', B.j.pid);
  check('mesmo pid: recupera lugar e nome', B2.j && B2.j.pub === B.j.pub && B2.j.me.name === 'B');
  await arranca(H, [A, B2]); fin(A, 2000); fin(B2, 2300);
  const s = await waitHost(H.h, x => x.phase === 'ended', 8000);
  check('entra na ronda seguinte com o mesmo nome', rkNames(s) === 'A,B', rkNames(s));
  [A.w, B2.w, H.h].forEach(w => w.close()); srv.stop();
}

async function sessentaSegundos() {
  console.log('— Desligado há 60 s entra na ronda; desligar a meio dá "não terminou" —');
  const p = 3873, srv = await startServer(p, { DATA_DIR: tmp(), COUNTDOWN_S: '1', MIN_FINISH_S: '1', GONE_AFTER_S: '150' });
  const H = await host(p), room = H.ready.room;
  const A = await joinP(p, room, 'A'), B = await joinP(p, room, 'B'), C = await joinP(p, room, 'C');
  B.w.terminate(); await sleep(60000);
  await arranca(H, [A, C]);
  const s0 = await waitHost(H.h, s => s.phase === 'racing', 4000);
  check('desligado há 60 s entra na ronda (3 corredores)', s0 && s0.total === 3 && names(s0).includes('B'), s0 && s0.total);
  C.w.terminate();                                                  // C desliga a meio da corrida
  fin(A, 2000); J(H.h, { t: 'host:end' });
  const e = await waitHost(H.h, s => s.phase === 'ended', 6000);
  const rk = (e && e.ranking) || [];
  check('ranking com A, B e C; B e C "não terminou"', rk.length === 3 && rk.filter(x => !x.finished).map(x => x.name).sort().join(',') === 'B,C', JSON.stringify(rk.map(x => [x.name, x.finished])));
  [A.w, H.h].forEach(w => w.close()); srv.stop();
}

async function reinicio() {
  console.log('— Reinício do servidor —');
  const D = tmp(); let srv = await startServer(3874, ENV(D));
  const H = await host(3874), room = H.ready.room, key = H.ready.key;
  const A = await joinP(3874, room, 'A'), B = await joinP(3874, room, 'B');
  await arranca(H, [A, B]); fin(A, 2000); fin(B, 2300); await waitHost(H.h, s => s.phase === 'ended', 8000);
  await sleep(2500);                                                // garante o snapshot
  srv.stop(); [A.w, B.w, H.h].forEach(w => { try { w.terminate(); } catch (e) {} }); await sleep(500);
  srv = await startServer(3875, ENV(D));
  const H2 = await host(3875, room, key);
  const A2 = await joinP(3875, room, 'A', A.j.pid);                 // só A volta; B fica desligado > GONE_AFTER_S
  await sleep(4500);
  J(H2.h, { t: 'host:newround' });
  const lob = await waitHost(H2.h, s => s.phase === 'lobby', 4000);
  check('depois do reinício, Nova ronda purga o B desligado (só A)', names(lob) === 'A', names(lob));
  [A2.w, H2.h].forEach(w => w.close()); srv.stop();
}

await Promise.all([principal(), voltaAntesPurga(), sessentaSegundos(), reinicio()]);
const bad = results.filter(r => !r.ok);
console.log(`\nNova ronda: ${results.length - bad.length}/${results.length} verificações OK`);
process.exit(bad.length ? 1 : 0);
