# Fibra ótica na casa do Pai Natal 🎄

Jogo de Natal da **DS Telecom**: o técnico da dstelecom tem de levar fibra ótica até à casa do Pai Natal — ligar a ROE, subir aos postes e fixar o cabo, instalar o PDO e puxar o cabo até à porta, sem deixar as renas cortarem a linha nem ficar sem bobina. Há **narração em pt-PT** (vozes geradas por TTS) e um **ranking** de pontuação.

Funciona de duas maneiras:

| Modo | O que é | O que precisa |
|---|---|---|
| **Individual** | Uma pessoa joga sozinha no browser, com ranking local. | Só abrir `index.html` (duplo clique) ou o servidor. Sem instalação. |
| **Em grupo (corrida)** | Um **ecrã principal** (TV/projetor) mostra todos os jogadores; cada pessoa joga a fase **no seu telemóvel**, entra por **QR code** na sala fixa **`DSTELECOM`** e no fim há ranking. Pensado para ~200-250 pessoas na mesma sala, pelos dados móveis (4G/5G). | O servidor Node deste repositório (`server/`). |

> **Estado:** pronto para o evento; as provas automáticas estão nos relatórios de `verificacao/` (resumo [mais abaixo](#capacidade-e-resultados-de-testes)). O que **só** se prova com telemóveis reais por 4G/5G continua marcado como «por provar no ensaio» em [`PLANO-EVENTO.md`](PLANO-EVENTO.md).

---

## Índice

1. [Como jogar](#como-jogar)
2. [Arquitetura](#arquitetura)
3. [Correr localmente](#correr-localmente)
4. [Variáveis de ambiente](#variáveis-de-ambiente)
5. [Testes](#testes)
6. [Capacidade e resultados de testes](#capacidade-e-resultados-de-testes)
7. [Pôr online (VPS) e dia do evento](#pôr-online-vps-e-dia-do-evento)
8. [Estrutura do repositório](#estrutura-do-repositório)
9. [Segurança e o que não está neste repositório](#segurança-e-o-que-não-está-neste-repositório)
10. [Mais documentação](#mais-documentação)

---

## Como jogar

### Objetivo e pontuação

Numa só fase, o técnico:

1. liga a **ROE** (caixa de rede);
2. sobe a **cada poste** e fixa o cabo (não vale passar um poste sem o fixar);
3. liga o **PDO**;
4. puxa o cabo até à **casa do Pai Natal** e liga o Natal.

Pelo caminho há **renas** que se atravessam (perdes cabo), **rajadas de vento** nos postes e uma **bobina** de 100 m que se esgota (volta ao ponto de reabastecimento).

A pontuação é calculada assim (o servidor recalcula-a sempre; o telemóvel nunca escolhe os pontos):

```
pontos = 5000 − 10 × segundos − 150 × renas atingidas + 25 × metros de cabo que sobraram
```

Em empate no ranking de grupo desempata o tempo. Quem não termina fica no fim, ordenado pelo progresso.

### Controlos

| Dispositivo | Controlos |
|---|---|
| Teclado | `←` `→` andar · `↑` `↓` subir/descer postes · `Espaço` saltar · `E` ligar / fixar |
| Telemóvel | botões no ecrã (◀ ▶ andar, ▲ ▼ subir e descer, Saltar, E ligar/fixar), multitoque |

Em telemóvel o jogo pede **ecrã na horizontal**. **iPhone:** se não roda, desliga o cadeado de rotação no Centro de Controlo. **Android:** ativa a rotação automática.

### Modo individual

Abre `index.html` (por duplo clique, ou `http://localhost:3000/` com o servidor a correr), escreve o teu nome e joga. A narração toca por si. O ranking fica guardado no próprio browser (`localStorage`). Com o login ligado (ver abaixo), o servidor regista o início da corrida e, no fim, confere o tempo e recalcula a pontuação para o ranking persistente.

### Modo em grupo — sala fixa `DSTELECOM`

A sala do evento tem **nome fixo: `DSTELECOM`** (não é um código aleatório). Existe desde o arranque do servidor e nunca é apagada; sobrevive a reinícios.

**Anfitrião (quem tem a TV/projetor):**

1. Abre `https://O_TEU_DOMINIO/host#t=<HOST_TOKEN>` (localmente: `http://localhost:3000/host`, com `#t=…` se definiste `HOST_TOKEN`). Vês o QR code e o nome **DSTELECOM** em letras grandes.
2. Carrega em **Ativar som e narração** (o browser só deixa tocar áudio depois de um clique).
3. Quando estiverem todos na lista, carrega em **Começar corrida** (contagem de 5 s igual em todos os ecrãs).
4. A corrida acaba quando todos chegam, ao fim de 12 min, ou com **Encerrar corrida** (dois toques). Aparecem o pódio e o ranking completo. **Nova ronda** repete na mesma sala.

**Jogadores:** apontam a câmara ao QR (ou abrem `https://O_TEU_DOMINIO/?sala=DSTELECOM` — o atalho `/dstelecom` também serve, e maiúsculas/minúsculas são indiferentes), escrevem o nome e esperam o início. Quem entra a meio de uma corrida joga a ronda seguinte; quem perde a ligação, bloqueia o ecrã ou recarrega volta sozinho com o mesmo nome.

Guia completo para o anfitrião, com limites e problemas comuns: [`COMO-JOGAR-EM-GRUPO.md`](COMO-JOGAR-EM-GRUPO.md).

### Login por email (opcional, desligado por omissão)

Com `AUTH_ENABLED=1`, só entra quem tiver um email `@dstelecom.pt`: escreve o email, recebe um **código de 6 dígitos** (10 min), escreve-o e fica com sessão (cookie assinado, 30 dias). O ranking geral guarda o melhor resultado de cada conta e mostra só o nome, nunca o email. Detalhes e porquê este método: [`DEPLOY.md`](DEPLOY.md) §1 e §7.

---

## Arquitetura

```
 ┌──────────────┐   HTTPS + WebSocket (wss://…/ws)   ┌─────────────────────────────┐
 │  Telemóvel   │ ─────────────────────────────────► │  Servidor Node (server/)    │
 │  index.html  │   join · p (progresso) · finish    │  HTTP: jogo, QR, áudio, API │
 │  (Phaser)    │ ◄───────────────────────────────── │  WS: salas e corrida        │
 │  corre a     │   joined · countdown · me · results│  valida e calcula pontos    │
 │  fase toda   │                                    │  grava salas em rooms.json  │
 └──────────────┘                                    └──────────────▲──────────────┘
 ┌──────────────┐   host:create · host:start/end/…                  │
 │ Ecrã principal│ ────────────────────────────────────────────────┘
 │  host.html   │ ◄──── h:ready · h:state (4 Hz) · QR em /qr/<sala>.svg
 │ (TV/projetor)│
 └──────────────┘
```

- **Telemóvel (`index.html`)**: o jogo inteiro (Phaser, ~185 KB de HTML + `server/vendor/phaser.min.js`). A física e o percurso correm **no telemóvel**; o servidor não depende da latência: só **valida** (tempo mínimo plausível, posição junto à casa, tolerância de relógio de 3 s) e **recalcula** a pontuação. Em rede móvel deteta ligações mortas em ≤ 10 s e liga de novo com recuo de 0,3-3 s.
- **Ecrã principal (`host.html`)**: mostra QR, lista de jogadores, pistas ao vivo (top 20 + «pelotão» de todos em pontos coloridos), classificação ao vivo e o ranking final paginado. Passa a **modo denso** com muita gente (300 fichas cabem em 1080p).
- **Servidor (`server/server.mjs`, `server/auth.mjs`)**: um único processo Node (as salas vivem na memória; **não usar várias instâncias**). Serve os ficheiros estáticos (HTML comprimido com brotli/gzip, ETag/304, Phaser com cache imutável), os mp3 da narração (com `Range`), o QR code em SVG e a API; gere as salas por WebSocket; grava o estado em `DATA_DIR/rooms.json` (escrita atómica, de 2 em 2 s e ao parar) e recupera-o no arranque.
- **Protocolo WebSocket**: JSON, um campo `t` por mensagem. Tabelas completas em [`docs/PROTOCOLO.md`](docs/PROTOCOLO.md); desenho, fases da sala, persistência e decisões em [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md).
- **Deploy**: `Dockerfile` + `docker-compose.yml` (recomendado) ou `ecosystem.config.cjs` (pm2), com `deploy/nginx.conf` à frente para HTTPS e proxy do WebSocket.

---

## Correr localmente

Precisas do [Node.js](https://nodejs.org) 18 ou superior (o Docker usa Node 22).

```bash
cd server
npm install              # ws, qrcode, nodemailer
cd ..
node server/server.mjs   # porta 3000; outra porta: --port 8080 (ou PORT=8080)
```

O servidor imprime dois endereços:

- **ECRÃ PRINCIPAL** — `http://localhost:3000/host`
- **JOGADORES** — `http://192.168.x.x:3000/?sala=DSTELECOM` (o IP do portátil na Wi-Fi; é o que vai no QR)

Notas:

- Os telemóveis têm de estar na **mesma rede** do portátil. Redes de empresa/convidados costumam bloquear a ligação entre dispositivos; usa então o hotspot de um telemóvel. Na primeira vez o **Firewall do Windows** pergunta se o Node pode comunicar: aceita em redes privadas.
- Várias interfaces de rede? Define o IP certo: `LAN_IP=192.168.1.20 node server/server.mjs`.
- Para ensaiar com códigos de sala aleatórios em vez de `DSTELECOM`: `FIXED_ROOM=off`.
- Sozinho, sem servidor: abre `index.html` (modo individual).
- Com Docker: `cp .env.example .env`, edita, `docker compose up -d --build` (ver [`DEPLOY.md`](DEPLOY.md)).

---

## Variáveis de ambiente

Copia [`.env.example`](.env.example) para `.env` (na pasta do jogo ou em `server/`) e preenche. O `.env` **nunca** vai para o GitHub. O próprio servidor lê o `.env`; as variáveis já definidas no ambiente têm prioridade. Referência rápida (a lista completa e comentada está no `.env.example`):

| Variável | Omissão | Para quê |
|---|---|---|
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Onde escuta. Com pm2 atrás do nginx usa `HOST=127.0.0.1`. |
| `PUBLIC_URL` | — | URL público (HTTPS) que vai no QR e valida a origem do WebSocket. **Obrigatório numa VPS.** |
| `TRUST_PROXY` | — | `1` atrás do nginx/Cloudflare (lê o IP real para os limites). |
| `FIXED_ROOM` | `DSTELECOM` | Nome da sala única do evento (4-16 letras/números); `off` = códigos aleatórios de 4 letras. |
| `HOST_TOKEN` | — | **Obrigatório em produção** com sala fixa (≥ 12 caracteres `[A-Za-z0-9._~-]`): o servidor recusa arrancar sem ele. Só quem abrir `/host#t=<token>` assume a sala. |
| `MAX_PLAYERS` | `300` | Jogadores por sala. |
| `GONE_AFTER_S` / `PURGE_AFTER_S` / `FINISH_GRACE_S` | `150` / `1800` / `120` | Quanto tempo um telemóvel desligado ainda conta para o fim da ronda / só é apagado depois disto / ainda se aceita o resultado após o fim. |
| `MIN_FINISH_S` / `COUNTDOWN_S` / `ROUND_LIMIT_S` | `35` / `5` / `720` | Tempo mínimo plausível de uma fase / contagem / limite da corrida. |
| `INTRO_S` | `20` | Segundos da história (painéis + narração) que passa nos telemóveis ANTES da contagem; o servidor soma-os à hora de partida, por isso todos partem juntos. `0` desliga a história. |
| `MAX_ROOMS`, `JOIN_TIMEOUT_S`, `WS_PING_S`, `PERSIST_ROOMS` | `20`, `10`, `15`, `1` | Limites e persistência (ver `.env.example`). |
| `DATA_DIR` | `./data` | Utilizadores, ranking persistente e `rooms.json`. No Docker fica fixo em `/data` (volume). |
| `AUTH_ENABLED`, `AUTH_DOMAIN`, `AUTH_SECRET`, `AUTH_SESSION_DAYS`, `AUTH_CODE_MINUTES` | `0`, `dstelecom.pt`, —, `30`, `10` | Login por email. `AUTH_SECRET` (≥ 16 caracteres) é obrigatório com o login ligado. |
| `AUTH_*_PER_HOUR` | 5 por email, 1000 por IP, … | Limites do login (compatíveis com 200 pessoas atrás do mesmo IP). |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | — | Envio do código por email. |
| `AUTH_DEV_LOG` | `0` | `1` = o código aparece no terminal em vez de ser enviado (só testes locais). |
| `LAN_IP`, `STATS` | — | IP a usar no QR em rede local; `STATS=1` expõe `/api/stats` (só nos testes de carga). |

Gerar segredos:

```bash
node -e "console.log(require('crypto').randomBytes(18).toString('base64url'))"   # HOST_TOKEN
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"         # AUTH_SECRET
```

---

## Testes

Os testes estão em `server/test/` e usam o **servidor real** (processo à parte, `DATA_DIR` temporário) e **browsers reais** (Playwright + Chromium, emulação de iPhone/Pixel) ou jogadores simulados por WebSocket com o protocolo verdadeiro.

```bash
cd server/test
npm install
npx playwright install chromium
node e2e-individual.mjs        # modo individual (http e file://)
node e2e-grupo.mjs             # ecrã principal + 5 telemóveis, 2 rondas, servidor reiniciado a meio
```

| Teste | O que prova |
|---|---|
| `e2e-individual.mjs` | Fase inteira com teclado real, sem erros de consola nem 404, narração a tocar, ranking local. |
| `e2e-toque.mjs` | Partida completa num iPhone SE emulado só com toques (multitoque). |
| `e2e-grupo.mjs` | Corrida em grupo de ponta a ponta na sala `DSTELECOM` com `HOST_TOKEN`: QR, intruso recusado, 2 rondas, kill e reinício do servidor. |
| `e2e-auth.mjs` | Login por email (`@dstelecom.pt` aceite, outros recusados), ranking persistente que sobrevive a um reinício. |
| `correcoes-servidor.mjs` / `correcoes-auth.mjs` / `correcoes-cliente.mjs` | As correções do relatório do evento: lotação 300, persistência e `kill -9`, janela de graça, batota no `finish`, sala fixa, limites do login (200 atrás do mesmo IP), rotação no iPhone, áudio iOS, Wake Lock, ligações «zombie», ecrã principal com 300 fichas. |
| `caos-evento.mjs` | **250 jogadores**, um só IP: entrada, quedas de rede, clientes lentos, TV que cai, `kill -9`, soak de 30 min, abuso/flood e o cenário 8 (**4G/5G simulado**). Ex.: `node caos-evento.mjs --scen 1,2,3,4,5,7 --port 3400 --tag A` · `--scen 8 --port 3400 --tag movel`. |
| `carga-100.mjs` | Teste de carga com N jogadores simulados + telemóveis reais emulados + `host.html` real em 1080p. Ex.: `node carga-100.mjs --n 100 --phones 4` · `--n 200 --phones 3 --tag 200`. |
| `compat-*.mjs`, `resp-*.mjs` | Auditorias de compatibilidade (iOS/WebSocket/rede/FPS/velocidade/splash) e de responsividade. Cada uma diz no resultado o que prova e o que **não** prova. |

Os testes escrevem capturas e JSON para `verificacao/` (fora do Git; só os `.md` estão no repositório). Detalhes, portas e como repetir cada um: [`docs/TESTES.md`](docs/TESTES.md).

---

## Capacidade e resultados de testes

Máquina de desenvolvimento, servidor real, 250 jogadores simulados na mesma sala (relatórios: [`verificacao/caos-evento-relatorio.md`](verificacao/caos-evento-relatorio.md), [`verificacao/correcoes-evento-relatorio.md`](verificacao/correcoes-evento-relatorio.md), [`verificacao/carga-100-relatorio.md`](verificacao/carga-100-relatorio.md)).

| Métrica | Resultado |
|---|---|
| **250 jogadores, corrida normal** | **≈ 8 % de 1 núcleo** (pico ≈ 22 %), **≈ 82 MB** de memória, 250/250 resultados certos, 0 mensagens perdidas |
| Latência do servidor (descontada a rede) | p50 7 ms · p95 16 ms · **p99 ≈ 27 ms** |
| **4G/5G simulado** (150-400 ms, jitter ±30 %, 2 % de perdas, 10 % a trocar de antena, 10 % «sem rede sem saber», tudo atrás do mesmo IP) | 250/250 terminaram, 0 pontuações erradas; os 63 cortes de rede recuperaram com o mesmo jogador (mediana 0,97 s) |
| `kill -9` a meio da corrida | A sala `DSTELECOM` volta com os jogadores e os resultados; os telemóveis reconectam sozinhos |
| Soak de 30 min com 250 ligados | 0 fechos inesperados, memória estável |
| Descarga inicial por telemóvel | ≈ 350 KB com brotli (em vez de 1,3 MB); ao reabrir, 304 (0 bytes) |
| 100 / 200 jogadores (teste anterior) | ≈ 5 % / ≈ 8 % de 1 núcleo, 64 / 69 MB |

Requisito de VPS: 1 vCPU e 1-2 GB chegam (recomendado: 2 vCPU, 2 GB). **Isto é um simulador:** não substitui o ensaio com ≥ 30 telemóveis reais por 4G/5G (operadoras com NAT agressivo, *captive portals* que bloqueiam WebSocket, iPhones reais) — ver [`DEPLOY.md`](DEPLOY.md) §5b e [`PLANO-EVENTO.md`](PLANO-EVENTO.md).

---

## Pôr online (VPS) e dia do evento

- [`DEPLOY.md`](DEPLOY.md) — GitHub → VPS: `.env`, Docker ou pm2, nginx + HTTPS, login por email, teste, jogar por 4G/5G, lista de verificação do dia do evento.
- [`PLANO-EVENTO.md`](PLANO-EVENTO.md) — cronograma, rede móvel, ensaios, plano B/C, guia do dia D minuto a minuto, problemas → ação imediata.
- [`COMO-JOGAR-EM-GRUPO.md`](COMO-JOGAR-EM-GRUPO.md) — guia curto do anfitrião.

Resumo para a VPS:

```bash
git clone https://github.com/gabrielkevinxd/NatalDST.git && cd NatalDST
cp .env.example .env && nano .env      # PUBLIC_URL, HOST_TOKEN (obrigatório), TRUST_PROXY=1, …
docker compose up -d --build
curl -s http://127.0.0.1:3000/healthz  # {"ok":true,"rooms":1,…}
```

Depois configura o nginx com `deploy/nginx.conf` (HTTPS e `/ws`) e abre `https://O_TEU_DOMINIO/host#t=<HOST_TOKEN>` na TV. **Não atualizes durante o evento.**

---

## Estrutura do repositório

```
index.html            jogo (telemóvel e modo individual)
host.html             ecrã principal (TV/projetor)
server/
  server.mjs          servidor HTTP + WebSocket (salas, corrida, persistência)
  auth.mjs            login por email, sessões, ranking persistente
  vendor/phaser.min.js  Phaser (servido localmente: funciona sem Internet)
  package.json        ws, qrcode, nodemailer
  test/               testes e2e, de caos, carga e compatibilidade
audio/
  voz/                narração pt-PT (mp3) usada pelo jogo
  voz-celeste/        voz alternativa (não usada por omissão)
  falas.json, manifest*.json, guiao.md   textos e ids das falas
deploy/               nginx.conf (completo) e nginx-http-only.conf (passo 1 do certbot)
tools/                gravação e montagem de vídeos (redes sociais), geração das vozes
verificacao/          relatórios .md dos testes (o material pesado fica fora do Git)
docs/                 ARQUITETURA.md, PROTOCOLO.md, TESTES.md
Dockerfile, docker-compose.yml, ecosystem.config.cjs, .env.example
DEPLOY.md, PLANO-EVENTO.md, COMO-JOGAR-EM-GRUPO.md
```

---

## Segurança e o que não está neste repositório

- **Segredos**: `.env`, `data/`, `rooms.json`, `auth.json*`, chaves e a pasta do cofre local nunca são versionados (ver `.gitignore`). `HOST_TOKEN` e `AUTH_SECRET` existem aqui apenas como placeholders em `.env.example`.
- A chave da **xAI** só serve para gerar as vozes (`tools/gerar-audio.ps1`, lida de um cofre local) e **não** é usada pelo servidor do jogo; não a copies para a VPS.
- **Fora do Git** (ficam só no PC de desenvolvimento): `gravacao/` (vídeos, ~1,6 GB), capturas/JSON/logs pesados de `verificacao/`, cópias de segurança manuais (`*.backup*`), amostras de voz (`audio/amostras/`) e `node_modules/`.
- A sala `DSTELECOM` só é criada/assumida por quem tem o `HOST_TOKEN` ou a chave da sala; um telemóvel nunca comanda a sala. Com o login desligado a **entrada** é pública (o token protege o *controlo* da sala): para o evento liga o login `@dstelecom.pt`. Resumo completo em [`DEPLOY.md`](DEPLOY.md) §6.

---

## Mais documentação

| Documento | Conteúdo |
|---|---|
| [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md) | Componentes, fases da sala, tolerância a falhas, persistência, segurança. |
| [`docs/PROTOCOLO.md`](docs/PROTOCOLO.md) | Mensagens WebSocket, rotas HTTP e API, códigos de erro e de fecho. |
| [`docs/TESTES.md`](docs/TESTES.md) | Como correr e interpretar cada teste, portas, requisitos. |
| [`DEPLOY.md`](DEPLOY.md) | Deploy em VPS, Docker/pm2, nginx, login, dia do evento. |
| [`PLANO-EVENTO.md`](PLANO-EVENTO.md) | Plano completo do evento (rede móvel, ensaios, planos B/C, guia do dia D). |
| [`COMO-JOGAR-EM-GRUPO.md`](COMO-JOGAR-EM-GRUPO.md) | Guia do anfitrião. |
| [`verificacao/correcoes-evento-relatorio.md`](verificacao/correcoes-evento-relatorio.md) | Item → correção → ficheiro → teste que prova. |
| [`verificacao/caos-evento-relatorio.md`](verificacao/caos-evento-relatorio.md) | Testes de stress e caos com 250 jogadores. |
| [`verificacao/carga-100-relatorio.md`](verificacao/carga-100-relatorio.md) | Teste de carga com 100 e 200 jogadores. |
| [`verificacao/compat/LEIAME.md`](verificacao/compat/LEIAME.md) · [`verificacao/correcoes/LEIAME.md`](verificacao/correcoes/LEIAME.md) | Auditorias de compatibilidade e provas das correções. |
