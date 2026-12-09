# Auditoria de compatibilidade no telemóvel — provas e como repetir

Tudo isto corre em **Chromium (Playwright 1.65) emulado**. O WebKit **não está instalado** no Playwright desta máquina
(só `chromium` e `chromium_headless_shell` em `%LOCALAPPDATA%\ms-playwright`), por isso **nada aqui prova o comportamento do Safari/iOS**:
as provas dizem "o código faz X" ou "se o iOS fizer Y (regra documentada), o jogo reage assim". O que exige aparelho real está
no relatório (secção "O que NÃO dá para provar").

Os scripts estão em `server\test\` (para encontrarem o `playwright` e o `ws`); os resultados e capturas ficam aqui.

| Script (`server\test\`) | O que mede | Resultado aqui |
|---|---|---|
| `compat-rede.mjs` | bytes de cada ficheiro, gzip/brotli, cabeçalhos de cache, ETag/304, Range | `rede-medicao.json` |
| `compat-ios.mjs` | aviso "Roda o telemóvel" sem Fullscreen/orientation.lock, áudio (instrumentação + regra iOS simulada), multitoque e touchcancel, relógio de jogo com o ciclo parado, localStorage bloqueado, safe-area/notch, Wake Lock em http:// | `compat-ios-resultado.json`, `compat-t*.png` |
| `compat-ws.mjs` | ecrã apagado no lobby (>45 s e <45 s), ligação "zombie" sem aviso (proxy TCP entre página e servidor) | `compat-ws-resultado.json`, `compat-ws-*.png` |
| `compat-fps.mjs` | tempo até ao título (rede+CPU), FPS por cena com CPU 1x/4x/6x, WebGL vs Canvas, custo da aurora, texturas | `compat-fps-resultado.json` |
| `compat-vel.mjs` | velocidade do jogador com FPS baixo (justiça do ranking) | `compat-vel-resultado.json` |
| `compat-splash.mjs` | o que se vê enquanto o Phaser descarrega (rede lenta) | `compat-splash-*.png/json` |
| `compat-auth.mjs` | cookie de sessão, limites do login por IP (20 códigos/h, 40 verificações/h) | `compat-auth-resultado.json` |

Repetir (na pasta `server\test`): `node compat-rede.mjs`, `node compat-ios.mjs [--only=T3,T4]`, `node compat-ws.mjs [--only=S1]`,
`node compat-fps.mjs [--only=carga,fps,aurora,texturas]`, `node compat-vel.mjs`, `node compat-splash.mjs`, `node compat-auth.mjs`.
Cada um arranca o seu próprio servidor numa porta livre (3951–3959) e não altera o jogo nem o servidor.
