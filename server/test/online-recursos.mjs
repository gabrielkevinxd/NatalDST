// Fase 1 online, ponto 2: descobre tudo o que a primeira carga pede (Chromium real) e faz GET a cada recurso.
// Uso: node online-recursos.mjs [--url https://natal.devlopereu.com]
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { SHOTS } from './lib.mjs';
const url = ((process.argv.find(a => a.startsWith('--url=')) || '--url=https://natal.devlopereu.com').split('=')[1]).replace(/\/$/, '');
const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext({ viewport: { width: 844, height: 390 } })).newPage();
const seen = new Set([url + '/']);
page.on('request', r => { if (/^https?:/.test(r.url())) seen.add(r.url()); });
await page.goto(url + '/', { waitUntil: 'load' });
await page.waitForFunction(() => window.__fibra && window.__fibra.game.scene.isActive('Title'), null, { timeout: 30000 }).catch(() => {});
await page.waitForTimeout(3000);
// mp3 de voz com ?v= (o cliente só os pede ao tocar): acrescenta todos os do mapa VOZV
const ver = await page.evaluate(() => (window.__fibra && window.__fibra.Voz && window.__fibra.Voz.ver) || {});
for (const [id, h] of Object.entries(ver)) seen.add(`${url}/audio/voz/${id}.mp3?v=${h}`);
await browser.close();
const rows = [];
for (const u of [...seen]) {
  const r = await fetch(u, { headers: { 'accept-encoding': 'br, gzip' } });
  const buf = Buffer.from(await r.arrayBuffer());
  const h = n => r.headers.get(n) || '';
  rows.push({ url: u.replace(url, '') || '/', status: r.status, bytesDecoded: buf.length, wire: +h('content-length') || null, enc: h('content-encoding') || '-', type: h('content-type'), cache: h('cache-control') || '-', cf: h('cf-cache-status') || '-', age: h('age') });
}
const bad = rows.filter(r => r.status >= 400);
console.log(rows.map(r => `${r.status} ${String(r.bytesDecoded).padStart(9)} wire=${r.wire} ${r.enc.padEnd(4)} cf=${r.cf.padEnd(8)} cc=${r.cache.slice(0, 40).padEnd(40)} ${r.url}`).join('\n'));
const tot = rows.reduce((a, r) => a + r.bytesDecoded, 0), wire = rows.reduce((a, r) => a + (r.wire || r.bytesDecoded), 0);
console.log(`\n${rows.length} recursos, ${bad.length} com erro; total ${(tot / 1e6).toFixed(2)} MB descomprimido, ~${(wire / 1e6).toFixed(2)} MB na rede (content-length)`);
fs.mkdirSync(path.join(SHOTS, 'online'), { recursive: true });
fs.writeFileSync(path.join(SHOTS, 'online', 'recursos.json'), JSON.stringify(rows, null, 1));
process.exit(bad.length ? 1 : 0);
