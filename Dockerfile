FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg python3 python3-venv ca-certificates \
 && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv /opt/venv && /opt/venv/bin/pip install --no-cache-dir \
    numpy opencv-python-headless "scenedetect[opencv-headless]" faster-whisper
ENV PYTHON_PATH=/opt/venv/bin/python NODE_ENV=production DATA_DIR=/data PORT=8787
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --include=dev
COPY server server
COPY web web
RUN npm run build && npm prune --omit=dev
WORKDIR /app/server
EXPOSE 8787
CMD ["node", "dist/index.js"]
