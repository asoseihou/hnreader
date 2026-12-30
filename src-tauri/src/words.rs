//! Dicionário (JMdict + analisador IPADIC) e cartões do Anki.
use crate::{local, util::*};
use base64::Engine;
use image::ImageReader;
use lindera::{dictionary::load_dictionary, mode::Mode, segmenter::Segmenter};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::{borrow::Cow, collections::HashSet, sync::LazyLock};

const DECK: &str = "Mangá";
const MODEL: &str = "Leitor Mangá";
const FIELDS: [&str; 6] = ["Palavra", "Leitura", "Significado", "Frase", "Imagem", "Fonte"];

struct Token {
    start: usize,
    end: usize,
    surface: String,
    base: String,
    reading: String,
}

static SEGMENTER: LazyLock<Segmenter> = LazyLock::new(|| {
    Segmenter::new(Mode::Normal, load_dictionary("embedded://ipadic").expect("dicionário embutido"), None)
});

fn hiragana(s: &str) -> String {
    s.chars().map(|c| if ('ァ'..='ヶ').contains(&c) { char::from_u32(c as u32 - 96).unwrap() } else { c }).collect()
}

/// Posições em letras, como o navegador envia.
fn tokens(text: &str) -> R<Vec<Token>> {
    let list = SEGMENTER.segment(Cow::Borrowed(text)).map_err(|e| E::Internal(e.to_string()))?;
    let (mut out, mut from, mut pos) = (vec![], 0, 0);
    for mut t in list {
        let surface = t.surface.to_string();
        let Some(i) = text[from..].find(&surface) else { continue };
        let start = pos + text[from..from + i].chars().count();
        pos = start + surface.chars().count();
        from += i + surface.len();
        let d = t.details();
        let get = |i: usize| d.get(i).copied().filter(|v| *v != "*").unwrap_or("");
        let base = if get(6).is_empty() { surface.clone() } else { get(6).to_string() };
        out.push(Token { start, end: pos, base, reading: hiragana(get(7)), surface });
    }
    Ok(out)
}

/// Leitura da forma de dicionário (行っ → 行く → いく).
fn base_reading(t: &Token) -> String {
    if t.base == t.surface {
        return t.reading.clone();
    }
    tokens(&t.base).map(|v| v.iter().map(|x| x.reading.as_str()).collect()).unwrap_or_default()
}

fn entries(con: &Connection, form: &str) -> R<Vec<Value>> {
    let found = rows(con, "SELECT DISTINCT e.id, e.body FROM term t JOIN entry e ON e.id=t.id WHERE t.text=? ORDER BY t.score DESC LIMIT 6", [form])?;
    found.iter().map(|r| Ok(serde_json::from_str(str(r, "body"))?)).collect()
}

/// Palavra na posição `at`: tenta a maior sequência de trechos que exista no dicionário.
pub fn lookup(text: &str, at: usize) -> R<Value> {
    let toks = tokens(text)?;
    let Some(i) = toks.iter().position(|t| t.start <= at && at < t.end) else { return Ok(Value::Null) };
    let con = readonly("jmdict.db")?;
    for j in (i + 1..=toks.len().min(i + 6)).rev() {
        let (span, last) = (&toks[i..j], &toks[j - 1]);
        if span.windows(2).any(|w| w[0].end != w[1].start) {
            continue;
        }
        let head: String = span[..span.len() - 1].iter().map(|t| t.surface.as_str()).collect();
        let mut forms = vec![format!("{head}{}", last.surface), format!("{head}{}", last.base)];
        forms.dedup();
        for form in forms {
            let mut found = entries(&con, &form)?;
            if found.is_empty() {
                continue;
            }
            if j == i + 1 {
                // homógrafos: leitura do analisador primeiro
                let reading = base_reading(last);
                found.sort_by_key(|e| !e["kana"].as_array().is_some_and(|k| k.iter().any(|k| hiragana(k.as_str().unwrap_or("")) == reading)));
            }
            return Ok(json!({"start": span[0].start, "end": last.end, "term": form, "entries": found}));
        }
    }
    Ok(json!({"start": toks[i].start, "end": toks[i].end, "term": toks[i].surface, "entries": []}))
}

// ---------- Anki ----------
fn anki(action: &str, params: Value) -> R<Value> {
    static HTTP: LazyLock<ureq::Agent> = LazyLock::new(|| agent(15));
    let v: Value = HTTP.post("http://127.0.0.1:8765").send_json(json!({"action": action, "version": 6, "params": params})).ok()
        .and_then(|mut r| r.body_mut().read_json().ok()).ok_or(E::Bad("Anki fechado. Abra o Anki e tente de novo.".into()))?;
    match v["error"].as_str() {
        Some(e) => bad(&format!("Anki: {e}")),
        None => Ok(v["result"].clone()),
    }
}

fn crop(d: &Value) -> R<Vec<u8>> {
    let path = inside_volume(d)?;
    let im = ImageReader::open(path)?.with_guessed_format()?.decode().map_err(|_| E::Bad("Não foi possível abrir a página para o cartão.".into()))?;
    let (w, h) = (im.width() as i64, im.height() as i64);
    let b: Vec<i64> = field(d, "box")?.as_array().map(|b| b.iter().filter_map(to_int).collect()).unwrap_or_default();
    if b.len() != 4 || b.iter().any(|v| v.abs() > 100_000) {
        return bad("Recorte inválido");
    }
    // margem para o quadro em volta do balão entrar no cartão
    let (mx, my) = (w * 15 / 100, h / 10);
    let (x0, y0, x1, y1) = ((b[0] - mx).max(0), (b[1] - my).max(0), (b[2] + mx).min(w), (b[3] + my).min(h));
    if x0 >= x1 || y0 >= y1 {
        return bad("Recorte inválido");
    }
    let mut im = im.crop_imm(x0 as u32, y0 as u32, (x1 - x0) as u32, (y1 - y0) as u32);
    if im.width().max(im.height()) > 900 {
        im = im.resize(900, 900, image::imageops::FilterType::Lanczos3);
    }
    let mut out = vec![];
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 85).encode_image(&im.to_rgb8()).map_err(|e| E::Internal(e.to_string()))?;
    Ok(out)
}
fn inside_volume(d: &Value) -> R<std::path::PathBuf> {
    local::inside(&local::inside(&dirs().lib, &text(d, "id", 400)?)?, &text(d, "img", 400)?)
}

fn escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&#x27;")
        .replace('[', "&#91;").replace(']', "&#93;") // [sound:…] e [latex] são comandos para o Anki
}

fn make_note(d: &Value) -> R<Value> {
    let s: Vec<char> = text(d, "sentence", 5000)?.chars().collect();
    let a = (int(d, "start")?.max(0) as usize).min(s.len());
    let b = (int(d, "end")?.max(0) as usize).clamp(a, s.len());
    let part = |r: std::ops::Range<usize>| escape(&s[r].iter().collect::<String>());
    let get = |k| text(d, k, 5000).map(|v| escape(&v));
    let values = [get("term")?, get("reading")?, get("meaning")?.replace('\n', "<br>"),
        format!("{}<b>{}</b>{}", part(0..a), part(a..b), part(b..s.len())), String::new(), format!("{} · p. {}", get("id")?, int(d, "page")?)];
    let fields: Row = FIELDS.iter().map(|f| f.to_string()).zip(values.map(Value::from)).collect();
    Ok(json!({"deckName": DECK, "modelName": MODEL, "tags": ["leitor-manga"],
              "options": {"allowDuplicate": false, "duplicateScope": "deck"}, "fields": fields, "picture": []}))
}

pub fn add_note(d: &Value) -> R<Value> {
    let (jpg, mut note) = (crop(d)?, make_note(d)?);
    if !anki("modelNames", json!({}))?.as_array().is_some_and(|m| m.iter().any(|m| m == MODEL)) {
        anki("createModel", json!({"modelName": MODEL, "inOrderFields": FIELDS,
            "css": ".card{font:22px sans-serif;text-align:center}.w{font-size:44px}b{color:#e7442d}img{max-width:100%}.s{color:#888;font-size:14px}",
            "cardTemplates": [{"Name": "Leitura", "Front": "<div class=\"w\">{{Palavra}}</div><p>{{Frase}}</p>",
                "Back": "{{FrontSide}}<hr id=\"answer\"><p>{{Leitura}}</p><p>{{Significado}}</p>{{Imagem}}<p class=\"s\">{{Fonte}}</p>"}]}))?;
    }
    anki("createDeck", json!({"deck": DECK}))?;
    let raw = format!("{}-{}-{}-{}", text(d, "id", 400)?, int(d, "page")?, d["box"][0], d["box"][1]);
    let name: String = raw.chars().map(|c| if c.is_alphanumeric() || c == '_' { c } else { '-' }).collect();
    note["picture"] = json!([{"data": base64::engine::general_purpose::STANDARD.encode(jpg), "filename": format!("leitor-manga-{name}.jpg"), "fields": ["Imagem"]}]);
    anki("addNote", json!({"note": note}))
}

/// Tira repetições mantendo a ordem.
pub fn unique(list: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    list.into_iter().filter(|s| seen.insert(s.clone())).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn posicoes_em_letras() {
        let t = tokens("a 学校に行った。").unwrap();
        let go = t.iter().find(|t| t.base == "行く").unwrap();
        assert_eq!((go.start, go.end, base_reading(go).as_str()), (5, 7, "いく"));
    }

    #[test]
    fn cartao_escapa_html() {
        let d = json!({"term": "<b>[latex]", "reading": "a", "meaning": "1\n2", "sentence": "あ<い", "start": 1, "end": 99, "id": "S/v", "page": 3});
        let f = &make_note(&d).unwrap()["fields"];
        assert_eq!((f["Palavra"].as_str().unwrap(), f["Significado"].as_str().unwrap(), f["Frase"].as_str().unwrap(), f["Fonte"].as_str().unwrap()),
                   ("&lt;b&gt;&#91;latex&#93;", "1<br>2", "あ<b>&lt;い</b>", "S/v · p. 3"));
    }
}
