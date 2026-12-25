// Participation and progress summary for the organizer, rendered from flow/status.ts only.
import type { AdminAction } from '../flow/admin.ts';
import type { OrganizerStatus, Stage, Step, StepReason } from '../flow/status.ts';
import type { MessageKey, Translator } from '../i18n/index.ts';
import { formatDisplayTime } from './display-time.ts';
import { add, h, nextId } from './dom.ts';

const STAGE_KEYS: Record<Stage, MessageKey> = {
  setup: 'qv.status.draft', ceremony: 'qv.status.ceremony', keyed: 'qv.console.stage.keyed', ready: 'qv.status.ready',
  open: 'qv.status.open', paused: 'qv.status.paused', closed: 'qv.status.closed', tallied: 'qv.status.tallied',
  cancelled: 'qv.status.invalidated', aborted: 'qv.console.stage.aborted', invalidated: 'qv.console.stage.invalidated', archived: 'qv.status.unknown',
};
const REASON_KEYS: Record<StepReason, MessageKey> = {
  previous: 'qv.console.wait.previous', confirmations: 'qv.console.wait.trustees', notOpenYet: 'qv.console.wait.time',
  notCloseYet: 'qv.console.wait.time', trusteeShares: 'qv.console.wait.trustees', stopped: 'qv.console.wait.stopped',
};

export function statusView(tr: Translator, s: OrganizerStatus, actions: Record<AdminAction, MessageKey>): HTMLElement {
  const t = (key: MessageKey): string => tr.t(key);
  const id = nextId('status');
  const rows: [MessageKey, string][] = [
    ['qv.console.phase', t(STAGE_KEYS[s.stage])],
    ['qv.org.opens', formatDisplayTime(s.opens, tr)],
    ['qv.org.closes', formatDisplayTime(s.closes, tr)],
    ['qv.org.step.voters', String(s.rollSize)],
    ['qv.console.ballots', String(s.ballotRecords)],
    ['qv.results.title', s.result.state === 'verified' ? tr.t('qv.console.verified', { count: s.result.counted })
      : t(s.result.state === 'unverified' ? 'qv.console.unverified' : 'qv.console.pending')],
  ];
  const line = (step: Step): (string | HTMLElement)[] => {
    const state = step.state === 'done' ? t('qv.console.done') : step.state === 'ready' ? t('qv.console.ready') : t(REASON_KEYS[step.reason!]);
    // Trustee record counts are shown as have/need beside the step that waits for them.
    return [t(actions[step.action]), ' — ', state, step.waiting ? ` (${step.waiting.have}/${step.waiting.need})` : ''];
  };
  const section = h('section', { 'aria-labelledby': id }, h('h2', { id }, t('qv.org.dashboard')), h('p', { class: 'hint' }, t('qv.console.scope')));
  add(section, [
    h('dl', {}, ...rows.flatMap(([key, value]) => [h('dt', {}, t(key)), h('dd', {}, value)])),
    h('ol', {}, ...s.steps.map((step) => h('li', s.next === step.action ? { 'aria-current': 'step' } : {}, ...line(step)))),
  ]);
  return section;
}
