# Correções para o evento (≈ 250 pessoas, uma só sala, VPS) — item → correção → ficheiro → teste que prova

**Âmbito:** corrigir os itens CRÍTICOS e ALTOS das três auditorias (servidor `h-1if`, telemóvel iOS/Android `h-1ig`, stress/caos `caos-evento-relatorio.md` F1–F9) e o que o pedido listava. Sem push e sem acesso à VPS; a chave xAI nunca foi lida nem tocada.
**Mudança de requisito do dono a meio do trabalho (9/12), já incluída:** (1) o evento é jogado por **4G/5G** (não pelo Wi-Fi do local) contra a VPS com HTTPS; (2) a sala tem o **nome fixo `DSTELECOM`** (`FIXED_ROOM`), só criada/assumida por quem tem o `HOST_TOKEN`, e aparece no ecrã principal e no lobby. Ver as linhas 20 e 21 da tabela da secção 1 e a secção 9.
**Backups feitos antes de mexer:** `index.backup8.html`, `host.backup3.html`, `server\server.backup3.mjs`, `server\auth.backup.mjs` (iguais aos originais; os testes "ANTES" arrancam um servidor com estes ficheiros numa pasta temporária).

**Resultado global: TUDO PASSA**

| Suite | Verificações OK | exit | Saída |
|---|---|---|---|
| `e2e-auth.mjs` | 53/53 | 0 | `verificacao\correcoes\e2e-auth.txt` |
| `correcoes-servidor.mjs` | 85/85 | 0 | `verificacao\correcoes\correcoes-servidor.txt` |
| `correcoes-auth.mjs` | 19/19 | 0 | `verificacao\correcoes\correcoes-auth.txt` |
| `correcoes-cliente.mjs` | 54/54 | 0 | `verificacao\correcoes\correcoes-cliente.txt` |
| `e2e-individual.mjs` | 14/14 | 0 | `verificacao\correcoes\e2e-individual.txt` |
| `e2e-toque.mjs` | 9/9 | 0 | `verificacao\correcoes\e2e-toque.txt` |
| `e2e-grupo.mjs` | 60/60 | 0 | `verificacao\correcoes\e2e-grupo.txt` |
| `caos-evento.mjs` (cenários 1, 2, 2b, 2c, 3, 4, 5, 7, 8, 6) | 10/10 cenários | 0 / 0 | `caos-evento-1-8.txt`, `caos-evento-6-soak.txt`, `caos-evento-7-8-repeticao.txt` |

Legenda: **FEITO** = corrigido e provado por teste · **PARCIAL** = corrigido o que era seguro, o resto justificado · **NÃO FEITO** = não mexi (justificação e mitigação na secção 3) · **[I]** = só configuração/documentação, não executável neste PC (nginx, Docker, Cloudflare, SMTP real, iPhone real).

---

## 1. Os pedidos da tarefa, um a um

| # | Pedido | Estado | Correção (o quê) | Ficheiro:linha | Teste que prova |
|---|---|---|---|---|---|
| 1 | `MAX_PLAYERS` por omissão ≥ 300 e `host.html` a funcionar com 250 | FEITO | Omissão **300** (`MAX_PLAYERS`/`--max`). Sala cheia no lobby sacrifica o fantasma (desligado) mais antigo em vez de recusar uma pessoa real; a mensagem "sala cheia" já não manda "pedir novo QR". `host.html` ganha **modo denso** (≥ 120 fichas): 300 fichas cabem em 1080p; a corrida (pelotão em canvas + top 20) e o ranking paginado já eram compactos. | `server.mjs`; `host.html` e `renderLobby` (`body.dense`) | `correcoes-servidor` «301 ligações: 300 entram e a 301.ª recebe sala cheia», «sala cheia com 5 desligados…»; `correcoes-cliente` «host.html com 300 jogadores: as 300 fichas… cabem» e «…com 250 também» (capturas `host-lobby-300.png`, `host-lobby-250.png`); `caos-evento` cenários 1–7 com 250 |
| 2 | Ecrã bloqueado/apagado no lobby ou a meio **não tira o jogador da sala** | FEITO | (a) Tolerância: `GONE_AFTER_S` 45→**150 s** (só deixa de bloquear o fim da ronda) e a **purga** (apagar da sala) só ao fim de `PURGE_AFTER_S`=**30 min**, e só ao começar/repetir a ronda. (b) **Wake Lock** no primeiro toque (grupo) com **vídeo mudo em ciclo** (mp4+webm embutidos, ≈ 3 KB) onde não há API (iOS < 16.4, `http://`), pedido de novo em `visibilitychange`. (c) **Reconexão ao voltar**: `visibilitychange`/`pageshow`/`online` reabrem já a ligação (com ping de confirmação de 2,5 s), com variação no backoff. (d) **Ligação zombie**: 10 s sem nada do servidor → larga a ligação e reabre; ligação que nunca abre (8 s) idem. (e) Quem volta a meio da ronda pode terminar mesmo que os `p` se tenham perdido (`offDuring`). Texto no lobby: "Mantém o ecrã ligado e esta página aberta"; o ecrã principal conta os telemóveis sem ligação ao lado do botão "Começar". | `server.mjs`; `index.html` (`Awake`; `MP.open/dead/wake/ping`; listeners); `host.html` `renderLobby` (`startHint`) | `correcoes-servidor` «Começar com um ecrã bloqueado há > GONE_AFTER_S: o jogador NÃO é apagado» + «volta com o MESMO pid/pub, sem late»; `correcoes-cliente` «Wake Lock: pede no 1.º toque / repete ao voltar / vídeo de reserva a reproduzir», «zombie detetada e reaberta em ≤ 15 s (ANTES: nunca)», «visibilitychange … reabre em ≤ 6 s», «pageshow reabre logo» |
| 3 | **F1** estado da sala em ficheiro (escrita atómica), recuperado no arranque; telemóvel não desiste ao 1.º `no_room` (~60 s); TV recupera a mesma sala; sem `max_memory_restart` no pm2; restart policy e healthcheck no Docker | FEITO | `DATA_DIR\rooms.json` (código, chave do anfitrião, jogadores, ronda, resultados): gravado de 2 em 2 s quando há alterações, 0,1–0,5 s depois de entradas/fins/mudanças de fase, e ao receber SIGTERM/SIGINT; **escrita atómica** (`.tmp` + `rename`, modo 0600). No arranque restaura as salas (todos os jogadores "desligados" até voltarem com o pid; ignora ficheiro ilegível e salas com > 3 h de inatividade; a sala fixa DSTELECOM volta sempre e nunca é apagada: linha 21). Telemóvel: `no_room` com sessão guardada → tenta de 1,5 a 3 s durante **60 s** ("a sala está a ser restaurada") antes de desistir. TV: retoma com sala+chave (e URL de recuperação, F8). `ecosystem.config.cjs` sem `max_memory_restart` (+ `kill_timeout`, `min_uptime`…); `docker-compose.yml`: `restart: always`, `init`, `stop_grace_period`, `healthcheck`, `ulimits`, `DATA_DIR=/data` forçado, autoheal opcional; `Dockerfile` com `HEALTHCHECK` mais apertado. | `server.mjs` (snapshot/restore); SIGTERM; `index.html` (`case 'error'`), `MPLobby` (`conn`); `ecosystem.config.cjs`; `docker-compose.yml`; `Dockerfile` | `correcoes-servidor` «F1: depois do kill -9 o ecrã principal volta à MESMA sala…» (reinicia em 376 ms), «os 6 telemóveis voltam com o mesmo pid/pub», «quem já tinha terminado mantém o resultado», «termina depois do reinício», «SIGTERM grava», «ficheiro ilegível», «sala > 3 h não restaura», «PERSIST_ROOMS=0»; `correcoes-cliente` «F1 (telemóvel): depois de um kill -9 volta sozinho com o MESMO jogador», «no_room: aos ~10 s NÃO desistiu…», «…passados os 60 s desiste»; **`caos-evento` cenário 5 (kill -9 com 250: recuperação dos 250)** |
| 4 | **F2** `finish` aceite depois de queda longa (janela de graça) e `GONE` configurável | FEITO | `GONE_AFTER_S` configurável (omissão 150 s). Quem estava **desligado quando a ronda fechou** (`missedEnd`) ainda vê o `finish` aceite durante `FINISH_GRACE_S` (120 s) se o tempo for plausível (≤ tempo de ronda + 3 s); o ranking é refeito e reenviado (juntando vários em 2,5 s e no máximo 10× por ronda: 16 MB cada envio com 300). A ronda já **não** fecha por "todos desligados" com o anfitrião ligado (um corte de Wi-Fi não acaba a corrida). | `server.mjs` | `caos-evento` **2b** (omissão: a ronda espera por quem caiu 55 s) e **2c** (tolerância antiga de 45 s: a ronda fecha antes de A voltar e o resultado de A é aceite pela janela de graça e o ranking refeito); `correcoes-servidor` «F2: … aceite dentro da janela de graça», «ranking refeito e reenviado a todos», «depois da janela … recusado», «todos desligados com o anfitrião ligado: NÃO fecha» |
| 5 | **F3** batota no `finish` | FEITO (eleva a fasquia) | `MIN_FINISH_S` 25→**35 s** (só a andar são 30,5 s). `finish` só aceite se o servidor viu o jogador na etapa final junto à casa (`st ≥ 3` e `prog ≥ porta−400`), a não ser que tenha estado desligado a meio (os `p` podem ter-se perdido). Novas razões `too_fast`/`clock`/`not_done` e mensagem própria no telemóvel. Limite: um cliente alterado que envie progresso falso continua a passar — só um simulador no servidor o impediria. | `server.mjs` | `caos-evento` **7h** (26 s sem progresso → recusado; 38 s sem progresso → `not_done`); `correcoes-servidor` «F3: finish de quem nunca foi visto junto à casa é recusado», «…visto junto à casa é aceite», «voltou a meio… pode terminar» |
| 6 | **F4** id público vs `pid` secreto | FEITO | Cada jogador tem `pub` (8 car.) — o que vai no ranking, no estado do ecrã principal e em `me.id` — e `pid` (secreto) só no `joined` do próprio. `host:kick` usa o id público. O cliente compara `MP.pub`. | `server.mjs`; `index.html` (`MP.pub`) | `caos-evento` **7d** (quem só conhece o id público não rouba a sessão: 0 roubos, a vítima não é expulsa) + «ranking e ecrã principal só mostram ids públicos»; `correcoes-servidor` «joined devolve pid ≠ pub», «h:state só tem ids públicos»; `e2e-grupo` (a linha do próprio jogador no ranking) |
| 7 | **F5** limite de salas + `HOST_TOKEN` (opcional com salas aleatórias; **obrigatório na Internet com a sala fixa**, linha 21) | FEITO | `MAX_ROOMS` (20): salas vazias e sem anfitrião há > 60 s são podadas quando está cheio, e ao fim de 10 min em geral; `host:create` sem a chave de uma sala existente exige `HOST_TOKEN` (se definido — **obrigatório em produção com a sala fixa**, linha 21; `/host#t=…` ou `?t=…`, guardado e tirado do endereço). Uma ligação = no máximo uma sala nova; `join` repetido na mesma ligação é ignorado; `hostWs` fechado é limpo. | `server.mjs` | `caos-evento` **7e** (20 ligações a pedir 1000 salas/s → ≤ 20 salas; em modo sala fixa: 0 salas criadas e 0 `h:ready`); `correcoes-servidor` «F5: no máximo MAX_ROOMS…», «already_host», «um join repetido… não cria fantasmas»; `correcoes-cliente` «F5: com HOST_TOKEN, /host sem token…», «/host?t=segredo cria a sala» |
| 8 | **F6** limites no nginx `/ws` (sem bloquear 250 atrás do MESMO IP) e fecho de sockets sem `join` em 10 s | FEITO [I] (nginx) | Servidor: ligação sem `join`/`host:create` em `JOIN_TIMEOUT_S`=10 s → 1008; antes do join só 20 mensagens. nginx: `limit_req` `/ws` rate 100/s **burst 500**, `limit_conn` **1500** por IP, `limit_req` do login só no `POST /api/auth/request` (burst 400); `upstream` com `keepalive`. | `server.mjs`; `deploy/nginx.conf` | `caos-evento` **7f** (3000 sockets sem join: servidor estável e **fecha-os sozinho** ≤ 10 s); `correcoes-servidor` «F6: ligação que não faz join… fecha (1008)», «antes do join só ~20 mensagens». nginx: **não executado** (sem nginx neste PC; revisto) |
| 9 | **F7** dois separadores do host | FEITO | `host.html` não reconecta em `4000` e mostra "substituído por outra janela" (clicar assume a sala outra vez); `?nova=1` passou a criar UMA sala (antes criava uma sala nova em cada reconexão). O cliente do jogador também pára em `4000` ("sessão aberta noutro separador"). | `host.html`; `index.html` | `caos-evento` **4d** (≤ 2 expulsões em 15 s; agora 1); `correcoes-cliente` «F7: com 2 separadores o 1.º mostra «substituído»… ≤ 1 ligação nova em 12 s (antes: 12 em CADA separador)», «4000: o separador antigo… 0 reaberturas em 6 s», «?nova=1 força UMA sala» |
| 10 | **F8** URL de recuperação do host | FEITO | `/host#r=SALA&k=CHAVE` (o fragmento `#` nunca chega ao servidor nem aos logs do nginx; `?r=&k=` continua aceite) retoma a sala noutro browser e limpa a chave do endereço; botão **🔑 Link de recuperação** copia-o (nunca o mostra na TV); a chave também fica numa linha do log do servidor (`sala criada … recuperação`). Com a sala fixa, `/host#t=TOKEN` também recupera sempre a mesma sala (linha 21). | `host.html`; `server.mjs` | `correcoes-cliente` «F8: o URL de recuperação retoma a MESMA sala noutro browser…», «…depois de uma reconexão continua na mesma sala», «o botão copia o link» |
| 11 | **F9** nomes com emoji | FEITO | Corte por caracteres visíveis (`Intl.Segmenter`, com recurso a pontos de código) e remoção de substitutos soltos, no servidor e no cliente; o sufixo "(2)" também. | `server.mjs`; `index.html` | `caos-evento` **7b** («nome cortado a meio de um emoji não deixa meio-caráter»); `correcoes-servidor` «nomes cortados a 16 caracteres sem deixar meio emoji»; `correcoes-cliente` «cleanName corta por caracteres» |
| 12 | **Auth**: cookie malformado não derruba o processo | FEITO | `readToken`/`userFromReq`/`cookies` comparam **bytes** (`Buffer`) e estão dentro de `try`; o upgrade do WebSocket também. | `auth.mjs`; `server.mjs` | `correcoes-auth` «cookie latin1 → 200 {"ok":false} (antes: RangeError e o processo morria)», «…nem o upgrade do WebSocket», «8 cookies absurdos» |
| 13 | **Auth**: limites por IP compatíveis com 200 no mesmo NAT (limitar por email; IP com teto alto e configurável) | FEITO | `AUTH_IP_REQ_PER_HOUR` 1000, `AUTH_IP_VERIFY_PER_HOUR` 4000, `AUTH_EMAIL_REQ_PER_HOUR` 5 (o que protege cada caixa), `AUTH_GLOBAL_REQ_PER_HOUR` 3000 (quota do SMTP); um pedido recusado não gasta quota em nenhum deles. A pausa de 30 s é verificada **antes** de gastar quota. IP real = `X-Real-IP` (ou o ÚLTIMO elemento de `X-Forwarded-For`; o 1.º é forjável). nginx: sem `limit_req` em `/api/auth/config` e `/me`; cliente: falha de rede/5xx em `/config` ou `/me` já não é "sem login" (3 tentativas). | `auth.mjs`; `index.html`; `deploy/nginx.conf` | `correcoes-auth` «200 pedidos de código do MESMO IP: 200 aceites (antes: 20 + 180× 429)», «200 verificações: 200 sessões (antes 40)», «limite por EMAIL mantém-se», «AUTH_IP_REQ_PER_HOUR configurável», «X-Forwarded-For forjado NÃO contorna»; `correcoes-cliente` «2 respostas 503 em /api/auth/config… o ecrã de login aparece», «/me a falhar 2×… entra» |
| 14 | **Auth**: SMTP em falha/lento | FEITO | `pool` (4 ligações), timeouts 8/8/20 s; o pedido responde ao fim de **5 s** mesmo com o SMTP pendurado; reenviar = o **mesmo** código; falhas de SMTP devolvem a quota; `auth.json` ilegível guardado em `auth.json.corrompido-*` antes de ser sobrescrito. | `auth.mjs` | `correcoes-auth` «SMTP que nunca responde: 200 em ~5 s (antes: sem resposta > 15 s)», «SMTP recusado: 7× 502 sem gastar a quota», «reenviar manda o MESMO código», «auth.json ilegível: cópia» |
| 15 | **Process**: `uncaughtException`/`unhandledRejection` registados sem matar o jogo | FEITO | Handlers globais: registam e continuam; ≥ 30 em 1 minuto = ciclo → grava as salas e sai (o pm2/Docker reinicia e o estado volta). `server.on('error')` só sai no arranque; `upgrade` com `socket.on('error')`; pedidos HTTP dentro de `try`. | `server.mjs` | `correcoes-servidor` «uncaughtException e unhandledRejection ficam registados e o servidor continua vivo» (+ a sala continua a aceitar jogadores) |
| 16 | **Heartbeat/keepalive** compatível com nginx e Cloudflare (100 s) | FEITO [I] | Ping WebSocket do servidor a cada `WS_PING_S`=15 s (e ping da aplicação do telemóvel a cada 4 s) — a ligação nunca está calada > 15 s; nginx `proxy_read_timeout/send 300s` (3600 s antes) com `proxy_buffering off`; `keepAliveTimeout` 65 s (> 60 s do nginx para evitar 502 raros). | `server.mjs`; `deploy/nginx.conf` | `correcoes-servidor` «batimento: o servidor envia ping WebSocket»; soak de 30 min do `caos-evento` cenário 6 (0 fechos inesperados). Cloudflare/nginx reais: **não executados** |
| 17 | **iPhone**: rotação sem ficar preso | FEITO (instruções + modo vertical) | O aviso diz, por sistema, o que fazer (iPhone: desligar o cadeado de rotação no Centro de Controlo; Android: rotação automática) e **não** mostra o botão de ecrã inteiro onde não existe (iOS não tem `requestFullscreen` nem `orientation.lock`); o ecrã principal repete a dica; e há um **último recurso**: "Não consigo rodar: jogar na vertical" (jogo mais pequeno, o Phaser ajusta a escala; fica guardado na sessão). Rodar o telemóvel continua a fazer o aviso desaparecer sozinho. | `index.html`; `host.html` (`#join .tip`) | `correcoes-cliente` «iPhone em retrato: instrução do Centro de Controlo e SEM o botão inútil», «o aviso desaparece sozinho em paisagem», «Android…», «último recurso: jogar na vertical… dá para entrar na sala», «…fica guardada na sessão» (capturas `rotacao-*.png`, `vertical-*.png`) |
| 18 | **iOS**: desbloqueio de áudio | FEITO (emulado; iPhone real não provado) | O WebKit só liberta o áudio em `touchend`/`click`/`keydown` e o Phaser trata os toques fora do gesto: agora há um desbloqueio **ao nível do DOM** (captura) que cria e retoma o `AudioContext` + buffer mudo; `onstatechange`/`visibilitychange`/`pageshow` retomam (inclui `interrupted`); a narração (`Voz`) também espera por `touchend`/`click`; se depois de um toque o áudio continua parado, no iOS aparece "Toca aqui para ativar o som". **Decisão:** não forcei `navigator.audioSession.type='playback'` — faria 250 telemóveis em silencioso tocar efeitos; é uma linha em `Sfx.unlock()` se se quiser. | `index.html` (`Voz.bind`),  | `correcoes-cliente` «ANTES: com a regra do iOS emulada o áudio fica suspenso», «DEPOIS: … «running» no primeiro toque», «interrompido volta a running», «aparece Toca aqui para ativar o som» |
| 19 | **Compressão gzip/brotli e cache** dos estáticos | FEITO | HTML e Phaser em memória, **brotli/gzip** pré-comprimidos em segundo plano (1,33 MB → 0,34 MB por telemóvel), `Vary`, **ETag/304**, Phaser versionado (`?v=hash`, `immutable`), mp3 com `ETag`/`Last-Modified`/`max-age=86400`/Range; descarga abortada já não deixa o ficheiro aberto (`pipeline`). nginx: gzip nível 5 + brotli opcional + `upstream keepalive`. | `server.mjs` | `correcoes-servidor` «index.html servido com brotli (39 %)», «gzip», «304», «Phaser brotli + imutável», «mp3 304 e Range», «um telemóvel descarrega ≈ 1/4», «A5: 300 descargas abortadas… Δ 0 descritores (antes +300)» |
| 20 | **Mudança de requisito (1): internet móvel 4G/5G** — CGNAT (muitos telemóveis no MESMO IP: limites por IP altos), troca de antena/IP, latência 100–500 ms e cortes curtos (reconexão e p99 aguentam), descarga inicial leve, cenário novo no `caos-evento.mjs` com 250 jogadores | FEITO (simulado; operadoras reais não provado [I]) | **Limites**: nenhum é baixo por IP — nginx `/ws` com rajada de 500 e 1500 ligações por IP, login 1000/h por IP (o que protege cada caixa é o limite de 5/h por email); o Node não limita por IP. **Reconexão**: vigia de 10 s, `visibilitychange`/`pageshow`/`online` e, **novo**, o evento `navigator.connection.change` (troca Wi-Fi↔4G no Android) confirma a ligação com um ping 0,8 s depois; recuo 0,3–3 s com variação; o servidor espera 150 s por um desligado e aceita o resultado até 120 s depois do fim da ronda. **Latência**: o jogo corre no telemóvel e o servidor só valida; o relógio do servidor é corrigido pela latência medida e o `finish` tolera 3 s. **Descarga**: brotli/gzip (≈ 350 KB em vez de 1,3 MB), ETag/304 e cache imutável do Phaser. **Cenário 8**: cada telemóvel simulado passa por uma rede móvel — 150–400 ms de ida e volta, jitter ±30 %, 2 % de perdas (retransmissão: a direção pára 0,3–1,2 s e as mensagens esperam, em ordem), 10 % a trocar de antena a meio da corrida (1–8 s, metade duas vezes) e 10 % "sem rede sem saber" (4–20 s; o vigia de 10 s refaz a ligação), tudo atrás do MESMO IP | `index.html` (`navigator.connection`), `server.mjs` (tolerância), `deploy/nginx.conf`, `server/test/caos-evento.mjs` (`s8`, `Bot.netDelay/netCut/deadNet`), `DEPLOY.md` §4.7 | `caos-evento` **8** (resultados na secção 9.1); `correcoes-auth` «200 pedidos do MESMO IP…» |
| 21 | **Mudança de requisito (2): sala fixa DSTELECOM** — nome fixo (não um código aleatório), link/QR = `PUBLIC_URL/?sala=DSTELECOM`, código sem distinção de maiúsculas, configurável (`FIXED_ROOM`), só o anfitrião com `HOST_TOKEN` cria/assume a sala, sobrevive a reinícios, o `host.html` recupera-a sempre, "DSTELECOM" no ecrã principal e no lobby, `e2e-grupo` com a sala DSTELECOM | FEITO | `FIXED_ROOM` (por omissão `DSTELECOM`, também vazio; `off` = códigos aleatórios; valor inválido → aviso + `DSTELECOM`; `natal 2026` → `NATAL2026`). A sala **existe desde o arranque** (restaurada ou criada: os telemóveis entram antes de a TV abrir), **nunca é apagada** (nem vazia, nem sem anfitrião, nem com o ficheiro de há dias) e as salas aleatórias antigas do `rooms.json` são ignoradas. O código é normalizado (maiúsculas, sem acentos, espaços nem hífenes: `dstelecom`, `DS-Telecom`) no servidor (`join`, `host:create`, `/qr/…`, atalho `/dstelecom` → 302) e no telemóvel (`MP.room`). `host:create` com sala fixa: **chave da sala OU `HOST_TOKEN`** → assume a sala (substitui a TV anterior com 4000 e devolve a mesma chave); sem nenhum dos dois → `host_token` e nunca `h:ready` (não cria sala, `MAX_ROOMS` não se aplica). **Na Internet (`NODE_ENV=production` ou `PUBLIC_URL` https) o servidor recusa arrancar sem um `HOST_TOKEN` válido (≥ 12 caracteres de `[A-Za-z0-9._~-]`, porque vai no endereço).** `host.html`: `/host#t=TOKEN` (fragmento: não vai para os logs; fica guardado no browser e sai do endereço) recupera sempre a sala, mesmo sem a chave; `#r=DSTELECOM&k=CHAVE` (4–16 letras/números); `nova=1` com o token **limpa as sobras** (só jogadores desligados; nunca durante uma corrida, nunca quem está ligado) e o pedido vai uma só vez. **Nome à vista**: pílula *Sala DSTELECOM* no topo do ecrã principal (todas as fases), código grande por baixo do QR (encolhe para caber) e, no telemóvel, «Corrida em grupo — sala DSTELECOM» e «Sala DSTELECOM» no lobby. Endurecido pela revisão independente (9.3): `nova` sem token não apaga a chave guardada, cópias do `rooms.json` ilegível/ignorado, linha de recuperação também no arranque da sala restaurada, relógio de purga mantido, QR em cache, mensagens com objetos esquisitos ignoradas sem stack | `server.mjs` (`fixedRoomCfg`, `normRoom`, `newRoom`, `freshRoom`, `onJoin`, `onHost`, `restoreRooms`, relógio, rotas, arranque), `host.html` (`readUrlCreds`, `connect`, `showRoom`, `#roomPill`, `#roomCode.long`), `index.html` (`MP.room`), `.env.example`, `docker-compose.yml`, `ecosystem.config.cjs`, `DEPLOY.md`, `COMO-JOGAR-EM-GRUPO.md` | `correcoes-servidor` **S1** (32 verificações: DSTELECOM por omissão e já existe ao arrancar; 6 maneiras de escrever o código; intrusos recusados; mensagens com objetos esquisitos; QR/link e cache; atalho; chave e token; kill -9 e reinício; nunca apagada; restauro e cópia do ficheiro ignorado; relógio de purga; `nova`; falha rápida na Internet; `FIXED_ROOM` inválido/vazio; formato do token); `correcoes-cliente` secção 9 (11 verificações + capturas `host-sala-dstelecom-*.png`, `telemovel-sala-dstelecom-lobby.png`); `e2e-grupo` (+9: DSTELECOM no QR e no ecrã, intruso, código em minúsculas, **servidor morto e reiniciado com browsers reais**); `caos-evento` todos os cenários em modo sala fixa (1: nome; 4c: token; 5: kill -9 na mesma sala; 7e: 0 salas criadas) |

---

## 2. As três auditorias, item a item

### 2.1 Servidor (`h-1if`)

| ID | Sev. | Estado | Onde está resolvido / teste |
|---|---|---|---|
| C1 limite 150 + fantasmas | CRÍTICO | FEITO | #1 |
| C2 ecrã bloqueado no lobby → `late` | CRÍTICO | FEITO | #2 |
| C3 estado só em memória, sem handlers | CRÍTICO | FEITO | #3 e #15 |
| C4 cookie latin1 mata o processo | CRÍTICO | FEITO | #12 |
| C5 login atrás do mesmo NAT (a–f) | CRÍTICO | FEITO [I nginx] | #13 e #14 (a–e e f: XFF); nginx revisto, não executado |
| A1 quem cai > 45 s deixa de contar | ALTO | FEITO | #4 (2b e 2c) |
| A2 cliente não deteta ligação morta | ALTO | FEITO | #2 (zombie) |
| A3 guerra de substituições (host e jogador) | ALTO | FEITO | #9 |
| A4 SMTP sem pool/timeouts, resposta só após envio, reenvio troca o código | ALTO | FEITO | #14 |
| A5 descarga estática abortada deixa descritor aberto | ALTO | FEITO | #19 (Δ 0 descritores) |
| M1 paginação do ranking pára | MÉDIO | FEITO | `correcoes-cliente` «M1: o ranking final (250 linhas) avança de página sozinho (páginas 0,1,2,3 em 20 s)» e «ANTES (host.backup3.html + server.backup3.mjs): fica parado na 1.ª página» |
| M2 host recebe 70 KB × 4 Hz no fim, sem backpressure | MÉDIO | FEITO | `pushHost` não envia enquanto `bufferedAmount` > 512 KB; no fim no máximo 1 estado/s (`server.mjs`); reenvio do ranking refeito limitado |
| M3 retardatário ligado bloqueia o fim até 12 min | MÉDIO | NÃO FEITO | secção 3 |
| M4 nginx `worker_connections`/IP real | MÉDIO | FEITO [I] | `DEPLOY.md` 4.5 (sed de `worker_connections 4096` e `worker_rlimit_nofile`), bloco `real_ip` do Cloudflare em `deploy/nginx.conf`, `upstream keepalive` |
| M5 Docker/pm2 (`DATA_DIR` do `.env`, `ulimits`, healthcheck, `max_memory_restart`) | MÉDIO | FEITO [I] | #3 (`environment: DATA_DIR=/data`, `ulimits`, `healthcheck`, sem `max_memory_restart`) |
| M6 sem `PUBLIC_URL` o QR aponta para IP privado | MÉDIO | FEITO | `host.html` avisa (faixa laranja) quando o QR é privado e a página foi aberta por um endereço público; o servidor avisa no arranque com `NODE_ENV=production`; `correcoes-cliente` «M6: … aviso laranja com a correção» e «em modo LAN … não há aviso» |
| M7 integridade do ranking | MÉDIO | PARCIAL | #5 (mínimo 35 s + progresso visto); os valores `dh`/`rem` continuam a ser os do cliente |
| M8 recarregar a página recomeça o nível | MÉDIO | NÃO FEITO | secção 3 |
| M9 `not_racing` mostrava "tempo não válido" | MÉDIO | FEITO | `index.html`; `correcoes-cliente` «um resultado que chega depois do fim mostra «A corrida já tinha terminado»» |
| B1 `auth.json` ilegível sobrescrito | BAIXO | FEITO | #14 |
| B2 `sendHtml` lê o disco a cada pedido | BAIXO | FEITO | #19 (em memória, revalidado por `mtime`) |
| B3 `X-Forwarded-For` forjável | BAIXO | FEITO | #13 |
| B4 nomes: corte de emoji / palavrões | BAIXO | PARCIAL | #11 (emoji); sem filtro de palavrões |
| B5 lobby: só cabem ≈ 168 fichas | BAIXO | FEITO | #1 |
| B6 docs desatualizadas | BAIXO | FEITO | `COMO-JOGAR-EM-GRUPO.md`, `DEPLOY.md`, `.env.example` |
| B7 `host.html` sem Wake Lock | BAIXO | FEITO | `HostAwake` (`host.html`) — Wake Lock no PC/TV do anfitrião |
| B8 salas ilimitadas / qualquer socket cria salas | BAIXO | PARCIAL | #7 (teto de salas, token, 1 sala por ligação); a sala continua a ser protegida só pelo código de 4 letras (com login ligado exige sessão) |
| B9 relógio só avança com a aba visível | BAIXO | n/a | informativo (sem impacto na estabilidade) |
| B10 host sem a chave cria sala nova | BAIXO | FEITO | #10 |

### 2.2 Telemóvel (`h-1ig`)

| ID | Sev. | Estado | Onde está resolvido |
|---|---|---|---|
| C1 ecrã apaga no lobby e a pessoa é expulsa | CRÍTICO | FEITO | #2 |
| C2 limites do login por IP | CRÍTICO | FEITO | #13 |
| A1 preso em "Roda o telemóvel" | ALTO | FEITO | #17 |
| A2 áudio no iPhone | ALTO | FEITO (emulado) | #18 — **precisa de 5 min num iPhone real** para confirmar |
| A3 ligação morta sem deteção | ALTO | FEITO | #2 |
| A4 sem compressão nem cache | ALTO | FEITO | #19 |
| A5 `MAX_PLAYERS` 150 | ALTO | FEITO | #1 |
| M1 Android fraco / aurora / Canvas | MÉDIO | NÃO FEITO | desempenho de desenho; fora do âmbito CRÍTICO/ALTO e arriscado de mexer agora (secção 3) |
| M2 gestos de borda e recarga | MÉDIO | NÃO FEITO | secção 3 |
| M3 sem ecrã de carregamento | MÉDIO | NÃO FEITO | secção 3 (a compressão baixa a espera de ~5 s para ~2 s em 4G) |
| M4 browsers internos (Instagram…) | MÉDIO | NÃO FEITO | secção 3 |
| M5 mensagens enganosas e falhas silenciosas | MÉDIO | FEITO | "Verifica a tua internet (Wi-Fi ou 4G)" em vez de "mesma rede Wi-Fi"; `/api/auth/config` com 3 tentativas; "sala cheia" sem "novo QR" |
| M6 teclado no iPhone | MÉDIO | NÃO FEITO | só se prova num iPhone real |

### 2.3 Stress/caos (`caos-evento-relatorio.md`)

| ID | Estado | Resolvido em | Teste |
|---|---|---|---|
| F1 reinício perde tudo | FEITO | #3 | cenário 5 (kill -9, 250 recuperados) |
| F2 ronda fecha com telemóvel desligado > 45 s | FEITO | #4 | cenários 2b e 2c |
| F3 batota no `finish` | FEITO (fasquia) | #5 | 7h |
| F4 id público vs `pid` | FEITO | #6 | 7d |
| F5 salas ilimitadas | FEITO | #7 | 7e |
| F6 flood em `/ws` | FEITO [I nginx] | #8 | 7c e 7f |
| F7 dois separadores do anfitrião | FEITO | #9 | 4d |
| F8 anfitrião sem a chave | FEITO | #10 | `correcoes-cliente` |
| F9 emoji cortado | FEITO | #11 | 7b |
| F10 tendência do heap (informativo) | sem alteração | — | soak de 30 min repetido no cenário 6 |

---

## 3. O que NÃO fiz (e porquê) — com mitigação

| Item | Porquê não | Mitigação deixada |
|---|---|---|
| **M3** fechar a ronda quando ≥ 90 % terminaram | Muda quando a corrida acaba para quem ainda joga: decisão de produto, e a ronda de 250 pessoas quase sempre tem um retardatário. | O anfitrião tem "Encerrar corrida" (2 toques); `ROUND_LIMIT_S` (12 min); quem fica desligado > 150 s deixa de bloquear. |
| **M8** recarregar a página (iOS mata a página) recomeça o nível | Restaurar x/etapa/postes/cabo mexe na cena de jogo (cabo, ancoragens, obstáculos): demasiado arriscado para esta distância. | Wake Lock + reconexão reduzem as recargas; o lobby diz "mantém esta página aberta"; no relatório de ensaio: **pedir a todos que não recarreguem**. |
| **M1/M2/M3/M4/M6 do telemóvel** (aurora, gestos de borda, ecrã de carregamento, browsers internos, teclado) | MÉDIOS e/ou só se provam em aparelho real; mexer no desenho ou no `<head>` (script do Phaser bloqueante) a dias do evento é risco sem ganho de fiabilidade. | A compressão já baixa o carregamento (≈ 2 s em 4G bom); a matriz de aparelhos da auditoria `h-1ig` serve de ensaio. |
| `navigator.audioSession.type='playback'` | Faria os telemóveis em silencioso tocarem efeitos numa sala com 250 pessoas. | Uma linha em `Sfx.unlock()` se se decidir o contrário. |
| Rodar o palco por CSS (jogar na vertical "a sério") | Exige corrigir a transformação do toque no Phaser e o campo do nome (HTML por cima do canvas). | Em vez disso: instrução por sistema + "jogar na vertical (mais pequeno)" como último recurso, sem mexer nos controlos. |
| Operadoras 4G/5G reais, CGNAT real, redes que bloqueiam WebSocket | Não se medem neste PC; o cenário 8 simula latência, perdas e cortes, não a rede. | Ensaio com ≥ 30 telemóveis reais por 4G/5G de várias operadoras e a TV em cabo (`DEPLOY.md` §4.7 e §5b). |
| "Nova" a limpar a sala toda (expulsar quem está ligado) | Derrubaria telemóveis ligados por engano. | `nova` só remove desligados; do zero: apagar `rooms.json` com o servidor parado, ou `FIXED_ROOM=TESTE` nos ensaios. |
| Validar a simulação no servidor (batota séria), filtro de palavrões | Fora de âmbito (F3 pedia "levantar a fasquia"). | `MIN_FINISH_S`, progresso visto pelo servidor, ranking só por pontos recalculados no servidor. |

## 4. O que não deu para provar neste PC

iPhone/Safari reais (o WebKit não está instalado: áudio, Wake Lock, rotação e teclado só em Chromium emulado), **nginx / Docker / Cloudflare reais** (não há nginx nem Docker a correr aqui; `nginx.conf` revisto à mão, chavetas e `;` verificados), SMTP real e entrega em `@dstelecom.pt`, a rede Wi-Fi do local e **a rede móvel real** (4G/5G de cada operadora, CGNAT real, redes empresariais ou *captive portals* que bloqueiam WebSocket): o cenário 8 simula latência, perdas e cortes por mensagem, não a rede. **Ensaio com ≥ 30 telemóveis reais** continua a ser o último passo (ver `DEPLOY.md` §5b).

## 5. Como repetir os testes

```
cd server\test
node e2e-auth.mjs            # login (53 verificações) — usa DATA_DIR temporário
node e2e-individual.mjs      # modo individual, http e file://
node e2e-toque.mjs           # iPhone SE emulado, só toques
node e2e-grupo.mjs           # 1 ecrã principal + 5 telemóveis, 2 rondas, queda de ligação e recarga
node correcoes-servidor.mjs  # persistência, kill -9, janela de graça, F3–F6, handlers, estáticos, descritores
node correcoes-auth.mjs      # cookie, NAT de 200, SMTP lento/morto, reenvio
node correcoes-cliente.mjs   # rotação, áudio iOS, Wake Lock, zombie, 4000, no_room, host (300 fichas, recuperação, token, paginação) — com ANTES/DEPOIS
node caos-evento.mjs --scen 1,2,2b,2c,3,4,5,7,8 --port 3400 --tag corr   # 8 = internet móvel 4G/5G simulada; o servidor corre como no evento: sala fixa DSTELECOM + HOST_TOKEN
node caos-evento.mjs --scen 6 --soak 30 --port 3402 --tag corr-soak
ONLY=sala node correcoes-servidor.mjs   # só a secção da sala fixa (32 verificações)
node caos-evento.mjs --scen 1 --random  # (opcional) o mesmo cenário com códigos de sala aleatórios
```
Os testes arrancam o servidor com `FIXED_ROOM=off` (códigos aleatórios) a não ser que peçam a sala fixa (`correcoes-servidor` S1, `correcoes-cliente` secção 9, `e2e-grupo` e o `caos-evento`, que usa a sala fixa por omissão). Todos os servidores de teste usam um `DATA_DIR` temporário próprio (as salas gravadas nunca contaminam outro teste). Saídas completas em `verificacao\correcoes\*.txt`, JSON e capturas na mesma pasta.

## 6. Resultados (saídas reais)

### caos-evento.mjs — 250 jogadores

| Cenário | Descrição | Resultado | Verificações |
|---|---|---|---|
| 1 | 250 jogadores entram em 60 s, corrida completa | **PASSOU** | 19/19 |
| 2 | 20 % dos clientes caem 30-60 s a meio e reconectam | **PASSOU** | 14/14 |
| 2b | caída longa (> 45 s) coincide com o fim da ronda | **PASSOU** | 3/3 |
| 2c | janela de graça: caída longa com a tolerância antiga (GONE_AFTER_S=45) | **PASSOU** | 5/5 |
| 3 | 25 clientes lentos (10 %: 13 param de ler, 12 leem a conta-gotas) + ecrã principal parado 40 s | **PASSOU** | 8/8 |
| 4 | o anfitrião (TV) desliga e volta a meio da corrida | **PASSOU** | 18/18 |
| 5 | o processo do servidor morre (kill -9) a meio e reinicia | **PASSOU** | 5/5 |
| 7 (1.ª execução) | entradas inválidas / flood / batota | **PASSOU** — substituída (ver 9.1) | 17/17 |
| 8 (1.ª execução) | internet móvel 4G/5G simulada (150-400 ms, jitter ±30 %, 2 % de perdas, cortes de rede) com 250 jogadores atrás do mesmo IP | **FALHOU** — substituída (ver 9.1) | 21/24 |
| 6 | duas corridas seguidas (newround) com 250 + soak 30 min com a sala aberta | **PASSOU** | 38/38 |
| 7 (repetição) | entradas inválidas / flood / batota | **PASSOU** | 17/17 |
| 8 (repetição) | internet móvel 4G/5G simulada (150-400 ms, jitter ±30 %, 2 % de perdas, cortes de rede) com 250 jogadores atrás do mesmo IP | **PASSOU** | 24/24 |

Resultados completos em JSON: `verificacao\caos-evento-resultado-corr.json`, `caos-evento-resultado-corr-soak.json` e `caos-evento-resultado-corr78.json` (repetição de 7 e 8); consola: `verificacao\correcoes\caos-evento-1-8.txt`, `caos-evento-6-soak.txt`, `caos-evento-7-8-repeticao.txt`.

*«(1.ª execução)» = executada na cadeia completa e substituída pela repetição indicada: o cenário 8 falhou aí por um defeito do teste (ver 9.1); o 7 passou nas duas.*

## 7. Mudanças de comportamento que o operador deve conhecer

- `MIN_FINISH_S` passou de 25 para **35 s** (também no modo individual com login: um resultado abaixo de 35 s é recusado). Fisicamente só a andar são 30,5 s; os jogadores reais fazem ≥ 55 s.
- `GONE_AFTER_S` de 45 para **150 s** e novo `PURGE_AFTER_S` (**30 min**): um ecrã bloqueado já não perde o lugar; em contrapartida, quem desaparece de vez fica na lista (cinzento) até ao fim — o anfitrião pode removê-lo com ×.
- O servidor passa a gravar `DATA_DIR\rooms.json` (modo 0600, contém a chave do anfitrião e os `pid`): **apagar com o servidor parado antes do evento**; `PERSIST_ROOMS=0` desliga.
- O ranking e o estado do ecrã principal usam o **id público** (`pub`); `host:kick` também. Qualquer ferramenta externa que usasse `ranking[].id` como `pid` deixa de funcionar (só os testes antigos o faziam e foram atualizados).
- `finish` exige que o servidor tenha visto o jogador junto à casa (ou uma reconexão a meio da ronda). Um cliente que nunca enviou progresso recebe `finish:reject not_done`.
- nginx: as zonas de limites e o `upstream` vêm no ficheiro do site; **se já tinhas a linha `limit_req_zone … fibra_auth … rate=30r/m` no `nginx.conf`, apaga-a** (zona duplicada = erro no `nginx -t`). `worker_connections 4096` e `worker_rlimit_nofile` têm de ser postos no `nginx.conf` principal (comandos no `DEPLOY.md` §4.5).
- **Sala fixa (novo):** `FIXED_ROOM` por omissão `DSTELECOM` (também em desenvolvimento; `FIXED_ROOM=off` volta aos códigos aleatórios). Com sala fixa só existe uma sala (`MAX_ROOMS` deixa de contar), ela é criada no arranque e nunca é apagada, e as salas aleatórias antigas do `rooms.json` são ignoradas.
- **`HOST_TOKEN` obrigatório na Internet** (`NODE_ENV=production` ou `PUBLIC_URL` https; ≥ 12 caracteres de `[A-Za-z0-9._~-]`): sem ele o servidor **recusa arrancar** (exit 1) com a sala fixa; numa rede local só avisa e qualquer ecrã é anfitrião. O token e a chave passaram a ir no **fragmento**: `/host#t=TOKEN`, `/host#r=SALA&k=CHAVE` (`?t=`/`?r=&k=` continuam aceites).
- `/host?nova=1` com sala fixa já não «cria sala nova»: com o token limpa as sobras de um ensaio (só desligados, nunca durante uma corrida). O atalho `GET /<código>` só redireciona para salas que existem (ou a fixa) e para 4 letras.
- `docker-compose.yml`: `DATA_DIR=/data` é forçado (um `DATA_DIR` no `.env` deixa de mandar), `restart: always`, `init`, `ulimits`, `container_name: fibra-pai-natal`.

## 8. Revisões independentes (duas, só de leitura) feitas antes de fechar — e o que mudou por causa delas

Pedi a dois revisores independentes (sem acesso para editar nem para correr os testes) que atacassem as alterações: um ao código (servidor, auth, cliente, host) e outro à configuração de deploy que não consigo executar aqui (nginx, compose, Dockerfile, pm2). Nenhum encontrou problemas ALTOS no código; o de deploy encontrou um ALTO na documentação do certbot. Tudo o que fazia sentido foi corrigido **antes** da corrida final dos testes:

| Achado | Gravidade | O que fiz |
|---|---|---|
| Certbot: `certbot --nginx` não "recria" o bloco 443 (acrescenta-o ao bloco da porta 80, que já redireciona tudo → ciclo de redirecionamentos) | ALTO (doc de deploy) | Fluxo em **dois passos** (`deploy/nginx-http-only.conf` → `certbot certonly --webroot` → `deploy/nginx.conf`); o `nginx.conf` deixou de depender de ficheiros do certbot (`options-ssl-nginx.conf`, `ssl-dhparams.pem`) — `DEPLOY.md` 4.5 |
| Teto global do login gasto por pedidos já recusados (um IP bloqueava todos) | MÉDIO | `limitedAll`: um pedido recusado não gasta quota em nenhum limite; omissões mais prudentes (IP 1000/h, global 3000/h); teste `correcoes-auth` novo |
| Sem `HOST_TOKEN`, 20 ligações ocupam as `MAX_ROOMS` salas | MÉDIO | Aviso alto no arranque (`NODE_ENV=production`) + `.env.example`/`DEPLOY.md` passam a **recomendar** `HOST_TOKEN` e a criar a sala cedo. Nessa altura não o tornei obrigatório; **com a sala fixa DSTELECOM passou a ser obrigatório na Internet** (o servidor recusa arrancar sem ele: linha 21 e secção 9) |
| O restauro mantinha o `lastActive` antigo: sala vazia parada > 10 min era apagada antes de o anfitrião voltar | BAIXO | `lastActive = agora` no restauro (o filtro de 3 h continua a usar o valor gravado); teste novo |
| `missedEnd` só valia com `!p.ws` (ligação "zombie" 15–30 s perdia o `finish`) | BAIXO | `missedEnd = !p.fin`; depois do fim, um tempo posterior ao fim dá `not_racing` ("A corrida já tinha terminado"); 2 testes novos |
| `rkPage` do ranking do ecrã principal nunca voltava a 0 | BAIXO | `rkPage = 0` ao entrar em `ended` |
| Wake Lock libertado pelo sistema só era pedido de novo se houvesse vídeo de reserva | BAIXO | O próximo toque volta a pedi-lo |
| A chave do anfitrião no URL de recuperação fica nos logs do nginx | BAIXO | Link com fragmento `/host#r=SALA&k=CHAVE` (nunca chega ao servidor); `?r=&k=` continua aceite; o log do servidor também usa `#` |
| `HOST=0.0.0.0` com pm2 expõe a porta 3000 (contorna o nginx, deixa forjar `X-Real-IP`) | BAIXO | `.env.example`/`DEPLOY.md`: `HOST=127.0.0.1` com pm2 (o compose já publica só em 127.0.0.1) |
| `$connection_upgrade` pode colidir com outro site da VPS; `curl > /etc/…` sem `sudo tee`; `text/html` repetido em `gzip_types` | BAIXO | `$fibra_ws_upgrade`; `sudo tee`; `text/html` retirado |

Limites e valores do nginx (rajada de 500 handshakes + 100/s, 1500 ligações por IP, login 20/s com rajada 400) foram confirmados como suficientes para 250 telemóveis a reconectar em 3 s atrás do mesmo IP. `nginx -t` continua a ser **o primeiro comando a correr na VPS**.



## 9. Mudança de requisito do dono (9/12): internet móvel 4G/5G e sala fixa DSTELECOM

### 9.1 Internet móvel (4G/5G), não Wi-Fi

O evento é jogado com os dados móveis de cada pessoa contra a VPS (HTTPS). O que isso muda e como ficou:

| Característica da rede móvel | Como está tratado | Prova |
|---|---|---|
| **CGNAT**: muitos telemóveis com o MESMO IP público | Nenhum limite por IP é baixo: nginx `/ws` com rajada de 500 e 1500 ligações por IP; login com `AUTH_IP_REQ_PER_HOUR=1000` (5/h por email protege cada caixa); o Node não limita por IP. Documentado em `DEPLOY.md` §4.5/§4.7 e `.env.example`. | cenário 8: 250 telemóveis do mesmo IP (127.0.0.1); `correcoes-auth` «200 pedidos de código do MESMO IP: 200 aceites» |
| **Latência de 100–500 ms, jitter, perdas** | O jogo corre no telemóvel e o servidor só valida; relógio do servidor corrigido pela latência medida; `finish` tolera 3 s; `GONE_AFTER_S` 150 s e janela de graça de 120 s. | cenário 8: latência do servidor descontada a rede simulada + latência vista pelo telemóvel |
| **Troca de antena/IP, túneis**: a ligação cai ou fica "aberta" mas morta | Vigia de 10 s (nada recebido → refaz a ligação), recuo 0,3–3 s com variação, `visibilitychange`/`pageshow`/`online` e, novo, `navigator.connection.change`; o servidor expulsa as ligações que não respondem ao ping (15 s) e deixa voltar o mesmo jogador (`pid`). | cenário 8: trocas de antena (reset) e «sem rede sem saber» (blackhole) com recuperação medida |
| **Descarga inicial** em planos limitados | HTML + Phaser ≈ 350 KB com brotli (1,3 MB sem), `ETag`/304, Phaser imutável 1 ano, mp3 com `Range` e cache de 1 dia. | cenário 8: tamanho na rede e 304 ao reabrir; `correcoes-servidor` (compressão/cache) |
| **Poupança de dados / baixo consumo** | Só se resolve com pedido às pessoas (anúncio): documentado em `DEPLOY.md` §4.7 e §5b. | — |

**Cenário 8 do `caos-evento.mjs`** (novo): 250 jogadores atrás do mesmo IP, corrida completa. Cada telemóvel simulado passa por uma camada de rede móvel **por mensagem e por direção**: 150–400 ms de ida e volta com jitter ±30 %, 2 % de perdas (uma perda é uma retransmissão TCP: a direção pára 0,3–1,2 s e as mensagens seguintes esperam, **em ordem**), 10 % dos telemóveis trocam de antena a meio da corrida (a ligação cai 1–8 s, metade deles duas vezes; as tentativas de ligar falham até o rádio voltar, com o recuo do `index.html`) e outros 10 % ficam «sem rede sem saber» (a ligação continua aberta dos dois lados mas nada passa durante 4–20 s; os pongs do protocolo também ficam presos; com ≥ 10 s de silêncio o vigia do telemóvel refaz a ligação). A latência do servidor mede-se descontando a ida simulada.

**Nota sobre a 1.ª execução (cadeia completa, em série com os outros cenários): este cenário FALHOU por um defeito do TESTE, não do servidor.** O cenário 7 deixava o bot «Batoteiro» a reconectar para sempre; como a sala passou a ter o mesmo nome (`DSTELECOM`) e o cenário 8 usa a mesma porta, esse bot entrou como 251.º jogador e falharam 3 verificações de contagem (251 ligados, 251 linhas no ranking, sala com 251 jogadores); todas as outras passaram. Corrigido (`cheat.close()` no fim do cenário 7) e **repetida a sequência 7 + 8 num só processo** — resultados abaixo (`verificacao\correcoes\caos-evento-7-8-repeticao.txt`, `caos-evento-resultado-corr78.json`).

**Resultado da repetição: PASSOU (24/24 verificações)** — internet móvel 4G/5G simulada (150-400 ms, jitter ±30 %, 2 % de perdas, cortes de rede) com 250 jogadores atrás do mesmo IP

| Medida | Resultado |
|---|---|
| Cortes de rede induzidos a meio da corrida | 63 (38 trocas de antena, 25 «sem rede sem saber»); **todos recuperaram** com o mesmo jogador e o progresso intacto |
| Recuperação depois de a rede voltar | mediana 973 ms · p95 3139 ms · máximo 3786 ms |
| Ligações refeitas pelo vigia de 10 s | 12 |
| Perdas simuladas (retransmissões que param a direção 0,3–1,2 s) | 3123 |
| Latência do **servidor** (descontada a rede simulada), 6108 medições | p50 7,3 · p95 16,2 · **p99 26,9** · máx 416,7 ms |
| Latência vista pelo telemóvel (com a rede móvel simulada) | p50 307 · p95 763 · p99 1221 ms |
| Servidor | CPU média 8 % (pico 21,8 %) · RSS 78,3 → pico 81,5 MB · atraso máximo do ciclo 96 ms |
| Ligações caídas pelo servidor por engano / erros WS / rejeições | 0 / 0 / 0 |
| Descarga inicial de um telemóvel (brotli) | HTML 71 KB + Phaser 270 KB = **341 KB**; ao reabrir a página: HTML 304, Phaser 304 (0 bytes) |
| Resultados no ranking | 250 de 250 terminaram; 0 resultados perdidos; 0 pontuações erradas |

**O que este cenário NÃO prova:** o simulador corre no mesmo PC do servidor e distorce mensagens ao nível da aplicação; não reproduz tempos limite de NAT das operadoras, largura de banda limitada, TLS/Cloudflare, nem redes que bloqueiam WebSocket. Continua a ser obrigatório o **ensaio com telemóveis reais por 4G/5G de várias operadoras** (`DEPLOY.md` §5b).

### 9.2 Sala fixa DSTELECOM — comportamento exato

| Quem | O que faz | Resultado |
|---|---|---|
| Qualquer pessoa com `…/?sala=DSTELECOM` (ou `/dstelecom`) | entra como jogador (com login, se estiver ligado) | entra mesmo antes de a TV abrir (a sala existe desde o arranque); `dstelecom`, `DS-Telecom`, ` DsTelecom ` e `dstelecóm` dão no mesmo |
| TV com `/host#t=TOKEN` | assume a sala | `h:ready` com a mesma chave e os jogadores já presentes; uma TV anterior fica «substituída por outra janela» (4000) |
| TV com o link de recuperação `/host#r=DSTELECOM&k=CHAVE` | assume a sala só com a chave | idem |
| A mesma TV/browser que já abriu antes | `/host` | volta à mesma sala (token e chave ficam no `localStorage`) |
| Intruso: `/host` sem nada, token ou chave errados, sala inventada | `host:create` | `host_token`: não cria, não assume, não vê nada; a TV verdadeira fica ligada |
| Telemóvel a enviar `host:start/end/kick…` | | ignorado (não é anfitrião) |
| TV com `#t=TOKEN&nova=1` (uma vez) | limpa as sobras de um ensaio | só saem jogadores **desligados**; ligados ficam; durante uma corrida não faz nada |

**Se o token se perder** (R12 do `PLANO-EVENTO.md`): (1) o botão *🔑 Link de recuperação* de um `/host` já aberto copia o link com a chave; (2) a chave está no log do servidor da altura em que a sala foi criada (`docker compose logs jogo | grep recuperação`; guarda o link logo nesse dia, os logs rodam); (3) em último caso põe um `HOST_TOKEN` novo no `.env` e reinicia: a sala `DSTELECOM` volta com todos os jogadores e o token novo passa a abri-la — **não é preciso criar sala nova**. **Ensaios**: `FIXED_ROOM=TESTE` e, ao voltar a `DSTELECOM`, a sala de ensaio é ignorada e a do evento começa limpa.

**Decisões tomadas (e porquê):**
- **`DSTELECOM` é o valor por omissão** em todo o lado (também em testes locais); `FIXED_ROOM=off` volta aos códigos aleatórios (e é o que a maior parte dos testes antigos usa, para continuarem a provar esse modo).
- **A sala é criada no arranque**, não pelo primeiro anfitrião: elimina a corrida «quem chega primeiro fica com a sala», deixa os telemóveis entrar antes da TV e faz com que a chave nunca dependa de quem abre `/host` primeiro.
- **`HOST_TOKEN` obrigatório na Internet** com sala fixa (`NODE_ENV=production` ou `PUBLIC_URL` https; o servidor recusa arrancar sem um token de ≥ 12 caracteres `[A-Za-z0-9._~-]`, exit 1, e diz como gerar um): sem ele qualquer pessoa podia abrir `/host` antes de ti. A falha é ao fazer o deploy, não no dia do evento. Numa rede local só avisa.
- **`nova` só limpa desligados**: limpar tudo derrubaria telemóveis ligados; para recomeçar do zero apaga-se o `rooms.json` com o servidor parado.
- **O token e a chave vão no fragmento `#`** (`/host#t=…`): nunca chegam ao servidor nem aos logs do nginx. (`?t=` continua aceite por compatibilidade.)

**Riscos que ficam:** (a) com a sala pública e **sem login**, quem tiver o link entra de qualquer lado (R10): usar o login `@dstelecom.pt` ou remover à mão com ×; (b) o log do servidor imprime a chave da sala: tratar os logs como segredo; (c) uma só sala de cada vez (para outro evento em paralelo: `FIXED_ROOM=off` ou outra instância).

### 9.3 Revisão independente das alterações desta secção

Um revisor independente (só leitura, sem poder correr nada) analisou a sala fixa, o `host.html`, o `index.html` e o cenário 8. **Não encontrou nada de gravidade ALTA**: um intruso sem token nem chave não consegue criar, assumir, limpar nem apagar a sala; `fresh` exige o token e não age durante a corrida; `normRoom` não colide; o atalho `/<SALA>` não apanha `/host`, `/healthz` nem `/api`; todos os usos de `hostWs` aceitam nulo. Dois achados MÉDIOS e nove BAIXOS — **todos tratados antes da corrida final**:

| # | Gravidade | Achado | O que fiz |
|---|---|---|---|
| 1 | MÉDIA | `FIXED_ROOM=` vazio desligava a sala fixa em silêncio (códigos aleatórios e `/host` aberto a todos); a falha rápida só valia com `NODE_ENV=production` | Vazio = valor por omissão (só `off`/`none`/`0`/`false`… desligam). A falha rápida vale também com `PUBLIC_URL` https. Testes: «FIXED_ROOM vazio…», «PUBLIC_URL https… sem HOST_TOKEN recusa arrancar» |
| 2 | MÉDIA | A sala pública existe desde o arranque e, sem login, um script pode enchê-la de «jogadores» (o `HOST_TOKEN` protege o controlo, não a entrada) | Documentado em `DEPLOY.md` (4.3 e plano B de 5b): ligar o login `@dstelecom.pt`; em emergência, mudar `FIXED_ROOM` para outro nome (o token continua obrigatório). **Não** pus um teto por IP no `join`: com CGNAT bloquearia pessoas reais |
| 3 | BAIXA | Um token com `+`, `/`, `=` ou `&` nunca abria a sala por `/host#t=…` (o endereço estraga-o) | O servidor só aceita `[A-Za-z0-9._~-]{12,}` (na Internet recusa arrancar com outro formato). Teste: «HOST_TOKEN com caracteres que o endereço estraga…» |
| 4 | BAIXA | `nova` apagava a chave guardada no browser antes de o servidor aceitar o pedido | Já não apaga. Teste: «"nova" sem token… NÃO apaga a chave guardada» |
| 5 | BAIXA | Cada reinício recomeçava o relógio de purga (30 min) de quem já estava desligado | O `goneSince` guardado é mantido. Teste: «depois de um reinício, quem estava desligado há > 30 min é purgado» |
| 6 | BAIXA | A chave da sala só aparecia no log de criação (um contentor novo não tem esse log) | A linha de recuperação também sai no arranque da sala restaurada. Teste incluído no «kill -9 e reinício» |
| 7 | BAIXA | Um `rooms.json` ilegível, ou de outra `FIXED_ROOM`, era reescrito 300 ms depois sem cópia | Cópias `rooms.json.ilegivel-…` / `rooms.json.ignorado-…`. Dois testes |
| 8 | BAIXA | `{"toString":1}` em `room`/`name`/`pid`/`token`/`key`/`id` lançava uma exceção (com stack no log) a cada mensagem | `str()` só aceita strings e números. Testes: `correcoes-servidor` e `caos` 7a (3 mensagens novas) |
| 9 | BAIXA | O QR era regenerado a cada pedido (DoS barato no único fio do jogo; o nginx não limita `/`) | Cache em memória (50 entradas). Teste: o mesmo SVG, vindo da cache |
| 10 | BAIXA | `navigator.connection` `change` dispara também por variações de rtt/downlink e refaria ligações saudáveis numa célula congestionada | Só reage quando muda o **tipo** de rede (wifi/4g/3g…). Teste com Chromium: sem mudança 0 `wake()`, com 4g→3g 1 |
| 11 | BAIXA | Cenário 8: «o progresso nunca recuou» passava por vacuidade; o blackhole nunca deixava um socket zombie no servidor; o nome prometia «mesmo IP» | Cobertura mínima (≥ 50 % dos cortes medidos); os sockets abandonados ficam **abertos** no servidor (zombie) e mede-se que o servidor os fecha (4000 ao voltar o mesmo jogador, ou o ping); texto corrigido (o nginx não faz parte do teste) |

Aceite como limitação (já dito em 9.1): o simulador não reproduz `online`/`wake()` (cobertos em `correcoes-cliente`, com Chromium real) nem tempos limite de NAT reais, e a «latência do servidor» medida inclui o atraso do próprio processo de teste.

**O que a bateria final apanhou (defeito meu):** a 1.ª execução de `correcoes-cliente` deu 51/52. A pílula «Sala DSTELECOM» encheu a barra do topo do ecrã principal; no 1.º clique o botão «Ativar som e narração» passa a «Som ligado» (mais estreito) e a barra reorganizava-se entre o rato premir e largar — o botão 🔑 fugia debaixo do rato. Corrigido com largura fixa no botão do som (`#btnSound`); a repetição passou.

## 10. Mapa de código (ficheiro e linhas na versão final)

Calculado por script sobre os ficheiros finais (os números de linha das tabelas acima foram retirados porque qualquer edição os desatualiza).

| Correção | Ficheiro | Linhas (versão final) |
|---|---|---|
| Configuração (todas as variáveis: `MAX_PLAYERS`, `GONE_AFTER_S`, `PURGE_AFTER_S`, `FINISH_GRACE_S`, `MIN_FINISH_S`, `MAX_ROOMS`, `HOST_TOKEN`, `FIXED_ROOM`, `JOIN_TIMEOUT_S`, `WS_PING_S`, `DATA_DIR`) | `server/server.mjs` | 63-83 |
| Sala fixa: normalização do código e `FIXED_ROOM` | `server/server.mjs` | 46-61 |
| Internet (`NODE_ENV=production` ou `PUBLIC_URL` https) + sala fixa sem `HOST_TOKEN` válido: recusa arrancar | `server/server.mjs` | 87-92 |
| Salas: `pruneRooms`, `newRoom` (sala fixa e aleatória), `freshRoom` ("nova") | `server/server.mjs` | 160-182 |
| Tolerância a desligados: `isGone`, `isPurgeable` | `server/server.mjs` | 188-189 |
| Ids públicos (`uniquePub`, `pubPlayer`, `hostState`, `playerState`) | `server/server.mjs` | 198-233 |
| Nomes: `clip` (por caracteres visíveis) e `cleanName` | `server/server.mjs` | 140-146 |
| Ronda: `startRound`, `endRound` (`missedEnd`), `amendResults` (janela de graça), `newRound` | `server/server.mjs` | 258-303 |
| Entrada na sala: `onJoin` (código normalizado, reconexão, fantasmas, `offDuring`) | `server/server.mjs` | 307-333 |
| Resultado: `onFinish` (validação F3, janela de graça) e `checkEnd` | `server/server.mjs` | 343-372 |
| Anfitrião: `onHost` (token/chave, sala fixa, `already_host`, `fresh`) | `server/server.mjs` | 375-409 |
| Persistência: `snapshot` e `restoreRooms` | `server/server.mjs` | 416-457 |
| Handlers globais (`uncaughtException`, `unhandledRejection`) | `server/server.mjs` | 459-464 |
| WebSocket: timeout sem `join`, limites de mensagens, fecho e batimento (`WS_PING_S`) | `server/server.mjs` | 467-502 |
| Relógio do servidor (a 4 Hz) e a sala fixa que nunca é apagada | `server/server.mjs` | 506-526 |
| Estáticos: brotli/gzip em memória, ETag/304, Phaser versionado, `sendFile` com `pipeline` | `server/server.mjs` | 538-597 |
| HTTP: rotas (`/qr/<SALA>.svg`, atalho `/DSTELECOM`, `/healthz`), `keepAliveTimeout`, `upgrade` | `server/server.mjs` | 599-650 |
| Arranque: restaurar salas, criar a sala fixa, banner, SIGTERM | `server/server.mjs` | 660-681 |
| Auth: limites por IP/email/global (`limitedAll`, `refund`, `clientIp`, o pedido de código) | `server/auth.mjs` | 96-149 e 182 |
| Auth: `readToken`/`userFromReq` (cookie malformado) | `server/auth.mjs` | 66-81 |
| Auth: SMTP com pool e tempos limite (`createTransport`), resposta aos 5 s, `auth.json` corrompido | `server/auth.mjs` | 110, 187, 49 |
| Telemóvel: `MP.room` (código normalizado) e objeto `MP` (`open`, `dead`, `wake`, `ping`, `no_room`) | `index.html` | 449-508 |
| Telemóvel: Wake Lock (`Awake`) e vídeo de reserva | `index.html` | 626 |
| Telemóvel: desbloqueio de áudio iOS, `visibilitychange`/`pageshow`/`online` e `navigator.connection` | `index.html` | 658-672 |
| Telemóvel: aviso de rotação por sistema e "jogar na vertical" | `index.html` | 25 |
| Telemóvel: `cleanName`, `AUTH.cfgTry`/`meTry` | `index.html` | 163 |
| Ecrã principal: CSS do lobby (denso, código da sala `.long`/`.xlong`, pílula) | `host.html` | 44-48 |
| Ecrã principal: `readUrlCreds` (`#t=`, `#r=&k=`, `nova`), `connect`, `deadHost`, 4000 | `host.html` | 410-442 |
| Ecrã principal: `showRoom` (nome da sala), `renderLobby` (denso), `HostAwake` | `host.html` | 465 |
| nginx: zonas de limites, `/ws`, login, gzip | `deploy/nginx.conf` | 23-107 |
| nginx só HTTP (passo 1 do certbot) | `deploy/nginx-http-only.conf` | 7 |
| Docker (restart, healthcheck, ulimits), pm2 (sem `max_memory_restart`) | `docker-compose.yml` | 13 |
| Testes: sala fixa no servidor (S1) | `server/test/correcoes-servidor.mjs` | 208-303 |
| Testes: sala fixa no ecrã principal e no telemóvel (secção 9) | `server/test/correcoes-cliente.mjs` | 305 |
| Testes: cenário 8 (rede móvel) e classe `Bot` com rede simulada | `server/test/caos-evento.mjs` | 627 (s8), 137 (Bot.netDelay/netCut/deadNet) |
