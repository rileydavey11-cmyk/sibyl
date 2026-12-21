FROM node:24-bookworm-slim AS tools
WORKDIR /build
RUN npm install --no-audit --no-fund --ignore-scripts --no-save @factory/cli-linux-x64@1.38.0 && \
    cp node_modules/@factory/cli-linux-x64/bin/droid /usr/local/bin/droid && \
    echo "dba4a7cadb0a69e9d7073f423ca33b1d739c4331b3e68dd56d79a54bae1f8327  /usr/local/bin/droid" | sha256sum -c - && \
    chmod 755 /usr/local/bin/droid

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=tools /usr/local/bin/droid /usr/local/bin/droid
WORKDIR /app
COPY server.mjs .
USER node
CMD ["node", "server.mjs"]
