# The data-directory lock after a crash (decision for the owner)

Today (`packages/server/DATA-LOCK.md`): `.qv-server.lock` is made with `mkdir` and never taken over. A crash leaves it, so
`Restart=on-failure` (systemd) and `restart: unless-stopped` (compose) then fail on every attempt until a person removes it.
The cost of being wrong the other way is higher: two writers on one volume can sign two histories of one election.

| Option | Network volume | Two containers, one volume |
|---|---|---|
| **A. Stay as is** | As safe as the filesystem's atomic `mkdir`; multi-host use is not qualified. Down until a person acts. | The second one refuses, always. Also after a crash of the first. |
| **B. Also hold an OS-released lock** (an exclusive SQLite transaction on a lock file, rollback journal) and take over a leftover directory when that lock is free | SQLite relies on `fcntl` locks, which many NFS and SMB setups implement badly. A lock can be granted twice, or lost by a client that is cut off and still writing. The server cannot detect which filesystem it has. | Correct on one host with a local volume: the same kernel holds the lock and drops it when the process dies. Not to be relied on across hosts. |
| **C. Operator start flag**, naming the one leftover lock it may remove (for example a token printed in the refusal) | Same as A; a person asserts that every other user is stopped. | Same as A. Useful where the image gives no easy way to remove a directory. A token stops the flag from being left in a unit or compose file for good. |

For B, a leftover directory from a release that did not take the OS lock must never be taken over, because such a process may
still be running. B therefore needs a marker that says the holder took both locks.

**Recommendation:** keep A as the default and add C. Do not add automatic takeover (B) now: it gives unattended restarts only
where the lock implementation can be trusted, the server cannot tell where that is, and a wrong takeover cannot be undone. If
unattended restart matters more, offer B as an explicit setting for single-host local volumes, never as the default.

Not measured here: no network filesystem or container runtime was tested for this note.
