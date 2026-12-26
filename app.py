"""Servidor local: catálogo, leitura (MangaDex e arquivos), OCR, dicionário e Anki."""
import base64
import html
import io
import json
import mimetypes
import re
import secrets
import sqlite3
import subprocess
import sys
import threading
import urllib.request
import webbrowser
import zipfile
from datetime import date
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import fugashi
import unidic_lite
from natsort import natsorted
from PIL import Image

import backup
import catalog
import covers
import finder
import lan
import news
import sources
import store
import taste

ROOT = Path(__file__).resolve().parent
LIB = ROOT / "biblioteca"
DB = ROOT / "dados" / "jmdict.db"
PORT = 4180
IMGS = {".jpg", ".jpeg", ".png", ".webp", ".avif"}
ZIPS = {".cbz", ".zip"}
DECK, MODEL = "Mangá", "Leitor Mangá"
STATIC = {"/": ("index.html", "text/html"), "/app.js": ("app.js", "text/javascript"),
          "/tools.js": ("tools.js", "text/javascript"), "/app.css": ("app.css", "text/css")}
CSP = ("default-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; "
       "form-action 'none'; frame-ancestors 'none'")
FIELDS = ["Palavra", "Leitura", "Significado", "Frase", "Imagem", "Fonte"]


# ---------- biblioteca ----------
def inside(base, rel):
    """Resolve rel dentro de base; recusa qualquer caminho que escape."""
    p = (base / rel).resolve()
    if p == base.resolve() or not p.is_relative_to(base.resolve()):
        raise ValueError("Caminho inválido")
    return p


def images(folder):
    return natsorted(p.relative_to(folder).as_posix() for p in folder.rglob("*")
                     if p.is_file() and p.suffix.lower() in IMGS)


def library():
    """Layout: biblioteca/<série>/<volume>/ ou biblioteca/<série>/<volume>.cbz"""
    out = []
    for serie in natsorted((p for p in LIB.iterdir() if p.is_dir()), key=lambda p: p.name):
        names = {p.name for p in serie.iterdir() if p.is_dir() and p.name != "_ocr"}
        names |= {p.stem for p in serie.iterdir() if p.suffix.lower() in ZIPS}
        for name in natsorted(names):
            folder = serie / name
            pages = images(folder) if folder.is_dir() else []
            out.append({"id": f"{serie.name}/{name}", "serie": serie.name, "volume": name,
                        "pages": len(pages), "cover": pages[0] if pages else None,
                        "ocr": (serie / f"{name}.mokuro").is_file()})
    return out


def volume(vid):
    folder = inside(LIB, vid)
    mok = folder.with_name(folder.name + ".mokuro")
    blocks = {}
    if mok.is_file():
        blocks = {p["img_path"]: p for p in json.loads(mok.read_text("utf-8"))["pages"]}
    pages = []
    for img in images(folder):
        p = blocks.get(img, {})
        pages.append({"img": img, "w": p.get("img_width"), "h": p.get("img_height"),
                      "blocks": p.get("blocks", [])})
    return {"id": vid, "pages": pages}


# ---------- OCR ----------
ocr = {"id": None, "error": None}
ocr_lock = threading.Lock()


def source_of(vid):
    folder = inside(LIB, vid)
    if folder.is_dir():
        return folder
    for ext in ZIPS:
        z = folder.with_name(folder.name + ext)
        if z.is_file():
            return z
    raise ValueError("Volume não encontrado")


def ocr_start(vid):
    src = source_of(vid)
    with ocr_lock:
        if ocr["id"]:
            raise ValueError("Já existe um OCR em andamento")
        ocr.update(id=vid, error=None)
    threading.Thread(target=ocr_run, args=(vid, src), daemon=True).start()


def ocr_run(vid, src):
    log = ROOT / "dados" / "ocr.log"
    try:
        with log.open("w", encoding="utf-8") as f:
            subprocess.run([sys.executable, "-X", "utf8", "-m", "mokuro", str(src), "--disable_confirmation",
                            "--legacy_html=False", "--unzip"], stdout=f, stderr=subprocess.STDOUT, check=False)
        # o mokuro sai com código 0 mesmo quando o volume falha; o arquivo final é a prova
        folder = inside(LIB, vid)
        if not folder.with_name(folder.name + ".mokuro").is_file():
            ocr["error"] = f"OCR falhou em {vid}. Detalhes em dados/ocr.log"
    except Exception as e:
        ocr["error"] = str(e)
    finally:
        ocr["id"] = None


def ocr_status():
    vid = ocr["id"]
    s = {"id": vid, "error": ocr["error"], "done": 0, "total": 0}
    if vid:
        folder = inside(LIB, vid)
        s["done"] = sum(1 for _ in (folder.parent / "_ocr" / folder.name).rglob("*.json"))
        s["total"] = len(images(folder)) if folder.is_dir() else 0
    return s


# ---------- dicionário ----------
def build_dict(src, db):
    """Converte o JSON do jmdict-simplified para SQLite."""
    tmp = db.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    con = sqlite3.connect(tmp)
    con.execute("CREATE TABLE entry(id INTEGER PRIMARY KEY, body TEXT)")
    con.execute("CREATE TABLE term(text TEXT, id INTEGER, score INTEGER)")
    with zipfile.ZipFile(src) as z, z.open(z.namelist()[0]) as f:
        words = json.load(f)["words"]
    for i, w in enumerate(words):
        forms = [x["text"] for x in w["kanji"]]
        kana = [x["text"] for x in w["kana"]]
        senses = [{"pos": s["partOfSpeech"], "gloss": [g["text"] for g in s["gloss"]]} for s in w["sense"]]
        usually_kana = any("uk" in s["misc"] for s in w["sense"])
        con.execute("INSERT INTO entry VALUES(?,?)",
                    (i, json.dumps({"kanji": forms, "kana": kana, "senses": senses}, ensure_ascii=False)))
        for x in w["kanji"]:
            con.execute("INSERT INTO term VALUES(?,?,?)", (x["text"], i, 2 * x["common"] + 1))
        for x in w["kana"]:
            # em kana, prefere palavras normalmente escritas assim
            con.execute("INSERT INTO term VALUES(?,?,?)",
                        (x["text"], i, 2 * x["common"] + (2 if usually_kana or not forms else 0)))
    con.execute("CREATE INDEX term_text ON term(text)")
    con.commit()
    con.close()
    tmp.replace(db)


tagger = fugashi.Tagger(f'-r "{unidic_lite.DICDIR}/mecabrc" -d "{unidic_lite.DICDIR}"')
tagger_lock = threading.Lock()


def hiragana(s):
    return "".join(chr(ord(c) - 96) if "ァ" <= c <= "ヶ" else c for c in s)


def tokens(text):
    with tagger_lock:
        out, pos = [], 0
        for t in tagger(text):
            start = text.index(t.surface, pos)
            pos = start + len(t.surface)
            f = t.feature
            out.append((start, pos, t.surface, getattr(f, "orthBase", None) or t.surface,
                        hiragana(getattr(f, "kanaBase", None) or getattr(f, "kana", None) or ""),
                        getattr(f, "lemma", None) or ""))
        return out


def lookup(text, at):
    """Palavra na posição `at`: tenta a maior sequência de tokens que exista no dicionário."""
    toks = tokens(text)
    i = next((k for k, t in enumerate(toks) if t[0] <= at < t[1]), None)
    if i is None:
        return None
    con = sqlite3.connect(DB)
    try:
        for j in range(min(len(toks), i + 6), i, -1):
            span, last = toks[i:j], toks[j - 1]
            if any(a[1] != b[0] for a, b in zip(span, span[1:])):
                continue
            head = "".join(t[2] for t in span[:-1])
            forms = [head + last[2], head + last[3]]
            if j == i + 1:
                forms.append(last[5].split("-")[0])
            for form in dict.fromkeys(f for f in forms if f):
                rows = con.execute("SELECT DISTINCT e.id, e.body FROM term t JOIN entry e ON e.id=t.id "
                                   "WHERE t.text=? ORDER BY t.score DESC LIMIT 6", (form,)).fetchall()
                if rows:
                    found = [json.loads(r[1]) for r in rows]
                    if j == i + 1:  # homógrafos: leitura do analisador primeiro
                        found.sort(key=lambda e: last[4] not in [hiragana(k) for k in e["kana"]])
                    return {"start": span[0][0], "end": last[1], "term": form, "entries": found}
    finally:
        con.close()
    return {"start": toks[i][0], "end": toks[i][1], "term": toks[i][2], "entries": []}


# ---------- Anki ----------
def anki(action, **params):
    body = json.dumps({"action": action, "version": 6, "params": params}).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:8765", body), timeout=15) as r:
            v = json.load(r)
    except OSError:
        raise ValueError("Anki fechado. Abra o Anki e tente de novo.")
    if v.get("error"):
        raise ValueError("Anki: " + v["error"])
    return v["result"]


def crop(vid, img, box):
    path = inside(inside(LIB, vid), img)
    with Image.open(path) as im:
        w, h = im.size
        x0, y0, x1, y1 = (int(v) for v in box)
        # margem para o quadro em volta do balão entrar no cartão
        mx, my = int(w * .15), int(h * .10)
        area = (max(0, x0 - mx), max(0, y0 - my), min(w, x1 + mx), min(h, y1 + my))
        if area[0] >= area[2] or area[1] >= area[3]:
            raise ValueError("Recorte inválido")
        im = im.crop(area).convert("RGB")
        im.thumbnail((900, 900))
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=85)
    return buf.getvalue()


def make_note(d, picture=None):
    s, a, b = d["sentence"], int(d["start"]), int(d["end"])
    e = html.escape
    frase = e(s[:a]) + "<b>" + e(s[a:b]) + "</b>" + e(s[b:])
    return {"deckName": DECK, "modelName": MODEL, "tags": ["leitor-manga"],
            "options": {"allowDuplicate": False, "duplicateScope": "deck"},
            "fields": dict(zip(FIELDS, [e(d["term"]), e(d["reading"]), e(d["meaning"]).replace("\n", "<br>"),
                                        frase, "", e(f'{d["id"]} · p. {int(d["page"])}')])),
            "picture": [picture] if picture else []}


def add_note(d):
    jpg = crop(d["id"], d["img"], d["box"])
    if MODEL not in anki("modelNames"):
        anki("createModel", modelName=MODEL, inOrderFields=FIELDS,
             css=".card{font:22px sans-serif;text-align:center}.w{font-size:44px}b{color:#e7442d}img{max-width:100%}"
                 ".s{color:#888;font-size:14px}",
             cardTemplates=[{"Name": "Leitura", "Front": '<div class="w">{{Palavra}}</div><p>{{Frase}}</p>',
                             "Back": '{{FrontSide}}<hr id="answer"><p>{{Leitura}}</p><p>{{Significado}}</p>'
                                     '{{Imagem}}<p class="s">{{Fonte}}</p>'}])
    anki("createDeck", deck=DECK)
    name = "leitor-manga-" + re.sub(r"\W+", "-", f'{d["id"]}-{d["page"]}-{d["box"][0]}-{d["box"][1]}') + ".jpg"
    return anki("addNote", note=make_note(d, {"data": base64.b64encode(jpg).decode(), "filename": name,
                                              "fields": ["Imagem"]}))


# ---------- mangá online ----------
def details(mal_id):
    m = catalog.get([mal_id]).get(mal_id)
    if not m:
        raise FileNotFoundError
    m["list"] = next((x["list"] for x in store.library() if x["id"] == mal_id), "")
    m["progress"] = store.progress(f"mal:{mal_id}")
    m["read"] = store.chapters_read(f"mal:{mal_id}")
    return m


SOURCES = sources.load()


def source(name):
    if name not in SOURCES:
        raise ValueError("Fonte não instalada: " + name)
    return SOURCES[name]


def editions(mal_id, name):
    src = source(name)
    m = catalog.get([mal_id]).get(mal_id)
    if not m:
        raise FileNotFoundError
    ref = store.match(name, mal_id, lambda: src.find(mal_id, [m["title"], m["title_en"], m["title_ja"]]))
    shops = getattr(src, "official", None)  # opcional no contrato das fontes
    return {"ref": ref, "langs": src.languages(ref) if ref else [], "official": shops(ref) if ref and shops else []}


def chapter_list(name, ref, lang, fill=False):
    """Com fill, os capítulos que faltam no idioma vêm em inglês."""
    src = source(name)
    out = [{**c, "lang": lang} for c in src.chapters(ref, lang)]
    if fill and lang != "en" and "en" in src.languages(ref):
        out = sources.merge(out, [{**c, "lang": "en"} for c in src.chapters(ref, "en")])
    return out


def newest(mal_id, lang, name):
    """Lista atual de capítulos legíveis de um título da estante, para os avisos."""
    name = name if name in SOURCES else next(iter(SOURCES))
    ed = editions(mal_id, name)
    if not ed["langs"]:
        return name, "", []
    lang = next((x for x in (lang, "pt-br", "en") if x in ed["langs"]), ed["langs"][0])
    return name, lang, [c for c in source(name).chapters(ed["ref"], lang) if not c.get("url")]


def with_titles(rows, get_id):
    """Junta título e capa do catálogo às linhas do usuário; itens locais ficam sem capa."""
    info = catalog.get([i for i in map(get_id, rows) if i])
    return [{**r, **{k: info[get_id(r)][k] for k in ("title", "title_en", "title_ja", "cover", "type")}} if get_id(r) in info else r for r in rows]


# ---------- HTTP ----------
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 60

    def log_message(self, *a):
        pass

    def reply(self, code, body, ctype="application/json; charset=utf-8", cache="no-store", headers=()):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Referrer-Policy", "no-referrer")
        for h in headers:
            self.send_header(*h)
        if code >= 400:  # o corpo do pedido pode não ter sido lido; não reusar a conexão
            self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(body)

    def local(self):
        """Impede que outro site aberto no navegador use este servidor."""
        ip, port = self.server.server_address
        hosts = {f"{ip}:{port}"} | (set() if self.server.lan else {f"localhost:{port}"})
        origin = self.headers.get("Origin")
        return self.headers.get("Host") in hosts and (not origin or origin in {"http://" + h for h in hosts})

    def handle_request(self, fn):
        if not self.local():
            return self.reply(403, {"error": "Somente local"})
        if self.server.lan and not lan.allowed(self.client_address[0], self.headers.get("Cookie")):
            return self.enter()
        try:
            fn()
        except ConnectionError:
            pass
        except sources.SourceError as e:
            self.reply(502, {"error": str(e)})
        except KeyError as e:
            self.reply(400, {"error": f"Falta o campo {e}"})
        except (ValueError, TypeError) as e:
            self.reply(400, {"error": str(e)})
        except PermissionError:
            self.reply(403, {"error": "Só no computador"})
        except FileNotFoundError:
            self.reply(404, {"error": "Não encontrado"})
        except Exception as e:
            self.reply(500, {"error": f"Erro interno: {e}"})

    def enter(self):
        """Celular sem cookie: aceita a chave do QR code ou explica como entrar."""
        u = urlsplit(self.path)
        if self.command == "GET" and u.path == "/entrar" and lan.key_ok(parse_qs(u.query).get("k", [""])[0]):
            return self.reply(303, b"", headers=[("Location", "/"), ("Set-Cookie",
                              f"{lan.COOKIE}={lan.config()['key']}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax")])
        if u.path.startswith("/api/"):
            return self.reply(401, {"error": "Celular desconectado. Leia o QR code de novo."})
        self.reply(401, '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
                        '<title>Leitor de mangá</title><h1>Leia o QR code</h1><p>No computador, abra o leitor e entre em '
                        '<b>Ler no celular</b>.'.encode(), "text/html; charset=utf-8")

    def only_here(self):
        if self.server.lan:
            raise PermissionError

    def do_GET(self):
        self.handle_request(self.get)

    def do_POST(self):
        self.handle_request(self.post)

    def get(self):
        u = urlsplit(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        if u.path in STATIC:
            name, ctype = STATIC[u.path]
            self.reply(200, (ROOT / "static" / name).read_bytes(), ctype + "; charset=utf-8", "no-cache")
        elif u.path == "/api/search":
            self.reply(200, catalog.search(q.get("q", ""), q.get("type", ""), q.get("status", ""),
                                           parse_qs(u.query).get("genre", []), q.get("order", ""), int(q.get("page", 0))))
        elif u.path == "/api/facets":
            self.reply(200, catalog.facets(), cache="max-age=3600")
        elif u.path == "/api/match":
            self.reply(200, taste.pairs())
        elif u.path == "/api/wrapped":
            self.reply(200, taste.wrapped(q["period"]))
        elif u.path == "/api/news":
            self.reply(200, {**news.state, "rows": with_titles(news.unread(), lambda r: int(r["key"][4:]))})
        elif u.path == "/api/today":
            self.reply(200, store.today())
        elif u.path == "/api/words":
            self.reply(200, store.words())
        elif u.path == "/api/backup":
            self.only_here()
            self.reply(200, backup.status())
        elif u.path == "/backup":
            self.only_here()
            self.reply(200, backup.export(), "application/octet-stream",
                       headers=[("Content-Disposition", f'attachment; filename="leitor-manga-{date.today()}.db"')])
        elif u.path == "/api/covers":
            self.reply(200, finder.status())
        elif u.path == "/entrar":
            self.reply(303, b"", headers=[("Location", "/")])
        elif u.path == "/api/celular":
            self.only_here()
            self.reply(200, lan.status())
        elif u.path == "/capa":
            data = covers.get(int(q["id"]), q.get("g") == "1")
            self.reply(200, data, sources.image_type(data), "private, max-age=604800")
        elif u.path == "/api/sources":
            self.reply(200, {k: getattr(m, "NAME", k) for k, m in SOURCES.items()})
        elif u.path == "/api/manga":
            self.reply(200, details(int(q["id"])))
        elif u.path == "/api/editions":
            self.reply(200, editions(int(q["id"]), q["source"]))
        elif u.path == "/api/chapters":
            self.reply(200, chapter_list(q["source"], q["ref"], q["lang"], q.get("fill") == "1"))
        elif u.path == "/api/pages":
            self.reply(200, {"count": source(q["source"]).page_count(q["chapter"])})
        elif u.path == "/page":
            data = source(q["source"]).image(q["chapter"], int(q["n"]))
            ctype = sources.image_type(data)
            if not ctype:
                raise sources.SourceError("A fonte não devolveu uma imagem.")
            self.reply(200, data, ctype, "private, max-age=86400")
        elif u.path == "/api/shelf":
            self.reply(200, with_titles(store.library(), lambda r: r["id"]))
        elif u.path == "/api/history":
            self.reply(200, with_titles(store.progress(), lambda r: int(r["key"][4:]) if r["key"].startswith("mal:") else None))
        elif u.path == "/api/progress":
            self.reply(200, store.progress(q["key"]))
        elif u.path == "/api/library":
            self.reply(200, library())
        elif u.path == "/api/volume":
            self.reply(200, volume(q["v"]))
        elif u.path == "/api/ocr":
            self.reply(200, ocr_status())
        elif u.path == "/img":
            p = inside(inside(LIB, q["v"]), q["p"])
            if p.suffix.lower() not in IMGS:
                raise ValueError("Não é imagem")
            self.reply(200, p.read_bytes(), mimetypes.guess_type(p.name)[0] or "image/webp", "max-age=3600")
        else:
            self.reply(404, {"error": "Não encontrado"})

    def find(self):
        n = int(self.headers.get("Content-Length", 0))
        if not 0 < n <= 8_000_000:
            raise ValueError("Use uma imagem de até 8 MB.")
        im = finder.decode(self.rfile.read(n))
        if self.path == "/api/find/cover":
            text, hits = [], finder.by_cover(im)
        else:
            text = finder.read_text(im)
            hits = finder.by_text(text)
        self.reply(200, {"text": text, "hits": with_titles(hits, lambda r: r["id"])})

    def restore(self):
        self.only_here()
        n = int(self.headers.get("Content-Length", 0))
        if not 0 < n <= backup.MAX:
            raise ValueError("Arquivo vazio ou grande demais.")
        self.reply(200, {"saved": backup.restore(self.rfile.read(n))})

    def post(self):
        if self.path == "/api/restore" and self.headers.get("Content-Type") == "application/octet-stream":
            return self.restore()
        if self.path in ("/api/find/cover", "/api/find/text") and self.headers.get("Content-Type", "").startswith("image/"):
            return self.find()
        if self.headers.get("Content-Type") != "application/json":
            raise ValueError("JSON esperado")
        n = int(self.headers.get("Content-Length", 0))
        if n > 100_000:
            raise ValueError("Pedido grande demais")
        d = json.loads(self.rfile.read(n))
        if self.path == "/api/ocr":
            ocr_start(d["id"])
            self.reply(200, {"ok": True})
        elif self.path == "/api/news":
            if d.get("clear"):
                news.clear()
            else:
                threading.Thread(target=news.check, args=(newest,), daemon=True).start()
            self.reply(200, {"ok": True})
        elif self.path == "/api/goal":
            store.set_goal(d["pages"])
            self.reply(200, store.today())
        elif self.path == "/api/words":
            store.drop_word(d["term"], d["reading"]) if d.get("drop") else store.save_word(d)
            self.reply(200, {"ok": True})
        elif self.path == "/api/match":
            self.reply(200, taste.recommend(d["picks"]))
        elif self.path == "/api/covers":
            finder.index_start()
            self.reply(200, {"ok": True})
        elif self.path == "/api/celular":
            self.only_here()
            key = secrets.token_urlsafe(24) if d.get("reset") else lan.config()["key"]
            if d["on"]:
                lan.start(Handler, PORT)
            else:
                lan.stop()
            lan.save(bool(d["on"]), key)
            self.reply(200, lan.status())
        elif self.path == "/api/list":
            if int(d["id"]) not in catalog.get([d["id"]]):
                raise FileNotFoundError
            store.set_list(d["id"], d["list"])
            self.reply(200, {"ok": True})
        elif self.path == "/api/progress":
            store.save_progress(*(d[k] for k in ("key", "chapter", "label", "lang", "source", "first", "page", "pages")), d.get("n"), d.get("total"))
            self.reply(200, {"ok": True})
        elif self.path == "/api/lookup":
            self.reply(200, lookup(d["text"], int(d["at"])))
        elif self.path == "/api/anki":
            note = add_note(d)
            store.word_done(d["term"], d["reading"])
            self.reply(200, {"note": note})
        else:
            self.reply(404, {"error": "Não encontrado"})


def main():
    LIB.mkdir(exist_ok=True)
    if not DB.exists():
        print("Preparando o dicionário (só na primeira vez)...")
        build_dict(ROOT / "dados" / "jmdict.zip", DB)
    if not catalog.DB.exists():
        print("Preparando o catálogo (só na primeira vez)...")
        catalog.build()
    store.init()
    news.init()
    url = f"http://127.0.0.1:{PORT}/"
    try:
        server = lan.Server(("127.0.0.1", PORT), Handler)
    except OSError:
        print("O leitor já está aberto em", url)
        webbrowser.open(url)
        return
    print("Leitor em", url, "- feche esta janela para encerrar.")
    try:
        backup.daily()
    except (OSError, sqlite3.Error) as e:
        print("Backup de hoje falhou:", e)
    threading.Thread(target=news.loop, args=(newest,), daemon=True).start()
    if lan.config()["on"]:
        try:
            lan.start(Handler, PORT)
            print("Celular ligado na rede de casa.")
        except ValueError as e:
            print("Celular desligado:", e)
    if "--no-browser" not in sys.argv:
        webbrowser.open(url)
    server.serve_forever()


if __name__ == "__main__":
    main()
