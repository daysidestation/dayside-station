# syntax=docker/dockerfile:1.4
ARG NODE_VERSION=22.23.2
FROM node:${NODE_VERSION}-alpine

WORKDIR /usr/src/app

# Layer 1: System dependencies - stable, rarely changes
#
# ghostscript: the kitchen laser printer (Brother HL-L2460DW) is an
# AirPrint-class raster printer with NO PDF interpreter — it only accepts
# image/urf and image/pwg-raster (see LaserPrinterAdapter.mjs's header
# comment for the incident that proved this). `gs`'s `urf`/`pwgraster`
# devices are how PDFs get converted before they're sent. Verified (2026-08)
# that Alpine's ghostscript package (10.05.1-r0) ships both devices — do not
# remove this without re-checking that, since the printer will silently
# fail closed (LaserPrinterAdapter now refuses to send an unsupported
# format rather than guess) if `gs` disappears from the image.
RUN apk add --no-cache openssh-client git curl ffmpeg tzdata yq android-tools su-exec fluidsynth soundfont-timgm exiftool ghostscript

# No TZ is baked in: the entrypoint takes it from the environment (TZ) or,
# when that is unset, from system.yml's timezone. Neither set means UTC.

# Layer 2: Build tools for native modules (canvas, etc.)
RUN apk add --no-cache cairo-dev jpeg-dev pango-dev giflib-dev g++ build-base

# Layer 3: Python and yt-dlp - changes occasionally
RUN apk add --no-cache python3 py3-pip \
    && pip3 install --no-cache-dir --break-system-packages "yt-dlp[default]@git+https://github.com/yt-dlp/yt-dlp.git" \
    && yt-dlp --version

# Layer 4: Copy package files for dependency caching
COPY package*.json ./
COPY frontend/package*.json ./frontend/
COPY __backend/package*.json ./__backend/
# Root `npm ci` runs the developer-hook `prepare` script. The production
# context deliberately excludes `.git`, but the script itself must exist while
# dependencies install; it exits cleanly outside a checkout.
COPY tools/scripts/install-git-hooks.mjs ./tools/scripts/install-git-hooks.mjs
COPY tools/scripts/setup-owner-dependencies.mjs ./tools/scripts/setup-owner-dependencies.mjs

# Layer 6: Install all npm dependencies in one layer
#
# The stockfish package ships every build variant of the engine (~251MB);
# chess only needs the single-threaded lite build (~7MB). This image is
# single-stage, so the prune MUST be chained onto this SAME RUN as the
# install — a prune in a later RUN only writes whiteouts over an already
# committed layer and the 251MB stays in the image forever. The `test -f`
# guards fail the build (rather than silently ship chess on the fallback
# engine) if the lite-single files are missing. Note: the package's
# postinstall leaves `bin/stockfish.js`/`.wasm` as symlinks pointing at the
# full build; `find -type f` does not remove symlinks, so they end up
# dangling once the full build is deleted. That's fine as long as callers
# always request `'lite-single'` explicitly (never call `require('stockfish')()`
# with no argument), which is what the worker does.
RUN npm ci --include=dev --legacy-peer-deps \
    && cd frontend && npm ci --legacy-peer-deps \
    && cd ../__backend && npm ci --legacy-peer-deps \
    && SF=/usr/src/app/node_modules/stockfish/bin \
    && test -f "$SF/stockfish-18-lite-single.js" \
    && test -f "$SF/stockfish-18-lite-single.wasm" \
    && find "$SF" -type f ! -name 'stockfish-18-lite-single.*' -delete \
    && du -sh "$SF"

# Layer 7: Copy application source (uses Dockerfile.dockerignore)
COPY --chown=node:node shared/ ./shared/
COPY --chown=node:node __contracts/api.manifest.yml ./__contracts/api.manifest.yml
COPY --chown=node:node __backend/ ./__backend/
COPY --chown=node:node frontend/ ./frontend/
COPY --chown=node:node __app_modules/ ./__app_modules/
COPY --chown=node:node __capabilities/ ./__capabilities/
COPY --chown=node:node tools/scripts/registration/ ./tools/scripts/registration/
COPY --chown=node:node tools/scripts/owner-entry-policy.mjs ./tools/scripts/
COPY --chown=node:node tools/cli/ ./tools/cli/
COPY --chown=node:node tools/api.contract.yml ./tools/api.contract.yml
# Verify the copied image filesystem, including paths nested in an owner.
RUN set -eu; \
    controller=__app_modules/wellness/fitness/services/fitness-controller; \
    shipped="$(printf '%s\n' "$controller/simulation.mjs" "$controller/src/receiverControl.mjs" "$controller/src/receiverSocket.mjs" "$controller/src/recordingSampleProjection.mjs")"; \
    for file in $shipped; do node --check "$file"; done; \
    dispatch=__app_modules/household/share/chromium; \
    test "$(find "$dispatch" ! -type d | sort)" = "$(printf '%s\n' "$dispatch/share/bookmarklet.js" "$dispatch/share/known-sites.js")" || { echo "Unexpected share extension files"; exit 1; }; \
    for owner in __app_modules/*/* __capabilities/*; do \
      if test -e "$owner/services"; then \
        test "$(find "$owner/services" ! -type d | sort)" = "$shipped" || { echo "Unexpected service in $owner"; exit 1; }; \
      fi; \
      for folder in android macos esp32 chromium integrations device-profiles tools/emulator-checkpoint; do \
        test "$owner/$folder" = __app_modules/household/share/chromium || test ! -e "$owner/$folder" || { echo "Unexpected device input $owner/$folder"; exit 1; }; \
      done; \
    done
COPY --chown=node:node __config/templates/ ./__config/templates/
COPY --chown=node:node package*.json ./
COPY tools/scripts/install-git-hooks.mjs ./tools/scripts/install-git-hooks.mjs
COPY tools/scripts/setup-owner-dependencies.mjs ./tools/scripts/setup-owner-dependencies.mjs
RUN node tools/scripts/setup-owner-dependencies.mjs && node tools/scripts/setup-owner-dependencies.mjs --check
# The recording runtime reaches into the fitness controller's sources. Load it once, so a file missing here fails the build and not the station.
RUN node --input-type=module -e "await import('./__app_modules/wellness/recording/server/composition-station.mjs')"

# Layer 8: Build frontend
#
# NODE_OPTIONS raises the V8 old-space cap for this step only. Node defaults to
# roughly 2 GB here, and the bundle crossed it during "rendering chunks": the
# build died with "FATAL ERROR: Reached heap limit Allocation failed" after
# transforming all ~12k modules, so every deploy failed at the last moment.
# The Docker VM has ~7.7 GB, so 4 GB leaves ample headroom for the rest of the
# build. If this is hit again the bundle needs splitting, not a bigger number.
#
# `npm run build` runs the frontend `prebuild` hook first: it derives the wasm,
# shaka, flag, Solar icon and demo-media assets (frontend/scripts/prepare-public-assets.mjs).
# PREPARE_ASSETS_STRICT=1 makes a missing ffmpeg fatal (it is installed above).
RUN cd frontend && PREPARE_ASSETS_STRICT=1 NODE_OPTIONS=--max-old-space-size=4096 npm run build

# Layer 9: Setup entrypoint and permissions
COPY tools/docker/entrypoint.sh tools/docker/supervise.sh tools/docker/copy-certificate.sh /usr/src/app/
# A private checkout can supply mode 0600. The entrypoint reads the supervisor as node.
RUN chmod +x /usr/src/app/entrypoint.sh \
    && chmod 0644 /usr/src/app/supervise.sh \
    && su-exec node sh -ec 'test -r /usr/src/app/supervise.sh && sh -n /usr/src/app/supervise.sh' \
    && touch /usr/src/app/known_hosts \
    && chown node:node /usr/src/app/known_hosts \
    && mkdir -p /home/node/.cache/yt-dlp \
    && chown -R node:node /home/node/.cache \
    && chown -R node:node /usr/src/app/__backend

# Layer 10: Build metadata (at END - changes every build)
# The build arguments win. Without them, a tree made by `git archive` carries its
# commit in build-commit.txt (export-subst, see .gitattributes), and the time is
# the moment this layer runs. Only a plain working-tree build stays "unknown".
ARG BUILD_TIME
ARG COMMIT_HASH
COPY tools/docker/build-commit.txt /tmp/build-commit.txt
RUN commit="${COMMIT_HASH}"; \
    if [ -z "$commit" ]; then commit="$(tr -d '[:space:]' < /tmp/build-commit.txt)"; fi; \
    case "$commit" in *Format*|"") commit="" ;; esac; \
    echo "Build Time: ${BUILD_TIME:-$(date '+%Y-%m-%d %H:%M:%S %Z')}" > /build.txt \
    && if [ -n "$commit" ]; then \
         echo "Commit: https://github.com/daysidestation/dayside-station/commit/${commit}" >> /build.txt; \
       else \
         echo "Commit: unknown" >> /build.txt; \
       fi \
    && rm -f /tmp/build-commit.txt

ENV NODE_ENV=production
EXPOSE 3111

# Liveness probe: an alive-but-unresponsive process (event-loop stall, swap
# thrash) stays "up" and is invisible to --restart unless-stopped, which only
# fires on process EXIT. This healthcheck marks the container unhealthy so an
# autoheal watcher can bounce it. curl is already installed (Layer 1).
# The start period is the boot budget: failures inside it do not count, and the
# container is healthy at its first answer. 90 s was shorter than a boot on a
# loaded host (~3 min measured at load average 45-50), so autoheal killed every
# boot just before it listened and the app looped down for 20+ minutes.
# At a load average of 60-76 a start was not ready after nearly 8 minutes. With 360 s, a host that
# restarts unhealthy containers stops it before it is ready, again and again (2026-12-24).
# The first good answer ends this period, so a normal start is not affected.
# Eight failures in a row, about 5 minutes when each one times out. With 3 (about 90 s), a busy host
# got a slow but living app restarted in use, and the restart took longer than the slowness
# (2026-12-31). The cost: an app that is really stuck also waits that long for its restart.
HEALTHCHECK --interval=30s --timeout=8s --start-period=1200s --retries=8 \
  CMD curl -fsS http://localhost:3111/ || exit 1

ENTRYPOINT ["/usr/src/app/entrypoint.sh"]
