//! Acha o título a partir de uma imagem, sem enviá-la a lugar nenhum: capa por hash e texto japonês por OCR.
use crate::{backup::Temp, catalog, local, util::*, words::unique};
use image::{imageops::{resize, FilterType}, GenericImageView, GrayImage, ImageFormat, ImageReader, RgbImage};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::{collections::{HashMap, HashSet}, io::Cursor, sync::{atomic::{AtomicBool, Ordering}, LazyLock, Mutex}, time::Duration};
use unicode_normalization::UnicodeNormalization;

const SIDE: u32 = 16;
type Hash = [u8; 32];
// medido em 26/12/2026: a capa certa fica até ~80 bits (torta ou cortada em 4%); as outras, acima de ~94 em 90 capas
const SURE: u32 = 70;
const MAYBE: u32 = 84;
const TOP: i64 = 5000; // shortcut: só as capas mais populares; subir se a busca errar títulos obscuros
static STATE: Mutex<(bool, Option<String>)> = Mutex::new((false, None));

/// Abre bytes não confiáveis; confere as dimensões antes de descompactar.
pub fn decode(b: &[u8]) -> R<RgbImage> {
    let open = || ImageReader::new(Cursor::new(b)).with_guessed_format().map_err(|_| ());
    let no = |_| E::Bad("Use uma imagem JPG, PNG ou WebP.".into());
    let (w, h) = open().and_then(|r| r.into_dimensions().map_err(|_| ())).map_err(no)?;
    if w as u64 * h as u64 > 40_000_000 || w.min(h) < 32 {
        return bad("Imagem grande ou pequena demais.");
    }
    Ok(open().and_then(|r| r.decode().map_err(|_| ())).map_err(no)?.to_rgb8())
}

/// Mesma conta de cinza com que o índice foi criado.
fn luma(p: [u8; 3]) -> u8 {
    ((p[0] as u32 * 19595 + p[1] as u32 * 38470 + p[2] as u32 * 7471 + 0x8000) >> 16) as u8
}
fn dhash(im: &RgbImage) -> Hash {
    let gray = GrayImage::from_fn(im.width(), im.height(), |x, y| [luma(im.get_pixel(x, y).0)].into());
    let p = resize(&gray, SIDE + 1, SIDE, FilterType::Lanczos3);
    let mut h = [0; 32];
    for i in 0..SIDE * SIDE {
        let (x, y) = (i % SIDE, i / SIDE);
        if p.get_pixel(x, y).0[0] > p.get_pixel(x + 1, y).0[0] {
            h[i as usize / 8] |= 0x80 >> (i % 8);
        }
    }
    h
}
fn distance(a: &Hash, b: &[u8]) -> u32 {
    a.iter().zip(b).map(|(x, y)| (x ^ y).count_ones()).sum()
}

/// Remove moldura de cor uniforme, comum em print de tela.
fn trim(im: &RgbImage) -> RgbImage {
    let bg = im.get_pixel(0, 0).0;
    let (mut x0, mut y0, mut x1, mut y1) = (u32::MAX, u32::MAX, 0, 0);
    for (x, y, p) in im.enumerate_pixels() {
        if luma([0, 1, 2].map(|i| p.0[i].abs_diff(bg[i]))) > 24 {
            (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x + 1), y1.max(y + 1));
        }
    }
    if x1 < x0.saturating_add(32) || y1 < y0.saturating_add(32) { im.clone() } else { im.view(x0, y0, x1 - x0, y1 - y0).to_image() }
}

// ---------- índice de capas ----------
fn connect() -> R<Connection> {
    let path = data().join("capas.db");
    let ready = dirs().res.join("capas.db");
    if !path.exists() && ready.exists() {
        std::fs::copy(ready, &path)?; // o app já vem com o índice pronto
    }
    let con = Connection::open(path)?;
    con.busy_timeout(Duration::from_secs(10))?;
    con.execute_batch("CREATE TABLE IF NOT EXISTS cover(id INTEGER PRIMARY KEY, hash BLOB)")?;
    Ok(con)
}

pub fn status() -> R<Value> {
    let done: i64 = connect()?.query_row("SELECT count(*) FROM cover", [], |r| r.get(0))?;
    let (running, error) = STATE.lock().unwrap().clone();
    Ok(json!({"running": running, "error": error, "done": done, "total": TOP}))
}

pub fn index_start() {
    let mut s = STATE.lock().unwrap();
    if !s.0 {
        *s = (true, None);
        std::thread::spawn(|| {
            let e = index_run().err().map(|e| e.to_string());
            *STATE.lock().unwrap() = (false, e);
        });
    }
}
fn index_run() -> R<()> {
    static HTTP: LazyLock<ureq::Agent> = LazyLock::new(|| agent(15));
    let mut con = connect()?;
    let have: HashSet<i64> = rows(&con, "SELECT id FROM cover", [])?.iter().map(|r| num(r, "id")).collect();
    let todo: Vec<(i64, String)> = rows(&catalog::connect()?, "SELECT id, cover FROM manga WHERE cover IS NOT NULL ORDER BY members DESC LIMIT ?", [TOP])?
        .iter().map(|r| (num(r, "id"), str(r, "cover").to_string())).filter(|x| !have.contains(&x.0)).collect();
    let stop = AtomicBool::new(false);
    let fetch = |id: i64, url: &str| -> Option<(i64, Option<Hash>)> {
        if stop.load(Ordering::Relaxed) {
            return None;
        }
        std::thread::sleep(Duration::from_millis(250)); // 4 conexões: no máximo ~16 pedidos/s
        let mut r = HTTP.get(format!("{}t.jpg", url.rsplit_once('.')?.0)).call().ok()?; // falha de rede: fica para a próxima vez
        match r.status().as_u16() {
            403 | 429 => {
                stop.store(true, Ordering::Relaxed);
                None
            }
            404 => Some((id, None)),
            200 => Some((id, decode(&r.body_mut().read_to_vec().ok()?).ok().map(|im| dhash(&im)))),
            _ => None,
        }
    };
    for part in todo.chunks(100) {
        let got: Vec<_> = std::thread::scope(|s| {
            let jobs: Vec<_> = (0..4).map(|k| s.spawn(move || part.iter().skip(k).step_by(4).filter_map(|(i, u)| fetch(*i, u)).collect::<Vec<_>>())).collect();
            jobs.into_iter().flat_map(|j| j.join().unwrap_or_default()).collect()
        });
        let tx = con.transaction()?;
        for (id, h) in got {
            tx.execute("INSERT OR REPLACE INTO cover VALUES(?,?)", params![id, h.as_ref().map(|h| &h[..])])?;
        }
        tx.commit()?;
        if stop.load(Ordering::Relaxed) {
            return source("O MyAnimeList pediu uma pausa. Continue mais tarde.");
        }
    }
    Ok(())
}

// ---------- busca ----------
fn hit(id: i64, sure: bool) -> Row {
    [("id".to_string(), json!(id)), ("sure".to_string(), json!(sure))].into_iter().collect()
}

pub fn by_cover(im: &RgbImage) -> R<Vec<Row>> {
    let hashes = [dhash(im), dhash(&trim(im))];
    let con = connect()?;
    let mut st = con.prepare("SELECT id, hash FROM cover WHERE hash IS NOT NULL")?;
    let mut near: Vec<(u32, i64)> = vec![];
    for r in st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Vec<u8>>(1)?)))? {
        let (id, h) = r?;
        let d = hashes.iter().map(|q| distance(q, &h)).min().unwrap();
        if d <= MAYBE {
            near.push((d, id));
        }
    }
    near.sort();
    Ok(near.into_iter().take(6).map(|(d, id)| hit(id, d <= SURE)).collect())
}

/// Linhas em japonês na imagem.
/// shortcut: o modelo recarrega a cada busca (alguns segundos); manter o processo vivo se incomodar.
pub fn read_text(im: &RgbImage) -> R<Vec<String>> {
    static ONE: Mutex<()> = Mutex::new(());
    let mut c = local::reader()?;
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let t = Temp::new("png");
    im.save_with_format(&t.0, ImageFormat::Png).map_err(|e| E::Internal(e.to_string()))?;
    let out = c.args(["-c", include_str!("ocr.py")]).arg(&t.0).output()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let list: Option<Vec<String>> = text.trim_end().lines().last().and_then(|l| serde_json::from_str(l).ok());
    list.filter(|_| out.status.success()).map(unique).ok_or(E::Internal("o OCR não conseguiu ler a imagem".into()))
}

fn plain(s: &str) -> Vec<char> {
    s.nfkc().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}
/// Um contém o outro: 東京喰種 na capa, 東京喰種トーキョーグール no catálogo.
fn contains(a: &[char], b: &[char]) -> bool {
    let (s, l) = if a.len() < b.len() { (a, b) } else { (b, a) };
    s.len() >= 3 && l.windows(s.len()).any(|w| w == s)
}
/// Semelhança de Ratcliff/Obershelp, de 0 a 1.
fn ratio(a: &[char], b: &[char]) -> f64 {
    fn same(a: &[char], b: &[char]) -> usize {
        let (mut best, mut row) = ((0, 0, 0), vec![0; b.len() + 1]);
        for i in 0..a.len() {
            for j in (0..b.len()).rev() {
                row[j + 1] = if a[i] == b[j] { row[j] + 1 } else { 0 };
                if row[j + 1] >= best.0 && row[j + 1] > 0 && (row[j + 1] > best.0 || i + 1 - row[j + 1] == best.1) {
                    best = (row[j + 1], i + 1 - row[j + 1], j + 1 - row[j + 1]);
                }
            }
        }
        let (n, i, j) = best;
        if n == 0 { 0 } else { n + same(&a[..i], &b[..j]) + same(&a[i + n..], &b[j + n..]) }
    }
    2. * same(a, b) as f64 / (a.len() + b.len()).max(1) as f64
}

/// Títulos japoneses parecidos com cada trecho lido.
pub fn by_text(lines: &[String]) -> R<Vec<Row>> {
    let all: Vec<(i64, Vec<char>, i64)> = rows(&catalog::connect()?, "SELECT id, title_ja, members FROM manga WHERE title_ja<>''", [])?
        .iter().map(|r| (num(r, "id"), plain(str(r, "title_ja")), num(r, "members"))).filter(|r| !r.1.is_empty()).collect();
    let mut best: HashMap<i64, (i64, i64)> = HashMap::new();
    let lines: HashSet<Vec<char>> = lines.iter().map(|s| plain(s).into_iter().take(60).collect()).collect();
    for line in lines.iter().filter(|l| l.len() >= 2) {
        let chars: HashSet<&char> = line.iter().collect();
        // letras em comum é um filtro barato; a comparação cara fica só com os 80 melhores
        let mut near: Vec<_> = all.iter().map(|r| {
            let other: HashSet<&char> = r.1.iter().collect();
            (contains(line, &r.1) as u8 as f64 + chars.intersection(&other).count() as f64 / chars.len().max(other.len()) as f64, r)
        }).collect();
        near.sort_by(|a, b| b.0.total_cmp(&a.0).then(b.1 .2.cmp(&a.1 .2)));
        for (_, (id, t, members)) in near.into_iter().take(80) {
            let mut s = ratio(line, t);
            if contains(line, t) {
                s = 0.75 + s / 4.;
            }
            if s >= 0.6 {
                let v = ((s * 100.).round() as i64, *members);
                let old = best.entry(*id).or_insert(v);
                *old = v.max(*old);
            }
        }
    }
    let mut top: Vec<_> = best.into_iter().collect();
    top.sort_by_key(|x| std::cmp::Reverse(x.1));
    Ok(top.into_iter().take(6).map(|(id, (s, _))| hit(id, s >= 90)).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn art(w: u32, h: u32) -> RgbImage {
        RgbImage::from_fn(w, h, |x, y| {
            let (x, y) = (x as f32 / w as f32, y as f32 / h as f32);
            let v = ((x * 9.).sin() * (y * 7.).cos() * 100. + 128.) as u8;
            [v, 255 - v, v / 2].into()
        })
    }

    #[test]
    fn capa_reduzida_e_com_moldura() {
        let a = art(300, 420);
        let mut framed = RgbImage::from_pixel(400, 520, [10, 10, 10].into());
        image::imageops::overlay(&mut framed, &a, 50, 50);
        assert!(distance(&dhash(&a), &dhash(&art(150, 210))) <= 20);
        assert!(distance(&dhash(&a), &dhash(&trim(&framed))) <= 20);
        assert!(decode(b"lixo").is_err());
        let flat = RgbImage::from_pixel(40, 40, [1, 2, 3].into());
        assert_eq!(trim(&flat), flat);
    }

    #[test]
    fn semelhanca_como_no_python() {
        let r = |a: &str, b: &str| (ratio(&plain(a), &plain(b)) * 1000.).round() as i64;
        // valores do difflib.SequenceMatcher
        assert_eq!((r("abcd", "bcde"), r("鬼滅の刃", "鬼滅の刀"), r("abc", "xyz")), (750, 750, 0));
        assert_eq!(plain("ＡＢ・ｶﾞ_ー!"), ['a', 'b', 'ガ', 'ー']);
    }
}
