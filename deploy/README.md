# Experimental server launcher

`qv-server` assembles the existing server and HTTP API. This is local operational
scaffolding for the unaudited prototype; it does not resolve registration B3-01,
verifier semantics D-92…D-96, external review, or real-election release gates.

From a checkout with Node >=22.18, prepare the exact dependencies before starting the service:

```sh
npm ci --ignore-scripts
npm run vendor:install
npm run vendor:check
node packages/server/bin/qv-server.ts --config /absolute/path/server.json --check-config
node packages/server/bin/qv-server.ts --config /absolute/path/server.json
```

The package declares `qv-server` as its executable. `--help` describes its complete
argument grammar. Unknown/repeated options and positionals fail. Exit 0 means
config validation succeeded, help printed, or a running service shut down cleanly;
2 means invalid arguments/configuration; 1 means startup/shutdown failure.
On POSIX, SIGINT/SIGTERM stop the existing services, close connections and databases, and
await the existing service cleanup. HTTP shutdown force-closes remaining connections;
it does not guarantee that every in-flight client receives a response. The listening event on stdout includes only bind host/port, never
tokens or the complete configuration. Operational events use the existing stderr
JSON logger. Startup errors are deliberately generic to avoid exposing secrets.

For a Node parent supervisor on Windows or POSIX, spawn the executable with an
IPC channel (`stdio: ['ignore', 'pipe', 'pipe', 'ipc']`). After receiving the
listening event, send the exact string `qv-server:shutdown` with `child.send()`.
The launcher completes the same cleanup, disconnects IPC and exits 0; other
messages are ignored. This channel is inherited from the parent, not exposed
over HTTP. Windows `child.kill('SIGTERM')` terminates the process abruptly and
does not exercise graceful cleanup. Forced termination still leaves the
data-directory lock for deliberate recovery as described below.

## Configuration

Copy `server.example.json`, replace the public origin, and choose the registration
policy explicitly. `dataDir` and optional `staticDir` must be absolute. `publicUrl`
must be an exact HTTP(S) origin, without credentials, trailing slash, path, query
or fragment: it becomes part of the signed management-request audience. Set the
same origin in clients and the reverse proxy. The default bind host is loopback;
port defaults to 0 (ephemeral), so configure a stable port for a service.

Required: `dataDir`, `publicUrl`, `registrationMode` (`closed`, `token`, `open`).
Token mode also requires a nonempty `registrationTokens` array. Closed mode blocks
new organization registration; initialize organizations using an explicitly
chosen registration mode before switching to closed. `adminKeys` seeds existing
strict Ed25519 public keys as instance administrators, not private signing keys.
The launcher does not generate operator identities or bootstrap organizations.

Optional fields: `host`, `port`, `staticDir`, `sourceUrl` (https address of the source
of this deployment, published for AGPL section 13), `adminKeys`, `registrationTokens`,
`allowedOrigins`, `witnesses` (`name`, `publicKey`), `gossipPeers`, `rate`,
`metrics`, `loadShedding`, and the
integer operational limits listed in
`packages/server/src/launcher-config.ts`. Public keys use 64 lowercase hex digits.
Origins are exact HTTP(S) origins. Witness names/keys must be unique. Each `rate`
class accepts `limit`, `windowSec`, optional `burst`; class names are `read`,
`proof`, `writeKey`, `writePre`, `auth`, `manage`, `export`, `gossip`, `inviteFail`.
Existing compiled-in service bounds apply. Unknown fields, duplicate JSON keys,
wrong types, fractional limits, and configuration files over 64 KiB fail before
server assembly. Proxy `bucketHeader`, release signing seeds, callbacks and test
seams are intentionally unavailable in this JSON interface. Set up proxy/TLS and
static release integrity separately rather than trusting client-provided headers.

### Metrics and load shedding

`metrics` is off unless set. It takes exactly one of `port` (with optional `host`,
`127.0.0.1` by default or `::1`) or `socketPath` (absolute), and serves `GET /metrics`
on that separate listener only. Any other key or value is refused. A loopback port is
readable by every local user; a socket is created with mode 0600, so only the server's
user (and root) can read it. A socket left by a crash is replaced; a live socket or
any other file at that path stops startup and is not removed. `socketPath` is POSIX
only: on Windows it is refused, so use a loopback port. Do not proxy the listener.

`loadShedding` (boolean, default `true`) controls the QV-29 §9 reduction of static,
board/export read, registration and creation rate limits under load. `false` keeps the
configured limits; the level is still reported at `/status`.

Protect config files as secrets if they contain registration tokens (owner read
only). `--check-config` performs syntax/type/policy/hard-bound validation only: it
does not create the data directory or keys, check disk permissions/free space,
load static assets, test DNS, probe a port, verify a backup, or replace the
`qv-server doctor` checks below.

## File modes

`qv-server` sets its umask to `0077` when it starts, so the database, `-wal`, `-shm` and backup files it creates are
readable by its own user only (POSIX). Files that already exist keep their mode, and `doctor` checks the data and key
directories and the key file, not every file. After running an earlier version without the systemd unit or the container
image, run `chmod -R go-rwx` on the data directory once with the server stopped. `qv-backup` and `qv-migrate-archive`
take the umask of the shell that runs them.

## Operator checks

```sh
node packages/server/bin/qv-server.ts doctor --config /absolute/path/server.json [--json]
node packages/server/bin/qv-server.ts rebuild-projections --config /absolute/path/server.json
```

Neither command starts a listener or repairs anything.

`doctor` reads the data directory and may run beside the server. It prints one
`PASS`, `FAIL` or `NOT_RUN` line per check (or one JSON report with `--json`):
log policy, data/KEK permissions, disk reserve, databases, age and completeness
of the last backup, and the local clock against stored records. It does not test
the clock against a time source, restore a backup or prove the host is safe.
Exit 0 means no check failed (`not_run` checks may remain), 1 means a check failed
or doctor could not run, 2 means invalid arguments or configuration.

`rebuild-projections` recomputes each election's projections from its log and
compares them with the stored ones; despite the name it is check-only. Stop the
server first: it takes the data-directory lock. It prints a JSON report. Exit 0
means every election matches, 1 means a mismatch, an unverifiable election or an
unavailable data directory, 2 means invalid arguments or configuration.

After an unclean shutdown (killed process, host crash) the next successful start
runs the full self-audit of every election once. A mismatch quarantines the
election; nothing is repaired automatically.

## Onion-only profile

`server.onion.example.json` makes the public listener a Unix socket; the process
opens no TCP listener (QV-26-REQ-010, application side only). Replace the
placeholder address with your onion service address and `socketGid` with the
numeric group of the tor user. The server user must be a member of that group.
Use `"socketMode": "0600"` without `socketGid` only if the proxy runs as the same
user. World access cannot be configured, and the socket directory must not be
world-writable and must let the tor user traverse it. Point Tor at it with
`HiddenServicePort 80 unix:/run/quietvote/http.sock` (see
`docs/26-network-metadata-privacy.md` section 5). This project does not install,
configure or supervise Tor, and no test here runs it.

In this profile `host`, `port`, `bucketHeader`, a TCP metrics port, non-onion
`allowedOrigins` and any `publicUrl` other than `http://<56 characters>.onion`
are refused. It is POSIX only.

Limits:

- A Unix socket carries no client address, so every anonymous client shares one
  rate-limit bucket. One client can exhaust the read limit, or the failed-invite
  limit, for everyone. Size `rate` for total traffic; this is not solved here.
- Only inbound traffic is covered. `gossipPeers` and organization webhooks make
  ordinary outbound connections that reveal the host's address to those peers.
  Restrict egress at the host if the address must stay private.
- The server sends no `Onion-Location`. The dual-publish profile is not provided.
- Process output, logs and the operating system are outside this setting.

## Alerts

`alerts.rules.yml` is a Prometheus rules file for the metrics listener. It covers
the low-disk, stale-checkpoint and old-backup alerts; its header lists the
required alerts that have no metric yet. Set the data volume size in the disk
expression before using it.

## Local smoke test

Use a temporary absolute data path, loopback host, a loopback public origin, port
0 and registration `closed`. Start the command, read the listening JSON event,
then GET `/healthz` and `/readyz` on that bind host/port. Send SIGTERM on POSIX or
the parent IPC shutdown message on either platform and wait for exit 0. The
automated `packages/server/test/launcher.test.ts` exercises this
flow against the real server. These health endpoints show liveness/database
availability; they are not election-integrity or complete deployment-readiness
certificates.

## Container and systemd examples

Build from the repository root with `docker build -f deploy/Dockerfile .`.
The image explicitly installs the verified copies from `vendor/` after its production-only dependency restore. It serves the API; no web build is bundled. For Compose, copy the example
to `deploy/compose.yml` and create `deploy/server.json` and `deploy/data` first.
Set container `host` to `0.0.0.0` while retaining the host-side loopback port bind;
set `dataDir` to `/var/lib/quietvote`. Make data writable by the image's `node`
user (UID 1000) and config readable by that user. Place a separately configured
TLS reverse proxy in front only when that deployment is authorized. Config and
static assets should not be writable by the application user. No Compose
deployment is implied by the presence of these examples.

`sh deploy/smoke.sh` builds the image and starts it with a read-only root and no
capabilities, then checks the user, confinement, data-file modes, `/readyz` and a
clean stop. CI runs it. The base image has a shell and no image scanner runs.

For systemd, provision a dedicated `quietvote` account, place the checkout and its
installed dependencies at `/opt/quietvote`, create `/etc/quietvote/server.json`,
and review the example unit before installing it. Adjust the Node executable
path to the installed supported runtime. `StateDirectory` provisions the writable
data directory. The unit's config check intentionally has no filesystem side
effects. Do not run two instances against the same data directory. See
`packages/server/DATA-LOCK.md` for lock ownership and crash recovery; never
remove a lock while another process may still use that data volume.

## Limits and confinement

Both examples cap memory at 768 MiB without swap and tasks at 256. The unit caps
CPU at two cores. Compose defaults to one CPU because Docker refuses a value above
the host's count; on two or more cores set `QV_CPUS=2`, and `QV_MEMORY` to change
the memory cap.

The memory figure comes from one scratch run, not a benchmark: the image under
this cap with four verification workers, the test client in the same process,
peaked at 404 MiB of resident memory with 1000 voters casting 50 at a time, and
475 MiB with 500 voters while importing that 5 MB bundle into a second election.
Imports up to the 64 MiB default `maxImportBytes`, or a larger `maxImportBytes`,
were not measured and may need more. A 512 MiB host is below this cap.

`server.json` should not set `verifyWorkers` higher without raising the cap. In that run Node
counted the host's cores, not the CPU quota, when it picked the default.

The unit allows loopback traffic only. A configured witness, gossip peer or
webhook is unreachable until its address has an `IPAddressAllow=` line. Compose
does **not** restrict outbound traffic (a published port needs a bridge network);
restrict it at the host if it matters.

CI scores the unit with `systemd-analyze security --offline=true` and fails
above 2.5. The score is a count of sandbox settings, not a finding about the
server. The CI step reads the file; it does not start the unit. The onion profile
also needs the unit to have a writable socket directory (for example
`RuntimeDirectory=quietvote`), which it does not set.

The image and the unit create files readable by the server user only. Files that
an earlier image created keep their old mode.

## Backup, recovery and upgrades

Retain the existing backup/restore and upgrade requirements in
`docs/12-operations-administration.md`; this launcher does not implement an offline
restore tool or make a restore drill pass. Preserve the instance KEK separately
from database archives and protect both. Never replace a missing KEK over existing
wrapped data. Before an upgrade, stop writes, obtain and verify an application
backup, separately retain required key material and the exact config/source SHA,
and test restoration in an isolated copy. Do not migrate or roll back an active
election without an approved procedure. A stopped whole-directory copy contains
the KEK and encrypted records together and needs secret-level protection.
