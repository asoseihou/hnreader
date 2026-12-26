import json, sys
from PIL import Image
from mokuro.manga_page_ocr import MangaPageOcr

reader = MangaPageOcr()
im = Image.open(sys.argv[1]).convert("RGB")
out = []
for b in reader(sys.argv[1])["blocks"]:
    # letra grande de título sai picada na leitura por linha; o bloco inteiro costuma sair melhor
    x0, y0, x1, y1 = b["box"]
    pad = max(8, (y1 - y0) // 10)
    out += ["".join(b["lines"]), reader.mocr(im.crop((max(0, x0 - pad), max(0, y0 - pad), min(im.width, x1 + pad), min(im.height, y1 + pad))))]
print("\n" + json.dumps(out))
