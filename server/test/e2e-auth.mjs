// Login por email com AUTH_ENABLED=1: domínio @dstelecom.pt aceite, outros rejeitados, sessão válida no WebSocket,
// ranking persistente (individual e grupo) que sobrevive a um reinício, e screenshots do ecrã de login (desktop e telemóvel).
// O código chega por AUTH_DEV_LOG=1 (lido do log do servidor) — nunca se usa SMTP real nos testes.
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { startServer, check, results, SHOTS, sleep } from './lib.mjs';
const require = createRequire(import.meta.url);
const WS = require(path.resolve(import.meta.dirname, '..', 'node_modules', 'ws'));

const PORT = parseInt(process.env.E2E_PORT, 10) || 3320;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'fibra-auth-'));
const ENV = { AUTH_ENABLED: '1', AUTH_SECRET: 'segredo-de-teste-com-mais-de-16-caracteres', AUTH_DEV_LOG: '1', AUTH_DOMAIN: 'dstelecom.pt', DATA_DIR: DATA };
let srv = await startServer(PORT, ENV);

const post = (p, body, cookie) => fetch(BASE + p, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, cookie ? { Cookie: cookie } : {}), body: JSON.stringify(body) })
  .then(async r => ({ status: r.status, json: await r.json().catch(() => ({})), cookie: (r.headers.get('set-cookie') || '').split(';')[0], raw: r.headers.get('set-cookie') || '' }));
const get = (p, cookie) => fetch(BASE + p, { headers: cookie ? { Cookie: cookie } : {} }).then(async r => ({ status: r.status, json: await r.json().catch(() => ({})) }));
async function codeFor(email) {
  for (let i = 0; i < 40; i++) { const m = [...srv.log().matchAll(new RegExp('\\[auth-dev\\] código para ' + email.replace(/[.+]/g, '\\$&') + ': (\\d{6})', 'g'))]; if (m.length) return m[m.length - 1][1]; await sleep(100); }
  return '';
}
async function login(email) {
  const r = await post('/api/auth/request', { email }); if (r.status !== 200) throw new Error('pedido de código falhou ' + r.status);
  const v = await post('/api/auth/verify', { email, code: await codeFor(email) }); if (v.status !== 200) throw new Error('verificação falhou ' + v.status);
  return v.cookie;
}
function wsOpen(cookie) {
  return new Promise((res, rej) => { const ws = new WS(`ws://127.0.0.1:${PORT}/ws`, { headers: Object.assign({ Origin: BASE }, cookie ? { Cookie: cookie } : {}) }); ws.msgs = []; ws.on('message', d => ws.msgs.push(JSON.parse(d.toString()))); ws.on('open', () => res(ws)); ws.on('error', rej); });
}
const waitMsg = async (ws, pred, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { const m = ws.msgs.find(pred); if (m) return m; await sleep(50); } return null; };

console.log('— Sem sessão e domínios —');
let r = await get('/api/auth/config'); check('config diz auth ligada e domínio dstelecom.pt', r.json.enabled === true && r.json.domain === 'dstelecom.pt');
r = await get('/api/auth/me'); check('sem cookie: /me diz ok=false', r.json.ok === false);
for (const bad of ['alguem@gmail.com', 'x@dstelecom.pt.evil.com', 'a@b@dstelecom.pt', 'x@sub.dstelecom.pt', '@dstelecom.pt', 'x@DSTELECOM.PT.com']) {
  const q = await post('/api/auth/request', { email: bad }); check('rejeita ' + bad, q.status === 400 && q.json.error === 'dominio', 'HTTP ' + q.status);
}
check('sem envio de código para emails rejeitados', !/código para .*(gmail|evil)/.test(srv.log()));
let o = await fetch(BASE + '/api/auth/request', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://atacante.exemplo' }, body: JSON.stringify({ email: 'ana@dstelecom.pt' }) }); check('rejeita Origin de outro site (CSRF)', o.status === 403);
o = await fetch(BASE + '/api/auth/request', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ email: 'ana@dstelecom.pt' }) }); check('rejeita Content-Type que não é JSON', o.status === 403);

console.log('— Código de uso único —');
const EM = 'ana.silva@dstelecom.pt';
r = await post('/api/auth/request', { email: EM }); check('email @dstelecom.pt aceite: código enviado', r.status === 200 && r.json.ok);
const code = await codeFor(EM); check('código de 6 dígitos', /^\d{6}$/.test(code), code ? '(lido do log de testes)' : '');
r = await post('/api/auth/request', { email: EM }); check('segundo pedido imediato é travado (429)', r.status === 429);
r = await post('/api/auth/verify', { email: EM, code: code === '000000' ? '111111' : '000000' }); check('código errado rejeitado', r.status === 400 && r.json.error === 'codigo');
r = await post('/api/auth/verify', { email: EM, code }); check('código certo cria sessão', r.status === 200 && r.json.ok && /fibra_sess=/.test(r.raw));
check('cookie é HttpOnly + SameSite=Lax', /HttpOnly/i.test(r.raw) && /SameSite=Lax/i.test(r.raw), r.raw.replace(/fibra_sess=[^;]+/, 'fibra_sess=***'));
const cookie = r.cookie;
r = await post('/api/auth/verify', { email: EM, code }); check('código só funciona uma vez', r.status === 400);
r = await get('/api/auth/me', cookie); check('/me com cookie devolve o email', r.json.ok === true && r.json.email === EM);
const forged = cookie.replace(/.$/, c => (c === 'A' ? 'B' : 'A')); r = await get('/api/auth/me', forged); check('cookie adulterado é recusado', r.json.ok === false);
// força bruta: 6 tentativas erradas esgotam o código
const EM2 = 'bruno@dstelecom.pt'; await post('/api/auth/request', { email: EM2 }); const c2 = await codeFor(EM2); let last;
for (let i = 0; i < 6; i++) last = await post('/api/auth/verify', { email: EM2, code: c2 === '123456' ? '654321' : '123456' });
r = await post('/api/auth/verify', { email: EM2, code: c2 }); check('depois de 5 erros o código deixa de valer', last.status === 429 && r.status === 400, 'último erro HTTP ' + last.status);

console.log('— WebSocket —');
const host = await wsOpen(); host.send(JSON.stringify({ t: 'host:create' })); const ready = await waitMsg(host, m => m.t === 'h:ready'); check('ecrã principal (sem login) cria sala', !!ready);
const room = ready.room;
let w = await wsOpen(); w.send(JSON.stringify({ t: 'join', room, name: 'Intruso' })); let e = await waitMsg(w, m => m.t === 'error'); check('jogador SEM sessão: entrada recusada (code auth)', e && e.code === 'auth'); w.close();
w = await wsOpen(forged); w.send(JSON.stringify({ t: 'join', room, name: 'Falso' })); e = await waitMsg(w, m => m.t === 'error'); check('jogador com cookie falso: recusado', e && e.code === 'auth'); w.close();
const pl = await wsOpen(cookie); pl.send(JSON.stringify({ t: 'join', room, name: 'Ana' })); const joined = await waitMsg(pl, m => m.t === 'joined'); check('jogador COM sessão válida entra na sala', !!joined);
const pl2 = await wsOpen(cookie); pl2.send(JSON.stringify({ t: 'join', room, name: 'Ana 2' })); const j2 = await waitMsg(pl2, m => m.t === 'joined');
check('a mesma conta não ocupa dois lugares', j2 && j2.pid === joined.pid, 'mesmo pid ' + (j2 && j2.pid === joined.pid));

console.log('— Ranking persistente (aguarda ~37 s do tempo mínimo da corrida: MIN_FINISH_S=35) —');
const run = await post('/api/run/start', {}, cookie); check('corrida individual: início registado', run.status === 200 && !!run.json.run);
const noSess = await post('/api/run/start', {}); check('/api/run/start sem sessão → 401', noSess.status === 401);
host.send(JSON.stringify({ t: 'host:start' })); await waitMsg(pl2, m => m.t === 'phase' && m.phase === 'racing', 9000);
const early = await post('/api/run/finish', { run: run.json.run, timeMs: 5000, dh: 0, rem: 100, name: 'Ana' }, cookie); check('fim demasiado rápido recusado', early.status === 400 && early.json.error === 'tempo');
const run2 = await post('/api/run/start', {}, cookie);
await sleep(36500);
pl2.send(JSON.stringify({ t: 'p', x: 5332, st: 3, pl: 5, pdo: 1, dh: 1, rem: 70 }));   // o servidor só aceita o fim de quem foi visto junto à casa (F3)
pl2.send(JSON.stringify({ t: 'finish', timeMs: 36000, dh: 1, rem: 70 })); const ack = await waitMsg(pl2, m => m.t === 'finish:ack', 5000); check('corrida em grupo: fim aceite pelo servidor', !!ack, ack ? 'pontos ' + ack.score : '');
const fin = await post('/api/run/finish', { run: run2.json.run, timeMs: 36200, dh: 0, rem: 100, name: 'Ana' }, cookie); check('corrida individual confirmada e pontuada', fin.status === 200 && fin.json.ok && fin.json.score > 0, 'pontos ' + fin.json.score + ', lugar ' + fin.json.rank);
const reuse = await post('/api/run/finish', { run: run2.json.run, timeMs: 36200, dh: 0, rem: 100 }, cookie); check('o mesmo registo de corrida não se repete', reuse.status === 400);
await sleep(500);
r = await get('/api/ranking', cookie); const top = r.json.top || [];
check('ranking geral tem a Ana, sem expor o email', top.length === 1 && top[0].name === 'Ana' && !JSON.stringify(r.json).includes('@'), JSON.stringify(top[0] || null));
check('ranking guarda o melhor resultado (melhor das duas partidas)', top[0] && top[0].score >= 4000, 'score ' + (top[0] && top[0].score));
host.close(); pl.close(); pl2.close();
srv.stop(); await sleep(1200);   // o servidor grava o ficheiro ao terminar
check('ficheiro auth.json criado em DATA_DIR', fs.existsSync(path.join(DATA, 'auth.json')));
srv = await startServer(PORT, ENV);
r = await get('/api/ranking'); check('ranking persiste depois de reiniciar o servidor', (r.json.top || []).length === 1 && r.json.top[0].name === 'Ana');
r = await get('/api/auth/me', cookie); check('a sessão continua válida depois do reinício (cookie assinado)', r.json.ok === true && r.json.email === EM);

console.log('— Ecrã de login (browser real) —');
const browser = await chromium.launch({ headless: true });
const bag = [];
async function loginShots(label, viewport, extra) {
  const ctx = await browser.newContext(Object.assign({ viewport }, extra || {})); const page = await ctx.newPage();
  page.on('pageerror', x => bag.push(label + ' pageerror ' + x.message)); page.on('console', m => { if (m.type() === 'error' && !/401/.test(m.text())) bag.push(label + ' console ' + m.text()); });
  await page.goto(BASE + '/', { waitUntil: 'load' });
  await page.waitForSelector('#login.on', { timeout: 8000 }); await sleep(300);
  check(label + ': ecrã de login visível e o jogo escondido', await page.evaluate(() => getComputedStyle(document.getElementById('login')).display !== 'none' && getComputedStyle(document.getElementById('game')).visibility === 'hidden'));
  await page.screenshot({ path: path.join(SHOTS, 'login-' + label + '-1-email.png') });
  const ovf = await page.evaluate(() => { const c = document.querySelector('#login .card').getBoundingClientRect(); return { l: c.left, r: c.right, w: innerWidth }; }); check(label + ': painel cabe na largura do ecrã', ovf.l >= 0 && ovf.r <= ovf.w + 1, JSON.stringify(ovf));
  await page.fill('#lgEmail', 'alguem@gmail.com'); await page.click('#lgBtn'); await sleep(200);
  check(label + ': email de outro domínio é recusado com mensagem', /Só é possível entrar com um email @dstelecom\.pt/.test(await page.textContent('#lgMsg')));
  const em = 'tel-' + label + '@dstelecom.pt'; await page.fill('#lgEmail', em); await page.click('#lgBtn');
  await page.waitForSelector('#lgStep2:not(.hide)', { timeout: 6000 }); await sleep(300);
  await page.screenshot({ path: path.join(SHOTS, 'login-' + label + '-2-codigo.png') });
  await page.fill('#lgCode', await codeFor(em));      // 6 dígitos submetem sozinhos
  await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 15000 });
  check(label + ': depois do código o jogo arranca no ecrã do nome', true);
  check(label + ': distintivo de sessão mostra o email', (await page.textContent('#sessaoEmail')) === em);
  await sleep(500); await page.screenshot({ path: path.join(SHOTS, 'login-' + label + '-3-jogo.png') });
  await ctx.close();
}
await loginShots('desktop', { width: 1280, height: 720 });
await loginShots('telemovel', { width: 390, height: 844 }, { isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
await loginShots('telemovel-horizontal', { width: 844, height: 390 }, { isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
check('sem erros de consola nem exceções nas páginas', bag.length === 0, bag.slice(0, 3).join(' | '));
await browser.close(); srv.stop();
try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) {}
const bad = results.filter(x => !x.ok);
console.log(`\n${results.length - bad.length}/${results.length} verificações passaram.`);
process.exit(bad.length ? 1 : 0);
