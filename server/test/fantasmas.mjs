// Fantasmas no lobby: quem fecha o separador deixa de aparecer/contar depois de GONE_AFTER_S, mas o lugar fica guardado (volta com o mesmo pid);
// ecrã bloqueado por pouco tempo não perde o lugar; a purga corre em lobby por temporizador; a regra sobrevive a um reinício.
//   node fantasmas.mjs
import WebSocket from 'ws';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, check, results, sleep } from './lib.mjs';

const open = port => new Promise((res, rej) => { const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws', { perMessageDeflate: false }); ws.msgs = []; ws.on('message', d => ws.msgs.push(JSON.parse(d.toString()))); ws.on('open', () => res(ws)); ws.on('error', rej); });
const J = (ws, o) => ws.send(JSON.stringify(o));
const wait = async (ws, pred, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { const m = ws.msgs.find(pred); if (m) return m; await sleep(30); } return null; };
const last = (ws, t) => { for (let i = ws.msgs.length - 1; i >= 0; i--) if (ws.msgs[i].t === t) return ws.msgs[i]; return null; };
async function host(port) { const h = await open(port); J(h, { t: 'host:create' }); const ready = await wait(h, m => m.t === 'h:ready'); return { h, ready }; }
async function joinP(port, room, name, pid = '') { const w = await open(port); J(w, { t: 'join', room, name, pid }); const j = await wait(w, m => m.t === 'joined'); return { w, j }; }
const hostNames = h => { const s = last(h, 'h:state'); return s ? s.players.map(p => p.name).sort().join(',') : ''; };
const waitHost = async (h, pred, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const s = last(h, 'h:state'); if (s && pred(s)) return s; await sleep(100); } return last(h, 'h:state'); };
const waitRoster = async (w, pred, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const s = last(w, 'roster'); if (s && pred(s)) return s; await sleep(100); } return last(w, 'roster'); };

// 1) GONE_AFTER_S=3, PURGE_AFTER_S=9: desaparece aos 3 s, reaparece ao voltar, é purgado em lobby aos 9 s
async function fantasma() {
  console.log('— Fantasma no lobby: desaparece, volta, é purgado —');
  const p = 3801, srv = await startServer(p, { GONE_AFTER_S: '3', PURGE_AFTER_S: '9' });
  const { h, ready } = await host(p);
  const a = await joinP(p, ready.room, 'Ana'), b = await joinP(p, ready.room, 'Bruno'), c = await joinP(p, ready.room, 'Carla');
  await waitHost(h, s => s.players.length === 3);
  check('3 jogadores no lobby (host)', hostNames(h) === 'Ana,Bruno,Carla', hostNames(h));
  b.w.terminate(); const t0 = Date.now();
  await sleep(1200);
  check('logo a seguir ao fecho ainda aparece (pode ser ecrã bloqueado)', hostNames(h).includes('Bruno') && last(h, 'h:state').total === 3);
  const s = await waitHost(h, x => !x.players.some(y => y.name === 'Bruno'), 8000);
  check('depois de GONE_AFTER_S o host deixa de listar e de contar o Bruno', s && !s.players.some(x => x.name === 'Bruno') && s.total === 2, 'após ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s, total=' + (s && s.total));
  const r = await waitRoster(a.w, x => !x.names.includes('Bruno'), 4000);
  check('o roster do telemóvel também deixa de o listar (n=2)', r && r.n === 2 && !r.names.includes('Bruno'), r && JSON.stringify(r));
  const b2 = await joinP(p, ready.room, 'Bruno', b.j.pid);
  check('reconectar com o mesmo pid reentra com o mesmo nome e id público', b2.j && b2.j.t === 'joined' && b2.j.pub === b.j.pub && b2.j.me.name === 'Bruno');
  const s2 = await waitHost(h, x => x.players.some(y => y.name === 'Bruno'), 4000);
  const r2 = await waitRoster(a.w, x => x.names.includes('Bruno'), 4000);
  check('reaparece no host (total 3) e no telemóvel (n=3)', s2.total === 3 && r2 && r2.n === 3, `host ${s2.total}, tel ${r2 && r2.n}`);
  // purga em lobby, sem ronda a decorrer
  c.w.terminate(); const t1 = Date.now();
  await sleep(Math.max(0, 12000 - (Date.now() - t1)));
  check('purga em lobby por temporizador: o lugar da Carla foi apagado depois de PURGE_AFTER_S (sem iniciar ronda)', srv.log().includes('purga em lobby'));
  const c2 = await joinP(p, ready.room, 'Carla', c.j.pid);
  check('o pid da Carla já não existe: volta como jogador novo (pub diferente)', c2.j && c2.j.t === 'joined' && c2.j.pub !== c.j.pub);
  for (const w of [a.w, b2.w, c2.w, h]) w.close(); srv.stop();
}

// 2) tolerância real: GONE_AFTER_S=150 por omissão; o ecrã bloqueado 60 s continua listado
async function ecraBloqueado() {
  console.log('— Ecrã bloqueado durante 60 s (GONE_AFTER_S=150 por omissão) —');
  const p = 3802, srv = await startServer(p, {});
  const { h, ready } = await host(p);
  const a = await joinP(p, ready.room, 'Ana'), b = await joinP(p, ready.room, 'Bruno');
  b.w.terminate(); const t0 = Date.now();
  await sleep(60000);
  const s = last(h, 'h:state');
  check('60 s sem ligação: continua listado e contado no host', s.players.some(x => x.name === 'Bruno' && !x.conn) && s.total === 2, `${((Date.now() - t0) / 1000).toFixed(0)} s, total=${s.total}`);
  const b2 = await joinP(p, ready.room, 'Bruno', b.j.pid);
  check('volta ao fim de 60 s com o mesmo lugar', b2.j && b2.j.pub === b.j.pub);
  for (const w of [a.w, b2.w, h]) w.close(); srv.stop();
}

// 3) reinício do servidor com rooms.json: a regra mantém-se
async function reinicio() {
  console.log('— Reinício do servidor (rooms.json) —');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fibra-fant-'));
  const env = { GONE_AFTER_S: '3', PURGE_AFTER_S: '9', DATA_DIR: dataDir };
  let srv = await startServer(3803, env);
  const { h, ready } = await host(3803);
  const a = await joinP(3803, ready.room, 'Ana'), b = await joinP(3803, ready.room, 'Bruno'), c = await joinP(3803, ready.room, 'Carla');
  await waitHost(h, s => s.players.length === 3);
  c.w.terminate(); await sleep(2500);    // Carla desligada antes do reinício
  srv.stop(); [a.w, b.w, h].forEach(w => { try { w.terminate(); } catch (e) {} });
  await sleep(500);
  srv = await startServer(3804, env);
  const h2 = await open(3804); J(h2, { t: 'host:create', room: ready.room, key: ready.key }); await wait(h2, m => m.t === 'h:ready');
  const s0 = await waitHost(h2, s => s.players.length >= 1, 3000);
  check('depois do reinício os lugares guardados estão restaurados (dentro da tolerância)', s0 && s0.players.length >= 2, 'jogadores=' + (s0 && s0.players.length));
  const a2 = await joinP(3804, ready.room, 'Ana', a.j.pid);     // só a Ana volta
  const s = await waitHost(h2, x => x.players.length === 1, 9000);
  check('passada a tolerância, quem não voltou deixa de aparecer; a Ana (voltou) mantém-se', s && s.players.length === 1 && s.players[0].name === 'Ana' && s.total === 1, s && hostNames(h2));
  const r = await waitRoster(a2.w, x => x.n === 1, 3000);
  check('o roster do telemóvel também respeita a regra depois do reinício', r && r.n === 1 && r.names[0] === 'Ana', r && JSON.stringify(r));
  await sleep(10000);
  check('a purga em lobby também corre depois do reinício', srv.log().includes('purga em lobby'));
  [a2.w, h2].forEach(w => w.close()); srv.stop();
}

await Promise.all([fantasma(), ecraBloqueado(), reinicio()]);
const bad = results.filter(r => !r.ok);
console.log(`\nFantasmas: ${results.length - bad.length}/${results.length} verificações OK`);
process.exit(bad.length ? 1 : 0);
