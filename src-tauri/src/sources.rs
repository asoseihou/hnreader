//! Fontes externas de mangá com scraping direto e proxy de imagens.
use crate::{catalog, dex, store, util::*};
use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use regex::Regex;
use serde_json::{json, Map, Value};
use std::{
    collections::{HashMap, HashSet},
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};

const CACHE_LIMIT: usize = 256;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Source {
    MangaDex,
    MangaPill,
    MangaKatana,
    MangaFire,
    AsuraScans,
    MangaBuddy,
    WeebCentral,
    MangaDotNet,
    AtsuMoe,
}

const ALL: [Source; 9] = [
    Source::MangaDex,
    Source::MangaPill,
    Source::MangaKatana,
    Source::MangaFire,
    Source::AsuraScans,
    Source::MangaBuddy,
    Source::WeebCentral,
    Source::MangaDotNet,
    Source::AtsuMoe,
];

impl Source {
    pub fn parse(v: &str) -> R<Source> {
        match v.trim().to_ascii_lowercase().as_str() {
            "mangadex" => Ok(Source::MangaDex),
            "mangapill" => Ok(Source::MangaPill),
            "mangakatana" | "katana" => Ok(Source::MangaKatana),
            "mangafire" => Ok(Source::MangaFire),
            "asurascans" | "asura" => Ok(Source::AsuraScans),
            "mangabuddy" | "buddy" => Ok(Source::MangaBuddy),
            "weebcentral" => Ok(Source::WeebCentral),
            "mangadotnet" | "mangadot" => Ok(Source::MangaDotNet),
            "atsumoe" => Ok(Source::AtsuMoe),
            _ => Err(E::Missing("Fonte não encontrada".into())),
        }
    }

    pub fn id(self) -> &'static str {
        match self {
            Source::MangaDex => "mangadex",
            Source::MangaPill => "mangapill",
            Source::MangaKatana => "mangakatana",
            Source::MangaFire => "mangafire",
            Source::AsuraScans => "asurascans",
            Source::MangaBuddy => "mangabuddy",
            Source::WeebCentral => "weebcentral",
            Source::MangaDotNet => "mangadotnet",
            Source::AtsuMoe => "atsumoe",
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Source::MangaDex => "MangaDex",
            Source::MangaPill => "MangaPill",
            Source::MangaKatana => "MangaKatana",
            Source::MangaFire => "MangaFire",
            Source::AsuraScans => "Asura Scans",
            Source::MangaBuddy => "MangaBuddy",
            Source::WeebCentral => "WeebCentral",
            Source::MangaDotNet => "MangaDotNet",
            Source::AtsuMoe => "AtsuMoe",
        }
    }

    fn referer(self) -> Option<&'static str> {
        match self {
            Source::MangaDex => None,
            Source::MangaPill => Some("https://mangapill.com/"),
            Source::MangaKatana => Some("https://mangakatana.com/"),
            Source::MangaFire => Some("https://mangafire.to/"),
            Source::AsuraScans => Some("https://asuracomic.net/"),
            Source::MangaBuddy => Some("https://comizy.io/"),
            Source::WeebCentral => Some("https://weebcentral.com/"),
            Source::MangaDotNet => Some("https://mangadotnet.com/"),
            Source::AtsuMoe => Some("https://atsu.moe/"),
        }
    }
}

/// Mapa id -> nome exibido no seletor de fontes do frontend.
pub fn names() -> Value {
    let mut m = Map::new();
    for s in ALL {
        let label = if s == Source::MangaDex { crate::dex::NAME } else { s.name() };
        m.insert(s.id().into(), Value::String(label.into()));
    }
    Value::Object(m)
}

const QKEEP: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'.').remove(b'_').remove(b'~');

fn enc(v: &str) -> String {
    utf8_percent_encode(v, QKEEP).to_string()
}

fn unescape_html(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&quot;", "\"")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&#x27;", "'")
        .replace("&#x2F;", "/")
        .replace("&nbsp;", " ")
        .trim()
        .to_string()
}

/// Cliente HTTP para scraping web.
static SCRAPER_HTTP: LazyLock<ureq::Agent> = LazyLock::new(|| {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .max_redirects(3)
        .max_redirects_will_error(false)
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36")
        .timeout_connect(Some(Duration::from_secs(3)))
        .timeout_global(Some(Duration::from_secs(8)))
        .build()
        .into()
});

/// Imagens podem ser maiores; seguem redirecionamentos do CDN.
static IMG_HTTP: LazyLock<ureq::Agent> = LazyLock::new(|| {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .max_redirects(3)
        .max_redirects_will_error(false)
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36")
        .timeout_connect(Some(Duration::from_secs(4)))
        .timeout_global(Some(Duration::from_secs(15)))
        .build()
        .into()
});

fn fetch_html(url: &str, referer: Option<&str>, extra_headers: &[(&str, &str)]) -> R<String> {
    let mut req = SCRAPER_HTTP.get(url)
        .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8")
        .header("Accept-Language", "en-US,en;q=0.9,pt-BR;q=0.8,pt;q=0.7");
    if let Some(r) = referer {
        req = req.header("Referer", r);
    }
    for (k, v) in extra_headers {
        req = req.header(*k, *v);
    }
    let mut res = req.call().map_err(|e| E::Source(format!("Falha de conexão com a fonte: {e}")))?;
    let status = res.status().as_u16();
    if status == 404 {
        return Err(E::NotFound);
    }
    if status == 503 || status == 502 {
        return Err(E::Unavailable("Serviço da fonte temporariamente indisponível".into()));
    }
    if status != 200 {
        return Err(E::Source(format!("A fonte respondeu com status {status}.")));
    }
    let body = res.body_mut().with_config().limit(8_000_000).read_to_vec()
        .map_err(|_| E::Source("Resposta da fonte grande demais ou truncada.".into()))?;
    Ok(String::from_utf8_lossy(&body).into_owned())
}

struct Cache {
    ttl: Duration,
    data: LazyLock<Mutex<HashMap<String, (Instant, Value)>>>,
}
impl Cache {
    const fn new(secs: u64) -> Self {
        Cache { ttl: Duration::from_secs(secs), data: LazyLock::new(Default::default) }
    }
    fn get(&self, key: &str) -> Option<Value> {
        let mut data = self.data.lock().unwrap_or_else(|e| e.into_inner());
        match data.get(key) {
            Some((until, v)) if *until > Instant::now() => Some(v.clone()),
            Some(_) => {
                data.remove(key);
                None
            }
            None => None,
        }
    }
    fn put(&self, key: String, v: Value) {
        let mut data = self.data.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        data.retain(|_, (until, _)| *until > now);
        if data.len() >= CACHE_LIMIT && !data.contains_key(&key) {
            if let Some(old) = data.iter().min_by_key(|(_, (until, _))| *until).map(|(k, _)| k.clone()) {
                data.remove(&old);
            }
        }
        data.insert(key, (now + self.ttl, v));
    }
    fn remove(&self, key: &str) {
        self.data.lock().unwrap_or_else(|e| e.into_inner()).remove(key);
    }
}

static SEARCH_CACHE: Cache = Cache::new(300);
static CHAPTER_CACHE: Cache = Cache::new(300);
static PAGES_CACHE: Cache = Cache::new(3600);
static DETAIL_CACHE: Cache = Cache::new(300);
static COVER_CACHE: Cache = Cache::new(3600);

fn rows_from_value(v: &Value) -> Vec<Row> {
    v.as_array().map(|a| a.iter().filter_map(|x| x.as_object().cloned()).collect()).unwrap_or_default()
}

fn number_text(v: &Value) -> String {
    match v {
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                i.to_string()
            } else if let Some(f) = n.as_f64() {
                fmt_f(f)
            } else {
                n.to_string()
            }
        }
        Value::String(s) => {
            let t = s.trim();
            if t.is_empty() {
                return String::new();
            }
            if let Ok(f) = t.parse::<f64>() {
                return fmt_f(f);
            }
            let mut num = String::new();
            for ch in t.chars() {
                if ch.is_ascii_digit() {
                    num.push(ch);
                } else if ch == '.' && !num.is_empty() && !num.ends_with('.') {
                    num.push('.');
                } else if !num.is_empty() {
                    break;
                }
            }
            num.trim_end_matches('.').to_string()
        }
        _ => String::new(),
    }
}

fn fmt_f(f: f64) -> String {
    if !f.is_finite() {
        return String::new();
    }
    if f.fract() == 0.0 {
        format!("{}", f as i64)
    } else {
        let s = format!("{f}");
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}

fn chapter_order(r: &Row) -> f64 {
    str(r, "n").parse::<f64>().unwrap_or(f64::INFINITY)
}

fn chapter_order_fixed(mut rows: Vec<Row>) -> Vec<Row> {
    rows.sort_by(|a, b| chapter_order(a).total_cmp(&chapter_order(b)));
    rows
}

fn collect_titles(v: &Value, out: &mut Vec<String>) {
    match v {
        Value::String(s) => {
            let t = s.trim();
            if !t.is_empty() {
                out.push(t.to_lowercase());
            }
        }
        Value::Array(a) => a.iter().for_each(|x| collect_titles(x, out)),
        Value::Object(o) => o.values().filter(|x| x.is_string()).for_each(|x| collect_titles(x, out)),
        _ => {}
    }
}

fn title_matches(it: &Value, wanted: &str) -> bool {
    let w = wanted.trim().to_lowercase();
    let mut titles = Vec::new();
    for k in ["title", "name", "title_en", "altTitle", "alt_title", "originalTitle", "altTitles", "alternativeTitles"] {
        if let Some(v) = it.get(k) {
            collect_titles(v, &mut titles);
        }
    }
    titles.iter().any(|t| *t == w || t.contains(&w) || w.contains(t.as_str()))
}

// =========================================================================
// EXTRATORES DE FONTES EXTERNAS (SCRAPERS DIRETOS PELA INTERNET)
// =========================================================================

// --- 1. MangaPill ---
fn scrape_search_pill(q: &str) -> R<Vec<Row>> {
    let url = format!("https://mangapill.com/search?q={}", enc(q));
    let html = fetch_html(&url, Source::MangaPill.referer(), &[])?;
    static RE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"<a href="/manga/(\d+)(?:/[^"]*)?"[^>]*>[\s\S]*?<img [^>]*data-src="([^"]+)"[\s\S]*?<div class="[^"]*font-black[^"]*">([^<]+)</div>"#).unwrap()
    });
    let mut rows = Vec::new();
    for cap in RE.captures_iter(&html) {
        let id = cap.get(1).map(|m| m.as_str()).unwrap_or_default();
        let cover = cap.get(2).map(|m| m.as_str()).unwrap_or_default();
        let title = cap.get(3).map(|m| unescape_html(m.as_str())).unwrap_or_default();
        if id.is_empty() || title.is_empty() {
            continue;
        }
        let mut r = Row::new();
        r.insert("id".into(), Value::String(id.into()));
        r.insert("sourceId".into(), Value::String(id.into()));
        r.insert("title".into(), Value::String(title));
        r.insert("cover".into(), Value::String(cover.into()));
        r.insert("source".into(), Value::String(Source::MangaPill.id().into()));
        r.insert("sourceName".into(), Value::String(Source::MangaPill.name().into()));
        r.insert("coverProxy".into(), Value::String(format!("/capa?source={}&id={}", enc(Source::MangaPill.id()), enc(id))));
        rows.push(r);
    }
    Ok(rows)
}

fn scrape_detail_pill(id: &str) -> R<Row> {
    let clean = id.trim().trim_start_matches("/manga/").trim_start_matches('/');
    let url = format!("https://mangapill.com/manga/{}", enc(clean));
    let html = fetch_html(&url, Source::MangaPill.referer(), &[])?;
    static RE_TITLE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"<h1[^>]*>([^<]+)</h1>"#).unwrap());
    static RE_DESC: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"<meta name="description" content="([^"]+)">"#).unwrap());
    static RE_COVER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"<meta property="og:image" content="([^"]+)">"#).unwrap());
    let title = RE_TITLE.captures(&html).and_then(|c| c.get(1)).map(|m| unescape_html(m.as_str())).unwrap_or_else(|| clean.into());
    let desc = RE_DESC.captures(&html).and_then(|c| c.get(1)).map(|m| unescape_html(m.as_str())).unwrap_or_default();
    let cover = RE_COVER.captures(&html).and_then(|c| c.get(1)).map(|m| m.as_str().to_string()).unwrap_or_default();
    let mut r = Row::new();
    r.insert("source".into(), Value::String(Source::MangaPill.id().into()));
    r.insert("sourceName".into(), Value::String(Source::MangaPill.name().into()));
    r.insert("id".into(), Value::String(clean.into()));
    r.insert("title".into(), Value::String(title));
    r.insert("cover".into(), Value::String(cover));
    r.insert("description".into(), Value::String(desc));
    r.insert("coverProxy".into(), Value::String(format!("/capa?source={}&id={}", enc(Source::MangaPill.id()), enc(clean))));
    Ok(r)
}

fn scrape_chapters_pill(id: &str) -> R<Vec<Row>> {
    let clean = id.trim().trim_start_matches("/manga/").trim_start_matches('/');
    let url = format!("https://mangapill.com/manga/{}", enc(clean));
    let html = fetch_html(&url, Source::MangaPill.referer(), &[])?;
    static RE_CH: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"<a class="[^"]*" href="/chapters/([^"]+)"[^>]*>([^<]+)</a>"#).unwrap()
    });
    let mut rows = Vec::new();
    for cap in RE_CH.captures_iter(&html) {
        let ch_id = cap.get(1).map(|m| m.as_str()).unwrap_or_default();
        let title = cap.get(2).map(|m| unescape_html(m.as_str())).unwrap_or_default();
        let n = number_text(&Value::String(title.clone()));
        let mut r = Row::new();
        r.insert("id".into(), Value::String(ch_id.into()));
        r.insert("n".into(), Value::String(n));
        r.insert("title".into(), Value::String(title));
        r.insert("lang".into(), Value::String("en".into()));
        r.insert("pages".into(), json!(0));
        r.insert("by".into(), Value::String(String::new()));
        rows.push(r);
    }
    if rows.is_empty() {
        return Err(E::Source("Nenhum capítulo encontrado no MangaPill.".into()));
    }
    Ok(chapter_order_fixed(rows))
}

fn scrape_pages_pill(chapter: &str) -> R<Vec<String>> {
    let clean = chapter.trim().trim_start_matches("/chapters/").trim_start_matches('/');
    let url = format!("https://mangapill.com/chapters/{}", clean);
    let html = fetch_html(&url, Source::MangaPill.referer(), &[])?;
    static RE_IMG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"<img [^>]*data-src="([^"]+)""#).unwrap());
    let mut urls = Vec::new();
    for cap in RE_IMG.captures_iter(&html) {
        if let Some(m) = cap.get(1) {
            let u = m.as_str().trim();
            if u.starts_with("http") {
                urls.push(u.to_string());
            }
        }
    }
    if urls.is_empty() {
        return Err(E::Source("Nenhuma página encontrada para este capítulo no MangaPill.".into()));
    }
    Ok(urls)
}

// --- 2. WeebCentral ---
fn scrape_search_wc(q: &str) -> R<Vec<Row>> {
    let url = format!("https://weebcentral.com/search/data?text={}&limit=24&offset=0", enc(q));
    let html = fetch_html(&url, Source::WeebCentral.referer(), &[])?;
    static RE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"<a href="https://weebcentral\.com/series/([^/]+)/([^"]*)"[^>]*>[\s\S]*?<img [^>]*src="([^"]+)"[^>]*alt="([^"]*)""#).unwrap()
    });
    let mut rows = Vec::new();
    for cap in RE.captures_iter(&html) {
        let id = cap.get(1).map(|m| m.as_str()).unwrap_or_default();
        let cover = cap.get(3).map(|m| m.as_str()).unwrap_or_default();
        let mut title = cap.get(4).map(|m| unescape_html(m.as_str())).unwrap_or_default();
        if let Some(stripped) = title.strip_suffix(" cover") {
            title = stripped.trim().to_string();
        }
        if id.is_empty() || title.is_empty() {
            continue;
        }
        let mut r = Row::new();
        r.insert("id".into(), Value::String(id.into()));
        r.insert("sourceId".into(), Value::String(id.into()));
        r.insert("title".into(), Value::String(title));
        r.insert("cover".into(), Value::String(cover.into()));
        r.insert("source".into(), Value::String(Source::WeebCentral.id().into()));
        r.insert("sourceName".into(), Value::String(Source::WeebCentral.name().into()));
        r.insert("coverProxy".into(), Value::String(format!("/capa?source={}&id={}", enc(Source::WeebCentral.id()), enc(id))));
        rows.push(r);
    }
    Ok(rows)
}

fn scrape_detail_wc(id: &str) -> R<Row> {
    let clean = id.trim().trim_start_matches("/series/").trim_start_matches('/');
    let url = format!("https://weebcentral.com/series/{}", enc(clean));
    let html = fetch_html(&url, Source::WeebCentral.referer(), &[])?;
    static RE_TITLE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"<title>([^|<]+)"#).unwrap());
    static RE_DESC: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"<meta name="description" content="([^"]+)">"#).unwrap());
    static RE_COVER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"<meta property="og:image" content="([^"]+)">"#).unwrap());
    let title = RE_TITLE.captures(&html).and_then(|c| c.get(1)).map(|m| unescape_html(m.as_str())).unwrap_or_else(|| clean.into());
    let desc = RE_DESC.captures(&html).and_then(|c| c.get(1)).map(|m| unescape_html(m.as_str())).unwrap_or_default();
    let cover = RE_COVER.captures(&html).and_then(|c| c.get(1)).map(|m| m.as_str().to_string()).unwrap_or_default();
    let mut r = Row::new();
    r.insert("source".into(), Value::String(Source::WeebCentral.id().into()));
    r.insert("sourceName".into(), Value::String(Source::WeebCentral.name().into()));
    r.insert("id".into(), Value::String(clean.into()));
    r.insert("title".into(), Value::String(title));
    r.insert("cover".into(), Value::String(cover));
    r.insert("description".into(), Value::String(desc));
    r.insert("coverProxy".into(), Value::String(format!("/capa?source={}&id={}", enc(Source::WeebCentral.id()), enc(clean))));
    Ok(r)
}

fn scrape_chapters_wc(id: &str) -> R<Vec<Row>> {
    let clean = id.trim().trim_start_matches("/series/").trim_start_matches('/');
    let url = format!("https://weebcentral.com/series/{}/full-chapter-list", enc(clean));
    let html = fetch_html(&url, Source::WeebCentral.referer(), &[])?;
    static RE_CH: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"href="[^"]*chapters/([^"]+)"[\s\S]*?<span class="grow[^>]*>[\s\S]*?<span[^>]*>([^<]+)</span>"#).unwrap()
    });
    let mut rows = Vec::new();
    for cap in RE_CH.captures_iter(&html) {
        let ch_id = cap.get(1).map(|m| m.as_str()).unwrap_or_default();
        let title = cap.get(2).map(|m| unescape_html(m.as_str())).unwrap_or_default();
        let n = number_text(&Value::String(title.clone()));
        let mut r = Row::new();
        r.insert("id".into(), Value::String(ch_id.into()));
        r.insert("n".into(), Value::String(n));
        r.insert("title".into(), Value::String(title));
        r.insert("lang".into(), Value::String("en".into()));
        r.insert("pages".into(), json!(0));
        r.insert("by".into(), Value::String(String::new()));
        rows.push(r);
    }
    if rows.is_empty() {
        return Err(E::Source("Nenhum capítulo encontrado no WeebCentral.".into()));
    }
    Ok(chapter_order_fixed(rows))
}

fn scrape_pages_wc(chapter: &str) -> R<Vec<String>> {
    let clean = chapter.trim().trim_start_matches("/chapters/").trim_start_matches('/');
    let url = format!("https://weebcentral.com/chapters/{}/images?reading_style=long_strip", enc(clean));
    let html = fetch_html(&url, Source::WeebCentral.referer(), &[("HX-Request", "true")])?;
    static RE_IMG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"<img[^>]+src="([^"]+)""#).unwrap());
    let mut urls = Vec::new();
    for cap in RE_IMG.captures_iter(&html) {
        if let Some(m) = cap.get(1) {
            let u = m.as_str().trim();
            if u.starts_with("http") && !u.contains(".svg") {
                urls.push(u.to_string());
            }
        }
    }
    if urls.is_empty() {
        return Err(E::Source("Nenhuma página encontrada para este capítulo no WeebCentral.".into()));
    }
    Ok(urls)
}

// --- 3. MangaKatana ---
fn scrape_search_katana(q: &str) -> R<Vec<Row>> {
    let url = format!("https://mangakatana.com/?search={}&search_by=book_name", enc(q));
    let html = fetch_html(&url, Source::MangaKatana.referer(), &[])?;
    static RE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"<div class="item"[^>]*>[\s\S]*?<div class="wrap_img">\s*<a href="https://mangakatana\.com/manga/([^"]+)"[^>]*>[\s\S]*?<img src="([^"]+)"[\s\S]*?<h3 class="title">\s*<a[^>]*>([^<]+)</a>"#).unwrap()
    });
    let mut rows = Vec::new();
    for cap in RE.captures_iter(&html) {
        let id = cap.get(1).map(|m| m.as_str()).unwrap_or_default();
        let cover = cap.get(2).map(|m| m.as_str()).unwrap_or_default();
        let title = cap.get(3).map(|m| unescape_html(m.as_str())).unwrap_or_default();
        if id.is_empty() || title.is_empty() || title.contains("'+") || id.contains("'+") {
            continue;
        }
        let mut r = Row::new();
        r.insert("id".into(), Value::String(id.into()));
        r.insert("sourceId".into(), Value::String(id.into()));
        r.insert("title".into(), Value::String(title));
        r.insert("cover".into(), Value::String(cover.into()));
        r.insert("source".into(), Value::String(Source::MangaKatana.id().into()));
        r.insert("sourceName".into(), Value::String(Source::MangaKatana.name().into()));
        r.insert("coverProxy".into(), Value::String(format!("/capa?source={}&id={}", enc(Source::MangaKatana.id()), enc(id))));
        rows.push(r);
    }
    Ok(rows)
}

fn scrape_detail_katana(id: &str) -> R<Row> {
    let clean = id.trim().trim_start_matches("/manga/").trim_start_matches('/');
    let url = format!("https://mangakatana.com/manga/{}", clean);
    let html = fetch_html(&url, Source::MangaKatana.referer(), &[])?;
    static RE_TITLE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"<h1 class="heading">([^<]+)</h1>"#).unwrap());
    static RE_DESC: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?i)<div class="summary[^"]*">[\s\S]*?<p>([\s\S]*?)</p>"#).unwrap());
    static RE_META_DESC: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?i)<meta property="og:description" content="([^"]+)">"#).unwrap());
    static RE_COVER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"<div class="media">[\s\S]*?<img src="([^"]+)""#).unwrap());
    let title = RE_TITLE.captures(&html).and_then(|c| c.get(1)).map(|m| unescape_html(m.as_str())).unwrap_or_else(|| clean.into());
    let mut desc = RE_DESC.captures(&html)
        .and_then(|c| c.get(1))
        .map(|m| unescape_html(&m.as_str().replace("<br>", "\n").replace("<br/>", "\n").replace("<br />", "\n")))
        .unwrap_or_default();
    if desc.is_empty() {
        desc = RE_META_DESC.captures(&html)
            .and_then(|c| c.get(1))
            .map(|m| unescape_html(m.as_str().trim_start_matches("Summary:").trim()))
            .unwrap_or_default();
    }
    let cover = RE_COVER.captures(&html).and_then(|c| c.get(1)).map(|m| m.as_str().to_string()).unwrap_or_default();
    let mut r = Row::new();
    r.insert("source".into(), Value::String(Source::MangaKatana.id().into()));
    r.insert("sourceName".into(), Value::String(Source::MangaKatana.name().into()));
    r.insert("id".into(), Value::String(clean.into()));
    r.insert("title".into(), Value::String(title));
    r.insert("cover".into(), Value::String(cover));
    r.insert("description".into(), Value::String(desc));
    r.insert("coverProxy".into(), Value::String(format!("/capa?source={}&id={}", enc(Source::MangaKatana.id()), enc(clean))));
    Ok(r)
}

fn scrape_chapters_katana(id: &str) -> R<Vec<Row>> {
    let clean = id.trim().trim_start_matches("/manga/").trim_start_matches('/');
    let url = format!("https://mangakatana.com/manga/{}", clean);
    let html = fetch_html(&url, Source::MangaKatana.referer(), &[])?;
    let table_html = if let Some(idx_start) = html.find("<div class=\"chapters\">") {
        if let Some(table_end) = html[idx_start..].find("</table>") {
            &html[idx_start..idx_start + table_end + 8]
        } else {
            &html[..]
        }
    } else {
        &html[..]
    };
    static RE_CH: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"<div class="chapter"><a href="https://mangakatana\.com/manga/([^"]+)">([^<]+)</a></div>"#).unwrap()
    });
    let mut rows = Vec::new();
    let mut seen = HashSet::new();
    for cap in RE_CH.captures_iter(table_html) {
        let ch_id = cap.get(1).map(|m| m.as_str()).unwrap_or_default();
        if (!ch_id.starts_with(clean) && !ch_id.starts_with(&format!("{clean}/"))) || !seen.insert(ch_id.to_string()) {
            continue;
        }
        let title = cap.get(2).map(|m| unescape_html(m.as_str())).unwrap_or_default();
        let n = number_text(&Value::String(title.clone()));
        let mut r = Row::new();
        r.insert("id".into(), Value::String(ch_id.into()));
        r.insert("n".into(), Value::String(n));
        r.insert("title".into(), Value::String(title));
        r.insert("lang".into(), Value::String("en".into()));
        r.insert("pages".into(), json!(0));
        r.insert("by".into(), Value::String(String::new()));
        rows.push(r);
    }
    if rows.is_empty() {
        return Err(E::Source("Nenhum capítulo encontrado no MangaKatana.".into()));
    }
    Ok(chapter_order_fixed(rows))
}

fn scrape_pages_katana(chapter: &str) -> R<Vec<String>> {
    let clean = chapter.trim().trim_start_matches("/manga/").trim_start_matches('/');
    let url = format!("https://mangakatana.com/manga/{}", clean);
    let html = fetch_html(&url, Source::MangaKatana.referer(), &[])?;
    static RE_THZQ: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"var\s+thzq\s*=\s*\[([^\]]+)\]"#).unwrap());
    let Some(cap) = RE_THZQ.captures(&html) else {
        return Err(E::Source("Páginas não encontradas no MangaKatana.".into()));
    };
    let raw = cap.get(1).map(|m| m.as_str()).unwrap_or_default();
    let mut urls = Vec::new();
    for p in raw.split(',') {
        let t = p.trim().trim_matches('\'').trim_matches('"').trim();
        if t.starts_with("http") {
            urls.push(t.to_string());
        }
    }
    if urls.is_empty() {
        return Err(E::Source("Nenhuma imagem válida no capítulo do MangaKatana.".into()));
    }
    Ok(urls)
}

// --- 4. MangaBuddy ---
fn scrape_search_buddy(q: &str) -> R<Vec<Row>> {
    let url = format!("https://mangabuddy.com/search?q={}", enc(q));
    let html = fetch_html(&url, Source::MangaBuddy.referer(), &[])?;
    static RE_NEXT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"<script id="__NEXT_DATA__" type="application/json">([\s\S]*?)</script>"#).unwrap()
    });
    let Some(cap) = RE_NEXT.captures(&html) else {
        return Err(E::Source("Estrutura não encontrada no MangaBuddy.".into()));
    };
    let json_text = cap.get(1).map(|m| m.as_str()).unwrap_or_default();
    let v: Value = serde_json::from_str(json_text).map_err(|_| E::Source("JSON inválido no MangaBuddy".into()))?;
    let items = v.pointer("/props/pageProps/ssrItems").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut rows = Vec::new();
    for it in items {
        let url = it.get("url").and_then(Value::as_str).unwrap_or_default().trim_start_matches('/');
        let title = it.get("name").and_then(Value::as_str).unwrap_or_default();
        let cover = it.get("cover").and_then(Value::as_str).unwrap_or_default();
        if url.is_empty() || title.is_empty() {
            continue;
        }
        let cover_full = if cover.starts_with("//") {
            format!("https:{cover}")
        } else if cover.starts_with('/') {
            format!("https://mangabuddy.com{cover}")
        } else {
            cover.to_string()
        };
        let mut r = Row::new();
        r.insert("id".into(), Value::String(url.into()));
        r.insert("sourceId".into(), Value::String(url.into()));
        r.insert("title".into(), Value::String(title.into()));
        r.insert("cover".into(), Value::String(cover_full));
        r.insert("source".into(), Value::String(Source::MangaBuddy.id().into()));
        r.insert("sourceName".into(), Value::String(Source::MangaBuddy.name().into()));
        r.insert("coverProxy".into(), Value::String(format!("/capa?source={}&id={}", enc(Source::MangaBuddy.id()), enc(url))));
        rows.push(r);
    }
    Ok(rows)
}

fn scrape_detail_buddy(id: &str) -> R<Row> {
    let clean = id.trim().trim_start_matches('/');
    let url = format!("https://mangabuddy.com/{}", clean);
    let html = fetch_html(&url, Source::MangaBuddy.referer(), &[])?;
    static RE_NEXT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"<script id="__NEXT_DATA__" type="application/json">([\s\S]*?)</script>"#).unwrap()
    });
    let Some(cap) = RE_NEXT.captures(&html) else {
        return Err(E::Source("Estrutura não encontrada no MangaBuddy.".into()));
    };
    let json_text = cap.get(1).map(|m| m.as_str()).unwrap_or_default();
    let v: Value = serde_json::from_str(json_text).map_err(|_| E::Source("JSON inválido no MangaBuddy".into()))?;
    let manga = v.pointer("/props/pageProps/initialManga").filter(|x| x.is_object()).ok_or_else(|| E::NotFound)?;
    let title = manga.get("name").and_then(Value::as_str).unwrap_or(clean);
    let desc = manga.get("summary").or_else(|| manga.get("description")).and_then(Value::as_str).unwrap_or_default();
    let cover = manga.get("cover").and_then(Value::as_str).unwrap_or_default();
    let cover_full = if cover.starts_with("//") {
        format!("https:{cover}")
    } else if cover.starts_with('/') {
        format!("https://mangabuddy.com{cover}")
    } else {
        cover.to_string()
    };
    let mut r = Row::new();
    r.insert("source".into(), Value::String(Source::MangaBuddy.id().into()));
    r.insert("sourceName".into(), Value::String(Source::MangaBuddy.name().into()));
    r.insert("id".into(), Value::String(clean.into()));
    r.insert("title".into(), Value::String(title.into()));
    r.insert("cover".into(), Value::String(cover_full));
    r.insert("description".into(), Value::String(desc.into()));
    r.insert("coverProxy".into(), Value::String(format!("/capa?source={}&id={}", enc(Source::MangaBuddy.id()), enc(clean))));
    Ok(r)
}

fn scrape_chapters_buddy(id: &str) -> R<Vec<Row>> {
    let clean = id.trim().trim_start_matches('/');
    let url = format!("https://mangabuddy.com/{}", clean);
    let html = fetch_html(&url, Source::MangaBuddy.referer(), &[])?;
    static RE_NEXT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"<script id="__NEXT_DATA__" type="application/json">([\s\S]*?)</script>"#).unwrap()
    });
    let Some(cap) = RE_NEXT.captures(&html) else {
        return Err(E::Source("Estrutura não encontrada no MangaBuddy.".into()));
    };
    let json_text = cap.get(1).map(|m| m.as_str()).unwrap_or_default();
    let v: Value = serde_json::from_str(json_text).map_err(|_| E::Source("JSON inválido no MangaBuddy".into()))?;
    let chapters = v.pointer("/props/pageProps/initialManga/chapters").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut rows = Vec::new();
    for c in chapters {
        let ch_url = c.get("url").and_then(Value::as_str).unwrap_or_default().trim_start_matches('/');
        let title = c.get("name").and_then(Value::as_str).unwrap_or_default();
        if ch_url.is_empty() {
            continue;
        }
        let mut n = c.get("number").map(number_text).unwrap_or_default();
        if n.is_empty() {
            n = number_text(&Value::String(title.into()));
        }
        let mut r = Row::new();
        r.insert("id".into(), Value::String(ch_url.into()));
        r.insert("n".into(), Value::String(n));
        r.insert("title".into(), Value::String(title.into()));
        r.insert("lang".into(), Value::String("en".into()));
        r.insert("pages".into(), json!(0));
        r.insert("by".into(), Value::String(String::new()));
        rows.push(r);
    }
    if rows.is_empty() {
        return Err(E::Source("Nenhum capítulo encontrado no MangaBuddy.".into()));
    }
    Ok(chapter_order_fixed(rows))
}

fn scrape_pages_buddy(chapter: &str) -> R<Vec<String>> {
    let clean = chapter.trim().trim_start_matches('/');
    let url = format!("https://mangabuddy.com/{}", clean);
    let html = fetch_html(&url, Source::MangaBuddy.referer(), &[])?;
    static RE_NEXT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"<script id="__NEXT_DATA__" type="application/json">([\s\S]*?)</script>"#).unwrap()
    });
    let Some(cap) = RE_NEXT.captures(&html) else {
        return Err(E::Source("Estrutura não encontrada no MangaBuddy.".into()));
    };
    let json_text = cap.get(1).map(|m| m.as_str()).unwrap_or_default();
    let v: Value = serde_json::from_str(json_text).map_err(|_| E::Source("JSON inválido no MangaBuddy".into()))?;
    let pages = v.pointer("/props/pageProps/initialChapter/pages").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut urls = Vec::new();
    for p in pages {
        if let Some(s) = p.as_str() {
            if s.starts_with("http") {
                urls.push(s.to_string());
            }
        } else if let Some(u) = p.get("url").and_then(Value::as_str) {
            if u.starts_with("http") {
                urls.push(u.to_string());
            }
        }
    }
    if urls.is_empty() {
        return Err(E::Source("Nenhuma página encontrada no capítulo do MangaBuddy.".into()));
    }
    Ok(urls)
}

fn scrape_search_fallback(source: Source, q: &str) -> R<Vec<Row>> {
    match source {
        Source::AtsuMoe => {
            let url = "https://atsu.moe/api/home2/popular?offset=0&limit=10&mediums=Comic";
            if let Ok(text) = fetch_html(url, Source::AtsuMoe.referer(), &[]) {
                if let Ok(Value::Array(items)) = serde_json::from_str(&text) {
                    let needle = q.trim().to_lowercase();
                    let mut rows = Vec::new();
                    for it in items {
                        let title = it.get("title").or_else(|| it.get("name")).and_then(Value::as_str).unwrap_or_default();
                        let id = it.get("id").map(number_text).unwrap_or_default();
                        let cover = it.get("cover").or_else(|| it.get("image")).and_then(Value::as_str).unwrap_or_default();
                        if !needle.is_empty() && !title.to_lowercase().contains(&needle) {
                            continue;
                        }
                        if id.is_empty() || title.is_empty() {
                            continue;
                        }
                        let mut r = Row::new();
                        r.insert("id".into(), Value::String(id.clone()));
                        r.insert("sourceId".into(), Value::String(id.clone()));
                        r.insert("title".into(), Value::String(title.into()));
                        r.insert("cover".into(), Value::String(cover.into()));
                        r.insert("source".into(), Value::String(source.id().into()));
                        r.insert("sourceName".into(), Value::String(source.name().into()));
                        r.insert("coverProxy".into(), Value::String(format!("/capa?source={}&id={}", enc(source.id()), enc(&id))));
                        rows.push(r);
                    }
                    if !rows.is_empty() {
                        return Ok(rows);
                    }
                }
            }
            Err(E::Source("AtsuMoe: nenhum resultado encontrado.".into()))
        }
        _ => Err(E::Source(format!("{}: fonte temporariamente indisponível.", source.name()))),
    }
}

// =========================================================================
// API PRINCIPAL DE BUSCA, DETALHE, CAPÍTULOS E PÁGINAS
// =========================================================================

pub fn search(source: Source, q: &str) -> R<Vec<Row>> {
    if source == Source::MangaDex {
        return bad("Use o catálogo interno para MangaDex");
    }
    let q = cut(q.trim(), 200);
    if q.is_empty() {
        return Ok(vec![]);
    }
    let key = format!("{}:search:{}", source.id(), q.to_lowercase());
    if let Some(v) = SEARCH_CACHE.get(&key) {
        return Ok(rows_from_value(&v));
    }
    let rows = match source {
        Source::MangaPill => scrape_search_pill(&q)?,
        Source::WeebCentral => scrape_search_wc(&q)?,
        Source::MangaKatana => scrape_search_katana(&q)?,
        Source::MangaBuddy => scrape_search_buddy(&q)?,
        _ => scrape_search_fallback(source, &q)?,
    };
    SEARCH_CACHE.put(key, Value::Array(rows.iter().cloned().map(Value::Object).collect()));
    Ok(rows)
}

fn detail_key(source: Source, id: &str) -> String {
    format!("{}:detail:{}", source.id(), id)
}

fn cover_key(source: Source, id: &str) -> String {
    format!("{}:cover:{}", source.id(), id)
}

pub fn detail(source: Source, id: &str) -> R<Value> {
    if source == Source::MangaDex {
        return bad("Use o catálogo interno para MangaDex");
    }
    let id = id.trim();
    if id.is_empty() {
        return bad("Identificador inválido");
    }
    let key = detail_key(source, id);
    if let Some(v) = DETAIL_CACHE.get(&key) {
        return Ok(v);
    }
    let row = match source {
        Source::MangaPill => scrape_detail_pill(id)?,
        Source::WeebCentral => scrape_detail_wc(id)?,
        Source::MangaKatana => scrape_detail_katana(id)?,
        Source::MangaBuddy => scrape_detail_buddy(id)?,
        _ => return Err(E::Source(format!("{}: detalhe indisponível.", source.name()))),
    };
    let cover = str(&row, "cover").to_string();
    if !cover.is_empty() {
        COVER_CACHE.put(cover_key(source, id), Value::String(cover));
    }
    let val = Value::Object(row);
    DETAIL_CACHE.put(key, val.clone());
    Ok(val)
}

pub fn chapters(source: Source, reference: &str, _lang: &str) -> R<Vec<Row>> {
    if source == Source::MangaDex {
        return bad("Use o catálogo interno para MangaDex");
    }
    let reference = reference.trim();
    if reference.is_empty() {
        return bad("Identificador inválido");
    }
    let key = format!("{}:chapters:{}", source.id(), reference);
    if let Some(v) = CHAPTER_CACHE.get(&key) {
        return Ok(rows_from_value(&v));
    }
    let rows = match source {
        Source::MangaPill => scrape_chapters_pill(reference)?,
        Source::WeebCentral => scrape_chapters_wc(reference)?,
        Source::MangaKatana => scrape_chapters_katana(reference)?,
        Source::MangaBuddy => scrape_chapters_buddy(reference)?,
        _ => return Err(E::Source(format!("{}: capítulos indisponíveis.", source.name()))),
    };
    CHAPTER_CACHE.put(key, Value::Array(rows.iter().cloned().map(Value::Object).collect()));
    Ok(rows)
}

fn fetch_page_urls(source: Source, chapter: &str) -> R<Vec<String>> {
    let key = format!("{}:pages:{}", source.id(), chapter);
    if let Some(v) = PAGES_CACHE.get(&key) {
        let urls: Vec<String> = v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
        if !urls.is_empty() {
            return Ok(urls);
        }
    }
    let urls = match source {
        Source::MangaPill => scrape_pages_pill(chapter)?,
        Source::WeebCentral => scrape_pages_wc(chapter)?,
        Source::MangaKatana => scrape_pages_katana(chapter)?,
        Source::MangaBuddy => scrape_pages_buddy(chapter)?,
        _ => return Err(E::Source(format!("{}: páginas indisponíveis.", source.name()))),
    };
    PAGES_CACHE.put(key, json!(urls));
    Ok(urls)
}

pub fn page_count(source: Source, chapter: &str) -> R<usize> {
    if source == Source::MangaDex {
        return bad("Use o catálogo interno para MangaDex");
    }
    let chapter = chapter.trim();
    if chapter.is_empty() {
        return bad("Identificador inválido");
    }
    Ok(fetch_page_urls(source, chapter)?.len())
}

fn download_image(source: Source, url: &str) -> R<Vec<u8>> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err(E::Source("URL de imagem inválida.".into()));
    }
    let referer = source.referer();
    let try_once = |r_header: Option<&str>| -> Option<Vec<u8>> {
        let mut req = IMG_HTTP.get(url).header("Accept", "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8,*/*;q=0.5");
        if let Some(r) = r_header {
            req = req.header("Referer", r);
        }
        let mut r = req.call().ok()?;
        if r.status() != 200 {
            return None;
        }
        let b = r.body_mut().with_config().limit(30_000_000).read_to_vec().ok()?;
        image_type(&b).map(|_| b)
    };
    let data = match source {
        Source::MangaPill | Source::MangaBuddy => {
            try_once(referer).or_else(|| try_once(None))
        }
        _ => {
            try_once(None).or_else(|| try_once(referer))
        }
    };
    data.ok_or_else(|| E::Source("Página indisponível.".into()))
}

pub fn image(source: Source, chapter: &str, n: i64) -> R<Vec<u8>> {
    if source == Source::MangaDex {
        return bad("Use o catálogo interno para MangaDex");
    }
    let chapter = chapter.trim();
    if chapter.is_empty() {
        return bad("Identificador inválido");
    }
    let idx = usize::try_from(n - 1).map_err(|_| E::Bad("Página inválida".into()))?;
    let urls = fetch_page_urls(source, chapter)?;
    let url = urls.get(idx).ok_or_else(|| E::Bad("Página inválida".into()))?;
    download_image(source, url).inspect_err(|_| PAGES_CACHE.remove(&format!("{}:pages:{}", source.id(), chapter)))
}

pub fn cover(source: Source, id: &str) -> R<Vec<u8>> {
    if source == Source::MangaDex {
        return bad("Use o catálogo interno para MangaDex");
    }
    let id = id.trim();
    if id.is_empty() {
        return bad("Identificador inválido");
    }
    let ck = cover_key(source, id);
    let mut url = COVER_CACHE.get(&ck).and_then(|v| v.as_str().map(String::from));
    if url.is_none() {
        let d = detail(source, id)?;
        url = d.get("cover").and_then(Value::as_str).filter(|s| !s.is_empty()).map(String::from);
        if let Some(u) = &url {
            COVER_CACHE.put(ck.clone(), Value::String(u.clone()));
        }
    }
    let Some(url) = url else { return Err(E::NotFound) };
    download_image(source, &url).inspect_err(|_| COVER_CACHE.remove(&ck))
}

pub fn editions(source: Source, id: i64) -> R<Value> {
    if source == Source::MangaDex {
        return Err(E::Internal("fonte interna".into()));
    }
    let m = catalog::one(id)?;
    let names: Vec<String> = ["title", "title_en", "title_ja"]
        .iter()
        .filter_map(|k| m.get(*k).and_then(Value::as_str))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect();
    let Some(reference) = store::matched(source.id(), id, || find_ref(source, &names))? else {
        return Ok(json!({"ref": null, "langs": [], "official": []}));
    };
    Ok(json!({"ref": reference, "langs": ["en"], "official": []}))
}

pub fn merged_chapters(id: i64, preferred: Option<Source>, want_lang: &str, fill: bool) -> R<Value> {
    let m = catalog::one(id)?;
    let names: Vec<String> = ["title", "title_en", "title_ja"]
        .iter()
        .filter_map(|k| m.get(*k).and_then(Value::as_str))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect();
    let want: String = want_lang
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .take(16)
        .collect::<String>()
        .to_ascii_lowercase();
    let results = std::thread::scope(|scope| {
        let handles: Vec<_> = ALL
            .iter()
            .map(|&s| {
                let names = &names;
                let want = &want;
                scope.spawn(move || {
                    let res = if s == Source::MangaDex {
                        probe_dex(id, names, want, fill)
                    } else {
                        probe_ext(s, id, names)
                    };
                    (s, res.map_err(|e| e.to_string()))
                })
            })
            .collect();
        let mut out = Vec::new();
        for h in handles {
            match h.join() {
                Ok(v) => out.push(v),
                Err(_) => out.push((Source::MangaDex, Err("falha ao consultar fonte".into()))),
            }
        }
        out
    });
    let (mut editions, mut errors): (Vec<Edition>, Map<String, Value>) = (Vec::new(), Map::new());
    for (s, res) in results {
        match res {
            Ok(Some(e)) => editions.push(e),
            Ok(None) => {}
            Err(msg) => {
                errors.insert(s.id().into(), Value::String(msg));
            }
        }
    }
    let mut langs: Vec<String> = editions.iter().flat_map(|e| e.langs.iter().cloned()).collect();
    langs.sort();
    langs.dedup();
    let mut chapter_langs: Vec<String> = editions
        .iter()
        .flat_map(|e| e.chapters.iter().filter(|c| str(c, "url").is_empty()).map(|c| str(c, "lang").to_string()))
        .filter(|l| !l.is_empty())
        .collect();
    chapter_langs.sort();
    chapter_langs.dedup();
    let lang = pick_lang(&chapter_langs, &want).or_else(|| pick_lang(&langs, &want)).unwrap_or_default();
    let mut priority: Vec<&Edition> = editions.iter().collect();
    priority.sort_by(|a, b| {
        let key = |e: &Edition| {
            (
                readable_cov(e, Some(&lang)),
                readable_cov(e, None),
                u8::from(e.source == Source::MangaDex),
            )
        };
        key(b).cmp(&key(a))
    });
    let recommended = priority.first().map(|e| e.source.id()).unwrap_or("");
    if let Some(p) = preferred {
        if let Some(pos) = priority.iter().position(|e| e.source == p) {
            let e = priority.remove(pos);
            priority.insert(0, e);
        }
    }
    let source_rows: Vec<Value> = priority
        .iter()
        .map(|e| {
            let name = if e.source == Source::MangaDex { dex::NAME } else { e.source.name() };
            json!({
                "id": e.source.id(),
                "name": name,
                "ref": e.reference,
                "langs": e.langs,
                "lang": e.lang,
                "count": readable_cov(e, None),
                "preferred": preferred == Some(e.source),
            })
        })
        .collect();
    let official = editions
        .iter()
        .find(|e| !e.official.is_empty())
        .map(|e| e.official.clone())
        .unwrap_or_default();
    let mut chosen: HashMap<String, Row> = HashMap::new();
    for pass_wanted in [true, false] {
        for e in &priority {
            for row in &e.chapters {
                if !str(row, "url").is_empty() {
                    continue;
                }
                let row_lang = str(row, "lang");
                let same_lang = row_lang == lang;
                if same_lang != pass_wanted {
                    continue;
                }
                if !same_lang && (row_lang != "en" || !fill) {
                    continue;
                }
                put_chapter(&mut chosen, row);
            }
        }
    }
    for e in &priority {
        for row in &e.chapters {
            if str(row, "url").is_empty() || chosen.contains_key(&canon_key(row)) {
                continue;
            }
            put_chapter(&mut chosen, row);
        }
    }
    let mut chapters: Vec<Row> = chosen.into_values().collect();
    chapters.sort_by(|a, b| {
        chapter_order(a)
            .total_cmp(&chapter_order(b))
            .then_with(|| str(a, "url").is_empty().cmp(&str(b, "url").is_empty()).reverse())
    });
    Ok(json!({
        "id": id,
        "langs": langs,
        "lang": lang,
        "recommended": recommended,
        "sources": source_rows,
        "chapters": chapters,
        "official": official,
        "errors": errors,
    }))
}

#[derive(Clone)]
struct Edition {
    source: Source,
    reference: String,
    langs: Vec<String>,
    lang: String,
    chapters: Vec<Row>,
    official: Vec<Value>,
}

fn pick_lang(langs: &[String], want: &str) -> Option<String> {
    let w = want.trim().to_ascii_lowercase();
    if !w.is_empty() {
        if let Some(l) = langs.iter().find(|l| **l == w) {
            return Some(l.clone());
        }
    }
    for l in ["pt-br", "en"] {
        if let Some(x) = langs.iter().find(|x| x.as_str() == l) {
            return Some(x.clone());
        }
    }
    langs.first().cloned()
}

fn canon_key(row: &Row) -> String {
    let n = str(row, "n").trim();
    if !n.is_empty() {
        if let Ok(f) = n.parse::<f64>() {
            return format!("n:{}", fmt_f(f));
        }
        return format!("n:{}", n.to_ascii_lowercase());
    }
    let title = str(row, "title").trim().to_lowercase();
    if !title.is_empty() {
        return format!("t:{}", cut(&title, 80));
    }
    format!("id:{}:{}", str(row, "source"), str(row, "id"))
}

fn readable_cov(e: &Edition, only_lang: Option<&str>) -> usize {
    let mut set = HashSet::new();
    for c in &e.chapters {
        if !str(c, "url").is_empty() {
            continue;
        }
        if only_lang.is_some_and(|l| str(c, "lang") != l) {
            continue;
        }
        set.insert(canon_key(c));
    }
    set.len()
}

fn tag_chapter(row: &mut Row, source: Source, lang: &str) {
    row.insert("source".into(), Value::String(source.id().into()));
    row.insert("sourceName".into(), Value::String(source.name().into()));
    row.insert("lang".into(), Value::String(lang.into()));
}

fn put_chapter(chosen: &mut HashMap<String, Row>, row: &Row) {
    let key = canon_key(row);
    let is_url = !str(row, "url").is_empty();
    if let Some(cur) = chosen.get_mut(&key) {
        let cur_url = !str(cur, "url").is_empty();
        if cur_url && !is_url {
            let mut new_row = row.clone();
            new_row.insert("canon".into(), Value::String(key));
            *cur = new_row;
            return;
        }
        if cur_url || is_url {
            return;
        }
        if !cur.contains_key("others") {
            cur.insert("others".into(), json!([]));
        }
        if let Some(Value::Array(arr)) = cur.get_mut("others") {
            let same = arr.iter().any(|a| {
                a["source"] == str(row, "source") && a["id"] == str(row, "id") && a["lang"] == str(row, "lang")
            });
            if !same && arr.len() < 12 {
                arr.push(json!({
                    "source": str(row, "source"),
                    "sourceName": str(row, "sourceName"),
                    "id": str(row, "id"),
                    "lang": str(row, "lang"),
                    "pages": num(row, "pages"),
                    "by": str(row, "by"),
                }));
            }
        }
        return;
    }
    let mut new_row = row.clone();
    new_row.insert("canon".into(), Value::String(key.clone()));
    chosen.insert(key, new_row);
}

fn probe_dex(id: i64, names: &[String], want: &str, fill: bool) -> R<Option<Edition>> {
    let Some(reference) = store::matched(dex::ID, id, || dex::find(id, names.to_vec()))? else { return Ok(None) };
    let langs = dex::languages(&reference)?;
    if langs.is_empty() {
        return Ok(None);
    }
    let w = want.trim().to_ascii_lowercase();
    let mut order: Vec<String> = Vec::new();
    for cand in [w.as_str(), "pt-br", "en"] {
        if !cand.is_empty() && langs.iter().any(|l| l == cand) && !order.iter().any(|l| l == cand) {
            order.push(cand.to_string());
        }
    }
    for l in &langs {
        if !order.contains(l) {
            order.push(l.clone());
        }
    }
    let mut picked: Option<(String, Vec<Row>)> = None;
    for lang in order {
        let mut chapters = dex::chapters(&reference, &lang)?;
        if chapters.is_empty() {
            continue;
        }
        for c in &mut chapters {
            c.insert("lang".into(), Value::String(lang.clone()));
        }
        if fill && lang != "en" && langs.iter().any(|l| l == "en") {
            if let Ok(extra) = dex::chapters(&reference, "en") {
                let extra: Vec<Row> = extra
                    .into_iter()
                    .map(|mut c| {
                        c.insert("lang".into(), Value::String("en".into()));
                        c
                    })
                    .collect();
                chapters = dex::merge(chapters, extra);
            }
        }
        for c in &mut chapters {
            let l = str(c, "lang").to_string();
            tag_chapter(c, Source::MangaDex, &l);
        }
        if !chapters.is_empty() {
            picked = Some((lang, chapters));
            break;
        }
    }
    let Some((lang, chapters)) = picked else { return Ok(None) };
    let official = dex::official(&reference).unwrap_or_default();
    Ok(Some(Edition { source: Source::MangaDex, reference, langs, lang, chapters, official }))
}

fn probe_ext(source: Source, id: i64, names: &[String]) -> R<Option<Edition>> {
    let Some(reference) = store::matched(source.id(), id, || find_ref(source, names))? else { return Ok(None) };
    let mut chapters = chapters(source, &reference, "en")?;
    if chapters.is_empty() {
        return Ok(None);
    }
    for c in &mut chapters {
        tag_chapter(c, source, "en");
    }
    Ok(Some(Edition {
        source,
        reference,
        langs: vec!["en".into()],
        lang: "en".into(),
        chapters,
        official: vec![],
    }))
}

fn find_ref(source: Source, names: &[String]) -> R<Option<String>> {
    let mut seen = HashSet::new();
    let mut fallback: Option<String> = None;
    for name in names {
        let folded = name.trim().to_lowercase();
        if folded.is_empty() || !seen.insert(folded) {
            continue;
        }
        let items = search(source, name)?;
        for it in &items {
            let id = str(it, "id");
            if id.is_empty() {
                continue;
            }
            if title_matches(&Value::Object(it.clone()), name) {
                return Ok(Some(id.to_string()));
            }
            if fallback.is_none() {
                fallback = Some(id.to_string());
            }
        }
    }
    Ok(fallback)
}

pub fn aggregate_search(q: &str) -> R<Value> {
    let q = cut(q.trim(), 200);
    if q.is_empty() {
        return Ok(json!({"total": 0, "page": 0, "size": 0, "rows": []}));
    }
    let sources: Vec<Source> = ALL.into_iter().filter(|s| *s != Source::MangaDex).collect();
    let term = q.as_str();
    let results: Vec<R<(Source, Vec<Row>)>> = std::thread::scope(|scope| {
        let handles: Vec<_> = sources.iter().map(|&s| scope.spawn(move || search(s, term).map(|rows| (s, rows)))).collect();
        handles.into_iter().map(|h| h.join().unwrap_or_else(|_| Err(E::Internal("falha ao buscar fonte".into())))).collect()
    });
    let mut rows = Vec::new();
    let mut ok = 0;
    let mut last_err = None;
    for r in results {
        match r {
            Ok((s, got)) => {
                if !got.is_empty() {
                    ok += 1;
                    for mut row in got.into_iter().take(6) {
                        row.insert("sourceName".into(), Value::String(s.name().into()));
                        rows.push(Value::Object(row));
                    }
                }
            }
            Err(e) => last_err = Some(e),
        }
    }
    if ok == 0 {
        return Err(last_err.unwrap_or_else(|| E::Unavailable("Nenhum mangá encontrado nas fontes externas.".into())));
    }
    let folded_term = q.trim().to_lowercase();
    rows.sort_by(|a, b| {
        let a_t = a.get("title").and_then(Value::as_str).unwrap_or("").to_lowercase();
        let b_t = b.get("title").and_then(Value::as_str).unwrap_or("").to_lowercase();
        let a_exact = a_t == folded_term;
        let b_exact = b_t == folded_term;
        if a_exact != b_exact {
            return b_exact.cmp(&a_exact);
        }
        let a_starts = a_t.starts_with(&folded_term);
        let b_starts = b_t.starts_with(&folded_term);
        b_starts.cmp(&a_starts)
    });
    let total = rows.len();
    Ok(json!({"total": total, "page": 0, "size": total, "rows": rows}))
}

pub fn enrich_history(rows: &mut [Row]) {
    for r in rows.iter_mut() {
        let key = str(r, "key").to_string();
        let Some((source, id)) = parse_ext_key(&key) else { continue };
        r.insert("cover".into(), Value::String(format!("/capa?source={}&id={}", enc(source.id()), enc(id))));
        r.insert("sourceName".into(), Value::String(source.name().into()));
        let Ok(d) = detail(source, id) else { continue };
        for k in ["title", "title_en", "title_ja", "type"] {
            if let Some(v) = d.get(k).filter(|v| !v.is_null()) {
                r.insert(k.into(), v.clone());
            }
        }
    }
}

fn parse_ext_key(key: &str) -> Option<(Source, &str)> {
    let rest = key.strip_prefix("ext:")?;
    let (source, id) = rest.split_once(':')?;
    let source = Source::parse(source).ok()?;
    if source == Source::MangaDex || id.is_empty() {
        return None;
    }
    Some((source, id))
}

pub fn proxy_request(source: Source, endpoint: &str, params: &[(&str, &str)]) -> R<Value> {
    if source == Source::MangaDex {
        return bad("Use o catálogo interno para MangaDex");
    }
    let p = |k: &str| params.iter().find(|(n, _)| *n == k).map(|(_, v)| *v).unwrap_or("");
    match endpoint {
        "search" => {
            let q = p("q");
            if q.trim().is_empty() {
                return bad("Falta o campo 'q'");
            }
            let rows = search(source, q)?;
            Ok(Value::Array(rows.into_iter().map(Value::Object).collect()))
        }
        "chapters" => {
            let reference = p("ref");
            if reference.trim().is_empty() {
                return bad("Falta o campo 'ref'");
            }
            let rows = chapters(source, reference, p("lang"))?;
            Ok(Value::Array(rows.into_iter().map(Value::Object).collect()))
        }
        "pages" => {
            let chapter = p("chapter");
            if chapter.trim().is_empty() {
                return bad("Falta o campo 'chapter'");
            }
            Ok(json!({"count": page_count(source, chapter)?}))
        }
        "detail" => {
            let id = p("id");
            if id.trim().is_empty() {
                return bad("Falta o campo 'id'");
            }
            detail(source, id)
        }
        _ => bad(&format!("Operação inválida: {endpoint}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fontes_conhecidas_e_erro() {
        assert_eq!(names()["mangapill"].as_str(), Some("MangaPill"));
        assert_eq!(names()["weebcentral"].as_str(), Some("WeebCentral"));
        assert!(Source::parse("mangakatana").is_ok());
        assert!(Source::parse("asura").is_ok());
        match Source::parse("nao-existe") {
            Err(E::Missing(m)) => assert_eq!(m, "Fonte não encontrada"),
            _ => panic!("esperava 404 de fonte"),
        }
    }

    #[test]
    fn numeros_de_capitulo() {
        assert_eq!(number_text(&json!(147)), "147");
        assert_eq!(number_text(&json!("Chapter 110.5")), "110.5");
        assert_eq!(number_text(&json!("one-piece-chapter-1069")), "1069");
        assert_eq!(number_text(&json!(null)), "");
    }

    #[test]
    fn capitulo_de_outra_fonte_vira_alternativa() {
        let mk = |source: &str, id: &str, n: &str, url: &str| -> Row {
            json!({"source": source, "sourceName": source, "id": id, "n": n, "title": format!("Chapter {n}"), "url": url, "lang": "en", "pages": 10, "by": ""})
                .as_object().unwrap().clone()
        };
        let mut chosen = HashMap::new();
        put_chapter(&mut chosen, &mk("mangadex", "a", "1", ""));
        put_chapter(&mut chosen, &mk("mangapill", "b", "1", ""));
        put_chapter(&mut chosen, &mk("mangafire", "c", "1.0", ""));
        put_chapter(&mut chosen, &mk("mangadex", "d", "2", ""));
        put_chapter(&mut chosen, &mk("mangadex", "o", "2", "https://shop.example/2"));
        assert_eq!(chosen.len(), 2);
        let one = &chosen["n:1"];
        assert_eq!((str(one, "source"), str(one, "id")), ("mangadex", "a"));
        let others = one["others"].as_array().unwrap();
        assert_eq!(others.len(), 2);
        assert_eq!((others[0]["source"].as_str(), others[0]["id"].as_str()), (Some("mangapill"), Some("b")));
        assert_eq!(others[1]["id"].as_str(), Some("c"));
        let two = &chosen["n:2"];
        assert_eq!((str(two, "source"), str(two, "id"), str(two, "url")), ("mangadex", "d", ""));
    }

    #[test]
    fn chave_externa() {
        assert_eq!(parse_ext_key("ext:mangapill:5035"), Some((Source::MangaPill, "5035")));
        assert_eq!(parse_ext_key("mal:1"), None);
        assert_eq!(parse_ext_key("ext:desconhecida:1"), None);
    }
}
