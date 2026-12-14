FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production DATABASE_PATH=/data/runnercoach.db PORT=3333
COPY package*.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY public ./public
RUN mkdir -p /data && chown node:node /data
VOLUME /data
EXPOSE 3333
USER node
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
