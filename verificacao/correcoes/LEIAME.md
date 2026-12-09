# Provas das correções para o evento — o que está nesta pasta

O relatório (item → correção → ficheiro → teste) está em `..\correcoes-evento-relatorio.md`. Aqui ficam as saídas reais dos testes, em texto, e as capturas.

| Ficheiro | O que é |
|---|---|
| `_resumo.txt` | hora de início/fim e `exit` de cada suite (corrida final, em série) |
| `e2e-auth.txt` · `e2e-individual.txt` · `e2e-toque.txt` · `e2e-grupo.txt` | as quatro suites de ponta a ponta pedidas (login, individual http+file://, toque no iPhone SE, grupo com 5 telemóveis) |
| `correcoes-servidor.txt` / `.json` | `server\test\correcoes-servidor.mjs` (inclui a secção S1, **sala fixa DSTELECOM**: nome fixo, código sem distinção de maiúsculas, intrusos, token/chave, kill -9, nunca apagada, `nova`, falha rápida em produção): estáticos (brotli/gzip/ETag), lotação 300, ids públicos, emoji, ecrã bloqueado no lobby, janela de graça, F3, persistência (kill -9, SIGTERM, ficheiro ilegível), handlers, limite de salas, sockets sem join, batimento, descritores |
| `correcoes-auth.txt` / `.json` | `server\test\correcoes-auth.mjs`: cookie malformado, 200 pessoas no mesmo IP, limites configuráveis, X-Forwarded-For forjado, SMTP lento/recusado, reenvio, `auth.json` ilegível |
| `correcoes-cliente.txt` / `.json` | `server\test\correcoes-cliente.mjs` (Chromium emulado): rotação por sistema, áudio iOS (ANTES/DEPOIS), Wake Lock + vídeo, zombie (ANTES/DEPOIS), 4000, `no_room` 60 s, kill -9 no telemóvel, login com falhas de rede, `host.html` (4000, link de recuperação, `?nova=1`, token, URL privado, 300 fichas, ranking paginado ANTES/DEPOIS) |
| `caos-evento-1-8.txt` · `caos-evento-6-soak.txt` | `server\test\caos-evento.mjs` com 250 jogadores e o servidor como no evento (sala fixa DSTELECOM + HOST_TOKEN): cenários 1, 2, 2b, 2c, 3, 4 (4d), 5 (kill -9), 7, **8 (internet móvel 4G/5G simulada)** e, em separado, o 6 (duas rondas + soak de 30 min). JSON completo: `..\caos-evento-resultado-corr.json`, `..\caos-evento-resultado-corr-soak.json` |
| `rotacao-iphone.png` · `rotacao-pixel.png` | aviso de rotação por sistema |
| `vertical-titulo.png` · `vertical-lobby.png` | último recurso "jogar na vertical" |
| `audio-ios-toca-para-ativar.png` | pílula "Toca aqui para ativar o som" (iOS, áudio parado) |
| `separador-substituido.png` · `host-substituido.png` | 4000: telemóvel e ecrã principal substituídos |
| `no-room-a-tentar.png` · `no-room-desistiu.png` | `no_room`: a tentar durante 60 s e, passado o tempo, a desistir |
| `host-lobby-300.png` · `host-lobby-250.png` · `host-ranking-250.png` | ecrã principal em 1080p com 300/250 jogadores e o ranking paginado |
| `host-aviso-public-url.png` | aviso laranja de `PUBLIC_URL` em falta |
| `host-sala-dstelecom-lobby.png` · `host-sala-dstelecom-lobby-720p.png` · `host-sala-dstelecom-sem-token.png` · `telemovel-sala-dstelecom-lobby.png` | sala fixa: ecrã principal com o nome DSTELECOM (1080p e 720p), aviso de quem não tem token, e o lobby no telemóvel |

Repetir: ver a secção "Como repetir os testes" do relatório. Cada servidor de teste usa um `DATA_DIR` temporário próprio.
