#!/usr/bin/env bash
# Usage: ./deploy.sh   (makes a secret path key on first run and keeps it in ~/g2-feed/env, mode 600)
# Idempotent. Touches only ~/g2-feed, the g2-feed user service, and adds one handle to the Caddy site.
set -euo pipefail
command -v node >/dev/null || { echo "node not installed"; exit 1; }
cd "$(dirname "$0")"
CF=/etc/caddy/Caddyfile
HOST=${G2_HOST:-$(sudo awk '/\{[[:space:]]*$/ && $1 !~ /^@/ && $1 != "{" {print $1; exit}' "$CF")}
echo "site: $HOST"
D=~/g2-feed
mkdir -p "$D"
[ -d "$D/layout/.git" ] || git clone -q https://github.com/CSfromCS/n249e384ec4 "$D/layout"
[ -f "$D/plan.json" ] || echo '{"values":{},"events":[]}' > "$D/plan.json"
install -m 644 server.mjs "$D/server.mjs"
if [ -z "${G2_TOKEN:-}" ] && [ -f "$D/env" ]; then G2_TOKEN=$(sed -n 's/^G2_TOKEN=//p' "$D/env"); fi
if [ -z "${G2_TOKEN_SHA256:-}" ] && [ -f "$D/env" ]; then G2_TOKEN_SHA256=$(sed -n 's/^G2_TOKEN_SHA256=//p' "$D/env"); fi
[ -n "${G2_TOKEN:-}" ] || G2_TOKEN=$(head -c 64 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 40)
umask 077; cat > "$D/env" <<E
G2_REPO_DIR=$D/layout
G2_PLAN_FILE=$D/plan.json
G2_TOKEN=$G2_TOKEN
G2_PORT=8790
${G2_TOKEN_SHA256:+G2_TOKEN_SHA256=$G2_TOKEN_SHA256}
E
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/g2-feed.service <<E
[Unit]
Description=G2 glasses live feed
After=network-online.target
[Service]
EnvironmentFile=$D/env
ExecStart=$(command -v node) $D/server.mjs
Restart=always
RestartSec=10
[Install]
WantedBy=default.target
E
systemctl --user daemon-reload
systemctl --user enable g2-feed.service && systemctl --user restart g2-feed.service
sleep 5; curl -fsS 127.0.0.1:8790/healthz; echo

# Caddy: add the /g2 route inside the existing site block, before the catch-all handle.
if ! sudo grep -q 'g2-feed' "$CF"; then
  sudo cp "$CF" "$CF.bak-$(date +%s)-g2"
  sudo python3 - "$CF" <<'PY'
import sys
p=sys.argv[1]; s=open(p).read()
snippet='''\t# g2-feed: glasses dashboard, read-only
\t@g2 {
\t\tpath /g2/*
\t\tmethod GET
\t}
\thandle @g2 {
\t\treverse_proxy 127.0.0.1:8790
\t}
'''
i=s.rfind('\thandle {')
assert i>0, 'catch-all handle not found'
s=s[:i]+snippet+s[i:]
open(p,'w').write(s)
PY
  sudo caddy validate --config "$CF" >/dev/null && sudo systemctl reload caddy
fi
curl -fsS -o /dev/null -w 'public route: %{http_code}\n' "https://$HOST/g2/$G2_TOKEN.json"
curl -fsS "https://$HOST/g2/$G2_TOKEN.json" | head -c 200 | sed "s/$G2_TOKEN/<token>/g"; echo
curl -s -o /dev/null -w 'wrong key: %{http_code}\n' "https://$HOST/g2/wrongwrongwrongwrongwrong.json"
