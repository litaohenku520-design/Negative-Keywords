FROM node:22-alpine
ENV NODE_ENV=production PORT=8080
WORKDIR /srv/app
COPY server.mjs ./server.mjs
COPY integrations.mjs ./integrations.mjs
RUN mkdir -p /srv/data && chown -R node:node /srv
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
