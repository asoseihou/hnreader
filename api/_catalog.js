// Catálogo do site: mesmas regras de src-tauri/src/catalog.rs e taste.rs, em memória.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const PAGE = 36;
const { cols, rows } = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, '_catalogo.json.gz'))));
const at = Object.fromEntries(cols.map((c, i) => [c, i]));
const byId = new Map(rows.map(r => [r[at.id], r]));
const full = r => Object.fromEntries(cols.map((c, i) => [c, r[i]]));
const LIST = ['id', 'title', 'title_en', 'title_ja', 'type', 'status', 'score', 'cover', 'year', 'members', 'genres'];
const brief = r => Object.fromEntries(LIST.map(c => [c, r[at[c]]]));
const tags = r => (r[at.genres] || '').split('|').filter(Boolean);
const names = [at.title, at.title_en, at.title_ja];
let low; // títulos em minúsculas, só quando a primeira busca precisar

const text = (r, c) => r[at[c]] || '';
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const members = (a, b) => (b[at.members] || 0) - (a[at.members] || 0);
const ascii = s => s.replace(/[A-Z]/g, c => c.toLowerCase()); // como o NOCASE do SQLite
const az = (c, fold = ascii) => (a, b) => cmp(fold(text(a, c) || text(a, 'title')), fold(text(b, c) || text(b, 'title')));
const ORDER = {
  score: (a, b) => (b[at.score] || 0) - (a[at.score] || 0) || members(a, b),
  az: az('title'), az_en: az('title_en'), az_ja: az('title_ja', s => s),
  new: (a, b) => (b[at.year] || 0) - (a[at.year] || 0) || members(a, b),
};

function typos(q, title) {
  let before = null, prev = Array.from({ length: q.length + 1 }, (_, i) => i), best = q.length, last = null;
  for (const c of title) {
    const row = [0];
    for (let i = 1; i <= q.length; i++) {
      row[i] = Math.min(prev[i - 1] + (q[i - 1] === c ? 0 : 1), prev[i] + 1, row[i - 1] + 1);
      if (i > 1 && before && last === q[i - 1] && q[i - 2] === c) row[i] = Math.min(row[i], before[i - 2] + 1);
    }
    best = Math.min(best, row[q.length]);
    before = prev; prev = row; last = c;
  }
  return best;
}

function similar(q) {
  q = [...q];
  if (q.length < 5 || q.length > 40) return [];
  let best = Math.min(Math.floor(q.length / 5), 3), out = [];
  rows.forEach((r, i) => {
    const d = Math.min(...low[i].map(t => (t ? typos(q, t) : Infinity)));
    if (d < best) { best = d; out = []; }
    if (d === best) out.push(r);
  });
  return out;
}

function search({ q = '', type = '', status = '', genres = [], order = '', page = 0 }) {
  q = q.trim().slice(0, 200).toLowerCase();
  let found = rows, near = false;
  const keep = list => list.filter(r => (!type || r[at.type] === type) && (!status || r[at.status] === status) && genres.every(g => tags(r).includes(g)));
  if (q) {
    low ??= rows.map(r => names.map(i => (r[i] || '').toLowerCase()));
    found = rows.filter((_, i) => low[i].some(t => t.includes(q)));
  }
  found = keep(found);
  if (!found.length && q) { found = keep(similar(q)); near = found.length > 0; }
  if (ORDER[order]) found = [...found].sort(ORDER[order]);
  page = Math.max(0, Math.min(page || 0, 100000));
  return { total: found.length, page, size: PAGE, rows: found.slice(page * PAGE, (page + 1) * PAGE).map(brief), ...(near && { similar: true }) };
}

function facets() {
  const count = list => { const n = new Map(); for (const v of list) if (v) n.set(v, (n.get(v) || 0) + 1); return [...n].sort((a, b) => b[1] - a[1]).map(x => x[0]); };
  return { types: count(rows.map(r => r[at.type])), statuses: count(rows.map(r => r[at.status])), genres: count(rows.flatMap(tags)).sort() };
}

const pool = n => rows.filter(r => r[at.cover] && r[at.genres]).slice(0, n);

function pairs() {
  const list = pool(300), out = [];
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  while (out.length < 6 && list.length > 1) {
    const a = list.pop(), x = new Set(tags(a));
    const like = r => { const y = tags(r), both = y.filter(g => x.has(g)).length; return both / (x.size + y.length - both); };
    let best = 0;
    for (let i = 1; i < Math.min(40, list.length); i++) if (like(list[i]) < like(list[best])) best = i;
    out.push([brief(a), brief(list.splice(best, 1)[0])]);
  }
  return out;
}

function recommend(picks, known = []) {
  if (!Array.isArray(picks) || !picks.length || picks.length > 20 || !picks.every(p => Array.isArray(p) && p.length === 2)) throw Object.assign(new Error('Escolha pelo menos um título'), { status: 400 });
  const all = pool(4000), freq = {}, want = {};
  for (const g of all.flatMap(tags)) freq[g] = (freq[g] || 0) + 1;
  for (const pair of picks) pair.forEach((id, i) => {
    for (const g of byId.has(+id) ? tags(byId.get(+id)) : []) if (freq[g]) want[g] = (want[g] || 0) + (i ? -0.5 : 1) * Math.log(all.length / freq[g]);
  });
  const skip = new Set([...picks.flat(), ...(Array.isArray(known) ? known : [])].map(Number));
  const authors = new Set([...skip].map(i => byId.get(i)).filter(Boolean).map(r => text(r, 'authors')));
  const value = r => { const t = tags(r); return t.reduce((s, g) => s + (want[g] || 0), 0) / Math.sqrt(t.length) * (r[at.score] || 6) / 10; };
  const out = [];
  for (const [, r] of all.filter(r => !skip.has(r[at.id])).map(r => [value(r), r]).sort((a, b) => b[0] - a[0])) {
    if (authors.has(text(r, 'authors'))) continue;
    authors.add(text(r, 'authors'));
    out.push({ ...brief(r), why: tags(r).filter(g => want[g] > 0).sort((a, b) => want[b] - want[a] || cmp(a, b)).slice(0, 3) });
    if (out.length === 3) break;
  }
  return out;
}

const one = id => { const r = byId.get(+id); return r && full(r); };
const many = ids => ids.slice(0, 500).map(i => byId.get(+i)).filter(Boolean).map(brief);

module.exports = { search, facets, pairs, recommend, one, many, typos };
