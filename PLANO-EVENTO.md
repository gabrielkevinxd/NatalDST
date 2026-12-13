# Plano do evento de Natal — «Fibra ótica na casa do Pai Natal»

**Objetivo:** ~200 pessoas a jogar **ao mesmo tempo, numa só sala (`DSTELECOM`)**, cada uma no seu telemóvel (iPhone ou Android), **pela internet móvel (4G/5G)** e não pelo Wi-Fi do local, com o ecrã grande (TV/projetor) a mostrar a corrida e o ranking. **Não pode cair a meio.**

Este plano é para o dono do projeto e para a equipa. Histórico: versão de 9/12; revista no mesmo dia (evento só em 4G/5G; sala fixa `DSTELECOM`); **revista outra vez depois de as correções do código terminarem e serem verificadas** (fonte: `verificacao\correcoes-evento-relatorio.md`). Todas as etiquetas «[A CONFIRMAR APÓS CORREÇÕES]» anteriores foram resolvidas abaixo. **O que continua por provar** está marcado **[POR PROVAR NO ENSAIO]** e entra na tabela da secção 4 e no cronograma da secção 2.

A data do evento ainda não foi dada: tudo está contado em **dias antes do dia D** (D-5 = cinco dias antes). Preencham aqui assim que souberem:

> **Dia D: ____ / ____ / 2026 · Hora da corrida (H): ____ : ____ · Local: ______________________**
> **Domínio do jogo: ________________________ · Link completo: ________________________/?sala=DSTELECOM**

Legenda: **[FEITO]** = corrigido e provado por teste automático no PC de desenvolvimento · **[POR PROVAR NO ENSAIO]** = só se prova com aparelhos/rede/servidor reais (iPhone real, nginx/Docker/Cloudflare reais, operadoras reais, SMTP real).

---

## 1. Resumo: o que já está provado e o que ainda pode falhar

### 1.1 Provado depois das correções (testes automáticos, máquina local)

Resultado global do relatório de correções: **tudo passa.**

| Suite | Verificações | Resultado |
|---|---|---|
| `e2e-auth` (login) | 53/53 | OK |
| `correcoes-servidor` (persistência, kill -9, janela de graça, F3–F6, sala fixa, estáticos, descritores) | 85/85 | OK |
| `correcoes-auth` (cookie, NAT de 200, SMTP lento/morto) | 19/19 | OK |
| `correcoes-cliente` (rotação, áudio iOS, Wake Lock, zombie, host com 300 fichas, token, paginação) | 54/54 | OK |
| `e2e-individual` | 14/14 | OK |
| `e2e-toque` (iPhone SE emulado) | 9/9 | OK |
| `e2e-grupo` (ecrã principal + 5 telemóveis, 2 rondas, **servidor morto e reiniciado com browsers reais**) | 60/60 | OK |
| `caos-evento` com 250 jogadores: cenários 1, 2, 2b, 2c, 3, 4, 5, 6 (soak 30 min), 7, 8 | 10/10 cenários | OK |

**Números principais (250 jogadores, uma sala, corrida completa):**

| O quê | Resultado |
|---|---|
| Servidor | **≈ 8 % de 1 núcleo** (pico 21,8 %) e **≈ 82 MB** (78 → 81,5 MB); maior pausa do ciclo 96 ms |
| **Rede móvel 4G/5G simulada** (cenário 8: 150–400 ms, jitter ±30 %, 2 % de perdas, 10 % a trocar de antena, 10 % «sem rede sem saber», todos atrás do **mesmo IP**) | **250/250 terminaram, 0 resultados perdidos, 0 pontuações erradas**; 63 cortes de rede (38 trocas de antena + 25 «sem rede sem saber») **todos recuperaram** com o mesmo jogador e o progresso intacto |
| Recuperação depois de a rede voltar | mediana **0,97 s**, p95 3,1 s, máximo 3,8 s |
| **Latência do servidor** (descontada a rede simulada) | p50 7,3 ms · p95 16,2 ms · **p99 26,9 ms** (máx 416 ms) |
| **Latência vista pelo telemóvel** (com a rede móvel simulada) | p50 307 ms · p95 763 ms · **p99 ≈ 1,2 s** |
| **Descarga inicial** por telemóvel | HTML 71 KB + Phaser 270 KB = **341 KB (≈ 350 KB com brotli)** — antes 1,3 MB. **Ao reabrir: 304 (0 bytes)** |
| **`kill -9` a meio da corrida (cenário 5, 250 jogadores)** | **Recupera a mesma sala `DSTELECOM`**, os jogadores voltam com o mesmo jogador, quem já tinha terminado mantém o resultado, e outros ainda conseguem terminar. O servidor reinicia em ≈ 0,4 s (teste com 6 telemóveis) |
| Quedas de rede de 20 % (30–60 s) a meio | Voltam sem duplicados; a ronda **espera** por quem caiu 55 s (cenário 2b); se fechar antes, o resultado é aceite até **120 s** depois (cenário 2c) |
| TV cai e volta | Mesma sala, mesma chave; corrida continua |
| Soak de 30 min com 250 ligados | 0 fechos inesperados, memória estável |
| Flood / entradas inválidas / batota | 0 salas criadas por intrusos; sockets sem `join` fechados em ≤ 10 s; `finish` sem progresso recusado |
| Ecrã principal com **300** fichas | Cabem em 1080p (modo denso); ranking pagina sozinho |

**Valores de configuração que ficaram:**

| Variável | Valor | Efeito |
|---|---|---|
| `MAX_PLAYERS` | **300** | A sala cheia sacrifica o fantasma mais antigo em vez de recusar uma pessoa real |
| `GONE_AFTER_S` | **150 s** | Um desligado deixa de bloquear o fim da ronda só ao fim de 150 s |
| `PURGE_AFTER_S` | **30 min** | Quem desaparece de vez é apagado da sala só ao começar/repetir a ronda e só depois deste tempo |
| `FINISH_GRACE_S` | **120 s** | O resultado de quem estava desligado quando a ronda fechou ainda é aceite |
| `MIN_FINISH_S` | **35 s** | (era 25 s; só a andar são 30,5 s; jogadores reais fazem ≥ 55 s) |
| `FIXED_ROOM` | **`DSTELECOM`** | Sala criada no arranque, nunca apagada; o código aceita `dstelecom`, `DS-Telecom`, etc. |
| `HOST_TOKEN` | **obrigatório na Internet**: ≥ 12 caracteres `[A-Za-z0-9._~-]`; o servidor **recusa arrancar** sem ele (`NODE_ENV=production` ou `PUBLIC_URL` https) | Só quem tem o token ou a chave assume a sala |
| `MAX_ROOMS` | 20 (não conta com a sala fixa) | |
| Login | IP 1000/h, verificações 4000/h, **email 5/h**, global 3000/h | Compatível com CGNAT e 200 no mesmo IP |
| `DATA_DIR/rooms.json` | gravado de 2 em 2 s e ao parar; modo 0600 (contém a chave do anfitrião e os `pid`) | Restaura a sala no arranque |

**Links úteis:** telemóveis: `https://DOMINIO/?sala=DSTELECOM` (ou o atalho **`/dstelecom`**). TV: `https://DOMINIO/host#t=TOKEN` (o `#` nunca chega ao servidor nem aos logs). Recuperação: botão **🔑 Link de recuperação** (`/host#r=DSTELECOM&k=CHAVE`).

### 1.2 Pergunta do dono: «Aguenta 180 pessoas na VPS?»

**Sim.** O limite de 300 está bem acima de 180, e **250 jogadores** usaram **≈ 8 % de um só núcleo e ≈ 82 MB** de memória, com 0 mensagens perdidas e **p99 do servidor de 22–27 ms** mesmo com a rede móvel simulada. Para 180 há **muita folga** (cerca de 4× em CPU).

- **Requisito mínimo da VPS:** **1 vCPU e 1–2 GB de RAM** (o jogo, sozinho, cabe em 512 MB; o resto é para o nginx/Docker e a margem). **Recomendado para o evento: 2 vCPU e 2 GB.**
- **Largura de banda:** a entrada de 200 pessoas ≈ 200 × 0,35 MB ≈ **70 MB em 2 min** (≈ 5 Mbit/s); durante a corrida ≈ 170 KB/s no total. Qualquer VPS normal aguenta.
- **O que ainda NÃO está provado: a VPS real.** Todos os números são de uma máquina local (com 16 processadores). A VPS partilhada, o TLS/nginx/Cloudflare e a internet entre as pessoas e a VPS só se medem lá. **Por isso, antes do ensaio com telemóveis reais, correr o teste de carga contra a VPS real pela internet (M3).** *Nota: os scripts `caos-evento.mjs` e `carga-100.mjs` arrancam o seu próprio servidor local e ainda não aceitam um endereço remoto — é preciso acrescentar essa opção (alteração pequena, só aos scripts de teste, não ao jogo). Alternativa provisória: correr o mesmo teste dentro da própria VPS (mede o servidor e a máquina, mas não a internet nem o nginx).*

### 1.3 Riscos que restam (ordenados por gravidade para o evento)

| # | Risco | Estado depois das correções |
|---|---|---|
| R1 | **Cobertura e capacidade 4G/5G no local** com ~200 pessoas na mesma sala (cave/betão, 4 operadoras, célula congestionada) | **[POR PROVAR NO ENSAIO]** — nunca foi medido; é o maior risco. Secção 3 e M7 |
| R2 | Limite de jogadores | **[FEITO]** `MAX_PLAYERS=300`; fantasmas sacrificados; 301.º recebe «sala cheia» (testado) |
| R3 | Ecrã apagado no lobby/ronda tira a pessoa da sala | **[FEITO]** no servidor (150 s de tolerância, purga só aos 30 min, volta com o mesmo jogador e sem `late`) e no cliente (Wake Lock no 1.º toque + **vídeo mudo de reserva** onde não há API; reconexão ao voltar). **Wake Lock em iPhone real [POR PROVAR NO ENSAIO]** (só testado em Chromium emulado) |
| R4 | Reinício do servidor perde tudo | **[FEITO]** `rooms.json` + restauro (kill -9 com 250 recuperados). O telemóvel espera **60 s** («a sala está a ser restaurada») antes de desistir. **Continua a ser um risco** (as ligações caem uns segundos): só reiniciar em último caso |
| R5 | Login: cookie derruba o processo; limites por IP; SMTP | **[FEITO]** cookie malformado → `{"ok":false}`; 200 pedidos do mesmo IP aceites (antes: 20 + 180× 429); SMTP responde ao fim de 5 s; reenvio dá o **mesmo** código. **SMTP real, entrega e spam [POR PROVAR NO ENSAIO]** |
| R6 | Ligação «zombie» (mudança de antena, cave) | **[FEITO]** vigia de 10 s; reabre ao voltar ao primeiro plano/`online`/mudança de tipo de rede; no cenário 8, 63 cortes recuperaram (mediana 0,97 s). **Operadoras reais [POR PROVAR NO ENSAIO]** |
| R7 | A ronda fecha «com todos a zero» num corte longo | **[FEITO]** `GONE_AFTER_S=150`; já **não** fecha por «todos desligados» com o anfitrião ligado; janela de graça de 120 s |
| R8 | **iPhone nunca testado** (áudio mudo, rotação, Wake Lock) | **Corrigido em emulação** (desbloqueio de áudio ao nível do DOM; aviso de rotação por sistema; «Toca aqui para ativar o som»; modo «jogar na vertical» como último recurso). **iPhone real [POR PROVAR NO ENSAIO]** — 5 min num iPhone confirmam ou não |
| R9 | A corrida demora até 12 min por um retardatário | **Não corrigido (decisão de produto):** o anfitrião tem **«Encerrar corrida»** (2 toques); quem fica desligado > 150 s deixa de bloquear; limite de 12 min |
| R10 | Batota e abuso | **Parcial.** `MIN_FINISH_S=35`, o servidor tem de ter visto o jogador junto à casa, id público ≠ `pid` secreto, 0 salas criadas por intrusos. **Continua possível** um cliente alterado enviar progresso falso (só um simulador no servidor o impediria) e, **sem login, quem tiver o link entra de qualquer lado**. Mitigação: login `@dstelecom.pt`; o anfitrião remove à mão com × e desqualifica à mão |
| R11 | Carregamento lento em Android fraco | **Melhorado:** 341 KB brotli + cache (≈ 2 s em 4G bom, 13–17 s em Android fraco com 4G congestionada). **Não há ecrã de carregamento** (não feito: risco a dias do evento) → avisar «espera, está a carregar» |
| R12 | Token do anfitrião perdido ou PC morto | **[FEITO]** ver secção 6.6: o botão 🔑, o log do servidor e, em último caso, **pôr um `HOST_TOKEN` novo no `.env` e reiniciar** (a sala volta com todos os jogadores). **Não é preciso criar sala nova** |
| R13 | A TV/PC do anfitrião fica sem internet | Cabo + **4G próprio de reserva** (secção 3.6). **Failover [POR PROVAR NO ENSAIO]** |
| R14 | **nginx, Docker e Cloudflare reais** | **[POR PROVAR NO ENSAIO]** — nunca correram nos testes; `nginx.conf` revisto à mão. **`sudo nginx -t` é o primeiro comando a correr na VPS** (DEPLOY.md §4.5) |
| R15 | **Recarregar a página (iOS) recomeça o nível** | **Não corrigido** (mexe na cena de jogo). Mitigação: Wake Lock e reconexão reduzem as recargas; **pedir a todos que NÃO recarreguem** |
| R16 | Browsers internos (WhatsApp/Instagram), gestos de borda, teclado iPhone, aurora em Android fraco | **Não corrigidos** (médios, só se provam em aparelho real). Cobertos pela matriz da secção 4 |

> **Regra de ouro:** com o código congelado em D-5, **não reiniciar o servidor com o jogo a decorrer** (agora sobrevive, mas as ligações caem), **não mudar nada** e **fazer o ensaio no local com 4G de cada operadora** (R1) e **telemóveis reais** (R8).

---

## 2. Cronograma (contado para trás a partir do dia D)

Calendário de referência: **14 dias** entre hoje e o dia D (D = 23/12). **As correções do código já estão feitas (M1 cumprido)**, o que liberta tempo. Se tiverem menos de 14 dias, ver «Calendário comprimido».

| Marco | Dia | Se D = 23/12 | Se D = 22/12 | O que se faz | Fica pronto quando… |
|---|---|---|---|---|---|
| **M0** Decisões do dono | D-14 | 9/12 | **hoje** | Dar a data/local, o domínio, o SMTP (ou decidir sem login), o acesso SSH, **o `HOST_TOKEN`** (gerar ≥ 12 caracteres) e a permissão para visitar o local (secção 9) | Os itens da secção 9 respondidos |
| **M1** ~~Correções + regressão local~~ | D-13 | **feito** | **feito** | O ajudante aplicou as correções e a sala fixa; o piloto verificou (`e2e-grupo` 60/60, individual 14/14, caos 10/10) | **Concluído** |
| **M2** Publicação na VPS | D-12 | 11/12 | 10/12 | Seguir `DEPLOY.md`: Docker, `.env` (`PUBLIC_URL`, `HOST_TOKEN`, `FIXED_ROOM=DSTELECOM`, `MAX_PLAYERS=300`, `TRUST_PROXY=1`), **nginx em 2 passos** (`nginx-http-only.conf` → `certbot certonly --webroot` → `nginx.conf`), Cloudflare com proxy, SMTP (se houver login). **Primeiro comando na VPS: `sudo nginx -t`** | `https://DOMINIO/healthz` → `rooms: 1`; `https://DOMINIO/host#t=TOKEN` mostra o QR com `https://…/?sala=DSTELECOM` **sem faixa laranja**; um telemóvel em 4G, Wi-Fi desligado, entra |
| **M3** **Teste de carga contra a VPS real pela internet** | D-11 | 12/12 (sáb.) | 11/12 | Acrescentar aos scripts de teste a opção de **endereço remoto** (hoje arrancam o servidor local) e correr de **outro PC, noutra rede**, com **200 jogadores simulados** (e 250) contra `https://DOMINIO` | 200/200 resultados aceites; ping p99 < 150 ms; 0 erros 429/502/503; CPU e memória da VPS no `/api/stats`; mesmo o **brotli e o 304** vistos de fora |
| **M4** Corrigir o que o M3 mostrou + redeploy | D-10 | 13/12 | 12/12 | Só correções; nada de novidades | Repetir M3 se mudou algo |
| **M5** **Ensaio 1**: 10–20 telemóveis reais **em 4G/5G** | D-9 | 14/12 | 13/12 | Equipa + colegas, **iPhones e Androids**, **Wi-Fi desligado**, **operadoras diferentes** (ideal ≥ 3 por operadora: MEO, NOS, Vodafone, Digi), seguindo a matriz da secção 4. **Obrigatório: 1 iPhone real** (áudio, Wake Lock, rotação) | Matriz preenchida; nenhum «bloqueante» aberto |
| **M6** Corrigir o ensaio 1 | D-8 | 15/12 | 14/12 | Corrigir os bloqueantes (típico: iPhone real, browsers internos) | Repetir nos aparelhos que falharam |
| **M7** **Ensaio geral no local do evento** | D-7 | 16/12 | 15/12 | **No local, com a sala cheia ao máximo possível** (meta ≥ 50; ideal 100+): medir **cobertura e velocidade de cada operadora** (secção 3.2); corrida completa; **lobby de 3 min** com ecrãs a apagar; TV/projetor, som e PC reais com **cabo + 4G de reserva**; **ensaiar a troca para o plano B** | Todos entraram em 4G/5G, a corrida correu, o ranking apareceu; cada operadora cumpre os mínimos da secção 3.2 (ou há plano) |
| **M8** Correções finais | D-6 | 17/12 | 16/12 | Só o estritamente necessário; smoke depois de cada alteração | Smoke verde |
| **M9** **Congelamento de código** | **D-5** | **18/12** | **17/12** | Último deploy. `git tag evento`; **snapshot da VPS A e da B**; cópia do `.env` (com token) e do `data/`. **A partir daqui não há deploys** | Registo da versão congelada na secção 9 |
| D-4 a D-2 | | 19–21/12 | 18–20/12 | Só observar: smoke diário (`/healthz`, `/host#t=…`, 1 telemóvel em 4G em `DSTELECOM`), preparar o servidor de reserva, imprimir QR grande e folhas, aparelhos de reserva e hotspots | Lista da secção 7 por riscar |
| D-1 | | 22/12 | 21/12 | **Ensaio técnico no local** (sem deploy): TV, projetor, som, cabo e 4G de reserva, QR visível ao fundo, **repetir a medição das 4 operadoras**. **Limpar o ensaio** (secção 5.4) | Tudo verde |
| **Dia D** | | **23/12** | **22/12** | Secção 7 | |

### Calendário comprimido (se o dia D estiver a menos de 14 dias)

- **Dia D em 18/12 (9 dias):** M2 e M3 em paralelo (hoje e amanhã); M5 em 12–13/12; **M7 no local em 15/12**; congelar a **16/12**.
- **Menos de 7 dias:** **desligar o login**, VPS → ensaio 1 com 10 telemóveis reais em 4G (com 1 iPhone) → **visita ao local com as 4 operadoras**.
- **A visita ao local com medição 4G/5G não é opcional**: é o único teste que mede o risco R1.

---

## 3. Rede móvel 4G/5G

**Decisão do dono:** o evento não é pelo Wi-Fi. Cada pessoa joga com os **seus dados móveis (4G/5G)** contra a VPS. O servidor aguenta e a rede móvel está **simulada** (cenário 8); **a cobertura e a capacidade das operadoras no local ainda não foram medidas [POR PROVAR NO ENSAIO].**

### 3.1 O que acontece na rede móvel e como o jogo reage (depois das correções)

| Característica | Como está tratado | Estado |
|---|---|---|
| **CGNAT** (muitos telemóveis no mesmo IP) | Nenhum limite por IP é baixo: nginx `/ws` com **rajada de 500** e **1500 ligações por IP**; login por **email 5/h** (o que protege cada caixa) e **1000/h por IP**; o Node não limita por IP. Nota: **não se pode bloquear um IP «abusivo» sem apanhar dezenas de pessoas** | **[FEITO]** (cenário 8: 250 atrás do mesmo IP; login: 200 pedidos do mesmo IP aceites). **CGNAT real [POR PROVAR NO ENSAIO]** |
| **Latência 100–500 ms, jitter, perdas** | O jogo corre no telemóvel; o servidor só valida; o relógio da corrida é do servidor, corrigido pela latência medida; `finish` tolera 3 s | **[FEITO]** (p99 do servidor 26,9 ms; p99 no telemóvel ≈ 1,2 s) |
| **Troca de antena/IP, túneis, elevadores, «sem rede sem saber»** | Vigia de 10 s (nada recebido → refaz a ligação); reabre ao voltar ao primeiro plano (`visibilitychange`/`pageshow`/`online`) e quando muda o **tipo** de rede (`navigator.connection`); recuo 0,3–3 s com variação; o servidor espera **150 s** e aceita o resultado até **120 s** depois do fim | **[FEITO]** (63 cortes, todos recuperaram; mediana 0,97 s, máx 3,8 s). **[POR PROVAR NO ENSAIO]** em telemóveis reais |
| **Descarga inicial** | **≈ 350 KB com brotli** (1,3 MB sem compressão); `ETag`/304; Phaser imutável 1 ano; ao reabrir não se descarrega nada; vozes só sob pedido | **[FEITO]** |
| **Wi-Fi do telemóvel a atrapalhar** | Pedir a todos que o desliguem (anúncio) | Operacional (secção 7.4) |
| **Poupança de dados** (iPhone «Modo de dados reduzido», Android «Poupança de dados») | Pedir para desligar (documentado em `DEPLOY.md` §4.7) | Operacional |
| **IPv6/NAT64** | O domínio tem de abrir nas duas famílias: Cloudflare com proxy e «IPv6 Compatibility» | **[POR PROVAR NO ENSAIO]** |
| **Redes que bloqueiam WebSocket** (empresariais, portais cativos) | Em 4G não é o caso comum; testar nos telemóveis de empresa (MDM) | **[POR PROVAR NO ENSAIO]** |

### 3.2 Cobertura das operadoras no local (obrigatório no M7 e no D-1)

**Tarefa:** com a sala vazia (visita prévia) e depois **cheia (M7)**, medir **cada operadora** (MEO, NOS, Vodafone, Digi e outras) em vários pontos: entrada, meio, fundo, paredes, saída, e **a zona mais «funda» (cave, betão)**. Duas ou mais pessoas por operadora, **com o Wi-Fi desligado**.

**Tabela de registo (uma linha por medição):**

| Operadora | Zona | Barras / dBm | 5G/4G | Download (Mbit/s) | Upload (Mbit/s) | Ping (ms) | QR → título (s) | Entra e joga? | Observações |
|---|---|---|---|---|---|---|---|---|---|
| | | | | | | | | | |

**Mínimos propostos** (regra prática; **confirmar no ensaio**): download ≥ 3 Mbit/s, upload ≥ 0,5 Mbit/s, ping < 150 ms, **QR → título < 10 s** (< 20 s em Android fraco), e o jogo **entra, joga uma ronda e envia o resultado** sem queda. O jogo precisa de **pouco débito** e de **estabilidade**.

**Medições:** um teste de velocidade **e** o teste real do jogo (T1 + T10 da secção 4); repetir **à mesma hora do dia D** (as células enchem-se à hora de ponta).

**Se uma operadora falhar numa zona:**
1. Anotar onde; se for só uma zona (ex.: cave), **mudar a disposição ou a sala**.
2. Pedir ao local reforço de cobertura (repetidor indoor, «femtocell»); se a empresa tiver contacto com operadoras, pedir **reforço temporário** para o dia.
3. Preparar **partilha de dados** para quem for dessa operadora (secção 3.5).
4. Avisar quem vai ao evento: «a cobertura da operadora X é fraca; quem tiver Y, use-a».

### 3.3 Consumo de dados por pessoa (atualizado com os 350 KB)

**Base de medição:** relatório de correções (cenário 8), `rede-medicao.json`, `carga-100-relatorio.md`.

| Fase | O quê | Quanto (por pessoa) |
|---|---|---|
| **Entrada** (QR → título) | HTML 71 KB + Phaser 270 KB = **341 KB (≈ 350 KB com brotli)**. Antes: 1 318 KB. **Ao reabrir: 304 = 0 bytes** | **≈ 0,35 MB** (nunca mais de 0,45 MB mesmo sem brotli: gzip 435 KB) |
| **Lobby** | Ping a cada 4 s + lista de nomes (até 40 nomes; no máximo 2×/s quando muda) | Estimativa: **≈ 1–2 KB/s** enquanto entra gente → **≤ 1 MB** em 15 min |
| **Corrida** | Posição enviada 4×/s (≈ 0,2 KB/s) e mensagens pequenas recebidas (≈ 0,4–0,5 KB/s) | **≈ 0,1 MB** numa corrida de ~2 min |
| **Fim** | Ranking completo (≈ 31 KB com 200); pode ser reenviado até 10× por ronda se houver resultados tardios | **0,03–0,3 MB** (raro passar de 0,1) |
| **Login por email** (se ligado) | Pedido de código + verificação + sessão | ≈ 0,02 MB |
| **Voz em grupo** | Nenhuma: a narração (história e vitória) sai só da TV; o telemóvel **não pré-carrega nem descarrega os mp3 de voz** (provado por teste: zero pedidos a `/audio/voz/`) | **0 MB** |
| **Modo individual** (se alguém o usar) | Mais 11 vozes em mp3 | + 0,8 MB |

**Total por pessoa: ≈ 0,5–1,5 MB (esperado ≈ 1 MB) numa ronda.** **Mensagem para comunicar: «gasta menos de 2 MB de dados — menos do que uma foto».** Cada ronda extra acrescenta ≈ 0,15 MB.
**Para as 200 pessoas:** **≈ 100–250 MB no total**. **Pico de entrada:** 200 × 0,35 MB ≈ **70 MB em ~2 min (≈ 5 Mbit/s agregados**, repartidos pelas antenas de todas as operadoras).

> A parte do lobby e do ranking é **estimativa**; **medir num telemóvel real (T14)**: o contador de dados do telemóvel antes/depois de uma sessão completa.

### 3.4 Infraestrutura para poupar dados e latência

- **O servidor já comprime sozinho (brotli/gzip) e faz `ETag`/304**: mesmo assim, passar sempre por **nginx/Cloudflare**; nunca expor o Node diretamente.
- **Cloudflare com proxy**: menos latência em 4G, *cache* de `/vendor/*` e `/audio/*`, e troca de origem em segundos (plano B).

### 3.5 Quem não consegue ligar: aparelhos de reserva e partilha de dados

Prever **≈ 5 %** das pessoas (≈ 10 em 200) com problemas de dados/cobertura/telemóvel.

| Item | Quantidade | Para quê |
|---|---|---|
| **Telemóveis de reserva** (1 iPhone + 2 Androids) com SIM de dados de operadoras diferentes, carregados, com o jogo testado | **3** | Emprestar a quem não consegue entrar |
| **Hotspots 4G/5G** (MiFi ou telemóvel com partilha de dados) de **operadoras diferentes** | **2–3** | Partilhar dados (≈ 8–10 aparelhos cada) |
| Cabos, carregadores, powerbanks | vários | Telemóveis a 5 % de bateria |
| **Folha impressa** «Como entrar» | em cada mesa | QR + link por extenso + instruções |

**Procedimento:** o apoio pergunta «tens dados?»; se não, liga a pessoa a um hotspot da **operadora com melhor sinal na zona** (tabela 3.2) ou dá-lhe um telemóvel de reserva.

### 3.6 Wi-Fi: apoio opcional só para a TV/anfitrião

- **O Wi-Fi do local é opcional**, só para o PC da TV e o apoio técnico. Não contar com ele para as 200 pessoas.
- **PC do anfitrião (TV):** **cabo (Ethernet)** + **4G/5G próprio de reserva** de **outra operadora** (router 4G/5G USB ou *tethering* por USB). **Testar o failover no M7 e no D-1** (desligar o cabo: o PC passa para o 4G; a TV reconecta sozinha à mesma sala, mas a ligação cai uns segundos) **[POR PROVAR NO ENSAIO]**.
- A TV recebe ≈ 150 KB/s (≈ 1,2 Mbit/s) na corrida e **no fim não mais de 1 estado/s** (o servidor trava o envio se o buffer da TV encher): cabe em 4G, mas **≈ 90 MB em 10 min** — confirmar que o plano de dados da reserva chega.
- **Checklist curto para o local/TI (só TV/anfitrião):**
  1. Tomada de rede por cabo junto do PC da TV, com **internet livre** (sem portal cativo).
  2. Domínio do jogo permitido em HTTPS/443 incluindo `wss://`, sem inspeção TLS.
  3. Uma tomada de reserva e **4G próprio** (router) para o PC.
  4. Permissão para **medir a cobertura móvel** na sala (M7).
  5. Alguém do local presente para a rede, se o cabo falhar.

---

## 4. Matriz de telemóveis e ensaios (o que falta provar)

**O iPhone real nunca foi testado** (WebKit ausente neste PC). As correções para o iPhone foram provadas **em Chromium emulado**: desbloqueio de áudio, aviso de rotação por sistema, Wake Lock com vídeo mudo, vigia de ligação. **5 minutos num iPhone real** confirmam ou desmentem. **Todos os testes com o Wi-Fi do telemóvel DESLIGADO (só 4G/5G)**. Em cada aparelho **anotar a operadora**. Meta do ensaio 1: linhas 1, 2, 3, 6, 7, 8, 10 e 13, com **≥ 3 operadoras**. **Ensaio com ≥ 30 telemóveis reais por 4G/5G** é o último passo recomendado (`DEPLOY.md` §5b).

| # | Aparelho / SO / navegador | O que se quer descobrir | Testes |
|---|---|---|---|
| 1 | **iPhone SE** (2.ª/3.ª) · iOS 16/17 · Safari | Ecrã 16:9 sem notch: controlos junto da borda, poupança de bateria | T1–T12 |
| 2 | **iPhone 12/13/14** · iOS 16–18 · Safari | Notch/Dynamic Island, teclado, **interruptor de silêncio**, **áudio no 1.º toque**, **Wake Lock** | T1–T12 |
| 3 | iPhone · **Chrome iOS** | Mesmo motor do Safari, barras e gestos diferentes | T1, T2, T3, T6, T8 |
| 4 | **iPhone antigo (iOS 15)** · Safari | Sem Wake Lock (só desde iOS 16.4): **vídeo mudo de reserva** funciona? | T4, T5, T6, T9 |
| 5 | iPad · Safari | Em vertical sem o aviso de rodar | T1, T2, T6 |
| 6 | **Pixel / Android** · Chrome | Gestos de borda, Wake Lock | T1–T12 |
| 7 | **Samsung Galaxy** · Samsung Internet | Navegador predefinido, modo escuro, teclado | T1–T12 |
| 8 | **Android fraco** (A03/A12/A13, Redmi) · Chrome | CPU fraco: arranque (13–17 s), FPS (11–26), calor, poupança agressiva | T4, T5, T10, T11 |
| 9 | Android com **rotação automática desligada** | O aviso diz agora «ativa a rotação automática» | T2 |
| 10 | **Navegadores internos**: WhatsApp, Instagram, Facebook, LinkedIn, Teams/Outlook, Google Lens | **Não corrigido:** sessão separada, sem ecrã inteiro, áudio, WebSocket | T1, T2, T6, T13 |
| 11 | **Leitores de QR**: câmara do iPhone, Samsung/Pixel, apps de terceiros | Abre `?sala=DSTELECOM` direto na sala? | T1 |
| 12 | **Telemóvel de empresa com MDM** | Bloqueio automático máximo imposto; pode bloquear dados/VPN | T4, T5 |
| 13 | **Operadoras** (MEO, NOS, Vodafone, Digi, outras), cada uma em 4G **e** 5G | Cobertura, velocidade, CGNAT real, queda ao mudar de antena | T1, T10 + tabela 3.2 |
| 14 | **Dados móveis com poupança/modo reduzido ligado** | Bloqueia o jogo? | T1, T10 |

**Testes (o que fazer e o que verificar):**

| T | O que fazer | O que se verifica |
|---|---|---|
| **T1** | Ler o QR (`?sala=DSTELECOM`) → título, **em 4G, Wi-Fi desligado** | Cronometrar (≈ 2 s em 4G bom; 13–17 s Android fraco). **Ecrã vazio >5 s** = problema (não há ecrã de carregamento). Entra direto na sala `DSTELECOM`? |
| **T2** | Rotação: aviso em vertical → rodar. **Repetir com o bloqueio de orientação ligado** | iPhone: o aviso diz «desliga o cadeado de rotação» e **não mostra o botão de ecrã inteiro**. Último recurso: «Não consigo rodar: jogar na vertical» funciona? **[POR PROVAR NO ENSAIO]** |
| **T3** | Escrever o nome com acentos (Inês, João) | Teclado não tapa o campo; sem zoom |
| **T4** | **Lobby de 3 min** com bloqueio de 30 s e com poupança de bateria ligada | Ao acordar continua na lista da TV? (Wake Lock + reconexão) |
| **T5** | **Arrancar a corrida com o telemóvel adormecido há >45 s** | **Agora:** não é apagado (tolerância 150 s/purga 30 min); volta com o mesmo jogador, sem «Entras na próxima ronda» **[POR PROVAR NO ENSAIO]** |
| **T6** | Som (efeitos curtos; **em grupo o telemóvel não tem voz**: a narração é da TV): clique, salto, sucesso no 1.º toque. **Interruptor de silêncio** ligado e desligado; depois de chamada/alarme/Siri | Ouve-se? Aparece «Toca aqui para ativar o som» no iOS? *Nota: o `audioSession` não foi forçado (silêncio continua a mudar os efeitos).* |
| **T7** | Multitoque: ▶ + Saltar + outro botão; 4.º dedo | O jogo só lê 3 toques simultâneos (limite conhecido) |
| **T8** | Com ▶ premido, deslizar a partir da borda | **Não corrigido:** sai do jogo? Reentra? Onde recomeça? |
| **T9** | Interrupções a meio da corrida: notificação, Centro de Controlo, chamada | Botões presos? Volta e continua? |
| **T10** | **Rede móvel:** modo avião 10 s; 5G↔4G; **andar entre antenas**; cave; **ligar/desligar o Wi-Fi do telemóvel** a meio | «Sem ligação»? Reconecta sozinho em ≤ 10 s? **O resultado chega ao ranking?** |
| **T11** | FPS e calor ao fim de 10 min | Aparelho esquenta ou engasga? |
| **T12** | Fim: ranking, nomes longos, «não terminou» | Legível; mensagens corretas («A corrida já tinha terminado» em vez de «tempo inválido») |
| **T13** | (Só com login) código por email, preenchimento automático, reabrir depois de fechar, navegador interno | O email chega em <1 min? Não cai no spam? **SMTP real [POR PROVAR NO ENSAIO]** |
| **T14** | **Dados consumidos:** ver o contador de dados antes/depois de uma sessão completa | Compara com ≈ 1 MB (secção 3.3) |
| **T15** | **Recarregar a página a meio da corrida** (de propósito) | Esperado: **o nível recomeça** (R15, não corrigido) — para saber o efeito |

**Registo:** uma linha por aparelho — `modelo · SO · navegador · operadora · 4G/5G · T1 ✔/✘ · … · observações`. **Bloqueantes:** não consegue entrar · não consegue jogar · resultado não chega ao ranking.

---

## 5. Infraestrutura

### 5.1 VPS

| Item | Valor |
|---|---|
| **Mínimo** | **1 vCPU, 1–2 GB de RAM** (o jogo sozinho cabe em 512 MB; ≈ 82 MB com 250) |
| **Recomendado** | **2 vCPU e 2 GB** (margem para nginx/Docker e o `/api/stats`) |
| **Uma só instância por VPS** | As salas vivem em memória do processo (e em `rooms.json`). **Nunca duas instâncias a servir a mesma sala** |
| **Limite de ficheiros (`ulimit -n`)** | **[FEITO]** o `docker-compose.yml` já traz `ulimits` (65 535); descargas abortadas já não deixam descritores abertos (+0, antes +300). Com pm2/systemd, `LimitNOFILE=65535` |
| **nginx** | `worker_connections 4096` e `worker_rlimit_nofile` no `nginx.conf` principal (comandos no `DEPLOY.md` §4.5). **Se já havia a linha `limit_req_zone … fibra_auth … rate=30r/m`, apagar** (zona duplicada = erro no `nginx -t`). **`sudo nginx -t` é o primeiro comando** **[POR PROVAR NO ENSAIO]** |
| **Relógio** | `timedatectl` com NTP ativo |
| **Reinícios automáticos** | Desligar `unattended-upgrades` (`Automatic-Reboot "false"`) e combinar com a Hostinger **sem manutenção** em D-1 e D |
| **pm2** | **[FEITO]** `ecosystem.config.cjs` sem `max_memory_restart`. Com pm2 usar `HOST=127.0.0.1` no `.env` |
| **Docker** | **[FEITO]** `restart: always`, `init`, `healthcheck`, `DATA_DIR=/data` **forçado** (um `DATA_DIR` no `.env` deixa de mandar) |
| **Firewall** | Só 22 (SSH, idealmente só do vosso IP), 80 e 443. A porta 3000 só em `127.0.0.1` |
| **Certificado HTTPS** | **Fluxo em dois passos** (`nginx-http-only.conf` → `certbot certonly --webroot` → `nginx.conf`); confirmar que **vale bem para além do dia D** (`sudo certbot certificates`) |
| **`HOST_TOKEN`** | **Obrigatório** (≥ 12 caracteres `[A-Za-z0-9._~-]`); sem ele o servidor **recusa arrancar**. Gerar e guardar em **2 sítios** |
| **`rooms.json`** | Em `DATA_DIR` (volume `/data`), modo 0600; contém a chave do anfitrião e os `pid`: **tratar como segredo** |

### 5.2 Cloudflare (**recomendado com proxy**, por causa da 4G)

- **Nuvem laranja**: menos latência em 4G, brotli, *cache* de `/vendor/*` e `/audio/*`, e **troca de origem em segundos** (plano B).
- **SSL/TLS: «Full (strict)»**. **WebSockets: ligados**.
- O servidor faz ping a cada 15 s (`WS_PING_S`) e o telemóvel a cada 4 s: a ligação nunca está calada > 15 s (o Cloudflare corta aos 100 s). O nginx tem `proxy_read_timeout/send 300s`.
- **Desligar:** Rocket Loader, Auto Minify, «Always Online», **Bot Fight Mode / Challenge** (muitos telemóveis do mesmo IP de CGNAT parecem bots).
- **IP real:** o `nginx.conf` traz o bloco `real_ip` do Cloudflare **como modelo comentado** — é preciso **gerar o ficheiro `cloudflare-real-ip.conf`** com os comandos do `nginx.conf` e verificar com `nginx -T | grep real_ip` **[POR PROVAR NO ENSAIO]**. Em 4G o IP real é o do CGNAT (partilhado); os limites por IP estão altos.
- **IPv6:** ativar «IPv6 Compatibility».
- Medir no M3 **com e sem proxy**; **para o evento usar com proxy**.

### 5.3 Monitorização

| O quê | Como | Quando |
|---|---|---|
| **Está vivo?** | `https://DOMINIO/healthz` → `{"ok":true,"rooms":1,…}` | Monitor **externo** (tipo UptimeRobot/Better Stack) a cada 1 min, alerta por SMS/Telegram para **2 pessoas**, a partir de M2. **Monitorizar também a VPS de reserva** |
| **Carga e ligados** | `/api/stats` só existe com `STATS=1` no `.env`. **O `nginx.conf` não o restringe:** acrescentar `location = /api/stats { allow 127.0.0.1; deny all; … }` e consultá-lo por SSH, ou não divulgar o endereço **[POR PROVAR NO ENSAIO]** | M3, M5, M7 e dia D |
| **Logs** | `docker compose logs -f jogo` e `tail -f /var/log/nginx/error.log` | Apoio técnico com uma janela aberta |
| **O que olhar** | CPU < 50 % (normal: 8 %), memória estável (~80 MB), `/healthz` < 200 ms, erros 429/502/503 = 0 | |

### 5.4 Backups e limpeza do ensaio

| O quê | Quando | Onde |
|---|---|---|
| **Snapshot da VPS A e da B** | **M9 (D-5)** e antes de qualquer mexida estrutural | Painel do fornecedor |
| `.env` (SMTP, `AUTH_SECRET`, **`HOST_TOKEN`**) | M2 e M9 | Cofre de palavras-passe da equipa — **nunca** no Git |
| `data/` (`auth.json` = utilizadores + ranking; **`rooms.json`** = a sala) | M9 e, no dia D, **depois do ranking final** | Cópia para o PC do apoio técnico |
| O código | `git tag evento` | GitHub privado |
| **Limpar o ensaio antes do dia D** | **(a)** abrir `/host#t=TOKEN&nova=1` **uma vez** (só retira os jogadores **desligados**; nunca mexe em quem está ligado nem durante uma corrida) **ou (b)** **apagar o `rooms.json` com o servidor PARADO** (ele grava ao parar; apagar com ele a correr não serve): `docker compose stop jogo && docker compose run --rm --no-deps --entrypoint sh jogo -c 'rm -f /data/rooms.json' && docker compose start jogo`; pm2: `pm2 stop … && rm -f data/rooms.json && pm2 start …`. A sala `DSTELECOM` é criada de novo no arranque (chave nova; o token continua a abrir). **Fazer os ensaios com `FIXED_ROOM=TESTE`**: ao voltar a `DSTELECOM`, a sala de ensaio é **ignorada** e a do evento começa limpa | VPS |

### 5.5 Como não reiniciar durante o evento

- **Congelamento de código em D-5.** Nada de `git pull`, `docker compose up --build`, `pm2 restart/reload` ou mexidas no nginx depois.
- **Atualizar durante o evento só em último caso**: a sala é recuperada (`rooms.json`) e os telemóveis voltam sozinhos em ≤ 60 s, mas as ligações caem uns segundos.
- Mudanças que **não** reiniciam: ver logs, `nginx -t` + `systemctl reload nginx`, `certbot renew --dry-run`.
- Um **`kill -9`/crash** deixou de ser fatal: o `docker`/`pm2` reinicia e a mesma sala volta com os jogadores (testado a 250).

### 5.6 Login: ligar ou não?

O login por email `@dstelecom.pt` está **corrigido e provado** (cookie, 200 pedidos do mesmo IP, SMTP lento/morto, reenvio com o mesmo código). **Fica a depender do SMTP real**, que não foi testado.

- **Ligar só se** o teste com **20 emails reais** `@dstelecom.pt` chegar em < 1 min e **não cair no spam**, **por 4G**, e o fornecedor SMTP aguentar 200+ emails em minutos (limite global do servidor: 3000/h) **[POR PROVAR NO ENSAIO]**. Pedir às pessoas que entrem **dias antes** (o cookie dura 30 dias, **no mesmo navegador**; browsers internos têm sessão separada).
- **Caso contrário: login desligado** (`AUTH_ENABLED=0`), nomes livres; o anfitrião remove à mão nomes impróprios com ×. **Sem login, quem tiver o link entra de qualquer lado (R10)**; em emergência, mudar `FIXED_ROOM` para outro nome (o token continua obrigatório).

---

## 6. Plano B e Plano C

### 6.1 Princípio

As pessoas estão em **4G, não no mesmo Wi-Fi**: um «servidor local com router» **não serve** (descartado). O plano de reserva é **outro servidor pronto a assumir o mesmo link**, trocando **para onde o domínio aponta** (Cloudflare). **Ninguém lê outro QR.** Graças ao `rooms.json`, **a sala `DSTELECOM` volta com os mesmos jogadores** (quem estava na sala reconecta com o mesmo `pid`; o telemóvel tenta durante **60 s** antes de desistir). A corrida em curso continua a partir do estado gravado (até 2 s de atraso).

> **O que as pessoas fazem ao trocar:** nada (reconectam sozinhas em ≤ 60 s). Se alguém ficar preso: «**feche e abra o mesmo link**».

### 6.2 Plano B — segunda VPS com o MESMO domínio, via Cloudflare (≤ 2 min)

Protege contra: processo preso/estragado, erro de configuração, nginx, **queda da VPS A ou do datacenter**.

- **Preparação (M2 a D-2):**
  1. **VPS B**, de preferência noutro fornecedor/datacenter, com a **mesma versão congelada**, o **mesmo `.env`** (`PUBLIC_URL`, **o mesmo `HOST_TOKEN`**, `FIXED_ROOM=DSTELECOM`, **o mesmo `AUTH_SECRET`**, para manter as sessões de login) e nginx/certificado válidos. **Certificado em B:** o certificado «de origem» do Cloudflare ou `certbot` por DNS-01.
  2. **Cópia contínua do estado:** a cada poucos segundos copiar `data/rooms.json` (e `auth.json`) de A para B (`rsync`/`scp`, timer). **Em B o processo fica PARADO** (o servidor só lê o `rooms.json` ao arrancar) **e nunca há duas instâncias vivas**. Por ter a chave do anfitrião e os `pid`, **o ficheiro é segredo** (só por SSH).
  3. **Script de troca pronto e testado** (ver abaixo).
  4. **Testar no M7 e no D-1.**
- **Trocar (menos de 2 min):**

| Passo | Quem | Tempo |
|---|---|---|
| 1. Decidir «passamos ao B» (critérios na secção 8) | Apoio técnico + anfitrião | 15 s |
| 2. Correr o script de troca: copia o último `rooms.json` para B → arranca o jogo em B → **aponta o domínio para B no Cloudflare** (API; proxy ligado, a troca propaga em segundos) | Apoio técnico | 45 s |
| 3. Dizer às pessoas a frase da 6.5 | Anfitrião | 15 s |
| 4. Abrir `/host#t=TOKEN` (mesmo PC/navegador): a sala `DSTELECOM` reaparece com os jogadores a voltar | Anfitrião | 30 s |
| 5. Quem não voltar: «fechar e abrir o mesmo link» | Apoio na sala | 1–3 min |

### 6.3 Plano B (opção) — o PC do dono como servidor de reserva, via Cloudflare Tunnel

**Opção de baixo custo se não houver segunda VPS.** O PC do dono corre o jogo e liga-se ao Cloudflare por um **túnel de saída** (`cloudflared`): **não abre portas, não precisa de IP fixo** (não importa o CGNAT da casa). **Não foi testada: [POR PROVAR NO ENSAIO]** (fazer em M2–M4 e ensaiar a troca em M7/D-1).

**Como funciona:** o `cloudflared` no PC liga-se ao Cloudflare e o tráfego de `https://DOMINIO` é entregue ao jogo local (`http://localhost:3000`). O TLS é do Cloudflare (não precisa de nginx nem de certificado no PC). O WebSocket passa pelo túnel.

**Preparação (D-4 a D-2):**
1. Instalar **Node 20+** (ou Docker) e o código **na versão congelada** (`git tag evento`), com o **mesmo `.env`** da VPS A (**mesmo `HOST_TOKEN`, `AUTH_SECRET`, `PUBLIC_URL`, `FIXED_ROOM`**, `NODE_ENV=production`, `HOST=127.0.0.1`).
2. Instalar o **`cloudflared` como serviço do Windows** e **criar o túnel** (Zero Trust → Tunnels) com a rota `DOMINIO → http://localhost:3000`. **Não ligar a rota ao domínio até ao momento da troca** (um nome só tem um registo DNS: o túnel apareceria no lugar da VPS A). Ensaiar antes com **outro nome** (`jogo-pc.DOMINIO`).
3. **Estado:** uma tarefa agendada no PC **puxa por `scp` (OpenSSH do Windows) o `rooms.json` da VPS A a cada 10 s**, guardando-o na pasta `data/` do PC. **O jogo no PC fica PARADO** até ser preciso.
4. Um script `trocar-para-pc.ps1`: copia o último `rooms.json` → arranca o jogo → aponta o domínio para o túnel (**apaga o registo A e cria o CNAME `<id-do-túnel>.cfargotunnel.com` com proxy**, pela API do Cloudflare) → verifica `/healthz` pelo domínio.
5. Ensaiar a troca no **M7** e no **D-1**.

**Trocar (< 2 min, mantendo o mesmo domínio e QR):**

| Passo | Quem | Tempo |
|---|---|---|
| 1. Decidir (critérios secção 8) | Apoio técnico + anfitrião | 15 s |
| 2. Correr `trocar-para-pc.ps1` (último `rooms.json` + arrancar o jogo + apontar o domínio ao túnel) | Apoio técnico (no PC do dono) | 60 s |
| 3. Verificar `https://DOMINIO/healthz` (de fora, com o telemóvel em 4G) | Apoio técnico | 15 s |
| 4. Anfitrião: `/host#t=TOKEN`; frase da 6.5 | Anfitrião | 30 s |
| 5. Os telemóveis voltam sozinhos (≤ 60 s) | — | — |

**Riscos desta opção** (por isso é **reserva**, não plano principal):

| Risco | Mitigação |
|---|---|
| **Energia** (corte, bateria do portátil) | Portátil **ligado à corrente** (+ UPS, se possível); **plano de energia «alto desempenho»** |
| **Windows Update** a reiniciar a meio | **Pausar as atualizações** (D-5 a D+1), **desativar o reinício automático** e fixar as «horas ativas» |
| **Suspensão/hibernação**, descanso de ecrã, Wi-Fi a poupar energia | `powercfg`: nunca suspender, nunca desligar o disco; sem hibernar; desativar «permitir desligar este dispositivo para poupar energia» no adaptador de rede |
| **Upload da internet de casa** | Entrada de 200 pessoas ≈ 70 MB (**sem cache**) em 2 min ≈ **5 Mbit/s de upload**; com as regras de *cache* do Cloudflare para `/vendor/*`, a maior parte sai do Cloudflare. Medir o upload: **≥ 10 Mbit/s estáveis (ideal 20)**. **4G/ADSL: não serve** |
| Operador de internet (queda, ISP) | Só é reserva; ter o PC em ligação por cabo; outro operador de reserva (4G) se for essencial |
| **O PC é também usado para trabalhar**, antivírus, firewall, alguém o desliga | **PC dedicado** (ou sem outros programas pesados); firewall a não bloquear a saída do `cloudflared` |
| **IP real** (os limites por IP do login vêm de `X-Real-IP`/último `X-Forwarded-For`) | Atrás do túnel o IP é do Cloudflare/edge; os limites do login estão altos (1000/h), mas **confirmar no ensaio** |
| Segurança do PC doméstico | Só o `cloudflared` sai para fora; manter o sistema atualizado **antes** do congelamento |
| **Duas instâncias vivas** (A e PC) | **Nunca**: o PC só arranca na troca |
| Falha do próprio Cloudflare | **Plano C** |

### 6.4 Plano C — domínio alternativo **fora do Cloudflare** (se o Cloudflare/DNS falhar)

- **Preparação:** o servidor B (ou o PC) também responde por um **segundo domínio** (`jogo2.…`) em DNS **sem proxy**, TTL baixo (60 s), certificado próprio. **Imprimir o QR de reserva** (`jogo2…/?sala=DSTELECOM`, folhas A4/A3 + slide).
- **Trocar:** mostrar o slide do QR de reserva na TV e distribuir as folhas; frase de «novo QR». Cada pessoa **lê outro QR e volta a escrever o nome**: é o plano mais lento (3–5 min para 200).
- **Limites:** perde-se a corrida em curso. Só se o plano B falhar ou o Cloudflare estiver em baixo.

### 6.5 O que dizer às pessoas (anfitrião)

> **Plano B:** «Pessoal, houve uma pequena falha técnica. **Não saiam do jogo.** Se o telemóvel disser ‘sem ligação’, esperem 10–20 segundos. Se não voltar, **fechem e abram outra vez o mesmo link/QR (DSTELECOM)**. Não bloqueiem o ecrã.»
> **Plano C:** «Vamos usar um QR novo, que aparece agora no ecrã e nas folhas à vossa frente. **Leiam o novo QR.** Se já estavam no jogo, fechem a janela e leiam outra vez.»
> **Só uma pessoa:** «Fecha e abre outra vez o QR; se ainda não entrar, desliga o Wi-Fi e usa os dados, ou vem ter com a equipa de apoio.»

### 6.6 TV/anfitrião: duas ligações, PC de reserva e o token

- **PC da TV com 2 ligações:** **cabo** (principal) + **4G de reserva de outra operadora** (router 4G ou *tethering* por USB). Testar o failover no M7 e no D-1.
- **PC de reserva** do anfitrião, ligado, com **4G próprio**, pronto a abrir `/host#t=TOKEN`. **Só uma janela `/host` de cada vez**: com duas, o 1.º diz «substituído por outra janela» (não há luta — **[FEITO]**, 4000 não reconecta). Clicar assume a sala outra vez.
- **Perda do token** (R12) — resolvido em 3 níveis, **sem criar sala nova**:
  1. O botão **🔑 Link de recuperação** de um `/host` já aberto copia `https://DOMINIO/host#r=DSTELECOM&k=CHAVE` (**guardar este link em privado** logo no D-1 e no início do dia D).
  2. A chave está no **log do servidor**: `docker compose logs jogo | grep recuperação` (os logs rodam: guardar o link logo).
  3. Em último caso: **pôr um `HOST_TOKEN` novo no `.env` e reiniciar**: a sala `DSTELECOM` volta com **todos os jogadores** e o token novo abre-a.
- **Token em 2 sítios:** cofre da equipa + 2 pessoas. Quem tiver o token/o link controla a sala.

### 6.7 O que deixou de ser plano

O **plano C antigo (portátil com router local)** foi **descartado**: só serviria quem estivesse nesse Wi-Fi, e o dono excluiu o Wi-Fi.

---

## 7. Guia do dia D, minuto a minuto

**H** = hora marcada para a corrida começar.

### 7.1 Quem faz o quê

| Papel | Pessoa | Tarefa |
|---|---|---|
| **Anfitrião da TV** | ________ | Abre `/host#t=TOKEN` (**um único separador, perfil dedicado, nunca janela privada, sem suspensão, som ativado**), **assume a sala `DSTELECOM`**; guarda o **link de recuperação** (🔑); lança a corrida; narra; encerra; entrega prémios. **Nunca fecha o navegador do host** |
| **Apoio técnico** | ________ | Portátil de apoio com `/healthz` + logs; decide o plano B/C e corre o script de troca. **É a única pessoa que mexe no servidor** |
| **Apoio à entrada** (≥ 3) | ________ , ________ , ________ | Ajudam quem não entra (rotação, som, navegador interno, **sem dados**, Wi-Fi ligado a atrapalhar); levam **hotspots e telemóveis de reserva** |
| **Contacto do local/TI** | ________ | Presente (só para o cabo/Wi-Fi da TV, secção 3.6) |
| **Reserva do anfitrião** | ________ | Sabe usar o PC de reserva e conhece o **token** (2.º detentor) |

### 7.2 Cronologia

| Quando | Quem | Passo |
|---|---|---|
| **H-180 min** | Apoio técnico | Chegar ao local. Smoke: `/healthz` OK (`rooms: 1`); `/api/stats`; último backup; **o ensaio foi limpo** (secção 5.4); VPS B (ou o PC) pronta e **parada** |
| **H-150** | Apoio técnico + anfitrião | Medir de novo a **cobertura 4G/5G das 4 operadoras** em 4–5 pontos (tabela 3.2). Se uma está má, **avisar já os apoios** |
| **H-120** | Anfitrião | PC da TV: cabo, **na corrente**, **sem suspensão**, 1920×1080, Chrome/Edge atualizado, som, **4G de reserva ligado**. Abrir `https://DOMINIO/host#t=TOKEN`, **ler o endereço por baixo do QR**: tem de ser `https://…/?sala=DSTELECOM` (nunca `localhost`/`192.168.x.x`; **sem faixa laranja**) |
| **H-90** | Anfitrião | Confirmar a sala **DSTELECOM**; **guardar o link 🔑 de recuperação**; testar com 2 telemóveis **em 4G, Wi-Fi desligado**; testar o som da TV **e a narração da história** (arrancar uma ronda de teste: os 3 painéis têm de falar nas colunas; os telemóveis passam a história em silêncio) |
| **H-60** | Apoio técnico | Confirmar o plano B (script de troca testado, estado a copiar); **colar as folhas A3** com o QR e o link; distribuir hotspots e telemóveis de reserva |
| **H-30** | Apoio | **Não abrir ainda o QR ao público** (o lobby em espera apaga o ecrã) |
| **H-20** | Anfitrião | **Projetar o ecrã do QR** (7.3) + cartaz «**Ecrã sempre aceso · Wi-Fi DESLIGADO · Usa os teus dados móveis**» |
| **H-20 → H-5** | Todos | **Entrada das 200 pessoas** (5–10 min em 4G). O anfitrião vê o contador (ex.: «137 / 300») e **«N sem ligação»** ao lado do botão «Começar». Apoio na sala. Repetir: «**não bloqueiem o ecrã, desliguem o Wi-Fi, não leiam o QR duas vezes, não recarreguem a página**» |
| **H-5** | Apoio técnico | `/api/stats`: ligados ≈ esperado; CPU baixa |
| **H-2** | Anfitrião | «Quem está em ‘sem ligação’, toque no telemóvel.» Esperar 30 s (a ligação volta; quem tem o ecrã apagado **não é apagado** da sala) |
| **H** | Anfitrião | **«Começar corrida»** (contagem de 5 s): «Vamos lá, 3, 2, 1!» |
| **H + 0 a 2 min** | Apoio técnico | Olhar `/api/stats` e logs; sem tocar em nada. A corrida em testes durou **≈ 104 s** (limite 12 min) |
| **H + 2 a 4** | Anfitrião | «A corrida termina quando faltarem poucos.» **Se faltarem 1–2 ligadas e passou 1 min sem resultados → «Encerrar corrida» (2 toques)**. Quem chegar depois é aceite até **120 s** depois do fim |
| **H + 4 a 8** | Anfitrião | Ranking: pódio fixo, o resto **roda de 30 em 30 a cada 6 s** (≈ 42 s para 200; a paginação **já não pára** com reconexões — **[FEITO]**). Entregar os prémios |
| **H + 8** | Apoio técnico | **Capturar o ranking final** (captura da TV + `GET /api/ranking` se login). Copiar `data/` |
| **H + 8 a 15** | Anfitrião | «Nova ronda» se quiserem repetir — os 200 continuam ligados |
| **Depois** | Apoio técnico | Manter o servidor **ligado** até o último telemóvel sair. Fotografar o ranking. No dia seguinte: fechar a sala e **parar o monitor externo** |
| **D+1** | Equipa | Reunião de 15 min: o que correu mal; arquivar logs e a tabela de cobertura por operadora |

### 7.3 O ecrã do QR (o que a TV mostra durante a entrada)

- **QR grande, ≥ 1/3 da altura do ecrã** (regra prática: **distância de leitura ≈ 10× a largura do QR**; para 15 m, ≥ 1,5 m de largura; se a sala for grande, **repetir o QR em ecrãs/folhas A3** ao fundo e nas laterais). Fundo branco, com margem.
- Por baixo, **o link por extenso, em letra enorme**:

  > **`jogo.DOMINIO/?sala=DSTELECOM`** *(trocar pelo domínio real)* — atalho: **`jogo.DOMINIO/dstelecom`**
  > **Sala: DSTELECOM**

- Ao lado: «**1. Desliga o Wi-Fi · 2. Usa os teus dados móveis · 3. Lê o QR ou escreve o link no navegador (Safari ou Chrome) · 4. Escreve o teu nome**».
- **Não** abrir o QR no WhatsApp/Instagram (navegador interno): abrir no Safari/Chrome.
- **Folhas A3/A4 impressas** com o mesmo QR e link, coladas nas paredes e mesas.
- No M7 e no D-1, **confirmar a leitura à distância** (alguém ao fundo, de pé, com um iPhone e um Android).

### 7.4 Frases-chave do anfitrião

1. «**Desliguem o Wi-Fi do telemóvel e usem os dados móveis.**»
2. «**Ecrã aceso até a corrida acabar** — Bloqueio automático: Nunca. **Não recarreguem a página.**»
3. «**Telemóvel na horizontal**; se não roda, desliguem o cadeado de rotação no Centro de Controlo.»
4. «**O som e a história vêm da TV**; os telemóveis ficam em silêncio de propósito (só fazem os efeitos curtos do jogo).» *(Desde o grupo v3 a narração da história e da vitória sai só das colunas do ecrã principal: 180 telemóveis a dizer a mesma coisa seria ruído; os telemóveis nem descarregam os mp3 de voz.)*
5. «**Uma vez só no QR** — se abriu duas vezes, fecha e volta a abrir uma.»
6. «Quem não tem dados ou sinal, **levante o braço** — a equipa tem aparelhos e partilha de dados.»

---

## 8. Problemas → sintoma → ação imediata

| Problema | Sintoma | Ação imediata (quem) |
|---|---|---|
| **Preso em «Roda o telemóvel»** | Aviso não desaparece | iPhone: Centro de Controlo → desligar o **cadeado de rotação**. Android: **rotação automática**. Último recurso: botão **«Não consigo rodar: jogar na vertical»**. Do navegador interno: **«Abrir no Safari/Chrome»** |
| **Sem som no telemóvel** | Mudo | **É o normal em grupo**: a narração da história e da vitória sai só das colunas da TV; o telemóvel só tem efeitos curtos (iPhone: desligar o **interruptor de silêncio**, aumentar o volume, tocar no ecrã — «**Toca aqui para ativar o som**»). **Não recarregar** (recomeça o nível). Vários sem som: ignorar |
| **Sem narração na TV** | A história passa em silêncio no ecrã principal e aparece o botão grande «**🔊 Ativar som**» | O browser bloqueou o áudio: **carregar no botão** (a história continua sincronizada; a voz do painel em curso toca a partir do ponto certo). Verificar o volume do PC/TV e a saída de áudio HDMI |
| **Pessoa não consegue entrar** | Em branco, «A carregar…» ou «Sala não encontrada» | 1) **Desligar o Wi-Fi** e confirmar 4G/5G. 2) Fechar o separador e ler o QR **uma vez**. 3) Abrir no Safari/Chrome. 4) Escrever o link à mão: `https://DOMINIO/?sala=DSTELECOM` ou `/dstelecom`. 5) **Hotspot** ou **telemóvel de reserva** |
| **Sem sinal / 1 barra** | Não carrega | Mudar de sítio (janelas/portas); **hotspot de outra operadora**; tabela 3.2 |
| **Sem dados / franquia esgotada / roaming** | «Sem internet»/«Sem ligação» | **Hotspot** ou telemóvel de reserva. O jogo gasta **≈ 1 MB** |
| **Wi-Fi do telemóvel a atrapalhar** | Mostra Wi-Fi mas «sem internet» | **Desligar o Wi-Fi** (modo avião 5 s, depois só os dados) |
| **«Poupança de dados» ligada** | Carrega devagar | Desligar «Modo de dados reduzido» (iPhone)/«Poupança de dados» (Android) |
| **«A sala está cheia»** | Mais de 300 | **Muito raro** (`MAX_PLAYERS=300`; fantasmas são sacrificados). Se acontecer: o anfitrião remove desligados com × |
| **«A corrida já começou…»** | Chegou depois do arranque | Esperar pela próxima ronda («Nova ronda»). **Quem teve o ecrã apagado no lobby já não é apagado** (150 s/30 min) |
| **«Sem ligação» no telemóvel** | Aviso vermelho | Esperar **10 s** (reconecta sozinho; o vigia refaz a ligação). Se persistir, **modo avião 5 s** ou mudar de zona. O jogo continua e envia o resultado quando voltar |
| **Resultado «recusado»** | Mensagens novas: «A corrida já tinha terminado» (depois de 120 s do fim), `too_fast`/`not_done` (batota) | O anfitrião decide à mão. Se faltar muita gente: **não carregar «Encerrar»** |
| **A corrida não acaba** | Faltam 1–3 ligadas | **«Encerrar corrida»** (2 toques). Quem fica desligado > 150 s deixa de bloquear |
| **TV caiu / PC bloqueou / fechou o navegador** | Ecrã preto | **Mesmo PC, mesmo navegador, mesmo perfil**: `https://DOMINIO/host#t=TOKEN` → volta à mesma sala `DSTELECOM`. A corrida continua sem a TV. **Noutro PC:** `/host#t=TOKEN` ou o link 🔑 de recuperação — **sem token a TV não assume** a sala (ninguém de fora a sequestra) |
| **TV sem internet** | «offline» | PC passa para o **4G de reserva**; esperar 10–20 s |
| **Dois separadores do host** | «substituído por outra janela» | Fechar o separador a mais; clicar assume a sala outra vez |
| **Servidor caiu / `/healthz` não responde** | Alerta; telemóveis «Sem ligação» | **Apoio técnico:** não reiniciar à pressa. 1) `docker compose ps`/logs 10 s. 2) Se o contentor morreu, o **Docker (`restart: always`) reinicia sozinho e a sala volta com os jogadores** (≈ 0,4 s + 60 s de reconexão). Se não voltou em 60 s → **plano B** (6.2/6.3) e frase 6.5 |
| **Cloudflare/DNS em baixo** | O domínio não abre em nenhum telemóvel | **Plano C** (domínio alternativo, QR de reserva) |
| **Célula/operadora congestionada** | Muitos «sem ligação» só numa operadora | **Hotspots** de outra operadora; não parar a corrida |
| **Cobertura cai para metade da sala** | Contador desce de repente | **Esperar** (reconexão automática, tolerância 150 s). Se >60 s: **adiar a corrida** e avisar a sala |
| **Login não chega** | Código não chega | 30–60 s, spam; **plano B com login desligado** se muitos ficarem presos |
| **Limite de pedidos de login** | `429` | Raro (IP 1000/h; email 5/h). Se for por email: esperar |
| **Muitos «sem ligação» na TV** | Contador abaixo | «Toquem no ecrã do telemóvel» |
| **nginx 502** | «Bad gateway» | `docker compose ps`; se o jogo está vivo, `nginx -t` e `systemctl reload nginx`. Se não resolve em 30 s → **plano B** |
| **Batota (≥ 7000 pts em 26 s)** | Em 1.º com tempo impossível | Agora o servidor recusa tempos < 35 s e `finish` sem progresso; se aparecer outro caso, o anfitrião **desqualifica à mão** (R10) |
| **Telemóvel antigo/lento** | 13–17 s a carregar; FPS baixo | Esperar; o ranking **não penaliza** telemóveis lentos |
| **Recarregou a página a meio da corrida** | Nível recomeça | **Não corrigido** (R15): quem recarregou perde progresso; reforçar «não recarreguem» |
| **Perdeu-se o token** | Não se assume a sala | Ver 6.6: 🔑 → log → novo `HOST_TOKEN` + reiniciar (a sala volta com os jogadores) |
| **Chegou alguém de fora (sem login)** | Nomes ofensivos/robôs | O anfitrião remove com ×; ligar o login ou mudar `FIXED_ROOM` (ex. `DSTELECOM2`) mantendo o token |

**Critérios para o plano B** (apoio técnico decide, anfitrião executa): (a) `/healthz` falha 2× em 30 s; (b) >20 % dos telemóveis «sem ligação» durante >60 s **e o problema é do servidor, não da operadora**; (c) a TV mostra «Sala não encontrada» depois de reabrir o host com o token.
**Critério para o plano C:** o domínio deixa de abrir em todos os telemóveis (Cloudflare/DNS) ou o plano B também falha.

---

## 9. O que o dono tem de fornecer / decidir (com prazo)

Os prazos assumem D = 23/12 (M0 = 9/12). Se o dia D for antes, **todos os prazos encolhem proporcionalmente**.

| # | O quê | Porquê | Prazo | Estado |
|---|---|---|---|---|
| 1 | **Data, hora e local** do evento (e a hora da corrida, H) | Tudo o resto conta a partir daqui | **D-14 (hoje)** | ☐ |
| 2 | **Permissão para visitar o local** com as 4 operadoras (visita prévia + M7 + D-1) e contacto do local/TI para o **cabo da TV** | A cobertura 4G/5G é o maior risco | **D-13** | ☐ |
| 3 | **Domínio/subdomínio** (recomendado `jogo.dstelecom.pt`) e **acesso ao DNS** (Cloudflare) + **um domínio alternativo** para o plano C | HTTPS, QR e planos B/C | **D-13** | ☐ |
| 4 | **Login ou não?** Se sim: **conta SMTP** (servidor, utilizador, palavra-passe, remetente `@dstelecom.pt`, quota ≥ 300 emails/h) **e** SPF/DKIM; se não: **login desligado** | Decide em M3/M5 (secção 5.6) | **D-12** | ☐ |
| 5 | **Acesso SSH** à VPS A (**1–2 GB; recomendado 2 vCPU/2 GB**) e à **VPS B** (custo, fornecedor) **ou** decidir a **opção Cloudflare Tunnel no PC do dono** (6.3) + painéis (snapshots) | Deploy, monitorização e plano B | **D-13** | ☐ |
| 6 | **`HOST_TOKEN`** (≥ 12 caracteres `[A-Za-z0-9._~-]`): quem o gera, quem o guarda (**2 pessoas**) e como se entrega ao anfitrião e ao PC de reserva | O servidor **não arranca** sem ele; sala `DSTELECOM` só se assume com ele | **D-12** | ☐ |
| 7 | **Quem faz o quê** no dia D (secção 7.1) | Papéis por preencher | **D-10** | ☐ |
| 8 | **Prémios**: quantos (top 3?), quando, quem entrega, e a regra de desqualificação (R10) | Narração e ranking | **D-10** | ☐ |
| 9 | **Equipamento no local**: PC do anfitrião (com placa gráfica, cabo, 1920×1080), **router/dongle 4G de reserva** (outra operadora), projetor/TV, **som**, extensões, **PC de reserva com 4G** | A TV é onde se gasta mais desempenho | **D-7** | ☐ |
| 10 | **Aparelhos de reserva e dados**: 3 telemóveis de reserva (1 iPhone, 2 Androids) com SIM de dados + 2–3 **hotspots 4G/5G** de operadoras diferentes | ≈ 5 % sem dados/sinal | **D-8** | ☐ |
| 11 | **Telemóveis e pessoas para o ensaio 1** (≥ 10; **incluir 1 iPhone real**; **das 4 operadoras**) e **para o ensaio no local** (≥ 50) | O iPhone e a rede móvel nunca foram testados | **D-10** | ☐ |
| 12 | **Impressão**: folhas A3/A4 do QR com o link por extenso e do QR de reserva (plano C) | Distribuir pela sala | **D-4** | ☐ |
| 13 | **Aprovação do congelamento** (D-5) e do **plano B/C** (outra VPS **ou** PC com Tunnel) | Sem isto, não há plano B | **D-8** | ☐ |
| 14 | **Comunicação às pessoas** (antes do evento): «**Leva o telemóvel carregado, com dados móveis; vais gastar menos de 2 MB; usa o 4G/5G em vez do Wi-Fi; não recarregues a página**» + link da sala | Evita pessoas sem dados/com Wi-Fi | **D-3** | ☐ |
| 15 | **Guarda dos registos**: onde guardar o ranking final | Comunicação interna | **D-3** | ☐ |
| 16 | **Pequena alteração aos scripts de teste** (opção de endereço remoto) para o teste de carga contra a VPS real (M3) | Hoje só testam um servidor local | **D-12** | ☐ |

**Registo do congelamento (preencher em D-5):** commit `____________` · tag `evento` · snapshot VPS A ☐ · snapshot VPS B ☐ · `.env` (com token) guardado ☐ · `data/` copiado ☐ · QR e folhas impressos ☐ · script de troca A→B (ou A→PC) testado ☐ · 4G de reserva testado ☐ · ensaios limpos (`FIXED_ROOM` voltou a `DSTELECOM`) ☐.

---

## Anexo A — Fontes

- `verificacao\correcoes-evento-relatorio.md` (correções e testes; cenário 8 de rede móvel; sala fixa `DSTELECOM`)
- `DEPLOY.md` (§4.5 nginx em 2 passos, §4.7 dados móveis, §5b dia do evento), `.env.example`, `deploy\nginx.conf`, `docker-compose.yml`, `ecosystem.config.cjs`
- `verificacao\carga-100-relatorio.md`, `verificacao\caos-evento-relatorio.md`, `verificacao\compat\LEIAME.md`
- Auditorias **h-1if** (servidor), **h-1ig** (iOS/Android)

## Anexo B — O que continua por provar (**[POR PROVAR NO ENSAIO]**)

- **iPhone/Safari real**: áudio, Wake Lock, rotação, teclado (só provados em Chromium emulado).
- **Operadoras reais** (MEO, NOS, Vodafone, Digi): cobertura no local, CGNAT real, tempos limite de NAT, 5G↔4G.
- **nginx, Docker e Cloudflare reais**: `nginx -t`, limites, `real_ip`, WebSocket, brotli, **troca de origem** (plano B) e **Cloudflare Tunnel** (plano B opcional).
- **A VPS real** (CPU/rede) e a latência pela internet (M3); os scripts ainda não apontam para um URL remoto.
- **SMTP real** (entrega e spam em `@dstelecom.pt`).
- **Consumo de dados** do lobby e do ranking: estimativa; medir (T14).
- **Não corrigido por decisão** (e mitigação): ecrã de carregamento; recarregar a página recomeça o nível; browsers internos; gestos de borda; aurora em Android fraco; teclado do iPhone; fechar a ronda quando ≥ 90 % terminaram; batota «séria» com progresso falso; filtro de palavrões.
