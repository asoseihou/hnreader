"""Dados do usuário. Fica separado do catálogo para que recriar um nunca apague o outro."""
import json
import re
import sqlite3
import time
from contextlib import contextmanager
from datetime import date, timedelta
from pathlib import Path

DB = Path(__file__).resolve().parent / "dados" / "usuario.db"
LISTS = {"lendo", "quero", "pausado", "largado", "lido"}
KEY = re.compile(r"mal:\d{1,9}|local:.{1,400}")


@contextmanager
def connect():
    con = sqlite3.connect(DB, timeout=10)
    con.row_factory = sqlite3.Row
    try:
        with con:  # commit ou rollback
            yield con
    finally:
        con.close()


def init():
    with connect() as con:
        con.execute("PRAGMA journal_mode=WAL")
        con.executescript("""
            CREATE TABLE IF NOT EXISTS library(id INTEGER PRIMARY KEY, list TEXT NOT NULL, added REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS progress(key TEXT PRIMARY KEY, chapter TEXT NOT NULL, label TEXT NOT NULL,
                lang TEXT NOT NULL, source TEXT NOT NULL, page INTEGER NOT NULL, pages INTEGER NOT NULL, updated REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS seen(key TEXT, chapter TEXT, page INTEGER, day TEXT,
                PRIMARY KEY(key, chapter, page)) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS finished(key TEXT, chapter TEXT, day TEXT, PRIMARY KEY(key, chapter)) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS source_match(source TEXT, id INTEGER, ref TEXT, checked REAL NOT NULL, PRIMARY KEY(source, id));
            CREATE TABLE IF NOT EXISTS vocab(term TEXT, reading TEXT, meaning TEXT, sentence TEXT, start INTEGER, end INTEGER,
                origin TEXT, page INTEGER, img TEXT, box TEXT, times INTEGER, added REAL, anki INTEGER, PRIMARY KEY(term, reading));
            CREATE TABLE IF NOT EXISTS setting(name TEXT PRIMARY KEY, value TEXT);
        """)
        have = {r["name"] for r in con.execute("PRAGMA table_info(progress)")}
        for col in {"n", "total"} - have:  # posição do capítulo na lista da fonte
            con.execute(f"ALTER TABLE progress ADD COLUMN {col} INTEGER")


def set_list(mal_id, name):
    if name and name not in LISTS:
        raise ValueError("Lista inválida")
    with connect() as con:
        if name:
            con.execute("INSERT INTO library VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET list=excluded.list",
                        (int(mal_id), name, time.time()))
        else:
            con.execute("DELETE FROM library WHERE id=?", (int(mal_id),))


def library():
    with connect() as con:
        return [dict(r) for r in con.execute("SELECT l.id,l.list,p.label,p.page,p.pages,p.n,p.total FROM library l "
                                              "LEFT JOIN progress p ON p.key='mal:'||l.id ORDER BY l.added DESC")]


def save_progress(key, chapter, label, lang, source, first, page, pages, n=None, total=None):
    """first..page são as páginas visíveis (duas na página dupla)."""
    first, page, pages = int(first), int(page), int(pages)
    n, total = (int(n), int(total)) if n and total else (None, None)
    if not KEY.fullmatch(key) or not 0 <= first <= page < pages <= 5000 or page - first > 1 or (n and not 1 <= n <= total):
        raise ValueError("Progresso inválido")
    with connect() as con:
        con.execute("INSERT OR REPLACE INTO progress(key,chapter,label,lang,source,page,pages,updated,n,total) VALUES(?,?,?,?,?,?,?,?,?,?)",
                    (key, str(chapter)[:400], str(label)[:200], str(lang)[:10], str(source)[:30], page, pages, time.time(), n, total))
        con.executemany("INSERT OR IGNORE INTO seen VALUES(?,?,?,date('now','localtime'))",
                        [(key, str(chapter)[:400], p) for p in range(first, page + 1)])
        if page == pages - 1:
            con.execute("INSERT OR IGNORE INTO finished VALUES(?,?,date('now','localtime'))", (key, str(chapter)[:400]))


def progress(key=None):
    with connect() as con:
        if key:
            r = con.execute("SELECT * FROM progress WHERE key=?", (key,)).fetchone()
            return dict(r) if r else None
        return [dict(r) for r in con.execute("SELECT * FROM progress ORDER BY updated DESC LIMIT 200")]


def chapters_read(key):
    """Páginas já vistas por capítulo e os capítulos terminados."""
    with connect() as con:
        return {"seen": {r["chapter"]: r["c"] for r in con.execute("SELECT chapter, count(*) c FROM seen WHERE key=? GROUP BY chapter", (key,))},
                "done": [r["chapter"] for r in con.execute("SELECT chapter FROM finished WHERE key=?", (key,))]}


# ---------- vocabulário ----------
def save_word(d):
    """Guarda a palavra consultada; repetir a consulta só aumenta a contagem e mantém a primeira frase."""
    text = [str(d[k])[:n] for k, n in (("term", 100), ("reading", 100), ("meaning", 2000), ("sentence", 500))]
    if not text[0]:
        raise ValueError("Palavra vazia")
    box = [int(v) for v in d["box"]][:4]
    with connect() as con:
        con.execute("INSERT INTO vocab VALUES(?,?,?,?,?,?,?,?,?,?,1,?,0) ON CONFLICT(term,reading) DO UPDATE SET times=times+1",
                    (*text, int(d["start"]), int(d["end"]), str(d["id"])[:400], int(d["page"]), str(d["img"])[:400], json.dumps(box), time.time()))


def words():
    with connect() as con:
        return [{**dict(r), "box": json.loads(r["box"])} for r in con.execute("SELECT * FROM vocab ORDER BY added DESC LIMIT 1000")]


def word_done(term, reading):
    with connect() as con:
        con.execute("UPDATE vocab SET anki=1 WHERE term=? AND reading=?", (term, reading))


def drop_word(term, reading):
    with connect() as con:
        con.execute("DELETE FROM vocab WHERE term=? AND reading=?", (term, reading))


# ---------- meta diária ----------
def set_goal(pages):
    pages = int(pages)
    if not 0 <= pages <= 2000:
        raise ValueError("Meta entre 0 e 2000 páginas")
    with connect() as con:
        con.execute("INSERT OR REPLACE INTO setting VALUES('goal',?)", (str(pages),))


def today(day=None):
    """Páginas novas de hoje e dias seguidos com a meta cumprida; hoje só conta depois de cumprida."""
    day = day or date.today()
    with connect() as con:
        r = con.execute("SELECT value FROM setting WHERE name='goal'").fetchone()
        goal = int(r["value"]) if r else 0
        per_day = {r["day"]: r["n"] for r in con.execute("SELECT day, count(*) n FROM seen GROUP BY day")}
    pages, streak = per_day.get(day.isoformat(), 0), 0
    if goal:
        d = day if pages >= goal else day - timedelta(days=1)
        while per_day.get(d.isoformat(), 0) >= goal:
            streak += 1
            d -= timedelta(days=1)
    return {"goal": goal, "pages": pages, "streak": streak}


def match(source, mal_id, find):
    """Lembra o par título→fonte; um "não achei" vale por 7 dias."""
    with connect() as con:
        r = con.execute("SELECT * FROM source_match WHERE source=? AND id=?", (source, mal_id)).fetchone()
    if r and (r["ref"] or time.time() - r["checked"] < 7 * 86400):
        return r["ref"]
    ref = find()
    with connect() as con:
        con.execute("INSERT OR REPLACE INTO source_match VALUES(?,?,?,?)", (source, mal_id, ref, time.time()))
    return ref
