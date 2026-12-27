FROM node:24-slim AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY shared /app/shared
COPY web ./
RUN npm run build

FROM python:3.13-slim
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY server ./server
COPY shared ./shared
COPY --from=web /app/web/dist ./web/dist
RUN useradd --create-home coach && mkdir data && chown coach data
USER coach
ENV PORT=8000
EXPOSE 8000
# The host's proxy passes on each visitor's address, which the request limit needs.
CMD ["sh", "-c", "exec uvicorn server.main:app --host 0.0.0.0 --port $PORT --proxy-headers --forwarded-allow-ips='*'"]
