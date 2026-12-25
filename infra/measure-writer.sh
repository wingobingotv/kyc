#!/bin/bash
# Measures the language model on this server: speed, memory, processors, graphics card and answers.
# Uses invented conversations only. It opens no case and changes nothing.
set -euo pipefail
cd "$(dirname "$0")/.."
writer="$(docker compose ps -q writer)"
state="$(docker inspect -f '{{.State.Health.Status}}' "$writer" 2>/dev/null || true)"
if [ "$state" != healthy ]; then
  echo "The language model is not ready yet (${state:-not running}). What it is doing:"
  docker compose logs --no-log-prefix --tail 5 writer-model writer
  exit 1
fi
out="writer-measurement-$(date -u +%Y%m%d-%H%M).txt"
samples="$(mktemp)"
start="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

card_there="$(docker exec "$writer" sh -c 'command -v nvidia-smi || true')"
# processor %, memory with its unit, load of the whole server, graphics card % and MB
sample() {
  local card=""
  [ -z "$card_there" ] || card="$(docker exec "$writer" nvidia-smi --query-gpu=utilization.gpu,memory.used --format=csv,noheader,nounits 2>/dev/null | head -1 | tr -d ' ' | tr ',' ' ' || true)"
  echo "$(docker stats --no-stream --format '{{.CPUPerc}} {{.MemUsage}}' "$writer" | awk '{ print $1, $2 }') $(cut -d' ' -f1 /proc/loadavg) ${card:-- -}"
}

{
  echo "Measured $start, revision $(git rev-parse --short HEAD)"
  echo
  echo "== Server"
  echo "Processor: $(awk -F': ' '/^model name/ { print $2; exit }' /proc/cpuinfo), $(nproc) threads"
  free -m | head -2
  docker compose logs --no-log-prefix writer | grep -E 'raphics card|NVIDIA|Starting' | tail -2 || true
  echo "Before the test (processor, memory, load, card %, card MB): $(sample)"
  echo
} | tee "$out"

(while :; do sample >> "$samples" 2>/dev/null || true; sleep 2; done) &
sampler=$!
trap 'kill "$sampler" 2>/dev/null || true; rm -f "$samples"' EXIT

docker compose exec -T worker node --enable-source-maps dist/measure.js "$@" 2>&1 | tee -a "$out"

kill "$sampler" 2>/dev/null || true
{
  echo
  echo "== Load while it was working"
  awk '
    function mb(s) { return s ~ /GiB/ ? s * 1024 : s ~ /MiB/ ? s + 0 : s ~ /KiB/ ? s / 1024 : 0 }
    NF >= 3 {
      n++; cpu += $1; if ($1 + 0 > cpuMost) cpuMost = $1 + 0
      m = mb($2); memory += m; if (m > memoryMost) memoryMost = m
      if ($3 + 0 > loadMost) loadMost = $3 + 0
      if ($4 != "-") { g++; card += $4; if ($4 + 0 > cardMost) cardMost = $4 + 0; if ($5 + 0 > cardMemory) cardMemory = $5 + 0 }
    }
    END {
      if (!n) { print "Nothing was measured."; exit }
      printf "Processor: %d %% on average, %d %% at most (100 %% is one thread)\n", cpu / n, cpuMost
      printf "Memory: %d MB on average, %d MB at most\n", memory / n, memoryMost
      printf "Load of the whole server: %.1f at most\n", loadMost
      if (g) printf "Graphics card: %d %% on average, %d %% at most, %d MB at most\n", card / g, cardMost, cardMemory
      else print "Graphics card: none in use"
      printf "Samples: %d\n", n
    }' "$samples"
  echo
  echo "== Privacy and stability"
  # A word that stands only in the invented conversations.
  if [ "$(docker compose logs --since "$start" writer | grep -c ZARVANQUIL || true)" != 0 ]; then echo "PROBLEM: what people say appears in the log of the language model."; else echo "The log of the language model holds nothing of the conversations."; fi
  docker inspect -f 'Restarts since it was created: {{.RestartCount}}. Ended for lack of memory: {{.State.OOMKilled}}.' "$writer"
} | tee -a "$out"
echo
echo "Saved in $(pwd)/$out. It holds nothing about real people."
