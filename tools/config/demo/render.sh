#!/bin/bash
# Writes the demo household's settings into an empty folder: render.sh <template> <folder>
set -e
values="$(mktemp)"
{
    echo "HOUSEHOLD_NAME=${DEMO_HOUSEHOLD_NAME:-The Oyl House}"
    echo "TIMEZONE=${DEMO_TIMEZONE:-America/New_York}"
    echo "PUBLIC_HOST=${DEMO_PUBLIC_HOST:-localhost}"
    echo "LAN_HOST=${DEMO_LAN_HOST:-localhost:3111}"
} > "$values"
bash "$(dirname "$0")/../render-examples.sh" "$1" "$2" "$values"
