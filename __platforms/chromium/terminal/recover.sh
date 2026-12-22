#!/bin/sh
set -eu
cd "$(dirname "$0")"
for delay in 1 2 4 8 16 30; do
  ./start.sh && exit 0
  sleep "$delay"
done
exec ./start.sh
