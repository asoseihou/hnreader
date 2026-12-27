// Servidor de imagens na Cloudflare para todas as fontes de mangá.
// Só entrega página com link assinado pelo site (api/_images.js).
const UA = 'HNReader/1.0';
const chapters = new Map(); // memória da instância, TTL 10 min
const bytes = s => new TextEncoder().encode(s);
const refuse = (status, text) => new Response(text, { status, headers: { 'Cache-Control': 'no-store' } });

const SOURCES = ['mangadex', 'mangapill', 'weebcentral', 'mangakatana', 'mangabuddy'];
const REFERERS = {
  mangapill: 'https://mangapill.com/',
  weebcentral: 'https://weebcentral.com/',
  mangakatana: 'https://mangakatana.com/',
  mangabuddy: 'https://comizy.io/',
};

async function signed(secret, text, hex) {
  if (!secret || !/^[0-9a-f]{64}$/.test(hex)) return false;
  const key = await crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, Uint8Array.from(hex.match(/../g), b => parseInt(b, 16)), bytes(text));
}

// MangaDex: at-home server
function dexServer(chapter) {
  const hit = chapters.get('mangadex:' + chapter);
  if (hit && hit.until > Date.now()) return hit.data;
  const data = (async () => {
    const r = await fetch(`https://api.mangadex.org/at-home/server/${chapter}?forcePort443=true`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw Error('capítulo');
    const j = await r.json(), host = new URL(j.baseUrl).hostname;
    if (!j.baseUrl.startsWith('https://') || !(host === 'uploads.mangadex.org' || host.endsWith('.mangadex.network'))) throw Error('servidor');
    return { base: j.baseUrl, ...j.chapter };
  })();
  if (chapters.size > 250) chapters.clear();
  chapters.set('mangadex:' + chapter, { data, until: Date.now() + 600e3 });
  data.catch(() => chapters.delete('mangadex:' + chapter));
  return data;
}

const report = (url, success, cached, size, since) => fetch('https://api.mangadex.network/report', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, success, cached, bytes: size, duration: Date.now() - since }), signal: AbortSignal.timeout(3000),
}).catch(() => {});

// Extração de URLs das páginas para outras fontes externas
function getExternalPages(source, chapter) {
  const key = `${source}:${chapter}`;
  const hit = chapters.get(key);
  if (hit && hit.until > Date.now()) return hit.data;
  const clean = chapter.replace(/^\/+/, '').replace(/^chapters\//, '').replace(/^manga\//, '');
  const data = (async () => {
    let urls = [];
    if (source === 'mangapill') {
      const r = await fetch(`https://mangapill.com/chapters/${clean}`, { headers: { 'User-Agent': UA, 'Referer': 'https://mangapill.com/' }, signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw Error('mangapill');
      const html = await r.text();
      const re = /<img [^>]*data-src="([^"]+)"/g;
      let m; while ((m = re.exec(html)) !== null) if (m[1].startsWith('http')) urls.push(m[1]);
    } else if (source === 'weebcentral') {
      const r = await fetch(`https://weebcentral.com/chapters/${encodeURIComponent(clean)}/images?reading_style=long_strip`, { headers: { 'User-Agent': UA, 'Referer': 'https://weebcentral.com/', 'HX-Request': 'true' }, signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw Error('weebcentral');
      const html = await r.text();
      const re = /<img[^>]+src="([^"]+)"/g;
      let m; while ((m = re.exec(html)) !== null) if (m[1].startsWith('http') && !m[1].includes('.svg')) urls.push(m[1]);
    } else if (source === 'mangakatana') {
      const r = await fetch(`https://mangakatana.com/manga/${clean}`, { headers: { 'User-Agent': UA, 'Referer': 'https://mangakatana.com/' }, signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw Error('mangakatana');
      const html = await r.text();
      const m = html.match(/var\s+thzq\s*=\s*\[([^\]]+)\]/);
      if (m) urls = m[1].split(',').map(p => p.trim().replace(/^['"]|['"]$/g, '').trim()).filter(u => u.startsWith('http'));
    } else if (source === 'mangabuddy') {
      const r = await fetch(`https://mangabuddy.com/${clean}`, { headers: { 'User-Agent': UA, 'Referer': 'https://comizy.io/' }, signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw Error('mangabuddy');
      const html = await r.text();
      const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
      if (m) {
        const j = JSON.parse(m[1]);
        const p = j?.props?.pageProps?.initialChapter?.pages || [];
        urls = p.map(x => typeof x === 'string' ? x : x?.url).filter(u => u && u.startsWith('http'));
      }
    }
    if (!urls.length) throw Error('sem páginas');
    return urls;
  })();
  if (chapters.size > 250) chapters.clear();
  chapters.set(key, { data, until: Date.now() + 600e3 });
  data.catch(() => chapters.delete(key));
  return data;
}

export default {
  async fetch(req, env, ctx) {
    if (req.method !== 'GET') return refuse(405, 'Método inválido');
    const q = new URL(req.url).searchParams;
    const source = (q.get('src') || 'mangadex').toLowerCase();
    const chapter = q.get('c') || '';
    const until = q.get('e') || '';
    const n = Number(q.get('n'));
    const sig = q.get('s') || '';

    if (!SOURCES.includes(source) || !/^[a-zA-Z0-9_.\-\/]{1,160}$/.test(chapter) || !/^\d{10}$/.test(until) || !Number.isInteger(n) || n < 1) {
      return refuse(400, 'Pedido inválido');
    }
    if (+until < Date.now() / 1000) return refuse(403, 'Link vencido');

    // Validação de assinatura HMAC
    const okSig = (source === 'mangadex' && await signed(env.IMG_KEY, `${chapter}.${until}`, sig))
      || await signed(env.IMG_KEY, `${source}.${chapter}.${until}`, sig);
    if (!okSig) return refuse(403, 'Link inválido');

    // 1. Rota MangaDex
    if (source === 'mangadex') {
      try {
        const s = await dexServer(chapter), eco = q.get('eco') === '1', file = (eco ? s.dataSaver : s.data)[n - 1];
        if (!file) return refuse(404, 'Página inexistente');
        const url = `${s.base}/${eco ? 'data-saver' : 'data'}/${s.hash}/${file}`, since = Date.now(), volunteer = s.base.includes('.mangadex.network');
        let r;
        try { r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) }); } catch { /* falha */ }
        const type = r?.headers.get('content-type') || '', ok = !!r?.ok && type.startsWith('image/');
        if (volunteer) ctx.waitUntil(report(url, ok, (r?.headers.get('x-cache') || '').startsWith('HIT'), +(r?.headers.get('content-length') || 0), since));
        if (!ok) { chapters.delete('mangadex:' + chapter); return refuse(502, 'Página indisponível'); }
        return new Response(r.body, { headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=604800, immutable', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Timing-Allow-Origin': '*', ...(r.headers.get('content-length') && { 'Content-Length': r.headers.get('content-length') }) } });
      } catch { return refuse(502, 'MangaDex não respondeu'); }
    }

    // 2. Outras fontes externas
    try {
      const urls = await getExternalPages(source, chapter);
      const targetUrl = urls[n - 1];
      if (!targetUrl) return refuse(404, 'Página inexistente');

      const referer = REFERERS[source];
      const h = { 'User-Agent': UA, 'Accept': 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8,*/*;q=0.5' };
      if (referer) h['Referer'] = referer;

      let r;
      try { r = await fetch(targetUrl, { headers: h, signal: AbortSignal.timeout(15000) }); } catch {}
      if (!r?.ok && referer) {
        // Fallback sem referer
        try { r = await fetch(targetUrl, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) }); } catch {}
      }

      const rawType = r?.headers.get('content-type') || 'image/jpeg';
      const type = (rawType.startsWith('image/') || rawType === 'application/octet-stream') ? (rawType === 'application/octet-stream' ? 'image/jpeg' : rawType) : '';
      const ok = !!r?.ok && !!type;
      if (!ok) { chapters.delete(`${source}:${chapter}`); return refuse(502, 'Página indisponível'); }
      return new Response(r.body, { headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=604800, immutable', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Timing-Allow-Origin': '*', ...(r.headers.get('content-length') && { 'Content-Length': r.headers.get('content-length') }) } });
    } catch { return refuse(502, `${source} não respondeu`); }
  },
};
