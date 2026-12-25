// OpenAPI 3.1 description of the route table (QV-09-REQ-002, in part). It states only what http.ts enforces from each route:
// method, path, path parameter patterns, authentication kind, request content type and size, and rate class. Request and
// response body schemas are NOT described: they are validated in code, not from packages/protocol/schemas.
import { PARAM_RE, type Route } from './http.ts';

const CONTENT: Record<string, string> = { json: 'application/json', tar: 'application/x-tar' };

export function openApiDocument(routes: readonly Route[], version: string): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  const key = (r: Route): string => `${r.path} ${r.method}`;
  for (const r of [...routes].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0))) {
    const params: unknown[] = [];
    const path = r.path.replace(/:([a-z]+)/g, (_, name: string) => {
      params.push({ name, in: 'path', required: true, schema: { type: 'string', pattern: PARAM_RE[name]!.source } });
      return `{${name}}`;
    });
    (paths[path] ??= {})[r.method.toLowerCase()] = {
      ...(params.length ? { parameters: params } : {}),
      ...(r.body === 'json' || r.body === 'tar' ? { requestBody: { content: { [CONTENT[r.body]!]: {} } } } : {}),
      // `self`: the handler checks a signature made with the key being registered.
      security: r.auth === 'none' ? [] : [{ signedRequest: [] }],
      'x-auth': r.auth,
      'x-rate-class': r.cls,
      ...(r.maxBody === undefined ? {} : { 'x-max-body-bytes': r.maxBody }),
      responses: { default: { description: 'Errors are RFC 9457 problem documents.', content: { 'application/problem+json': {} } } },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'QuietVote server API (experimental, unaudited)', version },
    paths,
    components: { securitySchemes: { signedRequest: { type: 'apiKey', in: 'header', name: 'Authorization', description: 'Ed25519 signed request (QV-09).' } } },
  };
}
