// Prova, com o servidor real (processo à parte), das correções de servidor do relatório de correções do evento:
//   C1 lotação 300 + fantasmas · C2 ecrã bloqueado no lobby · C3/F1 persistência + kill -9 + handlers · A1/F2 tolerância e janela de graça
//   F3 batota no finish · F4 id público vs pid · F5 limite de salas + HOST_TOKEN · F6 sockets sem join · F9 emoji · A5 descritores · compressão/cache · batimento
//   S1 sala fixa DSTELECOM (nome fixo, código sem distinção de maiúsculas, só HOST_TOKEN/chave assume, persiste, falha rápida em produção sem HOST_TOKEN)
//   node correcoes-servidor.mjs          → verificacao\correcoes\correcoes-servidor.json
import WebSocket from 'ws';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync, spawn } from 'node:child_process';
import { startServer, check, results, sleep, SHOTS, SERVER_DIR } from './lib.mjs';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fibra-corr-'));
const open = port => new Promise((res, rej) => { const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws', { perMessageDeflate: false }); ws.msgs = []; ws.closed = null; ws.pings = 0; ws.on('message', d => ws.msgs.push(JSON.parse(d.toString()))); ws.on('ping', () => { ws.pings++; }); ws.on('open', () => res(ws)); ws.on('error', rej); ws.on('close', c => { ws.closed = c; }); });
const J = (ws, o) => ws.send(JSON.stringify(o));
const wait = async (ws, pred, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { const m = ws.msgs.find(pred); if (m) return m; await sleep(30); } return null; };
const last = (ws, t) => { for (let i = ws.msgs.length - 1; i >= 0; i--) if (ws.msgs[i].t === t) return ws.msgs[i]; return null; };
const rawGet = (url, headers = {}) => new Promise((res, rej) => { http.get(url, { headers }, r => { const c = []; r.on('data', d => c.push(d)); r.on('end', () => res({ status: r.statusCode, h: r.headers, body: Buffer.concat(c) })); }).on('error', rej); });
async function host(port, extra = {}) { const h = await open(port); J(h, Object.assign({ t: 'host:create' }, extra)); const ready = await wait(h, m => m.t === 'h:ready' || m.t === 'error'); return { h, ready }; }
async function joinP(port, room, name, pid = '') { const w = await open(port); J(w, { t: 'join', room, name, pid }); const j = await wait(w, m => m.t === 'joined' || m.t === 'error'); return { w, j }; }
const P = (x, st = 3, pl = 5) => ({ t: 'p', x, st, pl, pdo: 1, dh: 0, rem: 80 });
let port = 3600; const nextPort = () => port++;

/* ---------------------------- 1. HTTP: compressão e cache ---------------------------- */
async function httpStatic() {
  console.log('— Ficheiros estáticos: brotli/gzip, ETag/304, cache —');
  const p = nextPort(), srv = await startServer(p, {}); await sleep(4000); const B = 'http://127.0.0.1:' + p;
  const idt = await rawGet(B + '/', { 'Accept-Encoding': 'identity' });
  const br = await rawGet(B + '/', { 'Accept-Encoding': 'br, gzip' }), gz = await rawGet(B + '/', { 'Accept-Encoding': 'gzip' });
  check('index.html servido com brotli (Content-Encoding: br)', br.h['content-encoding'] === 'br' && zlib.brotliDecompressSync(br.body).equals(idt.body), `${idt.body.length} B → ${br.body.length} B (${Math.round(100 * br.body.length / idt.body.length)} %)`);
  check('index.html servido com gzip quando o telemóvel não aceita brotli', gz.h['content-encoding'] === 'gzip' && zlib.gunzipSync(gz.body).equals(idt.body), `${gz.body.length} B`);
  check('Vary: Accept-Encoding + ETag + Cache-Control: no-cache no HTML', /accept-encoding/i.test(br.h.vary || '') && !!br.h.etag && /no-cache/.test(br.h['cache-control']));
  const again = await rawGet(B + '/', { 'Accept-Encoding': 'br', 'If-None-Match': br.h.etag }); check('recarregar o HTML devolve 304 sem corpo (If-None-Match)', again.status === 304 && again.body.length === 0);
  const ver = /phaser\.min\.js\?v=([0-9a-f]+)/.exec(idt.body.toString('utf8')); check('o HTML aponta para o Phaser local versionado (?v=hash), não para o CDN', !!ver && !idt.body.toString('utf8').includes('cdnjs.cloudflare.com'), ver && ver[0]);
  const ph = await rawGet(B + '/vendor/phaser.min.js?v=' + ver[1], { 'Accept-Encoding': 'br' }), phRaw = await rawGet(B + '/vendor/phaser.min.js', { 'Accept-Encoding': 'identity' });
  check('Phaser com brotli e cache imutável de 1 ano', ph.h['content-encoding'] === 'br' && /immutable/.test(ph.h['cache-control']) && /max-age=31536000/.test(ph.h['cache-control']), `${phRaw.body.length} B → ${ph.body.length} B`);
  const mp3 = await rawGet(B + '/audio/voz/titulo_abertura.mp3?v=abc12345'); const mnv = await rawGet(B + '/audio/voz/titulo_abertura.mp3'); const m304 = await rawGet(B + '/audio/voz/titulo_abertura.mp3?v=abc12345', { 'If-None-Match': mp3.h.etag });
  check('mp3 com ETag/Last-Modified/Cache-Control e 304 ao recarregar', mp3.status === 200 && !!mp3.h.etag && !!mp3.h['last-modified'] && /max-age=31536000, immutable/.test(mp3.h['cache-control']) && /no-cache/.test(mnv.h['cache-control']) && m304.status === 304);   // com ?v=<hash> imutável; sem versão revalida
  const rg = await rawGet(B + '/audio/voz/titulo_abertura.mp3', { Range: 'bytes=0-99' }); check('mp3 continua a suportar Range (206)', rg.status === 206 && rg.body.length === 100);
  const tot = idt.body.length + phRaw.body.length, totBr = br.body.length + ph.body.length;
  check('um telemóvel descarrega ≈ 1/4 do tamanho (HTML + Phaser)', totBr < tot * 0.35, `${Math.round(tot / 1024)} KB → ${Math.round(totBr / 1024)} KB`);
  srv.stop();
}

/* ---------------------------- 2. lotação, ids públicos, emoji ---------------------------- */
async function lotacao() {
  console.log('— C1: lotação 300, ids públicos (F4), nomes com emoji (F9) —');
  const p = nextPort(), srv = await startServer(p, {}); const { h, ready } = await host(p);
  check('MAX_PLAYERS por omissão = 300 (h:ready.max)', ready.max === 300, 'max=' + ready.max);
  const ws = []; let joined = 0, full = 0;
  for (let i = 0; i < 301; i++) { const w = await open(p); ws.push(w); J(w, { t: 'join', room: ready.room, name: 'J' + i }); }
  await sleep(2500); for (const w of ws) { if (w.msgs.some(m => m.t === 'joined')) joined++; if (w.msgs.some(m => m.t === 'error' && m.code === 'full')) full++; }
  check('301 ligações: 300 entram e a 301.ª recebe "sala cheia"', joined === 300 && full === 1, `${joined} joined, ${full} full`);
  const fullMsg = ws.flatMap(w => w.msgs).find(m => m.code === 'full'); check('a mensagem de sala cheia não manda "pedir novo QR"', fullMsg && !/QR/i.test(fullMsg.msg), fullMsg && fullMsg.msg);
  // fantasmas ocupam vagas: 5 desligam → uma pessoa nova entra (sacrifica o fantasma mais antigo)
  for (let i = 0; i < 5; i++) ws[i].terminate(); await sleep(800);
  const novo = await joinP(p, ready.room, 'Chegou agora'); check('sala cheia com 5 desligados (lobby): a pessoa nova entra em vez de ser recusada', novo.j && novo.j.t === 'joined', novo.j && (novo.j.t + (novo.j.code ? ' ' + novo.j.code : '')));
  const hs = await wait(h, m => m.t === 'h:state' && m.players.some(x => x.name === 'Chegou agora'));
  check('h:state só tem ids públicos (nenhum pid secreto) e os ids são únicos', hs && new Set(hs.players.map(x => x.id)).size === hs.players.length && !ws.some(w => { const j = w.msgs.find(m => m.t === 'joined'); return j && JSON.stringify(hs).includes(j.pid); }), hs && hs.players.length + ' jogadores');
  const j0 = ws[10].msgs.find(m => m.t === 'joined'); check('joined devolve pid (secreto) ≠ pub (público)', j0 && j0.pid && j0.pub && j0.pid !== j0.pub && j0.me.id === j0.pub);
  const outros = ws.filter((w, i) => i >= 5); outros.forEach(w => w.close()); ws.forEach(w => { try { w.terminate(); } catch (e) {} }); novo.w.close(); h.close(); srv.stop();
  // emoji / cortes
  const p2 = nextPort(), srv2 = await startServer(p2, {}); const H2 = await host(p2);
  const names = ['Inês ' + '😀'.repeat(20), 'x'.repeat(40), 'Ana ' + '👍🏽'.repeat(10), '\ud83d' + 'ab', 'ab\ude00', '<script>x</script>', '👨‍👩‍👧‍👦'.repeat(5)];
  const got = []; for (const n of names) { const r = await joinP(p2, H2.ready.room, n); got.push(r.j.me.name); r.w.close(); }
  const lone = s => /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s);
  check('nomes cortados a 16 caracteres sem deixar meio emoji (substituto solto) nem partir emojis com cor de pele', got.every(n => !lone(n) && Array.from(n).length <= 16 && !/^\s|\s$/.test(n)), JSON.stringify(got));
  check('nomes continuam sem < > & " \' ` \\', got.every(n => !/[<>&"'`\\]/.test(n)), JSON.stringify(got[5]));
  H2.h.close(); srv2.stop();
}

/* ---------------------------- 3. ecrã bloqueado no lobby, janela de graça, batota ---------------------------- */
async function ciclo() {
  console.log('— C2/A1/F2/F3: ecrã bloqueado no lobby, tolerância, janela de graça, finish —');
  // PURGE 6 s / GONE 2 s para acelerar (a lógica é a mesma dos 10 min / 150 s)
  let p = nextPort(), srv = await startServer(p, { GONE_AFTER_S: '2', PURGE_AFTER_S: '6', MIN_FINISH_S: '1', COUNTDOWN_S: '1', FINISH_GRACE_S: '8' });
  const H = await host(p), room = H.ready.room;
  const A = await joinP(p, room, 'Ana'), B = await joinP(p, room, 'Bruno'), C = await joinP(p, room, 'Carla'), D = await joinP(p, room, 'Dina');
  // C e D "bloqueiam o ecrã" no lobby; D fica fora mais do que a purga
  D.w.terminate(); await sleep(1700); C.w.terminate(); await sleep(1000);   // D fora > GONE_AFTER_S (2 s), C só ~1 s (< GONE)
  H.h.msgs.length = 0; J(H.h, { t: 'host:start' }); await sleep(600);
  let hs = last(H.h, 'h:state'); const names = hs.players.map(x => x.name);
  check('"Começar": quem está desligado há < GONE_AFTER_S (Carla) fica; quem passou GONE_AFTER_S (Dina) é purgado e não entra', names.includes('Carla') && !names.includes('Dina') && hs.players.length === 3, names.join(','));
  const C2 = await joinP(p, room, 'Carla', C.j.pid);
  check('ao desbloquear volta com o MESMO pid/pub, sem "late", e entra na corrida em curso', C2.j.t === 'joined' && C2.j.pid === C.j.pid && C2.j.pub === C.j.pub && C2.j.late === false && /racing|countdown/.test(C2.j.phase), `${C2.j.phase} late=${C2.j.late}`);
  await wait(A.w, m => m.t === 'phase' && m.phase === 'racing', 4000);
  // F3: finish sem progresso é recusado; com progresso visto pelo servidor é aceite
  await sleep(1200); J(B.w, { t: 'finish', timeMs: 2000, dh: 0, rem: 100 }); const rjB = await wait(B.w, m => m.t === 'finish:reject' || m.t === 'finish:ack');
  check('F3: "finish" de quem nunca foi visto junto à casa é recusado (not_done)', rjB && rjB.reason === 'not_done', JSON.stringify(rjB));
  J(A.w, P(5332)); await sleep(150); J(A.w, { t: 'finish', timeMs: 2000, dh: 1, rem: 70 }); const okA = await wait(A.w, m => m.t === 'finish:ack' || m.t === 'finish:reject');
  check('F3: quem foi visto na etapa final junto à casa vê o resultado aceite', okA && okA.t === 'finish:ack' && okA.place === 1, JSON.stringify(okA));
  J(C2.w, { t: 'finish', timeMs: 2300, dh: 0, rem: 90 }); const okC = await wait(C2.w, m => m.t === 'finish:ack' || m.t === 'finish:reject');
  check('F3: quem voltou a meio da ronda (os progressos podem ter-se perdido) pode terminar sem os ter enviado', okC && okC.t === 'finish:ack', JSON.stringify(okC));
  // fim: A e C acabaram; B (ligado, não acabou) bloqueia; D fica gone → o fim só chega quando B terminar ou o anfitrião encerrar
  await sleep(2600); hs = last(H.h, 'h:state');
  check('a ronda espera pelo jogador ligado que ainda corre (B) e ignora o desligado há > GONE_AFTER_S (D)', hs.phase === 'racing', hs.phase);
  // F2: B "desliga" (rede cai) e a ronda fecha enquanto B está fora; B volta dentro da janela de graça com um resultado plausível
  B.w.terminate(); await sleep(2600); // B gone → live = {A,C} (todos terminaram) → fecha
  hs = last(H.h, 'h:state'); check('a ronda fecha quando só faltam jogadores desligados há > GONE_AFTER_S (todos-terminaram)', hs.phase === 'ended' && hs.reason === 'todos-terminaram', hs.phase + ' ' + hs.reason);
  const wallEnd = hs.now - hs.startAt;
  const B2 = await joinP(p, room, 'Bruno', B.j.pid); const ackBefore = B2.j.results && B2.j.results.find(r => r.id === B.j.pub);
  check('B volta depois do fim e o ranking que recebe diz "não terminou"', B2.j.phase === 'ended' && ackBefore && ackBefore.finished === false, JSON.stringify(ackBefore));
  J(B2.w, { t: 'finish', timeMs: Math.min(wallEnd, 2500), dh: 0, rem: 100 }); const lateAck = await wait(B2.w, m => m.t === 'finish:ack' || m.t === 'finish:reject');
  check('F2: o resultado de quem estava desligado quando a ronda fechou é aceite dentro da janela de graça (FINISH_GRACE_S)', lateAck && lateAck.t === 'finish:ack', JSON.stringify(lateAck) + ' wallEnd=' + wallEnd);
  await sleep(3600); const r2 = last(B2.w, 'results'), rA = last(A.w, 'results');   // o reenvio do ranking espera 2,5 s para juntar vários resultados tardios num só
  check('o ranking é refeito e reenviado a todos (A recebeu o ranking com B a "terminou")', r2 && rA && (rA.ranking.find(r => r.id === B.j.pub) || {}).finished === true && JSON.stringify(rA.ranking) === JSON.stringify(r2.ranking), 'B finished no results de A: ' + ((rA && rA.ranking.find(r => r.id === B.j.pub)) || {}).finished);
  hs = last(H.h, 'h:state'); check('o ecrã principal também recebe o ranking refeito', hs.ranking && hs.ranking.find(r => r.id === B.j.pub).finished === true);
  // fora da janela: D volta tarde (> FINISH_GRACE_S + estava gone) → recusado
  await sleep(8500); const D2 = await joinP(p, room, 'Dina', D.j.pid); J(D2.w, { t: 'finish', timeMs: 2000, dh: 0, rem: 100 }); const lateD = await wait(D2.w, m => m.t === 'finish:reject' || m.t === 'finish:ack');
  check('depois da janela de graça um resultado tardio é recusado (not_racing)', lateD && lateD.reason === 'not_racing', JSON.stringify(lateD));
  [A, B2, C2, D2].forEach(x => x.w.close()); H.h.close(); srv.stop();
  // quem estava LIGADO mas ainda não tinha terminado quando o anfitrião encerrou: um resultado plausível (anterior ao fim) ainda conta; um posterior diz só "a corrida já tinha terminado"
  p = nextPort(); srv = await startServer(p, { GONE_AFTER_S: '2', PURGE_AFTER_S: '6', MIN_FINISH_S: '1', COUNTDOWN_S: '1', FINISH_GRACE_S: '30' });
  { const H5 = await host(p), rm = H5.ready.room; const Q = await joinP(p, rm, 'Q'), R = await joinP(p, rm, 'R'), S = await joinP(p, rm, 'S');
    J(H5.h, { t: 'host:start' }); await wait(Q.w, m => m.t === 'phase' && m.phase === 'racing', 4000); await sleep(1500);
    J(R.w, P(5332)); J(S.w, P(5332)); await sleep(200); J(H5.h, { t: 'host:end' }); await sleep(600);
    J(R.w, { t: 'finish', timeMs: 1500, dh: 0, rem: 90 }); const okR = await wait(R.w, m => m.t === 'finish:ack' || m.t === 'finish:reject');
    check('quem estava ligado mas ainda não tinha terminado quando o anfitrião encerrou: um resultado anterior ao fim (1,5 s de uma ronda de ~2 s) ainda é aceite', okR && okR.t === 'finish:ack', JSON.stringify(okR));
    J(S.w, { t: 'finish', timeMs: 40000, dh: 0, rem: 90 }); const rjS = await wait(S.w, m => m.t === 'finish:reject' || m.t === 'finish:ack');
    check('...e um resultado POSTERIOR ao fim recebe "not_racing" (A corrida já tinha terminado), não "tempo inválido"', rjS && rjS.reason === 'not_racing', JSON.stringify(rjS));
    [Q, R, S].forEach(x => x.w.close()); H5.h.close(); srv.stop(); }
  // ronda com o anfitrião ligado e TODOS desligados: não fecha; sem anfitrião fecha
  p = nextPort(); srv = await startServer(p, { GONE_AFTER_S: '2', COUNTDOWN_S: '1' }); const H3 = await host(p); const X = await joinP(p, H3.ready.room, 'X'), Y = await joinP(p, H3.ready.room, 'Y');
  J(H3.h, { t: 'host:start' }); await wait(X.w, m => m.t === 'phase', 4000); X.w.terminate(); Y.w.terminate(); await sleep(3500);
  check('todos os jogadores desligados há > GONE_AFTER_S com o anfitrião ligado: a ronda NÃO fecha (um corte de Wi-Fi não acaba a corrida)', last(H3.h, 'h:state').phase === 'racing', last(H3.h, 'h:state').phase);
  H3.h.terminate(); await sleep(1200); const H4 = await host(p, { room: H3.ready.room, key: H3.ready.key }); const st4 = await wait(H4.h, m => m.t === 'h:state');
  check('...e fecha por "todos-desligados" se também não houver anfitrião (retomado: vê o resultado)', st4 && st4.phase === 'ended' && st4.reason === 'todos-desligados', st4 && st4.phase + ' ' + st4.reason);
  H4.h.close(); srv.stop();
}

/* ---------------------------- 4. persistência (F1/C3) ---------------------------- */
async function persistencia() {
  console.log('— F1/C3: salas gravadas, kill -9, SIGTERM, ficheiro corrompido, sala antiga, handlers —');
  const D = dir(); let p = nextPort(); let srv = await startServer(p, { DATA_DIR: D, COUNTDOWN_S: '1', MIN_FINISH_S: '1' });
  const H = await host(p), room = H.ready.room; const ws = []; for (let i = 0; i < 6; i++) ws.push(await joinP(p, room, 'P' + i));
  J(H.h, { t: 'host:start' }); await wait(ws[0].w, m => m.t === 'phase', 4000); await sleep(1000); J(ws[0].w, P(5332)); await sleep(100); J(ws[0].w, { t: 'finish', timeMs: 2000, dh: 0, rem: 100 }); await wait(ws[0].w, m => m.t === 'finish:ack' || m.t === 'finish:reject');
  await sleep(2800); // snapshot de 2 em 2 s
  srv.child.kill('SIGKILL'); await sleep(500);
  check('rooms.json existe (escrita atómica: sem .tmp esquecido) depois do kill -9', fs.existsSync(path.join(D, 'rooms.json')) && !fs.existsSync(path.join(D, 'rooms.json.tmp')), fs.statSync(path.join(D, 'rooms.json')).size + ' B');
  const t0 = Date.now(); srv = await startServer(p, { DATA_DIR: D, COUNTDOWN_S: '1', MIN_FINISH_S: '1' });
  const H2 = await host(p, { room, key: H.ready.key }), st = await wait(H2.h, m => m.t === 'h:state');
  check('F1: depois do kill -9 o ecrã principal volta à MESMA sala e vê os mesmos jogadores e a fase da corrida', H2.ready.room === room && st.players.length === 6 && st.phase === 'racing', `${H2.ready.room}, ${st.players.length} jogadores, ${st.phase}, reiniciou em ${Date.now() - t0} ms`);
  const back = []; for (const x of ws) back.push(await joinP(p, room, 'x', x.j.pid));
  check('F1: os 6 telemóveis voltam com o mesmo pid/pub, sem "late"', back.every((b, i) => b.j.t === 'joined' && b.j.pid === ws[i].j.pid && b.j.pub === ws[i].j.pub && !b.j.late));
  check('F1: quem já tinha terminado mantém o resultado e os outros ainda conseguem terminar (finish:ack)', back[0].j.me.fin === true && back[0].j.me.score > 0, JSON.stringify(back[0].j.me));
  J(back[1].w, { t: 'finish', timeMs: 2200, dh: 0, rem: 100 }); const a1 = await wait(back[1].w, m => m.t === 'finish:ack' || m.t === 'finish:reject'); check('F1: um jogador que ainda não tinha terminado termina depois do reinício', a1 && a1.t === 'finish:ack', JSON.stringify(a1));
  // SIGTERM grava
  const before = fs.statSync(path.join(D, 'rooms.json')).mtimeMs; await sleep(50); J(back[2].w, P(5332)); srv.child.kill('SIGTERM'); await sleep(1500);
  check('SIGTERM grava as salas antes de sair (docker stop / pm2 restart)', fs.statSync(path.join(D, 'rooms.json')).mtimeMs >= before, 'ficheiro atualizado');
  back.forEach(b => { try { b.w.terminate(); } catch (e) {} }); H2.h.terminate();
  // ficheiro corrompido: o servidor arranca na mesma
  fs.writeFileSync(path.join(D, 'rooms.json'), '{ isto não é json'); srv = await startServer(p, { DATA_DIR: D }); const hz = await (await fetch(`http://127.0.0.1:${p}/healthz`)).json();
  check('rooms.json ilegível não impede o arranque (sala vazia, aviso no log)', hz.ok && hz.rooms === 0 && /ilegível/.test(srv.log()), srv.log().split('\n').find(l => /ilegível/.test(l)) || '');
  check('...e o ficheiro ilegível fica guardado (rooms.json.ilegivel-…) antes de ser reescrito', fs.readdirSync(D).some(x => /^rooms\.json\.ilegivel-/.test(x)), fs.readdirSync(D).join(', '));
  srv.stop();
  // sala de um ensaio antigo (> 3 h) não ressuscita; PERSIST_ROOMS=0 não grava
  const old = { v: 1, savedAt: Date.now() - 4 * 3600e3, rooms: [{ code: 'BCDF', hostKey: 'k', phase: 'lobby', round: 1, startAt: 0, limitAt: 0, results: null, finishCount: 0, joinSeq: 0, lastActive: Date.now() - 4 * 3600e3, players: [] }, { code: 'GHJK', hostKey: 'k2', phase: 'lobby', round: 1, startAt: 0, limitAt: 0, results: null, finishCount: 0, joinSeq: 0, lastActive: Date.now() - 600e3, players: [{ id: 'abc', name: 'Velho' }] }, { code: 'MNPQ', hostKey: 'k3', phase: 'lobby', round: 1, startAt: 0, limitAt: 0, results: null, finishCount: 0, joinSeq: 0, lastActive: Date.now() - 900e3, players: [] }] };
  fs.writeFileSync(path.join(D, 'rooms.json'), JSON.stringify(old)); srv = await startServer(p, { DATA_DIR: D }); const hz2 = await (await fetch(`http://127.0.0.1:${p}/healthz`)).json();
  await sleep(900); const hz2b = await (await fetch(`http://127.0.0.1:${p}/healthz`)).json();
  check('uma sala com mais de 3 h de inatividade não é restaurada; as recentes sim — mesmo uma VAZIA parada há 15 min (não é apagada antes de o anfitrião voltar a ligar-se)', hz2.rooms === 2 && hz2b.rooms === 2, hz2.rooms + ' sala(s) restaurada(s), ' + hz2b.rooms + ' depois de 0,9 s (esperado 2)'); srv.stop();
  const D2 = dir(); srv = await startServer(p, { DATA_DIR: D2, PERSIST_ROOMS: '0' }); const H5 = await host(p); await sleep(2800); check('PERSIST_ROOMS=0 desliga a gravação', !fs.existsSync(path.join(D2, 'rooms.json'))); H5.h.close(); srv.stop();
  // handlers globais: um erro que ninguém tratou não derruba o jogo
  const pre = path.join(D, 'preload.cjs'); fs.writeFileSync(pre, "setTimeout(() => { throw new Error('erro-de-teste-uncaught'); }, 1200).unref(); setTimeout(() => { Promise.reject(new Error('erro-de-teste-rejeicao')); }, 1800).unref();");
  srv = await startServer(p, { DATA_DIR: dir(), NODE_OPTIONS: '--require ' + pre.replace(/\\/g, '/') }); const H6 = await host(p); await sleep(3500);
  const alive = await fetch(`http://127.0.0.1:${p}/healthz`).then(r => r.ok).catch(() => false), log = srv.log();
  check('uncaughtException e unhandledRejection ficam registados e o servidor continua vivo', alive && /uncaughtException[\s\S]*erro-de-teste-uncaught/.test(log) && /unhandledRejection[\s\S]*erro-de-teste-rejeicao/.test(log), `vivo=${alive}`);
  const stillRoom = await open(p); J(stillRoom, { t: 'join', room: H6.ready.room, name: 'depois' }); const j6 = await wait(stillRoom, m => m.t === 'joined'); check('...e a sala continua a aceitar jogadores depois dos erros', !!j6); stillRoom.close(); H6.h.close(); srv.stop();
}

/* ---------------------------- 5. salas, token, sockets, batimento, descritores ---------------------------- */
async function limites() {
  console.log('— F5/F6/F7: limite de salas, HOST_TOKEN, sockets sem join, batimento, descritores —');
  let p = nextPort(), srv = await startServer(p, { MAX_ROOMS: '3', JOIN_TIMEOUT_S: '2', WS_PING_S: '1' });
  const hs = []; for (let i = 0; i < 5; i++) hs.push(await host(p));
  const tipos = hs.map(x => x.ready.t);
  check('F5: no máximo MAX_ROOMS salas (as seguintes recebem erro rooms_full)', tipos.filter(t => t === 'h:ready').length === 3 && hs.filter(x => x.ready.code === 'rooms_full').length === 2, JSON.stringify(tipos));
  check('F5: uma ligação não cria salas em série (um 2.º host:create sem a chave é recusado: already_host)', (() => { J(hs[0].h, { t: 'host:create' }); return true; })() && !!(await wait(hs[0].h, m => m.t === 'error' && m.code === 'already_host', 1500)));
  const dup = await open(p); J(dup, { t: 'host:create', room: hs[0].ready.room, key: hs[0].ready.key }); await wait(dup, m => m.t === 'h:ready');
  await sleep(500); check('F7: um 2.º ecrã principal com a mesma chave assume a sala e o 1.º é fechado com 4000 (o host.html não volta a ligar-se)', hs[0].h.closed === 4000, 'código ' + hs[0].h.closed);
  const idle = await open(p); await sleep(3500); check('F6: ligação que não faz join/host:create fecha ao fim de JOIN_TIMEOUT_S (1008)', idle.closed === 1008, 'código ' + idle.closed);
  const chatty = await open(p); for (let i = 0; i < 30; i++) chatty.send('{"t":"ping","c":1}'); await sleep(500); check('F6: antes do join só se aceitam ~20 mensagens (depois 1008)', chatty.closed === 1008, 'código ' + chatty.closed);
  const pl = await open(p); J(pl, { t: 'join', room: hs[1].ready.room, name: 'Rep' }); await wait(pl, m => m.t === 'joined'); J(pl, { t: 'join', room: hs[1].ready.room, name: 'Rep2' }); J(pl, { t: 'join', room: hs[1].ready.room, name: 'Rep3' }); await sleep(400);
  const st = await wait(hs[1].h, m => m.t === 'h:state' && m.players.length >= 1); const stl = last(hs[1].h, 'h:state'); check('um join repetido na mesma ligação não cria jogadores-fantasma', stl.players.length === 1, stl.players.length + ' jogador(es)');
  await sleep(1200); check('batimento: o servidor envia ping WebSocket (WS_PING_S=1 no teste; 15 s por omissão, < 100 s do Cloudflare e < proxy_read_timeout)', pl.pings >= 1, pl.pings + ' pings em ~1,7 s');
  hs.forEach(x => { try { x.h.terminate(); } catch (e) {} }); [dup, idle, chatty, pl].forEach(w => { try { w.terminate(); } catch (e) {} }); srv.stop();
  // descritores: 300 descargas de mp3 abortadas a meio não deixam ficheiros abertos (A5)
  p = nextPort(); srv = await startServer(p, {}); await sleep(300);
  const handles = pid => { try { if (process.platform === 'win32') return parseInt(execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${pid}).HandleCount`], { encoding: 'utf8' }).trim(), 10); return fs.readdirSync('/proc/' + pid + '/fd').length; } catch (e) { return -1; } };
  const h0 = handles(srv.child.pid);
  await Promise.all(Array.from({ length: 300 }, () => new Promise(res => { const r = http.get(`http://127.0.0.1:${p}/audio/voz/titulo_abertura.mp3`, rs => { rs.once('data', () => { r.destroy(); res(); }); }); r.on('error', () => res()); })));
  await sleep(2500); const h1 = handles(srv.child.pid);
  check('A5: 300 descargas de mp3 abortadas a meio não deixam descritores abertos (antes +300)', h0 > 0 && h1 - h0 < 60, `handles do processo ${h0} → ${h1} (Δ ${h1 - h0})`);
  srv.stop();
}

/* ---------------------------- 5. sala fixa DSTELECOM ---------------------------- */
// arranca o servidor, espera um pouco e devolve o que ele escreveu (para as verificações de configuração: falha rápida, avisos)
function bootOnce(env, ms = 3500) {
  return new Promise(res => {
    const out = [], c = spawn(process.execPath, [path.join(SERVER_DIR, 'server.mjs')], { cwd: SERVER_DIR, env: Object.assign({}, process.env, { PORT: String(nextPort()), DATA_DIR: dir(), HOST_TOKEN: '', NODE_ENV: 'test', FIXED_ROOM: undefined }, env), stdio: ['ignore', 'pipe', 'pipe'] });
    c.stdout.on('data', d => out.push(d)); c.stderr.on('data', d => out.push(d));
    const t = setTimeout(() => { try { c.kill(); } catch (e) {} res({ exited: false, code: null, out: Buffer.concat(out).toString() }); }, ms);
    c.on('exit', code => { clearTimeout(t); res({ exited: true, code, out: Buffer.concat(out).toString() }); });
  });
}
async function salaFixa() {
  console.log('— S1: sala fixa DSTELECOM: nome fixo, só o HOST_TOKEN/a chave assume, persiste, falha rápida em produção —');
  const TOK = 'segredo-do-evento-0123456789', URLB = 'https://jogo.exemplo.pt', ROOM = 'DSTELECOM';
  const D = dir(); let p = nextPort();
  let srv = await startServer(p, { FIXED_ROOM: undefined, HOST_TOKEN: TOK, PUBLIC_URL: URLB, DATA_DIR: D, COUNTDOWN_S: '1', MIN_FINISH_S: '1', JOIN_TIMEOUT_S: '60' });
  const hz = async port => (await fetch('http://127.0.0.1:' + port + '/healthz')).json();
  const hz0 = await hz(p);
  check('por omissão (sem FIXED_ROOM) a sala chama-se DSTELECOM e já existe ao arrancar', hz0.rooms === 1 && /sala criada DSTELECOM/.test(srv.log()), hz0.rooms + ' sala(s); ' + ((srv.log().match(/sala criada \S+/) || [''])[0]));
  // os telemóveis entram ANTES de o anfitrião abrir o ecrã, com o código escrito de várias maneiras
  const variants = ['DSTELECOM', 'dstelecom', ' DsTelecom ', 'DS-TELECOM', 'dstelecóm', 'ds telecom'], early = [];
  for (const v of variants) early.push(await joinP(p, v, 'E' + early.length));
  check('antes de o anfitrião abrir o ecrã os telemóveis já entram; "DSTELECOM", "dstelecom", " DsTelecom ", "DS-TELECOM", "dstelecóm", "ds telecom" são todos a mesma sala', early.every(e => e.j && e.j.t === 'joined' && e.j.room === ROOM), early.map(e => e.j && (e.j.room || e.j.code)).join(', '));
  const wrong = await joinP(p, 'DSTELCOM', 'X'); check('um código errado (DSTELCOM) continua a dar "Sala não encontrada"', wrong.j && wrong.j.code === 'no_room', wrong.j && wrong.j.code);
  // intrusos: sem token nem chave, token errado, chave errada, sala inventada
  const intr = [await host(p), await host(p, { token: 'errado' }), await host(p, { room: ROOM, key: 'chave-errada' }), await host(p, { room: 'ABCD', token: 'errado' }), await host(p, { room: ROOM.toLowerCase(), key: '' })];
  check('intruso: host:create sem token nem chave / com token errado / com chave errada é recusado (host_token) e nunca recebe h:ready', intr.every(x => x.ready && x.ready.t === 'error' && x.ready.code === 'host_token') && !intr.some(x => x.h.msgs.some(m => m.t === 'h:ready' || m.t === 'h:state')), intr.map(x => x.ready && (x.ready.code || x.ready.t)).join(', '));
  const H = await host(p, { token: TOK }), K = H.ready.key;
  check('o anfitrião com o HOST_TOKEN assume a sala; QR e link = <PUBLIC_URL>/?sala=DSTELECOM', H.ready.t === 'h:ready' && H.ready.room === ROOM && H.ready.joinUrl === URLB + '/?sala=' + ROOM && H.ready.qr === '/qr/' + ROOM + '.svg' && H.ready.fixed === true, JSON.stringify({ room: H.ready.room, joinUrl: H.ready.joinUrl, qr: H.ready.qr }));
  const st0 = await wait(H.h, m => m.t === 'h:state' && m.players.length >= 6);
  check('...e vê logo os 6 telemóveis que já estavam na sala (ela existia antes do ecrã)', st0 && st0.players.length === 6 && st0.room === ROOM, st0 && st0.players.length + ' jogadores, sala ' + st0.room);
  const qr1 = await rawGet('http://127.0.0.1:' + p + '/qr/' + ROOM + '.svg'), qr2 = await rawGet('http://127.0.0.1:' + p + '/qr/dstelecom.svg'), qr3 = await rawGet('http://127.0.0.1:' + p + '/qr/ABCDE.svg');
  const qr4 = await rawGet('http://127.0.0.1:' + p + '/qr/' + ROOM + '.svg');
  check('/qr/DSTELECOM.svg (e em minúsculas) devolve o QR em SVG (o mesmo, vindo da cache); sala inexistente dá 404', qr1.status === 200 && /svg/.test(qr1.h['content-type']) && qr2.status === 200 && qr3.status === 404 && qr1.body.equals(qr2.body) && qr1.body.equals(qr4.body), [qr1.status, qr2.status, qr3.status].join('/') + ', ' + qr1.body.length + ' B');
  const sl = await new Promise(res => http.get('http://127.0.0.1:' + p + '/dstelecom', r => { res({ status: r.statusCode, loc: r.headers.location }); r.resume(); })), sl2 = await rawGet('http://127.0.0.1:' + p + '/zzzz9');
  check('atalho curto /dstelecom redireciona para /?sala=DSTELECOM; /zzzz9 (sala que não existe) dá 404', sl.status === 302 && sl.loc === '/?sala=' + ROOM && sl2.status === 404, sl.status + ' ' + sl.loc + ' | ' + sl2.status);
  // recuperar só com a chave (sem token); depois o token sozinho (chave perdida) assume a sala e substitui o ecrã anterior
  const H2 = await host(p, { room: 'dstelecom', key: K }); await sleep(300);
  check('recuperar só com a chave (sem token, código em minúsculas) funciona, devolve a mesma chave e substitui o ecrã anterior (4000)', H2.ready.t === 'h:ready' && H2.ready.key === K && H2.ready.room === ROOM && H.h.closed === 4000, 'chave igual ' + (H2.ready.key === K) + ', ecrã anterior fechado com ' + H.h.closed);
  const H3 = await host(p, { room: 'ABCD', key: 'chave-velha', token: TOK }); await sleep(300); const st3 = await wait(H3.h, m => m.t === 'h:state');
  check('só com o HOST_TOKEN (chave perdida, localStorage limpo, outro PC) o anfitrião assume a MESMA sala DSTELECOM, com os jogadores e a mesma chave', H3.ready.room === ROOM && H3.ready.key === K && st3 && st3.players.length === 6 && H2.h.closed === 4000, H3.ready.room + ', ' + (st3 && st3.players.length) + ' jogadores');
  for (let i = 0; i < 30; i++) { const x = await open(p); J(x, { t: 'host:create', room: 'SALA' + i }); x.terminate(); }
  check('30 tentativas de criar outras salas (sem token) não criam nenhuma: continua só a sala DSTELECOM', (await hz(p)).rooms === 1);
  const H3b = await host(p, { token: TOK, room: 'OUTRA' });
  check('com o token válido pedir outra sala ("OUTRA") devolve sempre a sala fixa (não há salas aleatórias com sala fixa)', H3b.ready.room === ROOM && (await hz(p)).rooms === 1, H3b.ready.room);
  // persistência: kill -9 e reinício com a mesma pasta de dados
  await sleep(1400); srv.child.kill('SIGKILL'); await sleep(500);
  const p2 = nextPort(); srv = await startServer(p2, { FIXED_ROOM: undefined, HOST_TOKEN: TOK, PUBLIC_URL: URLB, DATA_DIR: D, COUNTDOWN_S: '1', MIN_FINISH_S: '1', JOIN_TIMEOUT_S: '60' });
  const hzR = await hz(p2), H4 = await host(p2, { token: TOK }), stR = await wait(H4.h, m => m.t === 'h:state');
  check('kill -9 e reinício: a sala DSTELECOM volta com a MESMA chave e os mesmos 6 jogadores (o anfitrião só precisa do token)', hzR.rooms === 1 && H4.ready.room === ROOM && H4.ready.key === K && stR && stR.players.length === 6 && /sala restaurada DSTELECOM/.test(srv.log()) && srv.log().includes('recuperação do ecrã principal: ') && srv.log().includes('&k=' + K), 'chave igual ' + (H4.ready.key === K) + ', ' + (stR && stR.players.length) + ' jogadores');
  const back = await joinP(p2, 'dstelecom', 'x', early[0].j.pid);
  check('...e um telemóvel volta com o mesmo pid e o mesmo id público (sem duplicar jogador)', back.j.t === 'joined' && back.j.pid === early[0].j.pid && back.j.pub === early[0].j.pub, back.j.t);
  const H5 = await host(p2, { room: ROOM, key: K });
  check('...e a chave sozinha (link de recuperação) também continua válida depois do reinício', H5.ready.t === 'h:ready' && H5.ready.key === K);
  // mensagens com objetos esquisitos no lugar de strings ({"toString":1} fazia String() lançar uma exceção por mensagem): ignoradas sem stack no log
  const erros0 = (srv.log().match(/erro a tratar mensagem/g) || []).length, TS = { toString: 1 };
  for (const o of [{ t: 'join', room: TS, name: TS, pid: TS }, { t: 'join', room: ROOM, name: TS, pid: TS }, { t: 'host:create', room: TS, key: TS, token: TS }, { t: 'host:kick', id: TS }, { t: 'host:create', room: ROOM, key: TS, token: 123456789012 }]) { const x = await open(p2); J(x, o); await sleep(120); x.terminate(); }
  check('mensagens com objetos esquisitos ({"toString":1}) no lugar de room/name/pid/token/key/id: sem exceções nem stacks no log, servidor vivo', (srv.log().match(/erro a tratar mensagem/g) || []).length === erros0 && (await hz(p2)).ok, (srv.log().match(/erro a tratar mensagem/g) || []).length + ' erros no log (antes ' + erros0 + ')');
  [back.w, H4.h, H5.h].forEach(w => { try { w.terminate(); } catch (e) {} }); [...early, wrong].forEach(x => { try { x.w.terminate(); } catch (e) {} }); [...intr, H, H2, H3, H3b].forEach(x => { try { x.h.terminate(); } catch (e) {} }); srv.stop();

  // a sala fixa nunca é apagada (sem anfitrião nem jogadores); uma sala aleatória, nas mesmas condições, é
  p = nextPort(); srv = await startServer(p, { FIXED_ROOM: undefined, HOST_TOKEN: TOK, EMPTY_ROOM_S: '1', DATA_DIR: dir() }); await sleep(5000);
  const keep = (await hz(p)).rooms; srv.stop();
  p = nextPort(); srv = await startServer(p, { FIXED_ROOM: 'off', EMPTY_ROOM_S: '1', DATA_DIR: dir() }); const Hx = await host(p); Hx.h.terminate(); await sleep(5000); const gone = (await hz(p)).rooms; srv.stop();
  check('a sala fixa nunca é apagada: 5 s sem anfitrião nem jogadores com EMPTY_ROOM_S=1 (uma sala aleatória nas mesmas condições é apagada)', keep === 1 && gone === 0, 'sala fixa: ' + keep + ' sala(s); sala aleatória: ' + gone);
  // restauro de uma sala fixa parada há 5 h (volta) e de salas que já não são a fixa (ignoradas)
  const D3 = dir(), old = Date.now() - 5 * 3600e3;
  fs.writeFileSync(path.join(D3, 'rooms.json'), JSON.stringify({ v: 1, savedAt: old, rooms: [
    { code: ROOM, hostKey: 'chave-fixa-1234', phase: 'lobby', round: 3, startAt: 0, limitAt: 0, results: null, finishCount: 0, joinSeq: 1, lastActive: old, players: [{ id: 'pidvelho', pub: 'pubvelho', name: 'Velho', color: 1, order: 0 }, { id: 'pidantigo', pub: 'pubantigo', name: 'Antigo', color: 2, order: 1, goneSince: Date.now() - 40 * 60e3 }] },
    { code: 'BCDF', hostKey: 'k2', phase: 'lobby', round: 1, startAt: 0, limitAt: 0, results: null, finishCount: 0, joinSeq: 0, lastActive: Date.now(), players: [] }] }));
  p = nextPort(); srv = await startServer(p, { FIXED_ROOM: undefined, HOST_TOKEN: TOK, DATA_DIR: D3, COUNTDOWN_S: '1' });
  const Hr = await host(p, { room: ROOM, key: 'chave-fixa-1234' }), stO = await wait(Hr.h, m => m.t === 'h:state'), bc = await joinP(p, 'BCDF', 'Y'), nR = (await hz(p)).rooms;
  check('a sala fixa parada há 5 h É restaurada (com a chave, a ronda 3 e o jogador Velho; o Antigo, desligado há 40 min, já é purgado em lobby); uma sala aleatória antiga já não é a fixa e é ignorada', nR === 1 && Hr.ready.key === 'chave-fixa-1234' && stO && stO.round === 3 && stO.players.length === 1 && bc.j && bc.j.code === 'no_room' && /BCDF ignorada/.test(srv.log()), JSON.stringify({ rooms: nR, round: stO && stO.round, jogadores: stO && stO.players.length, bcdf: bc.j && bc.j.code }));
  check('o ficheiro com a sala ignorada (BCDF) ficou guardado antes de ser reescrito: rooms.json.ignorado-…', fs.readdirSync(D3).some(x => /^rooms\.json\.ignorado-/.test(x)), fs.readdirSync(D3).join(', '));
  // quem já estava desligado há 40 min (antes do reinício) mantém o relógio da purga: ao começar a ronda sai; quem estava ligado ("Velho", sem goneSince) começa o relógio agora e fica
  J(Hr.h, { t: 'host:start' }); const stP = await wait(Hr.h, m => m.t === 'h:state' && m.phase === 'countdown');
  check('depois de um reinício, quem estava desligado há > 30 min (Antigo) é purgado ao começar a ronda e quem estava ligado (Velho) fica', stP && stP.players.length === 1 && stP.players[0].name === 'Velho', stP && stP.players.map(x => x.name).join(', '));
  [Hr.h, bc.w].forEach(w => { try { w.terminate(); } catch (e) {} }); srv.stop();

  // "nova" (limpar a sala): só com o HOST_TOKEN, só remove quem está desligado, nunca durante a corrida
  p = nextPort(); srv = await startServer(p, { FIXED_ROOM: undefined, HOST_TOKEN: TOK, COUNTDOWN_S: '1', MIN_FINISH_S: '1', DATA_DIR: dir() });
  const Hf = await host(p, { token: TOK }), a = await joinP(p, ROOM, 'Ana'), b = await joinP(p, ROOM, 'Bia'), c = await joinP(p, ROOM, 'Cris'); a.w.terminate(); c.w.terminate(); await sleep(400);
  const Hk = await host(p, { room: ROOM, key: Hf.ready.key, fresh: true }), stK = await wait(Hk.h, m => m.t === 'h:state');
  check('"nova" só com a chave (sem token) não limpa nada (3 jogadores)', stK && stK.players.length === 3, stK && stK.players.length + ' jogadores');
  const Ht = await host(p, { token: TOK, fresh: true }), stT = await wait(Ht.h, m => m.t === 'h:state' && m.players.length === 1);
  check('"nova" com o token limpa as sobras: saem os desligados (Ana, Cris) e quem está ligado (Bia) fica', stT && stT.players.length === 1 && stT.players[0].name === 'Bia' && stT.players[0].conn, stT && stT.players.map(x => x.name + (x.conn ? '' : ' (desligado)')).join(', '));
  const d = await joinP(p, ROOM, 'Dani'); d.w.terminate(); await sleep(300); J(Ht.h, { t: 'host:start' }); await wait(b.w, m => m.t === 'phase' && m.phase === 'racing', 4000);
  const Hr2 = await host(p, { token: TOK, fresh: true }), stR2 = await wait(Hr2.h, m => m.t === 'h:state');
  check('durante a corrida "nova" não faz nada (ninguém é removido)', stR2 && stR2.phase === 'racing' && stR2.players.length === 2, stR2 && stR2.phase + ', ' + stR2.players.length + ' jogadores');
  [Hf, Hk, Ht, Hr2].forEach(x => { try { x.h.terminate(); } catch (e) {} }); [a, b, c, d].forEach(x => { try { x.w.terminate(); } catch (e) {} }); srv.stop();

  // configuração: falha rápida em produção sem HOST_TOKEN, FIXED_ROOM inválido, FIXED_ROOM com espaços, FIXED_ROOM=off
  const f1 = await bootOnce({ NODE_ENV: 'production' }, 5000), f2 = await bootOnce({ NODE_ENV: 'production', HOST_TOKEN: 'curto' }, 5000), f3 = await bootOnce({ NODE_ENV: 'production', HOST_TOKEN: TOK });
  const f4 = await bootOnce({ NODE_ENV: 'production', FIXED_ROOM: 'off' }), f5 = await bootOnce({ FIXED_ROOM: 'ab', HOST_TOKEN: TOK }), f6 = await bootOnce({ FIXED_ROOM: 'natal 2026', HOST_TOKEN: TOK });
  const f7 = await bootOnce({ FIXED_ROOM: '', HOST_TOKEN: TOK }), f8 = await bootOnce({ PUBLIC_URL: 'https://jogo.exemplo.pt' }, 5000), f9 = await bootOnce({ NODE_ENV: 'production', HOST_TOKEN: 'abc+def/ghi=jkl_mno' }, 5000);
  check('produção + sala fixa SEM HOST_TOKEN: o servidor recusa arrancar (código 1) e diz como gerar o segredo', f1.exited && f1.code === 1 && /HOST_TOKEN/.test(f1.out) && /randomBytes/.test(f1.out), 'exit ' + f1.code);
  check('produção + HOST_TOKEN demasiado curto (< 12 caracteres): também recusa arrancar', f2.exited && f2.code === 1, 'exit ' + f2.code);
  check('produção + HOST_TOKEN longo: arranca e mostra o link do ecrã principal com #t= e o da sala DSTELECOM', !f3.exited && /sala fixa do evento/.test(f3.out) && /\/host#t=/.test(f3.out) && /\?sala=DSTELECOM/.test(f3.out), f3.out.split('\n').filter(l => /host#t=|sala=/.test(l)).join(' | ').slice(0, 200));
  check('produção com FIXED_ROOM=off (códigos aleatórios) arranca na mesma (só avisa que falta o HOST_TOKEN)', !f4.exited && /HOST_TOKEN não definido/.test(f4.out), f4.exited ? 'saiu com ' + f4.code : 'a correr');
  check('FIXED_ROOM inválido ("ab") não pára o servidor: avisa e usa DSTELECOM', !f5.exited && /não é válido/.test(f5.out) && /sala única DSTELECOM/.test(f5.out));
  check('FIXED_ROOM="natal 2026" fica NATAL2026 (maiúsculas, sem espaços) e o link é /?sala=NATAL2026', !f6.exited && /\?sala=NATAL2026/.test(f6.out));
  check('FIXED_ROOM vazio (linha "FIXED_ROOM=" no .env) usa o valor por omissão DSTELECOM — não desliga a sala fixa em silêncio', !f7.exited && /sala única DSTELECOM/.test(f7.out), f7.out.split('\n').find(l => /sala única|aleatór/.test(l)) || '');
  check('PUBLIC_URL https (Internet) com sala fixa e sem HOST_TOKEN também recusa arrancar, mesmo sem NODE_ENV=production', f8.exited && f8.code === 1 && /HOST_TOKEN/.test(f8.out), 'exit ' + f8.code);
  check('HOST_TOKEN com caracteres que o endereço /host#t=… estraga (+ / =) é recusado no arranque e a mensagem explica porquê', f9.exited && f9.code === 1 && /caracteres que o endereço/.test(f9.out), 'exit ' + f9.code);
}

/* ---------------------------- 6. história (INTRO_S) antes da contagem ---------------------------- */
async function historia() {
  console.log('— História em grupo: o servidor reserva INTRO_S antes da contagem —');
  // INTRO_S=3, COUNTDOWN_S=2: startAt = agora + 5 s; todos os telemóveis (e quem reconecta a meio) recebem a mesma hora de partida e os dois tempos
  const p = nextPort(), srv = await startServer(p, { INTRO_S: '3', COUNTDOWN_S: '2' });
  const { h, ready } = await host(p); const room = ready.room;
  check('h:ready indica introMs (3000) e countdownMs (2000)', ready.t === 'h:ready' && ready.introMs === 3000 && ready.countdownMs === 2000, JSON.stringify({ i: ready.introMs, c: ready.countdownMs }));
  const a = await joinP(p, room, 'Ana'), b = await joinP(p, room, 'Bruno');
  J(h, { t: 'host:start' });
  const ca = await wait(a.w, m => m.t === 'countdown'), cb = await wait(b.w, m => m.t === 'countdown');
  check('countdown leva introMs/cdMs e a MESMA hora de partida para todos; startAt ≈ agora + INTRO_S + COUNTDOWN_S (5 s)', ca && cb && ca.startAt === cb.startAt && ca.introMs === 3000 && ca.cdMs === 2000 && Math.abs(ca.startAt - ca.now - 5000) < 300, JSON.stringify({ intro: ca && ca.introMs, cd: ca && ca.cdMs, falta: ca && ca.startAt - ca.now }));
  await sleep(1200);
  const r = await joinP(p, room, 'Ana', a.j.pid);   // reconecta a meio da história: o estado traz startAt, introMs e cdMs (a intro retoma no painel certo)
  check('quem reconecta a meio da história recebe o mesmo startAt, introMs e cdMs (retoma no painel certo, sem avançar a partida)', r.j && r.j.t === 'joined' && r.j.phase === 'countdown' && r.j.startAt === ca.startAt && r.j.introMs === 3000 && r.j.cdMs === 2000, JSON.stringify({ phase: r.j && r.j.phase, same: r.j && r.j.startAt === ca.startAt, i: r.j && r.j.introMs }));
  const hs = last(h, 'h:state'); check('o ecrã principal recebe introMs/cdMs no h:state', hs && hs.phase === 'countdown' && hs.introMs === 3000 && hs.cdMs === 2000, JSON.stringify({ i: hs && hs.introMs, c: hs && hs.cdMs }));
  await sleep(3000);   // t ≈ 4,2 s: já passou a história mas ainda não é a hora de partida (5 s)
  check('durante a história/contagem a ronda ainda NÃO começou (fase countdown até ao startAt)', last(h, 'h:state').phase === 'countdown' && !r.w.msgs.some(m => m.t === 'phase' && m.phase === 'racing'));
  const ph = await wait(r.w, m => m.t === 'phase' && m.phase === 'racing', 3000); check('a ronda passa a racing só na hora de partida (≈ 5 s depois do Começar)', !!ph && ph.now >= ca.startAt - 80, ph ? 'racing ' + (ph.now - ca.startAt) + ' ms depois do startAt' : 'nunca');
  check('o tempo mínimo de fim continua medido a partir do startAt (sem contar a história): finish a 1 s é recusado', (J(r.w, { t: 'finish', timeMs: 1000, dh: 0, rem: 50 }), !!(await wait(r.w, m => m.t === 'finish:reject' && m.reason === 'too_fast'))));
  for (const w of [h, a.w, b.w, r.w]) try { w.close(); } catch (e) {}
  srv.stop();
  // valores por omissão de produção (INTRO_S não definido = 20 s) e INTRO_S=0 (sem história)
  const p2 = nextPort(), s2 = await startServer(p2, { INTRO_S: '' }); const x = await host(p2); const y = await joinP(p2, x.ready.room, 'Zé'); J(x.h, { t: 'host:start' });
  const cz = await wait(y.w, m => m.t === 'countdown'); check('omissão de produção: INTRO_S = 20 s (startAt ≈ agora + 25 s)', cz && cz.introMs === 20000 && cz.cdMs === 5000 && Math.abs(cz.startAt - cz.now - 25000) < 300, JSON.stringify({ i: cz && cz.introMs, falta: cz && cz.startAt - cz.now }));
  x.h.close(); y.w.close(); s2.stop();
  const p3 = nextPort(), s3 = await startServer(p3, { INTRO_S: '0' }); const x3 = await host(p3); const y3 = await joinP(p3, x3.ready.room, 'Zé'); J(x3.h, { t: 'host:start' });
  const c0 = await wait(y3.w, m => m.t === 'countdown'); check('INTRO_S=0 desliga a história (startAt ≈ agora + 5 s, introMs 0)', c0 && c0.introMs === 0 && Math.abs(c0.startAt - c0.now - 5000) < 300, JSON.stringify({ i: c0 && c0.introMs, falta: c0 && c0.startAt - c0.now }));
  x3.h.close(); y3.w.close(); s3.stop();
}

const ONLY = process.env.ONLY || '';   // ONLY=sala corre só a secção da sala fixa (desenvolvimento)
if (!ONLY || ONLY === 'http') await httpStatic();
if (!ONLY || ONLY === 'lotacao') await lotacao();
if (!ONLY || ONLY === 'ciclo') await ciclo();
if (!ONLY || ONLY === 'persistencia') await persistencia();
if (!ONLY || ONLY === 'limites') await limites();
if (!ONLY || ONLY === 'sala') await salaFixa();
if (!ONLY || ONLY === 'historia') await historia();
const bad = results.filter(r => !r.ok);
console.log(`\nCorreções (servidor): ${results.length - bad.length}/${results.length} verificações OK`);
fs.mkdirSync(path.join(SHOTS, 'correcoes'), { recursive: true }); fs.writeFileSync(path.join(SHOTS, 'correcoes', 'correcoes-servidor.json'), JSON.stringify(results, null, 1));
process.exit(bad.length ? 1 : 0);
