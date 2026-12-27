# Status e Arquitetura das Fontes Externas e Deploy Vercel

Este documento detalha o funcionamento, arquitetura e estado dos extratores de mangá no **HN Reader**, tanto na versão Desktop (Tauri/Rust) quanto na versão Web (Vercel Serverless).

---

## 1. Arquitetura Geral

O aplicativo opera em duas modalidades com paridade funcional para leitura externa:

1. **Desktop (Tauri + Rust)**:
   - Backend nativo em `src-tauri/src/sources.rs`.
   - Banco de dados SQLite local para histórico, vocabulário e catálogo MAL.
   - Servidor HTTP interno Axum na porta `4180`.

2. **Web / Vercel (Serverless)**:
   - Arquivos estáticos servidos nativamente pela pasta `public/`.
   - **Uma única Serverless Function** em `api/index.js` (com rewrites no `vercel.json`), respeitando o limite de até 12 funções do plano Hobby da Vercel.
   - Módulos auxiliares com prefixo `_` (`api/_sources.js` e `api/_auth.js`) que não contam como funções serverless.
   - Histórico, progresso de leitura e estante persistidos no `localStorage` do dispositivo (celular ou PC).

---

## 2. Autenticação Privada por Senha

- **Senha Padrão**: `V0UNL9p7bK2;` (ou configurável via variável de ambiente `LEITOR_PASSWORD` na Vercel).
- **Mecanismo**:
  - Endpoint `POST /api/auth` valida a senha e emite um token HMAC SHA-256 e cookie `leitor_auth`.
  - Frontend envia o token no cabeçalho `Authorization: Bearer <token>` em todas as chamadas.
  - Tela inicial bloqueada por padrão via script inline no `index.html`, liberando a navegação apenas após autenticação.

---

## 3. Estado das Fontes Externas

| Fonte | Busca | Capas | Detalhes | Capítulos | Páginas | Referer Necessário |
|---|---|---|---|---|---|---|
| **MangaDex** | API Oficial | `uploads.mangadex.org` via `cover_art` | API Oficial | Feed ordenado | `@at-home` network | Não |
| **MangaPill** | HTML Scraping | CDN Detective Conan | HTML Scraping | HTML Scraping | CDN direto | `https://mangapill.com/` |
| **WeebCentral** | HTMX / Search Data | CDN CompSci88 | HTML Scraping | Full Chapter List | Scans Lastation | `https://weebcentral.com/` |
| **MangaKatana** | HTML Scraping | CDN Katana | HTML Scraping | HTML Scraping | Token Script `thzq` | `https://mangakatana.com/` |
| **MangaBuddy** | SSR Next.js | CDN CMZ | SSR Next.js | SSR Next.js | SSR Next.js | `https://comizy.io/` |

---

## 4. Endpoints e Roteamento (`api/index.js`)

Todos os endpoints são atendidos pela função centralizadora `api/index.js`:

- `POST /api/auth`: Validação de senha e emissão de token.
- `GET /api/sources`: Retorna o mapa de fontes disponíveis.
- `GET /api/search?source=&q=`: Busca agregada (`source=externas`) ou individual. Sem `q`, retorna títulos populares mundiais.
- `GET /api/ext?source=&id=`: Ficha detalhada do mangá na fonte.
- `GET /api/chapters?source=&ref=`: Lista completa de capítulos.
- `GET /api/chapters-all?id=&source=&lang=&fill=`: Capítulos combinados com fallback entre fontes.
- `GET /api/pages?source=&chapter=`: Contagem e lista de páginas do capítulo.
- `GET /capa?source=&id=`: Proxy de capa com cabeçalhos de CDN e cache.
- `GET /page?source=&chapter=&n=`: Proxy de página individual com suporte a referer e streaming.
- `GET /api/facets`, `/api/today`, `/api/news`, `/api/shelf`, `/api/history`, `/api/library`, `/api/ocr`, `/api/match`, `/api/wrapped`, `/api/words`: Endpoints de compatibilidade e sincronização.

---

## 5. Como Adicionar ou Corrigir Novas Fontes

Para adicionar uma nova fonte em simultâneo:

1. **No Backend Vercel (`api/_sources.js`)**:
   - Adicione o id da fonte no objeto `SOURCES` e o referer em `REFERERS`.
   - Implemente as 5 funções: `search<Fonte>`, `detail<Fonte>`, `chapters<Fonte>`, `pages<Fonte>`.
   - Adicione os casos nos switches de `search()`, `detail()`, `chapters()`, `pages()` e no array de `aggregateSearch()`.

2. **No Backend Desktop (`src-tauri/src/sources.rs`)**:
   - Adicione a variante no enum `Source`.
   - Implemente as funções correspondentes em Rust utilizando `fetch_html` e regex tolerante.
