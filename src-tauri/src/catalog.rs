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

/// Menor número de erros (letra a mais, a menos, trocada ou invertida com a vizinha) para achar `q` dentro de `text`.
fn typos(q: &[char], text: &str) -> usize {
    let (mut before, mut prev): (Vec<usize>, Vec<usize>) = (vec![], (0..=q.len()).collect());
    let (mut best, mut last) = (q.len(), None);
    for c in text.chars().flat_map(char::to_lowercase) {
        let mut row = vec![0; q.len() + 1]; // zero: o trecho pode começar em qualquer ponto do título
        for i in 1..=q.len() {
            row[i] = (prev[i - 1] + usize::from(q[i - 1] != c)).min(prev[i] + 1).min(row[i - 1] + 1);
            if i > 1 && !before.is_empty() && last == Some(q[i - 1]) && q[i - 2] == c {
                row[i] = row[i].min(before[i - 2] + 1);
            }
        }
        best = best.min(row[q.len()]);
        (before, prev, last) = (prev, row, Some(c));
    }
    best
}

/// Títulos mais próximos do que foi digitado, quando a busca exata não acha nada.
fn similar(q: &str) -> R<Vec<i64>> {
    let q: Vec<char> = q.trim().to_lowercase().chars().collect();
    if !(5..=40).contains(&q.len()) {
        return Ok(vec![]);
    }
    let (mut best, mut out) = ((q.len() / 5).min(3), vec![]);
    let con = connect()?;
    let mut st = con.prepare("SELECT id,title,title_en,title_ja FROM manga")?;
    let mut found = st.query([])?;
    while let Some(r) = found.next()? {
        for i in 1..4 {
            let d = r.get_ref(i)?.as_str_or_null().ok().flatten().map_or(usize::MAX, |t| typos(&q, t));
            if d < best {
                out.clear();
                best = d;
            }
            if d == best {
                out.push(r.get(0)?);
                break;
            }
        }
    }
    Ok(out)
}

pub fn search(q: &str, kind: &str, status: &str, genres: &[String], by: &str, page: i64) -> R<Value> {
    let exact = query(q, None, kind, status, genres, by, page)?;
    if exact["total"] != 0 {
        return Ok(exact);
    }
    let mut near = query("", Some(similar(q)?), kind, status, genres, by, page)?;
    near["similar"] = json!(near["total"] != 0);
    Ok(near)
}

fn query(q: &str, ids: Option<Vec<i64>>, kind: &str, status: &str, genres: &[String], by: &str, page: i64) -> R<Value> {
    let (mut cond, mut args): (Vec<String>, Vec<Sql>) = (vec![], vec![]);
    if let Some(ids) = ids {
        cond.push(format!("m.id IN ({})", ids.iter().map(i64::to_string).collect::<Vec<_>>().join(",")));
    }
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

#[cfg(test)]
#[test]
fn acha_com_erro_de_digitacao() {
    let d = |q: &str, t| typos(&q.chars().collect::<Vec<_>>(), t);
    for (q, want) in [("frieren", 0), ("freieren", 1), ("frieen", 1), ("firieren", 1), ("firren", 2), ("ferieren", 1)] {
        assert_eq!(d(q, "Sousou no Frieren"), want, "{q}");
    }
    assert_eq!(d("naurto", "NARUTO"), 1);
    assert_eq!(d("frieren", ""), 7);
}
