// Roda antes de qualquer arquivo ou rota: sem login, só existe a tela de senha (/api/auth).
export const config = { matcher: '/(.*)' };

const bytes = s => new TextEncoder().encode(s);

export default async function middleware(req) {
  if (new URL(req.url).pathname === '/api/auth') return;
  const hex = /(?:^|;\s*)leitor_auth=([0-9a-f]{64})(?:;|$)/.exec(req.headers.get('cookie') || '')?.[1];
  const password = process.env.LEITOR_PASSWORD;
  if (hex && password) {
    const key = await crypto.subtle.importKey('raw', bytes(password), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const mark = Uint8Array.from(hex.match(/../g), b => parseInt(b, 16));
    if (await crypto.subtle.verify('HMAC', key, mark, bytes('leitor-sessao'))) return;
  }
  const headers = { 'Cache-Control': 'no-store' };
  if (req.headers.get('sec-fetch-mode') === 'navigate' || (req.headers.get('accept') || '').includes('text/html')) {
    return new Response(null, { status: 303, headers: { ...headers, Location: '/api/auth' } });
  }
  return new Response('{"error":"Entre com a senha."}', { status: 401, headers: { ...headers, 'Content-Type': 'application/json' } });
}
