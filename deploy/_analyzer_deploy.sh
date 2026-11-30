#!/bin/sh
# Deploy Glasshaus-analyzer (LLM insights, serves the Insights view on :8091). Preserves the running
# container's env EXACTLY via an on-box env-file (ANTHROPIC_API_KEY + HA_TOKEN never leave the box
# and are never printed) AND its published port (a recreate that drops -p is how HausWatch's web UI
# once went blank). Rename-aside recreate; verify /health; roll back on failure.
set -e
C=Glasshaus-analyzer
IMG=glasshaus-analyzer:new
SRC=/tmp/analyzer-src.tar.gz
BUILD=/tmp/analyzer-build

echo "== extracting source =="
rm -rf "$BUILD"; mkdir -p "$BUILD"
tar xzf "$SRC" -C "$BUILD"

echo "== capturing current env + ports =="
ENVFILE=/tmp/.analyzer.env
docker inspect "$C" --format '{{range .Config.Env}}{{println .}}{{end}}' \
  | grep -vE '^(PATH|NODE_VERSION|YARN_VERSION|HOME|HOSTNAME)=' > "$ENVFILE"
echo "  env keys preserved: $(sed -E 's/=.*//' "$ENVFILE" | tr '\n' ' ')"
PORTS=$(docker inspect "$C" --format '{{range $p, $conf := .HostConfig.PortBindings}}{{range $conf}}-p {{if .HostIp}}{{.HostIp}}:{{end}}{{.HostPort}}:{{$p}} {{end}}{{end}}' | sed 's|/tcp||g')
[ -z "$(echo "$PORTS" | tr -d ' ')" ] && PORTS="-p 8091:8091"
echo "  ports preserved: $PORTS"

echo "== building image =="
docker build -q -t "$IMG" -f "$BUILD/analyzer/Dockerfile" "$BUILD/analyzer" >/dev/null
echo "  BUILD OK"

echo "== rename-aside + recreate =="
docker rename "$C" "${C}_old"
docker stop "${C}_old" >/dev/null
if ! docker run -d --name "$C" --restart unless-stopped --env-file "$ENVFILE" $PORTS "$IMG" >/dev/null; then
  echo "!! run failed — rolling back"
  docker rm -f "$C" 2>/dev/null || true
  docker rename "${C}_old" "$C"; docker start "$C" >/dev/null
  echo "ROLLED BACK"; exit 1
fi

echo "== verify: /health on the published port (up to 40s) =="
ok=0; i=0
while [ $i -lt 8 ]; do
  sleep 5; i=$((i+1))
  code=$(curl -s -o /dev/null -w '%{http_code}' -m 4 http://127.0.0.1:8091/health || true)
  [ "$code" = "200" ] && { ok=1; break; }
  docker logs "$C" 2>&1 | grep -qiE 'missing required env|Cannot find module|SyntaxError' && break
done
if [ $ok -ne 1 ]; then
  echo "!! analyzer not healthy — rolling back. last logs:"
  docker logs "$C" 2>&1 | tail -15
  docker rm -f "$C"
  docker rename "${C}_old" "$C"; docker start "$C" >/dev/null
  echo "ROLLED BACK"; exit 1
fi
echo "  HEALTHY — /health 200 on :8091"
docker rm -f "${C}_old" >/dev/null
rm -f "$ENVFILE"
echo "== DEPLOYED: $C on $IMG =="
docker logs "$C" 2>&1 | tail -4
