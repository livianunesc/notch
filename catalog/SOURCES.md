# Fontes do catálogo ENEM

O catálogo reúne os dois dias da aplicação regular do ENEM de 2022, 2023 e 2024. Em cada ano, o dia 1 usa o caderno 1 azul e o dia 2 usa o caderno 7 azul. Os links correspondentes do Inep constam no manifesto. As páginas e recortes exibem fac-símiles dos cadernos, com atribuição ao Inep e preservação dos créditos originais nos PDFs. Os materiais de terceiros conservam seus respectivos direitos. [Acervo de provas e gabaritos do Inep](https://www.gov.br/inep/pt-br/areas-de-atuacao/avaliacao-e-exames-educacionais/enem/provas-e-gabaritos)

## Cópias e conferência

- Os arquivos de 2022 e 2023 vieram da pasta `pdfs_enem` do [ENEM_PDF_PARSER, revisão `99ce99a`](https://github.com/caue-paiva/ENEM_PDF_PARSER/tree/99ce99af4f6078817ef462ce8283e28fa848149b/pdfs_enem).
- O primeiro dia de 2024 veio da pasta `examples/output_example` do [enem-extractor, revisão `2b2230b`](https://github.com/diaslui/enem-extractor/tree/2b2230b2dee0b2788e6141492215099521eddf24/examples/output_example).
- O segundo dia de 2024 veio de [Provas-e-gabaritos-Enem, revisão `4931a7a`](https://github.com/Coral-math/Provas-e-gabaritos-Enem/tree/4931a7a5bdc977d263cd81a6e19044385873b54d). Os outros cinco pares foram confrontados byte a byte com a mesma revisão e resultaram idênticos.

O acesso direto aos PDFs do Inep foi bloqueado pelo proxy usado na conferência. Foi possível verificar o cabeçalho dos gabaritos, a duração impressa nas capas, a cor e o número dos cadernos, a sequência dos enunciados, a redação e a ordem dos idiomas. As respostas do manifesto vêm diretamente dos gabaritos em PDF. Cada dia oferece 90 questões ao estudante. No primeiro dia, o catálogo inclui 95 enunciados para cobrir as duas opções de língua estrangeira.

As questões anuladas são registradas com `X`. As alternativas com fórmulas ou diagramas ficam disponíveis no fac-símile. Onde há continuação entre colunas, os dois recortes aparecem na sequência do caderno.

## Atualizar o manifesto

Com Python, PyMuPDF, Pillow e Poppler disponíveis, execute a partir da raiz do projeto.

```sh
python scripts/build-catalog.py --consulted 2026-11-27 --output catalog/manifest.json 2022-1 2022-2 2023-1 2023-2 2024-1 2024-2
python scripts/render-catalog.py
```

O script é usado para preparar o catálogo. O aplicativo usa os PDFs, páginas renderizadas e o manifesto incluídos no repositório.
