// Prova das correções do login (AUTH_ENABLED=1) com o servidor real:
//   cookie malformado não derruba o processo (C4) · 200 pessoas atrás do MESMO IP (C5/C2) · limites configuráveis · X-Forwarded-For forjado · SMTP lento/morto (A4)
//   reenvio = mesmo código · auth.json ilegível não é sobrescrito sem cópia
//   node correcoes-auth.mjs              → verificacao\correcoes\correcoes-auth.json
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, check, results, sleep, SHOTS } from './lib.mjs';

const SECRET = 'segredo-de-teste-com-mais-de-16-caracteres';
const ENV = (extra = {}) => Object.assign({ AUTH_ENABLED: '1', AUTH_SECRET: SECRET, AUTH_DEV_LOG: '1', AUTH_DOMAIN: 'dstelecom.pt', TRUST_PROXY: '1' }, extra);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fibra-authc-'));
const post = (base, p, body, headers = {}) => fetch(base + p, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers), body: JSON.stringify(body) }).then(async r => ({ status: r.status, json: await r.json().catch(() => ({})) }));
const alive = async port => fetch(`http://127.0.0.1:${port}/healthz`).then(r => r.ok).catch(() => false);
// pedido HTTP em bruto (o fetch recusa cabeçalhos com bytes latin1; o que um scanner/curl pode mandar)
const rawReq = (port, head, bytes) => new Promise(res => { const s = net.connect(port, '127.0.0.1'); const chunks = []; s.on('data', d => chunks.push(d)); s.on('close', () => res(Buffer.concat(chunks).toString('latin1'))); s.on('error', () => res('ERRO')); s.write(Buffer.concat([Buffer.from(head, 'latin1'), bytes, Buffer.from('\r\nConnection: close\r\n\r\n', 'latin1')])); setTimeout(() => { try { s.destroy(); } catch (e) {} }, 3000); });

/* ---------- 1. cookie malformado ---------- */
{
  console.log('— C4: cookie malformado (carácter latin1 na assinatura) —');
  const port = 3660, srv = await startServer(port, ENV({ DATA_DIR: tmp() }));
  const bad = Buffer.concat([Buffer.from('abc.', 'latin1'), Buffer.from([0xe9]), Buffer.from('a'.repeat(42), 'latin1')]);   // 1 byte latin1 (0xE9) + 42 'a': 43 caracteres para o `if`, 44 bytes para o timingSafeEqual
  const r1 = await rawReq(port, 'GET /api/auth/me HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: fibra_sess=', bad);
  check('GET /api/auth/me com cookie latin1 responde 200 {"ok":false} (antes: RangeError e o processo morria)', /^HTTP\/1\.1 200/.test(r1) && /"ok":false/.test(r1) && await alive(port), r1.split('\r\n')[0]);
  const r2 = await rawReq(port, 'GET /api/ranking HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: fibra_sess=', bad);
  check('GET /api/ranking com o mesmo cookie também não derruba o servidor', /^HTTP\/1\.1 200/.test(r2) && await alive(port), r2.split('\r\n')[0]);
  const up = await rawReq(port, 'GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nCookie: fibra_sess=', bad);
  check('...nem o upgrade do WebSocket (userFromReq fora de qualquer try)', /^HTTP\/1\.1 101/.test(up) && await alive(port), up.split('\r\n')[0]);
  const junk = ['', ';;;', 'fibra_sess=', 'fibra_sess=.', 'fibra_sess=.....', 'fibra_sess=' + 'x'.repeat(5000), 'fibra_sess=a.b; fibra_sess=c.d', '=x; fibra_sess'];
  let allOk = true; for (const c of junk) { const r = await rawReq(port, 'GET /api/auth/me HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: ' + c, Buffer.alloc(0)); if (!/^HTTP\/1\.1 (200|431|400)/.test(r)) allOk = false; }
  check('8 cookies absurdos (vazio, gigante, duplicado, sem valor…) não derrubam o servidor', allOk && await alive(port));
  srv.stop();
}

/* ---------- 2. 200 pessoas atrás do mesmo IP ---------- */
{
  console.log('— C5/C2: 200 pessoas no mesmo IP (NAT do evento) —');
  const port = 3661, srv = await startServer(port, ENV({ DATA_DIR: tmp() })), base = `http://127.0.0.1:${port}`;
  const NAT = { 'X-Real-IP': '203.0.113.7', 'X-Forwarded-For': '203.0.113.7' }; const codes = [];
  let ok = 0, lim = 0; for (let i = 0; i < 200; i++) { const r = await post(base, '/api/auth/request', { email: `pessoa${i}@dstelecom.pt` }, NAT); if (r.status === 200) ok++; else if (r.status === 429) lim++; }
  check('200 pedidos de código de 200 emails diferentes do MESMO IP: 200 aceites (antes: 20 aceites e 180× 429)', ok === 200 && lim === 0, `${ok} ok, ${lim} limitados`);
  let ver = 0, vlim = 0; for (let i = 0; i < 200; i++) { const em = `pessoa${i}@dstelecom.pt`; const log = srv.log(); const m = new RegExp('código para ' + em.replace(/\./g, '\\.') + ': (\\d{6})').exec(log); if (!m) continue; const r = await post(base, '/api/auth/verify', { email: em, code: m[1] }, NAT); if (r.status === 200) ver++; else if (r.status === 429) vlim++; }
  check('200 verificações do mesmo IP: 200 sessões criadas (antes: 40 e depois 429)', ver === 200 && vlim === 0, `${ver} sessões, ${vlim} limitadas`);
  await post(base, '/api/auth/request', { email: 'repete@dstelecom.pt' }, NAT); const again = await post(base, '/api/auth/request', { email: 'repete@dstelecom.pt' }, NAT); check('o limite por EMAIL continua a proteger cada pessoa: repetir de imediato dá 429 (espera de 30 s entre pedidos)', again.status === 429 && again.json.error === 'espera', JSON.stringify(again.json));
  srv.stop();
  // limites configuráveis + XFF forjado
  const srv2 = await startServer(3662, ENV({ DATA_DIR: tmp(), AUTH_IP_REQ_PER_HOUR: '3', AUTH_IP_VERIFY_PER_HOUR: '3' })), b2 = 'http://127.0.0.1:3662';
  const st = []; for (let i = 0; i < 5; i++) st.push((await post(b2, '/api/auth/request', { email: `a${i}@dstelecom.pt` }, { 'X-Real-IP': '198.51.100.9', 'X-Forwarded-For': `1.1.1.${i}, 198.51.100.9` })).status);
  check('AUTH_IP_REQ_PER_HOUR é configurável (3): o 4.º pedido do mesmo IP leva 429', st.join() === '200,200,200,429,429', st.join());
  const st2 = []; for (let i = 0; i < 5; i++) st2.push((await post(b2, '/api/auth/request', { email: `b${i}@dstelecom.pt` }, { 'X-Forwarded-For': `1.1.1.${i}, 198.51.100.77` })).status);
  check('X-Forwarded-For forjado no 1.º elemento NÃO contorna o limite (conta o último, o do nosso proxy); outro IP real tem a sua própria quota', st2.join() === '200,200,200,429,429', st2.join());
  const other = await post(b2, '/api/auth/request', { email: 'c@dstelecom.pt' }, { 'X-Real-IP': '198.51.100.10' }); check('...e outro IP não é afetado', other.status === 200);
  const vs = []; for (let i = 0; i < 5; i++) vs.push((await post(b2, '/api/auth/verify', { email: 'a0@dstelecom.pt', code: '000000' }, { 'X-Real-IP': '198.51.100.20' })).status);
  check('AUTH_IP_VERIFY_PER_HOUR é configurável (3): a 4.ª verificação do mesmo IP leva 429', vs.slice(3).every(s => s === 429) && vs.slice(0, 3).every(s => s !== 429), vs.join());
  srv2.stop();
  // um pedido recusado (pelo IP ou pelo email) NÃO gasta o teto global: outro IP continua a poder pedir (antes: 12 pedidos de um só IP esgotavam o teto global e bloqueavam toda a gente)
  const srv5 = await startServer(3667, ENV({ DATA_DIR: tmp(), AUTH_IP_REQ_PER_HOUR: '2', AUTH_GLOBAL_REQ_PER_HOUR: '4' })), b5 = 'http://127.0.0.1:3667'; const g1 = [], g2 = [];
  for (let i = 0; i < 6; i++) g1.push((await post(b5, '/api/auth/request', { email: `x${i}@dstelecom.pt` }, { 'X-Real-IP': '203.0.113.50' })).status);
  for (let i = 0; i < 3; i++) g2.push((await post(b5, '/api/auth/request', { email: `y${i}@dstelecom.pt` }, { 'X-Real-IP': '203.0.113.51' })).status);
  check('pedidos recusados pelo IP não gastam o teto global (IP A: 6 pedidos = 2 aceites + 4 recusados; IP B ainda consegue 2 e só o 3.º bate no teto global de 4)', g1.join() === '200,200,429,429,429,429' && g2.join() === '200,200,429', 'IP A ' + g1.join() + ' | IP B ' + g2.join());
  srv5.stop();
}

/* ---------- 3. SMTP lento, morto; reenvio; ficheiro corrompido ---------- */
{
  console.log('— A4: SMTP sem resposta / recusado, reenvio e auth.json ilegível —');
  // SMTP que aceita a ligação mas nunca responde
  const hang = net.createServer(s => { s.on('error', () => {}); }); await new Promise(r => hang.listen(0, '127.0.0.1', r)); const hp = hang.address().port;
  const port = 3663, srv = await startServer(port, ENV({ DATA_DIR: tmp(), AUTH_DEV_LOG: '0', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(hp), SMTP_SECURE: 'false', SMTP_USER: 'u', SMTP_PASS: 'p', SMTP_FROM: 'jogo@dstelecom.pt' })), base = `http://127.0.0.1:${port}`;
  const t0 = Date.now(); const slow = await post(base, '/api/auth/request', { email: 'lento@dstelecom.pt' }); const dt = Date.now() - t0;
  check('SMTP que nunca responde: o pedido responde 200 ao fim de ~5 s (antes: sem resposta > 15 s) e o servidor continua vivo', slow.status === 200 && slow.json.ok && dt >= 4000 && dt <= 7500 && await alive(port), `${slow.status} em ${dt} ms`);
  await sleep(9500); check('...e o erro do SMTP fica registado no log (timeout de ligação de 8 s), sem derrubar nada', /falha ao enviar email/.test(srv.log()) && await alive(port), (srv.log().match(/auth: falha[^\n]*/) || [''])[0]);
  srv.stop(); hang.close();
  // SMTP recusado (porta fechada): 502 rápido e a quota do email NÃO é gasta (6 tentativas seguidas continuam a dar 502, não 429)
  const closed = net.createServer(); await new Promise(r => closed.listen(0, '127.0.0.1', r)); const cp = closed.address().port; await new Promise(r => closed.close(r));
  const srv2 = await startServer(3664, ENV({ DATA_DIR: tmp(), AUTH_DEV_LOG: '0', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(cp), SMTP_SECURE: 'false', SMTP_USER: 'u', SMTP_PASS: 'p', SMTP_FROM: 'jogo@dstelecom.pt' })), b2 = 'http://127.0.0.1:3664';
  const sts = []; const tt = Date.now(); for (let i = 0; i < 7; i++) sts.push((await post(b2, '/api/auth/request', { email: 'morto@dstelecom.pt' })).status);
  check('SMTP recusado: 502 imediato e as falhas não gastam a quota por email (7 tentativas = 7× 502, antes: 5× 502 e depois 429)', sts.every(s => s === 502), `${sts.join()} em ${Date.now() - tt} ms`);
  srv2.stop();
  // reenviar = o MESMO código (o primeiro email continua a servir)
  const srv3 = await startServer(3665, ENV({ DATA_DIR: tmp() })), b3 = 'http://127.0.0.1:3665'; const codeOf = em => { const m = [...srv3.log().matchAll(new RegExp('código para ' + em.replace(/\./g, '\\.') + ': (\\d{6})', 'g'))]; return m.length ? m[m.length - 1][1] : ''; };
  await post(b3, '/api/auth/request', { email: 'reenvio@dstelecom.pt' }); await sleep(300); const c1 = codeOf('reenvio@dstelecom.pt'); const wait429 = await post(b3, '/api/auth/request', { email: 'reenvio@dstelecom.pt' });
  check('pedir outro código dentro de 30 s: 429 (espera) e a quota por email NÃO é gasta', wait429.status === 429 && wait429.json.error === 'espera');
  await sleep(30500); const r2 = await post(b3, '/api/auth/request', { email: 'reenvio@dstelecom.pt' }); await sleep(300); const c2 = codeOf('reenvio@dstelecom.pt');
  check('reenviar (depois de 30 s) manda o MESMO código (antes trocava-o e o email que chegava primeiro trazia o código errado)', r2.status === 200 && /^\d{6}$/.test(c1) && c1 === c2, `${c1} → ${c2}`);
  const v = await post(b3, '/api/auth/verify', { email: 'reenvio@dstelecom.pt', code: c1 }); check('...e o código do 1.º email continua a ser válido', v.status === 200 && v.json.ok);
  srv3.stop();
  // auth.json ilegível: cópia antes de sobrescrever
  const D = tmp(); fs.writeFileSync(path.join(D, 'auth.json'), '{"users": {"x@dstelecom.pt": {"name": "Ana"}}, "ranking": [ CORROMPIDO'); const srv4 = await startServer(3666, ENV({ DATA_DIR: D })); await sleep(300);
  const bak = fs.readdirSync(D).filter(f => /^auth\.json\.corrompido-/.test(f)); check('auth.json ilegível: o servidor arranca e guarda uma cópia (auth.json.corrompido-*) antes de o sobrescrever', bak.length === 1 && /ilegível/.test(srv4.log()), bak.join() + ' | ' + (srv4.log().match(/auth: [^\n]*ilegível[^\n]*/) || [''])[0]); srv4.stop();
}

const bad = results.filter(r => !r.ok);
console.log(`\nCorreções (auth): ${results.length - bad.length}/${results.length} verificações OK`);
fs.mkdirSync(path.join(SHOTS, 'correcoes'), { recursive: true }); fs.writeFileSync(path.join(SHOTS, 'correcoes', 'correcoes-auth.json'), JSON.stringify(results, null, 1));
process.exit(bad.length ? 1 : 0);
