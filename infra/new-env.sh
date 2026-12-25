#!/bin/sh
# Writes .env with new secrets. Never replaces an existing one: a lost master key means lost data.
set -eu
cd "$(dirname "$0")/.."
if [ -e .env ]; then
  echo ".env already exists. Nothing was changed." >&2
  exit 1
fi
umask 077
ed25519() { openssl genpkey -algorithm ed25519 | openssl base64 -A; }
{
  while IFS= read -r line; do
    case "$line" in
      POSTGRES_PASSWORD= | KYC_APP_PASSWORD= | S3_SECRET_ACCESS_KEY= | LIVEKIT_API_SECRET= | ENGINE_TOKEN=) echo "$line$(openssl rand -hex 24)" ;;
      S3_ACCESS_KEY_ID=) echo "$line$(openssl rand -hex 10)" ;;
      KYC_MASTER_KEY=) echo "$line$(openssl rand -base64 32)" ;;
      KYC_SIGNING_PRIVATE_KEY= | SIMULATOR_PRIVATE_KEY=) echo "$line$(ed25519)" ;;
      *) echo "$line" ;;
    esac
  done < .env.example
} > .env.new
mv .env.new .env
echo ".env written. Set BREVO_API_KEY in it, and keep a copy of KYC_MASTER_KEY in your password manager."
