# Jogo "Fibra ótica na casa do Pai Natal" — servidor Node + jogo estático. Imagem pequena, utilizador sem privilégios.
FROM node:22-alpine
ENV NODE_ENV=production DATA_DIR=/data PORT=3000
WORKDIR /app
COPY server/package.json server/package-lock.json ./server/
RUN cd server && npm ci --omit=dev
COPY server/server.mjs server/auth.mjs ./server/
COPY server/vendor ./server/vendor
COPY index.html host.html ./
COPY audio/voz ./audio/voz
RUN mkdir -p /data && chown -R node:node /data /app
USER node
VOLUME /data
EXPOSE 3000
STOPSIGNAL SIGTERM
# O servidor grava as salas em /data/rooms.json (ao parar também) e recupera-as ao arrancar. Se o processo deixar de responder, o healthcheck marca-o "unhealthy"
# (o docker-compose.yml tem o autoheal opcional que o reinicia); se morrer, o `restart:` do compose volta a levantá-lo.
HEALTHCHECK --interval=15s --timeout=4s --start-period=15s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/server.mjs"]
