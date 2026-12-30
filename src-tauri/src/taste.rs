//! Match (recomendação por escolhas) e Wrapped (retrospectiva de leitura).
use crate::{catalog, store, util::*};
use chrono::{Datelike, Local, NaiveDate};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};

fn pool(limit: i64) -> R<Vec<Row>> {
    rows(&catalog::connect()?, "SELECT id,title,title_en,title_ja,type,score,members,cover,genres,authors FROM manga \
                                WHERE cover IS NOT NULL AND genres<>'' ORDER BY members DESC LIMIT ?", [limit])
}
fn tags(m: &Row) -> HashSet<&str> {
    str(m, "genres").split('|').collect()
}

/// Pares de títulos conhecidos com poucos gêneros em comum, para cada escolha dizer algo.
pub fn pairs() -> R<Vec<Value>> {
    let mut list = pool(300)?;
    for i in (1..list.len()).rev() {
        let r = u32::from_le_bytes(random(4).try_into().unwrap()) as usize % (i + 1);
        list.swap(i, r);
    }
    let mut out = vec![];
    while out.len() < 6 {
        let Some(a) = list.pop() else { break };
        let likeness = |m: &Row| {
            let (x, y) = (tags(&a), tags(m));
            x.intersection(&y).count() as f64 / x.union(&y).count() as f64
        };
        let Some(i) = (0..list.len().min(40)).min_by(|&i, &j| likeness(&list[i]).total_cmp(&likeness(&list[j]))) else { break };
        let b = list.remove(i);
        out.push(json!([a, b]));
    }
    Ok(out)
}

/// picks: [[escolhido, recusado], ...]. Gêneros raros pesam mais que os comuns.
pub fn recommend(picks: &Value) -> R<Vec<Row>> {
    let list = picks.as_array().filter(|p| (1..=20).contains(&p.len())).ok_or(E::Bad("Escolha pelo menos um título".into()))?;
    let picks: Option<Vec<(i64, i64)>> = list.iter().map(|p| Some((to_int(p.get(0)?)?, to_int(p.get(1)?)?))).collect();
    let Some(picks) = picks else { return bad("Escolha inválida") };
    let all = pool(4000)?;
    let by_id: HashMap<i64, &Row> = all.iter().map(|m| (num(m, "id"), m)).collect();
    let mut freq: HashMap<&str, f64> = HashMap::new();
    for g in all.iter().flat_map(tags) {
        *freq.entry(g).or_default() += 1.;
    }
    let mut want: HashMap<&str, f64> = HashMap::new();
    for (win, lose) in &picks {
        for (id, weight) in [(win, 1.), (lose, -0.5)] {
            for g in by_id.get(id).map(|m| tags(m)).unwrap_or_default() {
                *want.entry(g).or_default() += weight * (all.len() as f64 / freq[g]).ln();
            }
        }
    }
    let mut known: HashSet<i64> = picks.iter().flat_map(|p| [p.0, p.1]).collect();
    known.extend(store::library()?.iter().map(|r| num(r, "id")));
    known.extend(store::history()?.iter().filter_map(|r| mal(str(r, "key"))));
    // títulos derivados (spin-offs) têm o mesmo autor; um por autor deixa a lista variada
    let mut authors: HashSet<&str> = known.iter().filter_map(|i| by_id.get(i)).map(|m| str(m, "authors")).collect();
    let weight = |g: &str| want.get(g).copied().unwrap_or(0.);
    let mut ranked: Vec<(f64, &Row)> = all.iter().filter(|m| !known.contains(&num(m, "id"))).map(|m| {
        let t = tags(m);
        let score = m["score"].as_f64().filter(|s| *s != 0.).unwrap_or(6.);
        (t.iter().map(|g| weight(g)).sum::<f64>() / (t.len() as f64).sqrt() * score / 10., m)
    }).collect();
    ranked.sort_by(|a, b| b.0.total_cmp(&a.0));
    let mut out = vec![];
    for (_, m) in ranked {
        if !authors.insert(str(m, "authors")) {
            continue;
        }
        let mut why: Vec<&str> = tags(m).into_iter().filter(|g| weight(g) > 0.).collect();
        why.sort_by(|a, b| weight(b).total_cmp(&weight(a)).then(a.cmp(b)));
        why.truncate(3);
        let mut m = m.clone();
        m.insert("why".into(), json!(why));
        out.push(m);
        if out.len() == 3 {
            break;
        }
    }
    Ok(out)
}

/// Maior sequência de dias seguidos; `days` em ordem.
fn streak<'a>(days: impl Iterator<Item = &'a String>) -> i64 {
    let (mut best, mut run, mut last) = (0, 0, None::<NaiveDate>);
    for d in days.filter_map(|d| d.parse::<NaiveDate>().ok()) {
        run = if last.and_then(|l| l.succ_opt()) == Some(d) { run + 1 } else { 1 };
        best = best.max(run);
        last = Some(d);
    }
    best
}

pub fn wrapped(period: &str) -> R<Value> {
    let today = Local::now().date_naive();
    let since = match period {
        "mes" => today.with_day(1).unwrap().to_string(),
        "ano" => format!("{:04}-01-01", today.year()),
        "tudo" => "0001-01-01".into(),
        _ => return bad("Período inválido"),
    };
    let con = store::connect()?;
    let per_day: BTreeMap<String, i64> = rows(&con, "SELECT day, count(*) n FROM seen WHERE day>=? GROUP BY day", [&since])?
        .iter().map(|r| (str(r, "day").into(), num(r, "n"))).collect();
    let per_key = rows(&con, "SELECT key, count(*) n FROM seen WHERE day>=? GROUP BY key ORDER BY n DESC", [&since])?;
    let count = |sql: &str| con.query_row(sql, [&since], |r| r.get::<_, i64>(0));
    let opened = count("SELECT count(*) FROM (SELECT DISTINCT key, chapter FROM seen WHERE day>=?)")?;
    let finished = count("SELECT count(*) FROM finished WHERE day>=?")?;
    let info = catalog::get(&per_key.iter().filter_map(|r| mal(str(r, "key"))).collect::<Vec<_>>())?;
    let (mut genres, mut top): (Vec<(String, i64)>, Vec<Value>) = (vec![], vec![]);
    for r in &per_key {
        let m = mal(str(r, "key")).and_then(|i| info.get(&i));
        for g in m.map(|m| str(m, "genres")).unwrap_or("").split('|').filter(|g| !g.is_empty()) {
            match genres.iter_mut().find(|x| x.0 == g) {
                Some(x) => x.1 += num(r, "n"),
                None => genres.push((g.into(), num(r, "n"))),
            }
        }
        if top.len() < 5 {
            let mut t = json!({"key": r["key"], "pages": r["n"]});
            for k in ["title", "title_en", "title_ja", "cover"] {
                if let Some(m) = m {
                    t[k] = m[k].clone();
                }
            }
            top.push(t);
        }
    }
    genres.sort_by_key(|g| -g.1);
    genres.truncate(5);
    let mut bars: BTreeMap<&str, i64> = BTreeMap::new();
    for (d, n) in &per_day {
        *bars.entry(if period == "mes" { d } else { d.get(..7).unwrap_or(d) }).or_default() += n;
    }
    Ok(json!({"pages": per_day.values().sum::<i64>(), "days": per_day.len(), "streak": streak(per_day.keys()), "titles": per_key.len(),
              "opened": opened, "finished": finished, "genres": genres, "top": top, "bars": bars.into_iter().collect::<Vec<_>>()}))
}

#[cfg(test)]
#[test]
fn sequencia_atravessa_o_mes() {
    let d: Vec<String> = ["2026-01-30", "2026-01-31", "2026-02-01", "2026-02-03"].map(String::from).into();
    assert_eq!((streak(d.iter()), streak([].iter())), (3, 0));
}
