// Fase 2 online: UMA corrida completa em PRODUÇÃO (sala fixa DSTELECOM) com o anfitrião e 4 telemóveis emulados TESTE-A..D.
// O link do anfitrião vem do cofre DPAPI (C:\Users\User1\.cofre-fibra\host-link.dpapi) e vive só em memória: nunca é impresso, gravado nem passado por argumentos.
// Tudo o que sai (consola, JSON) passa por scrub(), que substitui o token por ***.
// Uso: node online-corrida.mjs [--url=https://natal.devlopereu.com] [--so-lobby]
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { watchPage, check, results, SHOTS, sleep } from './lib.mjs';
import { KbDriver, playLevel, readState } from './pilot.mjs';
const arg = (k, d) => (process.argv.find(a => a.startsWith('--' + k + '=')) || '--' + k + '=' + d).split('=')[1];
const BASE = arg('url', 'https://natal.devlopereu.com').replace(/\/$/, '');
const OUT = path.join(SHOTS, 'online', 'fase2'); fs.mkdirSync(OUT, { recursive: true });

// ---- link do anfitrião (só em memória)
const LINK = execFileSync('powershell', ['-NoProfile', '-Command', "$s=Get-Content 'C:\\Users\\User1\\.cofre-fibra\\host-link.dpapi' | ConvertTo-SecureString; [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))"], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const SECRETS = [LINK, (LINK.match(/t=([^&\s]+)/) || [])[1], (LINK.match(/k=([^&\s]+)/) || [])[1]].filter(s => s && s.length >= 6);
const scrub = s => { let t = typeof s === 'string' ? s : JSON.stringify(s); for (const k of SECRETS) t = t.split(k).join('***').split(encodeURIComponent(k)).join('***'); return t; };
const HOST_URL = /^https?:/.test(LINK) ? LINK : BASE + '/host#t=' + LINK;
const origLog = console.log; console.log = (...a) => origLog(...a.map(scrub));
const T0 = Date.now(), say = m => console.log(((Date.now() - T0) / 1000).toFixed(0).padStart(4) + 's  ' + m);
const shot = async (page, name) => { await page.screenshot({ path: path.join(OUT, name) }); };

const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--autoplay-policy=no-user-gesture-required'];
const browser = await chromium.launch({ headless: true, args: GPU });
const bag = {}, info = {}, voz = {}, expected = [];
const UA_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const UA_AND = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';
const PHONES = [
  { name: 'TESTE-A', ua: UA_IOS, w: 844, h: 390, style: { pause: 0 } },
  { name: 'TESTE-B', ua: UA_IOS, w: 844, h: 390, style: { pause: 1500, avoidDeer: false } },   // não evita renas: tenta bater numa
  { name: 'TESTE-C', ua: UA_AND, w: 915, h: 412, style: { pause: 800 } },                       // fica offline 15 s a meio
  { name: 'TESTE-D', ua: UA_AND, w: 915, h: 412, style: { pause: 0 }, stop: 2 }                 // não termina
];
let host, hctx; const phones = [];
const done = [];
try {
  /* ---------- 1. versão em produção ---------- */
  {
    const r = await fetch(BASE + '/host'), html = (await r.text()).replace(/\r/g, '');
    const local = fs.readFileSync(path.join(SHOTS, '..', 'host.html'), 'utf8').replace(/\r/g, '');
    const norm = s => s.replace(/ver: [^\n]*?\/\*VOZV\*\/\{\}|ver: \{[^\n]*?\}, url\(id\)/, 'ver: X, url(id)');
    const a = local.split('\n'), b = html.split('\n'), diff = [];
    for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) diff.push(i + 1);
    info.hostHtmlLinhasDiferentes = diff;
    info.temPcountLigados = html.includes("' ligados / '");
    check('versão: o host.html em produção é o de ed17b45 (tem "ligados / ", correção dos fantasmas)', info.temPcountLigados, 'linhas diferentes do HEAD local: ' + diff.join(',') + ' (369 = mapa VOZV, esperado)');
  }
  /* ---------- 2. host ---------- */
  hctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  host = await hctx.newPage(); watchPage(host, 'host', bag);
  await host.addInitScript(() => { window.__voz = []; });
  await host.goto(HOST_URL, { waitUntil: 'load', timeout: 60000 });
  await host.waitForFunction(() => window.__host && window.__host.H.ready, null, { timeout: 30000 });
  const ready = await host.evaluate(() => ({ room: window.__host.H.ready.room, joinUrl: window.__host.H.ready.joinUrl }));
  check('host: sala DSTELECOM', ready.room === 'DSTELECOM', ready.room);
  await host.waitForFunction(() => document.getElementById('qr').complete && document.getElementById('qr').naturalWidth > 0, null, { timeout: 20000 }).catch(() => {});
  const qr = await host.evaluate(() => ({ w: document.getElementById('qr').naturalWidth, url: document.getElementById('joinUrl').textContent }));
  check('host: QR visível e URL de entrada', qr.w > 0 && /natal\.devlopereu\.com/.test(qr.url) && /sala=DSTELECOM/i.test(ready.joinUrl), 'QR ' + qr.w + ' px; URL ' + qr.url);
  const snd = (await host.textContent('#btnSound')).trim();
  check('host: botão "Ativar som e narração"', /Ativar som e narração/.test(snd), snd);
  await sleep(2500);
  { // estado de partida: se uma corrida ficou a meio, encerra-a; se a ronda terminou, "Nova ronda" é necessária para voltar ao lobby
    let ph = await host.evaluate(() => window.__host.state.phase); info.faseAoAbrir = ph;
    if (ph === 'racing' || ph === 'countdown') { await host.click('#btnEnd'); await sleep(350); await host.click('#btnEnd'); await host.waitForFunction(() => window.__host.state.phase === 'ended', null, { timeout: 30000 }); ph = 'ended'; say('corrida pendente encerrada'); }
    if (ph === 'ended') { await host.click('#btnNew'); await host.waitForFunction(() => window.__host.state.phase === 'lobby', null, { timeout: 30000 }); say('Nova ronda (necessária para voltar ao lobby)'); info.novaRonda = true; }
    for (let i = 0; i < 40 && (await host.evaluate(() => window.__host.state.players.some(p => !p.conn))); i++) await sleep(5000);   // espera que os desligados antigos saiam (GONE_AFTER_S)
  }
  const lobby = await host.evaluate(() => ({ chips: [...document.querySelectorAll('#chips .chip span')].map(e => e.textContent), pcount: document.getElementById('pcount').textContent, st: window.__host.state.players.map(p => ({ n: p.name, c: !!p.conn })) }));
  info.lobbyInicial = lobby;
  const reais = lobby.st.filter(p => !/^TESTE/i.test(p.n));
  const fantasmas = lobby.st.filter(p => /^TESTE/i.test(p.n));
  say('lobby inicial: ' + JSON.stringify(lobby.st) + ' | contador "' + lobby.pcount + '"');
  await shot(host, '01-host-lobby.png');
  if (reais.length) { check('sem pessoas reais ligadas (senão PARA)', false, JSON.stringify(reais)); throw new Error('PARAR: há jogadores que não são TESTE-* na sala: ' + reais.map(p => p.n + (p.c ? '(ligado)' : '(desligado)')).join(', ')); }
  check('lobby: jogadores reais (não TESTE-*) = 0; fantasmas TESTE-* = ' + fantasmas.length, true, 'fantasmas: ' + (fantasmas.map(p => p.n + (p.c ? '(ligado)' : '(desligado)')).join(', ') || 'nenhum') + '; contador "' + lobby.pcount + '"');
  if (arg('so-lobby', '0') === '1') throw new Error('so-lobby');

  /* ---------- 3. telemóveis ---------- */
  async function newPhone(spec) {
    const ctx = await browser.newContext({ viewport: { width: spec.w, height: spec.h }, screen: { width: spec.w, height: spec.h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: spec.ua });
    const page = await ctx.newPage(); watchPage(page, spec.name, bag);
    voz[spec.name] = []; page.on('request', r => { if (/\/audio\/voz\//.test(r.url())) voz[spec.name].push(r.url()); });
    const cdp = await ctx.newCDPSession(page); await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 5 * 1024 * 1024 / 8, uploadThroughput: 2 * 1024 * 1024 / 8 });
    await page.goto(BASE + '/dstelecom', { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 60000 });
    await page.fill('#nome', spec.name); await page.press('#nome', 'Enter');
    await page.waitForFunction(() => window.__fibra.MP.joined && window.__fibra.game.scene.isActive('MPLobby'), null, { timeout: 30000 });
    return { spec, ctx, page };
  }
  for (const s of PHONES) phones.push(await newPhone(s));
  await host.waitForFunction(() => window.__host.state.players.filter(p => p.conn && /^TESTE-[A-D]( \(\d+\))?$/.test(p.name)).length === 4, null, { timeout: 15000 }).catch(async () => { info.lobbyFalha = await host.evaluate(() => window.__host.state.players.map(p => p.name + ':' + p.conn)); say('lobby com 4? ' + JSON.stringify(info.lobbyFalha) + ' | telemóveis: ' + JSON.stringify(await Promise.all(phones.map(ph => ph.page.evaluate(() => ({ j: window.__fibra.MP.joined, c: window.__fibra.MP.connected, n: window.__fibra.MP.name || null, sc: window.__fibra.game.scene.getScenes(true).map(x => x.sys.settings.key).join('+') })))))); });
  const names = await host.evaluate(() => window.__host.state.players.filter(p => p.conn).map(p => p.name).sort());
  check('4 telemóveis (2 iPhone-UA + 2 Pixel-UA, paisagem, 4G 150 ms) no lobby do host', names.filter(n => /^TESTE-[A-D]( \(\d+\))?$/.test(n)).length === 4, names.join(', '));
  await sleep(800);
  await shot(host, '02-host-lobby-4-jogadores.png');

  /* ---------- 4. começar corrida ---------- */
  const poll = ph => ph.page.evaluate(() => { window.__gameAt = 0; window.__ackAt = 0; window.__seq = []; let last = ''; clearInterval(window.__gt); window.__gt = setInterval(() => {
    const f = window.__fibra, sm = f.game.scene, g = sm.getScene('Game'), ia = sm.isActive('Game'), nowS = Date.now() + f.MP.offset;
    if (!window.__gameAt && ia && g.controlEnabled) window.__gameAt = Date.now();
    if (!window.__ackAt && f.MP.ack) window.__ackAt = nowS;
    const it = sm.getScene('Intro'), sc = sm.getScenes(true).map(s => s.sys.settings.key).filter(k => k !== 'HUD' && k !== 'PDO').join('+'), k = sc + (sc === 'Intro' && it ? '#' + it.idx : '');
    if (k !== last) { last = k; window.__seq.push({ t: nowS, k }); } }, 5); });
  for (const ph of phones) await poll(ph);
  await host.click('#btnSound');
  await sleep(300);
  const snd2 = (await host.textContent('#btnSound')).trim();
  check('host: "Ativar som" → "Som ligado"', /Som ligado/.test(snd2), snd2);
  await host.click('#btnStart');
  await host.waitForFunction(() => document.body.dataset.phase === 'countdown', null, { timeout: 10000 });
  say('corrida iniciada; história a decorrer');
  await sleep(1500);
  const hi = await host.evaluate(() => ({ intro: document.getElementById('count').classList.contains('intro'), txt: document.getElementById('storyTxt').textContent, disp: getComputedStyle(document.getElementById('story')).display, panels: document.querySelectorAll('#story .panel, #story img, #story canvas').length }));
  check('host: história visível (legenda + painéis) antes da contagem', hi.intro && hi.disp !== 'none' && hi.txt.length > 20, JSON.stringify(hi).slice(0, 300));
  await shot(host, '03-host-historia.png');
  const sc0 = await Promise.all(phones.map(ph => ph.page.evaluate(() => ({ intro: window.__fibra.game.scene.isActive('Intro'), group: !!(window.__fibra.game.scene.getScene('Intro') || {}).group, introMs: window.__fibra.MP.introMs }))));
  check('telemóveis: todos na história (Intro de grupo)', sc0.every(x => x.intro && x.group), JSON.stringify(sc0));
  await shot(phones[0].page, '04-telemovel-historia.png');
  // vozes no host: intro_1/2/3 pedidas
  const introMs = sc0[0].introMs || 20000;
  await sleep(Math.max(0, introMs - 3500));
  const vozLog = await host.evaluate(() => window.__host.Voz.log.map(e => e.ev + ':' + e.id));
  info.vozHost = vozLog;
  const hasIntro = i => vozLog.some(e => /^(play|playing|req|request)/.test(e) && e.endsWith(':intro_' + i)) || vozLog.some(e => e.endsWith(':intro_' + i));
  check('host: pedido de play das vozes intro_1, intro_2 e intro_3 (depois de "Ativar som")', hasIntro(1) && hasIntro(2) && hasIntro(3), vozLog.filter(e => /intro_/.test(e)).join(', '));
  const pas = await Promise.all(phones.map(ph => ph.page.evaluate(() => window.__seq.map(x => x.k))));
  check('telemóveis: a história avança sozinha (Intro#0 → #1 → #2)', pas.every(k => /Intro#0.*Intro#1.*Intro#2/.test(k.join('>'))), pas.map(k => k.join('>')).join(' | '));
  await Promise.all(phones.map(ph => ph.page.waitForFunction(() => window.__fibra.game.scene.isActive('MPLobby') && window.__fibra.MP.phase === 'countdown', null, { timeout: 40000, polling: 100 })));
  const cn = await Promise.all(phones.map(ph => ph.page.evaluate(() => ({ n: window.__fibra.game.scene.getScene('MPLobby').lastN, left: window.__fibra.MP.startAt - window.__fibra.MP.now() }))));
  const cnSpread = Math.max(...cn.map(c => c.left)) - Math.min(...cn.map(c => c.left));
  check('contagem sincronizada nos telemóveis (tempo até ao arranque, mesma diferença ≤ 400 ms)', cnSpread <= 400, 'restos ' + cn.map(c => c.n + '/' + Math.round(c.left) + 'ms').join(', '));
  const hcn = (await host.textContent('#cn')).trim(); say('contagem no host: ' + hcn);
  await Promise.all(phones.map(ph => ph.page.waitForFunction(() => window.__gameAt > 0, null, { timeout: 25000, polling: 20 })));
  const at = await Promise.all(phones.map(ph => ph.page.evaluate(() => ({ at: window.__gameAt, off: window.__fibra.MP.offset, start: window.__fibra.MP.startAt }))));
  const spread = Math.round(Math.max(...at.map(a => a.at + a.off)) - Math.min(...at.map(a => a.at + a.off)));
  check('arranque sincronizado: controlo ativo em todos com diferença ≤ 400 ms (4G)', spread <= 400, 'dispersão ' + spread + ' ms');
  check('telemóveis: 0 pedidos a /audio/voz/ (só o host fala)', Object.values(voz).every(v => v.length === 0), JSON.stringify(Object.fromEntries(Object.entries(voz).map(([k, v]) => [k, v.length]))));

  /* ---------- 5/6. corrida, robustez ---------- */
  const ac = new AbortController(); let cOff = false, cDone = false, hostReloaded = false, shotRace = false, hostReloadInfo = null;
  const pilots = phones.map(ph => {
    const spec = ph.spec;
    return playLevel(ph.page, {
      driver: new KbDriver(ph.page), style: spec.style, signal: ac.signal, maxMs: 420000, verbose: spec.name, stopAfterPole: spec.stop,
      hook: async s => {
        if (s.scenes && s.scenes.includes('End') && !ph.endShot) { ph.endShot = true; if (!info.endShotDone) { info.endShotDone = spec.name; await shot(ph.page, '06-telemovel-cena-final.png'); } }
        if (spec.name === 'TESTE-C' && !cOff && s.stage === 1 && s.polesDone === 1) {
          cOff = true; expected.push('TESTE-C');
          (async () => {
            const pid = await ph.page.evaluate(() => window.__fibra.MP.pid); say('TESTE-C: offline 15 s');
            await ph.ctx.setOffline(true); await ph.page.evaluate(() => window.__fibra.MP.ws && window.__fibra.MP.ws.close());
            let seenOff = false; const t1 = Date.now();
            while (Date.now() - t1 < 15000) { const me = (await host.evaluate(() => window.__host.state.players).catch(() => [])).find(p => p.name.startsWith('TESTE-C')); if (me && !me.conn) seenOff = true; await sleep(500); }
            await ph.ctx.setOffline(false); say('TESTE-C: de volta');
            await ph.page.waitForFunction(() => window.__fibra.MP.connected, null, { timeout: 30000 });
            const pid2 = await ph.page.evaluate(() => window.__fibra.MP.pid);
            info.cOffline = { hostViuDesligado: seenOff, pidIgual: pid === pid2 }; cDone = true;
          })().catch(e => say('erro offline C: ' + e.message));
        }
      }
    }).catch(e => ({ finished: false, err: String(e.message) })).then(r => { done.push(spec.name); if (r.finished && !info.endShotDone) { info.endShotDone = spec.name; ph.page.waitForFunction(() => window.__fibra.game.scene.isActive('End'), null, { timeout: 20000, polling: 100 }).then(() => sleep(1500)).then(() => shot(ph.page, '06-telemovel-cena-final.png')).catch(e => { info.endShotDone = null; say('sem captura da cena final: ' + e.message); }); } say(spec.name + (r.finished ? ' chegou' : ' parado')); return r; });
  });
  // monitor: captura da corrida e recarga do host a meio
  const mon = (async () => {
    while (!ac.signal.aborted) {
      await sleep(1000);
      const hs = await host.evaluate(() => window.__host.state).catch(() => null); if (!hs || hs.phase !== 'racing') continue;
      const best = Math.max(...await Promise.all(phones.map(ph => readState(ph.page).then(s => s ? s.stage * 10 + s.polesDone : 0).catch(() => 0))));
      if (!shotRace && best >= 12) { shotRace = true; await shot(host, '05-host-corrida.png'); }
      if (!hostReloaded && best >= 13) {
        hostReloaded = true; expected.push('host');
        const antes = hs.players.map(p => p.name + ':' + Math.round(p.x)).join(',');
        say('a recarregar o host a meio da corrida');
        await host.reload({ waitUntil: 'load' });
        await host.waitForFunction(() => window.__host && window.__host.H.ready && window.__host.state && window.__host.state.phase, null, { timeout: 40000 });
        await sleep(2000);
        const dep = await host.evaluate(() => ({ phase: window.__host.state.phase, room: window.__host.H.ready.room, n: window.__host.state.players.length, conn: window.__host.state.players.filter(p => p.conn).length, lanes: document.querySelectorAll('#lanes .lane').length }));
        hostReloadInfo = { antes, dep };
        check('host recarregado a meio: retoma a corrida na sala DSTELECOM com os jogadores e as faixas', dep.phase === 'racing' && dep.room === 'DSTELECOM' && dep.conn >= 3 && dep.lanes >= 3, JSON.stringify(dep));
      }
    }
  })();
  // espera: A, B, C chegam (D não termina)
  await host.waitForFunction(() => window.__host && window.__host.state && window.__host.state.finished >= 3, null, { timeout: 400000, polling: 1000 });
  await sleep(1000);
  info.hostFinished = await host.evaluate(() => window.__host.state.players.filter(p => p.fin).map(p => p.name));
  say('A/B/C chegaram; a ver a cena final no telemóvel');
  // cena final no telemóvel antes do ranking
  await Promise.all(phones.map(ph => ph.page.waitForFunction(() => !window.__fibra.State.finished || window.__seq.some(x => x.k === 'MPEnd'), null, { timeout: 30000 }).catch(() => {})));
  const seqs = await Promise.all(phones.map(ph => ph.page.evaluate(() => { const q = window.__seq || []; return { k: q.map(x => x.k), fin: window.__fibra.State.finished, deer: window.__fibra.State.deerHits }; })));
  info.seqs = seqs;
  const okFin = seqs.filter(s => s.fin);
  check('≥ 2 jogadores chegaram à casa do Pai Natal em tempos diferentes', okFin.length >= 2, okFin.length + ' chegaram');
  check('quem chegou vê a cena final (End) ANTES do ranking e depois a espera (MPEnd); captura da cena final de ' + info.endShotDone, !!info.endShotDone && okFin.every(s => /Game.*End.*MPEnd/.test(s.k.join('>'))), okFin.map(s => s.k.slice(-4).join('>')).join(' | '));
  if (!hostReloaded) say('aviso: o host não chegou a ser recarregado a meio (progresso insuficiente)');
  info.deerHits = await Promise.all(phones.map(ph => ph.page.evaluate(() => window.__fibra.State.deerHits)));

  /* ---------- encerrar ---------- */
  await host.click('#btnEnd'); await sleep(350); await host.click('#btnEnd');
  await host.waitForFunction(() => window.__host.state.phase === 'ended', null, { timeout: 30000 });
  ac.abort(); await Promise.allSettled(pilots); await mon;
  await sleep(1500);
  const fin = await host.evaluate(() => ({ ranking: window.__host.state.ranking, reason: window.__host.state.reason, why: document.getElementById('endReason').textContent, round: window.__host.state.round }));
  info.final = fin;
  check('host: "Jogo encerrado pelo anfitrião"', fin.reason === 'anfitriao' && /Jogo encerrado pelo anfitrião/.test(fin.why), fin.why);
  await Promise.all(phones.map(ph => ph.page.waitForFunction(() => window.__fibra.MP.phase === 'ended' && window.__fibra.MP.results && window.__fibra.game.scene.isActive('MPEnd'), null, { timeout: 45000 })));
  await sleep(1500);
  const per = await Promise.all(phones.map(async ph => ({ n: ph.spec.name, d: await ph.page.evaluate(() => { const f = window.__fibra, sc = f.game.scene.getScene('MPEnd'), out = []; const walk = o => { if (typeof o.text === 'string' && o.text) out.push(o.text); (o.list || []).forEach(walk); }; sc.children.list.forEach(walk); return { results: f.MP.results, texts: out }; }) })));
  const rk = fin.ranking, norm = r => JSON.stringify(r.map(x => [x.id, x.name, x.pos, x.score, x.timeMs, x.finished]));
  check('ranking nos 4 telemóveis igual ao do host (mesma ordem)', per.every(p => norm(p.d.results) === norm(rk)), rk.map(r => (r.pos || '–') + '.' + r.name + ' ' + r.score).join(' | '));
  const fmtD = ms => { const t = Math.floor((ms || 0) / 100); return Math.floor(t / 600) + ':' + String(Math.floor(t / 10) % 60).padStart(2, '0') + ',' + (t % 10); };
  const finRows = rk.filter(r => r.finished);
  const hostRows = await host.$$eval('#ranking .rrow', els => els.map(e => ({ nm: e.querySelector('.nm').textContent, tm: (e.querySelector('.tm') || {}).textContent, pos: e.querySelector('.pos').textContent })));
  check('host: tempos com décimas (m:ss,d) no ranking, na ordem do servidor', hostRows.length === rk.length && finRows.every(r => hostRows.find(h => h.nm === r.name).tm === fmtD(r.timeMs)) && hostRows.every((h, i) => h.nm === rk[i].name), hostRows.map(h => h.pos + ' ' + h.nm + ' ' + h.tm).join(' | '));
  const tel = per[0].d.texts;
  check('telemóvel: ranking mostra os mesmos tempos com décimas (m:ss,d)', finRows.every(r => tel.includes(fmtD(r.timeMs))), 'esperado ' + finRows.map(r => fmtD(r.timeMs)).join(', ') + '; textos com décimas: ' + tel.filter(t => /^\d+:\d\d,\d$/.test(t)).join(', '));
  const telOrder = tel.filter(t => rk.some(r => r.name === t)).slice(1);   // o 1.º é o nome do próprio jogador no cartão da esquerda; o ranking mostra no máx. 10 linhas
  check('telemóvel: ordem dos nomes = ordem do host', telOrder.length >= 3 && telOrder.every((n, i) => n === rk[i].name), telOrder.join(' > ') + ' vs ' + rk.map(r => r.name).join(' > '));
  const pod = await host.evaluate(() => [...document.querySelectorAll('#podium .pod')].map(p => ({ cls: p.className, nm: (p.querySelector('.pn') || {}).textContent, pt: (p.querySelector('.pt') || {}).textContent })));
  check('host: pódio com os 3 primeiros e tempo com décimas', finRows.length >= 2 && pod.filter(p => p.nm).length === Math.min(3, finRows.length) && pod.filter(p => p.nm).every(p => /tempo \d+:\d\d,\d/.test(p.pt)), JSON.stringify(pod));
  check('quem não terminou aparece como "não terminou"', rk.some(r => !r.finished && r.name.startsWith('TESTE-D')), rk.map(r => r.name + (r.finished ? '' : '(não terminou)')).join(', '));
  const tx = per.map(p => p.d.texts.join(' | '));
  check('telemóvel: "Jogo encerrado pelo anfitrião"', tx.every(t => /Jogo encerrado pelo anfitri/i.test(t)), tx.map(t => (t.match(/[^|]*encerrado[^|]*/i) || ['(não encontrado)'])[0].trim()).join(' || '));
  await shot(host, '07-host-ranking-podio.png');
  await shot(phones[0].page, '08-telemovel-ranking.png');
  await shot(phones[3].page, '09-telemovel-nao-terminou-encerrado.png');
  await shot(host, '10-host-encerrado.png');
  check('TESTE-C: ficou offline 15 s, voltou com o mesmo id e continuou/terminou', info.cOffline && info.cOffline.pidIgual && info.cOffline.hostViuDesligado && finRows.some(r => r.name.startsWith('TESTE-C')), JSON.stringify(info.cOffline));
  check('nenhum pedido a /audio/voz/ nos telemóveis durante todo o teste', Object.values(voz).every(v => v.length === 0));
  info.estadoFinal = { fase: 'ended', ronda: fin.round, razao: fin.reason };
} catch (e) { check('execução', /so-lobby/.test(String(e.message)) ? true : false, scrub(e.stack || String(e))); }
// ---- limpeza: fecha os telemóveis TESTE-*; o host fica em "ronda terminada"
for (const p of phones) await p.ctx.close().catch(() => {});
await sleep(2500);
try { if (host) { info.salaFinal = await host.evaluate(() => ({ fase: window.__host.state.phase, ronda: window.__host.state.round, jogadores: window.__host.state.players.map(p => p.name + (p.conn ? '' : ' (desligado)')) })); await shot(host, '11-host-estado-final.png'); } } catch (e) {}
const filt = (k, l) => l.filter(m => !(expected.includes('TESTE-C') && /^TESTE-C:.*(WebSocket|ERR_INTERNET|ERR_NETWORK)/.test(m)) && !(expected.includes('host') && /^host:.*(WebSocket|ERR_ABORTED|ERR_NETWORK)/.test(m)));
for (const k of ['console', 'pageerror', 'http', 'requestfailed']) { const l = filt(k, bag[k] || []); check('zero ' + k + (bag[k] && bag[k].length !== l.length ? ' (' + (bag[k].length - l.length) + ' esperados da queda/recarga)' : ''), l.length === 0, scrub(l.slice(0, 6).join(' | '))); }
info.bagBruto = bag;
if (hctx) await hctx.close().catch(() => {});
await browser.close();
const bad = results.filter(r => !r.ok);
console.log(`\nFase 2: ${results.length - bad.length}/${results.length} verificações OK em ${((Date.now() - T0) / 1000).toFixed(0)} s`);
fs.writeFileSync(path.join(OUT, 'corrida-resultado.json'), scrub({ results, info }));
process.exit(bad.length ? 1 : 0);
