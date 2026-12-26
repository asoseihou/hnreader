"""Acha o título a partir de uma imagem, sem enviá-la a lugar nenhum: capa por hash e texto japonês por OCR."""
import difflib
import io
import re
import sqlite3
import tempfile
import threading
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path

import urllib3
from PIL import Image, ImageChops

import catalog

DB = Path(__file__).resolve().parent / "dados" / "capas.db"
SIDE = 16
# medido em 26/12/2026: a capa certa fica até ~80 bits (torta ou cortada em 4%); as outras, acima de ~94 em 90 capas
SURE, MAYBE = 70, 84
TOP = 5000  # shortcut: só as capas mais populares; subir se o Finder errar títulos obscuros (4 KB por capa)
MAX_PIXELS = 40_000_000
http = urllib3.PoolManager(maxsize=4, headers={"User-Agent": "LeitorMangaLocal/1.0"}, timeout=15)


def decode(data):
    """Abre bytes não confiáveis; confere as dimensões antes de descompactar."""
    try:
        im = Image.open(io.BytesIO(data), formats=("JPEG", "PNG", "WEBP"))
        if im.width * im.height > MAX_PIXELS or min(im.size) < 32:
            raise ValueError("Imagem grande ou pequena demais.")
        return im.convert("RGB")
    except (OSError, SyntaxError, Image.DecompressionBombError) as e:
        raise ValueError("Use uma imagem JPG, PNG ou WebP.") from e


def dhash(im):
    p = im.convert("L").resize((SIDE + 1, SIDE), Image.LANCZOS).tobytes()
    v = 0
    for y in range(SIDE):
        for x in range(SIDE):
            i = y * (SIDE + 1) + x
            v = v << 1 | (p[i] > p[i + 1])
    return v


def trim(im):
    """Remove moldura de cor uniforme, comum em print de tela."""
    bg = Image.new("RGB", im.size, im.getpixel((0, 0)))
    box = ImageChops.difference(im, bg).convert("L").point(lambda v: 255 if v > 24 else 0).getbbox()
    return im.crop(box) if box and min(box[2] - box[0], box[3] - box[1]) >= 32 else im


# ---------- índice de capas ----------
def connect():
    con = sqlite3.connect(DB, timeout=10)
    con.execute("CREATE TABLE IF NOT EXISTS cover(id INTEGER PRIMARY KEY, hash BLOB)")
    return closing(con)


state = {"running": False, "error": None}
state_lock = threading.Lock()


def wanted():
    with catalog.connect() as con:
        return dict(con.execute("SELECT id, cover FROM manga WHERE cover IS NOT NULL ORDER BY members DESC LIMIT ?", (TOP,)).fetchall())


def status():
    with connect() as con:
        done = con.execute("SELECT count(*) FROM cover").fetchone()[0]
    return {**state, "done": done, "total": TOP}


def index_start():
    with state_lock:
        if state["running"]:
            return
        state.update(running=True, error=None)
    threading.Thread(target=index_run, daemon=True).start()


def index_run():
    stop = threading.Event()

    def fetch(item):
        mid, url = item
        if stop.is_set():
            return
        time.sleep(.25)  # 4 conexões: no máximo ~16 pedidos/s
        try:
            r = http.request("GET", url.rsplit(".", 1)[0] + "t.jpg", redirect=False, retries=False)
        except urllib3.exceptions.HTTPError:
            return  # tenta de novo na próxima vez
        if r.status in (403, 429):
            stop.set()
            state["error"] = "O MyAnimeList pediu uma pausa. Continue mais tarde."
        elif r.status == 404:
            return mid, None
        elif r.status == 200:
            try:
                return mid, dhash(decode(r.data)).to_bytes(SIDE * SIDE // 8)
            except ValueError:
                return mid, None
    try:
        with connect() as con:
            have = {r[0] for r in con.execute("SELECT id FROM cover")}
            todo = [(i, u) for i, u in wanted().items() if i not in have]
            with ThreadPoolExecutor(4) as pool:
                for start in range(0, len(todo), 100):
                    if stop.is_set():
                        break
                    con.executemany("INSERT OR REPLACE INTO cover VALUES(?,?)", filter(None, pool.map(fetch, todo[start:start + 100])))
                    con.commit()
    except Exception as e:
        state["error"] = str(e)
    finally:
        state["running"] = False


# ---------- busca ----------
def by_cover(im):
    hashes = {dhash(im), dhash(trim(im))}
    with connect() as con:
        rows = con.execute("SELECT id, hash FROM cover WHERE hash IS NOT NULL").fetchall()
    near = []
    for mid, h in rows:
        v = int.from_bytes(h)
        d = min((v ^ q).bit_count() for q in hashes)
        if d <= MAYBE:
            near.append((d, mid))
    return [{"id": i, "sure": d <= SURE} for d, i in sorted(near)[:6]]


reader = None
reader_lock = threading.Lock()


def read_text(im):
    """Linhas em japonês na imagem. O modelo carrega no primeiro uso e fica na memória."""
    global reader
    with reader_lock:
        if reader is None:
            from mokuro.manga_page_ocr import MangaPageOcr
            reader = MangaPageOcr()
        with tempfile.TemporaryDirectory() as t:
            path = Path(t) / "i.png"
            im.save(path)
            blocks = reader(path)["blocks"]
        out = []
        for b in blocks:
            # letra grande de título sai picada na leitura por linha; o bloco inteiro costuma sair melhor
            x0, y0, x1, y1 = b["box"]
            pad = max(8, (y1 - y0) // 10)
            whole = reader.mocr(im.crop((max(0, x0 - pad), max(0, y0 - pad), min(im.width, x1 + pad), min(im.height, y1 + pad))))
            out += ["".join(b["lines"]), whole]
        return list(dict.fromkeys(out))


def plain(s):
    return re.sub(r"[\W_]", "", unicodedata.normalize("NFKC", s)).casefold()


def contains(a, b):
    """Um contém o outro: 東京喰種 na capa, 東京喰種トーキョーグール no catálogo."""
    return min(len(a), len(b)) >= 3 and (a in b or b in a)


def by_text(lines):
    """Títulos japoneses parecidos com cada trecho lido."""
    best = {}
    with catalog.connect() as con:
        rows = [(r["id"], plain(r["title_ja"]), r["members"]) for r in con.execute(
            "SELECT id, title_ja, members FROM manga WHERE title_ja<>''")]
    for line in {plain(s)[:60] for s in lines}:
        if len(line) < 2:
            continue
        chars = set(line)
        # letras em comum é um filtro barato; a comparação cara fica só com os 80 melhores
        near = sorted(((contains(line, t) + len(chars & set(t)) / max(len(chars), len(set(t))), n, i, t) for i, t, n in rows if t), reverse=True)[:80]
        for _, n, i, t in near:
            s = difflib.SequenceMatcher(None, line, t, autojunk=False).ratio()
            if contains(line, t):
                s = .75 + s / 4
            if s >= .6:
                best[i] = max(best.get(i, (0, 0)), (round(s, 2), n))
    top = sorted(best.items(), key=lambda kv: kv[1], reverse=True)[:6]
    return [{"id": i, "sure": s >= .9} for i, (s, _) in top]
