// Roda antes de qualquer arquivo ou rota: sem login, só existe a tela de entrada (/api/auth).
export const config = { matcher: '/(.*)' };

const bytes = s => new TextEncoder().encode(s);

export default async function middleware(req) {
  // o iPhone busca o ícone e o nome do app sem mandar o login; nenhum dos dois é particular
  if (['/api/auth', '/app.webmanifest', '/icone.png'].includes(new URL(req.url).pathname)) return;
  // Mesma regra de userOf, em api/_auth.js
  const m = /(?:^|;\s*)leitor_auth=(\d+\.(\d+))\.([0-9a-f]{64})(?:;|$)/.exec(req.headers.get('cookie') || '');
  const secret = process.env.DATABASE_URL;
  if (m && secret && +m[2] > Date.now() / 1000) {
    const key = await crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const mark = Uint8Array.from(m[3].match(/../g), b => parseInt(b, 16));
    if (await crypto.subtle.verify('HMAC', key, mark, bytes('leitor:' + m[1]))) return;
  }
  const headers = { 'Cache-Control': 'no-store' };
  if (req.headers.get('sec-fetch-mode') === 'navigate' || (req.headers.get('accept') || '').includes('text/html')) {
    return new Response(null, { status: 303, headers: { ...headers, Location: '/api/auth' } });
  }
  return new Response('{"error":"Entre na sua conta."}', { status: 401, headers: { ...headers, 'Content-Type': 'application/json' } });
}
