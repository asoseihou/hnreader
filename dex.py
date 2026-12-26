"""Cliente da API pública do MangaDex. Regras: https://api.mangadex.org/docs/2-limitations/"""
import json
import re
import threading
import time
from urllib.parse import urlencode, urlsplit

import urllib3

from sources import SourceError, chapter_order, image_type

NAME = "MangaDex"
API = "https://api.mangadex.org"
UUID = re.compile(r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}")
LANG = re.compile(r"[a-z]{2}(?:-[a-z]{2,3})?")
MAX_IMAGE = 30_000_000
http = urllib3.PoolManager(maxsize=8, headers={"User-Agent": "LeitorMangaLocal/1.0"},
                           timeout=urllib3.Timeout(connect=8, read=25))


class Throttle:
    """Reserva horários de saída; quem não couber na espera máxima falha em vez de enfileirar sem fim."""

    def __init__(self, gap, max_wait):
        self.gap, self.max_wait, self.next, self.lock = gap, max_wait, 0.0, threading.Lock()

    def wait(self):
        with self.lock:
            start = max(time.monotonic(), self.next)
            delay = start - time.monotonic()
            if delay > self.max_wait:
                raise SourceError("Muitos pedidos ao MangaDex. Espere um pouco.")
            self.next = start + self.gap
        time.sleep(max(0, delay))


class Cache:
    """TTL com voo único: pedidos simultâneos da mesma chave geram uma só chamada."""

    def __init__(self, ttl, size):
        self.ttl, self.size, self.data, self.locks, self.lock = ttl, size, {}, {}, threading.Lock()

    def get(self, key, load):
        with self.lock:
            gate = self.locks.setdefault(key, threading.Lock())
        with gate:
            hit = self.data.get(key)
            if hit and hit[0] > time.monotonic():
                return hit[1]
            value = load()
            with self.lock:
                self.data.pop(key, None)
                self.data[key] = (time.monotonic() + self.ttl, value)
                while len(self.data) > self.size:
                    old = next(iter(self.data))
                    del self.data[old]
                    self.locks.pop(old, None)
            return value

    def drop(self, key):
        with self.lock:
            self.data.pop(key, None)


calls, deliveries = Throttle(.26, 6), Throttle(1.55, 10)  # 5/s no geral, 40/min em at-home
mangas, feeds, servers = Cache(600, 200), Cache(300, 60), Cache(600, 30)
blocked_until = 0.0


def api(path, params=()):
    global blocked_until
    if time.monotonic() < blocked_until:
        raise SourceError("O MangaDex pediu uma pausa. Tente em alguns minutos.")
    if path.startswith("/at-home/"):
        deliveries.wait()
    calls.wait()
    try:
        r = http.request("GET", API + path + ("?" + urlencode(params) if params else ""), redirect=False, retries=False)
    except urllib3.exceptions.HTTPError as e:
        raise SourceError("Sem resposta do MangaDex.") from e
    if r.status in (403, 429):
        until = r.headers.get("X-RateLimit-Retry-After", "")
        pause = float(until) - time.time() if until.isdigit() else 60
        blocked_until = time.monotonic() + min(max(pause, 5), 900)
        raise SourceError("O MangaDex pediu uma pausa. Tente em alguns minutos.")
    if r.status == 404:
        raise SourceError("Não está mais disponível no MangaDex.")
    if r.status != 200:
        raise SourceError(f"MangaDex indisponível ({r.status}).")
    try:
        return json.loads(r.data)
    except ValueError as e:
        raise SourceError("Resposta inválida do MangaDex.") from e


def check(value, pattern):
    if not isinstance(value, str) or not pattern.fullmatch(value):
        raise ValueError("Identificador inválido")
    return value


def titles(a):
    return {v.strip().casefold() for t in [a["title"], *a["altTitles"]] for v in t.values()}


def find(mal_id, names):
    """Acha o mangá pelo id do MyAnimeList; sem ele, só aceita título exato e único."""
    names = list(dict.fromkeys(n for n in names if n))
    exact = {}
    for name in names:
        for m in api("/manga", [("title", name), ("limit", 30)])["data"]:
            a = m["attributes"]
            mal = (a.get("links") or {}).get("mal")
            if mal == str(mal_id):
                return m["id"]
            if not mal and titles(a) & {n.strip().casefold() for n in names}:
                exact[m["id"]] = True
    return next(iter(exact)) if len(exact) == 1 else None


def languages(dex_id):
    check(dex_id, UUID)
    a = mangas.get(dex_id, lambda: api("/manga/" + dex_id)["data"]["attributes"])
    return sorted(x for x in a["availableTranslatedLanguages"] if x)


def chapters(dex_id, lang):
    check(dex_id, UUID)
    check(lang, LANG)
    return feeds.get((dex_id, lang), lambda: load_chapters(dex_id, lang))


def load_chapters(dex_id, lang):
    out, seen, offset, official = [], set(), 0, {}
    while offset < 10_000:  # teto de paginação da API
        r = api(f"/manga/{dex_id}/feed", [
            ("translatedLanguage[]", lang), ("order[volume]", "asc"), ("order[chapter]", "asc"),
            ("includes[]", "scanlation_group"), ("includeFuturePublishAt", 0), ("limit", 500), ("offset", offset)])
        if not r["data"]:
            break
        for c in r["data"]:
            a = c["attributes"]
            n = a["chapter"]
            if n and str(a.get("externalUrl") or "").startswith("https://"):  # publicado no site da editora
                official.setdefault(n, {"id": c["id"], "n": n, "title": a["title"] or "", "pages": 0,
                                        "by": urlsplit(a["externalUrl"]).hostname.removeprefix("www."), "url": a["externalUrl"]})
            if a.get("externalUrl") or a.get("isUnavailable") or not a["pages"] or (n and n in seen):
                continue
            seen.add(n)
            groups = [x["attributes"]["name"] for x in c["relationships"]
                      if x["type"] == "scanlation_group" and x.get("attributes")]
            out.append({"id": c["id"], "n": n, "title": a["title"] or "", "pages": a["pages"], "by": " · ".join(groups)})
        offset += len(r["data"])
        if offset >= r["total"]:
            break

    return sorted(out + [c for n, c in official.items() if n not in seen], key=chapter_order)


def official(dex_id):
    """Onde comprar ou ler com licença, segundo a ficha do MangaDex."""
    check(dex_id, UUID)
    a = mangas.get(dex_id, lambda: api("/manga/" + dex_id)["data"]["attributes"])
    links = a.get("links") or {}
    if links.get("bw"):
        links = {**links, "bw": "https://bookwalker.jp/" + links["bw"]}
    names = {"raw": "Edição original", "engtl": "Edição em inglês", "bw": "BookWalker", "ebj": "eBookJapan", "amz": "Amazon"}
    return [{"name": v, "url": links[k]} for k, v in names.items() if str(links.get(k, "")).startswith(("https://", "http://"))]


def server(chapter):
    def load():
        r = api("/at-home/server/" + chapter, [("forcePort443", "true")])
        base, c = urlsplit(r["baseUrl"]), r["chapter"]
        host = base.hostname or ""
        if base.scheme != "https" or not (host == "uploads.mangadex.org" or host.endswith(".mangadex.network")):
            raise SourceError("Servidor de imagens desconhecido.")
        if not re.fullmatch(r"[0-9a-f]+", c["hash"]) or not all(re.fullmatch(r"[\w-]+\.\w+", f) for f in c["data"]):
            raise SourceError("Capítulo inválido.")
        return {"base": r["baseUrl"], "hash": c["hash"], "files": c["data"]}
    return servers.get(check(chapter, UUID), load)


def page_count(chapter):
    return len(server(chapter)["files"])


def image(chapter, n):
    s = server(chapter)
    if not 1 <= n <= len(s["files"]):
        raise ValueError("Página inválida")
    url = f'{s["base"]}/data/{s["hash"]}/{s["files"][n - 1]}'
    t, data, cached, ok = time.monotonic(), b"", False, False
    try:
        r = http.request("GET", url, redirect=False, retries=False, preload_content=False)
        try:
            cached = r.headers.get("X-Cache", "").startswith("HIT")
            data = r.read(MAX_IMAGE + 1)
        finally:
            r.release_conn()
        ok = r.status == 200 and len(data) <= MAX_IMAGE and image_type(data) is not None
    except urllib3.exceptions.HTTPError:
        pass
    if ".mangadex.network" in url:
        threading.Thread(target=report, args=(url, ok, cached, len(data), int((time.monotonic() - t) * 1000)),
                         daemon=True).start()
    if not ok:
        servers.drop(chapter)  # a próxima tentativa recebe outro servidor
        raise SourceError("Página indisponível.")
    return data


def report(url, ok, cached, size, ms):
    """O protocolo MangaDex@Home pede este retorno sobre os servidores voluntários."""
    try:
        http.request("POST", "https://api.mangadex.network/report", redirect=False, retries=False, timeout=5,
                     json={"url": url, "success": ok, "cached": cached, "bytes": size, "duration": ms})
    except urllib3.exceptions.HTTPError:
        pass
