#!/bin/sh
# Starts the language model when its file is complete and the server has room for it.
set -eu
. /writer/common.sh

waited=0
until [ -f "$model" ]; do
  [ $((waited % 300)) -ne 0 ] || say "Waiting for the model. Progress: docker compose logs writer-model"
  sleep 5
  waited=$((waited + 5))
done

# ---- Graphics card. nvidia-smi is there only when Docker passes the card on.
card=0
if cards=$(nvidia-smi --query-gpu=name,memory.free --format=csv,noheader,nounits 2>/dev/null) && [ -n "$cards" ]; then
  say "Graphics card, free memory in MB: $cards"
  card=$(echo "$cards" | awk -F', ' '$2 > most { most = $2 } END { print most + 0 }')
elif grep -qs 0x10de /sys/bus/pci/devices/*/vendor; then
  say "This server has an NVIDIA device, but Docker does not pass it on, so the processor is used. See 'Graphics card' in README.md."
else
  say "No NVIDIA graphics card. The processor is used."
fi

# ---- Memory. Better no summary than a database without memory.
# What it needs besides the model itself: the conversation, working space and something to spare.
need=$((3 * 1024 * 1024))
[ "$card" -ge $((bytes / 1048576 + 2048)) ] || need=$((need + bytes / 1024))
waited=0
while :; do
  free=$(awk '$1 == "MemAvailable:" { print $2 }' /proc/meminfo)
  [ "$free" -lt "$need" ] || break
  [ $((waited % 600)) -ne 0 ] || say "Not enough memory: $((free / 1048576)) GB free, $((need / 1048576 + 1)) GB needed. Waiting. A smaller model: OWN_WRITER=gemma-4-e2b in .env"
  sleep 30
  waited=$((waited + 30))
done

# Half of the processors, so that the rest of the service keeps some.
threads=$(($(nproc) / 2))
[ "$threads" -ge 1 ] || threads=1
say "Starting $OWN_WRITER with $threads threads."
# One report at a time. It keeps no earlier conversation in memory, offers no page and no list of what it is doing,
# and gives the memory back after a quarter of an hour without work. What fits on a graphics card goes there by itself.
exec /app/llama-server --model "$model" --alias "$OWN_WRITER" --host 0.0.0.0 --port 8080 --offline \
  --ctx-size 32768 --parallel 1 --threads "$threads" --threads-batch "$threads" --reasoning off \
  --cache-ram 0 --no-slots --no-ui --sleep-idle-seconds 900
