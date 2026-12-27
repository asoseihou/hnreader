# Histórico de versões

## 1.3.2 — 2026-12-27

- MangaKatana: a descrição aparece certa, e a lista não mistura mais capítulos de outros mangás.
- Busca: os resultados das fontes vêm intercalados, com os títulos iguais ao pesquisado primeiro.
- Opção "Só esta fonte" na lista de capítulos.
- Notificações: cada mangá aparece uma vez, com no máximo 20 avisos.
- Sem internet, o aviso diz o que aconteceu em vez de mostrar um erro técnico.

## 1.3.1 — 2026-12-27

- O botão Notificações fica em vermelho no canto superior direito (no celular, na barra de baixo).
- Celular: a ficha do mangá não passa mais da largura da tela, e todos os botões têm tamanho de toque, também com o aparelho deitado.

## 1.3.0 — 2026-12-27

- Sino de notificações, no app e no site, com abrir, apagar uma e limpar tudo: capítulos novos dos títulos em Lendo e lançamentos do MangaDex de autores e editoras que você já leu ou parecidos com a sua leitura.
- Títulos do MangaDex fora do catálogo abrem e ficam no Histórico com o nome.
- Site: nada abre sem a senha, que saiu do código.
- Site: catálogo completo, filtros, Match, Wrapped, estante, meta e progresso como no app.
- Site: capas e idiomas do MangaDex corrigidos; o capítulo reabre na página certa.
- O app do PC e o acesso pelo celular não ficam mais presos na tela de senha.

## 1.2.0 — 2026-12-26

- "Já li até…" na ficha marca de uma vez os capítulos lidos fora do app. Não conta na meta nem no Wrapped, e dá para corrigir ou desfazer.
- Com o capítulo terminado, o botão Continuar leva ao seguinte.

## 1.1.0 — 2026-12-26

- A busca aceita erros de digitação: "freieren" acha Frieren.
- Sem capítulos em português ou inglês, a ficha abre com as edições oficiais no topo.
- A ficha pula idiomas sem capítulos, e o seletor continua disponível durante a busca e nos erros.
- O progresso segue o número do capítulo: outro idioma ou grupo não conta de novo.
- O aviso de capítulo novo some depois da leitura.
- Na rolagem, o capítulo reabre na página certa mesmo com a internet lenta.
- "Completar com inglês" vem ligado.
- Trocar de fonte não muda mais o idioma preferido, e a ficha não mostra mais "null".

## 1.0.0 — 2026-12-26

- App de Windows com instalador e janela própria: servidor reescrito em Rust, sem precisar de Python.
- Catálogo, dicionário e índice de capas já vêm no instalador.
- OCR opcional, instalado por um botão em Meus arquivos.
- Com o celular ligado, fechar a janela mantém o leitor na bandeja.
- O leitor carrega quatro páginas adiante, em vez de duas.
- Saiu a pasta `fontes/`: o app não carrega mais código externo.

## 0.4.0 — 2026-12-26

- Aviso de capítulos novos dos títulos em Lendo.
- Backup diário, exportar e restaurar.
- Palavras: caderno do que foi consultado no dicionário, com envio ao Anki.
- Meta diária de leitura com dias seguidos.
- Completar com inglês os capítulos que faltam no idioma escolhido.
- Capítulos oficiais e lojas com licença, com link para o site da editora.

## 0.3.0 — 2026-12-26

- Visual Página de revista em todas as telas, no computador e no celular.
- Índice: lista densa com ordenação, prévia e teclado.
- Progresso: posição no mangá, mapa de capítulos e barra na estante, no histórico e no leitor.
- Luz: claro, papel, noite ou igual ao aparelho, e brilho da página.
- Ler no celular pela rede de casa, com QR code e chave.
- Capas passam pelo computador sem ficar gravadas.
- Corrige a possibilidade de abrir duas cópias do leitor na mesma porta no Windows.

## 0.2.0 — 2026-12-26

- Títulos em romaji, inglês ou japonês (original), à escolha.
- Achar por imagem: capa por hash e título em japonês por OCR, sem enviar a imagem.
- Match: seis pares, três recomendações.
- Wrapped: páginas, capítulos, dias seguidos, gêneros e mais lidos.
- Página dupla passa a contar as duas páginas lidas.

## 0.1.0 — 2026-12-26

- Catálogo em SQLite, leitura pelo MangaDex, estante e histórico.
- Arquivos locais com OCR, dicionário e Anki.
- Interface para fontes próprias em `fontes/`.
