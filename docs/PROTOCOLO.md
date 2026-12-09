# Protocolo WebSocket e rotas HTTP

Referência do que o servidor (`server/server.mjs`, `server/auth.mjs`) fala com o telemóvel (`index.html`) e com o ecrã principal (`host.html`). Visão geral em [`ARQUITETURA.md`](ARQUITETURA.md).

## Ligação

- Endpoint: `/ws` (`ws://` em rede local, `wss://` atrás de HTTPS). Mensagens de texto em **JSON**; cada uma tem um campo `t` (tipo).
- O servidor só aceita o *upgrade* se o `Origin` for o da própria página (ou o do `PUBLIC_URL`). Tamanho máximo de mensagem: **8 KB**; limite de **60 mensagens/s por ligação** (acima disso a ligação é fechada com `1008`).
- Uma ligação tem de fazer `join` (telemóvel) ou `host:create` (ecrã principal) em `JOIN_TIMEOUT_S` (10 s) e antes disso só pode enviar ~20 mensagens; senão é fechada (`1008`).
- Batimento: o servidor faz ping WebSocket de `WS_PING_S` em `WS_PING_S` (15 s) e termina quem não responde; o telemóvel envia ainda `ping` aplicacional a cada ~4 s e deteta uma ligação morta em ≤ 10 s sem nada recebido.
- Com `AUTH_ENABLED=1` o cookie de sessão é verificado no *upgrade*; sem sessão válida o `join` devolve `error/auth`.

## Telemóvel → servidor

| `t` | Campos | Efeito |
|---|---|---|
| `ping` | `c` (contador) | Resposta `pong` com o relógio do servidor (o telemóvel mede a latência e corrige o relógio). |
| `join` | `room`, `name`, `pid?` | Entra na sala (`room` é normalizado: sem maiúsculas, acentos, espaços nem hífenes — `dstelecom`, `DS-Telecom` e `DSTELECOM` são a mesma sala). Com `pid` válido é uma **reconexão** do mesmo jogador. |
| `p` | `st`, `pl`, `pdo`, `x`, `dh`, `rem` | Progresso (4 Hz): etapa, postes fixados, PDO, posição, renas atingidas, metros de cabo. O servidor limita `x` à posição permitida pela etapa (não vale passar um poste sem o fixar). Só conta com a corrida em curso. |
| `finish` | `timeMs`, `dh`, `rem` | Resultado final. O servidor valida (ver abaixo) e recalcula a pontuação. |

### Validação do `finish`

1. `timeMs ≥ MIN_FINISH_S` (35 s) — senão `finish:reject` `too_fast`.
2. `timeMs ≤` tempo decorrido no servidor `+ 3 s` — senão `clock` (ou `not_racing` depois do fim).
3. O servidor tem de ter visto o jogador na etapa final, junto à casa (a menos que tenha estado desligado durante a ronda) — senão `not_done`.
4. A pontuação é `calcScore(timeMs, dh, rem)`: `5000 − 10·s − 150·renas + 25·metros` (mínimo 0).
5. Depois do fim da ronda ainda se aceita o resultado de quem **estava desligado nesse instante** durante `FINISH_GRACE_S` (120 s), desde que o tempo seja anterior ao fim.

## Servidor → telemóvel

| `t` | Quando | Campos principais |
|---|---|---|
| `joined` | Resposta ao `join` | `pid` (id **secreto** de sessão), `pub` (id público), mais o estado: `room`, `phase`, `round`, `startAt`, `late`, `me`, `players`, `names` (lobby), `pos` (corrida), `results` (fim). |
| `state` | Estado completo | Igual ao anterior, sem `pid`/`pub`. |
| `roster` | Lobby (≤ 2×/s) | `n`, `names[0..40]`. |
| `countdown` | Início da ronda | `startAt` (instante absoluto do servidor), `round`, `introMs` (história nos telemóveis, `INTRO_S`), `cdMs` (contagem). A história corre de `startAt − cdMs − introMs` a `startAt − cdMs`; a contagem nos últimos `cdMs`. `state`/`h:state` também levam `introMs` e `cdMs`. |
| `phase` | Passagem a corrida | `phase: 'racing'`. |
| `me` | Durante a corrida | `pos`, `of`, `done`, `prog` (só quando muda). |
| `finish:ack` | `finish` aceite | `place`, `of`, `score`, `timeMs`, `dh`, `rem`, `parts` (tempo/renas/cabo). |
| `finish:reject` | `finish` recusado | `reason`: `too_fast`, `clock`, `not_done`, `not_racing`. |
| `results` | Fim da ronda (e refeito se chegar resultado tardio) | `round`, `reason`, `ranking[]` (`id`, `name`, `color`, `finished`, `pos`, `arrival`, `score`, `timeMs`, `deerHits`, `rem`, `prog`). |
| `newround` | Nova ronda | `round`. |
| `pong` | Resposta a `ping` | `c`, `s` (relógio do servidor). |
| `error` | Problemas | `code`, `msg` — ver tabela de códigos. |

`reason` do `results`: `todos-terminaram`, `tempo-limite`, `anfitriao`, `todos-desligados`.

## Anfitrião (ecrã principal) → servidor

| `t` | Campos | Efeito |
|---|---|---|
| `host:create` | `room?`, `key?`, `token?`, `fresh?` | Cria/assume a sala. Com sala fixa: quem tem a **chave** da sala ou o **`HOST_TOKEN`** assume `DSTELECOM`; ninguém de fora cria nem sequestra. `fresh: true` (só com token) limpa as sobras de um ensaio (jogadores desligados) sem tocar em quem está ligado nem numa corrida em curso. |
| `host:start` | — | Começa a ronda (só no lobby; precisa de jogadores). |
| `host:end` | — | Encerra a corrida. |
| `host:newround` | — | Volta ao lobby para nova ronda. |
| `host:kick` | `id` (id público) | Remove um jogador. |

## Servidor → anfitrião

| `t` | Campos principais |
|---|---|
| `h:ready` | `room`, `key`, `joinUrl`, `qr` (`/qr/<sala>.svg`), `base`, `lan`, `max`, `countdownMs`, `introMs`, `fixed`. |
| `h:state` | `room`, `phase`, `round`, `startAt`, `limitAt`, `max`, `players[]` (`id`, `name`, `color`, `x`, `prog`, `st`, `pl`, `pdo`, `dh`, `rem`, `fin`, `place`, `score`, `timeMs`, `conn`, `late`, `pos`), `total`, `finished`, e `ranking`/`reason` no fim. Enviado a ≤ 4 Hz (1 Hz no fim) e só se o anterior já foi despachado. |

O ranking e o ecrã principal só mostram ids **públicos**; o `pid` secreto nunca sai do telemóvel a que pertence.

## Fases da sala

`lobby` → `countdown` (`INTRO_S` s de história + 5 s de contagem) → `racing` → `ended` → (`host:newround`) → `lobby` …

## Códigos de `error`

| `code` | Significado |
|---|---|
| `no_room` | Sala não encontrada (o telemóvel com sessão guardada tenta durante ~60 s antes de desistir, para sobreviver a um reinício). |
| `auth` | Login obrigatório (`AUTH_ENABLED=1`). |
| `full` | Sala cheia (`MAX_PLAYERS`). No lobby, um jogador desligado é sacrificado antes de recusar uma pessoa real. |
| `host_token` | Falta o `HOST_TOKEN`/a chave para assumir a sala. |
| `rooms_full` | Limite de salas (`MAX_ROOMS`, só sem sala fixa). |
| `already_host` | A ligação já tem uma sala. |
| `no_host` | Comando de anfitrião sem sala. |
| `no_players` | `host:start` sem jogadores. |
| `kicked` | Foste removido pelo anfitrião. |

## Códigos de fecho

| Código | Quando |
|---|---|
| `1008` | Política: sem `join` a tempo, demasiadas mensagens. |
| `1001` | Servidor a terminar (grava as salas antes). |
| `4000` | **Substituída**: outra ligação (outro separador/ecrã) assumiu o mesmo jogador ou a mesma sala. O cliente não tenta recuperar (evita guerras de substituição). |
| `4001` | Removido pelo anfitrião. |

## Rotas HTTP

| Rota | Descrição |
|---|---|
| `GET /` , `/index.html` | O jogo. |
| `GET /host`, `/host.html` | Ecrã principal. |
| `GET /?sala=DSTELECOM`, `/DSTELECOM` | Entrada dos jogadores (a segunda redireciona para a primeira). |
| `GET /vendor/phaser.min.js` | Phaser local (cache imutável; o HTML pede-o com `?v=<hash>`). |
| `GET /audio/voz/<id>.mp3` | Narração (com `Range`, cache de 1 dia). |
| `GET /qr/<sala>.svg` | QR code do link dos jogadores. |
| `GET /healthz` | `{"ok":true,"rooms":N,"up":segundos}` (healthcheck do Docker). |
| `GET /api/info` | Endereço base e IP local. |
| `GET /api/stats` | Só com `STATS=1` (testes de carga): CPU, memória, contadores de mensagens. |
| `GET /api/auth/config` | `{"enabled":false}` ou configuração pública do login. |
| `GET /api/auth/me` | Sessão atual. |
| `POST /api/auth/request` | Envia o código de 6 dígitos para o email `@dstelecom.pt`. |
| `POST /api/auth/verify` | Verifica o código e abre a sessão (cookie `HttpOnly`, `SameSite=Lax`). |
| `POST /api/auth/name`, `/api/auth/logout` | Muda o nome / termina a sessão. |
| `GET /api/ranking` | Ranking geral persistente (só nomes, nunca emails). |
| `POST /api/run/start`, `/api/run/finish` | Corrida individual com login: o servidor regista o início e, no fim, confere o tempo e recalcula a pontuação. |

Os pedidos `POST` do login só aceitam JSON da própria origem (proteção CSRF).
