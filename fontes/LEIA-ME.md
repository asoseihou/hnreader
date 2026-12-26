# Fontes

Cada `fontes/<nome>.py` (minúsculas, números e `_`) vira uma fonte ao reiniciar o leitor.
Os `.py` desta pasta ficam fora do git. O código roda com as suas permissões: só coloque aqui o que você escreveu ou leu.
Use apenas conteúdo que você tem direito de acessar e respeite os termos de cada serviço.

| Item | Retorno |
|---|---|
| `NAME` | nome exibido (opcional) |
| `find(mal_id, names)` | referência do título na fonte (str), ou `None` |
| `languages(ref)` | lista de códigos, ex.: `["ja"]` |
| `chapters(ref, lang)` | lista em ordem de leitura: `{"id": str, "n": str ou None, "title": str, "pages": int, "by": str}` |
| `page_count(chapter_id)` | número de páginas |
| `image(chapter_id, n)` | bytes da página `n` (começa em 1): JPEG, PNG, GIF ou WebP |

- Valide `ref` e `chapter_id`: eles voltam do navegador. Nunca monte uma URL ou caminho com eles sem conferir.
- Para erros que o usuário deve ler: `from sources import SourceError` e `raise SourceError("mensagem")`.
- `dex.py` é o exemplo completo; `Throttle` (limite de pedidos) e `Cache` (TTL) podem ser importados dele.

Opcional: `official(ref)` devolve `[{"name": ..., "url": ...}]` com lojas e edições licenciadas. Em `chapters`, um item com `url` abre no site da editora em vez do leitor.
