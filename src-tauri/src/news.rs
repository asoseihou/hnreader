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

/// Primeiro idioma com capítulos legíveis de um título da estante, e a lista atual.
fn newest(id: i64, lang: &str) -> R<(String, Vec<Row>)> {
    let Some(r) = crate::http::editions_ref(id)? else { return Ok((String::new(), vec![])) };
    let list = crate::http::first_readable(&r, lang)?;
    Ok((list.first().map_or("", |c| str(c, "lang")).into(), list))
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
pub fn drop(key: &str, chapter: &str) -> R<()> {
    store::connect()?.execute("DELETE FROM news WHERE key=? AND chapter=?", [key, chapter])?;
    Ok(())
}
pub fn clear() -> R<()> {
    store::connect()?.execute("DELETE FROM news", [])?;
    Ok(())
}

/// Lançamentos do MangaDex e os títulos lidos, para as telas escolherem o que recomendar.
pub fn releases() -> R<Value> {
    let (shelf, past) = (store::library()?, store::history()?);
    let known: Vec<i64> = shelf.iter().map(|r| num(r, "id")).chain(past.iter().filter_map(|r| mal(str(r, "key")))).collect();
    let mut ids: Vec<i64> = past.iter().filter_map(|r| mal(str(r, "key"))).chain(shelf.iter().filter(|r| str(r, "list") != "quero").map(|r| num(r, "id"))).collect();
    let dropped: BTreeSet<i64> = shelf.iter().filter(|r| str(r, "list") == "largado").map(|r| num(r, "id")).collect();
    let mut seen = BTreeSet::new();
    ids.retain(|i| !dropped.contains(i) && seen.insert(*i));
    let mut refs: Vec<String> = past.iter().filter_map(|r| str(r, "key").strip_prefix("ext:mangadex:")).map(String::from).take(20).collect();
    let mut error = None;
    for id in ids.into_iter().take(40) {
        // um título que falha não impede os outros
        match crate::http::editions_ref(id) {
            Ok(r) => refs.extend(r.filter(|r| !refs.contains(r))),
            Err(e) => error = Some(e),
        }
    }
    if let (true, Some(e)) = (refs.is_empty(), error) {
        return Err(e);
    }
    let mut out = dex::releases(&refs)?;
    out["known"] = json!(known);
    Ok(out)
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
    drop("mal:2", "uuid-4").unwrap();
    check_with(|_, _| Ok(("en".into(), vec![json!({"id": "uuid-4", "n": "4"}).as_object().unwrap().clone()])));
    assert!(news().is_empty(), "apagado não volta");
    check_with(|_, _| Ok(("en".into(), vec![json!({"id": "uuid-4b", "n": "4"}).as_object().unwrap().clone()])));
    assert_eq!(news(), ["uuid-4b"]);
    store::save_progress(&json!({"key": "mal:2", "chapter": "uuid-4", "canon": "n:4", "label": "", "lang": "en", "source": "mangadex", "first": 0, "page": 0, "pages": 9})).unwrap();
    assert!(news().is_empty());
    check_with(|_, _| source("fora do ar"));
    assert_eq!(*STATE.lock().unwrap(), (false, Some("fora do ar".into())));
}
