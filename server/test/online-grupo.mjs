// Fase 1 online, ponto 4: só a ENTRADA no modo grupo (sem token não há anfitrião, não se começa nenhuma corrida). Máx. 2 jogadores TESTE-*.
// Uso: node online-grupo.mjs [--url=https://natal.devlopereu.com] [--segundos=60]
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { watchPage, check, results, SHOTS, sleep } from './lib.mjs';
const arg = (k, d) => (process.argv.find(a => a.startsWith('--' + k + '=')) || '--' + k + '=' + d).split('=')[1];
const URL_ = arg('url', 'https://natal.devlopereu.com').replace(/\/$/, ''), HOLD = +arg('segundos', 60);
const OUT = path.join(SHOTS, 'online'); fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true });
const bag = {}, info = {};
const wsOf = {};
async function entrar(nome, ua) {
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: ua });
  const page = await ctx.newPage(); watchPage(page, nome, bag);
  const st = wsOf[nome] = { urls: [], sent: 0, pings: 0, rx: 0, pongs: 0, closed: 0, voz: [] };
  page.on('request', r => { if (/\/audio\/voz\//.test(r.url())) st.voz.push(r.url()); });
  page.on('websocket', ws => {
    st.urls.push(ws.url());
    ws.on('framesent', f => { st.sent++; if (/"t"\s*:\s*"ping"/.test(String(f.payload))) st.pings++; });
    ws.on('framereceived', f => { st.rx++; if (/"t"\s*:\s*"pong"/.test(String(f.payload))) st.pongs++; });
    ws.on('close', () => { st.closed++; });
  });
  const resp = await page.goto(URL_ + '/dstelecom', { waitUntil: 'load', timeout: 60000 });
  st.finalUrl = page.url(); st.redirChain = []; for (let r = resp.request(); r; r = r.redirectedFrom()) st.redirChain.unshift(r.url());
  await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 60000 });
  await page.fill('#nome', nome); await page.press('#nome', 'Enter');
  await page.waitForFunction(() => window.__fibra.MP.joined && window.__fibra.game.scene.isActive('MPLobby'), null, { timeout: 30000 });
  return { ctx, page };
}
const lobbyTxt = p => p.evaluate(() => window.__fibra.game.scene.getScene('MPLobby').children.list.filter(o => typeof o.text === 'string' && o.text).map(o => o.text));
let A, B;
try {
  A = await entrar('TESTE-1', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1');
  B = await entrar('TESTE-2', 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36');
  await sleep(1500);
  for (const [n, h] of [['TESTE-1', A], ['TESTE-2', B]]) {
    const s = wsOf[n];
    check(n + ': /dstelecom redireciona para /?sala=DSTELECOM', /\/\?sala=DSTELECOM$/.test(s.finalUrl) && s.redirChain.length >= 2, s.redirChain.join(' → '));
    const t = await lobbyTxt(h.page);
    check(n + ': lobby "Olá, ' + n + '!" e "À espera do início…"', t.includes('Olá, ' + n + '!') && t.includes('À espera do início…'), JSON.stringify(t));
    check(n + ': sem "Sala DSTELECOM" no lobby nem no DOM', !t.some(x => /Sala DSTELECOM/i.test(x)) && !/Sala DSTELECOM/i.test(await h.page.evaluate(() => document.body.innerText)));
    check(n + ': WebSocket wss://…/ws aberto através da Cloudflare', s.urls.some(u => u === URL_.replace('https', 'wss') + '/ws'), s.urls.join(','));
    await h.page.screenshot({ path: path.join(OUT, `grupo-${n}-lobby.png`) });
  }
  const p0 = { 'TESTE-1': wsOf['TESTE-1'].pings, 'TESTE-2': wsOf['TESTE-2'].pings }, r0 = { 'TESTE-1': wsOf['TESTE-1'].pongs, 'TESTE-2': wsOf['TESTE-2'].pongs };
  console.log('  … a manter 2 ligações durante ' + HOLD + ' s');
  const t0 = Date.now(); let drop = 0;
  while (Date.now() - t0 < HOLD * 1000) { await sleep(5000); for (const h of [A, B]) if (!(await h.page.evaluate(() => window.__fibra.MP.connected))) drop++; }
  for (const n of ['TESTE-1', 'TESTE-2']) {
    const s = wsOf[n];
    check(n + ': ligação mantida ' + HOLD + ' s com pings (e respostas)', drop === 0 && s.closed === 0 && s.pings - p0[n] >= 3 && s.pongs - r0[n] >= 3, `pings +${s.pings - p0[n]}, pongs +${s.pongs - r0[n]}, frames enviados ${s.sent}/recebidos ${s.rx}, quedas ${drop}, closes ${s.closed}`);
  }
  // reconexão: TESTE-1 offline 10 s
  const s1 = wsOf['TESTE-1']; const urls0 = s1.urls.length;
  await A.ctx.setOffline(true); await sleep(10000);
  const offTxt = await lobbyTxt(A.page);
  await A.page.screenshot({ path: path.join(OUT, 'grupo-TESTE-1-offline.png') });
  await A.ctx.setOffline(false);
  const tR = Date.now();
  let back = true; await A.page.waitForFunction(() => window.__fibra.MP.connected && window.__fibra.MP.joined && window.__fibra.game.scene.isActive('MPLobby'), null, { timeout: 45000 }).catch(() => { back = false; });
  const t = await lobbyTxt(A.page);
  check('TESTE-1: reconexão após 10 s offline regressa ao lobby', back && t.includes('Olá, TESTE-1!') && t.includes('À espera do início…'), `voltou em ${((Date.now() - tR) / 1000).toFixed(1)} s; texto offline: ${JSON.stringify(offTxt.filter(x => /ligação|tentar/i.test(x)))}; novos WS ${s1.urls.length - urls0}`);
  await A.page.screenshot({ path: path.join(OUT, 'grupo-TESTE-1-reconectado.png') });
  await sleep(2000);
  const n2 = await A.page.evaluate(() => window.__fibra.MP.n);
  check('lobby de TESTE-1 mostra 2 jogadores (sem duplicado após reconexão)', n2 === 2, 'n=' + n2);
  // saída: TESTE-2 fecha; TESTE-1 vê a contagem baixar (GONE_AFTER_S)
  const tc = Date.now(); await B.ctx.close();
  let gone = null; for (let i = 0; i < 30; i++) { if (await A.page.evaluate(() => window.__fibra.MP.n) === 1) { gone = (Date.now() - tc) / 1000; break; } await sleep(1000); }
  check('TESTE-2 fechou e o servidor retirou-o (GONE_AFTER_S)', gone !== null, gone === null ? 'continua listado ao fim de 30 s: o servidor guarda o jogador desligado (reconexão) até PURGE_AFTER_S=30 min; só deixa de bloquear a ronda após GONE_AFTER_S=150 s' : 'TESTE-1 passou a ver 1 jogador ao fim de ' + gone.toFixed(1) + ' s');
  info.GONE_AFTER_S = gone;
  await A.ctx.close();
  for (const n of ['TESTE-1', 'TESTE-2']) check(n + ': nenhum pedido a /audio/voz/', wsOf[n].voz.length === 0, wsOf[n].voz.join(','));
} catch (e) { check('execução sem exceção', false, e.stack || String(e)); }
if (bag.console) bag.console = bag.console.filter(x => !/ERR_INTERNET_DISCONNECTED/.test(x));   // esperado: provocámos 10 s offline
for (const k of ['console', 'pageerror', 'http', 'requestfailed']) check('zero ' + k, !(bag[k] && bag[k].length), (bag[k] || []).slice(0, 5).join(' | '));
await browser.close();
const bad = results.filter(r => !r.ok);
console.log(`\nGrupo online (entrada): ${results.length - bad.length}/${results.length} verificações OK`);
fs.writeFileSync(path.join(OUT, 'grupo-resultado.json'), JSON.stringify({ results, info, ws: wsOf, bag }, null, 1));
process.exit(bad.length ? 1 : 0);
