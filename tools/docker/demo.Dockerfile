# The demo household, as its own image on top of the normal server image.
#
# The normal image contains neither the demo household nor its generator, so a
# production server cannot run them. Start a demo container on an empty data
# folder (or none: then everything resets when the container is removed).
#
#   docker build -f tools/docker/Dockerfile -t dayside-station .
#   docker build -f tools/docker/demo.Dockerfile --build-arg BASE=dayside-station -t dayside-demo .
#   docker run --rm -p 3111:3111 dayside-demo
ARG BASE=ghcr.io/daysidestation/dayside-station:beta
FROM ${BASE}

# render-examples.sh is a bash script; the demo cameras make a certificate with openssl.
RUN apk add --no-cache bash openssl

COPY --chown=node:node tools/config/ ./tools/config/
COPY --chown=node:node __docs/configuration/demo/data/ ./demo-household/
COPY --chown=node:node __docs/configuration/demo/content/ ./__docs/configuration/demo/content/
COPY tools/docker/demo-entrypoint.sh /usr/src/app/
COPY tools/docker/demo-bin/ ./tools/docker/demo-bin/
RUN chmod +x /usr/src/app/demo-entrypoint.sh tools/docker/demo-bin/* \
  && ln -s /usr/src/app/tools/docker/demo-bin/demo-moment /usr/local/bin/demo-moment

# The first start also draws the pictures and films and writes four weeks of
# activity, which can take several minutes on a slow or busy machine.
HEALTHCHECK --interval=30s --timeout=8s --start-period=1200s --retries=3 \
  CMD curl -fsS http://localhost:3111/ || exit 1

ENTRYPOINT ["/usr/src/app/demo-entrypoint.sh"]
