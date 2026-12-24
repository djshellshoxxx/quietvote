// Participation and progress summary for the organizer, rendered from flow/status.ts only.
import type { AdminAction } from '../flow/admin.ts';
import type { OrganizerStatus, Stage, Step, StepReason } from '../flow/status.ts';
import type { MessageKey, Translator } from '../i18n/index.ts';
import { formatDisplayTime } from './display-time.ts';
import { add, h, nextId } from './dom.ts';

const STAGE_KEYS: Record<Stage, MessageKey> = {
  setup: 'qv.console.stage.setup', ceremony: 'qv.console.stage.ceremony', keyed: 'qv.console.stage.keyed', ready: 'qv.console.stage.ready',
  open: 'qv.console.stage.open', paused: 'qv.console.stage.paused', closed: 'qv.console.stage.closed', tallied: 'qv.console.stage.tallied',
  cancelled: 'qv.console.stage.cancelled', aborted: 'qv.console.stage.aborted', invalidated: 'qv.console.stage.invalidated', archived: 'qv.console.stage.archived',
};
const REASON_KEYS: Record<StepReason, MessageKey> = {
  previous: 'qv.console.wait.previous', confirmations: 'qv.console.wait.confirmations', notOpenYet: 'qv.console.wait.notOpenYet',
  notCloseYet: 'qv.console.wait.notCloseYet', trusteeShares: 'qv.console.wait.trusteeShares', stopped: 'qv.console.wait.stopped',
};

export function statusView(tr: Translator, s: OrganizerStatus, actions: Record<AdminAction, MessageKey>): HTMLElement {
  const t = (key: MessageKey): string => tr.t(key);
  const id = nextId('status');
  const rows: [MessageKey, string][] = [
    ['qv.console.phase', t(STAGE_KEYS[s.stage])],
    ['qv.console.opens', formatDisplayTime(s.opens, tr)],
    ['qv.console.closes', formatDisplayTime(s.closes, tr)],
    ['qv.console.roll', tr.t('qv.console.rollValue', { count: s.rollSize })],
    ['qv.console.rollState', t(s.rollCommitted ? 'qv.console.committed' : 'qv.console.notCommitted')],
    ['qv.console.ceremony', tr.t('qv.console.ceremonyValue', { commits: s.records.commits, dealings: s.records.dealings, shares: s.records.shares, confirmations: s.records.confirmations, n: s.trustees })],
    ['qv.console.ballots', String(s.ballotRecords)],
    ['qv.console.decryption', s.records.decryptionShares === undefined ? t('qv.console.unknown') : tr.t('qv.console.decryptionValue', { have: s.records.decryptionShares, need: s.threshold })],
    ['qv.console.result', s.result.state === 'verified' ? tr.t('qv.console.verified', { count: s.result.counted })
      : t(s.result.state === 'unverified' ? 'qv.console.unverified' : 'qv.console.pending')],
  ];
  const line = (step: Step): string => {
    const state = step.state === 'done' ? t('qv.console.done') : step.state === 'ready' ? t('qv.console.ready') : t(REASON_KEYS[step.reason!]);
    const text = tr.t('qv.console.stepLine', { action: t(actions[step.action]), state });
    return step.waiting ? tr.t('qv.console.stepWaiting', { step: text, have: step.waiting.have, need: step.waiting.need }) : text;
  };
  const section = h('section', { 'aria-labelledby': id }, h('h2', { id }, t('qv.org.dashboard')), h('p', { class: 'hint' }, t('qv.console.scope')));
  add(section, [
    h('dl', {}, ...rows.flatMap(([key, value]) => [h('dt', {}, t(key)), h('dd', {}, value)])),
    h('ol', {}, ...s.steps.map((step) => h('li', s.next === step.action ? { 'aria-current': 'step' } : {}, line(step)))),
  ]);
  return section;
}
