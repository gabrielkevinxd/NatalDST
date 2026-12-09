// Piloto automático para os testes: joga a fase como uma pessoa, só com entradas reais
// (teclado/rato do Playwright ou toques multitoque por CDP). Lê window.__fibra apenas para saber onde está
// o jogador e o que o rodeia; nunca altera o estado do jogo.
import { setTimeout as sleep } from 'node:timers/promises';

export { sleep };
export const GW = 960, GH = 540;
export const LV = { roe: 480, poles: [900, 1700, 2500, 3300, 4100], pdo: 4500, door: 5332, logs: [700, 4850], rocks: [2250], crates: [2050, 3700, 4640], van: [60, 330] };
// posição dos botões de toque no HUD (coordenadas do jogo 960x540)
const BTN = { left: [62, 452], right: [190, 452], up: [126, 386], down: [126, 500], jump: [GW - 70, 398], action: [GW - 164, 468] };
const KEY = { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', jump: 'Space', action: 'KeyE' };

export class KbDriver {
  constructor(page) { this.page = page; this.down = new Set(); this.kind = 'teclado'; }
  async set(want) {
    for (const k of [...this.down]) if (!want.has(k)) { await this.page.keyboard.up(KEY[k]); this.down.delete(k); }
    for (const k of want) if (!this.down.has(k)) { await this.page.keyboard.down(KEY[k]); this.down.add(k); }
  }
  async tap(k, ms = 90) { await this.page.keyboard.down(KEY[k]); await sleep(ms); await this.page.keyboard.up(KEY[k]); }
}

// toques reais (CDP Input.dispatchTouchEvent) nos botões do HUD, vários dedos ao mesmo tempo
export class TouchDriver {
  constructor(page, cdp) { this.page = page; this.cdp = cdp; this.active = new Map(); this.seq = 1; this.kind = 'toque'; this.rect = null; this.rectAt = 0; }
  async rectNow() {
    if (!this.rect || Date.now() - this.rectAt > 1500) { this.rect = await this.page.evaluate(() => { const c = window.__fibra.game.canvas.getBoundingClientRect(); return { l: c.left, t: c.top, w: c.width, h: c.height }; }); this.rectAt = Date.now(); }
    return this.rect;
  }
  async send(type) { await this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [...this.active.values()].map(p => ({ x: p.x, y: p.y, id: p.id, radiusX: 12, radiusY: 12, force: 1 })) }); }
  async set(want) {
    const r = await this.rectNow();
    const drop = [...this.active.keys()].filter(k => !want.has(k));
    if (drop.length) {   // larga os dedos que saem: touchEnd geral (sem pontos = liberta tudo, nunca vaza) e volta a pousar os que ficam
      const keep = [...this.active.keys()].filter(k => want.has(k)); this.active.clear();
      await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      for (const k of keep) { const [gx, gy] = BTN[k]; this.active.set(k, { x: r.l + gx * r.w / GW, y: r.t + gy * r.h / GH, id: this.seq++ }); await this.send('touchStart'); }
    }
    for (const k of want) if (!this.active.has(k)) { const [gx, gy] = BTN[k]; this.active.set(k, { x: r.l + gx * r.w / GW, y: r.t + gy * r.h / GH, id: this.seq++ }); await this.send('touchStart'); }
  }
  async tap(k, ms = 90) { const keep = new Set(this.active.keys()); await this.set(new Set([...keep, k])); await sleep(ms); keep.delete(k); await this.set(keep); }
}

const readState = page => page.evaluate(() => {
  const f = window.__fibra; if (!f || !f.game) return null;
  const sm = f.game.scene, scenes = sm.getScenes(true).map(s => s.sys.settings.key), S = f.State, g = sm.getScene('Game'), pd = sm.getScene('PDO');
  const out = { scenes, stage: S.stage, polesDone: S.polesDone, finished: S.finished, pdoOpen: S.pdoOpen, remaining: S.remaining, deerHits: S.deerHits, timeMs: S.timeMs, remEnd: S.remEnd };
  const cr = f.game.canvas.getBoundingClientRect(); out.rect = { l: cr.left, t: cr.top, w: cr.width, h: cr.height };
  if (g && g.player && scenes.includes('Game')) {
    const b = g.player.body;
    out.game = { y: Math.round(b.center.y), vy: Math.round(b.velocity.y), bl: ['down','up','left','right'].filter(k => b.blocked[k]).join(''), tc: ['down','up','left','right'].filter(k => b.touching[k]).join(''), x: b.center.x, vx: b.velocity.x, onGround: !!(b.blocked.down || b.touching.down), climbing: g.climbing ? g.climbing.idx : -1, atTop: g.climbing ? g.player.y <= g.climbing.topY + 4 : false,
      ctl: !!g.controlEnabled, cableOut: !!g.cableOut, elapsed: g.elapsed, polesDone: g.poles.map(p => p.done), deer: g.deer.map(d => ({ x: d.spr.x, dir: d.dir })) };
  }
  if (pd && scenes.includes('PDO')) out.pdo = { portCol: pd.portCol, done: pd.done, used: pd.used, ys: pd.ys, LX: pd.LX, RX: pd.RX, finished: pd.finished };
  return out;
});
export { readState };

/* joga a fase inteira. opts:
   driver        KbDriver | TouchDriver
   style         { pause: ms depois de cada etapa, stall: probabilidade (0..1) de parar um pouco a andar, mistakes: erros no PDO, avoidDeer, skipFirstRefill }
   stopAfterPole  nº de postes fixos a partir do qual o jogador "desiste" (fica parado)
   hook(s)       chamado em cada ciclo; pode devolver uma Promise (para provocar uma queda de ligação, etc.)
   maxMs         tempo máximo */
export async function playLevel(page, opts) {
  const d = opts.driver, st = Object.assign({ pause: 0, stall: 0, mistakes: 0, avoidDeer: true, skipFirstRefill: false }, opts.style || {});
  const t0 = Date.now(), log = [];
  const note = m => { const line = ((Date.now() - t0) / 1000).toFixed(1) + 's ' + m; log.push(line); if (opts.verbose) console.log('   [' + opts.verbose + '] ' + line); };
  let stuck = 0, lastX = -1, stalled = 0, lastStage = -1, lastPoles = -1, refillSkipped = !st.skipFirstRefill, skipZone = null, jumpAt = 0, tapAt = 0, wasCableOut = false, pushT = 0, lastMoveX = -99, lastMoveAt = Date.now(), dumpAt = 0;
  const crates = LV.crates;
  while (Date.now() - t0 < (opts.maxMs || 600000)) {
    if (opts.signal && opts.signal.aborted) break;
    let s; try { s = await readState(page); } catch (e) { await sleep(150); continue; }
    if (!s) { await sleep(150); continue; }
    if (opts.hook) await opts.hook(s);
    if (s.stage !== lastStage || s.polesDone !== lastPoles) { note('etapa ' + s.stage + ' postes ' + s.polesDone); lastStage = s.stage; lastPoles = s.polesDone; if (st.pause) { await d.set(new Set()); await sleep(st.pause * (0.5 + Math.random())); } }
    if (opts.stopAfterPole != null && s.polesDone >= opts.stopAfterPole) { await d.set(new Set()); note('parou (desistiu)'); await sleep(250); continue; }
    if (s.pdo && !s.pdo.finished) { await d.set(new Set()); await solvePdo(page, s, d, st, note); continue; }
    if (s.finished) { await d.set(new Set()); note('chegou'); return { finished: true, log, s }; }
    const g = s.game;
    if (g && g.ctl) { if (Math.abs(g.x - lastMoveX) > 6) { lastMoveX = g.x; lastMoveAt = Date.now(); } else if (Date.now() - lastMoveAt > 6000 && Date.now() - dumpAt > 8000) { dumpAt = Date.now(); note('SEM MOVER ha 6s: ' + JSON.stringify(g).slice(0, 230) + ' desejo=' + [...d.active ? [...d.active.keys()] : [...d.down]].join('+') + ' stuck=' + stuck + ' jumpAgo=' + (Date.now() - jumpAt) + ' wasOut=' + wasCableOut + ' pushT=' + pushT + ' rem=' + Math.round(s.remaining)); } }
    if (!g || !g.ctl) { await d.set(new Set()); await sleep(60); continue; }
    const want = new Set(), x = g.x, now = Date.now();
    const tap = async k => { if (now - tapAt > 280) { tapAt = Date.now(); await d.tap(k); } };
    // ---- a subir um poste
    if (g.climbing >= 0) {
      const i = g.climbing, done = g.polesDone[i];
      if (!done && s.stage === 1 && s.polesDone === i) {
        if (!g.atTop) want.add('up'); else { await d.set(new Set()); await tap('action'); await sleep(250); continue; }
      } else want.add('down');
      await d.set(want); await sleep(45); continue;
    }
    // ---- destino consoante a etapa
    let tx = LV.roe, act = null;
    if (s.stage === 0) { tx = LV.roe; act = 'action'; }
    else if (s.stage === 1) { tx = LV.poles[Math.min(s.polesDone, 4)]; act = 'up'; }
    else if (s.stage === 2) { tx = LV.pdo; act = 'action'; }
    else { tx = LV.door + 16; act = 'action'; }
    // ---- reabastecer bobina: passa num ponto de reabastecimento quando a bobina está a ficar curta
    const zone = [LV.van].concat(crates.map(c => [c - 44, c + 44])).find(z => x > z[0] && x < z[1]);
    if (s.stage >= 1 && zone && s.remaining < 60) {
      if (!refillSkipped && zone !== LV.van && skipZone === null) { skipZone = zone[0]; note('não reabastece de propósito (teste da bobina vazia)'); }
      if (skipZone === zone[0]) { /* deixa passar este ponto */ }
      else { await d.set(new Set()); await tap('action'); await sleep(200); continue; }
    }
    if (s.remaining > 90) wasCableOut = false;                 // reabasteceu: acabou o regresso
    if (s.stage >= 1 && !zone && (wasCableOut || g.cableOut)) { // bobina vazia: volta ao ponto de reabastecimento mais próximo para trás (sem oscilar até reabastecer)
      if (!wasCableOut) {
        if (!pushT) { pushT = Date.now() + 900; note('bobina vazia: insiste em avançar'); }
        if (Date.now() < pushT) { await d.set(new Set(['right'])); await sleep(60); continue; }   // empurra contra o cabo esticado (a fala "bobina vazia" dispara aqui)
        note('bobina vazia: a voltar ao ponto de reabastecimento'); wasCableOut = true; refillSkipped = true; skipZone = -1; pushT = 0;
      }
      const back = [LV.van[1] - 100].concat(crates).filter(c => c < x).pop() || 200; tx = back; act = null;
    }
    const dx = tx - x;
    // ---- chegou ao destino
    if (Math.abs(dx) < (act === 'up' ? 16 : 36) && g.onGround) {
      await d.set(act === 'up' ? new Set(['up']) : new Set());
      if (act === 'action') { await tap('action'); await sleep(250); }
      else await sleep(40);
      continue;
    }
    // ---- andar
    if (st.stall && Math.random() < st.stall * 0.03 && stalled < Date.now()) { stalled = Date.now() + 500 + Math.random() * 900; }
    if (stalled > Date.now()) { await d.set(new Set()); await sleep(80); continue; }
    const dir = dx > 0 ? 'right' : 'left', sgn = dx > 0 ? 1 : -1;
    want.add(dir);
    // ---- obstáculos: saltar troncos, pedras e renas (e se ficar encalhado)
    if (g.onGround && now - jumpAt > 700) {
      const obs = LV.logs.concat(LV.rocks).find(o => { const gap = (o - x) * sgn; return gap > 42 && gap < 78; });
      const deer = st.avoidDeer && g.deer.find(q => { const gap = (q.x - x) * sgn; return gap > 40 && gap < 105; });
      if (obs !== undefined || deer) { jumpAt = now; want.add('jump'); note(obs !== undefined ? 'salta obstáculo' : 'salta rena'); }
      else if (Math.abs(g.vx) < 12) { stuck++; if (stuck > 4) { stuck = 0; jumpAt = now; want.add('jump'); note('encalhado: salta'); } } else stuck = 0;
    }
    await d.set(want);
    if (want.has('jump')) { await sleep(110); want.delete('jump'); await d.set(want); }
    await sleep(40);
  }
  await d.set(new Set());
  return { finished: false, log };
}

// minijogo do PDO: liga cada fibra à porta da mesma cor (arrastar com o rato ou tocar fibra e porta)
async function solvePdo(page, s, d, st, note) {
  const p = s.pdo, r = s.rect, toPage = (gx, gy) => ({ x: r.l + gx * r.w / GW, y: r.t + gy * r.h / GH });
  await sleep(450);
  for (let i = 0; i < p.ys.length; i++) {
    const fresh = await readState(page); if (!fresh || !fresh.pdo || fresh.pdo.finished) return;
    if (fresh.pdo.done[i]) continue;
    const j = fresh.pdo.portCol.findIndex(c => c === i);
    const tries = Math.random() < st.mistakes ? [(j + 1) % 4, j] : [j];
    for (const jj of tries) {
      if (jj !== j) note('PDO: erra de propósito a fibra ' + i);
      const a = toPage(p.LX - 30, p.ys[i]), b = toPage(p.RX + 20, p.ys[jj]);
      if (d.kind === 'toque') { await page.touchscreen.tap(a.x, a.y); await sleep(220); await page.touchscreen.tap(b.x, b.y); }
      else { await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 }); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up(); }
      await sleep(350);
    }
  }
  note('PDO ligado');
}
