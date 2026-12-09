import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_DIR = path.resolve(here, '..');
export const ROOT = path.resolve(SERVER_DIR, '..');
export const SHOTS = path.join(ROOT, 'verificacao');
fs.mkdirSync(SHOTS, { recursive: true });

// arranca o servidor a sério (processo à parte) e espera que responda
// INTRO_S=0 por omissão: os testes antigos (e a carga) não esperam pelos 20 s da história; os testes do fluxo novo passam INTRO_S no `env`.
// Por omissão os testes arrancam o servidor com códigos de sala ALEATÓRIOS (FIXED_ROOM=off: é o modo que a maioria dos testes pressupõe); os testes da sala fixa passam FIXED_ROOM=DSTELECOM no `env`.
// Cada servidor de teste grava as salas (rooms.json) numa pasta temporária PRÓPRIA (a não ser que o teste passe DATA_DIR): assim um teste nunca
// "ressuscita" as salas de outro e a persistência do servidor não contamina as verificações.
export async function startServer(port, env = {}) {
  const logFile = path.join(here, 'servidor-' + port + '.log');
  const out = fs.openSync(logFile, 'w');
  const dataDir = env.DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'fibra-teste-' + port + '-'));
  const child = spawn(process.execPath, [path.join(SERVER_DIR, 'server.mjs')], { cwd: SERVER_DIR, env: Object.assign({}, process.env, { PORT: String(port), FIXED_ROOM: 'off', NODE_ENV: 'test', INTRO_S: '0' }, env, { DATA_DIR: dataDir }), stdio: ['ignore', out, out] });
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/healthz`); if (r.ok) return { child, logFile, dataDir, stop: () => { try { child.kill(); } catch (e) {} }, log: () => fs.readFileSync(logFile, 'utf8') }; } catch (e) {}
    await sleep(150);
  }
  throw new Error('o servidor não arrancou; ver ' + logFile);
}

// recolhe erros de consola, exceções, respostas >= 400 e pedidos falhados de uma página
export function watchPage(page, label, bag) {
  const add = (k, v) => { (bag[k] = bag[k] || []).push(label + ': ' + v); };
  page.on('console', m => { if (m.type() === 'error') add('console', m.text()); });
  page.on('pageerror', e => add('pageerror', String(e && e.message || e)));
  page.on('response', r => { if (r.status() >= 400) add('http', r.status() + ' ' + r.url()); });
  page.on('requestfailed', r => { const f = r.failure(); if (!/ERR_ABORTED/.test(f && f.errorText || '')) add('requestfailed', r.url() + ' ' + (f && f.errorText)); });
}

export const results = [];
export function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log((ok ? '  OK   ' : '  FALHA') + ' ' + name + (detail ? '  — ' + detail : ''));
  return !!ok;
}
export const fmt = ms => (ms / 1000).toFixed(1) + 's';
export { sleep };
