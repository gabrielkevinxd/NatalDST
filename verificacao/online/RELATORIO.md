# Verificação online — Fase 1 (2026-12-13)

Alvo: https://natal.devlopereu.com (natal2 é idêntico, byte a byte). Sem token de anfitrião, sem SSH/Coolify, sem carga. HEAD local: e0bb177.

## Resumo

| # | Ponto | Resultado |
|---|-------|-----------|
| 1 | Versão em produção = HEAD (97399dc/e0bb177) | **PASSOU** |
| 2 | Recursos: nenhum 4xx/5xx; compressão e cache | **PASSOU** (16/16 com 200) |
| 3 | Solo online, iPhone + Pixel, 4G (150 ms, 5 Mbps), partida completa | **PASSOU** (14/14) |
| 4a | Grupo: redirecionamento, lobby, sem "Sala DSTELECOM", wss /ws, 60 s com pings, sem /audio/voz/, reconexão | **PASSOU** |
| 4b | Grupo: jogador que fecha o separador sai do lobby | **FALHOU** (ver Achados) |
| 5 | Sem testes de carga | cumprido |

## 1. Versão
- `host.html` servido == `host.html` do HEAD (md5 idêntico depois de normalizar a única substituição do servidor, o mapa `VOZV`). Tem `fmtTimeD` (décimas `m:ss,d`, commit 97399dc), não tem "Sala DSTELECOM".
- `index.html` servido == HEAD, com as duas reescritas que o servidor faz por desenho: `/*VOZV*/{}` → mapa `{id:hash}` (`?v=` nos mp3) e o Phaser do cdnjs → `/vendor/phaser.min.js?v=…`. Contém "Jogar em Grupo".
- Conclusão: produção está no conteúdo de 97399dc/e0bb177 (as alterações de e0bb177 foram só do guia/PDF, que não são servidas). Não está numa versão antiga.

## 2. Recursos e primeira carga
Ver `recursos.json`. Phaser 1,18 MB → 276 KB em br (`cf-cache-status: HIT`, `immutable`, 1 ano). HTML 195 KB em br, `no-cache`, DYNAMIC. mp3 de voz 31–123 KB (13 ficheiros, ~0,80 MB), sem compressão (já são mp3), `public, max-age=31536000, immutable`; no 1.º GET vinham `MISS` (cache de borda fria; 1 só `HIT`). `/api/auth/config`: gzip, `no-store`. Não há imagens/spritesheets/efeitos externos (gerados em canvas).
- **Primeira carga (ecrã inicial, 4G):** ~0,36 MB na rede, 9 pedidos, 2,0–2,1 s até ao título.
- Partida completa em solo (voz incluída, à medida que toca): ~1,18 MB, 21 pedidos. Todos os 13 mp3 + Phaser + HTML: ~1,4 MB.

## 3. Solo online (4G, Chromium emulando iPhone e Pixel — WebKit não está instalado)
iPhone (844×390): chegou à casa do Pai Natal em 85,6 s, 5350 pts. Pixel (915×412): 89,3 s, 5160 pts. Ranking local gravado com a pontuação da fórmula; voz sem error/fail; zero console/pageerror/requestfailed/HTTP≥400.

## 4. Grupo (só a entrada; TESTE-1 iPhone-UA, TESTE-2 Pixel-UA)
- `/dstelecom` → `/?sala=DSTELECOM` (302): OK. Lobby "Olá, TESTE-n!" + "À espera do início…" + "2 jogadores na sala": OK. "Sala DSTELECOM" ausente: OK. `wss://natal.devlopereu.com/ws` aberto: OK.
- 60 s ligados: 15 pings e 15 pongs por cliente, 0 quedas. Pedidos a `/audio/voz/`: 0.
- Reconexão (10 s offline): texto "Sem ligação — a tentar de novo…", voltou ao lobby 0,5 s depois de repor a rede, sem duplicado (2 jogadores).
- Saída: ver Achados.

## Achados
1. **Jogadores desligados continuam no lobby** (FALHOU "saem"). TESTE-2 fechou o contexto e, 90 s depois, o lobby de TESTE-1 ainda mostrava 2 jogadores. É desenho do servidor (`server.mjs`: `pushRoster` usa `racers(r)`, que não filtra `!p.ws`; retém para reconexão até `PURGE_AFTER_S`=30 min; `GONE_AFTER_S`=150 s só deixa de bloquear o fim da ronda). Consequência no evento: quem fecha o separador/bloqueia o telemóvel fica "fantasma" na lista e na contagem do lobby do anfitrião. **TESTE-1 e TESTE-2 ficaram agora na sala DSTELECOM de produção**; sem token não os consigo tirar (só caem 30 min depois, ao iniciar uma ronda). Recomendo ao anfitrião verificar que desaparecem antes do evento, e (opcional) filtrar desligados da lista do lobby.
2. Único erro de consola do grupo: `ERR_INTERNET_DISCONNECTED` no WebSocket de TESTE-1 durante o offline que provocámos — esperado (o script passa a ignorá-lo). Todo o resto: zero erros.
3. Primeiro pedido dos mp3 dá `cf-cache-status: MISS` (cache fria): os primeiros telemóveis a tocar cada fala vão à origem; convém aquecer a cache (um GET a cada URL antes do evento, o que `online-recursos.mjs` já faz).

## Capturas
`verificacao/online/solo-{iphone,android}-0{1..5}-*.png`, `grupo-TESTE-1-lobby.png`, `grupo-TESTE-2-lobby.png`, `grupo-TESTE-1-offline.png`, `grupo-TESTE-1-reconectado.png`. Logs/JSON: `solo-log.txt`, `solo-resultado.json`, `grupo-log.txt`, `grupo-resultado.json`, `recursos.json`.

## Scripts (server/test/)
- `online-recursos.mjs [--url=…]`, `online-solo.mjs [--url=…] [--perfil=android|iphone|ambos]`, `online-grupo.mjs [--url=…] [--segundos=60]` — só HTTP/WS públicos.
- `e2e-individual.mjs --url=https://…` (novo): joga o modo http contra um servidor remoto; sem `--url` mantém o comportamento local (confirmado: 9/9 em local).
- `online-grupo.mjs` foi ajustado depois da corrida (ignora o erro esperado do offline e espera 30 s em vez de 90 s pela saída); não voltou a correr para não deixar mais jogadores fantasma na sala.

## Recomendação para a Fase 2 (corrida completa com token, 200 jogadores)
- **Não gerar a carga de casa nem de um só IP**: 200 WebSockets + tráfego de 1 origem arriscam rate-limit/WAF da Cloudflare (bloqueio do IP do dono) e não representam o evento (200 telemóveis em IPs 4G/Wi-Fi distintos).
- Melhor, por ordem: (1) correr o gerador **na própria VPS** apontado a `http://127.0.0.1:<porta>` (ou à rede interna do Coolify): mede servidor + nginx/Traefik sem Cloudflare; já existe `server/test/carga-100.mjs` (100 jogadores: ~5 % de um núcleo, 65 MB). (2) Para validar também a Cloudflare, repartir por 2–3 origens (VPS + 1–2 máquinas) com poucas dezenas de ligações cada, rampa lenta (≥ 5–10 novas ligações/s), e **avisar antes / criar uma regra de Skip no WAF** para o IP de teste (ou um cabeçalho secreto). (3) Ligações WS por IP e `limit_conn`/`limit_req` do nginx: um evento no mesmo Wi-Fi põe 200 telemóveis atrás de 1 IP público (NAT) — garantir `limit_conn` ≥ 300 por IP, `proxy_read_timeout`/`proxy_send_timeout` ≥ 120 s no `/ws` (pings a cada 4 s já mantêm viva), `worker_connections` ≥ 1024 e `ulimit -n` alto; confirmar `Upgrade`/`Connection` no proxy.
- Antes da corrida: aquecer a cache da Cloudflare (GET aos 13 mp3 + Phaser) e confirmar que os TESTE-* desapareceram do lobby.
