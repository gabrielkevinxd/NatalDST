# Teste de carga — corrida com 100 e 200 jogadores

**Resultado: o servidor aguenta.** Com 100 jogadores usou, em média, cerca de 5 % de um processador e 64 MB de memória. Com 200 usou cerca de 8 % e 69 MB. Ninguém foi recusado, nenhuma ligação caiu sem ser de propósito e os resultados foram todos aceites.

## Como foi feito

- Servidor real, na porta 3200 (a porta 3000 do outro teste não foi tocada).
- **96 jogadores simulados** (ligação WebSocket com o protocolo verdadeiro: nomes portugueses variados, posição 4 vezes por segundo, velocidades diferentes, renas, cabo) **+ 4 telemóveis reais** (Chromium emulado, ecrã deitado, só toques) = 100 jogadores.
- Entre os simulados: 5 desistiram a meio e nunca chegaram (de propósito), 8 perderam a ligação durante a corrida e voltaram ao fim de 3 a 6 s. Os 8 voltaram com o mesmo jogador, sem duplicar.
- O ecrã principal foi o `host.html` verdadeiro, em 1920×1080, e foi filmado.
- Repetido com **200** (197 simulados + 3 telemóveis reais), sem filmar.
- Tudo corre na mesma máquina que o servidor (16 processadores), por isso os valores de FPS dos navegadores estão pessimistas (ver abaixo).

## Números

| | 100 jogadores | 200 jogadores |
|---|---|---|
| Chegaram à meta / total | 95 / 100 (os 5 que desistiram não chegam) | 190 / 200 |
| Resultados recusados pelo servidor | 0 | 0 |
| Ligações caídas sem querer | 0 | 0 |
| Reconexões (feitas de propósito) | 8 de 8 certas | 11 de 11 certas |
| Erros de consola nos navegadores | 0 | 0 |
| Processador do servidor, média na corrida | 5,4 % de um núcleo | 7,7 % |
| Processador do servidor, pico | 20 % | 24 % |
| Memória do servidor (pico) | 65 MB | 69 MB |
| Mensagens enviadas por segundo (média / pico) | 164 / 457 | 433 / 964 |
| Dados enviados por segundo (média) | 80 KB/s | 167 KB/s |
| Dados recebidos por segundo (média) | 18 KB/s | 36 KB/s |
| Atraso de resposta (ping), mediana | 1 ms | 1 ms |
| Atraso de resposta, 95 % | 7 ms | 5 ms |
| Atraso de resposta, 99 % | 20 ms | 12 ms |
| Maior pausa do servidor entre tarefas | 247 ms | 28 ms |
| FPS do ecrã principal na corrida (média) | 39 | 52 |
| FPS dos telemóveis (média) | 20 | 36 |
| Atraso entre o telemóvel e o ecrã principal mostrar o avatar (mediana / 95 %) | cerca de 130 ms / 260 ms | cerca de 140 ms / 290 ms |

Notas para ler os números:
- **Pico de dados enviados:** acontece uma vez, no fim da corrida, quando o servidor envia o ranking completo a todos os telemóveis (1,5 MB num instante com 100; 6 MB com 200). Dura menos de um segundo.
- **FPS:** 4 navegadores a jogar, o ecrã principal a gravar vídeo e 96 jogadores simulados na mesma máquina são muito mais pesados do que um telemóvel a jogar sozinho. Com 3 telemóveis (200) e sem gravação os FPS subiram. Em telemóveis verdadeiros, cada um só tem de correr o seu jogo.
- A “maior pausa” de 247 ms (teste de 100, com gravação de vídeo) foi um pico isolado; no teste de 200, sem gravação, foi de 28 ms. Não investiguei a causa.

## O que foi alterado

**Servidor (`server\server.mjs`, cópia de segurança em `server.backup.mjs`)**
- Limite por sala passou de 30 para **150** por omissão. Muda-se com `MAX_PLAYERS=200` ou `--max 200` (também aceita `MAX_JOGADORES`).
- Entradas e saídas em massa já não geram um envio ao ecrã principal por cada pessoa. Ficam juntas num só envio, 4 vezes por segundo.
- A lista de nomes nos telemóveis (sala de espera) passa a ser enviada no máximo 2 vezes por segundo, em vez de uma vez por cada pessoa que entra (isto era o ponto mais caro: cada entrada fazia um envio a todos).
- As mensagens iguais para todos (contagem, início, ranking, lista de nomes) são preparadas uma só vez, não uma por jogador.
- Contadores para medição (só aparecem com `STATS=1`, desligado por omissão). Regras do jogo e pontuação **não** foram mexidas.

**Ecrã principal (`host.html`, cópia em `host.backup2.html`)** — com mais de 30 jogadores passa a modo compacto; com 30 ou menos fica igual ao que era:
- Sala de espera: nomes pequenos em colunas, contador grande “100 / 150”. Cabem 150.
- Corrida: pistas só dos 20 primeiros, com nomes legíveis, e em baixo o **pelotão** com todos os jogadores como pontos coloridos na mesma escala do percurso, mais o número de quem ainda corre.
- Classificação ao vivo: top 10 e o total.
- Resultados: o pódio fica igual. O ranking final passa a páginas de 30, que mudam sozinhas a cada 6 s (ou ao tocar no ranking), com indicador de página.

**Testes** — `server\test\carga-100.mjs` (novo). Os testes `e2e-grupo.mjs` e `e2e-individual.mjs` ganharam só a opção de escolher a porta (`E2E_PORT=3200`).

## Limites recomendados

- Até **150 jogadores por sala** (limite por omissão). Sobe-se a 200 sem problema para o servidor; o ecrã principal paginado já o suporta (testado).
- Uma sala só. Para mais de 200, ou duas salas com dois ecrãs, o servidor aguenta, mas não foi testado aqui.

## Requisitos de máquina

- **Servidor:** qualquer portátil recente ou uma VPS mínima (1 processador, 512 MB de memória). Node 18 ou mais recente. Mal se nota carga.
- **Ecrã principal:** é aqui que se gasta mais. Computador com placa gráfica a sério (ou pelo menos integrada recente) ligado ao projetor por cabo, Chrome ou Edge atualizado, em ecrã inteiro 1920×1080. Nos testes usou-se aceleração gráfica (D3D11); sem ela o ecrã principal não foi medido.
- Servidor e ecrã principal podem ser a mesma máquina.

## Risco do Wi-Fi (é um problema à parte)

O servidor não é o ponto fraco. O **Wi-Fi do sítio** é. Cada telemóvel mantém uma ligação aberta e envia/recebe poucos dados, mas **100 a 200 telemóveis ao mesmo tempo é muito para um router doméstico ou de operador**: muitos só aguentam bem 30 a 50 aparelhos ligados. Neste teste os telemóveis simulados não passaram por Wi-Fi, por isso este risco **não foi medido**. Recomendações:
- Ponto de acesso profissional (ou vários) para eventos, de preferência 5 GHz, e o servidor ligado ao router por cabo.
- Se der, testar no local com pessoas a sério antes do evento (por exemplo 30 telemóveis primeiro).
- O fim da corrida envia o ranking completo a todos ao mesmo tempo (cerca de 11 KB por telemóvel com 100, 22 KB com 200): se o Wi-Fi for fraco, alguns telemóveis vão ver o ranking com atraso de alguns segundos.
- Quem perder a ligação volta sozinho ao mesmo lugar (testado: 8 de 8 e 11 de 11).

## Ficheiros

- Vídeo do ecrã principal: `gravacao\teste-100-jogadores-ecra-principal.mp4` (1920×1080, H.264, 30 fps)
- Vídeo de um telemóvel (Ana): `gravacao\teste-100-jogadores-telemovel.mp4`
- Fotogramas: `verificacao\carga-100-frame-01.png` … `carga-100-frame-08.png`
- Números completos: `verificacao\carga-100-resultado.json` e `carga-200-resultado.json`
- Teste de carga: `server\test\carga-100.mjs` (`node carga-100.mjs --n 100 --phones 4 --film`)
