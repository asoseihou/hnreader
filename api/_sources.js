const dex = require('./_dex');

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
// Em _dex.js, com as mesmas regras do app em Rust.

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
  const descMatch = html.match(/<div class="summary[^"]*">[\s\S]*?<p>([\s\S]*?)<\/p>/i);
  let desc = descMatch ? unescapeHtml(descMatch[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').trim()) : '';
  if (!desc) {
    const meta = html.match(/<meta property="og:description" content="([^"]+)">/i);
    if (meta) desc = unescapeHtml(meta[1].replace(/^Summary:\s*/i, '').trim());
  }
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
  const idxStart = html.indexOf('<div class="chapters">');
  const tableEnd = idxStart !== -1 ? html.indexOf('</table>', idxStart) : -1;
  const tableHtml = (idxStart !== -1 && tableEnd !== -1) ? html.slice(idxStart, tableEnd + 8) : html;

  const re = /<div class="chapter"><a href="https:\/\/mangakatana\.com\/manga\/([^"]+)">([^<]+)<\/a><\/div>/g;
  const rows = [];
  const seenIds = new Set();
  let m;
  while ((m = re.exec(tableHtml)) !== null) {
    const chId = m[1];
    if (!chId.startsWith(clean + '/') && chId !== clean) continue;
    if (seenIds.has(chId)) continue;
    seenIds.add(chId);

    const title = unescapeHtml(m[2]);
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
    case 'mangadex': rows = await dex.search(q); break;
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
  const bySource = [];
  let ok = 0;
  for (const r of results) {
    if (r.status === 'fulfilled' && r.value.rows?.length) {
      ok++;
      bySource.push(r.value.rows);
    }
  }
  if (ok === 0) throw new Error('Nenhum mangá encontrado nas fontes externas.');

  // Intercala os resultados das fontes (round-robin)
  const rows = [];
  const maxLen = Math.max(...bySource.map(list => list.length));
  for (let i = 0; i < maxLen; i++) {
    for (const list of bySource) {
      if (list[i]) rows.push(list[i]);
    }
  }

  // Prioriza títulos que batem exatamente ou começam pelo termo
  const term = q.trim().toLowerCase();
  rows.sort((a, b) => {
    const aTitle = (a.title || '').toLowerCase();
    const bTitle = (b.title || '').toLowerCase();
    const aExact = aTitle === term;
    const bExact = bTitle === term;
    if (aExact !== bExact) return aExact ? -1 : 1;
    const aStarts = aTitle.startsWith(term);
    const bStarts = bTitle.startsWith(term);
    if (aStarts !== bStarts) return aStarts ? -1 : 1;
    return 0;
  });

  return { total: rows.length, page: 0, size: rows.length, rows };
}

async function detail(source, id) {
  const key = `${source}:detail:${id}`;
  if (detailCache.has(key)) return detailCache.get(key);
  let res;
  switch (source) {
    case 'mangadex': res = await dex.detail(id); break;
    case 'mangapill': res = await detailPill(id); break;
    case 'weebcentral': res = await detailWC(id); break;
    case 'mangakatana': res = await detailKatana(id); break;
    case 'mangabuddy': res = await detailBuddy(id); break;
    default: throw new Error(`Fonte não suportada: ${source}`);
  }
  detailCache.set(key, res);
  return res;
}

async function chapters(source, id, lang = 'en') {
  if (source === 'mangadex') return dex.chapters(id, lang);
  const key = `${source}:chapters:${id}`;
  if (chaptersCache.has(key)) return chaptersCache.get(key);
  let res;
  switch (source) {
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
    case 'mangapill': res = await pagesPill(chapter); break;
    case 'weebcentral': res = await pagesWC(chapter); break;
    case 'mangakatana': res = await pagesKatana(chapter); break;
    case 'mangabuddy': res = await pagesBuddy(chapter); break;
    default: throw new Error(`Fonte não suportada: ${source}`);
  }
  pagesCache.set(key, res);
  return res;
}

module.exports = {
  SOURCES,
  REFERERS,
  search,
  aggregateSearch,
  detail,
  chapters,
  pages,
  unescapeHtml,
};
