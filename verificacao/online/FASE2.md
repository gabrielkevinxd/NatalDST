# Verificação online — Fase 2 (2026-12-13)

Corrida completa em produção (https://natal.devlopereu.com, sala fixa DSTELECOM) com o anfitrião real (link `host#t=***`, lido do cofre DPAPI só em memória) e 4 telemóveis emulados TESTE-A…D (2 com perfil iPhone, 2 com perfil Pixel, paisagem, 4G 150 ms; Chromium, WebKit não instalado). Script: `server/test/online-corrida.mjs`. Resultados brutos: `verificacao/online/fase2/corrida-resultado.json`. Execução final: 30/31 verificações; a única "falha" era um bug do próprio script (ver nota 3), não do jogo.

## Versão em produção
`host.html` servido = `host.html` de HEAD ed17b45 (só difere na linha 369, o mapa de versões `VOZV` que o servidor injeta). Tem `ligados / ` no contador. **O redeploy de ed17b45 já foi feito**: ao abrir o host aparece "0 ligados / 300" e os fantasmas TESTE-1/TESTE-2 da fase 1 saíram da lista do lobby cerca de 2½ min depois (GONE_AFTER_S=150 s; o servidor tinha acabado de reiniciar). (Uma leitura anterior, uns minutos antes, ainda mostrava a versão antiga.)

## Tabela

| # | Ponto | Resultado |
|---|-------|-----------|
| 1 | Versão em produção = ed17b45 | **PASSOU** (redeploy feito) |
| 2a | Host: sala DSTELECOM | **PASSOU** |
| 2b | Host: QR (150 px) + URL `natal.devlopereu.com/?sala=DSTELECOM` | **PASSOU** |
| 2c | Host: botão "Ativar som e narração" → "Som ligado" | **PASSOU** |
| 2d | Lobby: 0 reais, 0 fantasmas visíveis (TESTE-1/2 já purgados), contador "0 ligados / 300" | **PASSOU** (ver achado 1) |
| 3 | 4 telemóveis (2 iPhone-UA + 2 Pixel-UA, horizontal, 4G 150 ms) no lobby | **PASSOU** |
| 4a | História no host (painel + legenda) e vozes intro_1/2/3 (call → playing → ended) depois de "Ativar som" | **PASSOU** |
| 4b | História nos telemóveis a avançar sozinha (Intro#0→#1→#2) | **PASSOU** (4/4) |
| 4c | 0 pedidos a `/audio/voz/` nos telemóveis | **PASSOU** (0/0/0/0) |
| 4d | Contagem sincronizada (diferença 15 ms entre telemóveis; arranque com dispersão 9 ms) | **PASSOU** |
| 5a | ≥ 2 chegam à casa com tempos diferentes | **PASSOU** (A 0:49,4 · C 0:55,8 · B 1:04,4) |
| 5b | Rena: TESTE-B não evita renas (3 batidas, −450 pts) | **PASSOU** |
| 5c | TESTE-D não termina → "não terminou" | **PASSOU** |
| 5d | Cena final no telemóvel antes do ranking (Game → End "Natal ligado!" → MPEnd) | **PASSOU** (3/3) |
| 5e | Ranking igual no host e nos 4 telemóveis (mesmos dados/ordem), com décimas `m:ss,d` | **PASSOU** |
| 5f | Pódio no host com os 3 primeiros e "tempo m:ss,d" | **PASSOU** |
| 5g | "Encerrar corrida" → "Jogo encerrado pelo anfitrião" no host e nos telemóveis | **PASSOU** |
| 6a | TESTE-C offline 15 s: host viu-o desligado, voltou com o mesmo id, terminou em 2.º | **PASSOU** |
| 6b | Host recarregado a meio da corrida: retoma `racing` na sala DSTELECOM, com os jogadores e as faixas | **PASSOU** |
| 7 | Zero console / pageerror / requestfailed / HTTP ≥ 400 | **PASSOU** (nos 5 contextos; a queda de C e a recarga do host provocaram apenas erros esperados, filtrados: nenhum apareceu) |
| 8 | Limpeza | **PASSOU** (ver estado final) |

## Achados
1. **"Nova ronda" arrasta os jogadores antigos para o ranking e ocupam os nomes.** O lobby já os esconde (GONE_AFTER_S), mas no ranking final aparecem 18 linhas (4 jogadores + 14 TESTE-* de rondas/execuções anteriores, todos "não terminou"), e os nomes reutilizados saem como `TESTE-A (2)`, `(3)`, `(4)`. No ecrã principal e nos telemóveis só se vêem 10 linhas por causa disto. Para o evento: depois de testes com os mesmos nomes (ou entre rondas) convém purgar os desligados antes de um ranking público. Não é uma falha de produção do fix ed17b45, é um efeito do desenho "o lugar fica guardado até PURGE_AFTER_S (30 min), só se purga em lobby".
2. A 1.ª tentativa abortou a meio da corrida (bug do script: o host a recarregar). A sala ficou em `racing`; foi encerrada pelo botão e foi preciso um "Nova ronda" para voltar ao lobby (ronda 7 no fim; 4 execuções = ronda 4…7).
3. Nota sobre o script: na última execução a verificação "ordem dos nomes no telemóvel" falhou por erro do próprio script (contava o nome do jogador no cartão da esquerda e as 10 linhas visíveis). Corrigi o script depois; **não voltei a correr a corrida** (cada execução acrescenta mais 4 desligados à sala). A ordem foi confirmada pelos dados (`MP.results` igual ao do host nos 4 telemóveis) e visualmente nas capturas 08/09: A 5835 · C 5800 · B 5385 · D não terminou.

## Estado final da sala
Ronda 7, fase **terminada** ("Jogo encerrado pelo anfitrião"), 0 ligados, nenhuma corrida a decorrer; os 4 telemóveis TESTE-* e o host de teste foram fechados. Ranking/pódio da ronda de teste ficam no ecrã até alguém carregar em "Nova ronda" (não carreguei, a não ser nas duas vezes em que era necessário para sair de `ended` antes de testar). Para o evento: "Nova ronda" no host, e os desligados TESTE-* saem da lista passados GONE_AFTER_S/PURGE_AFTER_S.

## Capturas (`verificacao/online/fase2/`, Playwright headless: sem barra de endereço, token fora)
`01-host-lobby.png` · `02-host-lobby-4-jogadores.png` · `03-host-historia.png` · `04-telemovel-historia.png` · `05-host-corrida.png` · `06-telemovel-cena-final.png` · `07-host-ranking-podio.png` · `08-telemovel-ranking.png` · `09-telemovel-nao-terminou-encerrado.png` · `10-host-encerrado.png` · `11-host-estado-final.png`. Revistas uma a uma: o token não aparece (só o botão "Link de recuperação", sem clicar).
