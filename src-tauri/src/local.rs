//! Volumes do usuário e o OCR, um complemento instalado só por quem quiser.
use crate::{lan, util::*};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs,
    path::{Component, Path, PathBuf},
    process::Stdio,
    sync::Mutex,
};

const IMAGES: [(&str, &str); 5] = [("jpg", "image/jpeg"), ("jpeg", "image/jpeg"), ("png", "image/png"), ("webp", "image/webp"), ("avif", "image/avif")];
const ZIPS: [&str; 2] = ["cbz", "zip"];

/// Junta rel a base; recusa qualquer caminho que escape.
pub fn inside(base: &Path, rel: &str) -> R<PathBuf> {
    let parts: Vec<_> = Path::new(rel).components().collect();
    // o Windows ignora pontos e espaços no fim do nome, e ':' abre fluxo alternativo
    let ok = |c: &Component| matches!(c, Component::Normal(s) if s.to_str().is_some_and(|s| !s.contains([':', '\0']) && !s.trim_end_matches(['.', ' ']).is_empty()));
    if parts.is_empty() || !parts.iter().all(ok) {
        return bad("Caminho inválido");
    }
    let p = base.join(rel);
    // atalhos e junções também não podem sair da pasta
    if let (Ok(real), Ok(root)) = (p.canonicalize(), base.canonicalize()) {
        if !real.starts_with(root) {
            return bad("Caminho inválido");
        }
    }
    Ok(p)
}

fn ext(p: &Path) -> String {
    p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}
fn is_image(p: &Path) -> bool {
    IMAGES.iter().any(|(e, _)| *e == ext(p))
}
fn list(folder: &Path) -> Vec<PathBuf> {
    fs::read_dir(folder).into_iter().flatten().flatten().map(|f| f.path()).collect()
}
fn name(p: &Path) -> String {
    p.file_name().unwrap_or_default().to_string_lossy().into_owned()
}
fn images(folder: &Path) -> Vec<String> {
    fn walk(root: &Path, at: &Path, out: &mut Vec<String>) {
        for p in list(at) {
            if p.is_dir() {
                walk(root, &p, out);
            } else if is_image(&p) {
                out.push(p.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/"));
            }
        }
    }
    let mut out = vec![];
    walk(folder, folder, &mut out);
    out.sort_by(|a, b| natord::compare(a, b));
    out
}
fn mokuro(folder: &Path) -> PathBuf {
    folder.with_file_name(format!("{}.mokuro", name(folder)))
}

/// Layout: <pasta>/<série>/<volume>/ ou <pasta>/<série>/<volume>.cbz
pub fn library() -> R<Vec<Value>> {
    let mut series: Vec<PathBuf> = list(&dirs().lib).into_iter().filter(|p| p.is_dir()).collect();
    series.sort_by(|a, b| natord::compare(&name(a), &name(b)));
    let mut out = vec![];
    for serie in series {
        let names: BTreeSet<String> = list(&serie).iter().filter_map(|p| {
            if p.is_dir() { Some(name(p)).filter(|n| n != "_ocr") } else { ZIPS.contains(&ext(p).as_str()).then(|| p.file_stem().unwrap().to_string_lossy().into_owned()) }
        }).collect();
        let mut names: Vec<String> = names.into_iter().collect();
        names.sort_by(|a, b| natord::compare(a, b));
        for n in names {
            let folder = serie.join(&n);
            let pages = images(&folder);
            out.push(json!({"id": format!("{}/{n}", name(&serie)), "serie": name(&serie), "volume": n, "pages": pages.len(),
                            "cover": pages.first(), "ocr": mokuro(&folder).is_file()}));
        }
    }
    Ok(out)
}

/// Arquivo baixado da internet pode ser enorme de propósito e acabar com a memória.
fn small(p: &Path, max: u64) -> R<()> {
    if fs::metadata(p)?.len() > max { bad("Arquivo grande demais") } else { Ok(()) }
}

pub fn volume(id: &str) -> R<Value> {
    let folder = inside(&dirs().lib, id)?;
    let read: Value = match small(&mokuro(&folder), 50_000_000).and_then(|_| Ok(fs::read(mokuro(&folder))?)) {
        Ok(b) => serde_json::from_slice(&b)?,
        Err(_) => Value::Null,
    };
    let none = vec![];
    let blocks = read["pages"].as_array().unwrap_or(&none);
    let pages: Vec<Value> = images(&folder).into_iter().map(|img| {
        let p = blocks.iter().find(|p| p["img_path"].as_str().is_some_and(|x| x.replace('\\', "/") == img)).unwrap_or(&Value::Null);
        json!({"img": img, "w": p["img_width"], "h": p["img_height"], "blocks": if p["blocks"].is_array() { p["blocks"].clone() } else { json!([]) }})
    }).collect();
    Ok(json!({"id": id, "pages": pages}))
}

pub fn page(id: &str, img: &str) -> R<(Vec<u8>, &'static str)> {
    let p = inside(&inside(&dirs().lib, id)?, img)?;
    let Some((_, kind)) = IMAGES.iter().find(|(e, _)| *e == ext(&p)) else { return bad("Não é imagem") };
    small(&p, 100_000_000)?;
    Ok((fs::read(p)?, kind))
}

// ---------- OCR ----------
#[derive(Clone, Default)]
struct Job {
    id: Option<String>,
    installing: Option<&'static str>,
    error: Option<String>,
}
static JOB: Mutex<Job> = Mutex::new(Job { id: None, installing: None, error: None });

const UV: &str = "0.14.0";
const UV_SHA: &str = "4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f";

fn home() -> PathBuf {
    data().join("ocr")
}
fn python() -> PathBuf {
    home().join(r"venv\Scripts\python.exe")
}
fn log() -> PathBuf {
    data().join("ocr.log")
}
fn installed() -> bool {
    home().join("pronto").is_file() && python().is_file()
}

/// Python do OCR, para quem precisa ler texto de imagem.
pub fn reader() -> R<std::process::Command> {
    if !installed() {
        return bad("Para ler texto em imagens, instale o OCR em Meus arquivos.");
    }
    let mut c = command(python());
    c.args(["-I", "-X", "utf8"]).stdin(Stdio::null());
    Ok(c)
}

fn begin(set: impl FnOnce(&mut Job)) -> R<()> {
    let mut j = JOB.lock().unwrap();
    if j.id.is_some() || j.installing.is_some() {
        return bad("Já existe um OCR em andamento");
    }
    *j = Job::default();
    set(&mut j);
    Ok(())
}
fn end(r: R<()>) {
    *JOB.lock().unwrap() = Job { error: r.err().map(|e| e.to_string()), ..Job::default() };
}

pub fn install() -> R<()> {
    begin(|j| j.installing = Some("Baixando o instalador"))?;
    std::thread::spawn(|| end(install_run()));
    Ok(())
}
fn install_run() -> R<()> {
    let home = home();
    fs::create_dir_all(&home)?;
    let zip = home.join("uv.zip");
    let url = format!("https://github.com/astral-sh/uv/releases/download/{UV}/uv-x86_64-pc-windows-msvc.zip");
    let http: ureq::Agent = ureq::Agent::config_builder().user_agent("LeitorMangaLocal/1.0").https_only(true).timeout_global(Some(std::time::Duration::from_secs(300))).build().into();
    let b = http.get(url).call().and_then(|mut r| r.body_mut().with_config().limit(100_000_000).read_to_vec()).map_err(|e| E::Internal(e.to_string()))?;
    if Sha256::digest(&b).iter().map(|x| format!("{x:02x}")).collect::<String>() != UV_SHA {
        return Err(E::Internal("o instalador do OCR veio diferente do esperado".into()));
    }
    fs::write(&zip, b)?;
    let out = fs::File::create(log())?;
    let run = |step: &'static str, mut c: std::process::Command| -> R<()> {
        JOB.lock().unwrap().installing = Some(step);
        // tudo dentro da pasta do OCR: apagar a pasta desinstala
        let ok = c.current_dir(&home).env("UV_CACHE_DIR", home.join("cache")).env("UV_PYTHON_INSTALL_DIR", home.join("python")).env("UV_NO_CONFIG", "1")
            .stdin(Stdio::null()).stdout(out.try_clone()?).stderr(out.try_clone()?).status()?.success();
        if ok { Ok(()) } else { Err(E::Internal(format!("a instalação do OCR falhou em \"{step}\". Detalhes em {}", log().display()))) }
    };
    let mut c = command(PathBuf::from(std::env::var_os("SystemRoot").unwrap_or("C:\\Windows".into())).join(r"System32\tar.exe"));
    c.args(["-xf", "uv.zip"]);
    run("Abrindo o instalador", c)?;
    fs::remove_file(&zip)?;
    let uv = || command(home.join("uv.exe"));
    let mut c = uv();
    c.args(["venv", "--clear", "--managed-python", "--python", "3.12", "venv"]);
    run("Preparando o Python", c)?;
    let mut c = uv();
    c.args(["pip", "install", "--python"]).arg(python()).args(["--exclude-newer", "2026-12-26", "mokuro==0.2.5"]);
    run("Baixando o OCR (cerca de 1,5 GB em disco)", c)?;
    let _ = fs::remove_dir_all(home.join("cache"));
    Ok(fs::write(home.join("pronto"), "")?)
}

pub fn ocr(id: &str) -> R<()> {
    let folder = inside(&dirs().lib, id)?;
    let zip = |e: &&str| folder.with_file_name(format!("{}.{e}", name(&folder)));
    let src = if folder.is_dir() { folder.clone() } else { ZIPS.iter().map(|e| zip(&e)).find(|p| p.is_file()).ok_or(E::Bad("Volume não encontrado".into()))? };
    let mut c = reader()?;
    begin(|j| j.id = Some(id.into()))?;
    let id = id.to_string();
    std::thread::spawn(move || {
        end((|| {
            let out = fs::File::create(log())?;
            c.args(["-m", "mokuro"]).arg(src).args(["--disable_confirmation", "--legacy_html=False", "--unzip"]).stdout(out.try_clone()?).stderr(out).status()?;
            // o mokuro sai com código 0 mesmo quando o volume falha; o arquivo final é a prova
            if mokuro(&folder).is_file() { Ok(()) } else { bad(&format!("OCR falhou em {id}. Detalhes em {}", log().display())) }
        })())
    });
    Ok(())
}

pub fn status() -> R<Value> {
    let j = JOB.lock().unwrap().clone();
    let (mut done, mut total) = (0, 0);
    if let Some(id) = &j.id {
        fn count(p: &Path) -> usize {
            list(p).iter().map(|f| if f.is_dir() { count(f) } else { (ext(f) == "json") as usize }).sum()
        }
        let folder = inside(&dirs().lib, id)?;
        done = count(&folder.with_file_name("_ocr").join(name(&folder)));
        total = images(&folder).len();
    }
    Ok(json!({"id": j.id, "installing": j.installing, "installed": installed(), "error": j.error, "done": done, "total": total, "folder": dirs().lib, "phone": lan::on()}))
}

#[cfg(test)]
#[test]
fn caminho_nao_escapa() {
    let base = data();
    fs::create_dir_all(base.join("S/v 1")).unwrap();
    for n in ["10.png", "2.PNG", "x.txt"] {
        fs::write(base.join("S/v 1").join(n), "").unwrap();
    }
    assert_eq!(images(&inside(&base, "S/v 1").unwrap()), ["2.PNG", "10.png"]);
    for p in ["", ".", "..", "../x", "S/../../x", r"..\x", r"C:\x", "/x", r"\\s\x", "S/.. /x", "S/...", "S/v:a"] {
        assert!(inside(&base, p).is_err(), "{p}");
    }
}
