// Monta o vídeo vertical para redes sociais (Reels/TikTok/Shorts) a partir de uma captura de partida individual.
//   1) node tools/captura.mjs gravacao/_redes Ana          (partida real, modo individual)
//   2) preparar gravacao/_redes/tmp/fonte30.mp4 (ver README no fim deste ficheiro) e correr:
//      node tools/gravar-redes.mjs [pastaCaptura] [saida.mp4]
// Falas: audio/voz/*.mp3 (liora), +15 % de velocidade (atempo) para caber em ~40 s.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cap = path.resolve(process.argv[2] || path.join(ROOT, 'gravacao', '_redes'));
const saida = path.resolve(process.argv[3] || path.join(ROOT, 'gravacao', 'fibra-pai-natal-redes-sociais.mp4'));
const tmp = path.join(cap, 'tmp');
const fonte = path.join(tmp, 'fonte30.mp4');
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) { console.error(cmd, args.join(' ').slice(0, 300), '\n', (r.stderr || '').slice(-3000)); process.exit(1); }
  return r;
};
const ATEMPO = Number(process.env.ATEMPO || 1.15);
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'audio', 'manifest.json'), 'utf8').replace(/^﻿/, ''));
const fala = id => { const m = manifest.find(f => f.id === id); if (!m) throw new Error('fala em falta ' + id); return { id, texto: m.texto, dur: m.duracao_s / ATEMPO }; };

// ---------- plano: cada segmento tem um troço da captura (a = segundo da fonte), velocidade, duração de saída e um recorte 9:16 que se desloca
// h = altura do recorte (px do ecrã 1920x1080); largura = h*9/16; x0->x1 e y0->y1 = canto superior esquerdo no início/fim
const S = [
  { id: 'hook',   a: 25.85, speed: 1,  dur: 2.1,  h: 800,  x0: 560, x1: 600, y0: 240, y1: 240, voz: 'redes_gancho', gancho: true },
  { id: 'intro1', a: 8.3,  speed: 1,   dur: 4.05, h: 720,  x0: 610, x1: 610, y0: 30, y1: 30, voz: 'intro_1' },
  { id: 'intro2', a: 13.1, speed: 1,   dur: 5.15, h: 660,  x0: 790, x1: 880, y0: 20, y1: 20, voz: 'intro_2' },
  { id: 'intro3', a: 19.1, speed: 1,   dur: 5.4,  h: 720,  x0: 520, x1: 1290, y0: 30, y1: 30, lb: { x: 240, y: 130, w: 1440, h: 620, py: 740 }, voz: 'intro_3' },
  { id: 'roe', lb: { x: 0, y: 0, w: 1920, h: 1080, py: 656 },     a: 28.7, speed: 1,   dur: 3.2,  h: 800,  x0: 470, x1: 560, y0: 280, y1: 280, voz: 'roe_ligado' },
  { id: 'poste', lb: { x: 0, y: 0, w: 1920, h: 1080, py: 656 },   a: 34.0, speed: 1,   dur: 3.2,  h: 800,  x0: 560, x1: 580, y0: 280, y1: 280, voz: 'poste_fixo' },
  { id: 'renas', lb: { x: 0, y: 0, w: 1920, h: 1080, py: 656 },   a: 56.6, speed: 1,   dur: 2.65, h: 800,  x0: 590, x1: 650, y0: 280, y1: 280, voz: 'renas' },
  { id: 'pdo', lb: { x: 0, y: 0, w: 1920, h: 1080, py: 656 },     a: 77.4, speed: 4,   dur: 1.9,  h: 800, x0: 250, x1: 920, y0: 260, y1: 260, ding: [0.35, 0.8, 1.25, 1.7] },
  { id: 'pdolig', lb: { x: 0, y: 0, w: 1920, h: 1080, py: 656 },  a: 85.7, speed: 1,   dur: 3.75, h: 800,  x0: 540, x1: 640, y0: 280, y1: 280, voz: 'pdo_ligado' },
  { id: 'vit', lb: { x: 0, y: 0, w: 1920, h: 1080, py: 656 },     a: 96.4, speed: 1.35, dur: 5.7, h: 800,  x0: 720, x1: 720, y0: 240, y1: 240, voz: 'vitoria', chime: true },
  { id: 'cta',    a: 105.0, speed: 1,  dur: 4.3,  h: 1080, x0: 20, x1: 700, y0: 0, y1: 0, voz: 'redes_cta', vozOffset: 0.85, cartao: 2.1 }
];
let acc = 0; for (const s of S) { s.o = acc; acc += s.dur; }
const TOTAL = acc;
console.log('duração total', TOTAL.toFixed(2), 's');

// ---------- legendas: blocos manuais por fronteiras naturais (| = quebra de linha, máx. 2 linhas, nunca acabam em palavra solta)
const BLOCOS = {
  redes_gancho: ['O Pai Natal|ficou sem internet!'],
  intro_1: ['Véspera de Natal.', 'Na aldeia do Pai Natal,', 'a internet deixou|de funcionar.'],
  intro_2: ['Os pedidos das crianças|chegam por Wi-Fi.', 'Sem cobertura de fibra,', 'não há forma|de eles chegarem!'],
  intro_3: ['Mas há esperança:', 'um técnico da dstelecom|faz-se à estrada', 'para levar fibra ótica|à casa do Pai Natal!'],
  roe_ligado: ['Rede ligada!', 'Agora sobe a cada poste|e fixa o cabo.'],
  poste_fixo: ['Poste fixo!', 'Bom trabalho,|técnico da dstelecom.'],
  renas: ['Cuidado com as renas!', 'Perdeste cabo.'],
  pdo_ligado: ['PDO ligado!', 'Agora puxa o cabo|até à casa do Pai Natal.'],
  vitoria: ['Natal ligado!', 'A fibra da dstelecom|chegou à casa', 'do Pai Natal,', 'e os pedidos das crianças|já estão a chegar.', 'Feliz Natal!']
};
const norm = t => t.replace(/\s+/g, ' ').trim();
function blocos(id, txt) {
  const b = BLOCOS[id]; if (!b) throw new Error('sem blocos ' + id);
  if (norm(b.join(' ').replace(/\|/g, ' ')) !== norm(txt)) throw new Error('blocos não batem com o texto de ' + id + ': ' + b.join(' '));
  return b.map(x => x.split('|'));
}

fs.mkdirSync(tmp, { recursive: true });
const font = 'C\\:/Windows/Fonts/segoeuib.ttf';
const tf = (nome, s) => { const p = path.join(tmp, nome); fs.writeFileSync(p, s, 'utf8'); return p.replace(/\\/g, '/').replace(':', '\\:'); };
const caps = []; let ci = 0;
for (const s of S) {
  if (!s.voz) continue;
  const f = fala(s.voz); s.fala = f; s.v0 = s.o + (s.vozOffset ?? 0.06);
  if (s.cartao) continue;
  const b = blocos(s.voz, f.texto); const tot = b.reduce((n, x) => n + x.join(' ').length, 0);
  let t = s.v0; const fim = s.v0 + f.dur + 0.1;
  b.forEach((bl, i) => {
    const d = (fim - s.v0) * bl.join(' ').length / tot; const t1 = i === b.length - 1 ? fim : t + d;
    caps.push({ s, maxlen: Math.max(...bl.map(l => l.length)), t0: t, t1, linhas: bl.map((l, k) => tf(`c${ci}_${k}.txt`, l)) }); t = t1; ci++;
  });
}
console.log('legendas:', caps.length, 'blocos');

// ---------- vídeo
const logoPng = path.join(ROOT, 'tools', 'logo-claro.png');
const bgPng = path.join(tmp, 'fundo.png');
run('ffmpeg', ['-y', '-hide_banner', '-f', 'lavfi', '-i', 'gradients=s=1080x1920:c0=0x01112B:c1=0x08466B:x0=540:y0=1100:x1=540:y1=1920:d=1:speed=0', '-frames:v', '1', bgPng]);
let ctaN = 0; const NLB = S.filter(x => x.lb).length;
const vF = [];
vF.push(`[0:v]split=${S.length}${S.map((_, i) => `[src${i}]`).join('')}`);
S.forEach((s, i) => {
  const w = s.h * 9 / 16, k = 1920 / s.h, dur = s.dur;
  const cx = `(${s.x0}+(${s.x1}-${s.x0})*min(t/${dur},1))*${k.toFixed(5)}`, cy = `(${s.y0}+(${s.y1}-${s.y0})*min(t/${dur},1))*${k.toFixed(5)}`;
  if (s.cartao) {
    // fase A: recorte do ecrã final do jogo; fase B: cartão (gradiente) com a chamada
    const dA = s.dur - s.cartao;
    vF.push(`[2:v]split=${2 + NLB}[bgA][bgB]${S.map((x, k) => x.lb ? `[bgL${k}]` : '').join('')}`);
    vF.push(`[src${i}]trim=start=${s.a}:end=${(s.a + dA * s.speed).toFixed(4)},setpts=(PTS-STARTPTS)/${s.speed},fps=30,scale=1080:608:flags=bicubic,format=yuv420p[fa]`);
    vF.push(`[bgA]trim=duration=${dA.toFixed(3)},setpts=PTS-STARTPTS,fps=30,format=yuv420p[fb]`);
    vF.push(`[fb][fa]overlay=x=0:y=656,setsar=1[ca]`);
    vF.push(`[bgB]trim=duration=${s.cartao},setpts=PTS-STARTPTS,fps=30,format=yuv420p[cb0]`);
    vF.push(`[1:v]scale=860:-1:flags=lanczos,format=rgba[lgbig]`);
    vF.push(`[cb0][lgbig]overlay=x=(W-w)/2:y=330[cb1]`);
    const e = (a, y, sz, ex = '') => `drawtext=fontfile='${font}':textfile='${tf('cta_' + (++ctaN) + '.txt', a)}':fontsize=${sz}:fontcolor=white:borderw=7:bordercolor=0x028BA6:x=(w-text_w)/2:y=${y}${ex}`;
    vF.push(`[cb1]${[e('Consegues ligar', 640, 84), e('o Natal mais depressa?', 740, 74), 'drawbox=x=90:y=960:w=900:h=330:color=0x028BA6:t=fill', e('Comenta o', 990, 100).replace('borderw=7:bordercolor=0x028BA6', 'borderw=0:bordercolor=0x028BA6'), e('teu tempo!', 1110, 100).replace('borderw=7:bordercolor=0x028BA6', 'borderw=0:bordercolor=0x028BA6')].join(',')}[cb]`);
    vF.push(`[ca][cb]concat=n=2:v=1:a=0,format=yuv420p[sg${i}]`);
  } else if (s.lb) {
    const L = s.lb;
    vF.push(`[src${i}]trim=start=${s.a}:end=${(s.a + dur * s.speed).toFixed(4)},setpts=(PTS-STARTPTS)/${s.speed},fps=30,crop=${L.w}:${L.h}:${L.x}:${L.y},scale=1080:-2:flags=bicubic,format=yuv420p[lbf${i}]`);
    vF.push(`[bgL${i}]trim=duration=${dur.toFixed(3)},setpts=PTS-STARTPTS,fps=30,format=yuv420p[lbb${i}]`);
    vF.push(`[lbb${i}][lbf${i}]overlay=x=0:y=${L.py},setsar=1[sg${i}]`);
  } else {
    vF.push(`[src${i}]trim=start=${s.a}:end=${(s.a + dur * s.speed).toFixed(4)},setpts=(PTS-STARTPTS)/${s.speed},fps=30,scale=${Math.round(1920 * k)}:${Math.round(1080 * k)}:flags=bicubic,crop=1080:1920:x='${cx}':y='${cy}',setsar=1,format=yuv420p[sg${i}]`);
  }
});
vF.push(`${S.map((_, i) => `[sg${i}]`).join('')}concat=n=${S.length}:v=1:a=0[vc]`);
let ch = 'vc'; const add = (f, out) => { vF.push(`[${ch}]${f}[${out}]`); ch = out; };
// logótipo discreto no topo (menos no cartão final)
const tCard = S[S.length - 1].o;
vF.push(`[1:v]scale=300:-1:flags=lanczos,format=rgba,colorchannelmixer=aa=0.85[lgs]`);
vF.push(`[${ch}][lgs]overlay=x=(W-w)/2:y=170:enable='lt(t,${tCard.toFixed(3)})'[cl]`); ch = 'cl';
// legendas queimadas
const dt = (arq, y, sz, en) => `drawtext=fontfile='${font}':textfile='${arq}':fontsize=${sz}:fontcolor=white:borderw=${Math.round(sz / 9)}:bordercolor=0x028BA6:x=(w-text_w)/2:y=${y}:enable='${en}'`;
const fl = [];
for (const c of caps) {
  const sz = c.s.gancho ? 88 : (c.maxlen > 24 ? 60 : 66), lh = Math.round(sz * 1.25);
  const y0 = c.s.gancho ? 760 : 1290;
  const en = `between(t,${c.t0.toFixed(3)},${c.t1.toFixed(3)})`;
  c.linhas.forEach((l, k) => fl.push(dt(l, y0 + k * lh, sz, en)));
}
add(fl.join(','), 'cc');
add('scale=in_range=pc:out_range=tv,format=yuv420p', 'vfinal');
fs.writeFileSync(path.join(tmp, 'filtro-redes.txt'), vF.join(';\n'));

// ---------- áudio
const aF = []; const aIn = []; const mix = [];
S.filter(s => s.fala).forEach((s, i) => {
  aIn.push('-i', path.join(ROOT, 'audio', 'voz', s.voz + '.mp3'));
  const ms = Math.round(s.v0 * 1000);
  aF.push(`[${i + 2}:a]aresample=48000,aformat=channel_layouts=stereo,atempo=${ATEMPO},afade=t=in:d=0.02,adelay=${ms}|${ms}[v${i}]`); mix.push(`[v${i}]`);
});
// efeitos de som sintetizados (ffmpeg), baixos: ding de cada fibra ligada no PDO e arpejo no clímax
let ei = 0; const ting = (f, t, d, vol) => { const ms = Math.round(t * 1000); aF.push(`sine=f=${f}:d=${d}:r=48000,aformat=channel_layouts=stereo,afade=t=in:d=0.01,afade=t=out:st=${(d * 0.35).toFixed(3)}:d=${(d * 0.65).toFixed(3)},volume=${vol},adelay=${ms}|${ms}[e${ei}]`); mix.push(`[e${ei}]`); ei++; };
for (const s of S) {
  (s.ding || []).forEach((t, k) => ting([784, 988, 1175, 1568][k % 4], s.o + t, 0.22, 0.22));
  if (s.chime) [1047, 1319, 1568, 2093].forEach((f, k) => ting(f, s.o + 3.0 + k * 0.16, 0.7, 0.16));
}
aF.push(`${mix.join('')}amix=inputs=${mix.length}:normalize=0:duration=longest,apad=whole_dur=${TOTAL.toFixed(3)},atrim=0:${TOTAL.toFixed(3)},afade=t=out:st=${(TOTAL - 0.4).toFixed(3)}:d=0.4,loudnorm=I=-16:TP=-1.5:LRA=11,alimiter=limit=0.9[aout]`);
const audioWav = path.join(tmp, 'audio-redes.wav');
run('ffmpeg', ['-y', '-hide_banner', '-loop', '1', '-t', '1', '-i', bgPng, '-loop', '1', '-t', '1', '-i', bgPng, ...aIn, '-filter_complex', aF.join(';'), '-map', '[aout]', '-ar', '48000', '-ac', '2', audioWav]);
// (as duas primeiras entradas são só para manter a numeração [i+2]:a alinhada com o vídeo)

fs.writeFileSync(path.join(tmp, 'filtro-audio-redes.txt'), aF.join(';\n'));
console.log('a compor vídeo…');
fs.mkdirSync(path.dirname(saida), { recursive: true });
run('ffmpeg', ['-y', '-hide_banner', '-i', fonte, '-loop', '1', '-framerate', '30', '-i', logoPng, '-loop', '1', '-framerate', '30', '-i', bgPng, '-i', audioWav,
  '-filter_complex', vF.join(';'), '-map', '[vfinal]', '-map', '3:a',
  '-t', TOTAL.toFixed(3), '-r', '30', '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-profile:v', 'high', '-level', '4.2', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', saida]);
console.log('pronto:', saida);
fs.writeFileSync(path.join(path.dirname(saida), 'montagem-redes.json'), JSON.stringify({ total: TOTAL, segmentos: S.map(({ fala, ...r }) => ({ ...r, voz: r.voz })) }, null, 1));
