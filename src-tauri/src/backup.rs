//! Cópia diária dos dados do usuário, com exportar e restaurar.
use crate::{store, util::*};
use chrono::Local;
use rusqlite::{backup::Backup, params_from_iter, types::Value as Sql, Connection};
use serde_json::{json, Value};
use std::{collections::HashMap, fs, path::{Path, PathBuf}, time::Duration};

const KEEP: usize = 14;
pub const MAX: usize = 200_000_000;
const TABLES: [&str; 9] = ["library", "progress", "seen", "finished", "source_match", "known", "news", "vocab", "setting"];

fn folder() -> PathBuf {
    data().join("backup")
}
/// API de backup do SQLite: cópia consistente mesmo com o leitor em uso.
fn copy(dst: &Path) -> R<()> {
    let (src, mut dst) = (store::connect()?, Connection::open(dst)?);
    Backup::new(&src, &mut dst)?.run_to_completion(1000, Duration::ZERO, None)?;
    Ok(())
}
fn make(name: &str) -> R<()> {
    fs::create_dir_all(folder())?;
    copy(&folder().join(name))
}
fn files() -> Vec<String> {
    let mut v: Vec<String> = fs::read_dir(folder()).into_iter().flatten().flatten().map(|f| f.file_name().to_string_lossy().into_owned()).filter(|n| n.ends_with(".db")).collect();
    v.sort();
    v
}

pub fn daily() -> R<()> {
    let name = format!("usuario-{}.db", Local::now().format("%Y-%m-%d"));
    if !folder().join(&name).exists() {
        make(&name)?;
        let mut old = files();
        old.retain(|n| n.starts_with("usuario-"));
        for n in old.iter().rev().skip(KEEP) {
            fs::remove_file(folder().join(n))?;
        }
    }
    Ok(())
}

/// Arquivo temporário apagado ao sair.
pub struct Temp(pub PathBuf);
impl Temp {
    pub fn new(ext: &str) -> Self {
        Temp(std::env::temp_dir().join(format!("leitor-{}.{ext}", random(12).iter().map(|b| format!("{b:02x}")).collect::<String>())))
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

pub fn export() -> R<Vec<u8>> {
    let t = Temp::new("db");
    copy(&t.0)?;
    Ok(fs::read(&t.0)?)
}

type Table = (Vec<String>, Vec<Vec<Sql>>);
/// Só dados das tabelas conhecidas; o esquema do arquivo (gatilhos, visões) nunca é aproveitado.
fn read(path: &Path) -> rusqlite::Result<Option<HashMap<&'static str, Table>>> {
    let con = Connection::open(path)?;
    if con.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))? != "ok" {
        return Ok(None);
    }
    let mut out = HashMap::new();
    for t in TABLES {
        if con.query_row("SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?", [t], |r| r.get::<_, i64>(0))? == 0 {
            continue;
        }
        let mut st = con.prepare(&format!("SELECT * FROM {t}"))?;
        let cols: Vec<String> = st.column_names().map(|c| c.to_string()).collect();
        let list = st.query_map([], |r| (0..cols.len()).map(|i| r.get(i)).collect())?.collect::<rusqlite::Result<_>>()?;
        out.insert(t, (cols, list));
    }
    Ok(["library", "progress", "seen"].iter().all(|t| out.contains_key(t)).then_some(out))
}

/// Troca os dados pelos do arquivo, guardando antes uma cópia dos atuais.
pub fn restore(bytes: &[u8]) -> R<String> {
    let t = Temp::new("db");
    fs::write(&t.0, bytes)?;
    let Ok(Some(new)) = read(&t.0) else { return bad("Este arquivo não é um backup do leitor.") };
    let saved = format!("antes-de-restaurar-{}.db", Local::now().format("%Y-%m-%d-%H%M%S"));
    make(&saved)?;
    let mut con = store::connect()?;
    let tx = con.transaction()?; // ou troca tudo, ou nada muda
    for t in TABLES {
        tx.execute(&format!("DELETE FROM {t}"), [])?;
        let Some((cols, list)) = new.get(t) else { continue };
        let mine: Vec<String> = rows(&tx, &format!("PRAGMA table_info({t})"), [])?.iter().map(|r| str(r, "name").into()).collect();
        if !cols.iter().all(|c| mine.contains(c)) {
            return bad("Backup de uma versão mais nova do leitor. Atualize antes.");
        }
        let mut st = tx.prepare(&format!("INSERT INTO {t}({}) VALUES({})", cols.join(","), vec!["?"; cols.len()].join(",")))?;
        for r in list {
            st.execute(params_from_iter(r))?;
        }
    }
    tx.commit()?;
    Ok(saved)
}

pub fn status() -> Value {
    let all = files();
    let last = all.iter().max_by_key(|n| fs::metadata(folder().join(n)).and_then(|m| m.modified()).ok());
    json!({"folder": folder(), "last": last, "count": all.len()})
}

#[cfg(test)]
#[test]
fn restaura_e_recusa_o_que_nao_e_backup() {
    store::init().unwrap();
    store::set_list(2, "lendo").unwrap();
    daily().unwrap();
    let saved = export().unwrap();
    store::set_list(2, "").unwrap();
    store::set_list(3, "lido").unwrap();
    restore(&saved).unwrap();
    let ids = || store::library().unwrap().iter().map(|r| num(r, "id")).collect::<Vec<_>>();
    assert_eq!(ids(), [2]);
    assert!(files().iter().any(|f| f.starts_with("antes-de-restaurar-")));
    let t = Temp::new("db");
    Connection::open(&t.0).unwrap().execute_batch("CREATE TABLE a(b)").unwrap();
    for b in [b"lixo".repeat(500), fs::read(&t.0).unwrap()] {
        assert!(restore(&b).is_err());
    }
    assert_eq!(ids(), [2]);
}
