// Atacante de flood em processo à parte (para não contaminar as medições do teste): N ligações a abrir/fechar sem parar, a enviar lixo/pings.
//   node caos-flood.mjs <porta> <segundos> <ligações> <msgsPorLigação>
import WebSocket from 'ws';
import { setTimeout as sleep } from 'node:timers/promises';
const [port, secs, conns, per] = process.argv.slice(2).map(Number);
let opened = 0, sent = 0, failed = 0; const end = Date.now() + secs * 1000;
await Promise.all(Array.from({ length: conns }, async () => {
  while (Date.now() < end) {
    try {
      const w = await new Promise((res, rej) => { const s = new WebSocket(`ws://127.0.0.1:${port}/ws`, { perMessageDeflate: false }); s.on('open', () => res(s)); s.on('error', rej); });
      opened++; w.on('error', () => {});
      for (let i = 0; i < per && Date.now() < end && w.readyState === 1; i++) { w.send('{"t":"ping","c":1}'); sent++; if (i % 20 === 19) await sleep(1); }
      try { w.terminate(); } catch (e) {}
    } catch (e) { failed++; await sleep(20); }
  }
}));
console.log(JSON.stringify({ ligacoesAbertas: opened, msgsEnviadas: sent, falhadas: failed, ligacoesPorS: Math.round(opened / secs), msgsPorS: Math.round(sent / secs) }));
