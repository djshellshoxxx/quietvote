// Organization lookup over the existing signed reads (the web counterpart of `qv online org-inspect`).
import type { ApiClient } from '../api/client.ts';
import type { OrganizationElections, OrganizationView } from '../api/types.ts';

export interface OrganizationSummary extends OrganizationView {
  elections: OrganizationElections['items'];
  /** True when more elections exist than were listed. */
  more: boolean;
}
export async function inspectOrganization(client: Pick<ApiClient, 'organization' | 'organizationElections'>, orgId: string): Promise<OrganizationSummary> {
  const id = orgId.trim();
  const org = await client.organization(id);
  if (org.org_id !== id) throw new Error('the server answered for another organization');
  const page = await client.organizationElections(id);
  return { ...org, elections: page.items, more: page.next_cursor !== null };
}
