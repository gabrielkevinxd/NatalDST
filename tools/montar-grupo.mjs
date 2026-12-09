// Monta o vídeo vertical 1080x1920 da corrida em grupo a partir de tools/gravar-grupo.mjs.
// Uso: node tools/montar-grupo.mjs <pastaCaptura> <saida.mp4>
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cap = path.resolve(process.argv[2] || path.join(ROOT, 'gravacao', '_grupo'));
const saida = path.resolve(process.argv[3] || path.join(ROOT, 'gravacao', 'fibra-pai-natal-vertical.mp4'));
const D = JSON.parse(fs.readFileSync(path.join(cap, 'captura.json'), 'utf8'));
const tmp = path.join(cap, 'tmp'); fs.mkdirSync(tmp, { recursive: true });
const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28 }); if (r.status !== 0) { console.error(cmd, args.join(' ').slice(0, 300), '\n', (r.stderr || '').slice(-3000)); process.exit(1); } return r.stdout; };
const mk = k => { const m = D.marcos.find(x => x.k === k); if (!m) throw new Error('falta marco ' + k); return m.t / 1000; };
const mkre = re => { const m = D.marcos.find(x => re.test(x.k)); if (!m) throw new Error('falta marco ' + re); return m.t / 1000; };
const durMp3 = id => parseFloat(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(ROOT, 'audio', 'voz', id + '.mp3')]));

// fonte a 30 fps constante a partir dos frames do screencast
function fonte(nome, w, h) {
  const f = path.join(tmp, nome + '30.mp4');
  if (fs.existsSync(f) && !process.env.REFAZER) return f;
  const fr = D[nome], L = [];
  fr.forEach((t, i) => { L.push(`file '${path.join(cap, nome, 'f' + String(i).padStart(6, '0') + '.jpg').replace(/\\/g, '/')}'`); L.push(`duration ${((fr[i + 1] ?? t + 0.05) - t).toFixed(5)}`); });
  fs.writeFileSync(path.join(tmp, nome + '.txt'), L.join('\n'));
  console.log('a gerar fonte', nome);
  run('ffmpeg', ['-y', '-hide_banner', '-f', 'concat', '-safe', '0', '-i', path.join(tmp, nome + '.txt'), '-vf', `fps=30,scale=${w}:${h}:flags=lanczos,format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', f]);
  return f;
}
const fHost = fonte('host', 1920, 1080);
const fTel = path.join(tmp, 'tel30.mp4');
if (!fs.existsSync(fTel) || process.env.REFAZER) run('ffmpeg', ['-y', '-hide_banner', '-i', D.telVideo, '-vf', 'crop=960:540:0:0,fps=30,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', fTel]);
const relH = t => t - D.host[0], relT = t => t - D.telT0 / 1000 - 0.15;

// plano: src host|tel, a/b em segundos (epoch), speed, legenda, fala {id, off}
const rac = mk('racing'), end = mk('ended');
const plano = [
  { src: 'host', a: mk('host-lobby') + 2.0, b: mk('host-lobby') + 8.2, sp: 1, cap: ['Lê o QR code', 'e entra na sala'], voz: { id: 'titulo_abertura', off: 0.05 } },
  { src: 'tel', a: mk('tel-nome') - 0.8, b: mk('tel-entrou') + 0.9, sp: 1, cap: ['Escreve o teu nome', 'no telemóvel'] },
  { src: 'host', a: mk('entrou-Rui') - 0.5, b: mk('lobby-cheio') + 0.5, sp: 6.5, cap: ['Os jogadores entram', 'em tempo real'] },
  { src: 'tel', a: rac + 0.3, b: mk('ana:1:0::0::Game+HUD') + 3.3, sp: 1, cap: ['Liga o ROE'], voz: { id: 'roe_ligado', off: 2.7 } },
  { src: 'tel', a: mk('ana:1:1::0::Game+HUD') - 2.2, b: mk('ana:1:1::0::Game+HUD') + 2.3, sp: 1, cap: ['Sobe ao poste', 'e fixa o cabo'], voz: { id: 'poste_fixo', off: 1.5 } },
  { src: 'tel', a: mkre(/^ana:1:3::[1-9]/) - 1.8, b: mkre(/^ana:1:3::[1-9]/) + 1.8, sp: 1, cap: ['Cuidado com as renas!'], voz: { id: 'renas', off: 0.7 } },
  { src: 'tel', a: mkre(/^ana:2:5:pdo:/) + 0.2, b: mkre(/^ana:2:5::\d+::Game\+PDO\+HUD/) + 1.2, sp: 1.4, cap: ['Liga as fibras no PDO'], voz: { id: 'pdo_ligado', off: 1.6 } },
  { src: 'host', a: rac - 1.0, b: end - 1.0, sp: 8.5, cap: ['A corrida ao vivo', 'no ecrã principal'] },
  { src: 'host', a: end + 0.6, b: end + 8.2, sp: 1, cap: ['Pódio e ranking final'], voz: { id: 'vitoria', off: 0.4 } }
];
const T_CARD_DUR = 3.6;
let acc = 0; for (const s of plano) { s.d = (s.b - s.a) / s.sp; s.o = acc; acc += s.d; }
const T_CARD = acc, TOTAL = acc + T_CARD_DUR;
console.log('segmentos:', plano.map(s => `${s.src}[${s.d.toFixed(1)}s]`).join(' '), 'total', TOTAL.toFixed(1));

// ---------- áudio: só as falas da voz liora nos seus instantes
const aIn = [], aF = [], mix = [];
const falas = plano.filter(s => s.voz).map(s => ({ id: s.voz.id, o: s.o + s.voz.off, d: durMp3(s.voz.id) }));
falas.forEach((f, i) => {
  aIn.push('-i', path.join(ROOT, 'audio', 'voz', f.id + '.mp3'));
  aF.push(`[${i}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${Math.round(f.o * 1000)}|${Math.round(f.o * 1000)}[v${i}]`);
  mix.push(`[v${i}]`);
});
console.log('falas:', falas.map(f => `${f.id}@${f.o.toFixed(1)}-${(f.o + f.d).toFixed(1)}`).join(' '));
aF.push(`${mix.join('')}amix=inputs=${mix.length}:normalize=0:duration=longest,apad=whole_dur=${TOTAL.toFixed(3)},atrim=0:${TOTAL.toFixed(3)},afade=t=in:d=0.1,afade=t=out:st=${(TOTAL - 0.6).toFixed(3)}:d=0.6,loudnorm=I=-16:TP=-1.5:LRA=11,alimiter=limit=0.9[aout]`);
const audioWav = path.join(tmp, 'audio.wav');
run('ffmpeg', ['-y', '-hide_banner', ...aIn, '-filter_complex', aF.join(';'), '-map', '[aout]', '-ar', '48000', '-ac', '2', audioWav]);

// ---------- vídeo
const font = 'C\\:/Windows/Fonts/segoeuib.ttf';
const txt = (nome, s) => { const p = path.join(tmp, nome); fs.writeFileSync(p, s, 'utf8'); return p.replace(/\\/g, '/').replace(':', '\\:'); };
const logoPng = path.join(ROOT, 'tools', 'logo-claro.png');
const bgPng = path.join(tmp, 'fundo.png');
run('ffmpeg', ['-y', '-hide_banner', '-f', 'lavfi', '-i', 'gradients=s=1080x1920:c0=0x01112B:c1=0x08466B:x0=540:y0=1330:x1=540:y1=1920:d=1:speed=0', '-frames:v', '1', bgPng]);

const vF = [];
const nSeg = plano.length;
vF.push(`[3:v]split=${nSeg + 1}${plano.map((_, i) => `[bg${i}]`).join('')}[bgc]`);
const nH = plano.filter(s => s.src === 'host').length, nT = nSeg - nH;
vF.push(`[0:v]split=${nH}${plano.filter(s => s.src === 'host').map((_, i) => `[h${i}]`).join('')}`);
vF.push(`[1:v]split=${nT}${plano.filter(s => s.src === 'tel').map((_, i) => `[t${i}]`).join('')}`);
let hi = 0, ti = 0;
plano.forEach((s, i) => {
  const isH = s.src === 'host', lbl = isH ? `h${hi++}` : `t${ti++}`, rel = isH ? relH : relT;
  const crop = '';
  const sc = 'scale=1080:608:flags=lanczos';
  vF.push(`[${lbl}]trim=start=${rel(s.a).toFixed(4)}:end=${rel(s.b).toFixed(4)},setpts=(PTS-STARTPTS)/${s.sp},fps=30,${crop}${sc}[z${i}]`);
  vF.push(`[bg${i}][z${i}]overlay=0:480:shortest=1[s${i}]`);
});
vF.push(`${plano.map((_, i) => `[s${i}]`).join('')}concat=n=${nSeg}:v=1:a=0[vc]`);
let ch = 'vc'; const add = (f, out) => { vF.push(`[${ch}]${f}[${out}]`); ch = out; };
const tc = T_CARD.toFixed(3);
// molduras teal por cima/baixo da vista + barra inferior
add(`drawbox=x=0:y=472:w=1080:h=8:color=0x028BA6:t=fill:enable='lt(t,${tc})',drawbox=x=0:y=1088:w=1080:h=8:color=0x028BA6:t=fill:enable='lt(t,${tc})',drawbox=x=0:y=1830:w=1080:h=90:color=0x028BA6:t=fill:enable='lt(t,${tc})'`, 'c1');
// cabeçalho
vF.push(`[2:v]split=2[l1][l2]`);
vF.push(`[l1]scale=480:-1:flags=lanczos,format=rgba[lg]`);
vF.push(`[l2]scale=860:-1:flags=lanczos,format=rgba[lgb]`);
vF.push(`[${ch}][lg]overlay=x=(W-w)/2:y=90:enable='lt(t,${tc})'[c2]`); ch = 'c2';
const tit1 = txt('t1.txt', 'Fibra ótica na casa'), tit2 = txt('t2.txt', 'do Pai Natal!'), sub = txt('sub.txt', 'Corrida em grupo');
const T = (arq, size, y, extra = '') => `drawtext=fontfile='${font}':textfile='${arq}':fontsize=${size}:fontcolor=white:borderw=6:bordercolor=0x028BA6:x=(w-text_w)/2:y=${y}${extra}`;
add([T(tit1, 62, 215, `:enable='lt(t,${tc})'`), T(tit2, 62, 295, `:enable='lt(t,${tc})'`), `drawtext=fontfile='${font}':textfile='${sub}':fontsize=44:fontcolor=0xFFD54A:x=(w-text_w)/2:y=1862:enable='lt(t,${tc})'`].join(','), 'c3');
// legendas por segmento
const capFilters = [];
plano.forEach((s, i) => {
  const en = `between(t,${s.o.toFixed(3)},${(s.o + s.d).toFixed(3)})`;
  s.cap.forEach((line, j) => {
    const f = txt(`cap${i}_${j}.txt`, line);
    const y = 1150 + j * 115 + (s.cap.length === 1 ? 58 : 0);
    capFilters.push(`drawtext=fontfile='${font}':textfile='${f}':fontsize=84:fontcolor=white:borderw=8:bordercolor=0x028BA6:x=(w-text_w)/2:y=${y}:enable='${en}'`);
  });
});
// passos: 1 Entra · 2 Joga · 3 Corrida · 4 Ranking
const passoDe = i => i <= 2 ? 0 : i <= 6 ? 1 : i === 7 ? 2 : 3;
const nomes = ['1  Entra', '2  Joga', '3  Corrida', '4  Ranking'];
const chip = [];
nomes.forEach((n, k) => {
  const f = txt(`chip${k}.txt`, n);
  const wins = plano.map((s, i) => passoDe(i) === k ? `between(t,${s.o.toFixed(3)},${(s.o + s.d).toFixed(3)})` : null).filter(Boolean);
  const act = wins.join('+'), x = 30 + k * 255;
  chip.push(`drawbox=x=${x}:y=1560:w=240:h=110:color=0x01112B@0.7:t=fill:enable='lt(t,${tc})'`);
  chip.push(`drawbox=x=${x}:y=1560:w=240:h=110:color=0xFFD54A:t=fill:enable='(${act})'`);
  chip.push(`drawtext=fontfile='${font}':textfile='${f}':fontsize=40:fontcolor=white:x=${x}+(240-text_w)/2:y=1594:enable='lt(t,${tc})*not(${act})'`);
  chip.push(`drawtext=fontfile='${font}':textfile='${f}':fontsize=40:fontcolor=0x01112B:x=${x}+(240-text_w)/2:y=1594:enable='(${act})'`);
});
add(capFilters.concat(chip).join(','), 'c4');
// cartão final
vF.push(`[${ch}][bgc]overlay=0:0:shortest=1:enable='gte(t,${tc})'[c5]`); ch = 'c5';
vF.push(`[${ch}][lgb]overlay=x=(W-w)/2:y=420:enable='gte(t,${tc})'[c6]`); ch = 'c6';
const cta1 = txt('cta1.txt', 'Lê o QR e entra'), cta2 = txt('cta2.txt', 'na corrida!');
add([T(tit1, 70, 640, `:enable='gte(t,${tc})'`), T(tit2, 70, 730, `:enable='gte(t,${tc})'`), `drawtext=fontfile='${font}':textfile='${sub}':fontsize=56:fontcolor=0xFFD54A:x=(w-text_w)/2:y=860:enable='gte(t,${tc})'`,
  `drawbox=x=90:y=1020:w=900:h=250:color=0x028BA6:t=fill:enable='gte(t,${tc})'`,
  `drawtext=fontfile='${font}':textfile='${cta1}':fontsize=84:fontcolor=white:x=(w-text_w)/2:y=1050:enable='gte(t,${tc})'`,
  `drawtext=fontfile='${font}':textfile='${cta2}':fontsize=84:fontcolor=white:x=(w-text_w)/2:y=1152:enable='gte(t,${tc})'`].join(','), 'c7');
add(`format=yuv420p`, 'vfinal');
fs.writeFileSync(path.join(tmp, 'filtro-video.txt'), vF.join(';\n'));
fs.mkdirSync(path.dirname(saida), { recursive: true });
console.log('a compor vídeo…');
run('ffmpeg', ['-y', '-hide_banner', '-i', fHost, '-i', fTel, '-loop', '1', '-framerate', '30', '-i', logoPng, '-loop', '1', '-framerate', '30', '-i', bgPng, '-i', audioWav,
  '-/filter_complex', path.join(tmp, 'filtro-video.txt'), '-map', '[vfinal]', '-map', '4:a',
  '-t', TOTAL.toFixed(3), '-r', '30', '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-profile:v', 'high', '-level', '4.2', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', saida]);
console.log('pronto:', saida, TOTAL.toFixed(1) + 's');
