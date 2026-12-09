# Guião de narração — "Fibra do Pai Natal" (dstelecom)

Língua: **português de Portugal (pt-PT)**. Tom: caloroso, de conto de Natal. A fonte de verdade para a geração é `audio\falas.json` (mesmos ids e textos).

| id | Gatilho no jogo | Fala |
|---|---|---|
| `titulo_abertura` | Cena Title, ao abrir | Bem-vindo à aldeia do Pai Natal! Escreve o teu nome e ajuda o técnico da dstelecom a ligar o Natal. |
| `intro_1` | Intro, painel 1 | Véspera de Natal. Na aldeia do Pai Natal, a internet deixou de funcionar. |
| `intro_2` | Intro, painel 2 | Os pedidos das crianças chegam por Wi-Fi. Sem cobertura de fibra, não há forma de eles chegarem! |
| `intro_3` | Intro, painel 3 | Mas há esperança: um técnico da dstelecom faz-se à estrada para levar fibra ótica à casa do Pai Natal! |
| `roe_ligado` | toast "ROE ligado!" | Rede ligada! Agora sobe a cada poste e fixa o cabo. |
| `poste_fixo` | toast "Poste N de M fixo!" | Poste fixo! Bom trabalho, técnico da dstelecom. |
| `pdo_ligado` | toast "PDO ligado!" | PDO ligado! Agora puxa o cabo até à casa do Pai Natal. |
| `renas` | toast "Uma rena atravessou-se!" | Cuidado com as renas! Perdeste cabo. |
| `vento` | toast "Rajada de vento!" | Rajada de vento! Segura-te ao poste! |
| `bobina_vazia` | toast "Bobina vazia!" | Bobina vazia! Volta ao ponto de reabastecimento. |
| `vitoria` | Cena End "Natal ligado!" | Natal ligado! A fibra da dstelecom chegou à casa do Pai Natal, e os pedidos das crianças já estão a chegar. Feliz Natal! |
| `redes_gancho` | Vídeo para redes sociais, gancho | O Pai Natal ficou sem internet! |
| `redes_cta` | Vídeo para redes sociais, chamada final | Consegues ligar o Natal mais depressa? Comenta o teu tempo! |

Notas: as falas do Intro seguem as legendas atuais, só encurtadas para falar. "ROE" foi dito "Rede" para soar bem; se o dono preferir a sigla, trocar no `falas.json`. Falas de jogo são para tocar com no máximo uma de cada vez (cooldown no código de integração).
