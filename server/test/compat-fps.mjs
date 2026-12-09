// Auditoria de desempenho em telemóveis fracos: tempo até ao título (rede + CPU limitadas), FPS por cena com CPU limitado,
// WebGL vs Canvas, custo da aurora, memória de texturas. Chromium emulado (CDP): o CPU é "abrandado" por um multiplicador,
// que NÃO equivale a um modelo concreto de telemóvel. A GPU é a deste PC (flags d3d11) ou por software (SwiftShader) — ver "gpu".
// uso: node compat-fps.mjs [--only=carga,fps,aurora,texturas]       resultado: verificacao\compat\compat-fps-resultado.json
import http from 'node:http';
import zlib from 'node:zlib';
import path from 'node:path';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { startServer, ROOT, sleep } from './lib.mjs';

const OUT = path.join(ROOT, 'verificacao', 'compat'); fs.mkdirSync(OUT, { recursive: true });
const GAME = 3955, GZ = 3956;
const ONLY = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const want = id => !ONLY.length || ONLY.includes(id);
const UA_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const UA_AND = 'Mozilla/5.0 (Linux; Android 11; SM-A125F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
const T0 = Date.now(), say = m => console.log(((Date.now() - T0) / 1000).toFixed(1).padStart(6) + 's  ' + m);
const JSON_OUT = path.join(OUT, 'compat-fps-resultado.json');
let R = { quando: new Date().toISOString(), aviso: 'Chromium emulado; multiplicador de CPU arbitrário; GPU de secretária. Serve para comparar configurações entre si, não para prever FPS num aparelho concreto.' };
if (ONLY.length) { try { R = JSON.parse(fs.readFileSync(JSON_OUT, 'utf8')); R.quando = new Date().toISOString(); } catch (e) {} }

/* proxy que comprime como o nginx do deploy\nginx.conf (gzip nível 1, só html/js/json/svg/css) */
function startGz() {
  const types = /^(text\/html|text\/css|application\/javascript|application\/json|image\/svg\+xml)/;
  const s = http.createServer((req, res) => {
    const h = Object.assign({}, req.headers); delete h['accept-encoding']; h.host = '127.0.0.1:' + GAME;
    const up = http.request({ host: '127.0.0.1', port: GAME, path: req.url, method: req.method, headers: h }, r => {
      const parts = []; r.on('data', d => parts.push(d));
      r.on('end', () => {
        let body = Buffer.concat(parts); const hh = Object.assign({}, r.headers);
        if (/gzip/.test(req.headers['accept-encoding'] || '') && types.test(String(hh['content-type'] || '')) && r.statusCode === 200) { body = zlib.gzipSync(body, { level: 1 }); hh['content-encoding'] = 'gzip'; }
        hh['content-length'] = body.length; res.writeHead(r.statusCode, hh); res.end(body);
      });
    });
    up.on('error', () => { res.writeHead(502); res.end(); }); req.pipe(up);
  });
  s.listen(GZ, '127.0.0.1'); return s;
}
const sampler = `window.__fpsSample = ms => new Promise(res => { const ts = []; let last = performance.now(); const t0 = last; function f(now) { ts.push(now - last); last = now; if (now - t0 < ms) requestAnimationFrame(f); else res(ts); } requestAnimationFrame(f); });`;
const stats = ts => { const a = ts.slice(3).slice().sort((x, y) => x - y), n = a.length, mean = a.reduce((s, v) => s + v, 0) / n; const p = q => a[Math.min(n - 1, Math.floor(q * n))]; return { frames: n, fpsMedio: +(1000 / mean).toFixed(1), msMediano: +p(0.5).toFixed(1), msP95: +p(0.95).toFixed(1), msMax: +a[n - 1].toFixed(0), pctMais33ms: +(100 * a.filter(v => v > 33.4).length / n).toFixed(0), pctMais50ms: +(100 * a.filter(v => v > 50).length / n).toFixed(0) }; };
const toGame = (page, scene) => page.evaluate(async scene => {
  const f = window.__fibra, sm = f.game.scene; sm.getScenes(true).forEach(s => sm.stop(s.sys.settings.key)); f.State.player = 'Teste';
  const t0 = performance.now(); sm.start(scene);
  await new Promise(res => { const s = sm.getScene(scene); const done = () => res(); if (s.sys.settings.status >= 5 /* RUNNING */) done(); else s.events.once('create', done); setTimeout(done, 20000); });
  return Math.round(performance.now() - t0);
}, scene);

const srv = await startServer(GAME);
const gz = startGz();

/* ---------- 1) tempo até ao título: rede + CPU, sem compressão (servidor directo) vs com gzip (como o nginx) ---------- */
if (want('carga')) try {
  const browser = await chromium.launch({ headless: true, args: GPU });
  const perfis = [
    { nome: 'iPhone recente, 4G bom (9 Mbit/s, 170 ms), CPU 1,5x', ua: UA_IOS, vp: [844, 390], dpr: 3, bps: 9e6, rtt: 170, cpu: 1.5 },
    { nome: 'Android médio, 4G congestionada (2 Mbit/s, 300 ms), CPU 4x', ua: UA_AND, vp: [851, 393], dpr: 2.75, bps: 2e6, rtt: 300, cpu: 4 },
    { nome: 'Android fraco, 4G congestionada (2 Mbit/s, 300 ms), CPU 6x', ua: UA_AND, vp: [800, 360], dpr: 2, bps: 2e6, rtt: 300, cpu: 6 },
    { nome: 'Android fraco, Wi-Fi sobrecarregado (0,75 Mbit/s, 150 ms), CPU 6x', ua: UA_AND, vp: [800, 360], dpr: 2, bps: 0.75e6, rtt: 150, cpu: 6 }
  ];
  const rows = [];
  for (const p of perfis) for (const modo of ['directo (sem compressão)', 'com gzip (como o nginx)']) {
    const ctx = await browser.newContext({ viewport: { width: p.vp[0], height: p.vp[1] }, deviceScaleFactor: p.dpr, isMobile: true, hasTouch: true, userAgent: p.ua });
    const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: p.rtt, downloadThroughput: p.bps / 8, uploadThroughput: p.bps / 8 / 4 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: p.cpu });
    let bytes = 0; cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength || 0; });
    const url = modo.startsWith('directo') ? `http://127.0.0.1:${GAME}/?sala=ABCD` : `http://127.0.0.1:${GZ}/?sala=ABCD`;
    const t0 = Date.now();
    await page.goto(url, { waitUntil: 'commit' });
    let ok = true; await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 150000 }).catch(() => { ok = false; });
    const ms = Date.now() - t0;
    rows.push({ perfil: p.nome, modo, ate_ao_titulo_s: ok ? +(ms / 1000).toFixed(1) : 'timeout', bytes_descarregados_KB: Math.round(bytes / 1024) });
    say(rows[rows.length - 1].perfil + ' | ' + modo + ' → ' + rows[rows.length - 1].ate_ao_titulo_s + ' s, ' + rows[rows.length - 1].bytes_descarregados_KB + ' KB');
    await ctx.close();
  }
  R.carga = rows; await browser.close();
} catch (e) { R.carga = { erro: String(e.stack || e) }; }

/* ---------- 2) FPS por cena com CPU limitado: WebGL vs Canvas, GPU vs software ---------- */
async function fpsRun(browser, { canvas, cpu, vp, dpr, ua, aurora = true }) {
  const ctx = await browser.newContext({ viewport: { width: vp[0], height: vp[1] }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true, userAgent: ua });
  if (canvas) await ctx.route(/\/$|\/\?/, async route => { const r = await route.fetch(); let body = await r.text(); body = body.replace('type: Phaser.AUTO', 'type: Phaser.CANVAS'); await route.fulfill({ response: r, body }); });
  await ctx.addInitScript(sampler);
  const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  const t0 = Date.now(); await page.goto(`http://127.0.0.1:${GAME}/?touch=1`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 120000 });
  const bootMs = Date.now() - t0;
  if (!aurora) await page.evaluate(() => { window.drawAurora = () => {}; });
  const out = { renderer: await page.evaluate(() => window.__fibra.game.config.renderType === 2 ? 'CANVAS' : 'WEBGL'), bootAteTitulo_ms: bootMs };
  await sleep(1500); out.title = stats(await page.evaluate(() => window.__fpsSample(5000)));
  out.criarJogo_ms = await toGame(page, 'Game');
  await page.waitForFunction(() => { const g = window.__fibra.game.scene.getScene('Game'); return g && g.controlEnabled; }, null, { timeout: 60000 }).catch(() => {});
  await sleep(1000); out.jogoInicio = stats(await page.evaluate(() => window.__fpsSample(5000)));
  await page.evaluate(() => { const g = window.__fibra.game.scene.getScene('Game'); g.player.setPosition(3500, 300); g.player.body.setVelocity(0, 0); });
  await sleep(2500); out.jogoVentoNeve = stats(await page.evaluate(() => window.__fpsSample(5000)));
  out.jsHeapMB = await page.evaluate(() => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null);
  await ctx.close(); return out;
}
if (want('fps')) try {
  const dev = { vp: [800, 360], dpr: 2, ua: UA_AND };
  const R2 = [];
  const configs = [
    { gpu: 'GPU (d3d11) + WebGL', args: GPU, canvas: false, cpus: [1, 4, 6] },
    { gpu: 'GPU (d3d11) + Canvas 2D (fallback do Phaser.AUTO)', args: GPU, canvas: true, cpus: [1, 4, 6] },
    { gpu: 'Software (SwiftShader) + WebGL — pior caso, sem GPU', args: [], canvas: false, cpus: [1, 4] }
  ];
  for (const c of configs) { const browser = await chromium.launch({ headless: true, args: c.args });
    for (const cpu of c.cpus) { say('FPS ' + c.gpu + ' CPU ' + cpu + 'x'); const o = await fpsRun(browser, Object.assign({ canvas: c.canvas, cpu }, dev)); R2.push(Object.assign({ config: c.gpu, cpu: cpu + 'x' }, o)); console.log('   title', JSON.stringify(o.title), '\n   jogo ', JSON.stringify(o.jogoInicio), '\n   vento', JSON.stringify(o.jogoVentoNeve), '\n   criarJogo', o.criarJogo_ms, 'ms boot', o.bootAteTitulo_ms, 'ms'); }
    await browser.close(); }
  R.fps = R2;
} catch (e) { R.fps = { erro: String(e.stack || e) }; }

/* ---------- 3) custo da aurora (1440 fillRect por frame): com e sem ---------- */
if (want('aurora')) try {
  const browser = await chromium.launch({ headless: true, args: GPU }); const dev = { vp: [800, 360], dpr: 2, ua: UA_AND };
  const rows = [];
  for (const cpu of [4, 6]) for (const aurora of [true, false]) { say('aurora ' + (aurora ? 'ligada' : 'desligada') + ' CPU ' + cpu + 'x'); const o = await fpsRun(browser, Object.assign({ canvas: false, cpu, aurora }, dev)); rows.push({ cpu: cpu + 'x', aurora: aurora ? 'ligada (como está)' : 'desligada (drawAurora anulada)', titulo: o.title, jogoInicio: o.jogoInicio }); }
  // custo JS puro de uma chamada a drawAurora
  const ctx = await browser.newContext({ viewport: { width: 800, height: 360 }, isMobile: true, hasTouch: true, userAgent: UA_AND }); const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${GAME}/`, { waitUntil: 'load' }); await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 60000 });
  const jsMs = await page.evaluate(() => { const sc = window.__fibra.game.scene.getScene('Title'), g = sc.add.graphics(); const t = performance.now(); for (let i = 0; i < 200; i++) drawAurora(g, i * 16); const d = (performance.now() - t) / 200; g.destroy(); return +d.toFixed(2); });
  R.aurora = { comparacao: rows, custoJS_porChamada_ms_cpu1x: jsMs, comandosGraficosPorFrame: 'drawAurora: 3 faixas x 120 colunas x 4 fillRect = 1440 fillRect + 1440 fillStyle por frame (index.html:807-816), em todas as cenas com buildBackdrop (Title, Game, MPLobby)' };
  await ctx.close(); await browser.close();
} catch (e) { R.aurora = { erro: String(e.stack || e) }; }

/* ---------- 4) texturas / memória ---------- */
if (want('texturas')) try {
  const browser = await chromium.launch({ headless: true, args: GPU });
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: UA_IOS }); const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${GAME}/`, { waitUntil: 'load' }); await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 60000 });
  await toGame(page, 'Game'); await sleep(2000);
  const t = await page.evaluate(() => {
    const list = window.__fibra.game.textures.list, rows = [];
    for (const k in list) { const s = list[k].source && list[k].source[0]; if (s && s.width) rows.push({ k, w: s.width, h: s.height, mb: s.width * s.height * 4 / 1048576 }); }
    rows.sort((a, b) => b.mb - a.mb);
    const gl = window.__fibra.game.renderer.gl;
    return { numTexturas: rows.length, totalMB: +rows.reduce((s, r) => s + r.mb, 0).toFixed(1), maiores: rows.slice(0, 6).map(r => r.k + ' ' + r.w + 'x' + r.h + ' (' + r.mb.toFixed(2) + ' MB)'), maiorLado: Math.max(...rows.map(r => Math.max(r.w, r.h))),
      maxTextureSize: gl ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : null, canvasBackbuffer: window.__fibra.game.canvas.width + 'x' + window.__fibra.game.canvas.height, heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null };
  });
  R.texturas = Object.assign(t, { nota: 'Texturas geradas por código (generateTexture) + logótipo 785x254 embutido. Nenhuma passa de 1024 px de lado: muito abaixo do mínimo de MAX_TEXTURE_SIZE em WebGL (4096). O canvas de desenho é sempre 960x540, mesmo em ecrãs 3x.' });
  await ctx.close(); await browser.close();
} catch (e) { R.texturas = { erro: String(e.stack || e) }; }

gz.close(); srv.stop();
fs.writeFileSync(JSON_OUT, JSON.stringify(R, null, 1));
console.log('\nresultado em verificacao\\compat\\compat-fps-resultado.json');
