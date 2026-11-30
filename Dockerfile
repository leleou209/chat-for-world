# chat for world · Linux Micro-Server (Zero Third-Party Runtime Dependencies)
# Build: docker build -t chat-for-world-server .
# Run:   docker run -d --name cfw-server -p 8787:8787 -v cfw_data:/data --env-file server/cfw.env chat-for-world-server

FROM node:22-alpine

LABEL org.opencontainers.image.title="chat-for-world-server" \
      org.opencontainers.image.description="End-to-end encrypted, zero-plaintext micro-server for chat for world" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"

# Create dedicated unprivileged user & persistent data directories
RUN addgroup -S cfw \
 && adduser -S -G cfw -h /app cfw \
 && mkdir -p /app/server /data/mods /data/plugin-blobs

WORKDIR /app/server

# Copy minimal server runtime (pure Node.js 22 ESM, zero npm runtime dependencies)
COPY --chown=cfw:cfw server/package.json ./package.json
COPY --chown=cfw:cfw server/node-server.mjs ./node-server.mjs
COPY --chown=cfw:cfw server/node-storage.mjs ./node-storage.mjs
COPY --chown=cfw:cfw server/node-mod-loader.mjs ./node-mod-loader.mjs
COPY --chown=cfw:cfw server/src ./src
COPY --chown=cfw:cfw server/mods-example ./mods-example

RUN chown -R cfw:cfw /app /data

ENV NODE_ENV=production \
    PORT=8787 \
    HOST=0.0.0.0 \
    DATA_DIR=/data \
    CFW_MODS_DIR=/data/mods

VOLUME ["/data"]
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

USER cfw

CMD ["node", "/app/server/node-server.mjs"]
