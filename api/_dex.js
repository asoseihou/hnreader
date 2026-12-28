// MangaDex do site: mesmas regras de src-tauri/src/dex.rs.
const API = 'https://api.mangadex.org';
const UA = 'HNReader/1.0'; // o MangaDex recusa quem se passa por navegador
const LIMIT = 4300000; // a Vercel recusa respostas acima de 4,5 MB
const fail = (message, status = 502) => Object.assign(new Error(message), { status });
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const uuid = id => { if (!UUID.test(id)) throw fail('Identificador inválido', 400); };

const memory = new Map();
function cached(key, seconds, load) {
  const hit = memory.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  if (memory.size > 1500) memory.delete(memory.keys().next().value);
  const value = load();
  memory.set(key, { until: Date.now() + seconds * 1000, value });
  Promise.resolve(value).catch(() => memory.delete(key));
  return value;
}

async function api(path, query = []) {
  let r;
  try { r = await fetch(`${API}${path}?${new URLSearchParams(query)}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(9000) }); } catch { throw fail('Sem resposta do MangaDex.'); }
  if (r.status === 403 || r.status === 429) throw fail('O MangaDex pediu uma pausa. Tente em alguns minutos.');
  if (r.status === 404) throw fail('Não está mais disponível no MangaDex.');
  if (!r.ok) throw fail(`MangaDex indisponível (${r.status}).`);
  return r.json();
}

const RATING = [['contentRating[]', 'safe'], ['contentRating[]', 'suggestive']];
const titleOf = a => a?.title?.en || a?.title?.ja || Object.values(a?.title || {})[0] || 'Sem título';
function row(m) {
  const file = m.relationships?.find(r => r.type === 'cover_art')?.attributes?.fileName;
  return {
    id: m.id, sourceId: m.id, title: titleOf(m.attributes), cover: file ? `https://uploads.mangadex.org/covers/${m.id}/${file}.256.jpg` : '',
    source: 'mangadex', sourceName: 'MangaDex', coverProxy: `/capa?${new URLSearchParams({ source: 'mangadex', id: m.id })}`,
  };
}
const search = async q => (await api('/manga', [['title', q], ['limit', '25'], ['includes[]', 'cover_art'], ...RATING])).data.map(row);

const sheet = id => { uuid(id); return cached('m:' + id, 600, async () => (await api(`/manga/${id}`, [['includes[]', 'cover_art']])).data); };
async function detail(id) {
  const m = await sheet(id), d = m.attributes.description || {};
  return { ...row(m), description: d['pt-br'] || d.en || Object.values(d)[0] || '', status: m.attributes.status || '', year: m.attributes.year || '' };
}
const cover = async id => row(await sheet(id)).cover;

// Acha o mangá pelo id do MyAnimeList; sem ele, só aceita título exato e único.
const find = m => cached('mal:' + m.id, 86400, async () => {
  const names = [...new Set([m.title, m.title_en, m.title_ja].filter(Boolean))], fold = s => s.trim().toLowerCase();
  const wanted = new Set(names.map(fold)), exact = new Set();
  for (const name of names) {
    for (const x of (await api('/manga', [['title', name], ['limit', '30']])).data) {
      const a = x.attributes, mal = a.links?.mal;
      if (mal) { if (mal === String(m.id)) return x.id; continue; }
      if ([a.title, ...(a.altTitles || [])].flatMap(t => Object.values(t || {})).some(t => wanted.has(fold(t)))) exact.add(x.id);
    }
  }
  return exact.size === 1 ? [...exact][0] : null;
});

const languages = async id => [...new Set((await sheet(id)).attributes.availableTranslatedLanguages.filter(Boolean))].sort();

const SHOPS = [['raw', 'Edição original'], ['engtl', 'Edição em inglês'], ['bw', 'BookWalker'], ['ebj', 'eBookJapan'], ['amz', 'Amazon']];
async function official(id) {
  const links = (await sheet(id)).attributes.links || {};
  return SHOPS.filter(([k]) => links[k]).map(([k, name]) => ({ name, url: k === 'bw' ? `https://bookwalker.jp/${links[k]}` : links[k] })).filter(o => /^https?:\/\//.test(o.url));
}

const byNumber = list => list.sort((a, b) => (Number.isNaN(parseFloat(a.n)) ? Infinity : parseFloat(a.n)) - (Number.isNaN(parseFloat(b.n)) ? Infinity : parseFloat(b.n)) || 0);

// Um item por número: o legível ganha do que só existe no site da editora.
function readable(all, lang) {
  const out = [], seen = new Set(), shops = new Map();
  for (const c of all) {
    const a = c.attributes, n = a.chapter || null, title = a.title || '';
    if (a.externalUrl) {
      if (n && a.externalUrl.startsWith('https://') && !shops.has(n)) shops.set(n, { id: c.id, n, title, pages: 0, by: new URL(a.externalUrl).hostname.replace(/^www\./, ''), url: a.externalUrl, lang });
      continue;
    }
    if (a.isUnavailable || !a.pages || (n && seen.has(n))) continue;
    if (n) seen.add(n);
    out.push({ id: c.id, n, title, pages: a.pages, by: c.relationships.filter(x => x.type === 'scanlation_group' && x.attributes).map(x => x.attributes.name).join(' · '), lang });
  }
  return byNumber([...out, ...[...shops.values()].filter(c => !seen.has(c.n))]);
}

function chapters(id, lang) {
  uuid(id);
  if (!/^[a-z]{2}(-[a-z]{2,3})?$/.test(lang)) throw fail('Identificador inválido', 400);
  return cached(`f:${id}:${lang}`, 300, async () => {
    const all = [];
    for (let total = 1; all.length < total && all.length < 10000;) {
      const r = await api(`/manga/${id}/feed`, [['translatedLanguage[]', lang], ['order[volume]', 'asc'], ['order[chapter]', 'asc'], ['includes[]', 'scanlation_group'], ['includeFuturePublishAt', '0'], ['limit', '500'], ['offset', String(all.length)]]);
      if (!r.data?.length) break;
      total = r.total;
      all.push(...r.data);
    }
    return readable(all, lang);
  });
}

// Preenche os números que faltam em `main` (ou que só existem no site da editora) com os de `extra`.
function merge(main, extra) {
  const have = new Set(main.filter(c => !c.url).map(c => c.n)), listed = new Set(main.map(c => c.n));
  const add = extra.filter(c => c.n && !have.has(c.n)), legible = new Set(add.filter(c => !c.url).map(c => c.n));
  return byNumber([...main.filter(c => !(c.url && legible.has(c.n))), ...add.filter(c => !c.url || !listed.has(c.n))]);
}

// Primeiro idioma com capítulos: o pedido, português, inglês e depois os outros.
async function best(id, want, fill) {
  const langs = await languages(id);
  for (const lang of new Set([want, 'pt-br', 'en', ...langs].filter(l => langs.includes(l)))) {
    let list = await chapters(id, lang);
    if (!list.length) continue;
    if (fill && lang !== 'en' && langs.includes('en')) list = merge(list, await chapters(id, 'en').catch(() => []));
    const read = new Set(list.filter(c => !c.url).map(c => c.lang));
    const shown = [want, 'pt-br', 'en'].find(l => read.has(l)) || [...read].sort()[0] || lang;
    return { langs, lang: shown, chapters: list };
  }
  return { langs, lang: '', chapters: [] };
}

// Só o que as telas usam de uma ficha, como card() em dex.rs.
function card(m) {
  const a = m.attributes, all = [a.title, ...(a.altTitles || [])], pick = l => all.find(t => t?.[l])?.[l] || '';
  return {
    id: m.id, title: Object.values(a.title || {})[0] || 'Sem título', title_en: pick('en'), title_ja: pick('ja'), mal: a.links?.mal || null, raw: a.links?.raw || null,
    authors: m.relationships.filter(r => r.type === 'author').map(r => ({ id: r.id, name: r.attributes?.name })), tags: a.tags.map(t => t.attributes.name.en),
    langs: a.availableTranslatedLanguages, created: a.createdAt, year: a.year, status: a.status,
  };
}
async function cards(query) {
  const { data } = await api('/manga', [['limit', '100'], ['includes[]', 'author'], ['includes[]', 'cover_art'], ...RATING, ...query]);
  for (const m of data) cached('m:' + m.id, 21600, () => m); // a capa e a ficha não pedem de novo
  return data.map(card);
}

// Os títulos lidos e o que chegou ao MangaDex há pouco; quem escolhe as sugestões são as telas.
async function releases(refs) {
  refs = refs.filter(r => UUID.test(r)); // um id inválido no histórico não derruba os outros
  if (!refs.length) return { read: [], fresh: [] };
  const read = await cards(refs.slice(0, 60).map(r => ['ids[]', r]));
  const authors = [...new Set(read.flatMap(m => m.authors.map(a => a.id)))].slice(0, 60), since = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10) + 'T00:00:00';
  const lists = await Promise.all([
    authors.length ? cards([['createdAtSince', since], ['order[createdAt]', 'desc'], ...authors.map(a => ['authors[]', a])]) : [],
    ...[0, 100, 200].map(o => cached('novos:' + o, 21600, () => cards([['order[createdAt]', 'desc'], ['hasAvailableChapters', 'true'], ['offset', String(o)]])))]);
  return { read, fresh: [...new Map(lists.flat().map(m => [m.id, m])).values()] };
}

const canon = c => (c.n ? 'n:' + (Number.isNaN(Number(c.n)) ? c.n.toLowerCase() : Number(c.n)) : c.title.trim() ? 't:' + c.title.trim().toLowerCase().slice(0, 80) : `id:mangadex:${c.id}`);

// Capítulos de um título do catálogo, no formato de /api/chapters-all do app.
async function forCatalog(m, want, fill) {
  const ref = await find(m), none = { id: m.id, langs: [], lang: '', recommended: '', sources: [], chapters: [], official: [], errors: {} };
  if (!ref) return none;
  const [b, shops] = await Promise.all([best(ref, want, fill), official(ref)]);
  if (!b.chapters.length) return { ...none, langs: b.langs, official: shops };
  const tag = { source: 'mangadex', sourceName: 'MangaDex' }, seen = new Set();
  const list = b.chapters.map(c => ({ ...c, ...tag, canon: canon(c), others: [] })).filter(c => !seen.has(c.canon) && seen.add(c.canon));
  return { ...none, langs: b.langs, lang: b.lang, recommended: 'mangadex', official: shops, chapters: list, sources: [{ id: 'mangadex', name: 'MangaDex', ref, langs: b.langs, lang: b.lang, count: list.filter(c => !c.url).length, preferred: false }] };
}

const server = chapter => {
  uuid(chapter);
  return cached('s:' + chapter, 600, async () => {
    const r = await api(`/at-home/server/${chapter}`, [['forcePort443', 'true']]), host = new URL(r.baseUrl).hostname;
    if (!r.baseUrl.startsWith('https://') || !(host === 'uploads.mangadex.org' || host.endsWith('.mangadex.network'))) throw fail('Servidor de imagens desconhecido.');
    return { base: r.baseUrl, ...r.chapter };
  });
};
const pages = async chapter => (await server(chapter)).data.length;

// eco: a versão comprimida que o próprio MangaDex oferece, cerca de 9 vezes mais leve
async function image(chapter, n, eco) {
  const s = await server(chapter);
  if (!s.data[n - 1]) throw fail('Página inválida', 400);
  const get = async (folder, file) => {
    const url = `${s.base}/${folder}/${s.hash}/${file}`, t = Date.now();
    let body = Buffer.alloc(0), ok = false, hit = false, type = '';
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
      hit = (r.headers.get('x-cache') || '').startsWith('HIT');
      type = r.headers.get('content-type') || '';
      body = Buffer.from(await r.arrayBuffer());
      ok = r.ok && type.startsWith('image/');
    } catch { /* conta como falha */ }
    // o protocolo MangaDex@Home pede este retorno sobre os servidores voluntários
    if (s.base.includes('.mangadex.network')) await fetch('https://api.mangadex.network/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, success: ok, cached: hit, bytes: body.length, duration: Date.now() - t }), signal: AbortSignal.timeout(1500) }).catch(() => {});
    if (!ok) { memory.delete('s:' + chapter); throw fail('Página indisponível.'); }
    return { body, type };
  };
  if (eco) return get('data-saver', s.dataSaver[n - 1]);
  const full = await get('data', s.data[n - 1]);
  return full.body.length > LIMIT ? get('data-saver', s.dataSaver[n - 1]) : full;
}

module.exports = { UA, find, releases, search, detail, cover, chapters: async (id, lang) => (await best(id, lang, false)).chapters.filter(c => !c.url), forCatalog, pages, image, readable, merge };
