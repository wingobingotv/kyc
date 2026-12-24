#!/bin/sh
# Database first, files second: then every file the database names is in the copy.
# Personal data in both is encrypted, but the master key is not included. Keep that somewhere else.
set -eu
cd "$(dirname "$0")/.."
target="${1:?usage: infra/backup.sh /path/to/backup/folder}"
umask 077
mkdir -p "$target"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
docker compose exec -T postgres pg_dump -U kyc_owner -d kyc -Fc > "$target/kyc-$stamp.dump.part"
docker compose exec -T objects tar -C /data -cf - . | gzip > "$target/kyc-$stamp-objects.tar.gz.part"
# A copy that cannot be listed is not a copy.
docker compose exec -T postgres pg_restore --list < "$target/kyc-$stamp.dump.part" > /dev/null
gzip -t "$target/kyc-$stamp-objects.tar.gz.part"
mv "$target/kyc-$stamp.dump.part" "$target/kyc-$stamp.dump"
mv "$target/kyc-$stamp-objects.tar.gz.part" "$target/kyc-$stamp-objects.tar.gz"
echo "Saved kyc-$stamp in $target"
