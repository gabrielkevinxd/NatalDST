// Fibra para o Pai Natal — autenticação opcional por código de uso único enviado por email (restrito a um domínio).
// DESLIGADA por omissão: sem AUTH_ENABLED=1 nada disto corre e o jogo funciona exatamente como antes.
//
// Fluxo: POST /api/auth/request {email}  → envia um código de 6 dígitos (válido 10 min)
//        POST /api/auth/verify  {email, code} → cria a sessão (cookie assinado, HttpOnly)
//        GET  /api/auth/me | POST /api/auth/logout | GET /api/ranking | POST /api/run/start | POST /api/run/finish
// Persistência (utilizadores + ranking) num ficheiro JSON em DATA_DIR, escrito de forma atómica.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const envBool = v => /^(1|true|yes|sim|on)$/i.test(String(v || '').trim());
const envInt = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : d; };

export function createAuth({ env = process.env, rootDir, log = console.log, calcScore, minFinishMs, publicUrl = '' }) {
  const cfg = {
    enabled: envBool(env.AUTH_ENABLED),
    domain: String(env.AUTH_DOMAIN || 'dstelecom.pt').trim().toLowerCase().replace(/^@/, ''),
    secret: String(env.AUTH_SECRET || ''),
    sessionMs: envInt(env.AUTH_SESSION_DAYS, 30) * 86400e3,
    codeMs: envInt(env.AUTH_CODE_MINUTES, 10) * 60e3,
    devLog: envBool(env.AUTH_DEV_LOG),               // só para testes locais: escreve o código na consola em vez de o enviar
    trustProxy: envBool(env.TRUST_PROXY),
    // Limites. 200 pessoas no mesmo Wi-Fi saem todas pelo MESMO IP (NAT): o teto por IP é alto; o que protege a caixa de correio de cada pessoa é o limite por email.
    ipReqPerHour: envInt(env.AUTH_IP_REQ_PER_HOUR, 1000),         // pedidos de código por IP e hora (250 pessoas no mesmo NAT pedem ~250-750)
    ipVerifyPerHour: envInt(env.AUTH_IP_VERIFY_PER_HOUR, 4000),   // verificações de código por IP e hora
    emailReqPerHour: envInt(env.AUTH_EMAIL_REQ_PER_HOUR, 5),      // pedidos de código por email e hora
    globalReqPerHour: envInt(env.AUTH_GLOBAL_REQ_PER_HOUR, 3000), // emails enviados por hora, no total (protege a quota do fornecedor SMTP)
    dataDir: path.resolve(env.DATA_DIR || path.join(rootDir, 'data')),
    smtp: { host: env.SMTP_HOST || '', port: envInt(env.SMTP_PORT, 465), secure: env.SMTP_SECURE == null || env.SMTP_SECURE === '' ? envInt(env.SMTP_PORT, 465) === 465 : envBool(env.SMTP_SECURE),
      user: env.SMTP_USER || '', pass: env.SMTP_PASS || '', from: env.SMTP_FROM || env.SMTP_USER || '' },
    cookie: 'fibra_sess'
  };
  const secure = /^https:/i.test(publicUrl);
  const api = { cfg, enabled: cfg.enabled };
  if (!cfg.enabled) { api.handle = () => false; api.userFromReq = () => null; api.recordScore = () => {}; api.publicConfig = () => ({ enabled: false }); return api; }

  if (cfg.secret.length < 16) throw new Error('AUTH_ENABLED=1 exige AUTH_SECRET com pelo menos 16 caracteres (gera com: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))").');
  if (!cfg.smtp.host && !cfg.devLog) throw new Error('AUTH_ENABLED=1 exige SMTP_HOST/SMTP_USER/SMTP_PASS (ou AUTH_DEV_LOG=1 só para testes locais).');
  if (cfg.devLog && secure) log('⚠ AUTH_DEV_LOG=1 com PUBLIC_URL https: os códigos aparecem nos logs. Desliga em produção.');

  /* ---------------------------- armazenamento ---------------------------- */
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const FILE = path.join(cfg.dataDir, 'auth.json');
  let db = { users: {}, ranking: [] };               // users: email → { name, created, last } ; ranking: melhor resultado por email
  try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (j && typeof j === 'object') db = { users: j.users || {}, ranking: Array.isArray(j.ranking) ? j.ranking : [] }; }
  catch (e) {
    if (e && e.code !== 'ENOENT') {   // ficheiro ilegível: guarda uma cópia antes de o próximo flush o sobrescrever (nunca perder o ranking em silêncio)
      const bak = FILE + '.corrompido-' + Date.now();
      try { fs.copyFileSync(FILE, bak); console.error('auth: ' + FILE + ' ilegível (' + e.message + '); cópia em ' + bak); } catch (x) { console.error('auth: ' + FILE + ' ilegível e sem cópia:', x.message); }
    }
  }
  let saveT = null;
  const flush = () => {
    saveT = null;
    try { const tmp = FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(db)); fs.renameSync(tmp, FILE); } catch (e) { console.error('auth: não consegui gravar', FILE, e.message); }
  };
  const save = () => { if (!saveT) { saveT = setTimeout(flush, 400); saveT.unref(); } };
  process.on('exit', () => { if (saveT) flush(); });
  const keyOf = email => crypto.createHash('sha256').update(email).digest('hex').slice(0, 24);   // o ranking público nunca expõe o email

  /* ------------------------------- sessão -------------------------------- */
  const b64 = b => Buffer.from(b).toString('base64url');
  const sign = s => crypto.createHmac('sha256', cfg.secret).update(s).digest('base64url');
  const makeToken = email => { const body = b64(JSON.stringify({ e: email, x: Date.now() + cfg.sessionMs })); return body + '.' + sign(body); };
  function readToken(tok) {
    try {   // um cookie malformado (qualquer carácter, mesmo latin1) nunca pode ser uma exceção: é só "sem sessão"
      if (typeof tok !== 'string' || tok.length > 600) return null; const i = tok.indexOf('.'); if (i < 1) return null;
      const body = tok.slice(0, i), sig = Buffer.from(tok.slice(i + 1)), want = Buffer.from(sign(body));
      if (sig.length !== want.length || !crypto.timingSafeEqual(sig, want)) return null;   // comparar BYTES (UTF-8), não caracteres: um "é" na assinatura dava 44 bytes e RangeError
      const o = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); if (!o || typeof o.e !== 'string' || !(o.x > Date.now()) || !validEmail(o.e)) return null; return o.e;
    } catch (e) { return null; }
  }
  const cookies = req => { const o = {}; try { for (const part of String(req.headers.cookie || '').split(';')) { const i = part.indexOf('='); if (i > 0) o[part.slice(0, i).trim()] = part.slice(i + 1).trim(); } } catch (e) {} return o; };
  function userFromReq(req) {
    try {
      const email = readToken(cookies(req)[cfg.cookie]); if (!email) return null;
      const u = db.users[email]; return { email, name: (u && u.name) || '', key: keyOf(email) };
    } catch (e) { return null; }
  }
  const cookieHeader = (val, maxAgeS) => `${cfg.cookie}=${val}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeS}` + (secure ? '; Secure' : '');

  /* ------------------------------ email/código --------------------------- */
  const EMAIL_RE = /^[a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9.-]{1,190}$/;
  function validEmail(e) { return typeof e === 'string' && e.length <= 254 && EMAIL_RE.test(e) && e.endsWith('@' + cfg.domain) && e.split('@').length === 2; }
  const normEmail = v => String(v == null ? '' : v).trim().toLowerCase();

  const codes = new Map();                          // email → { hash, plain, exp, tries, sentAt }  (plain só em memória: reenviar = o MESMO código, nunca um novo que invalida o anterior)
  const hits = new Map();                           // limites: chave → [timestamps]
  function limited(key, max, windowMs) {
    const t = Date.now(), arr = (hits.get(key) || []).filter(x => t - x < windowMs);
    if (arr.length >= max) { hits.set(key, arr); return true; }
    arr.push(t); hits.set(key, arr); return false;
  }
  // vários limites de uma vez: um pedido RECUSADO não gasta quota em nenhum deles (antes o teto global era gasto por pedidos já recusados pelo IP ou pelo email)
  function limitedAll(list, windowMs) {
    const t = Date.now(), arrs = list.map(([k]) => { const a = (hits.get(k) || []).filter(x => t - x < windowMs); hits.set(k, a); return a; });
    if (arrs.some((a, i) => a.length >= list[i][1])) return true;
    arrs.forEach(a => a.push(t)); return false;
  }
  const refund = key => { const a = hits.get(key); if (a && a.length) a.pop(); };   // um envio que falhou por culpa do SMTP não gasta a quota da pessoa
  setInterval(() => { const t = Date.now(); for (const [k, v] of codes) if (v.exp < t) codes.delete(k); for (const [k, v] of hits) if (!v.some(x => t - x < 3600e3)) hits.delete(k); }, 60e3).unref();
  const hashCode = (email, code) => crypto.createHmac('sha256', cfg.secret).update(email + ':' + code).digest('hex');

  let transport = null;
  async function sendMail(to, code) {
    if (cfg.devLog) { log(`[auth-dev] código para ${to}: ${code}`); return; }
    if (!transport) {   // ligações SMTP reutilizadas (pool) e com tempos limite: 200 pedidos não abrem 200 ligações TLS nem ficam 2 minutos à espera de um SMTP morto
      const nm = await import('nodemailer');
      transport = (nm.default || nm).createTransport({ host: cfg.smtp.host, port: cfg.smtp.port, secure: cfg.smtp.secure, auth: cfg.smtp.user ? { user: cfg.smtp.user, pass: cfg.smtp.pass } : undefined,
        pool: true, maxConnections: 4, maxMessages: 100, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 20000 });
    }
    await transport.sendMail({
      from: cfg.smtp.from, to, subject: `O teu código para o jogo da Fibra: ${code}`,
      text: `Olá!\n\nO teu código para entrar no jogo "Fibra ótica na casa do Pai Natal" é: ${code}\n\nÉ válido durante ${Math.round(cfg.codeMs / 60000)} minutos. Se não pediste este código, ignora esta mensagem.\n\nDS Telecom`,
      html: `<div style="font-family:Trebuchet MS,Segoe UI,Arial,sans-serif;max-width:420px;margin:auto;padding:24px;background:#01112B;color:#F8F8F8;border-radius:14px"><h2 style="margin:0 0 8px;color:#ffd866">Fibra ótica na casa do Pai Natal</h2><p>O teu código para entrar no jogo:</p><p style="font-size:36px;letter-spacing:8px;font-weight:bold;background:#028BA6;padding:12px 18px;border-radius:10px;text-align:center;margin:12px 0">${code}</p><p style="color:#7fa8c2;font-size:13px">Válido durante ${Math.round(cfg.codeMs / 60000)} minutos. Se não pediste este código, ignora esta mensagem.</p></div>`
    });
  }

  /* -------------------------------- ranking ------------------------------- */
  const rankSort = (a, b) => b.score - a.score || a.timeMs - b.timeMs || a.ts - b.ts;
  function recordScore(email, name, score, timeMs, mode) {
    if (!email || !validEmail(email)) return null;
    const u = db.users[email] || (db.users[email] = { created: Date.now() }); if (name) u.name = String(name).slice(0, 16); u.last = Date.now(); u.plays = (u.plays || 0) + 1;
    const k = keyOf(email); let e = db.ranking.find(r => r.k === k);
    if (!e) { e = { k, name: u.name || 'Anónimo', score: 0, timeMs: 0, ts: 0, mode, plays: 0 }; db.ranking.push(e); }
    e.plays++; e.name = u.name || e.name;
    if (score > e.score || (score === e.score && (!e.timeMs || timeMs < e.timeMs))) { e.score = score; e.timeMs = timeMs; e.ts = Date.now(); e.mode = mode; }
    db.ranking.sort(rankSort); if (db.ranking.length > 2000) db.ranking.length = 2000;
    save(); return { rank: db.ranking.findIndex(r => r.k === k) + 1, total: db.ranking.length, best: e.score };
  }
  const topList = (n, meKey) => db.ranking.slice(0, n).map((r, i) => ({ pos: i + 1, name: r.name, score: r.score, timeMs: r.timeMs, mode: r.mode, me: r.k === meKey }));

  /* ----------------------------- corridas individuais --------------------- */
  const runs = new Map();                            // token → { k, t0 }
  const newRun = k => { const id = crypto.randomBytes(12).toString('base64url'); runs.set(id, { k, t0: Date.now() }); if (runs.size > 5000) runs.delete(runs.keys().next().value); return id; };

  /* ---------------------------------- HTTP -------------------------------- */
  // IP do cliente. Atrás do nginx/Cloudflare (TRUST_PROXY=1): X-Real-IP (definido pelo nosso nginx) ou o ÚLTIMO elemento de X-Forwarded-For (o que o nosso proxy acrescentou;
  // o primeiro vem do cliente e é forjável). Nada disto é usado sem TRUST_PROXY.
  const clientIp = req => {
    if (cfg.trustProxy) {
      const real = String(req.headers['x-real-ip'] || '').trim(); if (real) return real.slice(0, 64);
      const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean); if (xff.length) return xff[xff.length - 1].slice(0, 64);
    }
    return req.socket.remoteAddress || '?';
  };
  const SEC = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' };
  const json = (res, code, o, extra) => { if (res.headersSent || res.writableEnded) return; const b = JSON.stringify(o); res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(b) }, SEC, extra || {})); res.end(b); };
  function readBody(req, cb) {
    let n = 0; const parts = [];
    req.on('data', c => { n += c.length; if (n > 2048) { req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { cb(null, JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch (e) { cb(e); } });
    req.on('error', () => cb(new Error('read')));
  }
  function sameOrigin(req) {
    const o = req.headers.origin; if (!o) return true;
    try { const h = new URL(o).host; return h === req.headers.host || (publicUrl && h === new URL(publicUrl).host); } catch (e) { return false; }
  }

  api.publicConfig = () => ({ enabled: true, domain: cfg.domain });
  api.userFromReq = userFromReq;
  api.recordScore = recordScore;
  api.cookieName = cfg.cookie;

  // devolve true se tratou o pedido
  api.handle = function handle(req, res, p) {
    if (p === '/api/auth/config' && req.method === 'GET') return json(res, 200, api.publicConfig()), true;
    if (p === '/api/auth/me' && req.method === 'GET') { const u = userFromReq(req); return json(res, 200, u ? { ok: true, email: u.email, name: u.name } : { ok: false }), true; }
    if (p === '/api/ranking' && req.method === 'GET') { const u = userFromReq(req); return json(res, 200, { top: topList(20, u && u.key), total: db.ranking.length }), true; }
    if (!p.startsWith('/api/auth/') && !p.startsWith('/api/run/')) return false;
    if (req.method !== 'POST') { json(res, 405, { error: 'metodo' }); return true; }
    if (!sameOrigin(req) || !/^application\/json/i.test(req.headers['content-type'] || '')) { json(res, 403, { error: 'pedido_invalido' }); return true; }
    const ip = clientIp(req);
    readBody(req, (err, m) => { try {
      if (err || !m || typeof m !== 'object') return json(res, 400, { error: 'pedido_invalido', msg: 'Pedido inválido.' });
      if (p === '/api/auth/request') {
        const email = normEmail(m.email);
        if (!validEmail(email)) return json(res, 400, { error: 'dominio', msg: `Só é possível entrar com um email @${cfg.domain}.` });
        const prev = codes.get(email); if (prev && Date.now() - prev.sentAt < 30e3) return json(res, 429, { error: 'espera', msg: 'Espera uns segundos antes de pedir outro código.' });   // antes dos limites: carregar em "Reenviar" não gasta a quota
        // o limite que protege cada pessoa é o POR EMAIL; o do IP é só um teto alto (200 pessoas atrás do mesmo Wi-Fi/NAT partilham um IP) e há um teto global para a quota do SMTP
        if (limitedAll([['ip:' + ip, cfg.ipReqPerHour], ['em:' + email, cfg.emailReqPerHour], ['g:all', cfg.globalReqPerHour]], 3600e3)) return json(res, 429, { error: 'limite', msg: 'Demasiados pedidos. Tenta novamente daqui a uns minutos.' });
        const live = prev && prev.plain && prev.exp > Date.now();                                       // reenviar = o MESMO código (o email que chegar primeiro continua a servir)
        const code = live ? prev.plain : String(crypto.randomInt(0, 1000000)).padStart(6, '0');
        const ent = { hash: hashCode(email, code), plain: code, exp: Date.now() + cfg.codeMs, tries: live ? prev.tries : 0, sentAt: Date.now() }; codes.set(email, ent);
        let answered = false; const ttlMin = Math.round(cfg.codeMs / 60000), answer = (st, o) => { if (!answered) { answered = true; clearTimeout(slow); json(res, st, o); } };
        const slow = setTimeout(() => answer(200, { ok: true, ttlMin }), 5000);                          // SMTP lento: responde na mesma ao fim de 5 s (o email segue na fila; o botão "Reenviar" fica disponível)
        slow.unref();
        sendMail(email, code).then(() => answer(200, { ok: true, ttlMin }))
          .catch(e => { console.error('auth: falha ao enviar email:', e && e.message); if (codes.get(email) === ent) codes.delete(email); refund('g:all'); refund('ip:' + ip); refund('em:' + email); answer(502, { error: 'smtp', msg: 'Não foi possível enviar o email agora. Tenta novamente.' }); });
        return;
      }
      if (p === '/api/auth/verify') {
        const email = normEmail(m.email), code = String(m.code == null ? '' : m.code).replace(/\D/g, '');
        if (!validEmail(email) || code.length !== 6) return json(res, 400, { error: 'codigo', msg: 'Código inválido.' });
        if (limited('v:' + ip, cfg.ipVerifyPerHour, 3600e3)) return json(res, 429, { error: 'limite', msg: 'Demasiadas tentativas. Tenta mais tarde.' });
        const c = codes.get(email);
        if (!c || c.exp < Date.now()) return json(res, 400, { error: 'expirado', msg: 'O código expirou. Pede um novo.' });
        if (++c.tries > 5) { codes.delete(email); return json(res, 429, { error: 'tentativas', msg: 'Demasiadas tentativas. Pede um novo código.' }); }
        const a = Buffer.from(c.hash), b = Buffer.from(hashCode(email, code));
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return json(res, 400, { error: 'codigo', msg: 'Código incorreto.' });
        codes.delete(email);
        const u = db.users[email] || (db.users[email] = { created: Date.now() }); u.last = Date.now(); save();
        log('auth: sessão iniciada —', email.replace(/^(.).*(@.*)$/, '$1***$2'));
        return json(res, 200, { ok: true, email, name: u.name || '' }, { 'Set-Cookie': cookieHeader(makeToken(email), Math.floor(cfg.sessionMs / 1000)) });
      }
      if (p === '/api/auth/logout') return json(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader('', 0) });
      const u = userFromReq(req);
      if (!u) return json(res, 401, { error: 'sem_sessao', msg: 'Inicia sessão primeiro.' });
      if (p === '/api/auth/name') { const nm = String(m.name == null ? '' : m.name).replace(/[<>&"'`\\\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16); if (!nm) return json(res, 400, { error: 'nome' }); (db.users[u.email] || (db.users[u.email] = { created: Date.now() })).name = nm; save(); return json(res, 200, { ok: true, name: nm }); }
      if (p === '/api/run/start') return json(res, 200, { run: newRun(u.key) });
      if (p === '/api/run/finish') {                // corrida individual: o servidor confere o tempo e recalcula a pontuação
        const r = runs.get(String(m.run || '')); if (!r || r.k !== u.key) return json(res, 400, { error: 'corrida', msg: 'Corrida desconhecida.' });
        runs.delete(String(m.run));
        const wall = Date.now() - r.t0, timeMs = Math.round(Number(m.timeMs));
        if (!Number.isFinite(timeMs) || timeMs < minFinishMs || timeMs > wall + 3000) return json(res, 400, { error: 'tempo', msg: 'Tempo não aceite.' });
        const dh = Math.min(99, Math.max(0, Math.round(Number(m.dh) || 0))), rem = Math.min(100, Math.max(0, Math.round(Number(m.rem) || 0)));
        const sc = calcScore(timeMs, dh, rem).total, rk = recordScore(u.email, String(m.name || '').replace(/[<>&"'`\\\u0000-\u001f]/g, '').trim().slice(0, 16) || u.name, sc, timeMs, 'solo');
        return json(res, 200, Object.assign({ ok: true, score: sc }, rk));
      }
      json(res, 404, { error: 'nao_encontrado' });
    } catch (e) { console.error('auth: erro no pedido', p, e && e.stack || e); try { if (!res.headersSent) json(res, 500, { error: 'interno', msg: 'Erro interno. Tenta novamente.' }); } catch (x) {} } });
    return true;
  };
  log(`auth: ligada (domínio @${cfg.domain}, ${cfg.devLog ? 'códigos na consola — SÓ PARA TESTES' : 'envio por SMTP ' + cfg.smtp.host}); dados em ${cfg.dataDir}`);
  return api;
}
