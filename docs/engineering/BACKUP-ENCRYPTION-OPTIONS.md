# QV-28-REQ-012 backup encryption: options (owner decision needed, nothing implemented)

The requirement asks for age recipients configured by the operator, encryption before a backup leaves the host, and
refusal to start a remote-backup target without it. The tree has no age implementation, and `kek.ts` seal/open is
symmetric AES-256-GCM, so it cannot serve a recipient model. The server also has no remote-backup target today.

Not settled by the text:

- How age is provided (external program, dependency or own code). QV-08 section 8.4 says "age-style tooling (operator
  choice)", which is looser than QV-28's "age recipients".
- What a "remote-backup target" is (QV-28 section 10.1 names local directory, S3-compatible and SFTP; none is configured).
- Whether local backups must also be encrypted (QV-06-REQ-016 says encrypted at rest; QV-28-REQ-012 says before leaving).
- One recipient or several (research notes say at least two), and whether `manifest.json` stays in clear.
- The KEK is not in a backup and needs its own escrow.

Options:

1. **Run an operator-installed `age` program (recommended).** `qv-backup encrypt --recipient age1...` pipes each
   finished backup through it; decryption for the drill uses `age -d` with a test identity. No new format, no in-process
   cryptography, no npm dependency. Cost: a new runtime requirement, and the program's path and version must be checked.
2. **Add the `age-encryption` npm package.** Works in-process on every platform. Cost: needs dependency approval and
   supply-chain review.
3. **Implement age v1 on `node:crypto`.** No dependency. Cost: new cryptographic code that needs independent review.
