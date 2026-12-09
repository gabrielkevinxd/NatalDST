// Auditoria: o que acontece quando o telemóvel perde a ligação WebSocket (ecrã apagado no lobby, mudança Wi-Fi↔4G, aparelho em segundo plano).
// Usa um proxy TCP entre a página e o servidor real para cortar a rede de forma controlada (reset, recusa, ou "buraco negro" sem aviso).
// Servidor com os valores por omissão (GONE_AFTER_S=45). Não altera nada no jogo.
// uso: node compat-ws.mjs [--only=S1,S2,S3]      resultado: verificacao\compat\compat-ws-resultado.json + compat-ws-*.png
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';
import { chromium } from 'playwright';
import { startServer, ROOT, sleep } from './lib.mjs';

const OUT = path.join(ROOT, 'verificacao', 'compat'); fs.mkdirSync(OUT, { recursive: true });
const GAME = 3953, PROXY = 3954;
const ONLY = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const want = id => !ONLY.length || ONLY.includes(id);
const UA_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
const T0 = Date.now(), say = m => console.log(((Date.now() - T0) / 1000).toFixed(1).padStart(6) + 's  ' + m);
let R = { quando: new Date().toISOString(), servidor: 'server.mjs com valores por omissão (goneAfterMs 45 s, ping do servidor a 15 s)', cenarios: {} };
const JSON_OUT = path.join(OUT, 'compat-ws-resultado.json');
if (ONLY.length) { try { R = JSON.parse(fs.readFileSync(JSON_OUT, 'utf8')); R.quando = new Date().toISOString(); } catch (e) {} }

/* proxy TCP controlável: pass | refuse (fecha logo) | blackhole (engole tudo, não fecha nada) */
function makeProxy(listenPort, targetPort) {
  const pairs = new Set(), st = { mode: 'pass', pairs };
  const srv = net.createServer(c => {
    if (st.mode === 'refuse') { c.destroy(); return; }
    const u = net.connect(targetPort, '127.0.0.1'), pair = { c, u };
    pairs.add(pair);
    const closeBoth = () => { pairs.delete(pair); c.destroy(); u.destroy(); };
    c.on('data', d => { if (st.mode === 'blackhole') return; if (!u.destroyed) u.write(d); });
    u.on('data', d => { if (st.mode === 'blackhole') return; if (!c.destroyed) c.write(d); });
    c.on('close', closeBoth); c.on('error', () => {}); u.on('error', () => {});
    u.on('close', () => { if (st.mode === 'blackhole') pair.zombie = true; else closeBoth(); });   // em "buraco negro" o telemóvel nunca fica a saber que o servidor fechou
  });
  srv.listen(listenPort, '127.0.0.1');
  st.killAll = () => { for (const p of [...pairs]) { p.c.destroy(); p.u.destroy(); pairs.delete(p); } };
  st.zombies = () => [...pairs].filter(p => p.zombie).length;
  st.close = () => { st.killAll(); srv.close(); };
  return st;
}

/* ecrã principal e outro jogador simulados, ligados direto ao servidor */
async function newRoom() {
  const host = { players: [], phase: '', room: '', ws: null };
  host.ws = new WebSocket(`ws://127.0.0.1:${GAME}/ws`);
  await new Promise((res, rej) => { host.ws.on('open', res); host.ws.on('error', rej); });
  host.ws.on('message', raw => { const m = JSON.parse(raw.toString()); if (m.t === 'h:ready') host.room = m.room; if (m.t === 'h:state') { host.players = m.players; host.phase = m.phase; host.startAt = m.startAt; } });
  host.ws.send(JSON.stringify({ t: 'host:create' }));
  for (let i = 0; i < 40 && !host.room; i++) await sleep(100);
  host.start = () => host.ws.send(JSON.stringify({ t: 'host:start' }));
  host.who = name => { const p = host.players.find(x => x.name === name); return p ? { conn: p.conn, late: p.late, st: p.st } : 'AUSENTE da sala'; };
  const bot = new WebSocket(`ws://127.0.0.1:${GAME}/ws`);
  await new Promise(res => bot.on('open', res));
  bot.on('message', () => {});
  bot.send(JSON.stringify({ t: 'join', room: host.room, name: 'Bot B' }));
  await sleep(500);
  host.close = () => { try { host.ws.close(); bot.close(); } catch (e) {} };
  return host;
}
const MPs = page => page.evaluate(() => { const f = window.__fibra, m = f.MP; return { joined: m.joined, connected: m.connected, phase: m.phase, late: m.late, pid: m.pid, retry: m.retry, wsState: m.ws ? m.ws.readyState : null, scenes: f.game.scene.getScenes(true).map(s => s.sys.settings.key), err: m.err }; });
const mkPhone = async (browser, room) => {
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: UA_IOS });
  const page = await ctx.newPage(); const errs = []; page.on('pageerror', e => errs.push(String(e.message || e)));
  await page.goto(`http://127.0.0.1:${PROXY}/?sala=${room}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
  await sleep(600);
  await page.fill('#nome', 'Telemovel'); await page.evaluate(() => document.getElementById('nome').blur()); await sleep(300);
  const r = await page.evaluate(() => { const c = window.__fibra.game.canvas.getBoundingClientRect(); return { l: c.left, t: c.top, w: c.width, h: c.height, by: window.__fibra.game.scene.getScene('Title').form[3].y }; });
  await page.touchscreen.tap(r.l + 480 * r.w / 960, r.t + r.by * r.h / 540);
  await page.waitForFunction(() => window.__fibra.MP.joined && window.__fibra.game.scene.isActive('MPLobby'), null, { timeout: 15000 });
  return { ctx, page, errs };
};

const srv = await startServer(GAME);
const proxy = makeProxy(PROXY, GAME);
const browser = await chromium.launch({ headless: true, args: GPU });
const phoneName = 'Telemovel';

/* ---- S1: o ecrã apaga no lobby durante mais de 45 s e o anfitrião carrega em "Começar corrida" ---- */
if (want('S1')) try {
  say('S1: telemóvel entra no lobby'); proxy.mode = 'pass';
  const host = await newRoom(); const { ctx, page, errs } = await mkPhone(browser, host.room);
  const before = { telemovel: await MPs(page), servidor: host.who(phoneName) };
  say('S1: ecrã apaga (rede cortada; novas ligações recusadas)'); proxy.mode = 'refuse'; proxy.killAll();
  const linha = [];
  for (let t = 5; t <= 50; t += 15) { await sleep(15000 - (t === 5 ? 10000 : 0)); linha.push({ aposSegundos: t, servidor: host.who(phoneName), telemovel: await MPs(page) }); say('S1: +' + t + ' s  servidor vê o telemóvel: ' + JSON.stringify(host.who(phoneName))); }
  await sleep(1000);
  say('S1: anfitrião carrega em Começar corrida (telemóvel desligado há ~' + Math.round((Date.now() - T0) / 1000) + ' s no relógio do teste)'); host.start();
  await sleep(1500); const apos = { servidor: host.who(phoneName), jogadores: host.players.map(p => p.name + (p.conn ? '' : ' (desligado)')), fase: host.phase };
  await sleep(5500);
  say('S1: telemóvel volta (ecrã desbloqueado, rede ok)'); proxy.mode = 'pass';
  await page.waitForFunction(() => window.__fibra.MP.joined && window.__fibra.MP.connected, null, { timeout: 20000 }).catch(() => {});
  await sleep(2500);
  const fim = { telemovel: await MPs(page), servidor: host.who(phoneName), texto: await page.evaluate(() => { const s = window.__fibra.game.scene.getScene('MPLobby'); return s && s.big ? (s.big.text + ' | ' + s.sub.text) : null; }) };
  await page.screenshot({ path: path.join(OUT, 'compat-ws-s1-lobby-adormecido-45s.png') });
  R.cenarios.S1_ecra_apaga_no_lobby_mais_de_45s = { antes: before, evolucao: linha, depoisDoStart: apos, depoisDeVoltar: fim, errosNaPagina: errs, log_servidor: srv.log().split('\n').filter(l => /Telemovel|Bot B|ronda|sala/.test(l)).slice(-12) };
  await ctx.close(); host.close();
} catch (e) { R.cenarios.S1_ecra_apaga_no_lobby_mais_de_45s = { erro: String(e.stack || e) }; }

/* ---- S2: o ecrã apaga menos de 45 s e a corrida arranca sem o telemóvel ---- */
if (want('S2')) try {
  say('S2: novo telemóvel entra no lobby'); proxy.mode = 'pass';
  const host = await newRoom(); const { ctx, page, errs } = await mkPhone(browser, host.room);
  proxy.mode = 'refuse'; proxy.killAll(); say('S2: ecrã apaga');
  await sleep(18000);
  say('S2: anfitrião começa a corrida (telemóvel desligado há ~18 s)'); host.start();
  await sleep(5500 + 6000);   // contagem de 5 s + 6 s de corrida
  const meio = { servidor: host.who(phoneName), fase: host.phase };
  say('S2: telemóvel volta, ~6 s depois do arranque'); proxy.mode = 'pass';
  await page.waitForFunction(() => window.__fibra.MP.joined && window.__fibra.MP.connected, null, { timeout: 20000 }).catch(() => {});
  await sleep(3500);
  const fim = await page.evaluate(() => { const f = window.__fibra, g = f.game.scene.getScene('Game'); return { scenes: f.game.scene.getScenes(true).map(s => s.sys.settings.key), phase: f.MP.phase, late: f.MP.late, elapsedAoVoltar_ms: g && g.elapsed != null ? Math.round(g.elapsed) : null }; });
  await page.screenshot({ path: path.join(OUT, 'compat-ws-s2-voltou-a-meio-da-corrida.png') });
  R.cenarios.S2_ecra_apaga_menos_de_45s = { aoArrancar: meio, depoisDeVoltar: fim, errosNaPagina: errs, nota: 'volta à corrida, mas a fase recomeça do início com o relógio já a contar (index.html:498-499, resumeMs)' };
  await ctx.close(); host.close();
} catch (e) { R.cenarios.S2_ecra_apaga_menos_de_45s = { erro: String(e.stack || e) }; }

/* ---- S3: ligação "zombie": o servidor desiste do telemóvel, o telemóvel não é avisado (mudança Wi-Fi↔4G, NAT que perdeu o estado) ---- */
if (want('S3')) try {
  say('S3: novo telemóvel entra no lobby'); proxy.mode = 'pass';
  const host = await newRoom(); const { ctx, page, errs } = await mkPhone(browser, host.room);
  const antes = { telemovel: await MPs(page), servidor: host.who(phoneName) };
  say('S3: rede passa a "buraco negro" (pacotes engolidos, nenhuma ligação fechada)'); proxy.mode = 'blackhole';
  const linha = [];
  for (let i = 1; i <= 8; i++) { await sleep(5000); linha.push({ seg: i * 5, servidor: host.who(phoneName), ws_readyState: (await MPs(page)).wsState, connected: (await MPs(page)).connected, zombiesNoProxy: proxy.zombies() }); }
  say('S3: rede volta ao normal (mas a ligação antiga já está morta no servidor)'); proxy.mode = 'pass';
  for (let i = 1; i <= 6; i++) { await sleep(5000); const m = await MPs(page); linha.push({ seg: 40 + i * 5, servidor: host.who(phoneName), ws_readyState: m.wsState, connected: m.connected, retry: m.retry, pid: m.pid === antes.telemovel.pid ? 'igual' : 'novo' }); }
  const hud = await page.evaluate(() => { const s = window.__fibra.game.scene.getScene('MPLobby'); return s ? { avisoSemLigacao: s.conn.text, lista: s.list.text.slice(0, 60) } : null; });
  await page.screenshot({ path: path.join(OUT, 'compat-ws-s3-zombie-sem-aviso.png') });
  R.cenarios.S3_ligacao_zombie = { antes, linhaDoTempo: linha, ecraDoTelemovelNoFim: hud, errosNaPagina: errs,
    conclusao: 'Se o servidor desiste do socket (ping/pong de 15 s, server.mjs:311) e o telemóvel não recebe o fecho, MP.ws continua OPEN e MP.connected=true para sempre: o cliente envia ping a cada 4 s (index.html:432-436) mas NUNCA verifica se o pong chega, por isso não reabre a ligação e o aviso "Sem ligação" não aparece. Aqui o proxy mantém aberto o lado do telemóvel (como quando a rede muda sem fechar o TCP); num aparelho real o browser acaba por detetar a ligação morta, mas só ao fim de um tempo que o jogo não controla. NÃO provado em iOS/Android reais.' };
  await ctx.close(); host.close();
} catch (e) { R.cenarios.S3_ligacao_zombie = { erro: String(e.stack || e) }; }

await browser.close(); proxy.close(); srv.stop();
fs.writeFileSync(JSON_OUT, JSON.stringify(R, null, 1));
console.log('\nresultado em verificacao\\compat\\compat-ws-resultado.json');
