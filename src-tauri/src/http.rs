//! Servidor usado pela janela do app e, quando ligado, pelos celulares da casa.
use crate::{backup, catalog, dex, finder, lan, local, news, sources::{self, Source}, store, taste, util::*, words};
use axum::{body::{to_bytes, Body}, extract::{ConnectInfo, Request}, http::{header, HeaderMap, Method, StatusCode}, response::Response, Router};
use serde_json::{json, Value};
use std::net::{SocketAddr, TcpListener};
use tauri::async_runtime::{spawn, spawn_blocking, JoinHandle};

const CSP: &str = "default-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const JSON: &str = "application/json; charset=utf-8";

struct Reply {
    code: u16,
    body: Vec<u8>,
    kind: &'static str,
    cache: &'static str,
    extra: Vec<(header::HeaderName, String)>,
}
impl Reply {
    fn new(body: Vec<u8>, kind: &'static str, cache: &'static str) -> Self {
        Reply { code: 200, body, kind, cache, extra: vec![] }
    }
    fn error(code: u16, m: &str) -> Self {
        Reply { code, ..json!({"error": m}).into() }
    }
    fn go(to: &str) -> Self {
        Reply { code: 303, extra: vec![(header::LOCATION, to.into())], ..Reply::new(vec![], JSON, "no-store") }
    }
}
impl From<Value> for Reply {
    fn from(v: Value) -> Self {
        Reply::new(v.to_string().into_bytes(), JSON, "no-store")
    }
}

pub fn serve(l: TcpListener, lan: bool) -> R<JoinHandle<()>> {
    l.set_nonblocking(true)?;
    let me = l.local_addr()?;
    let app = Router::new().fallback(move |ConnectInfo(from): ConnectInfo<SocketAddr>, r: Request| answer(from, me, lan, r));
    Ok(spawn(async move {
        if let Ok(l) = tokio::net::TcpListener::from_std(l) {
            let _ = axum::serve(l, app.into_make_service_with_connect_info::<SocketAddr>()).await;
        }
    }))
}

/// Impede que outro site aberto no navegador use este servidor.
fn same_site(h: &HeaderMap, me: SocketAddr, lan: bool) -> bool {
    let host = |v: &str| v == me.to_string() || (!lan && v == format!("localhost:{}", me.port()));
    let get = |k| h.get(k).map(|v: &header::HeaderValue| v.to_str().unwrap_or("?"));
    // <img> de outro site não manda Origin, mas o navegador avisa de onde veio; abrir um link daqui em uma aba continua valendo
    let named = |k: &str| h.get(k).and_then(|v| v.to_str().ok()).unwrap_or("");
    let outside = matches!(named("sec-fetch-site"), "cross-site" | "same-site") && named("sec-fetch-dest") != "document";
    !outside && get(header::HOST).is_some_and(host) && get(header::ORIGIN).is_none_or(|o| o.strip_prefix("http://").is_some_and(host))
}

async fn answer(from: SocketAddr, me: SocketAddr, lan: bool, r: Request) -> Response {
    let r = process(from, me, lan, r).await.unwrap_or_else(|e| {
        let code = match e {
            E::Bad(_) => 400,
            E::NotFound | E::Missing(_) => 404,
            E::Forbidden => 403,
            E::Source(_) => 502,
            E::Unavailable(_) => 503,
            E::Internal(_) => 500,
        };
        Reply::error(code, &e.to_string())
    });
    let mut out = Response::builder().status(StatusCode::from_u16(r.code).unwrap()).header(header::CONTENT_TYPE, r.kind).header(header::CACHE_CONTROL, r.cache)
        .header("X-Content-Type-Options", "nosniff").header("Content-Security-Policy", CSP).header("Referrer-Policy", "no-referrer");
    for (k, v) in r.extra {
        out = out.header(k, v);
    }
    out.body(Body::from(r.body)).unwrap()
}

async fn process(from: SocketAddr, me: SocketAddr, lan: bool, r: Request) -> R<Reply> {
    let (p, body) = r.into_parts();
    if !same_site(&p.headers, me, lan) {
        return Ok(Reply::error(403, "Somente local"));
    }
    let path = p.uri.path().to_string();
    let q = Query::new(p.uri.query().unwrap_or(""));
    let head = |k| p.headers.get(k).and_then(|v: &header::HeaderValue| v.to_str().ok()).unwrap_or("").to_string();
    if lan && !lan::allowed(from.ip(), &head(header::COOKIE)) {
        return enter(&p.method, &path, &q);
    }
    if p.method == Method::GET {
        return run(move || get(&path, &q, lan)).await;
    }
    if p.method != Method::POST {
        return Ok(Reply::error(501, "Método não aceito"));
    }
    let kind = head(header::CONTENT_TYPE);
    let (max, too_big) = if path == "/api/restore" && kind == "application/octet-stream" {
        if lan {
            return Err(E::Forbidden);
        }
        (backup::MAX, "Arquivo vazio ou grande demais.")
    } else if path.starts_with("/api/find/") && kind.starts_with("image/") {
        (8_000_000, "Use uma imagem de até 8 MB.")
    } else if kind == "application/json" {
        (100_000, "Pedido grande demais")
    } else {
        return bad("JSON esperado");
    };
    let b = to_bytes(body, max).await.map_err(|_| E::Bad(too_big.into()))?;
    run(move || match path.as_str() {
        "/api/restore" if kind != "application/json" => Ok(json!({"saved": backup::restore(&b)?}).into()),
        "/api/find/cover" | "/api/find/text" => find(path.ends_with("text"), &b),
        _ => post(&path, &serde_json::from_slice(&b)?, lan),
    }).await
}
async fn run(f: impl FnOnce() -> R<Reply> + Send + 'static) -> R<Reply> {
    spawn_blocking(f).await.map_err(|_| E::Internal("a operação parou no meio".into()))?
}

struct Query(Vec<(String, String)>);
impl Query {
    fn new(q: &str) -> Self {
        let dec = |s: &str| percent_encoding::percent_decode_str(&s.replace('+', " ")).decode_utf8_lossy().into_owned();
        Query(q.split('&').filter_map(|p| p.split_once('=')).map(|(k, v)| (dec(k), dec(v))).filter(|(_, v)| !v.is_empty()).collect())
    }
    fn or(&self, k: &str) -> &str {
        self.0.iter().find(|x| x.0 == k).map_or("", |x| &x.1)
    }
    fn need(&self, k: &str) -> R<&str> {
        Some(self.or(k)).filter(|v| !v.is_empty()).ok_or_else(|| E::Bad(format!("Falta o campo '{k}'")))
    }
    fn int(&self, k: &str) -> R<i64> {
        self.need(k)?.parse().map_err(|_| E::Bad(format!("Número inválido em '{k}'")))
    }
}

/// Celular sem cookie: aceita a chave do QR code ou explica como entrar.
fn enter(method: &Method, path: &str, q: &Query) -> R<Reply> {
    if method == Method::GET && path == "/entrar" && lan::on() && lan::key_ok(q.or("k")) {
        let mut r = Reply::go("/");
        r.extra.push((header::SET_COOKIE, lan::cookie()?));
        return Ok(r);
    }
    if path.starts_with("/api/") {
        return Ok(Reply::error(401, "Celular desconectado. Leia o QR code de novo."));
    }
    let page = "<!doctype html><html lang=\"pt-BR\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\">\
                <title>Leitor de mangá</title><h1>Leia o QR code</h1><p>No computador, abra o leitor e entre em <b>Celular</b>.";
    Ok(Reply { code: 401, ..Reply::new(page.into(), "text/html; charset=utf-8", "no-store") })
}

/// Valida o nome da fonte vindo do navegador; fonte desconhecida vira 404.
fn known(source: &str) -> R<Source> {
    Source::parse(source)
}

/// Identificador no MangaDex de um título do catálogo.
pub fn editions_ref(id: i64) -> R<Option<String>> {
    let m = catalog::one(id)?;
    let names = ["title", "title_en", "title_ja"].map(|k| str(&m, k).to_string()).into();
    store::matched(dex::ID, id, || dex::find(id, names))
}
pub fn editions(id: i64) -> R<Value> {
    let Some(r) = editions_ref(id)? else { return Ok(json!({"ref": null, "langs": [], "official": []})) };
    Ok(json!({"ref": r, "langs": dex::languages(&r)?, "official": dex::official(&r)?}))
}

/// Com fill, os capítulos que faltam no idioma vêm em inglês.
fn chapter_list(id: &str, lang: &str, fill: bool) -> R<Vec<Row>> {
    let load = |lang: &str| -> R<Vec<Row>> {
        let mut v = dex::chapters(id, lang)?;
        v.iter_mut().for_each(|c| { c.insert("lang".into(), lang.into()); });
        Ok(v)
    };
    let out = load(lang)?;
    if fill && lang != "en" && dex::languages(id)?.iter().any(|l| l == "en") {
        return Ok(dex::merge(out, load("en")?));
    }
    Ok(out)
}

/// Lista de um título aberto direto pelo MangaDex: o primeiro idioma com capítulos legíveis.
pub fn first_readable(id: &str, lang: &str) -> R<Vec<Row>> {
    let langs = dex::languages(id)?;
    let mut tried = vec![];
    for l in [lang, "pt-br", "en"].into_iter().chain(langs.iter().map(String::as_str)) {
        if tried.contains(&l) || !langs.iter().any(|x| x == l) {
            continue;
        }
        tried.push(l);
        let mut v = chapter_list(id, l, false)?;
        v.retain(|c| !c.contains_key("url"));
        if !v.is_empty() {
            return Ok(v);
        }
    }
    Ok(vec![])
}

fn details(id: i64) -> R<Value> {
    let mut m = catalog::one(id)?;
    let key = format!("mal:{id}");
    m.insert("list".into(), store::library()?.iter().find(|r| num(r, "id") == id).map_or("".into(), |r| r["list"].clone()));
    m.insert("progress".into(), json!(store::progress(&key)?));
    m.insert("read".into(), store::chapters_read(&key)?);
    Ok(m.into())
}

fn here(lan: bool) -> R<()> {
    if lan { Err(E::Forbidden) } else { Ok(()) }
}

/// Em desenvolvimento as telas vêm do disco; no app instalado, vêm dentro do programa.
macro_rules! screen {
    ($f:literal, $kind:literal) => {{
        #[cfg(debug_assertions)]
        let b = std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/../static/", $f))?;
        #[cfg(not(debug_assertions))]
        let b = include_bytes!(concat!("../../static/", $f)).to_vec();
        Ok(Reply::new(b, concat!($kind, "; charset=utf-8"), "no-cache"))
    }};
}

fn get(path: &str, q: &Query, lan: bool) -> R<Reply> {
    let v = match path {
        "/" => return screen!("index.html", "text/html"),
        "/app.js" => return screen!("app.js", "text/javascript"),
        "/tools.js" => return screen!("tools.js", "text/javascript"),
        "/web.js" => return screen!("web.js", "text/javascript"),
        "/app.css" => return screen!("app.css", "text/css"),
        "/entrar" => return Ok(Reply::go("/")),
        "/capa" => {
            let b = if q.or("source").is_empty() {
                catalog::cover(q.int("id")?, q.or("g") == "1")?
            } else {
                let s = known(q.or("source"))?;
                if s == Source::MangaDex {
                    dex::cover(q.need("id")?)?
                } else {
                    sources::cover(s, q.need("id")?)?
                }
            };
            let kind = image_type(&b).unwrap_or("image/jpeg");
            return Ok(Reply::new(b, kind, "private, max-age=604800"));
        }
        "/page" => {
            let s = known(q.need("source")?)?;
            let chapter = q.need("chapter")?;
            let n = q.int("n")?;
            let b = if s == Source::MangaDex { dex::image(chapter, n)? } else { sources::image(s, chapter, n)? };
            let kind = image_type(&b).ok_or(E::Source("A fonte não devolveu uma imagem.".into()))?;
            return Ok(Reply::new(b, kind, "private, max-age=86400"));
        }
        "/img" => {
            let (b, kind) = local::page(q.need("v")?, q.need("p")?)?;
            return Ok(Reply::new(b, kind, "max-age=3600"));
        }
        "/backup" => {
            here(lan)?;
            let mut r = Reply::new(backup::export()?, "application/octet-stream", "no-store");
            r.extra.push((header::CONTENT_DISPOSITION, format!("attachment; filename=\"leitor-manga-{}.db\"", chrono::Local::now().format("%Y-%m-%d"))));
            return Ok(r);
        }
        "/api/facets" => return Ok(Reply { cache: "max-age=3600", ..catalog::facets()?.into() }),
        "/api/search" => {
            let src = q.or("source");
            if src == "externas" || src == "all" {
                sources::aggregate_search(q.or("q"))?
            } else if !src.is_empty() && src != dex::ID {
                let s = known(src)?;
                let rows = sources::search(s, q.or("q"))?;
                let total = rows.len();
                json!({"total": total, "page": 0, "size": total, "rows": rows})
            } else {
                let genres: Vec<String> = q.0.iter().filter(|x| x.0 == "genre").map(|x| x.1.clone()).collect();
                let page = if q.or("page").is_empty() { 0 } else { q.int("page")? };
                catalog::search(q.or("q"), q.or("type"), q.or("status"), &genres, q.or("order"), page)?
            }
        }
        "/api/match" => json!(taste::pairs()?),
        "/api/wrapped" => taste::wrapped(q.need("period")?)?,
        "/api/news" => news::status()?,
        "/api/releases" => news::releases()?,
        "/api/today" => store::today(None)?,
        "/api/words" => json!(store::words()?),
        "/api/backup" => {
            here(lan)?;
            backup::status()
        }
        "/api/covers" => finder::status()?,
        "/api/celular" => {
            here(lan)?;
            lan::status()?
        }
        "/api/sources" => sources::names(),
        "/api/manga" => details(q.int("id")?)?,
        "/api/ext" => {
            let s = known(q.need("source")?)?;
            let id = q.need("id")?;
            let mut v = if s == Source::MangaDex { dex::detail(id)? } else { sources::detail(s, id)? };
            let key = format!("ext:{}:{}", s.id(), id);
            if let Some(o) = v.as_object_mut() {
                o.insert("progress".into(), json!(store::progress(&key)?));
            }
            v
        }
        "/api/editions" => {
            let s = known(q.need("source")?)?;
            let id = q.int("id")?;
            if s == Source::MangaDex { editions(id)? } else { sources::editions(s, id)? }
        }
        "/api/chapters" => {
            let s = known(q.need("source")?)?;
            if s == Source::MangaDex {
                json!(first_readable(q.need("ref")?, q.need("lang")?)?)
            } else {
                sources::proxy_request(s, "chapters", &[("ref", q.need("ref")?), ("lang", q.or("lang"))])?
            }
        }
        "/api/chapters-all" => {
            let id = q.int("id")?;
            let preferred = {
                let s = q.or("source");
                if s.is_empty() {
                    None
                } else {
                    Some(known(s)?)
                }
            };
            let fill = matches!(q.or("fill"), "" | "1" | "true");
            sources::merged_chapters(id, preferred.filter(|s| *s != Source::MangaDex), q.or("lang"), fill)?
        }
        "/api/pages" => {
            let s = known(q.need("source")?)?;
            let chapter = q.need("chapter")?;
            if s == Source::MangaDex {
                json!({"count": dex::page_count(chapter)?})
            } else {
                sources::proxy_request(s, "pages", &[("chapter", chapter)])?
            }
        }
        "/api/shelf" => json!(catalog::with_titles(store::library()?, |r| Some(num(r, "id")))?),
        "/api/history" => {
            let mut list = catalog::with_titles(store::history()?, |r| mal(str(r, "key")))?;
            sources::enrich_history(&mut list);
            json!(list)
        }
        "/api/progress" => json!(store::progress(q.need("key")?)?),
        "/api/library" => json!(local::library()?),
        "/api/volume" => local::volume(q.need("v")?)?,
        "/api/ocr" => local::status()?,
        _ => return Err(E::NotFound),
    };
    Ok(v.into())
}

fn find(by_text: bool, b: &[u8]) -> R<Reply> {
    let im = finder::decode(b)?;
    let text = if by_text { finder::read_text(&im)? } else { vec![] };
    let hits = if by_text { finder::by_text(&text)? } else { finder::by_cover(&im)? };
    Ok(json!({"text": text, "hits": catalog::with_titles(hits, |r| Some(num(r, "id")))?}).into())
}

fn post(path: &str, d: &Value, lan: bool) -> R<Reply> {
    let yes = |k: &str| d[k] == true;
    let word = || Ok::<_, E>((text(d, "term", 100)?, text(d, "reading", 100)?));
    match path {
        "/api/ocr" if yes("install") => {
            here(lan)?;
            local::install()?
        }
        "/api/ocr" => local::ocr(&text(d, "id", 400)?)?,
        "/api/pasta" => {
            here(lan)?;
            command("explorer.exe").arg(&dirs().lib).spawn()?;
        }
        "/api/news" if yes("clear") => news::clear()?,
        "/api/news" if d.get("drop").is_some() => news::drop(&text(d, "drop", 500)?, &text(d, "chapter", 400)?)?,
        "/api/news" => {
            std::thread::spawn(news::check);
        }
        "/api/goal" => {
            store::set_goal(int(d, "pages")?)?;
            return Ok(store::today(None)?.into());
        }
        "/api/words" if yes("drop") => {
            let (term, reading) = word()?;
            store::drop_word(&term, &reading)?
        }
        "/api/words" => store::save_word(d)?,
        "/api/match" => return Ok(json!(taste::recommend(field(d, "picks")?)?).into()),
        "/api/covers" => finder::index_start(),
        "/api/celular" => {
            here(lan)?;
            return Ok(lan::set(field(d, "on")? == true, yes("reset"))?.into());
        }
        "/api/list" => {
            let id = int(d, "id")?;
            catalog::one(id)?;
            store::set_list(id, &text(d, "list", 20)?)?
        }
        "/api/progress" => store::save_progress(d)?,
        "/api/read" => store::mark_read(d)?,
        "/api/lookup" => return Ok(words::lookup(&text(d, "text", 5000)?, usize::try_from(int(d, "at")?).map_err(|_| E::Bad("Posição inválida".into()))?)?.into()),
        "/api/anki" => {
            let note = words::add_note(d)?;
            let (term, reading) = word()?;
            store::word_done(&term, &reading)?;
            return Ok(json!({"note": note}).into());
        }
        _ => return Err(E::NotFound),
    }
    Ok(json!({"ok": true}).into())
}

#[cfg(test)]
#[test]
fn so_aceita_o_proprio_endereco() {
    let me: SocketAddr = "127.0.0.1:4180".parse().unwrap();
    let ask = |host: &str, origin: Option<&str>, lan| {
        let mut h = HeaderMap::new();
        h.insert(header::HOST, host.parse().unwrap());
        if let Some(o) = origin {
            h.insert(header::ORIGIN, o.parse().unwrap());
        }
        same_site(&h, me, lan)
    };
    assert!(ask("127.0.0.1:4180", None, true) && ask("localhost:4180", Some("http://localhost:4180"), false));
    assert!(!ask("localhost:4180", None, true) && !ask("evil.com", None, false) && !ask("127.0.0.1:4180", Some("https://evil.com"), false) && !ask("127.0.0.1:4180", Some("null"), false));
    assert!(!same_site(&HeaderMap::new(), me, false));
    let seen = |site: &str, dest: &str| {
        let mut h = HeaderMap::new();
        h.insert(header::HOST, "127.0.0.1:4180".parse().unwrap());
        h.insert("sec-fetch-site", site.parse().unwrap());
        h.insert("sec-fetch-dest", dest.parse().unwrap());
        same_site(&h, me, false)
    };
    assert!(seen("same-origin", "image") && seen("none", "document") && seen("cross-site", "document") && !seen("cross-site", "image") && !seen("cross-site", "iframe"));
    let q = Query::new("a=%E9%8A%80+x&b=&genre=1&genre=2");
    assert_eq!((q.or("a"), q.need("b").is_err(), q.0.len()), ("銀 x", true, 3));
}
