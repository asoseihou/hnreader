//! Erros, pastas e conversões usadas por todos os módulos.
use rusqlite::{types::ValueRef, Connection, OpenFlags, Params};
use serde_json::{Map, Value};
use std::{path::PathBuf, sync::OnceLock, time::Duration};

#[derive(Debug)]
pub enum E {
    Bad(String),
    NotFound,
    /// Recurso não encontrado, com mensagem específica (ex.: fonte desconhecida).
    Missing(String),
    Forbidden,
    /// Falha da fonte, com mensagem para o usuário.
    Source(String),
    /// Serviço local de fontes offline ou pausado pelo disjuntor.
    Unavailable(String),
    Internal(String),
}
pub type R<T> = Result<T, E>;
pub type Row = Map<String, Value>;

pub fn bad<T>(m: &str) -> R<T> {
    Err(E::Bad(m.into()))
}
pub fn source<T>(m: &str) -> R<T> {
    Err(E::Source(m.into()))
}
impl std::fmt::Display for E {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        match self {
            E::Bad(m) | E::Source(m) | E::Missing(m) | E::Unavailable(m) => write!(f, "{m}"),
            E::NotFound => write!(f, "Não encontrado"),
            E::Forbidden => write!(f, "Só no computador"),
            E::Internal(m) => write!(f, "Erro interno: {m}"),
        }
    }
}
impl From<rusqlite::Error> for E {
    fn from(e: rusqlite::Error) -> Self {
        E::Internal(e.to_string())
    }
}
impl From<std::io::Error> for E {
    fn from(e: std::io::Error) -> Self {
        if e.kind() == std::io::ErrorKind::NotFound { E::NotFound } else { E::Internal(e.to_string()) }
    }
}
impl From<serde_json::Error> for E {
    fn from(e: serde_json::Error) -> Self {
        E::Bad(e.to_string())
    }
}

/// `data`: dados do usuário. `lib`: volumes dele. `res`: catálogo e dicionário instalados, só leitura.
pub struct Dirs {
    pub data: PathBuf,
    pub lib: PathBuf,
    pub res: PathBuf,
}
pub static DIRS: OnceLock<Dirs> = OnceLock::new();

pub fn dirs() -> &'static Dirs {
    DIRS.get().expect("pastas definidas na abertura")
}

#[cfg(not(test))]
pub fn data() -> PathBuf {
    dirs().data.clone()
}
/// Nos testes, cada thread tem a sua pasta.
#[cfg(test)]
pub fn data() -> PathBuf {
    thread_local!(static T: PathBuf = {
        let p = std::env::temp_dir().join(format!("leitor-teste-{}-{:?}", std::process::id(), std::thread::current().id()).replace(['(', ')'], ""));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        p
    });
    T.with(|p| p.clone())
}

/// Abre um banco instalado, sem poder alterá-lo.
pub fn readonly(name: &str) -> R<Connection> {
    // immutable: a pasta de instalação não recebe arquivos auxiliares
    let path = dirs().res.join(name).to_string_lossy().trim_start_matches(r"\\?\").replace('\\', "/");
    const KEEP: &percent_encoding::AsciiSet = &percent_encoding::NON_ALPHANUMERIC.remove(b'/').remove(b':');
    let path = percent_encoding::utf8_percent_encode(&path, KEEP).to_string();
    Ok(Connection::open_with_flags(format!("file:///{path}?immutable=1"), OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI)?)
}

pub fn rows(con: &Connection, sql: &str, params: impl Params) -> R<Vec<Row>> {
    let mut st = con.prepare(sql)?;
    let names: Vec<String> = st.column_names().map(|s| s.to_string()).collect();
    let mut out = vec![];
    let mut it = st.query(params)?;
    while let Some(r) = it.next()? {
        let mut m = Map::new();
        for (i, n) in names.iter().enumerate() {
            m.insert(n.clone(), match r.get_ref(i)? {
                ValueRef::Integer(v) => v.into(),
                ValueRef::Real(v) => v.into(),
                ValueRef::Text(t) => String::from_utf8_lossy(t).into(),
                _ => Value::Null,
            });
        }
        out.push(m);
    }
    Ok(out)
}

pub fn field<'a>(d: &'a Value, k: &str) -> R<&'a Value> {
    d.get(k).ok_or_else(|| E::Bad(format!("Falta o campo '{k}'")))
}
pub fn int(d: &Value, k: &str) -> R<i64> {
    to_int(field(d, k)?).ok_or_else(|| E::Bad(format!("Número inválido em '{k}'")))
}
pub fn to_int(v: &Value) -> Option<i64> {
    v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)).or_else(|| v.as_str()?.trim().parse().ok())
}
/// Texto do campo, cortado em `max` letras.
pub fn text(d: &Value, k: &str, max: usize) -> R<String> {
    match field(d, k)? {
        Value::String(s) => Ok(cut(s, max)),
        Value::Number(n) => Ok(n.to_string()),
        _ => bad(&format!("Texto inválido em '{k}'")),
    }
}
pub fn cut(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}
pub fn str<'a>(r: &'a Row, k: &str) -> &'a str {
    r.get(k).and_then(Value::as_str).unwrap_or("")
}
pub fn num(r: &Row, k: &str) -> i64 {
    r.get(k).and_then(Value::as_i64).unwrap_or(0)
}
/// Id do catálogo em uma chave `mal:<id>`.
pub fn mal(key: &str) -> Option<i64> {
    key.strip_prefix("mal:")?.parse().ok()
}

pub fn now() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.)
}
pub fn random(bytes: usize) -> Vec<u8> {
    let mut b = vec![0; bytes];
    getrandom::fill(&mut b).expect("gerador aleatório do sistema");
    b
}

/// Cliente que não segue redirecionamentos e entrega qualquer status para quem chamou tratar.
pub fn agent(secs: u64) -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .max_redirects(0)
        .max_redirects_will_error(false)
        .user_agent("LeitorMangaLocal/1.0")
        .timeout_connect(Some(Duration::from_secs(8)))
        .timeout_global(Some(Duration::from_secs(secs)))
        .build()
        .into()
}

pub fn image_type(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if b.starts_with(b"GIF8") {
        Some("image/gif")
    } else if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else {
        None
    }
}

/// Programa auxiliar sem abrir uma janela preta.
pub fn command(program: impl AsRef<std::ffi::OsStr>) -> std::process::Command {
    let mut c = std::process::Command::new(program);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut c, 0x0800_0000);
    c
}
