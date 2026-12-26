"""Catálogo local (dataset do Kaggle, CC BY 4.0) em SQLite. Pode ser apagado e recriado."""
import csv
import io
import sqlite3
import zipfile
from contextlib import closing
from pathlib import Path

DB = Path(__file__).resolve().parent / "dados" / "catalogo.db"
ZIP = DB.with_name("anime-manga.zip")
PAGE = 36
ORDER = {"popular": "m.members DESC", "score": "m.score DESC, m.members DESC",
         "az": "m.title COLLATE NOCASE", "az_en": "COALESCE(NULLIF(m.title_en,''),m.title) COLLATE NOCASE",
         "az_ja": "COALESCE(NULLIF(m.title_ja,''),m.title)", "new": "m.year DESC, m.members DESC"}
SKIP_TYPES = {"Light Novel", "Novel"}


def number(s, kind=int):
    try:
        return kind(float(s))
    except ValueError:
        return None


def build(src=ZIP, db=None):
    db = db or DB
    tmp = db.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    with closing(sqlite3.connect(tmp)) as con:
        con.executescript("""
            CREATE TABLE manga(id INTEGER PRIMARY KEY, title TEXT, title_en TEXT, title_ja TEXT, type TEXT, status TEXT,
                chapters INTEGER, score REAL, members INTEGER, year INTEGER, authors TEXT, genres TEXT, synopsis TEXT, cover TEXT);
            CREATE TABLE genre(name TEXT, id INTEGER, PRIMARY KEY(name, id)) WITHOUT ROWID;
            CREATE VIRTUAL TABLE names USING fts5(title, title_en, title_ja, content='manga', content_rowid='id', tokenize='trigram');
        """)
        with zipfile.ZipFile(src) as z, z.open("manga_dataset.csv") as f:
            for r in csv.DictReader(io.TextIOWrapper(f, "utf-8", newline="")):
                genres = [g for k in ("genres", "themes", "demographics") for g in r[k].split("|") if g]
                if r["type"] in SKIP_TYPES or "Hentai" in genres:
                    continue
                # o endereço do dataset só redireciona para o cdn, único host liberado na CSP
                cover = r["image_url"].replace("https://myanimelist.net/", "https://cdn.myanimelist.net/", 1)
                if not cover.startswith("https://cdn.myanimelist.net/"):
                    cover = None
                added = con.execute(
                    "INSERT OR IGNORE INTO manga VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (int(r["mal_id"]), r["title"], r["title_english"], r["title_japanese"], r["type"], r["status"],
                     number(r["chapters"]), number(r["score"], float), number(r["members"]) or 0,
                     number(r["published_from"][:4]), r["authors"], "|".join(genres), r["synopsis"], cover)).rowcount
                if added:
                    con.executemany("INSERT OR IGNORE INTO genre VALUES(?,?)", [(g, r["mal_id"]) for g in genres])
        con.executescript("""
            INSERT INTO names(names) VALUES('rebuild');
            CREATE INDEX manga_members ON manga(members DESC);
            CREATE INDEX manga_titles ON manga(title, title_en, title_ja);
            CREATE INDEX manga_type ON manga(type, members DESC);
            ANALYZE;
        """)
        con.commit()
    tmp.replace(db)


def connect():
    con = sqlite3.connect(f"{DB.as_uri()}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    return closing(con)


def search(q="", type_="", status="", genres=(), order="popular", page=0):
    where, args = [], []
    q = q.strip()[:200]
    if len(q) >= 3:
        where.append("m.id IN (SELECT rowid FROM names WHERE names MATCH ?)")
        args.append('"' + q.replace('"', '""') + '"')
    elif q:  # o índice trigram não cobre termos de 1 ou 2 letras (ex.: 銀魂)
        where.append("m.id IN (SELECT id FROM manga WHERE instr(lower(title),lower(?)) OR instr(lower(title_en),lower(?)) "
                     "OR instr(title_ja,?))")
        args += [q] * 3
    for col, v in (("type", type_), ("status", status)):
        if v:
            where.append(f"m.{col}=?")
            args.append(v)
    for g in list(genres)[:10]:
        where.append("m.id IN (SELECT id FROM genre WHERE name=?)")
        args.append(g)
    sql = " FROM manga m" + (" WHERE " + " AND ".join(where) if where else "")
    page = max(0, min(int(page), 100_000))
    with connect() as con:
        total = con.execute("SELECT count(*)" + sql, args).fetchone()[0]
        rows = con.execute("SELECT m.id,m.title,m.title_en,m.title_ja,m.type,m.status,m.score,m.cover,m.year,m.members,m.genres" + sql +
                           f" ORDER BY {ORDER.get(order, ORDER['popular'])}, m.id LIMIT {PAGE} OFFSET ?",
                           [*args, page * PAGE]).fetchall()
    return {"total": total, "page": page, "size": PAGE, "rows": [dict(r) for r in rows]}


def facets():
    with connect() as con:
        def col(sql):
            return [r[0] for r in con.execute(sql)]
        return {"types": col("SELECT type FROM manga WHERE type<>'' GROUP BY type ORDER BY count(*) DESC"),
                "statuses": col("SELECT status FROM manga WHERE status<>'' GROUP BY status ORDER BY count(*) DESC"),
                "genres": col("SELECT DISTINCT name FROM genre ORDER BY name")}


def get(ids):
    """Mapa id -> linha completa, para uma lista de ids."""
    ids = [int(i) for i in ids]
    out = {}
    with connect() as con:
        for i in range(0, len(ids), 500):
            part = ids[i:i + 500]
            for r in con.execute(f"SELECT * FROM manga WHERE id IN ({','.join('?' * len(part))})", part):
                out[r["id"]] = dict(r)
    return out
