// Test-only driver (B2A-SCHEMAS cross-check) for PR #71 group-policy-draft.ts.
// Input: JSON array of {id, draft}. Output: validation verdicts plus the three TS templates.
import { readFileSync } from 'node:fs';
import { GROUP_POLICY_TEMPLATES, groupPolicyTemplate, validateGroupPolicyDraft } from './group-policy-draft.ts';

interface Item { id: string; draft: unknown }
const items = JSON.parse(readFileSync(process.argv[2]!, 'utf8')) as Item[];
const verdict = (draft: unknown) => {
  try {
    const r = validateGroupPolicyDraft(draft);
    return { valid: r.valid, codes: r.errors.map((e) => e.code), truncated: r.truncated };
  } catch (e) {
    return { valid: false, codes: ['THROW'], detail: String(e) };
  }
};
const results = items.map((it) => ({ id: it.id, ...verdict(it.draft) }));
const templates = GROUP_POLICY_TEMPLATES.map((name) => ({ name, draft: groupPolicyTemplate(name), ...verdict(groupPolicyTemplate(name)) }));
process.stdout.write(JSON.stringify({ results, templates }));
