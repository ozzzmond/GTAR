// #689/#690: Cloud Backup gateway. The Pages app never touches R2 directly; a separate Worker owns
// the bucket. Where the CLOUDBACKUP_WORKER binding is absent (PROD and GTAR1 until the owner
// approves) every request answers 503 DISABLED and nothing is forwarded.
interface Env { CLOUDBACKUP_WORKER?: { fetch(request: Request): Promise<Response> } }

const FORWARDED_HEADERS = ['Origin', 'Content-Type', 'Accept', 'CF-Connecting-IP', 'If-Match', 'If-None-Match', 'X-GTAR-Vault',
  'X-GTAR-Share-Token', 'X-GTAR-Base-Revision', 'X-GTAR-Content-Hash', 'Content-Length']

export const onRequest = (context: { request: Request; env: Env }): Promise<Response> => {
  if (!context.env.CLOUDBACKUP_WORKER) {
    return Promise.resolve(Response.json({ error: 'DISABLED' }, { status: 503, headers: { 'Cache-Control': 'no-store' } }))
  }
  // Only these headers cross the boundary; Cookie, Authorization and every Cf-Access-* header are dropped.
  const headers = new Headers()
  for (const name of FORWARDED_HEADERS) {
    const value = context.request.headers.get(name)
    if (value !== null) headers.set(name, value)
  }
  const url = new URL(context.request.url)
  url.pathname = url.pathname.replace(/^\/cloudbackup-api(?=\/|$)/, '') || '/'
  return context.env.CLOUDBACKUP_WORKER.fetch(new Request(url, {
    method: context.request.method, headers, body: context.request.body, duplex: 'half',
  } as RequestInit & { duplex: 'half' }))
}
