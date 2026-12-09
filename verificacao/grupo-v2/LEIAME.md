# Grupo v2 — história sincronizada, cena final antes do ranking, texto legível

Resultados (9/12/2026), Chromium com emulação de telemóvel; saídas em `saida-*.txt` e capturas `.png` nesta pasta (as capturas ficam só no PC, ver `.gitignore`).

| Teste | Resultado |
|---|---|
| `e2e-individual` | 14/14 |
| `e2e-toque` | 9/9 |
| `correcoes-cliente` | 54/54 |
| `correcoes-servidor` (inclui a nova secção «história», INTRO_S) | 94/94 |
| `e2e-grupo` (fluxo novo: 2 rondas, INTRO_S=20, salto, reload na história, cena final antes do ranking) | 72/72 |
| `grupo-v2-shots` (844×390 e iPhone SE 568×320) | 20/20 |
| `caos-evento` cenários 1, 5, 8 com 250 jogadores (INTRO_S=20 por omissão) | 1 PASSOU · 5 PASSOU · 8 PASSOU |

Sincronia: o servidor soma `INTRO_S` (20 s) à hora de partida (`startAt = agora + INTRO_S + COUNTDOWN_S`); os telemóveis mostram o painel certo pelo relógio do servidor (27 % / 61 % / 100 % do tempo). Dispersão do arranque 13–16 ms (limite do teste 250 ms).

Capturas: `lobby-*`, `intro-painel1/2/3-*`, `contagem-*`, `fim-cena-final-844x390`, `ranking-*`, `intro-ecra-principal`.
