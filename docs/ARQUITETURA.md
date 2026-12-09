# Arquitetura

Visão técnica do jogo «Fibra ótica na casa do Pai Natal». Para jogar/instalar ver o [`README.md`](../README.md); mensagens e rotas em [`PROTOCOLO.md`](PROTOCOLO.md).

## Componentes

| Componente | Ficheiro | Papel |
|---|---|---|
| Jogo (telemóvel / individual) | `index.html` | Phaser; corre a fase inteira localmente. Em grupo liga-se por WebSocket, envia o progresso e o resultado; guarda `pid` e nome em `localStorage` para reconectar. Sem servidor funciona sozinho (ranking local). |
| Ecrã principal | `host.html` | Cliente do anfitrião: QR, lista de jogadores, corrida ao vivo, ranking final paginado, controlos (começar, encerrar, nova ronda, remover). |
| Servidor | `server/server.mjs` | HTTP (estáticos, QR, áudio, healthz) + WebSocket (salas). Um único processo; regras de pontuação iguais às do `index.html`. |
| Login e ranking persistente | `server/auth.mjs` | Código de 6 dígitos por email `@dstelecom.pt`, sessões por cookie assinado, ranking geral em `DATA_DIR/auth.json`. Desligado por omissão. |
| Narração | `audio/voz/*.mp3` + `audio/falas.json` | Falas pt-PT geradas por TTS (xAI); `guiao.md` lista os gatilhos. |
| Deploy | `Dockerfile`, `docker-compose.yml`, `ecosystem.config.cjs`, `deploy/nginx*.conf` | Docker (recomendado) ou pm2, atrás de nginx com HTTPS. |

## Fluxo de uma corrida

1. O servidor arranca e cria a sala `DSTELECOM` (ou restaura-a de `rooms.json`). Os telemóveis já podem entrar.
2. O anfitrião abre `/host#t=<HOST_TOKEN>`: `host:create` → `h:ready` (com o QR) e passa a receber `h:state`.
3. Cada jogador faz `join`; fica no lobby com o seu `pid` (secreto) e `pub` (público).
4. `host:start` → fase `countdown` com `startAt` **absoluto** (relógio do servidor, que o telemóvel corrige com a latência medida por `ping`/`pong`) → `racing`.
5. Durante a corrida cada telemóvel envia `p` (4 Hz); o servidor mantém posição/classificação (`me` para o jogador, `h:state` para o ecrã). A fase é jogada **no telemóvel**: o servidor não está no caminho crítico.
6. Cada jogador envia `finish`; o servidor valida, recalcula os pontos e responde `finish:ack`. A ronda fecha quando todos os *ligados* terminaram, no limite de tempo, ou por `host:end` → `results` a todos. Quem estava desligado nesse instante ainda tem `FINISH_GRACE_S` para ser aceite (o ranking é refeito).
7. `host:newround` volta ao lobby, com os mesmos jogadores.

## Decisões de desenho

- **Servidor autoritativo só onde importa.** A física não é simulada no servidor (200+ pessoas, redes móveis): ele valida tempo mínimo (`MIN_FINISH_S`), tolerância de relógio (3 s), progresso plausível (etapa final, junto à casa) e recalcula `calcScore`. Contra a batota simples chega; não pretende ser à prova de um cliente totalmente adulterado.
- **Sala única e fixa.** `FIXED_ROOM=DSTELECOM`: o QR e o link são sempre os mesmos, a sala existe desde o arranque, nunca é apagada e aceita variações de maiúsculas/hífenes. Sem a sala fixa (`off`) há códigos aleatórios de 4 letras e `MAX_ROOMS`.
- **`HOST_TOKEN` obrigatório em produção.** Quem abrir `/host` antes do organizador não pode ficar com a sala. O token vai no fragmento `#` do endereço (nunca chega aos logs do nginx); a chave da sala também permite assumi-la (link de recuperação `/host#r=SALA&k=CHAVE`).
- **Id público ≠ id secreto.** O ranking e o ecrã principal usam `pub`; o `pid` de sessão só vai para o próprio telemóvel.
- **Ligações móveis.** Tolerância a CGNAT (muitos telemóveis no mesmo IP: nenhum limite por IP é baixo), troca de antena (reconexão com recuo, `visibilitychange`/`online`/`navigator.connection.change`), perdas e latência de 100-500 ms. O servidor espera `GONE_AFTER_S` (150 s) por um telemóvel desligado antes de deixar de o esperar e só o apaga ao fim de `PURGE_AFTER_S` (30 min), para que um ecrã bloqueado no lobby não perca o lugar.
- **Descarga leve.** HTML + Phaser ≈ 350 KB com brotli/gzip preparado em memória, `ETag`/304, Phaser com cache imutável; as vozes vêm sob pedido com `Range`.
- **Backpressure no ecrã principal.** O estado só é enviado ao anfitrião quando o anterior já foi despachado (`bufferedAmount`); o ranking completo (≈ 55 KB × 300 telemóveis) é reenviado a todos no máximo 10 vezes por ronda.

## Persistência e recuperação

- `DATA_DIR/rooms.json` (por omissão `./data`; `/data` no Docker): código, chave do anfitrião, ronda, resultados e jogadores. Escrita atómica (`.tmp` + `rename`, modo `0600`), de 2 em 2 s quando há alterações e ao receber `SIGTERM`/`SIGINT`.
- No arranque as salas são restauradas com todos os jogadores como «desligados» até voltarem com o `pid`. Ficheiro ilegível não é sobrescrito sem cópia; salas aleatórias com mais de 3 h de inatividade não ressuscitam; a sala fixa volta sempre.
- Um `kill -9` a meio da corrida: o `restart` do Docker/pm2 levanta o processo (≈ 0,4 s), os telemóveis tentam de novo durante ~60 s e a TV retoma com a chave guardada ou o `HOST_TOKEN`.
- Erros isolados (`uncaughtException`) não derrubam a sala; uma avalanche (≥ 30/min) faz o processo sair para ser reiniciado pelo supervisor.

## Segurança

- Origem do WebSocket validada; mensagens ≤ 8 KB e ≤ 60/s por ligação; ligações sem `join` fechadas em 10 s.
- Nomes saneados (sem HTML/controlo, emojis cortados por grafema, 16 caracteres) e únicos por sala.
- Login: código guardado só como hash, 5 tentativas, uso único, 5 pedidos/hora por email (limite por IP alto de propósito, por causa do NAT), cookie `HttpOnly`/`SameSite=Lax`/`Secure` em HTTPS, proteção CSRF por origem.
- Contentor sem privilégios (`USER node`), porta publicada só em `127.0.0.1` (o público entra pelo nginx).
- Os segredos (`.env`, `HOST_TOKEN`, `AUTH_SECRET`, SMTP) vivem só na VPS; a chave xAI nunca vai para o servidor do jogo.

## Limites conhecidos

- **Uma só instância** (as salas vivem em memória): sem cluster nem balanceamento.
- **Não há anticheat completo**: o cliente corre a fase; o servidor só valida plausibilidade.
- **Não substituído por prova real:** 4G/5G em operadoras reais, iPhone real (áudio, rotação), nginx/Cloudflare reais — ver o ensaio em [`PLANO-EVENTO.md`](../PLANO-EVENTO.md) §4 e [`DEPLOY.md`](../DEPLOY.md) §5b.
