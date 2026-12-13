// Modo individual: index.html sem sala, por http e por file:// (duplo clique).
// Joga a fase inteira com teclado real e confirma: sem erros de consola, sem 404, falas da voz "liora"
// a tocar (eventos "playing" em Voz.log), ranking local gravado.
import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
// aceleração por GPU (D3D11): com renderização por software, 6 páginas Phaser em simultâneo ficam a ~6 FPS e a corrida arrasta-se
const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
import { startServer, watchPage, check, results, ROOT, SHOTS, fmt, sleep } from './lib.mjs';
import { KbDriver, playLevel } from './pilot.mjs';

const PORT = parseInt(process.env.E2E_PORT, 10) || 3918;
// --url=https://… joga o modo http contra um servidor remoto (não arranca o servidor local; o modo file:// fica de fora)
const REMOTE = ((process.argv.find(a => a.startsWith('--url=')) || '').split('=')[1] || '').replace(/\/$/, '');
const which = (process.argv.find(a => a.startsWith('--modo=')) || '--modo=ambos').split('=')[1];
const IDS = ['titulo_abertura', 'intro_1', 'intro_2', 'intro_3', 'roe_ligado', 'poste_fixo', 'renas', 'vento', 'bobina_vazia', 'pdo_ligado', 'vitoria'];

async function run(browser, label, url, bag) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage(); watchPage(page, label, bag);
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 });
  // Título: escreve o nome com teclas reais (também é o primeiro gesto, que desbloqueia a voz)
  await page.click('#nome'); await page.keyboard.type('Teste ' + label, { delay: 40 });
  await page.waitForFunction(() => window.__fibra.Voz.log.some(e => e.ev === 'playing' && e.id === 'titulo_abertura'), null, { timeout: 15000 }).catch(() => {});
  await page.screenshot({ path: path.join(SHOTS, 'mp-individual-' + label + '-titulo.png') });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__fibra.game.scene.isActive('Intro'), null, { timeout: 10000 });
  for (let i = 1; i <= 3; i++) {   // lê cada painel (espera a fala) e carrega Espaço; se o painel ainda não aceitar, volta a carregar
    await page.waitForFunction(id => window.__fibra.Voz.log.some(e => e.ev === 'playing' && e.id === id), 'intro_' + i, { timeout: 12000 }).catch(() => {});
    await sleep(900);
    for (let k = 0; k < 6; k++) { await page.keyboard.down('Space'); await sleep(110); await page.keyboard.up('Space'); await sleep(700); if (i === 3 ? await page.evaluate(() => window.__fibra.game.scene.isActive('Game')) : await page.evaluate(n => !!window.__fibra.Voz.log.some(e => e.ev === 'playing' && e.id === 'intro_' + n), i + 1)) break; }
  }
  await page.waitForFunction(() => window.__fibra.game.scene.isActive('Game'), null, { timeout: 10000 });
  const play = await playLevel(page, { driver: new KbDriver(page), style: { pause: 400, avoidDeer: false, skipFirstRefill: true, mistakes: 0.3 }, maxMs: 420000, verbose: label });
  check(label + ': chegou à casa do Pai Natal (State.finished)', play.finished, fmt(Date.now() - t0));
  await page.waitForFunction(() => window.__fibra.game.scene.isActive('End'), null, { timeout: 25000 });
  await sleep(2500);
  await page.screenshot({ path: path.join(SHOTS, 'mp-individual-' + label + '-fim.png') });
  const info = await page.evaluate(() => {
    const f = window.__fibra, log = f.Voz.log;
    return { playing: [...new Set(log.filter(e => e.ev === 'playing').map(e => e.id))], bad: log.filter(e => ['error', 'fail'].includes(e.ev)), skips: log.filter(e => e.ev === 'skip').map(e => e.id + ':' + e.why),
      rank: JSON.parse(localStorage.getItem('fibraNatalRanking') || '[]'), st: { t: f.State.timeMs, d: f.State.deerHits, r: f.State.remEnd }, mp: f.MP.active, calc: f.calcScore(f.State.timeMs, f.State.deerHits, f.State.remEnd).total };
  });
  check(label + ': modo de grupo inativo (MP.active=false)', info.mp === false);
  const missing = IDS.filter(i => !info.playing.includes(i));
  check(label + ': as 11 falas da voz liora começaram a tocar (evento playing)', missing.length === 0, 'tocaram ' + info.playing.length + '/11' + (missing.length ? ', faltam: ' + missing.join(',') : '') + (info.skips.length ? ' | ignoradas por regra: ' + info.skips.join(' ') : ''));
  check(label + ': nenhum evento error/fail em Voz.log', info.bad.length === 0, JSON.stringify(info.bad));
  check(label + ': ranking local gravado com a pontuação da fórmula', info.rank.length >= 1 && info.rank[0].score === info.calc, 'pontos ' + (info.rank[0] && info.rank[0].score) + ' = calcScore ' + info.calc + ' (tempo ' + fmt(info.st.t) + ', renas ' + info.st.d + ', cabo ' + info.st.r + ' m)');
  await ctx.close();
  return play.log;
}

const srv = REMOTE ? { stop() {} } : await startServer(PORT);
const browser = await chromium.launch({ headless: true, args: GPU });
const bag = {};
try {
  const logs = [];   // um de cada vez: duas páginas em paralelo disputam foco e teclado e ficam encalhadas
  if (which === 'http' || which === 'ambos' || REMOTE) logs.push(await run(browser, 'http', REMOTE ? REMOTE + '/' : `http://127.0.0.1:${PORT}/`, bag));
  if (!REMOTE && (which === 'file' || which === 'ambos')) logs.push(await run(browser, 'file', pathToFileURL(path.join(ROOT, 'index.html')).href, bag));
  for (const l of logs) console.log(l.filter(x => /obstáculo|rena|bobina|encalhado|PDO/.test(x)).slice(0, 12).join('\n'));
} catch (e) { check('execução sem exceção', false, e.stack || String(e)); }
for (const k of ['console', 'pageerror', 'http', 'requestfailed']) check('zero ' + k, !(bag[k] && bag[k].length), (bag[k] || []).slice(0, 5).join(' | '));
await browser.close(); srv.stop();
const bad = results.filter(r => !r.ok);
console.log(`\nIndividual: ${results.length - bad.length}/${results.length} verificações OK`);
fs.writeFileSync(path.join(SHOTS, 'mp-individual-resultado.json'), JSON.stringify(results, null, 1));
process.exit(bad.length ? 1 : 0);
