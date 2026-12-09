// Captura uma partida real (teclado real) do jogo e grava: frames JPEG com timestamps, log de voz, gravação do WebAudio (sfx).
// Uso: node tools/captura.mjs <pastaSaida> [nome] [--sem-video]
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(ROOT, 'gravacao', '_captura'));
const nome = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : 'Ana';
const SEM_VIDEO = process.argv.includes('--sem-video');
const PERFIL = process.env.FIBRA_PERFIL || path.join(ROOT, 'gravacao', '_perfil');
const VW = 1920, VH = 1080;
fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(path.join(out, 'frames'), { recursive: true });

// servidor estático local (http: o áudio e o localStorage comportam-se como num site real)
const MIME = { '.html': 'text/html; charset=utf-8', '.mp3': 'audio/mpeg', '.json': 'application/json', '.png': 'image/png', '.js': 'text/javascript' };
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
});
// porta fixa: o localStorage (nome, ranking) é por origem e tem de ser o mesmo entre partidas
await new Promise(r => srv.listen(Number(process.env.FIBRA_PORTA || 47321), '127.0.0.1', r));
const url = `http://127.0.0.1:${srv.address().port}/index.html`;

const ctx = await chromium.launchPersistentContext(PERFIL, {
  headless: true, viewport: { width: VW, height: VH }, deviceScaleFactor: 1,
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--autoplay-policy=no-user-gesture-required', '--hide-scrollbars', '--force-device-scale-factor=1']
});
const page = ctx.pages()[0] || await ctx.newPage();

// grava tudo o que o jogo manda para a saída de áudio (efeitos WebAudio) com um MediaRecorder dentro da página
await page.addInitScript(() => {
  window.__rec = { chunks: [], t0: 0, rec: null };
  const oc = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...r) {
    const res = oc.call(this, dest, ...r);
    try {
      if (dest instanceof AudioDestinationNode) {
        const c = dest.context;
        if (!c.__tap) {
          c.__tap = c.createMediaStreamDestination();
          const mr = new MediaRecorder(c.__tap.stream, { mimeType: 'audio/webm;codecs=opus' });
          mr.ondataavailable = e => { if (e.data && e.data.size) window.__rec.chunks.push(e.data); };
          mr.onstart = () => { window.__rec.t0 = Date.now(); };
          window.__rec.rec = mr; mr.start(250);
        }
        oc.call(this, c.__tap);
      }
    } catch (e) {}
    return res;
  };
});

const sleep = ms => new Promise(r => setTimeout(r, ms));
const marcos = []; // marcos de edição em epoch ms
const marco = (k, extra) => { marcos.push({ k, t: Date.now(), ...(extra || {}) }); console.log('marco', k); };

// ---- screencast ----
const frames = [];
let cdp, nFrames = 0;
if (!SEM_VIDEO) {
  cdp = await ctx.newCDPSession(page);
  cdp.on('Page.screencastFrame', f => {
    const i = nFrames++;
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    frames.push(f.metadata.timestamp);
    fs.writeFile(path.join(out, 'frames', `f${String(i).padStart(6, '0')}.jpg`), Buffer.from(f.data, 'base64'), () => {});
  });
}

await page.addInitScript(n => {
  try {
    localStorage.removeItem('fibraNatalNome'); // campo do nome vazio no início
    if (n) { const a = JSON.parse(localStorage.getItem('fibraNatalRanking') || '[]').filter(e => e.name !== n); localStorage.setItem('fibraNatalRanking', JSON.stringify(a)); }
  } catch (e) {}
}, process.env.FIBRA_LIMPAR || '');
if (!SEM_VIDEO) await cdp.send('Page.startScreencast', { format: 'jpeg', quality: Number(process.env.FIBRA_Q || 80), maxWidth: VW, maxHeight: VH, everyNthFrame: 1 });
await page.goto(url);
await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
const origin = await page.evaluate(() => performance.timeOrigin);
const t0 = Date.now();
marco('inicio');

const kb = page.keyboard;
const tap = async (k, ms = 90) => { await kb.down(k); await sleep(ms); await kb.up(k); };
const S = () => page.evaluate(() => {
  const f = window.__fibra, g = f.game, st = f.State;
  const act = ['Title', 'Intro', 'Game', 'PDO', 'End'].filter(k => g.scene.isActive(k));
  const o = { act, stage: st.stage, polesDone: st.polesDone, rem: st.remaining, pdoOpen: st.pdoOpen, finished: st.finished, deerHits: st.deerHits };
  const gs = g.scene.getScene('Game');
  if (act.includes('Game') && gs.player && gs.player.body) {
    const b = gs.player.body;
    o.px = b.center.x; o.py = gs.player.y; o.ground = !!(b.blocked.down || b.touching.down); o.climb = gs.climbing ? gs.climbing.idx : -1;
    o.topY = gs.climbing ? gs.climbing.topY : 0; o.ctl = !!gs.controlEnabled; o.cine = !!gs.cine;
    o.deer = (gs.deer || []).map(d => ({ x: d.spr.x, dir: d.dir }));
  }
  if (act.includes('PDO')) {
    const p = g.scene.getScene('PDO'); o.pdo = { done: p.done, used: p.used, portCol: p.portCol, side: p.side, curL: p.curL, curR: p.curR, sel: p.sel, fin: p.finished };
  }
  return o;
});
const vozEventos = () => page.evaluate(() => window.__fibra.Voz.log.slice());

// ---- Título: escrever o nome, ouvir a fala, JOGAR ----
await sleep(900);
await page.click('#nome');
await sleep(300);
for (const ch of nome) { await kb.type(ch); await sleep(260); }
marco('nome-escrito');
await sleep(4600);
marco('carregar-jogar');
await kb.press('Enter');

// ---- Intro: avançar quando cada fala acabar ----
await page.waitForFunction(() => window.__fibra.game.scene.isActive('Intro'), null, { timeout: 10000 });
marco('intro-1');
for (let i = 2; i <= 4; i++) {
  await sleep(i === 2 ? 4700 : i === 3 ? 5900 : 6500);
  marco('intro-' + i);
  await tap('KeyE');
}

// ---- Jogo ----
const held = new Set();
const set = async (k, on) => { if (on && !held.has(k)) { held.add(k); await kb.down(k); } else if (!on && held.has(k)) { held.delete(k); await kb.up(k); } };
const soltar = async () => { for (const k of [...held]) await set(k, false); };
let esperou = false, pdoFeito = false, fim = false, ultimo = '', roeFeito = false, ultimoFix = -1, t_jogo = 0;
const limite = Date.now() + (process.env.DBG ? 40000 : 160000 + Number(process.env.FIBRA_ESPERA || 0) * 1000);
while (!fim && Date.now() < limite) {
  const s = await S();
  const tag = s.act.join('+') + ':' + s.stage + ':' + s.polesDone;
  if (process.env.DBG && Date.now() % 3 === 0) console.log(JSON.stringify(s));
  if (tag !== ultimo) { ultimo = tag; marco('cena:' + tag); console.log(tag, Math.round((Date.now() - t0) / 1000) + 's'); }
  if (s.act.includes('End')) { fim = true; break; }
  if (s.act.includes('PDO')) {
    await soltar();
    const p = s.pdo; if (!p || p.fin) { await sleep(100); continue; }
    if (!pdoFeito && !t_jogo) { marco('pdo-inicio'); t_jogo = 1; }
    const i = p.done.findIndex(v => !v);
    if (i < 0) { await sleep(100); continue; }
    const j = p.portCol.findIndex(c => c === i);
    if (p.side === 'L') {
      if (p.curL !== i) { await tap(((i - p.curL + 4) % 4) <= 2 ? 'ArrowDown' : 'ArrowUp'); await sleep(260); }
      else { await sleep(250); await tap('Space'); await sleep(260); }
    } else {
      if (p.curR !== j) { await tap(((j - p.curR + 4) % 4) <= 2 ? 'ArrowDown' : 'ArrowUp'); await sleep(260); }
      else { await sleep(250); await tap('Space'); await sleep(450); }
    }
    continue;
  }
  if (!s.act.includes('Game') || s.px === undefined || !s.ctl) { await soltar(); await sleep(60); continue; }
  const px = s.px;
  if (!esperou) { esperou = true; const w = Number(process.env.FIBRA_ESPERA || 0); if (w) { await soltar(); await sleep(w * 1000); continue; } }
  // renas: salta quando uma está perto e à frente
  const perigo = s.deer.some(d => { const dx = d.x - px; return Math.abs(dx) < 120 && dx > -30; });
  const obst = [700, 2250, 4850].some(o => o - px > 20 && o - px < 75);
  if (process.env.FIBRA_SEM_PULO !== '1' && (perigo || obst) && s.ground && s.climb < 0) { await tap('Space', 70); }
  // reabastecer
  const crates = [2050, 3700, 4640];
  if (s.climb < 0 && s.stage >= 1 && s.stage < 4 && s.rem < 62 && (crates.some(c => Math.abs(px - c) < 40))) { await soltar(); await tap('KeyE'); await sleep(250); continue; }

  if (s.climb >= 0) { // a subir/descer um poste
    const pole = s.climb;
    if (s.polesDone > pole) { await set('ArrowUp', false); await set('ArrowDown', true); }
    else if (s.py > s.topY + 3) { await set('ArrowDown', false); await set('ArrowUp', true); }
    else { await soltar(); await sleep(350); await tap('KeyE'); marco('poste-' + (pole + 1)); await sleep(500); }
    await sleep(40); continue;
  }
  await set('ArrowDown', false);
  let alvo, acao = null;
  if (s.stage === 0) { alvo = 480; acao = 'KeyE'; }
  else if (s.stage === 1) { alvo = [900, 1700, 2500, 3300, 4100][s.polesDone]; acao = 'KeyUp'; }
  else if (s.stage === 2) { alvo = 4500; acao = 'KeyE'; }
  else if (s.stage === 3) { alvo = 5348; acao = 'KeyE'; }
  else { await soltar(); await sleep(100); continue; }
  const d = alvo - px, tol = acao === 'KeyUp' ? 7 : 22;
  if (Math.abs(d) > tol) {
    // vira-se e anda; perto do poste afasta o "Up" para não agarrar o poste errado
    await set('ArrowUp', false);
    await set(d > 0 ? 'ArrowRight' : 'ArrowLeft', true); await set(d > 0 ? 'ArrowLeft' : 'ArrowRight', false);
  } else {
    await set('ArrowRight', false); await set('ArrowLeft', false);
    if (acao === 'KeyUp') { await set('ArrowUp', true); }
    else {
      await sleep(350);
      if (s.stage === 0) marco('roe');
      if (s.stage === 2) marco('pdo-abrir');
      if (s.stage === 3) marco('router');
      await tap('KeyE'); await sleep(500);
    }
  }
  await sleep(35);
}
await soltar();
marco('fim-jogo');
if (!fim) { console.error('A partida não chegou ao ecrã final'); }

// ---- ecrã final: deixar ver o ranking e ouvir a fala ----
await sleep(8000);
marco('fim-captura');
const ev = await vozEventos();
if (!SEM_VIDEO) await cdp.send('Page.stopScreencast');
await sleep(300);

// sfx gravado
const rec = await page.evaluate(async () => {
  const r = window.__rec; if (!r.rec) return null;
  await new Promise(res => { r.rec.onstop = res; r.rec.stop(); });
  const blob = new Blob(r.chunks, { type: 'audio/webm' });
  const b = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(blob); });
  return { t0: r.t0, data: b.split(',')[1] };
});
if (rec) fs.writeFileSync(path.join(out, 'sfx.webm'), Buffer.from(rec.data, 'base64'));
const estado = await S();
fs.writeFileSync(path.join(out, 'captura.json'), JSON.stringify({
  nome, url, VW, VH, origin, t0, marcos, voz: ev, frames, sfxT0: rec ? rec.t0 : null, final: estado
}, null, 1));
console.log('frames', frames.length, 'voz', ev.length, 'sfx', rec ? rec.data.length : 0);
await ctx.close(); srv.close();
