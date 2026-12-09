# Testes

Todos os testes estão em `server/test/`. Arrancam o **servidor real** (`server/server.mjs`) como processo à parte, numa porta própria e com um `DATA_DIR` temporário, e usam **browsers reais** (Playwright + Chromium, emulação de iPhone/Pixel) ou jogadores simulados por WebSocket com o protocolo e a lógica de reconexão copiados do `index.html`. Não há testes unitários isolados nem *framework* de testes: cada ficheiro é um script que imprime `OK` / `FALHA` por verificação. Os `e2e-*` e `correcoes-*` terminam com código ≠ 0 se alguma verificação falhar; `caos-evento.mjs` e `carga-100.mjs` terminam sempre com 0 e escrevem os resultados em `verificacao/*.json` (as conclusões estão nos relatórios `.md`).

## Preparação

```bash
cd server && npm install          # dependências do servidor (ws, qrcode, nodemailer)
cd test && npm install            # playwright, jsqr, pngjs
npx playwright install chromium   # browser usado pelos testes de cliente
```

- Node ≥ 18. Os testes de caos e carga simulam 250 ligações: em Windows/Linux o limite de descritores por omissão chega; no Linux, `ulimit -n 4096` por segurança.
- Os testes **escrevem** capturas, JSON e logs para `verificacao/` (e `server/test/servidor-<porta>.log`). Essas saídas estão no `.gitignore`; só os relatórios `.md` ficam no repositório.
- Cada teste usa as suas portas (3200-3999); não corras dois ao mesmo tempo na mesma porta. Os `e2e-*` aceitam `E2E_PORT=<porta>`.
- Por omissão os testes arrancam o servidor com `FIXED_ROOM=off` (códigos aleatórios); os que testam a sala fixa passam `FIXED_ROOM=DSTELECOM` e um `HOST_TOKEN` próprio.

## Ponta a ponta (browsers reais)

| Comando | Prova |
|---|---|
| `node e2e-individual.mjs` (`--modo=ambos\|http\|file`) | Modo individual por `http` e por `file://`: fase inteira com teclado real, 0 erros de consola, 0 respostas 404, narração (`playing`), ranking local gravado. |
| `node e2e-toque.mjs` | Partida completa num iPhone SE emulado (paisagem) só com toques: nome, JOGAR, painéis, multitoque nos botões, PDO, ranking. |
| `node e2e-grupo.mjs` | Ecrã principal 1920×1080 + 5 telemóveis emulados: entram pelo URL **descodificado do QR**, sala fixa `DSTELECOM` com `HOST_TOKEN`, um intruso sem token é recusado, 2 rondas, quedas de ligação, um jogador que não termina, servidor **morto e reiniciado** entre rondas (sala, chave e ranking sobrevivem). Fluxo v2: **história sincronizada** (INTRO_S = 20 s) antes da contagem, salto e reload a meio da história, **cena final antes do ranking** e narração nos telemóveis. |
| `node grupo-v2-shots.mjs` | Capturas e verificações do fluxo de grupo v2 em telemóvel paisagem 844×390 e iPhone SE 568×320 (`verificacaogrupo-v2`): lobby legível, história, contagem, cena final, ranking; o resultado é confirmado antes da cena final e o ranking que chega durante ela só aparece depois. |
| `node e2e-auth.mjs` | Login com `AUTH_ENABLED=1`: `@dstelecom.pt` aceite, outros domínios recusados, sessão válida no WebSocket, ranking persistente (individual e grupo) que sobrevive a um reinício. O código é lido do log com `AUTH_DEV_LOG=1`; nunca se usa SMTP real. |

## Correções do evento

| Comando | Prova |
|---|---|
| `node correcoes-servidor.mjs` | Lotação de 300 e fantasmas, ecrã bloqueado no lobby, persistência e `kill -9`, janela de graça, batota no `finish`, id público vs `pid`, limite de salas e `HOST_TOKEN`, sockets sem `join`, emoji, descritores, compressão/cache, batimento, **sala fixa DSTELECOM** (falha rápida em produção sem token). |
| `node correcoes-auth.mjs` | Cookie malformado não derruba o servidor, 200 pessoas atrás do mesmo IP, limites configuráveis, `X-Forwarded-For` forjado, SMTP lento/morto, reenvio com o mesmo código, `auth.json` ilegível não é sobrescrito sem cópia. |
| `node correcoes-cliente.mjs` | Rotação no iPhone/Pixel, desbloqueio de áudio iOS (antes/depois), Wake Lock, ligação «zombie», reconexão ao voltar ao primeiro plano, `no_room` durante ~60 s, código 4000 sem guerra de substituições, ecrã principal com 300 fichas, paginação do ranking, aviso de `PUBLIC_URL` privado, sala fixa (`#t=TOKEN`, recuperação, `nova=1`). |

## Caos e carga (250 jogadores)

```bash
cd server/test
node caos-evento.mjs --scen 1,2,3,4,5,7 --port 3400 --tag A      # cenários 1-5 e 7
node caos-evento.mjs --scen 6 --port 3402 --soak 30 --tag soak   # 2 corridas + 30 min de sala aberta
node caos-evento.mjs --scen 8 --port 3400 --tag movel            # 4G/5G simulado
node carga-100.mjs --n 100 --phones 4 --film                     # 100 jogadores (precisa de ffmpeg para o vídeo)
node carga-100.mjs --n 200 --phones 3 --tag 200                  # 200 jogadores, sem filmar
```

`caos-evento.mjs` (opções: `--n` jogadores, `--port`, `--tag`, `--scen`, `--soak` minutos, `--random` para códigos de sala aleatórios) corre o servidor **como no evento** (sala fixa + `HOST_TOKEN`):

| Cenário | O que simula |
|---|---|
| 1 | 250 entram em ~60 s e fazem a corrida completa. Verifica pontuações, ranking ordenado e que os 250 telemóveis recebem o mesmo ranking que o ecrã principal. |
| 2 / 2b / 2c | 20 % caem 30-60 s a meio e voltam (também depois de 45 s e depois do fim da ronda, dentro da janela de graça). |
| 3 | Clientes lentos que não leem a ligação. |
| 4 | O ecrã principal cai e volta (também com dois separadores e sem a chave). |
| 5 | `kill -9` do servidor a meio da corrida: recuperação dos 250. |
| 6 | Duas corridas seguidas (`newround`) e *soak* de 30 min com 250 ociosos. |
| 7 | Abuso: flood, mensagens inválidas, batota no `finish`, roubo de sessão, tentativas de assumir a sala sem token. |
| 8 | Internet móvel 4G/5G: 150-400 ms de ida e volta, jitter ±30 %, 2 % de perdas, 10 % a trocar de antena, 10 % «sem rede sem saber», todos atrás do mesmo IP. |

`caos-flood.mjs` é o atacante de flood (processo à parte). `carga-100.mjs` mede CPU/memória/mensagens/latência no servidor (com `STATS=1`) e FPS/atraso nos clientes, com o `host.html` real em 1080p e telemóveis emulados por toque.

## Auditorias de compatibilidade e responsividade

`compat-ios.mjs`, `compat-ws.mjs`, `compat-rede.mjs`, `compat-fps.mjs`, `compat-vel.mjs`, `compat-splash.mjs`, `compat-auth.mjs`, `resp-shots.mjs` e `resp-v2.mjs`. Cada auditoria diz no resultado o que prova e o que **não** prova (Chromium emulado ≠ iPhone real; o multiplicador de CPU não equivale a um modelo concreto de telemóvel). `pilot.mjs` e `lib.mjs` são ajudas partilhadas (piloto automático que joga só com entradas reais; arranque do servidor, `check`, `watchPage`).

## Resultados de referência

Últimas execuções completas (máquina de desenvolvimento, após as correções do evento; detalhe em [`verificacao/correcoes-evento-relatorio.md`](../verificacao/correcoes-evento-relatorio.md)):

| Suite | Verificações |
|---|---|
| `e2e-auth` | 53/53 |
| `correcoes-servidor` | 94/94 |
| `correcoes-auth` | 19/19 |
| `correcoes-cliente` | 54/54 |
| `e2e-individual` | 14/14 |
| `e2e-toque` | 9/9 |
| `e2e-grupo` | 72/72 |
| `grupo-v2-shots` | 20/20 |
| `caos-evento` (250 jogadores) | 10/10 cenários (1, 2, 2b, 2c, 3, 4, 5, 6, 7, 8) |

Números de capacidade (250 jogadores ≈ 8 % de 1 núcleo, ≈ 82 MB, p99 do servidor ≈ 27 ms, 4G/5G simulado sem resultados perdidos) em [`README.md`](../README.md#capacidade-e-resultados-de-testes).

## O que os testes automáticos NÃO provam

Operadoras 4G/5G reais (NAT agressivo, *captive portals* que bloqueiam WebSocket), iPhone/Android reais (áudio, rotação, Wake Lock), nginx/Docker/Cloudflare reais, entrega real de email por SMTP. Isto só se prova no **ensaio com ≥ 30 telemóveis reais**, descrito em [`DEPLOY.md`](../DEPLOY.md) §5b e [`PLANO-EVENTO.md`](../PLANO-EVENTO.md) §4.
