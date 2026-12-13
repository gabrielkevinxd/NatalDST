// Gera os QR codes (PNG) dos links de entrada dos jogadores. Uso: node gerar-qr.mjs
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../server/package.json', import.meta.url));
const QR = require('qrcode');
const LINKS = { 'qr-principal': 'https://natal.devlopereu.com/dstelecom', 'qr-reserva': 'https://natal2.devlopereu.com/dstelecom' };
for (const [n, u] of Object.entries(LINKS)) {
  await QR.toFile(new URL('img/' + n + '.png', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), u, { errorCorrectionLevel: 'Q', margin: 2, width: 900, color: { dark: '#01112B', light: '#FFFFFF' } });
  console.log(n, u);
}
