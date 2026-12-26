"""Capas repassadas direto do MyAnimeList, sem guardar cópia: o celular só precisa falar com este computador."""
import urllib3

import catalog
from sources import SourceError, image_type

MAX = 5_000_000
http = urllib3.PoolManager(maxsize=8, block=True, headers={"User-Agent": "LeitorMangaLocal/1.0"}, timeout=15)


def get(mal_id, large=False):
    m = catalog.get([mal_id]).get(int(mal_id))
    if not m or not m["cover"]:
        raise FileNotFoundError
    stem, ext = m["cover"].rsplit(".", 1)
    try:
        r = http.request("GET", f"{stem}{'l' if large else ''}.{ext}", redirect=False, retries=False)
    except urllib3.exceptions.HTTPError as e:
        raise SourceError("Sem resposta do MyAnimeList.") from e
    if r.status == 404:
        raise FileNotFoundError
    if r.status != 200 or len(r.data) > MAX or not image_type(r.data):
        raise SourceError("Capa indisponível.")
    return r.data
