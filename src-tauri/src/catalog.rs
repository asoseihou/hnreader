//! Catálogo instalado com o app (dataset do Kaggle, CC BY 4.0) e as capas, repassadas sem guardar cópia.
use crate::util::*;
use rusqlite::{params_from_iter, types::Value as Sql, Connection};
use serde_json::{json, Value};
use std::{collections::HashMap, sync::LazyLock};

const PAGE: i64 = 36;

pub fn connect() -> R<Connection> {
    readonly("catalogo.db")
}

fn order(name: &str) -> &'static str {
    match name {
        "score" => "m.score DESC, m.members DESC",
        "az" => "m.title COLLATE NOCASE",
        "az_en" => "COALESCE(NULLIF(m.title_en,''),m.title) COLLATE NOCASE",
        "az_ja" => "COALESCE(NULLIF(m.title_ja,''),m.title)",
        "new" => "m.year DESC, m.members DESC",
        _ => "m.members DESC",
    }
}

pub fn search(q: &str, kind: &str, status: &str, genres: &[String], by: &str, page: i64) -> R<Value> {
    let (mut cond, mut args): (Vec<String>, Vec<Sql>) = (vec![], vec![]);
    let q = cut(q.trim(), 200);
    if q.chars().count() >= 3 {
        cond.push("m.id IN (SELECT rowid FROM names WHERE names MATCH ?)".into());
        args.push(format!("\"{}\"", q.replace('"', "\"\"")).into());
    } else if !q.is_empty() {
        // o índice trigram não cobre termos de 1 ou 2 letras (ex.: 銀魂)
        cond.push("m.id IN (SELECT id FROM manga WHERE instr(lower(title),lower(?)) OR instr(lower(title_en),lower(?)) OR instr(title_ja,?))".into());
        args.extend((0..3).map(|_| q.clone().into()));
    }
    for (col, v) in [("type", kind), ("status", status)] {
        if !v.is_empty() {
            cond.push(format!("m.{col}=?"));
            args.push(v.to_string().into());
        }
    }
    for g in genres.iter().take(10) {
        cond.push("m.id IN (SELECT id FROM genre WHERE name=?)".into());
        args.push(g.clone().into());
    }
    let from = format!(" FROM manga m{}{}", if cond.is_empty() { "" } else { " WHERE " }, cond.join(" AND "));
    let page = page.clamp(0, 100_000);
    let con = connect()?;
    let total: i64 = con.query_row(&format!("SELECT count(*){from}"), params_from_iter(&args), |r| r.get(0))?;
    args.push((page * PAGE).into());
    let found = rows(&con, &format!("SELECT m.id,m.title,m.title_en,m.title_ja,m.type,m.status,m.score,m.cover,m.year,m.members,m.genres{from} \
                                     ORDER BY {}, m.id LIMIT {PAGE} OFFSET ?", order(by)), params_from_iter(&args))?;
    Ok(json!({"total": total, "page": page, "size": PAGE, "rows": found}))
}

pub fn facets() -> R<Value> {
    let con = connect()?;
    let col = |sql: &str| -> R<Vec<Value>> { Ok(rows(&con, sql, [])?.into_iter().map(|r| r["v"].clone()).collect()) };
    Ok(json!({"types": col("SELECT type v FROM manga WHERE type<>'' GROUP BY type ORDER BY count(*) DESC")?,
              "statuses": col("SELECT status v FROM manga WHERE status<>'' GROUP BY status ORDER BY count(*) DESC")?,
              "genres": col("SELECT DISTINCT name v FROM genre ORDER BY name")?}))
}

/// Mapa id -> linha completa.
pub fn get(ids: &[i64]) -> R<HashMap<i64, Row>> {
    let con = connect()?;
    let mut out = HashMap::new();
    for part in ids.chunks(500) {
        let marks = vec!["?"; part.len()].join(",");
        for r in rows(&con, &format!("SELECT * FROM manga WHERE id IN ({marks})"), params_from_iter(part))? {
            out.insert(num(&r, "id"), r);
        }
    }
    Ok(out)
}
pub fn one(id: i64) -> R<Row> {
    get(&[id])?.remove(&id).ok_or(E::NotFound)
}

/// Junta título e capa às linhas do usuário; itens locais ficam sem capa.
pub fn with_titles(mut list: Vec<Row>, id: impl Fn(&Row) -> Option<i64>) -> R<Vec<Row>> {
    let info = get(&list.iter().filter_map(&id).collect::<Vec<_>>())?;
    for r in &mut list {
        if let Some(m) = id(r).and_then(|i| info.get(&i)) {
            for k in ["title", "title_en", "title_ja", "cover", "type"] {
                r.insert(k.into(), m[k].clone());
            }
        }
    }
    Ok(list)
}

pub fn cover(id: i64, large: bool) -> R<Vec<u8>> {
    static HTTP: LazyLock<ureq::Agent> = LazyLock::new(|| agent(15));
    let m = one(id)?;
    let Some((stem, ext)) = str(&m, "cover").rsplit_once('.').filter(|(s, _)| s.starts_with("https://cdn.myanimelist.net/")) else { return Err(E::NotFound) };
    let mut r = HTTP.get(format!("{stem}{}.{ext}", if large { "l" } else { "" })).call().map_err(|_| E::Source("Sem resposta do MyAnimeList.".into()))?;
    if r.status() == 404 {
        return Err(E::NotFound);
    }
    let data = r.body_mut().with_config().limit(5_000_000).read_to_vec().unwrap_or_default();
    if r.status() != 200 || image_type(&data).is_none() {
        return source("Capa indisponível.");
    }
    Ok(data)
}
