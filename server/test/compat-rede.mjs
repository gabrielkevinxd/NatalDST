// Auditoria de compatibilidade (rede): quanto descarrega um telemóvel e se o servidor comprime/guarda em cache.
// Só LÊ: arranca o servidor numa porta livre, faz pedidos e escreve verificacao\compat\rede-medicao.json.
// uso: node compat-rede.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { startServer, ROOT, sleep } from './lib.mjs';

const PORT = 3951;
const OUT = path.join(ROOT, 'verificacao', 'compat');
fs.mkdirSync(OUT, { recursive: true });
const srv = await startServer(PORT);
const base = `http://127.0.0.1:${PORT}`;
const VOZ_USADAS = ['titulo_abertura', 'intro_1', 'intro_2', 'intro_3', 'roe_ligado', 'pdo_ligado', 'vitoria', 'poste_fixo', 'renas', 'vento', 'bobina_vazia']; // Voz.cfg em index.html:339-343
const vozAll = fs.readdirSync(path.join(ROOT, 'audio', 'voz')).filter(f => f.endsWith('.mp3')).map(f => f.replace(/\.mp3$/, ''));
const targets = [['/', 'index.html (servido pelo servidor)'], ['/vendor/phaser.min.js', 'Phaser 3.80.1'], ...vozAll.map(v => ['/audio/voz/' + v + '.mp3', 'voz ' + v + (VOZ_USADAS.includes(v) ? '' : ' (NÃO usada pelo jogo)')])];

const rows = [];
for (const [url, label] of targets) {
  const r = await fetch(base + url, { headers: { 'accept-encoding': 'gzip, deflate, br' } });
  const body = Buffer.from(await r.arrayBuffer());
  const h = n => r.headers.get(n);
  const row = { url, label, status: r.status, type: h('content-type'), bytes: body.length, contentLength: h('content-length'), contentEncoding: h('content-encoding'), cacheControl: h('cache-control'), etag: h('etag'), lastModified: h('last-modified'), acceptRanges: h('accept-ranges') };
  row.gzip1 = zlib.gzipSync(body, { level: 1 }).length;      // nível por omissão do nginx (gzip_comp_level 1)
  row.gzip6 = zlib.gzipSync(body, { level: 6 }).length;
  row.br5 = zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }).length;   // o que um proxy tipo Cloudflare usa
  // pedido condicional: o servidor devolve 304?
  const cond = {};
  if (row.etag) cond['if-none-match'] = row.etag;
  if (row.lastModified) cond['if-modified-since'] = row.lastModified;
  if (Object.keys(cond).length) { const c = await fetch(base + url, { headers: cond }); row.conditionalStatus = c.status; await c.arrayBuffer(); } else row.conditionalStatus = 'sem ETag/Last-Modified: não há 304 possível';
  // Range (o Safari pede sempre bytes=0-1 antes de tocar um mp3)
  if (url.endsWith('.mp3')) { const g = await fetch(base + url, { headers: { range: 'bytes=0-1' } }); row.range = g.status + ' ' + g.headers.get('content-range'); await g.arrayBuffer(); }
  rows.push(row);
}
srv.stop();

const sum = (arr, k) => arr.reduce((s, r) => s + r[k], 0);
const pick = names => rows.filter(r => names.includes(r.url));
const grupo = pick(['/', '/vendor/phaser.min.js']);                                         // telemóvel em modo de grupo (?sala=): a narração fica no ecrã principal (index.html:526)
const solo = rows.filter(r => r.url === '/' || r.url === '/vendor/phaser.min.js' || VOZ_USADAS.some(v => r.url === '/audio/voz/' + v + '.mp3'));
const tudo = rows;
const tot = o => ({ semCompressao: sum(o, 'bytes'), gzip1: sum(o.filter(r => /html|javascript/.test(r.type || '')), 'gzip1') + sum(o.filter(r => !/html|javascript/.test(r.type || '')), 'bytes'), gzip6: sum(o.filter(r => /html|javascript/.test(r.type || '')), 'gzip6') + sum(o.filter(r => !/html|javascript/.test(r.type || '')), 'bytes'), brotli5: sum(o.filter(r => /html|javascript/.test(r.type || '')), 'br5') + sum(o.filter(r => !/html|javascript/.test(r.type || '')), 'bytes') });
const totals = { grupo: tot(grupo), solo: tot(solo), tudo: tot(tudo) };
// tempo teórico de descarga (sem handshake): RTT * 4 viagens (DNS+TLS+HTML+script) + bytes / débito
const perfis = [['4G bom 9 Mbit/s, 170 ms', 9e6, 170], ['4G congestionada 2 Mbit/s, 300 ms', 2e6, 300], ['Wi-Fi sobrecarregado 0,75 Mbit/s por telemóvel, 150 ms', 0.75e6, 150]];
const tempos = perfis.map(([nome, bps, rtt]) => ({ perfil: nome, grupo_sem_compressao_s: +(4 * rtt / 1000 + totals.grupo.semCompressao * 8 / bps).toFixed(1), grupo_gzip1_s: +(4 * rtt / 1000 + totals.grupo.gzip1 * 8 / bps).toFixed(1), grupo_brotli_s: +(4 * rtt / 1000 + totals.grupo.brotli5 * 8 / bps).toFixed(1), solo_gzip1_s: +(4 * rtt / 1000 + totals.solo.gzip1 * 8 / bps).toFixed(1) }));
const j = { quando: new Date().toISOString(), rows, totals, tempos, nota: 'Total de 200 telemóveis em simultâneo (modo LAN, sem nginx): ' + Math.round(200 * totals.grupo.semCompressao / 1e6) + ' MB; com gzip nível 1: ' + Math.round(200 * totals.grupo.gzip1 / 1e6) + ' MB.' };
fs.writeFileSync(path.join(OUT, 'rede-medicao.json'), JSON.stringify(j, null, 1));
const kb = n => (n / 1024).toFixed(1) + ' KB';
console.log('\nFICHEIRO'.padEnd(44) + 'bytes'.padStart(10) + 'gzip-1'.padStart(10) + 'gzip-6'.padStart(10) + 'brotli-5'.padStart(10) + '  encoding  cache-control  etag  304?  range');
for (const r of rows) console.log(r.label.slice(0, 43).padEnd(44) + String(r.bytes).padStart(10) + String(r.gzip1).padStart(10) + String(r.gzip6).padStart(10) + String(r.br5).padStart(10) + '  ' + (r.contentEncoding || 'NENHUM') + '  ' + (r.cacheControl || '-') + '  ' + (r.etag ? 'sim' : 'NÃO') + '  ' + r.conditionalStatus + '  ' + (r.range || ''));
console.log('\nTOTAIS (bytes): ', JSON.stringify(totals));
console.log('Telemóvel em grupo = ' + kb(totals.grupo.semCompressao) + ' sem compressão | ' + kb(totals.grupo.gzip1) + ' gzip-1 | ' + kb(totals.grupo.brotli5) + ' brotli');
console.log('Modo solo (HTML+Phaser+11 vozes) = ' + kb(totals.solo.semCompressao) + ' sem compressão | ' + kb(totals.solo.gzip1) + ' gzip-1');
console.log(j.nota);
console.table(tempos);
