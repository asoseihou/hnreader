//! Avisa quando sai capítulo dos títulos em Lendo, comparando a lista da fonte com a última vista.
use crate::{catalog, dex, store, util::*};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::{collections::BTreeSet, sync::Mutex, time::Duration};

const EVERY: f64 = 6. * 3600.;
static STATE: Mutex<(bool, Option<String>)> = Mutex::new((false, None));

/// Na primeira vez só memoriza; depois, o que não estava na lista é novidade.
fn compare(key: &str, source: &str, lang: &str, chapters: &[Row]) -> R<()> {
    let mut con = store::connect()?;
    let tx = con.transaction()?;
    let old: Option<String> = tx.query_row("SELECT ids FROM known WHERE key=? AND source=? AND lang=?", [key, source, lang], |r| r.get(0)).optional()?;
    let first = old.is_none();
    let mut ids: BTreeSet<String> = old.map(|o| serde_json::from_str(&o)).transpose()?.unwrap_or_default();
    for c in chapters {
        // une com a lista antiga: capítulo que some e volta não vira novidade de novo
        if ids.insert(str(c, "id").into()) && !first {
            let label = if str(c, "n").is_empty() { "Único".into() } else { format!("Cap. {}", str(c, "n")) };
            tx.execute("INSERT OR IGNORE INTO news VALUES(?,?,?,?,?,?)", params![key, str(c, "id"), label, lang, source, now()])?;
        }
    }
    tx.execute("INSERT OR REPLACE INTO known VALUES(?,?,?,?,?)", params![key, source, lang, json!(ids).to_string(), now()])?;
    Ok(tx.commit()?)
}

/// Idioma e capítulos legíveis atuais de um título da estante.
fn newest(id: i64, lang: &str) -> R<(String, Vec<Row>)> {
    let ed = crate::http::editions(id)?;
    let langs: Vec<&str> = ed["langs"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
    let Some(lang) = [lang, "pt-br", "en"].into_iter().find(|l| langs.contains(l)).or(langs.first().copied()) else { return Ok((String::new(), vec![])) };
    let mut list = dex::chapters(ed["ref"].as_str().unwrap_or(""), lang)?;
    list.retain(|c| !c.contains_key("url"));
    Ok((lang.into(), list))
}

pub fn check() {
    check_with(newest)
}
fn check_with(fetch: impl Fn(i64, &str) -> R<(String, Vec<Row>)>) {
    {
        let mut s = STATE.lock().unwrap();
        if s.0 {
            return;
        }
        *s = (true, None);
    }
    let mut error = None;
    let targets = store::connect().and_then(|c| rows(&c, "SELECT l.id, p.lang FROM library l LEFT JOIN progress p ON p.key='mal:'||l.id WHERE l.list='lendo' ORDER BY l.added DESC", []));
    match targets {
        Ok(list) => {
            for t in list {
                let id = num(&t, "id");
                // um título com problema não impede os outros
                let r = fetch(id, str(&t, "lang")).and_then(|(lang, list)| if list.is_empty() { Ok(()) } else { compare(&format!("mal:{id}"), dex::ID, &lang, &list) });
                error = r.err().map(|e| e.to_string()).or(error);
            }
        }
        Err(e) => error = Some(e.to_string()),
    }
    *STATE.lock().unwrap() = (false, error);
}

pub fn watch() {
    loop {
        let last = store::connect().and_then(|c| Ok(c.query_row("SELECT max(checked) FROM known", [], |r| r.get::<_, Option<f64>>(0))?)).ok().flatten().unwrap_or(0.);
        if now() - last > EVERY {
            check();
        }
        std::thread::sleep(Duration::from_secs(1800));
    }
}

fn unread() -> R<Vec<Row>> {
    rows(&store::connect()?, "SELECT * FROM news n WHERE NOT EXISTS(SELECT 1 FROM seen s WHERE s.key=n.key AND s.chapter IN (n.chapter, 'n:'||substr(n.label,6))) \
                              AND NOT EXISTS(SELECT 1 FROM finished f WHERE f.key=n.key AND f.chapter IN (n.chapter, 'n:'||substr(n.label,6))) \
                              ORDER BY found DESC, chapter LIMIT 60", [])
}
pub fn status() -> R<Value> {
    let (running, error) = STATE.lock().unwrap().clone();
    Ok(json!({"running": running, "error": error, "rows": catalog::with_titles(unread()?, |r| mal(str(r, "key")))?}))
}
pub fn clear() -> R<()> {
    store::connect()?.execute("DELETE FROM news", [])?;
    Ok(())
}

#[cfg(test)]
#[test]
fn novidade_so_depois_da_primeira_vez() {
    store::init().unwrap();
    store::set_list(2, "lendo").unwrap();
    let news = || unread().unwrap().iter().map(|r| str(r, "chapter").to_string()).collect::<Vec<_>>();
    for (ids, want) in [(vec!["1", "2"], vec![]), (vec!["1"], vec![]), (vec!["1", "2", "3"], vec!["3"]), (vec!["1", "2", "3"], vec!["3"])] {
        check_with(|_, _| Ok(("en".into(), ids.iter().map(|i| json!({"id": i, "n": i}).as_object().unwrap().clone()).collect())));
        assert_eq!(news(), want);
    }
    store::save_progress(&json!({"key": "mal:2", "chapter": "3", "label": "", "lang": "en", "source": "mangadex", "first": 0, "page": 0, "pages": 9})).unwrap();
    assert!(news().is_empty());
    check_with(|_, _| Ok(("en".into(), vec![json!({"id": "uuid-4", "n": "4"}).as_object().unwrap().clone()])));
    assert_eq!(news(), ["uuid-4"]);
    store::save_progress(&json!({"key": "mal:2", "chapter": "uuid-4", "canon": "n:4", "label": "", "lang": "en", "source": "mangadex", "first": 0, "page": 0, "pages": 9})).unwrap();
    assert!(news().is_empty());
    check_with(|_, _| source("fora do ar"));
    assert_eq!(*STATE.lock().unwrap(), (false, Some("fora do ar".into())));
}
