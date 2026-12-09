# Pôr o jogo online (GitHub → VPS) com login @dstelecom.pt

O jogo continua a funcionar como sempre numa rede local (`node server\server.mjs`). Este guia é para o ter **na Internet**, num endereço fixo, onde as pessoas entram com o email `@dstelecom.pt`, jogam de onde estiverem e ficam num **ranking persistente**. No evento da DS Telecom ninguém usa o Wi-Fi do local: **cada pessoa joga pelos dados móveis (4G/5G) contra esta VPS**, na sala fixa **`DSTELECOM`** (ver 4.3 e 4.7).

Tudo o que é novo está **desligado por omissão**: sem `AUTH_ENABLED=1` não há login e nada muda.

## 1. Como funciona o login

- A pessoa escreve o email `nome@dstelecom.pt` → recebe um **código de 6 dígitos** (válido 10 min) → escreve-o → fica com sessão (cookie assinado, 30 dias).
- Só emails de `@dstelecom.pt` (definido em `AUTH_DOMAIN`). Qualquer outro domínio é recusado antes de se enviar seja o que for.
- A sessão é obrigatória para entrar numa sala de grupo (o servidor confere o cookie no WebSocket). O ecrã principal (`/host`) continua aberto: quem abre a TV/projetor não precisa de conta.
- O nome do jogador fica ligado ao email. O **ranking geral** (`/api/ranking`) guarda o melhor resultado de cada conta e mostra só o nome, nunca o email.
- Jogo individual: o servidor regista o início da corrida e, no fim, confere o tempo e **recalcula** a pontuação (o telemóvel não escolhe os pontos). Jogo em grupo: já era o servidor a calcular.
- Dados em `DATA_DIR/auth.json` (utilizadores e ranking). Faz cópia desta pasta/volume de vez em quando.

Porque este método e não SSO/lista+palavra-passe: ver a secção "Opções avaliadas" no fim.

## 2. O que tens de ter antes

| Coisa | Para quê |
|---|---|
| Um domínio/subdomínio, ex.: `jogo.dstelecom.pt` (ou `jogo.devlopereu.com`) | HTTPS e o QR code |
| Registo DNS `A` desse subdomínio → IP da VPS | |
| Uma conta SMTP que possa enviar como `@dstelecom.pt` (ou outro remetente) | enviar os códigos |
| SSH à VPS (utilizador com `sudo`) | instalar |
| O repositório no GitHub (`https://github.com/gabrielkevinxd/NatalDST.git`, **público**: nunca leva segredos, só o `.env.example`) | levar o código para a VPS |

O mesmo padrão dos teus outros projetos: VPS Hostinger, DNS no Cloudflare, Docker/compose ou PM2, e nginx/Caddy à frente com HTTPS. Aqui o `Dockerfile`/`docker-compose.yml` e o `deploy/nginx.conf` seguem esse padrão. Se preferires o Caddy como no site Vozata, serve: faz `reverse_proxy 127.0.0.1:3000` (o Caddy trata do WebSocket e do HTTPS sozinho).

## 3. Preparar o repositório (no teu PC)

O código está em `https://github.com/gabrielkevinxd/NatalDST.git` (ramo `main`). Para o atualizar a partir do PC:

```powershell
cd C:\Users\User1\Documents\AIOS_JARVIS\fibra-pai-natal
git status            # confirma: NÃO aparecem .env, data\, gravacao\, verificacao\ (só os .md), node_modules\, *.backup*
git add <ficheiros>   # por caminho, nunca `git add -A` às cegas
git commit -m "Descrição da alteração"
git push origin main
```

(Numa pasta nova: `git init -b main`, `git remote add origin https://github.com/gabrielkevinxd/NatalDST.git`, `git add` por caminho, `git commit` e `git push -u origin main`.)

O `.gitignore` já deixa de fora `.env`, `data/`, `rooms.json`, `auth.json*`, `gravacao/`, o material pesado de `verificacao/` (só os relatórios `.md` entram), `node_modules/`, cópias `*.backup*` e media pesada de `tools/`. **O repositório é público:** nunca ponhas chaves (xAI, SMTP), `HOST_TOKEN` ou `AUTH_SECRET` no Git: ficam só no `.env` da VPS.

## 4. Na VPS (Ubuntu/Debian)

### 4.1 Instalar o que falta

```bash
sudo apt update && sudo apt install -y nginx certbot python3-certbot-nginx git
curl -fsSL https://get.docker.com | sudo sh        # só se fores usar Docker
sudo usermod -aG docker $USER && newgrp docker
```

### 4.2 Obter o código

```bash
sudo mkdir -p /srv && sudo chown $USER /srv && cd /srv
git clone https://github.com/gabrielkevinxd/NatalDST.git fibra-pai-natal
cd fibra-pai-natal
```

(O repositório é público, por isso o `git clone` não precisa de credenciais. Se o tornares privado mais tarde, usa um *deploy key* só de leitura ou um *personal access token* fine-grained; não guardes o token no repositório.)

### 4.3 Configurar o `.env`

```bash
cp .env.example .env
nano .env
```

Preenche, no mínimo:

```
PUBLIC_URL=https://jogo.exemplo.pt
TRUST_PROXY=1
AUTH_ENABLED=1
AUTH_DOMAIN=dstelecom.pt
AUTH_SECRET=<gera: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))">
SMTP_HOST=...   SMTP_PORT=465   SMTP_SECURE=true
SMTP_USER=...   SMTP_PASS=...   SMTP_FROM="Jogo DS Telecom <jogo@dstelecom.pt>"
```

`AUTH_DEV_LOG` fica a `0`. Se te esqueceres de algum campo, o servidor recusa arrancar e diz qual.

Para o evento (~200-250 pessoas, **todas na mesma sala**) os valores por omissão já servem: `MAX_PLAYERS=300`, `GONE_AFTER_S=150`, `MIN_FINISH_S=35`, limites do login compatíveis com 200 pessoas atrás do mesmo IP (`AUTH_IP_REQ_PER_HOUR=1000`, por email continuam 5/h). A lista completa e comentada está no `.env.example`. `PUBLIC_URL` é **obrigatório** numa VPS: sem ele o QR aponta para um IP privado (o ecrã principal avisa-te com uma faixa laranja).

**A sala do evento tem nome fixo: `DSTELECOM`** (`FIXED_ROOM=DSTELECOM`, que já é o valor por omissão; `FIXED_ROOM=off` volta aos códigos aleatórios de 4 letras). O QR e o link dos jogadores são `https://O_TEU_DOMINIO/?sala=DSTELECOM` (também serve `/DSTELECOM`; maiúsculas, minúsculas, espaços e hífenes dão no mesmo: `dstelecom`, `DS-Telecom`…). A sala **existe desde o arranque do servidor** (as pessoas já podem entrar antes de a TV estar aberta) e **nunca é apagada** (nem vazia, nem sem anfitrião, nem depois de horas de pausa); sobrevive a reinícios (ver 4.4). O nome aparece no ecrã principal (pílula *Sala DSTELECOM* no topo e o código grande por baixo do QR) e no telemóvel (ecrã inicial e sala de espera).

**`HOST_TOKEN` é obrigatório em produção** (≥ 12 caracteres; com `NODE_ENV=production` — que o Docker e o pm2 já definem — o servidor **recusa arrancar** sem ele e diz como gerar um). É ele que impede que alguém de fora abra `/host` antes de ti e fique com a sala `DSTELECOM`. Gera-o com `node -e "console.log(require('crypto').randomBytes(18).toString('base64url'))"`, põe-no no `.env` e abre o ecrã principal com **`https://O_TEU_DOMINIO/host#t=O_TEU_TOKEN`** (o `#` mantém o token fora dos logs do nginx; o browser guarda-o e tira-o do endereço). Quem tem o token (ou a chave da sala, pelo link de recuperação) assume **sempre a mesma sala**, em qualquer PC e mesmo com o `localStorage` limpo; quem não tem nenhum dos dois só vê o aviso *"Este ecrã precisa do link do anfitrião"* e não cria nem sequestra nada. Para **limpar as sobras de um ensaio** abre `/host#t=O_TEU_TOKEN&nova=1` uma vez: remove só os jogadores desligados (e volta ao lobby se a ronda tinha acabado); nunca mexe em quem está ligado nem numa corrida em curso.

**Se perderes o token:** (1) o botão *🔑 Link de recuperação* do `/host` já aberto copia um link que abre a mesma sala só com a chave; (2) a chave está no log do servidor da altura em que a sala foi criada, na linha `sala criada DSTELECOM — recuperação do ecrã principal: …` (`docker compose logs jogo | grep recuperação`; os logs rodam em 5 ficheiros de 10 MB, por isso guarda o link logo no dia da criação); (3) em último caso põe um `HOST_TOKEN` novo no `.env` e reinicia (`docker compose up -d`): a sala `DSTELECOM` volta com todos os jogadores e o token novo passa a abri-la. **Sala pública sem login:** o nome `DSTELECOM` é público e a sala existe desde o arranque, por isso, sem `AUTH_ENABLED=1`, qualquer script pode entrar (até 300 "jogadores" com nomes à escolha, e os 250 reais ficam à porta). O `HOST_TOKEN` protege o **controlo** da sala, não a entrada: para o evento liga o login `@dstelecom.pt`; sem ele, o anfitrião tem o × em cada jogador e o plano B de 5b. **Ensaios com outro nome:** arranca com `FIXED_ROOM=TESTE`; ao voltar a `DSTELECOM` a sala de ensaio é ignorada e a do evento começa limpa.

### 4.4 Arrancar — Opção A: Docker (recomendada)

```bash
docker compose up -d --build
docker compose logs -f jogo          # deve mostrar "auth: ligada (domínio @dstelecom.pt ...)"
curl -s http://127.0.0.1:3000/healthz
```

### 4.4 Arrancar — Opção B: PM2

```bash
sudo apt install -y nodejs npm       # Node 20+ (ou usa nvm)
# com pm2 atrás do nginx põe HOST=127.0.0.1 no .env (senão a porta 3000 fica exposta e contorna o nginx)
sudo npm i -g pm2
cd server && npm ci --omit=dev && cd ..
pm2 start ecosystem.config.cjs && pm2 save && pm2 startup
```

Mantém **uma só instância**: as salas vivem na memória do processo. O pm2 já **não** reinicia por memória (`max_memory_restart` foi retirado: o servidor usa ~80 MB com 250 jogadores).

**As salas sobrevivem a um reinício.** O servidor grava as salas (código, chave do anfitrião, jogadores, ronda, resultados) em `DATA_DIR/rooms.json` (escrita atómica, de 2 em 2 s e ao parar) e recupera-as ao arrancar: um `docker compose restart`, um `pm2 restart` ou um crash a meio da corrida deixam a **mesma sala** (`DSTELECOM`, que volta sempre, por mais antigo que seja o ficheiro), os telemóveis voltam sozinhos com o mesmo jogador (tentam durante ~60 s) e o ecrã principal retoma a sala com a chave que já tem — ou só com o `HOST_TOKEN`. Se o `rooms.json` se perder, o servidor cria a sala `DSTELECOM` de novo ao arrancar (chave nova; o token continua a abrir). No Docker o `DATA_DIR` é o volume `/data`; confirma com `docker compose config | grep DATA_DIR`.

### 4.5 nginx + HTTPS

O HTTPS faz-se em **dois passos**, porque o bloco 443 não arranca sem certificado e o plugin `certbot --nginx` não o "recria" (acrescentava o 443 ao bloco da porta 80, que já redireciona tudo para https: ficava um ciclo de redirecionamentos). O `deploy/nginx.conf` já não depende de ficheiros do certbot.

```bash
# a) ligações por worker e descritores para 250 pessoas + reconexões em massa (o pacote traz 768 por worker) — contexto principal do nginx.conf
sudo sed -i 's/worker_connections .*;/worker_connections 4096;/' /etc/nginx/nginx.conf
grep -q worker_rlimit_nofile /etc/nginx/nginx.conf || sudo sed -i '1i worker_rlimit_nofile 16384;' /etc/nginx/nginx.conf

# b) PASSO 1 — só a porta 80, para obter o certificado
sudo cp deploy/nginx-http-only.conf /etc/nginx/sites-available/fibra-pai-natal
sudo sed -i 's/jogo.exemplo.pt/O_TEU_DOMINIO/g' /etc/nginx/sites-available/fibra-pai-natal
sudo ln -s /etc/nginx/sites-available/fibra-pai-natal /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo mkdir -p /var/www/html
sudo certbot certonly --webroot -w /var/www/html -d O_TEU_DOMINIO --deploy-hook 'systemctl reload nginx'   # renovação automática (webroot: sem downtime)

# c) PASSO 2 — configuração completa (HTTP→HTTPS, /ws, limites, compressão)
sudo cp deploy/nginx.conf /etc/nginx/sites-available/fibra-pai-natal
sudo sed -i 's/jogo.exemplo.pt/O_TEU_DOMINIO/g' /etc/nginx/sites-available/fibra-pai-natal
sudo nginx -t && sudo systemctl reload nginx
sudo nginx -T | grep -E 'worker_connections|worker_rlimit_nofile|limit_req_zone|limit_conn_zone'   # confirma
sudo ufw allow 'Nginx Full'                    # se usares ufw
sudo certbot renew --dry-run                   # confirma que a renovação automática funciona
```

As zonas de limites e o `upstream` já vêm no próprio `deploy/nginx.conf` (não é preciso editar o `http{}` à mão). **Se seguiste a versão antiga deste guia e já acrescentaste `limit_req_zone … zone=fibra_auth:10m rate=30r/m;` ao `nginx.conf`, apaga essa linha**: a zona passou a estar no ficheiro do site e duplicada dá erro no `nginx -t`. Os limites foram pensados para **250 pessoas atrás do mesmo IP** (o Wi-Fi de um local é um só NAT e, com 4G/5G, o CGNAT das operadoras também junta muitos telemóveis num só IP público): `/ws` aceita rajadas de 500 ligações e 1500 simultâneas por IP, o login só tem `limit_req` no POST que envia emails (rajada 400) e `/api/auth/config` e `/me` não têm nenhum. O batimento (ping do servidor a cada 15 s, do telemóvel a cada 4 s) fica muito abaixo do `proxy_read_timeout 300s` e dos 100 s do Cloudflare.

Se o domínio estiver no Cloudflare com proxy ativo (nuvem laranja): põe o SSL em "Full (strict)", confirma que **WebSockets** está ligado (é o normal), desliga *Rocket Loader* e *Auto Minify*, e **ativa o IP real**: gera o ficheiro de intervalos indicado no topo do `deploy/nginx.conf` e descomenta o `include`; sem isso todos os limites por IP contariam o IP do Cloudflare. Boa regra de cache: *Cache Everything* para `/vendor/*` e `/audio/*` (o servidor já os envia com `Cache-Control`/`ETag`).

### 4.6 Testar

1. Abre `https://O_TEU_DOMINIO` no telemóvel → deve aparecer o ecrã "Entra com o teu email".
2. Email de outro domínio → recusa. Email `@dstelecom.pt` → chega o código → o jogo abre.
3. Abre `https://O_TEU_DOMINIO/host#t=O_TEU_TOKEN` num PC → aparece o QR code com `https://O_TEU_DOMINIO/?sala=DSTELECOM` e o nome **DSTELECOM**; lê-o com o telemóvel (com os dados móveis, não com o Wi-Fi) e entra na sala. Sem o `#t=…`, o ecrã deve recusar-se a assumir a sala.
4. Joga uma ronda e abre `https://O_TEU_DOMINIO/api/ranking`.

### 4.7 Jogar por dados móveis (4G/5G), não por Wi-Fi

Cada pessoa joga com a internet do próprio telemóvel e a VPS é a única ligação. O que isso muda e como está tratado:

| Característica das redes móveis | Como está tratado |
|---|---|
| **CGNAT**: as operadoras põem muitos telemóveis atrás do mesmo IP público (250 pessoas da mesma operadora podem sair por meia dúzia de IPs) | Nenhum limite por IP é baixo: no nginx `/ws` aceita rajadas de 500 ligações e 1500 simultâneas por IP; o login tem `AUTH_IP_REQ_PER_HOUR=1000` (o que protege cada caixa de correio é o limite de 5/h **por email**). O servidor Node não bloqueia por IP. |
| **Latência de 100-500 ms, jitter e perdas** (cada pacote perdido pára a ligação 0,3-1,2 s até à retransmissão) | O jogo corre no telemóvel e o servidor só valida (tempo, progresso): não depende da latência. O relógio da corrida é o do servidor, corrigido pela latência medida; o `finish` aceita até 3 s de diferença. Testado no cenário 8 do `caos-evento.mjs`. |
| **Troca de antena/de rede (Wi-Fi↔4G), túneis, elevadores**: a ligação cai sem avisar ou fica "aberta" mas morta | O telemóvel deteta a ligação morta em ≤ 10 s (nada recebido) e liga de novo com recuo de 0,3-3 s; ao voltar ao primeiro plano ou quando a rede volta, liga logo (`visibilitychange`/`online`). O servidor mantém o jogador 150 s antes de deixar de esperar por ele (`GONE_AFTER_S`) e aceita o resultado até 120 s depois do fim da ronda (`FINISH_GRACE_S`). |
| **Descarga inicial** (planos de dados limitados) | HTML + Phaser = ~350 KB com brotli (em vez de 1,3 MB), `ETag`/304 e cache de 1 ano para o Phaser: ao reabrir a página não se descarrega nada. As vozes (mp3) vêm sob pedido, com `Range` e cache de 1 dia. |
| **Poupança de dados / modo de baixo consumo** | Pede às pessoas que a desliguem durante o jogo, tal como o bloqueio do ecrã. |

Prova: `node server/test/caos-evento.mjs --scen 8` (250 jogadores atrás do mesmo IP, 150-400 ms de ida e volta com jitter ±30 %, 2 % de perdas, 10 % a trocar de antena a meio da corrida e 10 % "sem rede sem saber", cortes de 1-20 s). **Não substitui o ensaio com telemóveis reais por 4G/5G** (ver 5b), o único que apanha o que um simulador não apanha: operadoras com NAT agressivo, redes empresariais ou *captive portals* que bloqueiam WebSocket.

## 5. Atualizar mais tarde

```bash
cd /srv/fibra-pai-natal && git pull
docker compose up -d --build        # ou: pm2 restart fibra-pai-natal
```

**Não atualizes durante o evento.** Se tiveres mesmo de o fazer, a sala é recuperada (ver 4.4), mas as ligações caem uns segundos.

## 5b. Dia do evento — lista de verificação

1. **Antes de abrir as portas, limpa o ensaio**: o mais simples é abrir `/host#t=O_TEU_TOKEN&nova=1` uma vez (tira os jogadores desligados e volta ao lobby se a ronda tinha acabado; nunca mexe em quem está ligado nem durante uma corrida). Para recomeçar do zero apaga o `rooms.json` **com o servidor parado** (ele grava as salas ao parar, por isso apagar com ele a correr não serve). Docker: `docker compose stop jogo && docker compose run --rm --no-deps --entrypoint sh jogo -c 'rm -f /data/rooms.json' && docker compose start jogo`. pm2: `pm2 stop fibra-pai-natal && rm -f data/rooms.json && pm2 start fibra-pai-natal`. A sala `DSTELECOM` é criada de novo ao arrancar (chave nova; o token continua a abrir).
2. `curl -s https://O_TEU_DOMINIO/healthz` → `{"ok":true,"rooms":1,…}` (a sala `DSTELECOM`). Abre `/host#t=O_TEU_TOKEN`: o QR e o endereço por baixo têm de ser `https://O_TEU_DOMINIO/?sala=DSTELECOM` (sem faixa laranja).
3. **Ecrã principal**: um só separador `/host`, perfil do browser dedicado (não janela privada — a chave da sala vive no `localStorage`), PC por cabo, sem suspensão, som ativado com um clique. Se abrires `/host` noutro separador, o primeiro fica a dizer "substituído por outra janela" (não há luta entre os dois).
4. **Guarda o link de recuperação**: o botão *🔑 Link de recuperação* (topo do `/host`) copia `https://O_TEU_DOMINIO/host#r=SALA&k=CHAVE` para a área de transferência (a chave vai no fragmento `#`, que nunca chega ao servidor nem aos logs do nginx). Se a TV mudar de browser/PC a meio, abre esse link — ou simplesmente `/host#t=O_TEU_TOKEN` — e retomas a mesma sala. Quem tiver o link ou o token controla a sala: guarda-os em privado. (A chave também fica no log do servidor, uma linha `sala criada … recuperação do ecrã principal`.)
5. **Anúncio aos jogadores**: *não bloqueiem o ecrã nem fechem a página enquanto esperam* (o jogo pede ao telemóvel para manter o ecrã ligado, mas nem todos deixam); **iPhone: se o ecrã não roda, desliga o cadeado de rotação no Centro de Controlo**; Android: ativa a rotação automática.
6. Ensaio com ≥ 30 telemóveis reais **pelos dados móveis (4G/5G), não pelo Wi-Fi** (de preferência de várias operadoras): bloquear ecrãs no lobby, ligar o modo de avião 5-10 s a meio da corrida, trocar entre Wi-Fi e 4G; e, se o login estiver ligado, 20 emails `@dstelecom.pt` reais (entrega, spam). Confirma também que nenhuma rede (empresarial, *captive portal*) bloqueia o WebSocket.
7. Plano B: se a sala `DSTELECOM` for atacada (robôs a entrar, nomes ofensivos), muda `FIXED_ROOM` para outro nome (ex.: `DSTELECOM2`) no `.env` e reinicia — o `HOST_TOKEN` continua obrigatório —, mostra o QR novo da TV e liga o login (`AUTH_ENABLED=1`) se ainda não estiver; QR impresso de reserva e hotspot. (`FIXED_ROOM=off` serve para desenvolvimento: dá códigos aleatórios e deixa de exigir o token.) Com o login ligado, pede a todos que entrem **dias antes** (o cookie dura 30 dias).

## 6. Segurança em resumo

- Código de 6 dígitos guardado só como hash (e em memória, para reenviar o MESMO código), 5 tentativas, 10 min, uso único; no máximo **5 pedidos/hora por email**, um teto por IP alto (1000/h, configurável: 200 pessoas partilham o IP do Wi-Fi), e um teto global (3000/h; um pedido recusado não gasta quota) para a quota do SMTP; pausa de 30 s entre pedidos; o SMTP usa ligações reutilizadas e tempos limite (um SMTP lento já não deixa o pedido pendurado).
- Um cookie de sessão malformado é apenas "sem sessão": nunca derruba o servidor; erros inesperados ficam no log (`uncaughtException`/`unhandledRejection`) sem matar o jogo.
- O `id` que aparece no ranking e no ecrã principal é **público**; o `pid` de sessão (secreto) só vai para o próprio telemóvel: ninguém rouba a sessão de outro jogador a partir do ranking.
- A sala `DSTELECOM` só é criada/assumida por quem tem o `HOST_TOKEN` (obrigatório em produção, ≥ 12 caracteres, comparação em tempo constante) ou a chave da sala; ninguém de fora a cria nem a sequestra, e um telemóvel nunca consegue comandar a sala (`host:*` exige ser o anfitrião). Sem sala fixa, no máximo `MAX_ROOMS` (20). As ligações que não fazem *join* em 10 s são fechadas.
- O token e a chave vão no fragmento `#` do endereço (nunca chegam ao servidor nem aos logs do nginx), mas o **log do servidor** imprime a linha `sala criada … recuperação do ecrã principal` com a chave: trata os logs como segredo.
- Cookie `HttpOnly`, `SameSite=Lax`, `Secure` quando o `PUBLIC_URL` é https; assinado com `AUTH_SECRET` (se o mudares, todos têm de entrar de novo).
- Pedidos de login só aceitam JSON da própria origem (proteção CSRF).
- A chave da xAI **não** é usada pelo servidor do jogo (só serviu para gerar as vozes); não a copies para a VPS.

## 7. Opções avaliadas (e porque se escolheu o código por email)

| Opção | Prós | Contras | Veredicto |
|---|---|---|---|
| **(a) Código de uso único por email** (implementada) | Qualquer pessoa com email `@dstelecom.pt` entra sem criar palavra-passe; prova que tem a caixa de correio; não depende do fornecedor de email; só precisa de uma conta SMTP | Precisa de SMTP e o email tem de chegar (spam) | **Recomendada** |
| (b) SSO Microsoft Entra ID / Google Workspace | Zero palavras-passe, login com um toque se já estiverem ligados | Exige que o administrador de TI da DS Telecom registe uma aplicação e dê o consentimento; depende de a DS Telecom usar M365/Google (não está confirmado) | Boa evolução se o TI colaborar; o servidor está preparado (cookie de sessão independente do método) |
| (c) Lista de emails + palavra-passe | Simples, sem SMTP | Tens de manter a lista e as palavras-passe; as pessoas esquecem-nas; não prova a posse do email | Pior experiência no evento |

## 8. O que precisas de me dar / decidir

1. Domínio/subdomínio e acesso ao DNS (Cloudflare?).
2. Dados SMTP (servidor, utilizador, palavra-passe, remetente) — ou, se a DS Telecom usar M365/Google, falar com o TI sobre a opção (b).
3. Acesso SSH à VPS (ou corres tu os comandos da secção 4).
4. Se o ecrã principal `/host` também deve pedir palavra-passe (agora está aberto).
