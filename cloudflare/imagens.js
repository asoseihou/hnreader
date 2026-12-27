// Servidor de imagens do MangaDex na Cloudflare. Só entrega página com link assinado pelo site (api/_images.js).
// As mesmas regras de api/_dex.js: servidor de imagem conhecido e retorno aos voluntários do MangaDex@Home.
const UA = 'HNReader/1.0';
const chapters = new Map(); // shortcut: memória de cada instância, até 10 min; trocar por KV se o MangaDex reclamar de pedidos demais
const bytes = s => new TextEncoder().encode(s);
const refuse = (status, text) => new Response(text, { status, headers: { 'Cache-Control': 'no-store' } });

async function signed(secret, text, hex) {
  if (!secret || !/^[0-9a-f]{64}$/.test(hex)) return false;
  const key = await crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, Uint8Array.from(hex.match(/../g), b => parseInt(b, 16)), bytes(text));
}

function server(chapter) {
  const hit = chapters.get(chapter);
  if (hit && hit.until > Date.now()) return hit.data;
  const data = (async () => {
    const r = await fetch(`https://api.mangadex.org/at-home/server/${chapter}?forcePort443=true`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw Error('capítulo');
    const j = await r.json(), host = new URL(j.baseUrl).hostname;
    if (!j.baseUrl.startsWith('https://') || !(host === 'uploads.mangadex.org' || host.endsWith('.mangadex.network'))) throw Error('servidor');
    return { base: j.baseUrl, ...j.chapter };
  })();
  if (chapters.size > 200) chapters.clear();
  chapters.set(chapter, { data, until: Date.now() + 600e3 });
  data.catch(() => chapters.delete(chapter));
  return data;
}

const report = (url, success, cached, size, since) => fetch('https://api.mangadex.network/report', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, success, cached, bytes: size, duration: Date.now() - since }), signal: AbortSignal.timeout(3000),
}).catch(() => {});

export default {
  async fetch(req, env, ctx) {
    if (req.method !== 'GET') return refuse(405, 'Método inválido');
    const q = new URL(req.url).searchParams, chapter = q.get('c') || '', until = q.get('e') || '', n = Number(q.get('n'));
    if (!/^[0-9a-f-]{36}$/.test(chapter) || !/^\d{10}$/.test(until) || !Number.isInteger(n) || n < 1) return refuse(400, 'Pedido inválido');
    if (+until < Date.now() / 1000 || !await signed(env.IMG_KEY, `${chapter}.${until}`, q.get('s') || '')) return refuse(403, 'Link vencido ou inválido');
    try {
      const s = await server(chapter), eco = q.get('eco') === '1', file = (eco ? s.dataSaver : s.data)[n - 1];
      if (!file) return refuse(404, 'Página inexistente');
      const url = `${s.base}/${eco ? 'data-saver' : 'data'}/${s.hash}/${file}`, since = Date.now(), volunteer = s.base.includes('.mangadex.network');
      let r;
      try { r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) }); } catch { /* conta como falha */ }
      const type = r?.headers.get('content-type') || '', ok = !!r?.ok && type.startsWith('image/');
      if (volunteer) ctx.waitUntil(report(url, ok, (r?.headers.get('x-cache') || '').startsWith('HIT'), +(r?.headers.get('content-length') || 0), since));
      if (!ok) { chapters.delete(chapter); return refuse(502, 'Página indisponível'); }
      // o corpo passa direto, sem processar: é o que cabe nos 10 ms grátis
      return new Response(r.body, { headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=604800, immutable', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Timing-Allow-Origin': '*', ...(r.headers.get('content-length') && { 'Content-Length': r.headers.get('content-length') }) } });
    } catch { return refuse(502, 'MangaDex não respondeu'); }
  },
};
