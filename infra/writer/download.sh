#!/bin/sh
# Fetches the language model once. An interrupted download goes on where it stopped, also after a restart.
set -eu
. /writer/common.sh
part="$model.part"
# The database is on the same disk. It must never run full because of a model.
SPARE_KB=$((5 * 1024 * 1024))

fetched() { if [ -f "$part" ]; then stat -c %s "$part"; else echo 0; fi; }

# 0: there. 1: try again soon. 2: the file is not the one that was chosen.
fetch() {
  [ ! -f "$model" ] || return 0
  [ "$(fetched)" -le "$bytes" ] || rm -f "$part"
  if [ "$(fetched)" -lt "$bytes" ]; then
    free=$(df -Pk /models | awk 'NR == 2 { print $4 }')
    need=$(((bytes - $(fetched)) / 1024 + SPARE_KB))
    if [ "$free" -lt "$need" ]; then
      say "Not enough disk: $((free / 1048576)) GB free, $((need / 1048576 + 1)) GB needed."
      return 1
    fi
    say "Downloading $OWN_WRITER, $((bytes / 1000000)) MB."
    curl -fsSL --proto '=https' --retry 5 --retry-all-errors --connect-timeout 30 --speed-limit 10000 --speed-time 60 -C - -o "$part" "$url" &
    download=$!
    while sleep 15 && kill -0 "$download" 2>/dev/null; do say "$(($(fetched) / 1000000)) of $((bytes / 1000000)) MB"; done
    wait "$download" || { say "The download broke off."; return 1; }
  fi
  say "Checking the file."
  if ! echo "$sum  $part" | sha256sum -c --status; then
    rm -f "$part"
    say "The file does not have the expected checksum, so it was deleted."
    return 2
  fi
  mv "$part" "$model"
}

while :; do
  result=0
  fetch || result=$?
  case $result in
    0) break ;;
    1) say "Next try in a minute."; sleep 60 ;;
    # Not every minute: each try is the whole file.
    *) say "Next try in six hours. Report this if it happens again."; sleep 21600 ;;
  esac
done
say "The model is ready: $OWN_WRITER."
# Stays, because Docker starts a container that has ended again only after a deploy, not after a reboot in the middle of a download.
exec sleep infinity
