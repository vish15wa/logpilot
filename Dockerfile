FROM node:20-slim
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --only=production
COPY . .
ENV DATA_DIR=/data
VOLUME /data
CMD ["node", "agent/server.js"]
