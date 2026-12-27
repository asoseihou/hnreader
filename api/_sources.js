const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const SOURCES = {
  mangadex: 'MangaDex',
  mangapill: 'MangaPill',
  weebcentral: 'WeebCentral',
  mangakatana: 'MangaKatana',
  mangabuddy: 'MangaBuddy',
};

const REFERERS = {
  mangapill: 'https://mangapill.com/',
  mangakatana: 'https://mangakatana.com/',
  mangabuddy: 'https://comizy.io/',
  weebcentral: 'https://weebcentral.com/',
};

// Caches simples em memória por instância Serverless
const searchCache = new Map();
const detailCache = new Map();
const chaptersCache = new Map();
const pagesCache = new Map();
const dexCoverCache = new Map();

function unescapeHtml(s) {
  if (!s) return '';
  return s.replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, '/')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

function numberText(s) {
  if (s == null) return '';
  const str = String(s).trim();
  if (!isNaN(str) && !isNaN(parseFloat(str))) {
    const f = parseFloat(str);
    return Number.isInteger(f) ? String(f) : String(f).replace(/\.?0+$/, '');
  }
  const m = str.match(/\d+(?:\.\d+)?/);
  return m ? m[0] : '';
}

function canonKey(row) {
  const n = numberText(row.n || row.title);
  if (n) return `n:${n}`;
  const t = (row.title || '').trim().toLowerCase().slice(0, 80);
  if (t) return `t:${t}`;
  return `id:${row.source}:${row.id}`;
}

async function fetchHtml(url, referer, extraHeaders = {}) {
  const h = {
    'User-Agent': UA,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9,pt-BR;q=0.8,pt;q=0.7',
    ...extraHeaders,
  };
  if (referer) h['Referer'] = referer;
  const res = await fetch(url, { headers: h, signal: AbortSignal.timeout(9000) });
  if (res.status === 404) throw Object.assign(new Error('Não encontrado na fonte'), { status: 404 });
  if (!res.ok) throw Object.assign(new Error(`Fonte retornou status ${res.status}`), { status: res.status });
  return res.text();
}

// =========================================================================
// 1. MangaDex
// =========================================================================
async function searchDex(q) {
  const res = await fetch(`https://api.mangadex.org/manga?title=${encodeURIComponent(q)}&limit=25&includes[]=cover_art&contentRating[]=safe&contentRating[]=suggestive`, {
    headers: { 'User-Agent': 'HNReader/1.0' },
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.data || []).map(it => {
    const title = it.attributes?.title?.en || it.attributes?.title?.ja || Object.values(it.attributes?.title || {})[0] || 'Sem título';
    const coverFile = it.relationships?.find(r => r.type === 'cover_art')?.attributes?.fileName;
    if (coverFile) {
      dexCoverCache.set(it.id, coverFile);
    }
    const cover = coverFile ? `https://uploads.mangadex.org/covers/${it.id}/${coverFile}.256.jpg` : '';
    return {
      id: it.id, sourceId: it.id, title, cover,
      source: 'mangadex', sourceName: 'MangaDex',
      coverProxy: `/capa?source=mangadex&id=${encodeURIComponent(it.id)}`
    };
  });
}

async function detailDex(id) {
  const res = await fetch(`https://api.mangadex.org/manga/${id}?includes[]=cover_art`, {
    headers: { 'User-Agent': 'HNReader/1.0' },
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) throw new Error('Mangá não encontrado no MangaDex');
  const d = await res.json();
  const m = d.data;
  const title = m.attributes?.title?.en || m.attributes?.title?.ja || Object.values(m.attributes?.title || {})[0] || id;
  const desc = m.attributes?.description?.en || m.attributes?.description?.pt || Object.values(m.attributes?.description || {})[0] || '';
  const coverFile = m.relationships?.find(r => r.type === 'cover_art')?.attributes?.fileName;
  if (coverFile) {
    dexCoverCache.set(id, coverFile);
  }
  const cover = coverFile ? `https://uploads.mangadex.org/covers/${id}/${coverFile}.256.jpg` : '';
  return {
    source: 'mangadex', sourceName: 'MangaDex',
    id, title, cover, description: desc,
    coverProxy: `/capa?source=mangadex&id=${encodeURIComponent(id)}`
  };
}

async function chaptersDex(id, lang = 'en') {
  const langParam = lang === 'pt-br' ? 'translatedLanguage[]=pt-br&translatedLanguage[]=pt' : 'translatedLanguage[]=en&translatedLanguage[]=pt-br';
  let res = await fetch(`https://api.mangadex.org/manga/${id}/feed?limit=100&order[chapter]=asc&${langParam}&contentRating[]=safe&contentRating[]=suggestive`, {
    headers: { 'User-Agent': 'HNReader/1.0' },
    signal: AbortSignal.timeout(9000),
  });
  let data = await res.json();
  let chs = data.data || [];
  // Se não achar no idioma, busca sem filtro de idioma
  if (!chs.length) {
    res = await fetch(`https://api.mangadex.org/manga/${id}/feed?limit=100&order[chapter]=asc&contentRating[]=safe&contentRating[]=suggestive`, {
      headers: { 'User-Agent': 'HNReader/1.0' },
      signal: AbortSignal.timeout(9000),
    });
    data = await res.json();
    chs = data.data || [];
  }
  const rows = chs.map(c => {
    const n = c.attributes?.chapter || '';
    const title = c.attributes?.title ? `Capítulo ${n}: ${c.attributes.title}` : `Capítulo ${n || 'Especial'}`;
    return {
      id: c.id,
      n: numberText(n || title),
      title,
      lang: c.attributes?.translatedLanguage || 'en',
      pages: c.attributes?.pages || 0,
      by: ''
    };
  });
  rows.sort((a, b) => (parseFloat(a.n) || 0) - (parseFloat(b.n) || 0));
  return rows;
}

async function pagesDex(chapterId) {
  const res = await fetch(`https://api.mangadex.org/at-home/server/${chapterId}`, {
    headers: { 'User-Agent': 'HNReader/1.0' },
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) throw new Error('Não foi possível obter páginas do capítulo no MangaDex');
  const d = await res.json();
  const hash = d.chapter?.hash;
  const files = d.chapter?.data || [];
  return files.map(f => `${d.baseUrl}/data/${hash}/${f}`);
}

async function coverDex(id) {
  let coverFile = dexCoverCache.get(id);
  if (!coverFile) {
    const d = await detailDex(id);
    coverFile = dexCoverCache.get(id);
  }
  if (!coverFile) return '';
  return `https://uploads.mangadex.org/covers/${id}/${coverFile}.256.jpg`;
}

// =========================================================================
// 2. MangaPill
// =========================================================================
async function searchPill(q) {
  const html = await fetchHtml(`https://mangapill.com/search?q=${encodeURIComponent(q)}`, REFERERS.mangapill);
  const re = /<a href="\/manga\/(\d+)(?:\/[^"]*)?"[^>]*>[\s\S]*?<img [^>]*data-src="([^"]+)"[\s\S]*?<div class="[^"]*font-black[^"]*">([^<]+)<\/div>/g;
  const rows = [];
  let m;
  while ((m = re.exec(html)) !== null) {
    const id = m[1], cover = m[2], title = unescapeHtml(m[3]);
    if (id && title) {
      rows.push({
        id, sourceId: id, title, cover,
        source: 'mangapill', sourceName: 'MangaPill',
        coverProxy: `/capa?source=mangapill&id=${encodeURIComponent(id)}`
      });
    }
  }
  return rows;
}

async function detailPill(id) {
  const clean = id.replace(/^\/+/, '').replace(/^manga\//, '');
  const html = await fetchHtml(`https://mangapill.com/manga/${encodeURIComponent(clean)}`, REFERERS.mangapill);
  const title = unescapeHtml(html.match(/<h1[^>]*>([^<]+)<\/h1>/)?.[1] || clean);
  const desc = unescapeHtml(html.match(/<meta name="description" content="([^"]+)">/)?.[1] || '');
  const cover = html.match(/<meta property="og:image" content="([^"]+)">/)?.[1] || '';
  return {
    source: 'mangapill', sourceName: 'MangaPill',
    id: clean, title, cover, description: desc,
    coverProxy: `/capa?source=mangapill&id=${encodeURIComponent(clean)}`
  };
}

async function chaptersPill(id) {
  const clean = id.replace(/^\/+/, '').replace(/^manga\//, '');
  const html = await fetchHtml(`https://mangapill.com/manga/${encodeURIComponent(clean)}`, REFERERS.mangapill);
  const re = /<a class="[^"]*" href="\/chapters\/([^"]+)"[^>]*>([^<]+)<\/a>/g;
  const rows = [];
  let m;
  while ((m = re.exec(html)) !== null) {
    const chId = m[1], title = unescapeHtml(m[2]);
    rows.push({
      id: chId, n: numberText(title), title, lang: 'en', pages: 0, by: ''
    });
  }
  rows.sort((a, b) => (parseFloat(a.n) || 0) - (parseFloat(b.n) || 0));
  return rows;
}

async function pagesPill(chapter) {
  const clean = chapter.replace(/^\/+/, '').replace(/^chapters\//, '');
  const html = await fetchHtml(`https://mangapill.com/chapters/${clean}`, REFERERS.mangapill);
  const re = /<img [^>]*data-src="([^"]+)"/g;
  const urls = [];
  let m;
  while ((m = re.exec(html)) !== null) {
    if (m[1].startsWith('http')) urls.push(m[1]);
  }
  return urls;
}

// =========================================================================
// 3. WeebCentral
// =========================================================================
async function searchWC(q) {
  const html = await fetchHtml(`https://weebcentral.com/search/data?text=${encodeURIComponent(q)}&limit=24&offset=0`, REFERERS.weebcentral);
  const re = /<a href="https:\/\/weebcentral\.com\/series\/([^/]+)\/([^"]*)"[^>]*>[\s\S]*?<img [^>]*src="([^"]+)"[^>]*alt="([^"]*)"/g;
  const rows = [];
  let m;
  while ((m = re.exec(html)) !== null) {
    const id = m[1], cover = m[3];
    let title = unescapeHtml(m[4]);
    if (title.endsWith(' cover')) title = title.slice(0, -6).trim();
    if (id && title) {
      rows.push({
        id, sourceId: id, title, cover,
        source: 'weebcentral', sourceName: 'WeebCentral',
        coverProxy: `/capa?source=weebcentral&id=${encodeURIComponent(id)}`
      });
    }
  }
  return rows;
}

async function detailWC(id) {
  const clean = id.replace(/^\/+/, '').replace(/^series\//, '');
  const html = await fetchHtml(`https://weebcentral.com/series/${encodeURIComponent(clean)}`, REFERERS.weebcentral);
  const title = unescapeHtml(html.match(/<title>([^|<]+)/)?.[1] || clean);
  const desc = unescapeHtml(html.match(/<meta name="description" content="([^"]+)">/)?.[1] || '');
  const cover = html.match(/<meta property="og:image" content="([^"]+)">/)?.[1] || '';
  return {
    source: 'weebcentral', sourceName: 'WeebCentral',
    id: clean, title, cover, description: desc,
    coverProxy: `/capa?source=weebcentral&id=${encodeURIComponent(clean)}`
  };
}

async function chaptersWC(id) {
  const clean = id.replace(/^\/+/, '').replace(/^series\//, '');
  const html = await fetchHtml(`https://weebcentral.com/series/${encodeURIComponent(clean)}/full-chapter-list`, REFERERS.weebcentral);
  const re = /href="[^"]*chapters\/([^"]+)"[\s\S]*?<span class="grow[^>]*>[\s\S]*?<span[^>]*>([^<]+)<\/span>/g;
  const rows = [];
  let m;
  while ((m = re.exec(html)) !== null) {
    const chId = m[1], title = unescapeHtml(m[2]);
    rows.push({
      id: chId, n: numberText(title), title, lang: 'en', pages: 0, by: ''
    });
  }
  rows.sort((a, b) => (parseFloat(a.n) || 0) - (parseFloat(b.n) || 0));
  return rows;
}

async function pagesWC(chapter) {
  const clean = chapter.replace(/^\/+/, '').replace(/^chapters\//, '');
  const html = await fetchHtml(`https://weebcentral.com/chapters/${encodeURIComponent(clean)}/images?reading_style=long_strip`, REFERERS.weebcentral, { 'HX-Request': 'true' });
  const re = /<img[^>]+src="([^"]+)"/g;
  const urls = [];
  let m;
  while ((m = re.exec(html)) !== null) {
    if (m[1].startsWith('http') && !m[1].includes('.svg')) urls.push(m[1]);
  }
  return urls;
}

// =========================================================================
// 4. MangaKatana
// =========================================================================
async function searchKatana(q) {
  const html = await fetchHtml(`https://mangakatana.com/?search=${encodeURIComponent(q)}&search_by=book_name`, REFERERS.mangakatana);
  const re = /<div class="item"[^>]*>[\s\S]*?<div class="wrap_img">\s*<a href="https:\/\/mangakatana\.com\/manga\/([^"]+)"[^>]*>[\s\S]*?<img src="([^"]+)"[\s\S]*?<h3 class="title">\s*<a[^>]*>([^<]+)<\/a>/g;
  const rows = [];
  let m;
  while ((m = re.exec(html)) !== null) {
    const id = m[1], cover = m[2], title = unescapeHtml(m[3]);
    if (id && title && !title.includes("'+") && !id.includes("'+")) {
      rows.push({
        id, sourceId: id, title, cover,
        source: 'mangakatana', sourceName: 'MangaKatana',
        coverProxy: `/capa?source=mangakatana&id=${encodeURIComponent(id)}`
      });
    }
  }
  return rows;
}

async function detailKatana(id) {
  const clean = id.replace(/^\/+/, '').replace(/^manga\//, '');
  const html = await fetchHtml(`https://mangakatana.com/manga/${clean}`, REFERERS.mangakatana);
  const title = unescapeHtml(html.match(/<h1 class="heading">([^<]+)<\/h1>/)?.[1] || clean);
  const desc = unescapeHtml(html.match(/<div class="summary[^"]*">([\s\S]*?)<\/div>/)?.[1] || '');
  const cover = html.match(/<div class="(?:wrap_img|cover|media)">[\s\S]*?<img[^>]+src="([^"]+)"/)?.[1] || '';
  return {
    source: 'mangakatana', sourceName: 'MangaKatana',
    id: clean, title, cover, description: desc,
    coverProxy: `/capa?source=mangakatana&id=${encodeURIComponent(clean)}`
  };
}

async function chaptersKatana(id) {
  const clean = id.replace(/^\/+/, '').replace(/^manga\//, '');
  const html = await fetchHtml(`https://mangakatana.com/manga/${clean}`, REFERERS.mangakatana);
  const re = /<div class="chapter"><a href="https:\/\/mangakatana\.com\/manga\/([^"]+)">([^<]+)<\/a><\/div>/g;
  const rows = [];
  let m;
  while ((m = re.exec(html)) !== null) {
    const chId = m[1], title = unescapeHtml(m[2]);
    rows.push({
      id: chId, n: numberText(title), title, lang: 'en', pages: 0, by: ''
    });
  }
  rows.sort((a, b) => (parseFloat(a.n) || 0) - (parseFloat(b.n) || 0));
  return rows;
}

async function pagesKatana(chapter) {
  const clean = chapter.replace(/^\/+/, '').replace(/^manga\//, '');
  const html = await fetchHtml(`https://mangakatana.com/manga/${clean}`, REFERERS.mangakatana);
  const m = html.match(/var\s+thzq\s*=\s*\[([^\]]+)\]/);
  if (!m) return [];
  return m[1].split(',')
    .map(p => p.trim().replace(/^['"]|['"]$/g, '').trim())
    .filter(u => u.startsWith('http'));
}

// =========================================================================
// 5. MangaBuddy
// =========================================================================
async function searchBuddy(q) {
  const html = await fetchHtml(`https://mangabuddy.com/search?q=${encodeURIComponent(q)}`, REFERERS.mangabuddy);
  const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) return [];
  const v = JSON.parse(m[1]);
  const items = v?.props?.pageProps?.ssrItems || [];
  return items.map(it => {
    const url = (it.url || '').replace(/^\/+/, '');
    const title = it.name || '';
    let cover = it.cover || '';
    if (cover.startsWith('//')) cover = 'https:' + cover;
    else if (cover.startsWith('/')) cover = 'https://mangabuddy.com' + cover;
    return {
      id: url, sourceId: url, title, cover,
      source: 'mangabuddy', sourceName: 'MangaBuddy',
      coverProxy: `/capa?source=mangabuddy&id=${encodeURIComponent(url)}`
    };
  }).filter(r => r.id && r.title);
}

async function detailBuddy(id) {
  const clean = id.replace(/^\/+/, '');
  const html = await fetchHtml(`https://mangabuddy.com/${clean}`, REFERERS.mangabuddy);
  const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) throw new Error('Não encontrado');
  const v = JSON.parse(m[1]);
  const manga = v?.props?.pageProps?.initialManga || {};
  let cover = manga.cover || '';
  if (cover.startsWith('//')) cover = 'https:' + cover;
  else if (cover.startsWith('/')) cover = 'https://mangabuddy.com' + cover;
  return {
    source: 'mangabuddy', sourceName: 'MangaBuddy',
    id: clean, title: manga.name || clean, cover,
    description: manga.summary || manga.description || '',
    coverProxy: `/capa?source=mangabuddy&id=${encodeURIComponent(clean)}`
  };
}

async function chaptersBuddy(id) {
  const clean = id.replace(/^\/+/, '');
  const html = await fetchHtml(`https://mangabuddy.com/${clean}`, REFERERS.mangabuddy);
  const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) return [];
  const v = JSON.parse(m[1]);
  const chapters = v?.props?.pageProps?.initialManga?.chapters || [];
  const rows = chapters.map(c => {
    const chUrl = (c.url || '').replace(/^\/+/, '');
    const title = c.name || '';
    return {
      id: chUrl,
      n: numberText(c.number != null ? c.number : title),
      title, lang: 'en', pages: 0, by: ''
    };
  }).filter(c => c.id);
  rows.sort((a, b) => (parseFloat(a.n) || 0) - (parseFloat(b.n) || 0));
  return rows;
}

async function pagesBuddy(chapter) {
  const clean = chapter.replace(/^\/+/, '');
  const html = await fetchHtml(`https://mangabuddy.com/${clean}`, REFERERS.mangabuddy);
  const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) return [];
  const v = JSON.parse(m[1]);
  const pages = v?.props?.pageProps?.initialChapter?.pages || [];
  return pages.map(p => typeof p === 'string' ? p : p?.url).filter(u => u && u.startsWith('http'));
}

// =========================================================================
// Roteador Unificado de Fontes
// =========================================================================
async function search(source, q) {
  const key = `${source}:search:${q.toLowerCase()}`;
  if (searchCache.has(key)) return searchCache.get(key);

  let rows = [];
  switch (source) {
    case 'mangadex': rows = await searchDex(q); break;
    case 'mangapill': rows = await searchPill(q); break;
    case 'weebcentral': rows = await searchWC(q); break;
    case 'mangakatana': rows = await searchKatana(q); break;
    case 'mangabuddy': rows = await searchBuddy(q); break;
    default: throw new Error(`Fonte não suportada: ${source}`);
  }
  searchCache.set(key, rows);
  return rows;
}

async function aggregateSearch(q) {
  const sources = ['mangadex', 'mangapill', 'weebcentral', 'mangakatana', 'mangabuddy'];
  const results = await Promise.allSettled(sources.map(s => search(s, q).then(rows => ({ source: s, rows }))));
  const rows = [];
  let ok = 0;
  for (const r of results) {
    if (r.status === 'fulfilled' && r.value.rows?.length) {
      ok++;
      for (const row of r.value.rows.slice(0, 20)) {
        rows.push(row);
      }
    }
  }
  if (ok === 0) throw new Error('Nenhum mangá encontrado nas fontes externas.');
  return { total: rows.length, page: 0, size: rows.length, rows };
}

async function detail(source, id) {
  const key = `${source}:detail:${id}`;
  if (detailCache.has(key)) return detailCache.get(key);
  let res;
  switch (source) {
    case 'mangadex': res = await detailDex(id); break;
    case 'mangapill': res = await detailPill(id); break;
    case 'weebcentral': res = await detailWC(id); break;
    case 'mangakatana': res = await detailKatana(id); break;
    case 'mangabuddy': res = await detailBuddy(id); break;
    default: throw new Error(`Fonte não suportada: ${source}`);
  }
  detailCache.set(key, res);
  return res;
}

async function chapters(source, id) {
  const key = `${source}:chapters:${id}`;
  if (chaptersCache.has(key)) return chaptersCache.get(key);
  let res;
  switch (source) {
    case 'mangadex': res = await chaptersDex(id); break;
    case 'mangapill': res = await chaptersPill(id); break;
    case 'weebcentral': res = await chaptersWC(id); break;
    case 'mangakatana': res = await chaptersKatana(id); break;
    case 'mangabuddy': res = await chaptersBuddy(id); break;
    default: throw new Error(`Fonte não suportada: ${source}`);
  }
  chaptersCache.set(key, res);
  return res;
}

async function pages(source, chapter) {
  const key = `${source}:pages:${chapter}`;
  if (pagesCache.has(key)) return pagesCache.get(key);
  let res;
  switch (source) {
    case 'mangadex': res = await pagesDex(chapter); break;
    case 'mangapill': res = await pagesPill(chapter); break;
    case 'weebcentral': res = await pagesWC(chapter); break;
    case 'mangakatana': res = await pagesKatana(chapter); break;
    case 'mangabuddy': res = await pagesBuddy(chapter); break;
    default: throw new Error(`Fonte não suportada: ${source}`);
  }
  pagesCache.set(key, res);
  return res;
}

async function chaptersAll(id, preferredSource, lang = 'en', fill = true) {
  const activeSources = ['mangadex', 'mangapill', 'weebcentral', 'mangakatana', 'mangabuddy'];
  const editions = [];
  const errors = {};

  await Promise.all(activeSources.map(async (s) => {
    try {
      const chs = await chapters(s, id).catch(() => null);
      if (chs && chs.length) {
        editions.push({ source: s, sourceName: SOURCES[s], reference: id, chapters: chs });
      }
    } catch (e) {
      errors[s] = e.message;
    }
  }));

  if (preferredSource) {
    const idx = editions.findIndex(e => e.source === preferredSource);
    if (idx > 0) {
      const [fav] = editions.splice(idx, 1);
      editions.unshift(fav);
    }
  }

  const chosen = new Map();
  for (const ed of editions) {
    for (const c of ed.chapters) {
      const key = canonKey(c);
      if (!chosen.has(key)) {
        chosen.set(key, {
          ...c,
          canon: key,
          source: ed.source,
          sourceName: ed.sourceName,
          others: [],
        });
      } else {
        const item = chosen.get(key);
        if (!item.others.some(o => o.source === ed.source && o.id === c.id)) {
          item.others.push({
            source: ed.source,
            sourceName: ed.sourceName,
            id: c.id,
            lang: c.lang || 'en',
            pages: c.pages || 0,
            by: c.by || '',
          });
        }
      }
    }
  }

  const combinedChapters = Array.from(chosen.values());
  combinedChapters.sort((a, b) => (parseFloat(a.n) || 0) - (parseFloat(b.n) || 0));

  return {
    id,
    langs: ['en', 'pt-br'],
    lang: 'en',
    recommended: editions[0]?.source || 'mangadex',
    sources: editions.map(e => ({
      id: e.source,
      name: e.sourceName,
      ref: e.reference,
      langs: ['en'],
      lang: 'en',
      count: e.chapters.length,
      preferred: e.source === preferredSource,
    })),
    chapters: combinedChapters,
    official: [],
    errors,
  };
}

module.exports = {
  SOURCES,
  REFERERS,
  search,
  aggregateSearch,
  detail,
  chapters,
  pages,
  chaptersAll,
  coverDex,
  unescapeHtml,
};
