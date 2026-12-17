FROM node:22-alpine

WORKDIR /app

COPY package.json ./
COPY src ./src
COPY public ./public

ENV PORT=3000 DATA_DIR=/data

EXPOSE 3000

CMD ["node", "src/server.js"]
