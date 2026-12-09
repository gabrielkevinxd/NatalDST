// Auditoria do login por email (AUTH_ENABLED=1) vista de um evento com ~200 pessoas: cookie, limites por IP, comportamento atrás de NAT/proxy.
// Servidor real em porta própria, com AUTH_DEV_LOG=1 (o código aparece no log em vez de ser enviado por SMTP) e DATA_DIR numa pasta temporária.
// uso: node compat-auth.mjs          resultado: verificacao\compat\compat-auth-resultado.json
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, ROOT, sleep } from './lib.mjs';

const OUT = path.join(ROOT, 'verificacao', 'compat'); fs.mkdirSync(OUT, { recursive: true });
const PORT = 3957, SECRET = 'a'.repeat(40);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'fibra-auth-'));
const R = { quando: new Date().toISOString(), nota: 'AUTH_DEV_LOG=1 só para o teste; DATA_DIR temporário (apagado no fim).' };
const base = `http://127.0.0.1:${PORT}`;
const post = async (p, body, headers = {}) => { const r = await fetch(base + p, { method: 'POST', headers: Object.assign({ 'content-type': 'application/json', origin: base }, headers), body: JSON.stringify(body) }); let j = {}; try { j = await r.json(); } catch (e) {} return { status: r.status, j, cookie: r.headers.get('set-cookie') }; };
const codeFromLog = (srv, email) => { const m = [...srv.log().matchAll(new RegExp('código para ' + email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ': (\\d{6})', 'g'))].pop(); return m ? m[1] : null; };
const tally = arr => arr.reduce((o, s) => (o[s] = (o[s] || 0) + 1, o), {});

/* A) cookie de sessão */
{
  const srv = await startServer(PORT, { AUTH_ENABLED: '1', AUTH_DEV_LOG: '1', AUTH_SECRET: SECRET, DATA_DIR: DATA });
  const cfg = await (await fetch(base + '/api/auth/config')).json();
  const em = 'ana@dstelecom.pt', rq = await post('/api/auth/request', { email: em }); await sleep(200);
  const code = codeFromLog(srv, em), vf = await post('/api/auth/verify', { email: em, code });
  const ck = vf.cookie || '';
  R.A_cookie = { config: cfg, pedidoCodigo: rq.status, verificar: vf.status, setCookie: ck.replace(/fibra_sess=[^;]+/, 'fibra_sess=***'),
    flags: { HttpOnly: /HttpOnly/i.test(ck), SameSite: (/SameSite=(\w+)/i.exec(ck) || [])[1] || null, Secure: /;\s*Secure/i.test(ck), MaxAgeDias: Math.round(((/Max-Age=(\d+)/i.exec(ck) || [])[1] || 0) / 86400) },
    leitura: 'Cookie definido por fetch() de mesma origem (first-party) com SameSite=Lax: é enviado no WebSocket (/ws) e nos pedidos seguintes. Não há problema de SameSite no próprio fluxo. O que falha nos browsers internos (Instagram, Facebook, etc.): o cookie fica no armazenamento do webview e não é partilhado com o Safari/Chrome (ver fontes no relatório).' };
  srv.stop(); await sleep(400);
}

/* B) 25 pessoas diferentes, mesmo IP (o Wi-Fi do evento / NAT da operadora), SEM TRUST_PROXY: todas aparecem como 127.0.0.1 atrás do nginx */
{
  const srv = await startServer(PORT, { AUTH_ENABLED: '1', AUTH_DEV_LOG: '1', AUTH_SECRET: SECRET, DATA_DIR: DATA });
  const st = []; let primeiro429 = null;
  for (let i = 1; i <= 25; i++) { const r = await post('/api/auth/request', { email: `pessoa${String(i).padStart(2, '0')}@dstelecom.pt` }); st.push(r.status); if (r.status === 429 && !primeiro429) primeiro429 = { pessoaN: i, msg: r.j.msg }; }
  R.B_limite_por_IP_sem_TRUST_PROXY = { statusPorPessoa: st, contagem: tally(st), primeiroBloqueio: primeiro429, leitura: 'auth.mjs:146 limited("ip:"+ip, 20, 1h): no máximo 20 pedidos de código por hora para TODOS os utilizadores que partilham o mesmo IP. Sem TRUST_PROXY=1, atrás do nginx o IP visto é sempre 127.0.0.1 => 20 pessoas no total.' };
  srv.stop(); await sleep(400);
}

/* C) com TRUST_PROXY=1 (como no DEPLOY.md) e o mesmo IP público (X-Forwarded-For igual) vs IPs diferentes */
{
  const srv = await startServer(PORT, { AUTH_ENABLED: '1', AUTH_DEV_LOG: '1', AUTH_SECRET: SECRET, DATA_DIR: DATA, TRUST_PROXY: '1' });
  const igual = [], diferente = [];
  for (let i = 1; i <= 25; i++) igual.push((await post('/api/auth/request', { email: `igual${String(i).padStart(2, '0')}@dstelecom.pt` }, { 'x-forwarded-for': '203.0.113.7' })).status);
  for (let i = 1; i <= 25; i++) diferente.push((await post('/api/auth/request', { email: `dif${String(i).padStart(2, '0')}@dstelecom.pt` }, { 'x-forwarded-for': '198.51.100.' + i })).status);
  R.C_TRUST_PROXY = { mesmoIPpublico_25_pessoas: tally(igual), ipsDiferentes_25_pessoas: tally(diferente), leitura: 'Com TRUST_PROXY=1 o limite passa a ser por IP público real. Num evento em que as pessoas estão no mesmo Wi-Fi da empresa (um só IP de saída) ou atrás do mesmo CGNAT de uma operadora, só as primeiras 20 recebem código na primeira hora.' };
  srv.stop(); await sleep(400);
}

/* D) limite de verificações: 40 por hora por IP (auth.mjs:157) */
{
  const srv = await startServer(PORT, { AUTH_ENABLED: '1', AUTH_DEV_LOG: '1', AUTH_SECRET: SECRET, DATA_DIR: DATA, TRUST_PROXY: '1' });
  const st = [];
  for (let i = 1; i <= 45; i++) st.push((await post('/api/auth/verify', { email: `v${i}@dstelecom.pt`, code: '123456' }, { 'x-forwarded-for': '203.0.113.7' })).status);
  R.D_limite_verificar = { contagem: tally(st), leitura: 'a 41.ª tentativa de qualquer pessoa no mesmo IP recebe 429, mesmo com o código certo (o limite é verificado antes de olhar para o código).' };
  srv.stop(); await sleep(400);
}

/* E) o que o cliente faz quando /api/auth/config responde 429/503 (nginx limit_req) ou falha: index.html:178-182 */
{
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').split('\n');
  R.E_cliente = { linhas: { api: '168-174: api() nunca rejeita; erro de rede/HTTP vira {error:"rede"} ou {} com _status', config: '178-182: if (!c || !c.enabled) { this.resolve(); return; }' },
    leitura: 'Se /api/auth/config falhar (503 do nginx limit_req, timeout de 12 s, rede instável) o cliente trata o servidor como SEM login e arranca o jogo; só depois o servidor recusa o join com code:"auth" (server.mjs:207) e o cliente mostra o login (index.html:468). Em /api/auth/ o nginx.conf aplica limit_req 30 pedidos/min + burst 10 por IP: cada página faz 2 pedidos (config + me).',
    trecho: html.slice(177, 182).join('\n') };
}

try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) {}
fs.writeFileSync(path.join(OUT, 'compat-auth-resultado.json'), JSON.stringify(R, null, 1));
console.log(JSON.stringify(R, null, 1).slice(0, 6000));
