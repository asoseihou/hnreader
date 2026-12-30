//! Dados do usuário, separados do catálogo para que atualizar um nunca apague o outro.
use crate::util::*;
use chrono::{Days, Local, NaiveDate};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::{collections::HashMap, path::PathBuf, time::Duration};

pub fn path() -> PathBuf {
    data().join("usuario.db")
}

pub fn connect() -> R<Connection> {
    let con = Connection::open(path())?;
    con.busy_timeout(Duration::from_secs(10))?;
    Ok(con)
}

pub fn init() -> R<()> {
    let con = connect()?;
    con.query_row("PRAGMA journal_mode=WAL", [], |_| Ok(()))?;
    con.execute_batch(
        "CREATE TABLE IF NOT EXISTS library(id INTEGER PRIMARY KEY, list TEXT NOT NULL, added REAL NOT NULL);
         CREATE TABLE IF NOT EXISTS progress(key TEXT PRIMARY KEY, chapter TEXT NOT NULL, label TEXT NOT NULL,
            lang TEXT NOT NULL, source TEXT NOT NULL, page INTEGER NOT NULL, pages INTEGER NOT NULL, updated REAL NOT NULL,
            n INTEGER, total INTEGER, canon TEXT);
         CREATE TABLE IF NOT EXISTS seen(key TEXT, chapter TEXT, page INTEGER, day TEXT,
            PRIMARY KEY(key, chapter, page)) WITHOUT ROWID;
         CREATE TABLE IF NOT EXISTS finished(key TEXT, chapter TEXT, day TEXT, PRIMARY KEY(key, chapter)) WITHOUT ROWID;
         CREATE TABLE IF NOT EXISTS source_match(source TEXT, id INTEGER, ref TEXT, checked REAL NOT NULL, PRIMARY KEY(source, id));
         CREATE TABLE IF NOT EXISTS vocab(term TEXT, reading TEXT, meaning TEXT, sentence TEXT, start INTEGER, end INTEGER,
            origin TEXT, page INTEGER, img TEXT, box TEXT, times INTEGER, added REAL, anki INTEGER, PRIMARY KEY(term, reading));
         CREATE TABLE IF NOT EXISTS setting(name TEXT PRIMARY KEY, value TEXT);
         CREATE TABLE IF NOT EXISTS known(key TEXT, source TEXT, lang TEXT, ids TEXT NOT NULL, checked REAL NOT NULL,
            PRIMARY KEY(key, source, lang)) WITHOUT ROWID;
         CREATE TABLE IF NOT EXISTS news(key TEXT, chapter TEXT, label TEXT, lang TEXT, source TEXT, found REAL,
            PRIMARY KEY(key, chapter)) WITHOUT ROWID;",
    )?;
    // bancos da versão em Python anteriores à 0.3
    let have: Vec<String> = rows(&con, "PRAGMA table_info(progress)", [])?.iter().map(|r| str(r, "name").into()).collect();
    for col in ["n", "total"] {
        if !have.iter().any(|h| h == col) {
            con.execute(&format!("ALTER TABLE progress ADD COLUMN {col} INTEGER"), [])?;
        }
    }
    for col in ["canon", "title"] {
        if !have.iter().any(|h| h == col) {
            con.execute(&format!("ALTER TABLE progress ADD COLUMN {col} TEXT"), [])?;
        }
    }
    Ok(())
}

pub fn set_list(id: i64, name: &str) -> R<()> {
    let con = connect()?;
    if name.is_empty() {
        con.execute("DELETE FROM library WHERE id=?", [id])?;
    } else if ["lendo", "quero", "pausado", "largado", "lido"].contains(&name) {
        con.execute("INSERT INTO library VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET list=excluded.list", params![id, name, now()])?;
    } else {
        return bad("Lista inválida");
    }
    Ok(())
}

pub fn library() -> R<Vec<Row>> {
    rows(&connect()?, "SELECT l.id,l.list,p.label,p.page,p.pages,p.n,p.total FROM library l \
                       LEFT JOIN progress p ON p.key='mal:'||l.id ORDER BY l.added DESC", [])
}

fn key_ok(k: &str) -> bool {
    if let Some(id) = k.strip_prefix("mal:") {
        return (1..=9).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_digit());
    }
    if let Some(rest) = k.strip_prefix("ext:") {
        let Some((source, id)) = rest.split_once(':') else { return false };
        return (1..=30).contains(&source.len())
            && source.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
            && (1..=300).contains(&id.chars().count())
            && !id.contains('\n')
            && !id.contains('\r');
    }
    k.strip_prefix("local:").is_some_and(|v| (1..=400).contains(&v.chars().count()) && !v.contains('\n'))
}

/// first..page são as páginas visíveis (duas na página dupla).
pub fn save_progress(d: &Value) -> R<()> {
    let (key, chapter) = (text(d, "key", 500)?, text(d, "chapter", 400)?);
    let (first, page, pages) = (int(d, "first")?, int(d, "page")?, int(d, "pages")?);
    let part = |k| d.get(k).and_then(to_int).filter(|v| *v != 0);
    let (n, total) = part("n").zip(part("total")).unzip();
    if !key_ok(&key) || !(0 <= first && first <= page && page < pages && pages <= 5000) || page - first > 1
        || n.is_some_and(|n| n < 1 || n > total.unwrap()) {
        return bad("Progresso inválido");
    }
    let mut con = connect()?;
    let tx = con.transaction()?;
    // Identidade comum do capítulo entre fontes (ex.: "n:147"); ausente em chamadas antigas.
    let canon = match d.get("canon") {
        Some(Value::String(s)) => {
            let s = cut(s.trim(), 120);
            (!s.is_empty() && !s.contains('\n') && !s.contains('\r')).then_some(s)
        }
        _ => None,
    };
    let mark = canon.as_deref().unwrap_or(&chapter);
    if canon.is_some() {
        // leituras antigas, guardadas pelo id, passam para o número: reler não conta de novo
        for t in ["seen", "finished"] {
            tx.execute(&format!("UPDATE OR IGNORE {t} SET chapter=? WHERE key=? AND chapter=?"), params![mark, key, chapter])?;
            tx.execute(&format!("DELETE FROM {t} WHERE key=? AND chapter=?"), params![key, chapter])?;
        }
    }
    // fora do catálogo só a tela sabe o nome; ela manda "Nome (grupo, fonte)"
    let title = d["title"].as_str().filter(|_| key.starts_with("ext:")).map(|t| cut(t.strip_suffix(')').and_then(|s| s.rsplit_once(" (")).map_or(t, |s| s.0), 300));
    tx.execute("INSERT OR REPLACE INTO progress(key,chapter,label,lang,source,page,pages,updated,n,total,canon,title) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        params![key, chapter, text(d, "label", 200)?, text(d, "lang", 10)?, text(d, "source", 30)?, page, pages, now(), n, total, canon, title])?;
    for p in first..=page {
        tx.execute("INSERT OR IGNORE INTO seen VALUES(?,?,?,date('now','localtime'))", params![key, mark, p])?;
    }
    if page == pages - 1 {
        tx.execute("INSERT INTO finished VALUES(?,?,date('now','localtime')) ON CONFLICT(key,chapter) DO UPDATE SET day=excluded.day WHERE day=''", params![key, mark])?;
    }
    Ok(tx.commit()?)
}

/// Marca como lidos os capítulos lidos fora do app. O dia vazio os separa das leituras de verdade:
/// não contam na meta nem no Wrapped, e uma nova marcação troca a anterior. Lista vazia desmarca.
pub fn mark_read(d: &Value) -> R<()> {
    let key = text(d, "key", 500)?;
    let marks: Option<Vec<&str>> = field(d, "marks")?.as_array().map(|a| a.iter().filter_map(Value::as_str).collect());
    let Some(marks) = marks.filter(|m| m.len() <= 10_000 && m.iter().all(|c| (1..=400).contains(&c.len()))) else { return bad("Capítulos inválidos") };
    if !key_ok(&key) {
        return bad("Título inválido");
    }
    let mut con = connect()?;
    let tx = con.transaction()?;
    tx.execute("DELETE FROM finished WHERE key=? AND day=''", [&key])?;
    for m in &marks {
        tx.execute("INSERT OR IGNORE INTO finished VALUES(?,?,'')", [&key, *m])?;
    }
    if let Some(last) = marks.last() {
        let (n, total, pages) = (int(d, "n")?, int(d, "total")?, int(d, "pages")?.clamp(1, 5000));
        if n < 1 || n > total {
            return bad("Progresso inválido");
        }
        tx.execute("INSERT OR REPLACE INTO progress(key,chapter,label,lang,source,page,pages,updated,n,total,canon) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            params![key, text(d, "chapter", 400)?, text(d, "label", 200)?, text(d, "lang", 10)?, text(d, "source", 30)?, pages - 1, pages, now(), n, total, last])?;
    } else {
        // a posição só fica se for de uma leitura feita aqui
        tx.execute("DELETE FROM progress WHERE key=?1 AND NOT EXISTS(SELECT 1 FROM seen WHERE key=?1 AND chapter IN (progress.chapter, progress.canon))", [&key])?;
    }
    Ok(tx.commit()?)
}

pub fn progress(key: &str) -> R<Option<Row>> {
    Ok(rows(&connect()?, "SELECT * FROM progress WHERE key=?", [key])?.pop())
}
pub fn history() -> R<Vec<Row>> {
    rows(&connect()?, "SELECT * FROM progress ORDER BY updated DESC LIMIT 200", [])
}

/// Páginas já vistas por capítulo e os capítulos terminados.
pub fn chapters_read(key: &str) -> R<Value> {
    let con = connect()?;
    let seen: Row = rows(&con, "SELECT chapter, count(*) c FROM seen WHERE key=? GROUP BY chapter", [key])?
        .iter().map(|r| (str(r, "chapter").to_string(), r["c"].clone())).collect();
    let done: Vec<Value> = rows(&con, "SELECT chapter FROM finished WHERE key=?", [key])?.into_iter().map(|r| r["chapter"].clone()).collect();
    Ok(json!({"seen": seen, "done": done}))
}

// ---------- vocabulário ----------
/// Guarda a palavra consultada; repetir a consulta só aumenta a contagem e mantém a primeira frase.
pub fn save_word(d: &Value) -> R<()> {
    let term = text(d, "term", 100)?;
    if term.is_empty() {
        return bad("Palavra vazia");
    }
    let cells: Option<Vec<i64>> = field(d, "box")?.as_array().map(|b| b.iter().take(4).filter_map(to_int).collect());
    let Some(cells) = cells.filter(|b| b.len() == 4) else { return bad("Recorte inválido") };
    connect()?.execute("INSERT INTO vocab VALUES(?,?,?,?,?,?,?,?,?,?,1,?,0) ON CONFLICT(term,reading) DO UPDATE SET times=times+1",
        params![term, text(d, "reading", 100)?, text(d, "meaning", 2000)?, text(d, "sentence", 500)?, int(d, "start")?, int(d, "end")?,
            text(d, "id", 400)?, int(d, "page")?, text(d, "img", 400)?, json!(cells).to_string(), now()])?;
    Ok(())
}

pub fn words() -> R<Vec<Row>> {
    let mut out = rows(&connect()?, "SELECT * FROM vocab ORDER BY added DESC LIMIT 1000", [])?;
    for r in &mut out {
        let v = serde_json::from_str(str(r, "box")).unwrap_or(Value::Null); // uma palavra estragada não esconde as outras
        r.insert("box".into(), v);
    }
    Ok(out)
}
pub fn word_done(term: &str, reading: &str) -> R<()> {
    connect()?.execute("UPDATE vocab SET anki=1 WHERE term=? AND reading=?", [term, reading])?;
    Ok(())
}
pub fn drop_word(term: &str, reading: &str) -> R<()> {
    connect()?.execute("DELETE FROM vocab WHERE term=? AND reading=?", [term, reading])?;
    Ok(())
}

// ---------- meta diária ----------
pub fn set_goal(pages: i64) -> R<()> {
    if !(0..=2000).contains(&pages) {
        return bad("Meta entre 0 e 2000 páginas");
    }
    connect()?.execute("INSERT OR REPLACE INTO setting VALUES('goal',?)", [pages.to_string()])?;
    Ok(())
}

/// Páginas novas de hoje e dias seguidos com a meta cumprida; hoje só conta depois de cumprida.
pub fn today(day: Option<NaiveDate>) -> R<Value> {
    let day = day.unwrap_or_else(|| Local::now().date_naive());
    let con = connect()?;
    let goal: i64 = con.query_row("SELECT value FROM setting WHERE name='goal'", [], |r| r.get::<_, String>(0)).optional()?
        .and_then(|v| v.parse().ok()).unwrap_or(0);
    let per_day: HashMap<String, i64> = rows(&con, "SELECT day, count(*) n FROM seen GROUP BY day", [])?
        .iter().map(|r| (str(r, "day").to_string(), num(r, "n"))).collect();
    let on = |d: NaiveDate| per_day.get(&d.to_string()).copied().unwrap_or(0);
    let mut streak = 0;
    if goal > 0 {
        let mut d = if on(day) >= goal { day } else { day - Days::new(1) };
        while on(d) >= goal {
            streak += 1;
            d = d - Days::new(1);
        }
    }
    Ok(json!({"goal": goal, "pages": on(day), "streak": streak}))
}

/// Lembra o par título→fonte; um "não achei" vale por 7 dias.
pub fn matched(source: &str, id: i64, find: impl FnOnce() -> R<Option<String>>) -> R<Option<String>> {
    let hit: Option<(Option<String>, f64)> = connect()?
        .query_row("SELECT ref, checked FROM source_match WHERE source=? AND id=?", params![source, id], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
    if let Some((r, checked)) = hit {
        if r.is_some() || now() - checked < 7. * 86400. {
            return Ok(r);
        }
    }
    let r = find()?;
    connect()?.execute("INSERT OR REPLACE INTO source_match VALUES(?,?,?,?)", params![source, id, r, now()])?;
    Ok(r)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(page: i64) -> Value {
        json!({"key": "mal:2", "chapter": "c", "label": "Cap. 1", "lang": "en", "source": "mangadex", "first": page, "page": page, "pages": 3, "n": 1, "total": 9})
    }

    #[test]
    fn progresso_e_limites() {
        init().unwrap();
        for p in [0, 1, 1, 2] {
            save_progress(&at(p)).unwrap();
        }
        assert_eq!(chapters_read("mal:2").unwrap(), json!({"seen": {"c": 3}, "done": ["c"]}));
        assert_eq!(progress("mal:2").unwrap().unwrap()["n"], 1);
        for (k, v) in [("page", json!(3)), ("first", json!(-1)), ("key", json!("x:1")), ("key", json!("mal:1x")), ("n", json!(10)), ("pages", json!(9999))] {
            let mut d = at(0);
            d[k] = v;
            assert!(save_progress(&d).is_err(), "{k}");
        }
        set_list(2, "lendo").unwrap();
        assert_eq!(library().unwrap()[0]["label"], "Cap. 1");
        assert!(set_list(2, "outra").is_err());
        let mut d = at(0);
        (d["key"], d["title"]) = (json!("ext:mangadex:x"), json!("Nome (2) (Grupo, MangaDex)"));
        save_progress(&d).unwrap();
        assert_eq!(progress("ext:mangadex:x").unwrap().unwrap()["title"], "Nome (2)");
    }

    #[test]
    fn capitulo_de_outra_fonte_conta_como_o_mesmo() {
        init().unwrap();
        let mut a = at(2);
        a["chapter"] = json!("pill-1");
        a["canon"] = json!("n:1");
        a["source"] = json!("mangapill");
        save_progress(&a).unwrap();
        let mut b = at(0);
        b["chapter"] = json!("dex-1");
        b["canon"] = json!("n:1");
        b["pages"] = json!(4);
        b["source"] = json!("mangadex");
        b["page"] = json!(1);
        save_progress(&b).unwrap();
        assert_eq!(chapters_read("mal:2").unwrap(), json!({"seen": {"n:1": 3}, "done": ["n:1"]}));
        let p = progress("mal:2").unwrap().unwrap();
        assert_eq!((&p["chapter"], &p["canon"], &p["source"]), (&json!("dex-1"), &json!("n:1"), &json!("mangadex")));
        assert_eq!(store_count("progress"), 1);
        assert_eq!(store_count("finished"), 1);
        assert_eq!(store_count("seen"), 3);
    }
    fn store_count(table: &str) -> i64 {
        connect().unwrap().query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn mesmo_capitulo_em_outra_edicao_conta_uma_vez() {
        init().unwrap();
        for p in 0..3 {
            save_progress(&at(p)).unwrap(); // leitura antiga, só com o id
        }
        let mut d = at(0);
        d["canon"] = json!("n:1");
        save_progress(&d).unwrap();
        let want = json!({"seen": {"n:1": 3}, "done": ["n:1"]});
        assert_eq!(chapters_read("mal:2").unwrap(), want);
        d["chapter"] = json!("outro-idioma");
        save_progress(&d).unwrap();
        assert_eq!(chapters_read("mal:2").unwrap(), want);
        assert_eq!(progress("mal:2").unwrap().unwrap()["canon"], "n:1");
    }

    #[test]
    fn marca_ate_onde_ja_leu() {
        init().unwrap();
        for p in 0..3 {
            let mut d = at(p);
            d["canon"] = json!("n:1");
            save_progress(&d).unwrap();
        }
        let until = |n: usize| {
            let marks: Vec<_> = (1..=n).map(|i| format!("n:{i}")).collect();
            mark_read(&json!({"key": "mal:2", "marks": marks, "chapter": format!("c{n}"), "label": "x", "lang": "en", "source": "mangadex", "pages": 0, "n": n, "total": 9}))
        };
        let done = || chapters_read("mal:2").unwrap()["done"].as_array().unwrap().len();
        let counted = || connect().unwrap().query_row("SELECT count(*) FROM finished WHERE day<>''", [], |r| r.get::<_, i64>(0)).unwrap();
        until(5).unwrap();
        assert_eq!((done(), counted(), store_count("seen")), (5, 1, 3));
        assert_eq!(progress("mal:2").unwrap().unwrap()["canon"], "n:5");
        until(3).unwrap(); // corrigir para menos desfaz só as marcações
        assert_eq!(done(), 3);
        let mut d = at(2);
        d["canon"] = json!("n:3");
        save_progress(&d).unwrap(); // ler de verdade passa a contar
        assert_eq!((done(), counted()), (3, 2));
        until(5).unwrap();
        mark_read(&json!({"key": "mal:2", "marks": []})).unwrap();
        assert_eq!(done(), 2);
        assert!(progress("mal:2").unwrap().is_none());
        assert!(mark_read(&json!({"key": "x:1", "marks": []})).is_err());
        assert!(mark_read(&json!({"key": "mal:2", "marks": [""]})).is_err());
    }

    #[test]
    fn meta_e_sequencia() {
        init().unwrap();
        set_goal(2).unwrap();
        for (day, n) in [("2026-03-01", 2), ("2026-03-02", 3), ("2026-03-03", 1)] {
            for p in 0..n {
                connect().unwrap().execute("INSERT INTO seen VALUES('mal:2',?,?,?)", params![day, p, day]).unwrap();
            }
        }
        let on = |d| today(NaiveDate::from_ymd_opt(2026, 3, d)).unwrap();
        assert_eq!(on(3), json!({"goal": 2, "pages": 1, "streak": 2})); // hoje ainda dá tempo
        assert_eq!((on(2)["streak"].clone(), on(5)["streak"].clone()), (json!(2), json!(0)));
    }

    #[test]
    fn vocabulario() {
        init().unwrap();
        let mut w = json!({"term": "行く", "reading": "いく", "meaning": "1. to go", "sentence": "学校に行く", "start": 3, "end": 5, "id": "S/v1", "page": 1, "img": "1.png", "box": [1, 2, 3, 4]});
        save_word(&w).unwrap();
        w["sentence"] = "outra".into();
        save_word(&w).unwrap();
        word_done("行く", "いく").unwrap();
        let r = &words().unwrap()[0];
        assert_eq!((&r["times"], &r["sentence"], &r["anki"], &r["box"]), (&json!(2), &json!("学校に行く"), &json!(1), &json!([1, 2, 3, 4])));
        drop_word("行く", "いく").unwrap();
        assert!(words().unwrap().is_empty());
    }

    #[test]
    fn nao_achei_e_lembrado() {
        init().unwrap();
        assert_eq!(matched("f", 1, || Ok(None)).unwrap(), None);
        assert_eq!(matched("f", 1, || panic!("não devia procurar de novo")).unwrap(), None);
        assert!(matched("f", 2, || source("fora do ar")).is_err());
        assert_eq!(matched("f", 2, || Ok(Some("x".into()))).unwrap().as_deref(), Some("x"));
    }
}
