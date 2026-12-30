//! Cliente da API pública do MangaDex. Regras: https://api.mangadex.org/docs/2-limitations/
use crate::util::*;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    hash::Hash,
    sync::{Arc, LazyLock, Mutex},
    time::{Duration, Instant},
};

pub const ID: &str = "mangadex";
pub const NAME: &str = "MangaDex";
const API: &str = "https://api.mangadex.org";
static HTTP: LazyLock<ureq::Agent> = LazyLock::new(|| agent(25));

/// Reserva horários de saída; quem não couber na espera máxima falha em vez de enfileirar sem fim.
struct Throttle {
    gap: Duration,
    max_wait: Duration,
    next: Mutex<Option<Instant>>,
}
impl Throttle {
    const fn new(gap: u64, max_wait: u64) -> Self {
        Throttle { gap: Duration::from_millis(gap), max_wait: Duration::from_secs(max_wait), next: Mutex::new(None) }
    }
    fn wait(&self) -> R<()> {
        let delay = {
            let mut next = self.next.lock().unwrap();
            let t = Instant::now();
            let start = next.map_or(t, |n| n.max(t));
            if start - t > self.max_wait {
                return source("Muitos pedidos ao MangaDex. Espere um pouco.");
            }
            *next = Some(start + self.gap);
            start - t
        };
        std::thread::sleep(delay);
        Ok(())
    }
}

type Slot<V> = Arc<Mutex<Option<(Instant, V)>>>;
/// TTL com voo único: pedidos simultâneos da mesma chave geram uma só chamada.
struct Cache<K, V> {
    ttl: Duration,
    size: usize,
    data: LazyLock<Mutex<HashMap<K, Slot<V>>>>,
}
impl<K: Hash + Eq + Clone, V: Clone> Cache<K, V> {
    const fn new(ttl: u64, size: usize) -> Self {
        Cache { ttl: Duration::from_secs(ttl), size, data: LazyLock::new(Default::default) }
    }
    fn get(&self, key: K, load: impl FnOnce() -> R<V>) -> R<V> {
        let slot = {
            let mut data = self.data.lock().unwrap();
            if data.len() >= self.size && !data.contains_key(&key) {
                // sai o mais velho; vaga em carregamento (sem valor ou travada) fica
                let old = data.iter().filter_map(|(k, s)| s.try_lock().ok()?.as_ref().map(|v| (v.0, k.clone()))).min_by_key(|x| x.0);
                if let Some((_, k)) = old {
                    data.remove(&k);
                }
            }
            data.entry(key.clone()).or_default().clone()
        };
        let mut slot = slot.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((until, v)) = &*slot {
            if *until > Instant::now() {
                return Ok(v.clone());
            }
        }
        let v = load().inspect_err(|_| self.drop(&key))?; // falha não ocupa vaga
        *slot = Some((Instant::now() + self.ttl, v.clone()));
        Ok(v)
    }
    fn drop(&self, key: &K) {
        self.data.lock().unwrap().remove(key);
    }
}

#[derive(Clone)]
struct Server {
    base: String,
    hash: String,
    files: Vec<String>,
}

static CALLS: Throttle = Throttle::new(260, 6); // menos de 5/s no geral
static DELIVERIES: Throttle = Throttle::new(1550, 10); // 40/min em at-home
static MANGAS: Cache<String, Value> = Cache::new(600, 200);
static FEEDS: Cache<(String, String), Vec<Row>> = Cache::new(300, 60);
static SERVERS: Cache<String, Server> = Cache::new(600, 30);
static BLOCKED: Mutex<Option<Instant>> = Mutex::new(None);
const PAUSE: &str = "O MangaDex pediu uma pausa. Tente em alguns minutos.";

fn api(path: &str, query: &[(&str, &str)]) -> R<Value> {
    if BLOCKED.lock().unwrap().is_some_and(|t| t > Instant::now()) {
        return source(PAUSE);
    }
    if path.starts_with("/at-home/") {
        DELIVERIES.wait()?;
    }
    CALLS.wait()?;
    let mut r = HTTP.get(format!("{API}{path}")).query_pairs(query.iter().copied()).call().map_err(|_| E::Source("Sem resposta do MangaDex.".into()))?;
    match r.status().as_u16() {
        200 => r.body_mut().with_config().limit(50_000_000).read_json().map_err(|_| E::Source("Resposta inválida do MangaDex.".into())),
        403 | 429 => {
            let until = r.headers().get("X-RateLimit-Retry-After").and_then(|v| v.to_str().ok()?.parse::<f64>().ok()).filter(|t| t.is_finite());
            let pause = until.map_or(60., |t| t - now()).clamp(5., 900.);
            *BLOCKED.lock().unwrap() = Some(Instant::now() + Duration::from_secs_f64(pause));
            source(PAUSE)
        }
        404 => source("Não está mais disponível no MangaDex."),
        s => source(&format!("MangaDex indisponível ({s}).")),
    }
}

/// Os valores voltam do navegador: só entram em URL depois de conferidos.
fn uuid(v: &str) -> R<()> {
    let ok = v.len() == 36 && v.bytes().enumerate().all(|(i, b)| if [8, 13, 18, 23].contains(&i) { b == b'-' } else { matches!(b, b'0'..=b'9' | b'a'..=b'f') });
    if ok { Ok(()) } else { bad("Identificador inválido") }
}
fn lang_ok(v: &str) -> R<()> {
    let low = |s: &str| s.bytes().all(|b| b.is_ascii_lowercase());
    let (a, b) = v.split_once('-').unwrap_or((v, "xx"));
    if a.len() == 2 && low(a) && (2..=3).contains(&b.len()) && low(b) { Ok(()) } else { bad("Identificador inválido") }
}

fn list(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], |a| a)
}
fn fold(s: &str) -> String {
    s.trim().to_lowercase()
}

/// Acha o mangá pelo id do MyAnimeList; sem ele, só aceita título exato e único.
pub fn find(mal_id: i64, names: Vec<String>) -> R<Option<String>> {
    let names = crate::words::unique(names.into_iter().filter(|n| !n.is_empty()).collect());
    let wanted: HashSet<String> = names.iter().map(|n| fold(n)).collect();
    let mut exact = HashSet::new();
    for name in &names {
        for m in list(&api("/manga", &[("title", name), ("limit", "30")])?["data"]) {
            let (a, id) = (&m["attributes"], m["id"].as_str().unwrap_or(""));
            match a["links"]["mal"].as_str().filter(|s| !s.is_empty()) {
                Some(mal) if mal == mal_id.to_string() => return Ok(Some(id.into())),
                Some(_) => {}
                None => {
                    let titles = std::iter::once(&a["title"]).chain(list(&a["altTitles"]));
                    if titles.filter_map(Value::as_object).flat_map(|t| t.values()).filter_map(Value::as_str).any(|t| wanted.contains(&fold(t))) {
                        exact.insert(id.to_string());
                    }
                }
            }
        }
    }
    Ok(if exact.len() == 1 { exact.into_iter().next() } else { None })
}

fn sheet(id: &str) -> R<Value> {
    uuid(id)?;
    MANGAS.get(id.into(), || Ok(api(&format!("/manga/{id}"), &[])?["data"]["attributes"].clone()))
}

/// Só o que as telas usam de uma ficha: autores, etiquetas, site da edição original e capa.
fn card(m: &Value) -> Value {
    let a = &m["attributes"];
    let pick = |lang: &str| std::iter::once(&a["title"]).chain(list(&a["altTitles"])).find_map(|t| t[lang].as_str()).unwrap_or("").to_string();
    let (en, first) = (pick("en"), a["title"].as_object().and_then(|t| t.values().next()?.as_str()).unwrap_or("Sem título"));
    let rel = |kind: &'static str| list(&m["relationships"]).iter().filter(move |r| r["type"] == kind);
    let about = &a["description"];
    json!({"id": m["id"], "title": first, "title_en": en, "title_ja": pick("ja"), "mal": a["links"]["mal"], "raw": a["links"]["raw"],
        "authors": rel("author").map(|r| json!({"id": r["id"], "name": r["attributes"]["name"]})).collect::<Vec<_>>(),
        "tags": list(&a["tags"]).iter().map(|t| &t["attributes"]["name"]["en"]).collect::<Vec<_>>(),
        "langs": a["availableTranslatedLanguages"], "created": a["createdAt"], "year": a["year"], "status": a["status"],
        "cover": rel("cover_art").find_map(|r| r["attributes"]["fileName"].as_str()),
        "description": about["pt-br"].as_str().or(about["en"].as_str())})
}

static CARDS: Cache<String, Value> = Cache::new(6 * 3600, 600);
static FRESH: Cache<usize, Vec<Value>> = Cache::new(6 * 3600, 3);

/// Fichas de uma busca; ficam guardadas para a ficha e a capa não pedirem de novo.
fn cards(query: &[(&str, &str)]) -> R<Vec<Value>> {
    let all = [&[("limit", "100"), ("includes[]", "author"), ("includes[]", "cover_art"), ("contentRating[]", "safe"), ("contentRating[]", "suggestive")], query].concat();
    let out: Vec<Value> = list(&api("/manga", &all)?["data"]).iter().map(card).collect();
    for m in &out {
        CARDS.get(m["id"].as_str().unwrap_or("").into(), || Ok(m.clone()))?;
    }
    Ok(out)
}

pub fn detail(id: &str) -> R<Value> {
    uuid(id)?;
    CARDS.get(id.into(), || Ok(card(&api(&format!("/manga/{id}"), &[("includes[]", "author"), ("includes[]", "cover_art")])?["data"])))
}

pub fn cover(id: &str) -> R<Vec<u8>> {
    let m = detail(id)?;
    let file = m["cover"].as_str().filter(|f| f.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))).ok_or(E::NotFound)?;
    let mut r = HTTP.get(format!("https://uploads.mangadex.org/covers/{id}/{file}.256.jpg")).call().map_err(|_| E::Source("Sem resposta do MangaDex.".into()))?;
    let data = r.body_mut().with_config().limit(5_000_000).read_to_vec().unwrap_or_default();
    if r.status() == 200 && image_type(&data).is_some() { Ok(data) } else { source("Capa indisponível.") }
}

/// Os títulos lidos e o que chegou ao MangaDex há pouco; quem escolhe as sugestões são as telas.
pub fn releases(refs: &[String]) -> R<Value> {
    // um id inválido no histórico não derruba os outros
    let refs: Vec<&String> = refs.iter().filter(|r| uuid(r).is_ok()).collect();
    if refs.is_empty() {
        return Ok(json!({"read": [], "fresh": []}));
    }
    let read = cards(&refs.iter().take(60).map(|r| ("ids[]", r.as_str())).collect::<Vec<_>>())?;
    let mut fresh = vec![];
    let authors: HashSet<&str> = read.iter().flat_map(|m| list(&m["authors"])).filter_map(|a| a["id"].as_str()).collect();
    if !authors.is_empty() {
        let since = (chrono::Utc::now() - chrono::Duration::days(90)).format("%Y-%m-%dT00:00:00").to_string();
        let mut q = vec![("createdAtSince", since.as_str()), ("order[createdAt]", "desc")];
        q.extend(authors.iter().take(60).map(|a| ("authors[]", *a)));
        fresh = cards(&q)?;
    }
    for page in 0..3 {
        fresh.extend(FRESH.get(page, || cards(&[("order[createdAt]", "desc"), ("hasAvailableChapters", "true"), ("offset", &(page * 100).to_string())]))?);
    }
    let mut seen = HashSet::new();
    fresh.retain(|m| seen.insert(m["id"].to_string()));
    Ok(json!({"read": read, "fresh": fresh}))
}

pub fn languages(id: &str) -> R<Vec<String>> {
    let mut out: Vec<String> = list(&sheet(id)?["availableTranslatedLanguages"]).iter().filter_map(|v| Some(v.as_str()?.to_string())).collect();
    out.sort();
    Ok(out)
}

/// Onde comprar ou ler com licença, segundo a ficha do MangaDex.
pub fn official(id: &str) -> R<Vec<Value>> {
    let links = sheet(id)?["links"].clone();
    Ok([("raw", "Edição original"), ("engtl", "Edição em inglês"), ("bw", "BookWalker"), ("ebj", "eBookJapan"), ("amz", "Amazon")].iter().filter_map(|(k, name)| {
        let v = links[*k].as_str().filter(|v| !v.is_empty())?;
        let url = if *k == "bw" { format!("https://bookwalker.jp/{v}") } else { v.to_string() };
        (url.starts_with("https://") || url.starts_with("http://")).then(|| json!({"name": name, "url": url}))
    }).collect())
}

pub fn chapters(id: &str, lang: &str) -> R<Vec<Row>> {
    uuid(id)?;
    lang_ok(lang)?;
    FEEDS.get((id.into(), lang.into()), || load_chapters(id, lang))
}

fn load_chapters(id: &str, lang: &str) -> R<Vec<Row>> {
    let (mut all, mut offset) = (vec![], 0);
    while offset < 10_000 {
        // teto de paginação da API
        let r = api(&format!("/manga/{id}/feed"), &[("translatedLanguage[]", lang), ("order[volume]", "asc"), ("order[chapter]", "asc"),
            ("includes[]", "scanlation_group"), ("includeFuturePublishAt", "0"), ("limit", "500"), ("offset", &offset.to_string())])?;
        let total = r["total"].as_u64().unwrap_or(0) as usize;
        let Value::Array(data) = r["data"].clone() else { break };
        if data.is_empty() {
            break;
        }
        offset += data.len();
        all.extend(data);
        if offset >= total {
            break;
        }
    }
    Ok(readable(&all))
}

fn host(url: &str) -> &str {
    let h = url.trim_start_matches("https://").split(['/', '?', '#']).next().unwrap_or("");
    let h = h.rsplit('@').next().unwrap_or("");
    h.split(':').next().unwrap_or("")
}

/// Um item por número: o legível ganha do que só existe no site da editora.
fn readable(all: &[Value]) -> Vec<Row> {
    let (mut out, mut seen, mut official): (Vec<Row>, HashSet<String>, Vec<Row>) = (vec![], HashSet::new(), vec![]);
    let row = |v: Value| match v { Value::Object(m) => m, _ => unreachable!() };
    for c in all {
        let a = &c["attributes"];
        let n = a["chapter"].as_str().filter(|n| !n.is_empty());
        let (title, url, pages) = (a["title"].as_str().unwrap_or(""), a["externalUrl"].as_str().unwrap_or(""), a["pages"].as_i64().unwrap_or(0));
        if !url.is_empty() {
            if n.is_some() && url.starts_with("https://") && !official.iter().any(|o| o["n"].as_str() == n) {
                let h = host(url);
                official.push(row(json!({"id": c["id"], "n": n, "title": title, "pages": 0, "by": h.strip_prefix("www.").unwrap_or(h), "url": url})));
            }
            continue;
        }
        if a["isUnavailable"] == true || pages == 0 || n.is_some_and(|n| !seen.insert(n.into())) {
            continue;
        }
        let groups: Vec<&str> = list(&c["relationships"]).iter().filter(|x| x["type"] == "scanlation_group").filter_map(|x| x["attributes"]["name"].as_str()).collect();
        out.push(row(json!({"id": c["id"], "n": n, "title": title, "pages": pages, "by": groups.join(" · ")})));
    }
    out.extend(official.into_iter().filter(|c| !seen.contains(str(c, "n"))));
    sort(&mut out);
    out
}

fn sort(list: &mut [Row]) {
    let order = |c: &Row| str(c, "n").parse::<f64>().unwrap_or(f64::INFINITY);
    list.sort_by(|a, b| order(a).total_cmp(&order(b)));
}

/// Preenche os números que faltam em `main` (ou que só existem no site da editora) com os de `extra`.
pub fn merge(main: Vec<Row>, extra: Vec<Row>) -> Vec<Row> {
    let out = |c: &Row| c.contains_key("url");
    let number = |c: &Row| str(c, "n").to_string();
    let have: HashSet<String> = main.iter().filter(|c| !out(c)).map(number).collect();
    let listed: HashSet<String> = main.iter().map(number).collect();
    let add: Vec<Row> = extra.into_iter().filter(|c| !str(c, "n").is_empty() && !have.contains(str(c, "n"))).collect();
    let legible: HashSet<String> = add.iter().filter(|c| !out(c)).map(number).collect();
    let mut all: Vec<Row> = main.into_iter().filter(|c| !(out(c) && legible.contains(str(c, "n")))).collect();
    all.extend(add.into_iter().filter(|c| !out(c) || !listed.contains(str(c, "n"))));
    sort(&mut all);
    all
}

fn server(chapter: &str) -> R<Server> {
    uuid(chapter)?;
    SERVERS.get(chapter.into(), || {
        let r = api(&format!("/at-home/server/{chapter}"), &[("forcePort443", "true")])?;
        let base = r["baseUrl"].as_str().unwrap_or("").to_string();
        // só host e caminho simples: nada de porta, usuário ou consulta
        let plain = base.strip_prefix("https://").is_some_and(|b| b.bytes().all(|c| c.is_ascii_alphanumeric() || b".-_/=".contains(&c)));
        let h = host(&base);
        if !plain || !(h == "uploads.mangadex.org" || h.ends_with(".mangadex.network")) {
            return source("Servidor de imagens desconhecido.");
        }
        let hash = r["chapter"]["hash"].as_str().unwrap_or("").to_string();
        let files: Vec<String> = list(&r["chapter"]["data"]).iter().filter_map(|v| Some(v.as_str()?.to_string())).collect();
        let name_ok = |f: &String| f.split_once('.').is_some_and(|(a, b)| [a, b].iter().all(|p| !p.is_empty() && p.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')));
        if hash.is_empty() || !hash.bytes().all(|b| b.is_ascii_hexdigit()) || !files.iter().all(name_ok) {
            return source("Capítulo inválido.");
        }
        Ok(Server { base, hash, files })
    })
}

pub fn page_count(chapter: &str) -> R<usize> {
    Ok(server(chapter)?.files.len())
}

pub fn image(chapter: &str, n: i64) -> R<Vec<u8>> {
    let s = server(chapter)?;
    let Some(file) = usize::try_from(n - 1).ok().and_then(|i| s.files.get(i)) else { return bad("Página inválida") };
    let url = format!("{}/data/{}/{file}", s.base, s.hash);
    let t = Instant::now();
    let (mut data, mut cached, mut ok) = (vec![], false, false);
    if let Ok(mut r) = HTTP.get(&url).call() {
        cached = r.headers().get("X-Cache").is_some_and(|v| v.as_bytes().starts_with(b"HIT"));
        if let Ok(b) = r.body_mut().with_config().limit(30_000_000).read_to_vec() {
            ok = r.status() == 200 && image_type(&b).is_some();
            data = b;
        }
    }
    if s.base.contains(".mangadex.network") {
        // o protocolo MangaDex@Home pede este retorno sobre os servidores voluntários
        let report = json!({"url": url, "success": ok, "cached": cached, "bytes": data.len(), "duration": t.elapsed().as_millis() as u64});
        std::thread::spawn(move || HTTP.post("https://api.mangadex.network/report").send_json(report).is_ok());
    }
    if !ok {
        SERVERS.drop(&chapter.to_string()); // a próxima tentativa recebe outro servidor
        return source("Página indisponível.");
    }
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(id: &str, n: &str, url: bool) -> Row {
        let mut v = json!({"id": id, "n": n});
        if url {
            v["url"] = "https://x".into();
        }
        v.as_object().unwrap().clone()
    }
    #[test]
    fn falha_nao_ocupa_vaga() {
        let c: Cache<u8, u8> = Cache::new(60, 2);
        assert!((0..9).all(|k| c.get(k, || source("fora do ar")).is_err()));
        assert_eq!(c.data.lock().unwrap().len(), 0);
        assert_eq!(c.get(1, || Ok(7)).unwrap(), 7);
    }
    fn ids(v: Vec<Row>) -> String {
        v.iter().map(|c| str(c, "id")).collect::<Vec<_>>().join(" ")
    }

    #[test]
    fn completa_lacunas_sem_repetir() {
        let r = merge(vec![c("1pt", "1", false), c("3pt", "3", true)], vec![c("1en", "1", false), c("2en", "2", false), c("3en", "3", false), c("10en", "10", true)]);
        assert_eq!(ids(r), "1pt 2en 3en 10en");
    }

    #[test]
    fn um_por_numero_e_oficial_so_sem_legivel() {
        let ch = |id: &str, n: Value, pages: i64, url: Value| json!({"id": id, "attributes": {"chapter": n, "title": null, "pages": pages, "externalUrl": url}, "relationships": []});
        let r = readable(&[ch("a", json!("2"), 5, json!(null)), ch("b", json!("2"), 5, json!(null)), ch("c", json!("2"), 0, json!("https://www.viz.com/x")),
            ch("d", json!("1"), 0, json!("https://www.viz.com/x")), ch("e", json!("3"), 0, json!("javascript:x")), ch("f", json!(null), 4, json!(null)), ch("g", json!("4"), 0, json!(null))]);
        assert_eq!(r[0]["by"], "viz.com");
        assert_eq!(ids(r), "d a f");
    }

    #[test]
    fn ficha_resumida() {
        let m = card(&json!({"id": "x", "attributes": {"title": {"ja-ro": "Sora"}, "altTitles": [{"ja": "空"}, {"en": "Sky"}], "links": {"mal": "7"}, "tags": [{"attributes": {"name": {"en": "Drama"}}}]},
            "relationships": [{"type": "author", "id": "a", "attributes": {"name": "Fulano"}}, {"type": "cover_art", "attributes": {"fileName": "c.jpg"}}]}));
        assert_eq!((&m["title"], &m["title_en"], &m["title_ja"], &m["mal"], &m["cover"]), (&json!("Sora"), &json!("Sky"), &json!("空"), &json!("7"), &json!("c.jpg")));
        assert_eq!((&m["authors"], &m["tags"]), (&json!([{"id": "a", "name": "Fulano"}]), &json!(["Drama"])));
    }

    #[test]
    fn id_invalido_nao_derruba_lancamentos() {
        assert_eq!(releases(&["1828".into()]).unwrap(), json!({"read": [], "fresh": []}));
    }
    #[test]
    fn identificadores_e_host() {
        assert!(uuid("220761ad-77f1-4e59-8a4b-86c1f0653440").is_ok());
        assert!(uuid("220761ad-77f1-4e59-8a4b-86c1f065344/").is_err() && uuid("../x").is_err());
        assert!(lang_ok("pt-br").is_ok() && lang_ok("en").is_ok() && lang_ok("en&x").is_err() && lang_ok("e").is_err());
        assert_eq!(host("https://a@evil.com:1/x.mangadex.network"), "evil.com");
    }

    #[test]
    fn cache_guarda_e_nao_guarda_erro() {
        static C: Cache<String, i32> = Cache::new(60, 2);
        assert!(C.get("a".into(), || source("x")).is_err());
        assert_eq!(C.get("a".into(), || Ok(1)).unwrap(), 1);
        assert_eq!(C.get("a".into(), || panic!()).unwrap(), 1);
        for k in ["b", "c"] {
            C.get(k.into(), || Ok(2)).unwrap();
        }
        assert!(C.data.lock().unwrap().len() <= 2);
    }

    #[test]
    fn fila_recusa_espera_longa() {
        let t = Throttle::new(5000, 1);
        assert!(t.wait().is_ok() && t.wait().is_err());
    }
}
