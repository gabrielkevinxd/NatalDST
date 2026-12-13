// Desempate do ranking final (servidor real, processo à parte): pontos ↓ → tempo ms ↑ → ordem de chegada da mensagem "finish" (nº de sequência do servidor) ↑.
//   cenários: mesmo segundo com ms diferentes · mesmo tempo ao ms (rajada) · mesmos pontos com tempos diferentes · reconexão e reinício do servidor · 250 finishes quase simultâneos
//   host e telemóvel têm de mostrar exatamente a mesma ordem, sem posições repetidas ("1, 1, 3").
//   node desempate.mjs
import WebSocket from 'ws';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { startServer, check, results, sleep } from './lib.mjs';

const open = port => new Promise((res, rej) => { const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws', { perMessageDeflate: false }); ws.msgs = []; ws.on('message', d => ws.msgs.push(JSON.parse(d.toString()))); ws.on('open', () => res(ws)); ws.on('error', rej); });
const J = (ws, o) => ws.send(JSON.stringify(o));
const wait = async (ws, pred, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const m = ws.msgs.find(pred); if (m) return m; await sleep(30); } return null; };
async function host(port, extra = {}) { const h = await open(port); J(h, Object.assign({ t: 'host:create' }, extra)); const ready = await wait(h, m => m.t === 'h:ready' || m.t === 'error'); return { h, ready }; }
async function joinP(port, room, name, pid = '') { const w = await open(port); J(w, { t: 'join', room, name, pid }); const j = await wait(w, m => m.t === 'joined' || m.t === 'error'); return { w, j }; }
const P = { t: 'p', x: 5332, st: 3, pl: 5, pdo: 1, dh: 0, rem: 100 };
const ENV = D => ({ DATA_DIR: D, COUNTDOWN_S: '1', MIN_FINISH_S: '1' });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const noDup = r => r.every((x, i) => x.pos === i + 1);   // posições 1..n seguidas, nunca "1, 1, 3"
let port = 3700;

async function corrida(p, names) {
  const H = await host(p), room = H.ready.room, ws = [];
  for (const n of names) ws.push(await joinP(p, room, n));
  J(H.h, { t: 'host:start' }); await wait(ws[0].w, m => m.t === 'phase' && m.phase === 'racing', 6000); await sleep(300);
  for (const x of ws) J(x.w, P);
  await sleep(200);
  return { H, room, ws };
}

/* ---- 1. cenários pequenos ---- */
{
  console.log('— desempate: mesmo segundo, mesmo ms, mesmos pontos —');
  const D = fs.mkdtempSync(path.join(os.tmpdir(), 'fibra-des-')), p = port++; let srv = await startServer(p, ENV(D));
  const { H, room, ws } = await corrida(p, ['X', 'M1', 'M2', 'Z', 'D', 'Y']);
  const [X, M1, M2, Z, Dd, Y] = ws;
  // X chega primeiro mas com 1,9 s; Y chega por último com 1,1 s (mesmo segundo ⇒ mesmos pontos); M1/M2 empatam ao ms (1,5 s) e chegam na mesma rajada
  J(X.w, { t: 'finish', timeMs: 1900, dh: 0, rem: 100 }); J(M1.w, { t: 'finish', timeMs: 1500, dh: 0, rem: 100 }); J(M2.w, { t: 'finish', timeMs: 1500, dh: 0, rem: 100 });
  J(Z.w, { t: 'finish', timeMs: 3000, dh: 0, rem: 100 }); J(Dd.w, { t: 'finish', timeMs: 1000, dh: 2, rem: 100 }); J(Y.w, { t: 'finish', timeMs: 1100, dh: 0, rem: 100 });
  const hr = await wait(H.h, m => m.t === 'h:state' && m.phase === 'ended' && m.ranking), pr = await wait(X.w, m => m.t === 'results');
  const order = hr && hr.ranking.map(r => r.name);
  check('Y (1,1 s) à frente de M1/M2 (1,5 s) e de X (1,9 s) no mesmo segundo, embora tenha chegado por último', same(order && order.slice(0, 4), ['Y', 'M1', 'M2', 'X']), order && order.join(','));
  check('mesmo tempo ao ms (M1/M2): decide a ordem de chegada ao servidor (M1 antes de M2)', order && order.indexOf('M1') < order.indexOf('M2'));
  check('mais pontos primeiro (Z 3 s = menos pontos que X 1,9 s) e quem bateu em renas fica atrás, mesmo com o melhor tempo', order && order[4] === 'Z' && order[5] === 'D', order && order.join(','));
  check('posições 1..n sem repetidas (nunca 1, 1, 3)', hr && noDup(hr.ranking), hr && hr.ranking.map(r => r.pos).join(','));
  check('host e telemóvel recebem exatamente a mesma ordem', pr && same(pr.ranking.map(r => r.id), hr.ranking.map(r => r.id)));
  // reconexão: telemóvel volta e vê a mesma ordem
  const X2 = await joinP(p, room, 'X', X.j.pid), st = X2.j;
  check('reconexão do telemóvel: mesma ordem', st && same(st.results.map(r => r.id), hr.ranking.map(r => r.id)));
  // reinício do servidor (kill -9) com o mesmo ficheiro: ordem preservada
  await sleep(2800); srv.child.kill('SIGKILL'); await sleep(500);
  srv = await startServer(p, ENV(D));
  const H2 = await host(p, { room, key: H.ready.key }), st2 = await wait(H2.h, m => m.t === 'h:state' && m.ranking);
  check('reinício do servidor: ranking restaurado do rooms.json com a mesma ordem', st2 && same(st2.ranking.map(r => r.id), hr.ranking.map(r => r.id)), st2 && st2.ranking.map(r => r.name).join(','));
  ws.forEach(x => x.w.terminate()); H.h.terminate(); H2.h.terminate(); X2.w.terminate(); srv.stop();
}

/* ---- 2. 250 finishes quase simultâneos ---- */
{
  console.log('— desempate: 250 finishes quase simultâneos —');
  const D = fs.mkdtempSync(path.join(os.tmpdir(), 'fibra-des-')), p = port++, N = 250, srv = await startServer(p, ENV(D));
  const { H, ws } = await corrida(p, Array.from({ length: N }, (_, i) => 'J' + i));
  const tm = i => 1000 + (i * 7) % 3; // tempos quase iguais: muitos empates ao ms e ao segundo
  ws.forEach((x, i) => J(x.w, { t: 'finish', timeMs: tm(i), dh: 0, rem: 100 }));
  const hr = await wait(H.h, m => m.t === 'h:state' && m.phase === 'ended' && m.ranking, 20000), pr = await wait(ws[0].w, m => m.t === 'results', 20000);
  const rk = hr && hr.ranking;
  const ok = rk && rk.length === N && rk.every((r, i) => i === 0 || (rk[i - 1].score > r.score || (rk[i - 1].score === r.score && (rk[i - 1].timeMs < r.timeMs || (rk[i - 1].timeMs === r.timeMs && rk[i - 1].arrival < r.arrival)))));
  check('250 jogadores: ordem estritamente determinada (pontos ↓, tempo ↑, chegada ↑), sem empates por resolver', !!ok, rk && rk.length + ' linhas');
  check('250 jogadores: posições 1..250 sem repetidas e chegadas todas diferentes', rk && noDup(rk) && new Set(rk.map(r => r.arrival)).size === N);
  check('250 jogadores: telemóvel e host mostram a mesma ordem', pr && same(pr.ranking.map(r => r.id), rk.map(r => r.id)));
  ws.forEach(x => x.w.terminate()); H.h.terminate(); srv.stop();
}

/* ---- 3. o host mostra o tempo com décimas, igual ao telemóvel ---- */
{
  console.log('— desempate: tempo com décimas no host = telemóvel —');
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const grab = f => { const l = fs.readFileSync(path.join(ROOT, f), 'utf8').split(String.fromCharCode(10)).find(x => x.startsWith('const fmtTimeD = ')); return l && new Function('return ' + l.replace('const fmtTimeD = ', '').split('};')[0] + '}')(); };
  const fh = grab('host.html'), fi = grab('index.html');
  const hsrc = fs.readFileSync(path.join(ROOT, 'host.html'), 'utf8');
  check('host.html tem fmtTimeD e usa-o no ranking e no pódio (e já não mostra só m:ss)', !!fh && /fmtTimeD\(r\.timeMs\)/.test(hsrc) && !/fmtTime\(r\.timeMs\)/.test(hsrc));
  const amostra = [0, 999, 1100, 1500, 1900, 3000, 49300, 49399, 49999, 600000, 3599999];
  check('mesmo texto de tempo no host e no telemóvel para os mesmos ms (formato m:ss,d)', !!fh && !!fi && amostra.every(ms => fh(ms) === fi(ms)), amostra.map(ms => fh && fh(ms)).join(' '));
  check('formato exato: 49300 ms → "0:49,3"', fh && fh(49300) === '0:49,3' && fi(49300) === '0:49,3');
  const D = fs.mkdtempSync(path.join(os.tmpdir(), 'fibra-des-')), p = port++, srv = await startServer(p, ENV(D));
  const { H, ws } = await corrida(p, ['A', 'B', 'C']);
  J(ws[0].w, { t: 'finish', timeMs: 1900, dh: 0, rem: 100 }); J(ws[1].w, { t: 'finish', timeMs: 1100, dh: 0, rem: 100 }); J(ws[2].w, { t: 'finish', timeMs: 1500, dh: 0, rem: 100 });
  const hr = await wait(H.h, m => m.t === 'h:state' && m.phase === 'ended' && m.ranking), pr = await wait(ws[0].w, m => m.t === 'results');
  const th = hr && hr.ranking.map(r => fh(r.timeMs)), tp = pr && pr.ranking.map(r => fi(r.timeMs));
  check('mesmo jogador, mesmo texto no host e no telemóvel (ranking real do servidor)', !!th && same(th, tp), th && th.join(' '));
  check('3 jogadores no mesmo segundo aparecem com tempos diferentes (0:01,1 · 0:01,5 · 0:01,9)', !!th && new Set(th).size === 3 && same(th, ['0:01,1', '0:01,5', '0:01,9']), th && th.join(' '));
  ws.forEach(x => x.w.terminate()); H.h.terminate(); srv.stop();
}

const bad = results.filter(r => !r.ok);
console.log(`\nDesempate: ${results.length - bad.length}/${results.length} verificações OK`);
process.exit(bad.length ? 1 : 0);
