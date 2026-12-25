# Which model, and where its file is. Read by download.sh and start.sh.
say() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*"; }

if [ "$OWN_WRITER" = off ]; then
  say "Switched off with OWN_WRITER=off."
  exec sleep infinity
fi
# Name, repository, revision, file, bytes, SHA-256. The revision is fixed, so what was tested is what runs.
set -- $(grep "^$OWN_WRITER " /writer/models || true)
if [ $# -ne 6 ]; then
  say "Unknown model in OWN_WRITER. Known: $(cut -d' ' -f1 /writer/models | tr '\n' ' ')"
  sleep 60
  exit 1
fi
url="https://huggingface.co/$2/resolve/$3/$4"
bytes=$5
sum=$6
# Named after its checksum, and it gets this name only after the check. So a file with this name is complete and right.
model="/models/$sum.gguf"
