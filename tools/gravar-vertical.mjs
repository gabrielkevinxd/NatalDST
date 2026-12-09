// Regravar o vídeo vertical (por ex. depois de trocar a voz em audio/voz):
//   cd tools && npm i && npx playwright install chromium && node gravar-vertical.mjs
// Requer ffmpeg/ffprobe no PATH. Opcional: --encher-ranking  (3 partidas reais sem vídeo para o ranking não ficar vazio)
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url));
const R = path.resolve(dir, '..', 'gravacao');
const run = (args, env = {}) => { const r = spawnSync('node', args, { cwd: dir, stdio: 'inherit', env: { ...process.env, ...env } }); if (r.status) process.exit(r.status); };
if (process.argv.includes('--encher-ranking')) {
  fs.rmSync(path.join(R, '_perfil'), { recursive: true, force: true });
  // partidas reais de estilos diferentes (espera inicial = mais lenta; sem salto = mais choques com as renas)
  const estilos = [['Rui', { }], ['Marta', { FIBRA_ESPERA: '25' }], ['Tiago', { FIBRA_ESPERA: '60', FIBRA_SEM_PULO: '1' }], ['Joana', { FIBRA_ESPERA: '12', FIBRA_SEM_PULO: '1' }], ['Pedro', { FIBRA_ESPERA: '40' }]];
  for (const [n, env] of estilos) run(['captura.mjs', path.join(R, '_warm_' + n), n, '--sem-video'], env);
}
fs.rmSync(path.join(R, '_captura'), { recursive: true, force: true });
run(['captura.mjs', path.join(R, '_captura'), 'Ana'], { FIBRA_LIMPAR: 'Ana' });
run(['montagem.mjs', path.join(R, '_captura'), path.join(R, 'fibra-pai-natal-vertical.mp4')]);
