# Build from __capabilities/connectivity: docker build -f services/relay/container/Dockerfile -t dayside-relay .
FROM node:24-alpine
WORKDIR /app
RUN npm install --no-save --ignore-scripts ws@8 && mkdir /data && chown node /data
COPY portable/relay-v1 portable/relay-v1
COPY services/relay services/relay
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "services/relay/container/serve.mjs"]
