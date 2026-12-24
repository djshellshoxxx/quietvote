// Signed election controls (QV-ADR-027 B2-05 counter, B2-16 catalog reason codes). Uses the existing control record and
// entry types only. Resume keeps the signed closing time; no extension or new close is offered.
import { bytesToHex, hexToBytes, systemRng, type Rng } from '@quietvote/crypto';
import {
  CONTROL_ENTRY, CONTROL_REASONS, PROTO_ID, S, check, controlAdmissionSchema, logOrigin,
  type ControlBody, type ControlReason, type MultiSignedRecord,
} from '@quietvote/protocol';
import type { Signer } from '../key/signer.ts';
import { adminSnapshot, type AdminPacket, type AdminSnapshot } from './admin.ts';
import { prepareEntry } from './entries.ts';
import { signMulti } from './organizer.ts';
import { organizerStatus, type Stage } from './status.ts';

export const WEB_CONTROLS = ['pause', 'resume', 'cancel', 'abort', 'invalidate'] as const;
export type WebControl = typeof WEB_CONTROLS[number];

/** Stages where the server's lifecycle admits each control. */
const ALLOWED: Record<WebControl, readonly Stage[]> = {
  pause: ['open'], resume: ['paused'], cancel: ['setup', 'keyed', 'ready', 'open'], abort: ['ceremony'],
  invalidate: ['open', 'paused', 'closed', 'tallied'],
};
export const allowedControls = (stage: Stage): WebControl[] => WEB_CONTROLS.filter((a) => ALLOWED[a].includes(stage));
export const reasonRequired = (action: WebControl): boolean => action !== 'resume';

export class ControlError extends Error {
  readonly code: 'state' | 'reason' | 'key' | 'quorum' | 'stale';
  constructor(code: ControlError['code']) { super(code); this.code = code; }
}

export interface PreparedControl { packet: AdminPacket; record: MultiSignedRecord<ControlBody>; snapshot: AdminSnapshot }

export async function prepareControl(i: {
  snapshot: AdminSnapshot; action: WebControl; reason?: ControlReason | undefined; signer: Signer;
  rng?: Rng; now?: number; current?: () => boolean;
}): Promise<PreparedControl> {
  const s = adminSnapshot(i.snapshot.election, i.snapshot.pin, i.snapshot.manifest.election_id);
  const m = s.manifest;
  const current = (): void => { if (i.current?.() === false) throw new ControlError('stale'); };
  if (!WEB_CONTROLS.includes(i.action)) throw new ControlError('state');
  if (i.reason === undefined ? reasonRequired(i.action) : !CONTROL_REASONS.includes(i.reason)) throw new ControlError('reason');
  if (!m.coordinator.keys.includes(bytesToHex(i.signer.publicKey))) throw new ControlError('key');
  // A single signature cannot meet a larger coordinator quorum; co-signing controls stays in the command-line tool.
  if (m.coordinator.m !== 1) throw new ControlError('quorum');
  const now = i.now ?? Math.floor(Date.now() / 1000);
  const status = await organizerStatus(s, { now });
  current();
  if (!ALLOWED[i.action].includes(status.stage)) throw new ControlError('state');
  const body: ControlBody = {
    proto: PROTO_ID, type: 'control', action: i.action, control_seq: s.controlSeq + 1,
    ...(i.reason === undefined ? {} : { reason: i.reason }),
  };
  if (check(controlAdmissionSchema, body) !== null) throw new ControlError('state');
  const record = await signMulti(i.signer, hexToBytes(s.pin, 32), body);
  current();
  if (check(S.multiSigned(controlAdmissionSchema), record) !== null) throw new ControlError('state');
  const entry = await prepareEntry({ signer: i.signer, origin: logOrigin(m), type: CONTROL_ENTRY[i.action]!, record, rng: i.rng ?? systemRng, now });
  current();
  return { packet: { header: entry.headerB64u, body: entry.bodyB64u }, record, snapshot: s };
}
