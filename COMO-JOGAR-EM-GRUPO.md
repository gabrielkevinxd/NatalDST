# Fibra ótica em casa do Pai Natal — como jogar em grupo

Corrida em grupo: um **ecrã principal** (TV/projetor/PC) mostra todos os jogadores; cada pessoa joga a fase **no seu telemóvel**, entra por QR code e, no fim, há ranking. A sala chama-se sempre **DSTELECOM** (nome fixo; o link é `…/?sala=DSTELECOM`) e pode ser jogada pelo Wi-Fi ou pelos **dados móveis (4G/5G)** quando o servidor está na Internet (ver `DEPLOY.md`).

## 1. Instalar (uma só vez)

Precisas do [Node.js](https://nodejs.org) 18 ou superior.

```
cd server
npm install
```

## 2. Arrancar o servidor

Na pasta do jogo:

```
node server\server.mjs
```

Outra porta: `node server\server.mjs --port 8080` (ou a variável `PORT`). O servidor imprime dois endereços:

- **ECRÃ PRINCIPAL** — `http://localhost:3000/host` (com `HOST_TOKEN` definido: `http://localhost:3000/host#t=O_TEU_TOKEN`)
- **JOGADORES** — `http://192.168.x.x:3000/?sala=DSTELECOM` (o IP do portátil na rede Wi-Fi; é este que vai no QR)

Se o portátil tiver várias redes e o IP escolhido não for o certo, define-o: `set LAN_IP=192.168.1.20` antes de arrancar (PowerShell: `$env:LAN_IP='192.168.1.20'`).

Para parar: `Ctrl+C`.

## 3. Abrir o ecrã principal e juntar jogadores

1. No portátil ligado à TV/projetor abre `http://localhost:3000/host` (ecrã inteiro com F11). Vês o QR code, o nome **DSTELECOM** em letras grandes e *Sala DSTELECOM* no topo.
2. Carrega em **Ativar som e narração** para ouvir a narração (o browser só deixa tocar áudio depois de um clique). **A narração da história e a vitória saem só daqui, das colunas do ecrã principal**: os telemóveis ficam em **silêncio** (180 telemóveis a dizer a mesma coisa seria ruído; também não descarregam os mp3 de voz, o que poupa dados móveis). Os efeitos curtos e a música do jogo continuam nos telemóveis.
3. Os jogadores apontam a câmara ao **QR code** (ou abrem o link `…/?sala=DSTELECOM`: maiúsculas ou minúsculas, tanto faz), escrevem o nome e clicam em **JOGAR** ("Escreve o teu nome e clica em JOGAR"; não há campo de sala e o telemóvel **não mostra o nome da sala**: entram sempre direto na sala **DSTELECOM**, que só aparece no ecrã principal) e esperam. Já podem entrar antes de abrires o ecrã principal: a sala existe desde o arranque do servidor. Aparecem na lista em tempo real.
4. Quando estiverem todos, carrega em **Começar corrida**: primeiro passa a **história** (≈ 20 s): **o ecrã principal mostra os 3 painéis com a narração** (as mesmas imagens e legendas dos telemóveis, sincronizadas pelo relógio do servidor) e **os telemóveis mostram a mesma história em silêncio**, a avançar sozinha sem tocar no ecrã. Se o browser do ecrã principal bloquear o som, aparece um botão grande **Ativar som** (a história continua sincronizada; ao ativar a meio, a voz do painel em curso toca a partir do ponto certo). Depois a contagem de 5 segundos igual em todos os ecrãs e a corrida arranca. Quem carregar em *Saltar* espera pela contagem: ninguém parte antes dos outros. Ao ligar a fibra à casa, cada telemóvel mostra a cena final do Pai Natal ("Natal ligado!", sem voz, ≈ 6,5 s) e só depois o resultado e o ranking; quando a ronda acaba com pelo menos uma chegada, o ecrã principal diz a narração "Natal ligado!".
5. A corrida acaba quando todos chegam ou ao fim de 12 minutos; o anfitrião pode **Encerrar corrida** (dois toques): os ecrãs mostram "Jogo encerrado pelo anfitrião". Depois aparece o pódio e o ranking completo (quem não terminou fica no fim). **Nova ronda** repete na mesma sala, com os mesmos jogadores.

Notas: máximo de **300** jogadores por sala (`MAX_PLAYERS`); o ecrã principal passa a modo compacto/denso com muita gente (testado com 250); quem entra a meio de uma corrida joga na ronda seguinte; quem perde a ligação, bloqueia o ecrã ou recarrega a página volta à corrida com o mesmo nome (o telemóvel guarda o id e reconecta sozinho ao voltar ao primeiro plano). Um telemóvel que fique **mais de 2,5 minutos** desligado deixa de impedir o fim da ronda (mas se voltar e o seu resultado for válido, ainda é aceite durante 2 minutos depois do fim); só é retirado da sala ao fim de 30 minutos (útil se a espera no lobby for longa).

## 4. Limites e problemas comuns

- **Mesma Wi-Fi.** Quando o servidor corre no portátil, os telemóveis têm de estar na **mesma rede** que ele.
- **Redes de empresa ou de convidados** costumam bloquear a ligação entre dispositivos ("isolamento de clientes"). Se o QR abre mas não liga, usa uma rede própria — por exemplo, a partilha de ligação (hotspot) do telemóvel do anfitrião.
- **Firewall do Windows.** Na primeira vez o Windows pergunta se o Node.js pode comunicar: aceita em **redes privadas**. Se recusaste, abre *Firewall do Windows → Permitir uma aplicação* e ativa o Node.js, ou permite a porta 3000 (TCP) de entrada.
- As salas vivem em memória **mas são gravadas** em `data\rooms.json` (de 2 em 2 s e ao parar) e recuperadas ao arrancar: se o servidor reiniciar a meio, a sala, a ronda e os resultados continuam e os telemóveis voltam sozinhos. **Antes de um evento limpa o ensaio**: abre `/host#t=O_TEU_TOKEN&nova=1` uma vez (tira os jogadores desligados e volta ao lobby; nunca mexe em quem está ligado nem durante uma corrida) ou apaga `data\rooms.json` com o servidor parado (ele grava ao parar). A sala `DSTELECOM` nunca é apagada sozinha e volta sempre depois de um reinício. Não há base de dados nem contas.
- Os telemóveis devem estar **na horizontal**; em retrato aparece um aviso para rodar. **iPhone:** se não roda, abre o Centro de Controlo e desliga o cadeado de rotação 🔒 (o iPhone não deixa o jogo bloquear a orientação nem pôr-se em ecrã inteiro). **Android:** ativa a rotação automática.
- Pede aos jogadores para **não bloquear o ecrã** na espera (o jogo pede ao telemóvel para o manter ligado, mas nem todos deixam). Se bloquearem, ao desbloquear voltam à sala sozinhos.
- Ecrã principal substituído: se abrires `/host` em dois separadores, o mais antigo mostra "substituído por outra janela" e deixa de lutar pela sala. O botão **🔑 Link de recuperação** copia um link que retoma a mesma sala noutro browser/PC (guarda-o em privado); com o `HOST_TOKEN` basta abrir `/host#t=O_TEU_TOKEN`.
- Quem não tem o `HOST_TOKEN` nem a chave **não consegue abrir nem assumir a sala**: o ecrã mostra "Este ecrã precisa do link do anfitrião".
- Para jogar sozinho, sem servidor, continua a bastar abrir `index.html` (modo individual com narração e ranking local).

## 5. Alojar na Internet mais tarde

O servidor não muda: é uma aplicação Node simples, sem build.

1. Põe a pasta do jogo (`index.html`, `host.html`, `audio\voz\`, `server\`) num serviço Node (Render, Railway, Fly.io, um VPS…), instala com `npm install` dentro de `server` e arranca com `node server/server.mjs`.
2. Define as variáveis de ambiente: `PUBLIC_URL=https://o-teu-endereco.pt` (é o URL que vai no QR; sem barra final) e `PORT` se o serviço o exigir. O serviço tem de aceitar **WebSocket** em `/ws` (com HTTPS o jogo usa `wss://` sozinho).
3. Abre `https://o-teu-endereco.pt/host#t=O_TEU_TOKEN` no ecrã principal. Os jogadores já não precisam de estar na mesma Wi-Fi: entram pelos dados móveis em `https://o-teu-endereco.pt/?sala=DSTELECOM`.

Variáveis da sala: `FIXED_ROOM` (`DSTELECOM`; `off` = códigos aleatórios) e `HOST_TOKEN` (**obrigatório em produção**, ≥ 12 caracteres: só quem abrir `/host#t=…` cria/assume a sala). Outras variáveis (opcionais; lista completa no `.env.example`): `MAX_PLAYERS` (300), `COUNTDOWN_S` (5), `ROUND_LIMIT_S` (720), `MIN_FINISH_S` (35, tempo mínimo plausível para terminar), `GONE_AFTER_S` (150, quanto tempo um telemóvel desligado ainda impede o fim da ronda), `PURGE_AFTER_S` (1800), `FINISH_GRACE_S` (120), `MAX_ROOMS` (20, só sem sala fixa), `DATA_DIR` (`.\data`), `HOST` (0.0.0.0).
