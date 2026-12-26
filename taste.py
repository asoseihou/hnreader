"""Match (recomendação por escolhas) e Wrapped (retrospectiva de leitura)."""
import math
import random
from collections import Counter
from datetime import date, timedelta

import catalog
import store


def pool(limit):
    with catalog.connect() as con:
        return [dict(r) for r in con.execute(
            "SELECT id,title,title_en,title_ja,type,score,members,cover,genres,authors FROM manga "
            "WHERE cover IS NOT NULL AND genres<>'' ORDER BY members DESC LIMIT ?", (limit,))]


def tags(m):
    return set(m["genres"].split("|"))


def pairs(n=6, rng=random):
    """Pares de títulos conhecidos com poucos gêneros em comum, para cada escolha dizer algo."""
    rows = rng.sample(pool(300), 300)
    out = []
    while len(out) < n:
        a = rows.pop()
        ta = tags(a)
        b = min(rows[:40], key=lambda m: len(ta & tags(m)) / len(ta | tags(m)))
        rows.remove(b)
        out.append([a, b])
    return out


def recommend(picks, n=3):
    """picks: [[escolhido, recusado], ...]. Gêneros raros pesam mais que os comuns."""
    if not isinstance(picks, list) or not 1 <= len(picks) <= 20:
        raise ValueError("Escolha pelo menos um título")
    picks = [(int(a), int(b)) for a, b in picks]
    rows = pool(4000)
    by_id = {m["id"]: m for m in rows}
    freq = Counter(g for m in rows for g in tags(m))
    want = Counter()
    for win, lose in picks:
        for mid, weight in ((win, 1), (lose, -.5)):
            for g in tags(by_id[mid]) if mid in by_id else ():
                want[g] += weight * math.log(len(rows) / freq[g])
    known = {x for p in picks for x in p} | {r["id"] for r in store.library()}
    known |= {int(r["key"][4:]) for r in store.progress() if r["key"].startswith("mal:")}
    # títulos derivados (spin-offs) têm o mesmo autor; um por autor deixa a lista variada
    authors = {by_id[i]["authors"] for i in known if i in by_id}

    def value(m):
        return sum(want[g] for g in tags(m)) / math.sqrt(len(tags(m))) * (m["score"] or 6) / 10
    out = []
    for m in sorted((m for m in rows if m["id"] not in known), key=value, reverse=True):
        if m["authors"] in authors:
            continue
        authors.add(m["authors"])
        why = sorted((g for g in tags(m) if want[g] > 0), key=lambda g: -want[g])[:3]
        out.append({**m, "why": why})
        if len(out) == n:
            break
    return out


def streak(days):
    """Maior sequência de dias seguidos."""
    best = run = 0
    last = None
    for d in sorted(map(date.fromisoformat, days)):
        run = run + 1 if last and d - last == timedelta(days=1) else 1
        best, last = max(best, run), d
    return best


def wrapped(period, today=None):
    today = today or date.today()
    since = {"mes": today.replace(day=1), "ano": today.replace(month=1, day=1), "tudo": date.min}.get(period)
    if since is None:
        raise ValueError("Período inválido")
    since = since.isoformat()
    with store.connect() as con:
        def rows(sql):
            return con.execute(sql, (since,)).fetchall()
        per_day = {r["day"]: r["n"] for r in rows("SELECT day, count(*) n FROM seen WHERE day>=? GROUP BY day")}
        per_key = {r["key"]: r["n"] for r in rows("SELECT key, count(*) n FROM seen WHERE day>=? GROUP BY key ORDER BY n DESC")}
        opened = rows("SELECT count(*) n FROM (SELECT DISTINCT key, chapter FROM seen WHERE day>=?)")[0]["n"]
        finished = rows("SELECT count(*) n FROM finished WHERE day>=?")[0]["n"]
    info = catalog.get([k[4:] for k in per_key if k.startswith("mal:")])
    genres, top = Counter(), []
    for key, n in per_key.items():
        m = info.get(int(key[4:])) if key.startswith("mal:") else None
        for g in m["genres"].split("|") if m and m["genres"] else ():
            genres[g] += n
        if len(top) < 5:
            top.append({"key": key, "pages": n, **({k: m[k] for k in ("title", "title_en", "title_ja", "cover")} if m else {})})
    bars = Counter()
    for d, n in per_day.items():
        bars[d if period == "mes" else d[:7]] += n
    return {"pages": sum(per_day.values()), "days": len(per_day), "streak": streak(per_day), "titles": len(per_key),
            "opened": opened, "finished": finished, "genres": genres.most_common(5), "top": top, "bars": sorted(bars.items())}
