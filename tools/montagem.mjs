// Monta o vídeo vertical 1080x1920 a partir de uma captura (tools/captura.mjs).
// Uso: node tools/montagem.mjs <pastaCaptura> <saida.mp4>
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cap = path.resolve(process.argv[2] || path.join(ROOT, 'gravacao', '_captura'));
const saida = path.resolve(process.argv[3] || path.join(ROOT, 'gravacao', 'fibra-pai-natal-vertical.mp4'));
const D = JSON.parse(fs.readFileSync(path.join(cap, 'captura.json'), 'utf8'));
const tmp = path.join(cap, 'tmp'); fs.mkdirSync(tmp, { recursive: true });
const run = (cmd, args, opt = {}) => {
  const r = spawnSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 1 << 28, ...opt });
  if (r.status !== 0) { console.error(cmd, args.join(' ').slice(0, 400), '\n', (r.stderr || '').slice(-2500)); process.exit(1); }
  return r;
};

// ------------------------------------------------------------------ relógio
const f0 = D.frames[0];
const rel = ms => ms / 1000 - f0;                            // epoch ms -> segundos desde o 1º fotograma
const marcos = D.marcos.map(m => ({ k: m.k, t: rel(m.t) }));
const M = (k, n = 0) => { const a = marcos.filter(m => m.k === k); if (!a[n]) throw new Error('falta marco ' + k); return a[n].t; };
const Mq = k => { const a = marcos.find(m => m.k === k); return a ? a.t : null; };
const voz = D.voz.map(e => ({ ...e, s: rel(D.origin + e.t) }));
const falaTempo = id => { const e = voz.find(v => v.ev === 'playing' && v.id === id); return e ? e.s : null; };

// ------------------------------------------------------------------ fonte a 60 fps constante
const fonte = path.join(tmp, 'fonte60.mp4');
if (!fs.existsSync(fonte) || process.env.REFAZER) {
  const lista = path.join(tmp, 'lista.txt'); const L = [];
  D.frames.forEach((t, i) => { L.push(`file '${path.join(cap, 'frames', 'f' + String(i).padStart(6, '0') + '.jpg').replace(/\\/g, '/')}'`); L.push(`duration ${((D.frames[i + 1] ?? t + 0.05) - t).toFixed(5)}`); });
  fs.writeFileSync(lista, L.join('\n'));
  console.log('a gerar fonte constante…');
  run('ffmpeg', ['-y', '-hide_banner', '-f', 'concat', '-safe', '0', '-i', lista, '-vf', 'fps=60,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', fonte]);
}

const durMp3 = id => parseFloat(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(ROOT, 'audio', 'voz', id + '.mp3')]).stdout);
// ------------------------------------------------------------------ plano de edição (segundos da fonte, velocidade)
const ZOOM = { // recortes (px do jogo 960x540) mostrados no painel de baixo; proporção 1080:490
  title: { x: 210, y: 212, w: 540, h: 245 },
  intro: { x: 80, y: 40, w: 830, h: 377 },
  game: { x: 120, y: 285, w: 441, h: 200 },
  fin: { x: 260, y: 262, w: 441, h: 200 },
  pdo: { x: 95, y: 130, w: 770, h: 349 },
  end: { x: 425, y: 150, w: 520, h: 236 }
};
const V = Number(process.env.V_RAPIDO || 5);        // velocidade dos troços de caminhada
const plano = [];
const seg = (a, b, speed, scene) => { if (b - a > 0.05) plano.push({ a, b, speed, scene }); };
const voiceEnd = id => { const i = voz.findIndex(v => v.ev === 'playing' && v.id === id); if (i < 0) return null; const j = voz.findIndex((v, k) => k > i && ['ended', 'stop'].includes(v.ev)); return voz[j]?.s ?? null; };

const tTitleEnd = falaTempo('titulo_abertura') + durMp3('titulo_abertura') + 0.4;
const tIntro = falaTempo('intro_1') - 0.35;
seg(Math.max(0, falaTempo('titulo_abertura') - 0.12), Math.min(tTitleEnd, tIntro - 0.05), 1, 'title');
seg(tIntro, falaTempo('intro_1') + durMp3('intro_1') + 0.25, 1, 'intro');
const g0 = M('cena:Game:0:0'), roe = M('roe'), p1 = M('poste-1'), pdoAbrir = M('pdo-abrir');
const pdoInicio = M('pdo-inicio'), posPdo = M('cena:Game:3:5'), router = M('router'), fimJogo = M('cena:Game:4:5'), tEnd = M('cena:End:4:5');
seg(g0 + 0.3, roe - 0.7, V * 0.8, 'game');
seg(roe - 0.7, roe + 4.0, 1, 'game');
seg(roe + 4.0, p1 - 0.2, 2.5, 'game');
seg(p1 - 0.2, p1 + 3.4, 1, 'game');
// troço longo de caminhada: rápido, com uma janela normal na rena (se existir)
const rena = falaTempo('renas');
let cur = p1 + 3.4;
if (rena && process.env.SEM_RENA !== '1') { seg(cur, rena - 1.2, V, 'game'); seg(rena - 1.2, rena + 2.6, 1, 'game'); cur = rena + 2.6; }
seg(cur, pdoAbrir - 0.4, V, 'game');
seg(pdoAbrir - 0.4, posPdo - 0.3, Number(process.env.V_PDO || 3), 'pdo');
seg(posPdo - 0.3, posPdo + 4.4, 1, 'game');
seg(posPdo + 4.4, router - 0.5, V * 0.8, 'game');
seg(router - 0.5, tEnd - 0.5, Number(process.env.V_FINAL || 2.0), 'fin');
const tEndDur = Number(process.env.T_END || 5.2), tCard = Number(process.env.T_CARD || 2.6);
seg(tEnd - 0.2, tEnd + tEndDur + tCard, 1, 'end');

// mapa fonte -> saída
let acc = 0; for (const s of plano) { s.o = acc; s.d = (s.b - s.a) / s.speed; acc += s.d; }
const TOTAL = acc;
const src2out = t => { for (const s of plano) if (t >= s.a && t < s.b) return s.o + (t - s.a) / s.speed; return null; };
const segDe = t => plano.find(s => t >= s.a && t < s.b);
const T_CARD = TOTAL - tCard;
console.log('segmentos:', plano.map(s => `${s.scene}[${s.a.toFixed(1)}-${s.b.toFixed(1)}]x${s.speed}→${s.d.toFixed(1)}s`).join(' | '));
console.log('duração total prevista', TOTAL.toFixed(1), 's; cartão final a partir de', T_CARD.toFixed(1));

// ------------------------------------------------------------------ áudio
const sfxWav = path.join(tmp, 'sfx.wav');
// A gravação do WebAudio em modo headless não fica alinhada com o relógio (80 s para 110 s de captura): só entra com SFX=1.
const temSfx = process.env.SFX === '1' && fs.existsSync(path.join(cap, 'sfx.webm')) && D.sfxT0;
if (temSfx) run('ffmpeg', ['-y', '-hide_banner', '-i', path.join(cap, 'sfx.webm'), '-ar', '48000', '-ac', '2', sfxWav]);
const sfxRel = temSfx ? rel(D.sfxT0) : 0;                 // instante da fonte a que corresponde o 0 do áudio sfx
// falas colocadas nos instantes reais do Voz.log (apenas as que começam numa janela a velocidade normal)
const falas = [];
voz.forEach((e, i) => {
  if (e.ev !== 'playing') return;
  const sg = segDe(e.s); if (!sg || sg.speed !== 1 || e.s > sg.b - 0.4) return;
  const j = voz.findIndex((v, k) => k > i && ['ended', 'stop', 'playing', 'error'].includes(v.ev));
  const real = j >= 0 ? Math.min(durMp3(e.id), voz[j].s - e.s) : durMp3(e.id);
  falas.push({ id: e.id, o: src2out(e.s), d: real });
});
falas.sort((a, b) => a.o - b.o);
falas.forEach((f, i) => { const n = falas[i + 1]; if (n && f.o + f.d > n.o) f.d = Math.max(0.3, n.o - f.o - 0.03); if (f.o + f.d > TOTAL) f.d = TOTAL - f.o; });
console.log('falas:', falas.map(f => `${f.id}@${f.o.toFixed(2)}+${f.d.toFixed(2)}`).join(' '));

const aIn = []; const aF = []; let ai = 0;
if (temSfx) aIn.push('-i', sfxWav); ai = temSfx ? 1 : 0;
if (temSfx) {
  const nSfx = plano.filter(q => q.speed === 1).length; const partes = [];
  aF.push(`[0:a]asplit=${nSfx}${plano.map((q, i) => q.speed === 1 ? `[sa${i}]` : '').join('')}`);
  plano.forEach((q, i) => {
    if (q.speed === 1) aF.push(`[sa${i}]atrim=start=${Math.max(0, q.a - sfxRel).toFixed(4)}:end=${(q.b - sfxRel).toFixed(4)},asetpts=PTS-STARTPTS,aresample=48000,apad=whole_dur=${q.d.toFixed(4)},atrim=0:${q.d.toFixed(4)}[sx${i}]`);
    else aF.push(`anullsrc=r=48000:cl=stereo,atrim=0:${q.d.toFixed(4)}[sx${i}]`);
    partes.push(`[sx${i}]`);
  });
  aF.push(`${partes.join('')}concat=n=${plano.length}:v=0:a=1,volume=${process.env.VOL_SFX || 0.8}[sfx]`);
} else aF.push(`anullsrc=r=48000:cl=stereo,atrim=0:${TOTAL.toFixed(3)}[sfx]`);
const mix = ['[sfx]'];
falas.forEach((f, i) => {
  aIn.push('-i', path.join(ROOT, 'audio', 'voz', f.id + '.mp3'));
  const k = ai + i;
  aF.push(`[${k}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${f.d.toFixed(3)},afade=t=out:st=${Math.max(0, f.d - 0.08).toFixed(3)}:d=0.08,adelay=${Math.round(f.o * 1000)}|${Math.round(f.o * 1000)},volume=${process.env.VOL_VOZ || 1.0}[v${i}]`);
  mix.push(`[v${i}]`);
});
aF.push(`${mix.join('')}amix=inputs=${mix.length}:normalize=0:duration=longest,apad=whole_dur=${TOTAL.toFixed(3)},atrim=0:${TOTAL.toFixed(3)},afade=t=in:d=0.15,afade=t=out:st=${(TOTAL - 0.5).toFixed(3)}:d=0.5,loudnorm=I=-16:TP=-1.5:LRA=11,alimiter=limit=0.9[aout]`);
const audioWav = path.join(tmp, 'audio.wav');
// o áudio usa o ficheiro sfx como entrada 0 (ou nenhuma, se não existir)
run('ffmpeg', ['-y', '-hide_banner', ...aIn, '-filter_complex', aF.join(';'), '-map', '[aout]', '-ar', '48000', '-ac', '2', audioWav]);

// ------------------------------------------------------------------ vídeo
const font = 'C\\:/Windows/Fonts/segoeuib.ttf';
const txt = (nome, s) => { const p = path.join(tmp, nome); fs.writeFileSync(p, s, 'utf8'); return p.replace(/\\/g, '/').replace(':', '\\:'); };
const tTit1 = txt('t1.txt', 'Fibra ótica na casa'), tTit2 = txt('t2.txt', 'do Pai Natal!'), tCta = txt('cta.txt', 'Joga e entra no ranking!');
const tCta1 = txt('cta1.txt', 'Joga e entra'), tCta2 = txt('cta2.txt', 'no ranking!');
const logoPng = path.join(ROOT, 'tools', 'logo-claro.png');
if (!fs.existsSync(logoPng)) run('python', [path.join(ROOT, 'tools', 'extrair-logo.py'), ROOT]);

// fundo único (gradiente) usado em todo o vídeo e no cartão final: mesmo tom em todo o lado, sem zona vazia a azul liso
const bgPng = path.join(tmp, 'fundo.png');
run('ffmpeg', ['-y', '-hide_banner', '-f', 'lavfi', '-i', 'gradients=s=1080x1920:c0=0x01112B:c1=0x08466B:x0=540:y0=1330:x1=540:y1=1920:d=1:speed=0', '-frames:v', '1', bgPng]);
const tTitleSeg = plano[0].scene === 'title' ? plano[0].o + plano[0].d : 0; // enquanto o Título do jogo está visível o cabeçalho não repete o logótipo
const vF = [];
vF.push(`[3:v]split=${plano.length + 1}${plano.map((_, i) => `[bg${i}]`).join('')}[bgc]`);
vF.push(`[0:v]split=${plano.length}${plano.map((_, i) => `[src${i}]`).join('')}`);
plano.forEach((s, i) => {
  const z = ZOOM[s.scene];
  vF.push(`[src${i}]trim=start=${s.a.toFixed(4)}:end=${s.b.toFixed(4)},setpts=(PTS-STARTPTS)/${s.speed},fps=30,split=2[va${i}][vb${i}]`);
  vF.push(`[va${i}]scale=1080:608:flags=lanczos[pd${i}]`);
  vF.push(`[vb${i}]crop=${z.w * 2}:${z.h * 2}:${z.x * 2}:${z.y * 2},scale=1080:490:flags=lanczos[zm${i}]`);
  vF.push(`[bg${i}][pd${i}]overlay=0:480:shortest=1[bp${i}]`);
  vF.push(`[bp${i}][zm${i}]overlay=0:1097:shortest=1[sg${i}]`);
});
vF.push(`${plano.map((_, i) => `[sg${i}]`).join('')}concat=n=${plano.length}:v=1:a=0[vc]`);
const tc = T_CARD.toFixed(3);
let ch = 'vc';
const add = (f, out) => { vF.push(`[${ch}]${f}[${out}]`); ch = out; };
// barras teal entre painéis
add(`drawbox=x=0:y=474:w=1080:h=6:color=0x028BA6:t=fill,drawbox=x=0:y=1088:w=1080:h=9:color=0x028BA6:t=fill,drawbox=x=0:y=1587:w=1080:h=6:color=0x028BA6:t=fill`, 'c1');
// cabeçalho: logótipo + título (e, no fim, a chamada)
vF.push(`[1:v]split=2[l1][l2]`);
vF.push(`[l1]scale=520:-1:flags=lanczos,format=rgba[lg]`);
vF.push(`[l2]scale=860:-1:flags=lanczos,format=rgba[lgb]`);
vF.push(`[${ch}][lg]overlay=x=(W-w)/2:y=158:enable='between(t,${tTitleSeg.toFixed(3)},${tc})'[c2]`); ch = 'c2';
const tt = (arq, y, en) => `drawtext=fontfile='${font}':textfile='${arq}':fontsize=70:fontcolor=white:borderw=7:bordercolor=0x028BA6:x=(w-text_w)/2:y=${y}:enable='${en}'`;
const enN = `between(t,${tTitleSeg.toFixed(3)},${tc})`, enT = `lt(t,${tTitleSeg.toFixed(3)})`;
add([tt(tTit1, 290, enN), tt(tTit2, 384, enN), tt(tTit1, 170, enT), tt(tTit2, 264, enT)].join(','), 'c3');
// cartão final (fecho)
vF.push(`[${ch}][bgc]overlay=0:0:shortest=1:enable='gte(t,${tc})'[c4]`); ch = 'c4';
vF.push(`[${ch}][lgb]overlay=x=(W-w)/2:y=560:enable='gte(t,${tc})'[c5]`); ch = 'c5';
add(`drawtext=fontfile='${font}':textfile='${tTit1}':fontsize=64:fontcolor=white:borderw=6:bordercolor=0x028BA6:x=(w-text_w)/2:y=790:enable='gte(t,${tc})',` +
    `drawtext=fontfile='${font}':textfile='${tTit2}':fontsize=64:fontcolor=white:borderw=6:bordercolor=0x028BA6:x=(w-text_w)/2:y=872:enable='gte(t,${tc})',` +
    `drawbox=x=90:y=1040:w=900:h=190:color=0x028BA6:t=fill:enable='gte(t,${tc})',` +
    `drawtext=fontfile='${font}':textfile='${tCta1}':fontsize=76:fontcolor=white:x=(w-text_w)/2:y=1062:enable='gte(t,${tc})',` +
    `drawtext=fontfile='${font}':textfile='${tCta2}':fontsize=76:fontcolor=white:x=(w-text_w)/2:y=1140:enable='gte(t,${tc})'`, 'c6');
// chamada durante o ecrã final do jogo (por baixo do cabeçalho não cabe, vai no lugar do título)
add(`scale=in_range=pc:out_range=tv,format=yuv420p`, 'vfinal');
fs.writeFileSync(path.join(tmp, 'filtro-video.txt'), vF.join(';\n'));
console.log('a compor vídeo…');
fs.mkdirSync(path.dirname(saida), { recursive: true });
run('ffmpeg', ['-y', '-hide_banner', '-i', fonte, '-loop', '1', '-framerate', '30', '-i', logoPng, '-i', audioWav, '-loop', '1', '-framerate', '30', '-i', bgPng,
  '-filter_complex', vF.join(';'), '-map', '[vfinal]', '-map', '2:a',
  '-t', TOTAL.toFixed(3), '-r', '30', '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-profile:v', 'high', '-level', '4.2', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', saida]);
console.log('pronto:', saida);
fs.writeFileSync(path.join(path.dirname(saida), 'montagem.json'), JSON.stringify({ total: TOTAL, plano, falas, sfx: !!temSfx }, null, 1));
