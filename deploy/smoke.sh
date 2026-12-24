#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# QV-08-REQ-013: build the image and start it as the requirement says (read-only root, no capabilities), then check
# from inside. Needs a Docker daemon. No network and no published port; nothing is left behind.
#   sh deploy/smoke.sh            builds deploy/Dockerfile
#   sh deploy/smoke.sh IMAGE      uses an image that is already built
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
image=${1:-}
if [ -z "$image" ]; then
  image=quietvote-smoke:local
  docker build -q -f "$root/deploy/Dockerfile" -t "$image" "$root"
fi
work=$(mktemp -d)
name="qv-smoke-$$"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
printf '%s\n' '{"dataDir":"/var/lib/quietvote","publicUrl":"http://127.0.0.1:8080","host":"127.0.0.1","port":8080,"registrationMode":"closed","adminKeys":[],"allowedOrigins":[]}' > "$work/server.json"
chmod 755 "$work"
chmod 644 "$work/server.json"

docker run -d --name "$name" --init --network none --read-only --cap-drop=ALL --security-opt no-new-privileges:true \
  --memory=768m --memory-swap=768m --pids-limit=256 --tmpfs /tmp:size=64m \
  --tmpfs /var/lib/quietvote:uid=1000,gid=1000,mode=0700 \
  -v "$work/server.json:/etc/quietvote/server.json:ro" "$image" >/dev/null

docker exec -i "$name" node --input-type=module - <<'CHECKS' || { docker logs "$name"; exit 1; }
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';

let ready;
for (let i = 0; i < 100 && ready !== 200; i++) {
  await new Promise((r) => setTimeout(r, 200));
  ready = await fetch('http://127.0.0.1:8080/readyz').then((r) => r.status, () => undefined);
}
assert.equal(ready, 200, 'the server became ready');
assert.equal((await fetch('http://127.0.0.1:8080/healthz')).status, 200);
assert.notEqual(process.getuid(), 0, 'not root');
// PID 1 is Docker's init, whose command line names the server too; the check is on the server itself.
const server = readdirSync('/proc').find((p) => /^\d+$/.test(p) && p !== String(process.pid)
  && readFileSync(`/proc/${p}/cmdline`, 'utf8').split('\0').includes('packages/server/bin/qv-server.ts') && p !== '1');
assert.ok(server, 'found the server process');
const status = readFileSync(`/proc/${server}/status`, 'utf8');
assert.match(status, /^Uid:\s+1000\s+1000\s/m);
assert.match(status, /^CapEff:\s+0+$/m);
assert.match(status, /^NoNewPrivs:\s+1$/m);
assert.match(status, /^Seccomp:\s+2$/m);
assert.throws(() => writeFileSync('/app/write-probe', ''), { code: 'EROFS' });
const files = readdirSync('/var/lib/quietvote', { recursive: true }).filter((f) => /\.sqlite|kek\.bin$/.test(f));
assert.ok(files.some((f) => f.endsWith('control.sqlite')));
for (const f of files) assert.equal(statSync(`/var/lib/quietvote/${f}`).mode & 0o777, 0o600, f);
console.log(`smoke: ready, read-only root, no capabilities, ${files.length} data files 0600`);
CHECKS

docker stop -t 30 "$name" >/dev/null
code=$(docker inspect -f '{{.State.ExitCode}}' "$name")
[ "$code" = 0 ] || { docker logs "$name"; echo "smoke: server exited $code" >&2; exit 1; }
echo 'smoke: clean shutdown'
