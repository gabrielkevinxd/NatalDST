// Grava uma corrida em grupo real: ecrã principal (1920x1080) + telemóvel da Ana (960x540, toque) com screencast CDP.
// Uso: node tools/gravar-grupo.mjs <pastaSaida>      (grava frames + captura.json; a montagem é tools/montar-grupo.mjs)
import { chromium, devices } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { startServer, watchPage, sleep } from '../server/test/lib.mjs';
import { KbDriver, TouchDriver, playLevel, readState } from '../server/test/pilot.mjs';

const out = path.resolve(process.argv[2] || 'gravacao/_grupo');
fs.rmSync(out, { recursive: true, force: true });
for (const d of ['host', 'tel']) fs.mkdirSync(path.join(out, d), { recursive: true });
const PORT = 3921;
const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--hide-scrollbars', '--window-size=1920,1080'];
const srv = await startServer(PORT);
const browser = await chromium.launch({ headless: true, args: GPU });
const bag = {}; const marcos = []; const T0 = Date.now();
const marco = (k, extra) => { marcos.push({ k, t: Date.now(), ...(extra || {}) }); console.log(((Date.now() - T0) / 1000).toFixed(1) + 's marco', k); };

async function screencast(page, ctx, dir, w, h) {
  const cdp = await ctx.newCDPSession(page); const fr = []; let n = 0;
  cdp.on('Page.screencastFrame', f => { const i = n++; cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); fr.push(f.metadata.timestamp); fs.writeFile(path.join(dir, 'f' + String(i).padStart(6, '0') + '.jpg'), Buffer.from(f.data, 'base64'), () => {}); });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: w, maxHeight: h, everyNthFrame: 1 });
  return { cdp, fr };
}

const NAMES = [
  { name: 'Ana', tel: true },
  { name: 'Rui', style: { pause: 400 } },
  { name: 'Marta', style: { pause: 900, stall: 0.2 } },
  { name: 'Tiago', style: { pause: 1500, stall: 0.4, mistakes: 0.6 } },
  { name: 'Inês', style: { pause: 700, stall: 0.1 } }
];
let hostSC, telSC, telT0, telCtx, telPage;
try {
  const hctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const host = await hctx.newPage(); watchPage(host, 'host', bag);
  hostSC = await screencast(host, hctx, path.join(out, 'host'), 1920, 1080);
  await host.goto(`http://127.0.0.1:${PORT}/host`);
  await host.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 15000 });
  const ready = await host.evaluate(() => window.__host.H.ready);
  await host.waitForFunction(() => document.getElementById('qr').complete && document.getElementById('qr').naturalWidth > 0);
  await host.click('#btnSound');
  marco('host-lobby'); console.log('sala', ready.room, ready.joinUrl);
  await sleep(4500);

  // telemóvel da Ana (gravado)
  const mk = async spec => {
    const ctx = await browser.newContext(Object.assign({ viewport: { width: 960, height: 540 }, screen: { width: 960, height: 540 }, deviceScaleFactor: 1, hasTouch: true, isMobile: false }, spec.tel ? { recordVideo: { dir: path.join(out, 'tel'), size: { width: 1920, height: 1080 } } } : {}));
    if (spec.tel) telT0 = Date.now();
    const page = await ctx.newPage(); watchPage(page, spec.name, bag); return { spec, ctx, page };
  };
  const phones = [];
  for (const spec of NAMES) phones.push(await mk(spec));
  const ana = phones[0];
  await ana.page.goto(ready.joinUrl);
  await ana.page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
  telCtx = ana.ctx; telPage = ana.page;
  marco('tel-titulo');
  await sleep(1500);
  await ana.page.evaluate(() => { const e = document.getElementById('nome'); e.value = 'Ana'; e.dispatchEvent(new Event('input', { bubbles: true })); }); marco('tel-nome'); await sleep(1400);
  { const r = await readState(ana.page); await ana.page.touchscreen.tap(r.rect.l + 480 * r.rect.w / 960, r.rect.t + 322 * r.rect.h / 540); }
  await ana.page.waitForFunction(() => window.__fibra.MP.joined && window.__fibra.game.scene.isActive('MPLobby'), null, { timeout: 15000 });
  marco('tel-entrou');
  console.log('DIM', JSON.stringify(await ana.page.evaluate(() => { const c = document.querySelector('canvas').getBoundingClientRect(); return [innerWidth, innerHeight, outerWidth, outerHeight, c.left, c.top, c.width, c.height, devicePixelRatio]; })));
  await ana.page.screenshot({ path: path.join(out, 'dbg-tel.png') });
  ana.cdp = await ana.ctx.newCDPSession(ana.page);
  await sleep(1200);
  for (const ph of phones.slice(1)) {
    await ph.page.goto(ready.joinUrl);
    await ph.page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
    await ph.page.fill('#nome', ph.spec.name); await ph.page.press('#nome', 'Enter');
    await ph.page.waitForFunction(() => window.__fibra.MP.joined && window.__fibra.game.scene.isActive('MPLobby'), null, { timeout: 15000 });
    marco('entrou-' + ph.spec.name);
    await sleep(1100);
  }
  await sleep(3500);
  marco('lobby-cheio');

  // arranca a corrida
  const ac = new AbortController(); let ultimo = '';
  await host.click('#btnStart'); marco('start');
  await host.waitForFunction(() => document.body.dataset.phase === 'racing', null, { timeout: 15000 });
  marco('racing');
  const pilots = phones.map(ph => {
    const driver = ph.spec.tel ? new TouchDriver(ph.page, ph.cdp) : new KbDriver(ph.page);
    return playLevel(ph.page, { driver, style: ph.spec.style || { pause: 150 }, signal: ac.signal, maxMs: 400000, hook: ph.spec.tel ? async s => {
      const tag = s.stage + ':' + s.polesDone + ':' + (s.pdo && !s.pdo.finished ? 'pdo' : '') + ':' + s.deerHits + ':' + (s.finished ? 'fim' : '') + ':' + s.scenes.join('+');
      if (tag !== ultimo) { ultimo = tag; marco('ana:' + tag); }
    } : undefined });
  });
  // marcos do ecrã principal (posições)
  const mon = (async () => { let n = 0; while (!ac.signal.aborted) { await sleep(2000); const hs = await host.evaluate(() => window.__host.state).catch(() => null); if (!hs) continue; marco('host-fase:' + hs.phase, { pos: hs.players.map(p => p.name + ':' + Math.round(p.x) + (p.fin ? 'F' : '')).join(' ') }); n++; } })();
  await host.waitForFunction(() => window.__host.state.phase === 'ended', null, { timeout: 420000, polling: 500 });
  marco('ended');
  await sleep(9000);
  marco('fim');
  ac.abort(); await Promise.allSettled(pilots); await mon;
} catch (e) { console.error('ERRO', e.stack || e); }
for (const sc of [hostSC]) if (sc) await sc.cdp.send('Page.stopScreencast').catch(() => {});
await sleep(500);
let telVideo = null; if (telPage) { const v = telPage.video(); await telCtx.close(); telVideo = await v.path(); }
fs.writeFileSync(path.join(out, 'captura.json'), JSON.stringify({ marcos, host: hostSC && hostSC.fr, telVideo, telT0, bag }, null, 1));
console.log('frames host', hostSC && hostSC.fr.length, 'tel', 'erros', JSON.stringify(Object.fromEntries(Object.entries(bag).map(([k, v]) => [k, v.length]))));
await browser.close(); srv.stop();
process.exit(0);
