// A short-lived API client that signs management requests with the organizer key (QV-08 audience).
import { ApiClient, type ClientOptions } from '../api/client.ts';
import { apiOrigin } from '../api/origins.ts';
import type { Signer } from '../key/signer.ts';
import { publishAudience } from './publish-ui.ts';

export async function withOrganizerClient<T>(o: {
  apiBase: string; origin: string; unlock: () => Promise<Signer>; make?: (c: ClientOptions) => ApiClient;
}, use: (client: ApiClient) => Promise<T>): Promise<T> {
  const board = apiOrigin(o.apiBase, o.origin);
  const signer = await o.unlock();
  try {
    const make = o.make ?? ((c: ClientOptions) => new ApiClient(c));
    const instance = await make({ baseUrl: o.apiBase }).instance();
    return await use(make({ baseUrl: board, signing: { signer, audience: publishAudience(instance.instance_id, board) } }));
  } finally { signer.lock(); }
}
