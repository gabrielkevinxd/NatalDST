// pm2 (alternativa ao Docker):  cd /srv/fibra-pai-natal/server && npm ci --omit=dev && cd .. && pm2 start ecosystem.config.cjs && pm2 save
// As variáveis vêm do ficheiro .env (o próprio servidor lê server/.env ou .env da pasta do jogo): PUBLIC_URL, FIXED_ROOM (por omissão DSTELECOM) e HOST_TOKEN (obrigatório em produção: sem ele o servidor recusa arrancar).
// As salas são gravadas em DATA_DIR/rooms.json (por omissão ./data) e recuperadas ao arrancar: um reinício do pm2 a meio do evento não perde a sala.
module.exports = {
  apps: [{
    name: 'fibra-pai-natal',
    script: 'server/server.mjs',
    cwd: __dirname,
    instances: 1,                  // as salas vivem em memória: NÃO usar cluster/várias instâncias
    exec_mode: 'fork',
    autorestart: true,
    // SEM max_memory_restart: o servidor usa ~80 MB com 250 jogadores e um reinício automático a meio da corrida era o pior cenário (já não perde a sala, mas faz cair as ligações)
    min_uptime: '10s',             // um arranque que morre antes disto conta como falha...
    max_restarts: 50,              // ...e ao fim de 50 falhas seguidas o pm2 desiste (vê `pm2 logs`)
    restart_delay: 1000,
    kill_timeout: 8000,            // tempo para o SIGINT/SIGTERM gravar as salas antes do SIGKILL
    time: true,
    env: { NODE_ENV: 'production' }
  }]
};
