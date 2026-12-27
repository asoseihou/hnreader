"""Gera api/_catalogo.json.gz, o catálogo do site, a partir de dados/catalogo.db."""
import gzip, json, sqlite3
from pathlib import Path

root = Path(__file__).parent.parent
cols = "id,title,title_en,title_ja,type,status,chapters,score,members,year,authors,genres,cover,synopsis"
rows = sqlite3.connect(root / "dados/catalogo.db").execute(f"SELECT {cols} FROM manga ORDER BY members DESC, id").fetchall()
data = json.dumps({"cols": cols.split(","), "rows": rows}, ensure_ascii=False, separators=(",", ":")).encode()
(root / "api/_catalogo.json.gz").write_bytes(gzip.compress(data, 9, mtime=0))
print(len(rows), "títulos")
