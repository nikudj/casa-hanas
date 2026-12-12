# syntax=docker/dockerfile:1
FROM oven/bun:1 AS build
WORKDIR /app
COPY package.json bun.lock* ./
RUN bun install --frozen-lockfile
COPY . .
RUN LOVABLE_SANDBOX=0 SANDBOX=0 LOVABLE_PREVIEW_HOST= bun run build

FROM python:3.13-slim
ENV PYTHONUNBUFFERED=1 TZ=Europe/Bucharest PORT=8080
RUN apt-get update && apt-get install -y --no-install-recommends tzdata ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/dist/client /app/web
COPY zima-app/app.py /app/app.py
RUN mkdir -p /app/data /app/images
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/healthz', timeout=3)"
CMD ["python", "/app/app.py"]
