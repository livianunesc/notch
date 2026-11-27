# Prova em Ponto

Simulados de provas anteriores, com relógio baseado no prazo do servidor, salvamento automático e correção objetiva.

## Rodar

Use Node.js 24 e Poppler, com os comandos `pdftotext` e `pdftoppm` no PATH. No Debian ou Ubuntu, ambos estão no pacote `poppler-utils`.

```sh
npm start
npm test
```

O comando `npm start` executa o arquivo `index.js` da raiz. Você também pode iniciar com `node index.js`. Abra `http://localhost:3000/index.html` no navegador. A rota `/` serve o mesmo arquivo. A porta pode ser alterada com `PORT`. A interface depende do servidor Node.js para acessar o SQLite e processar PDFs. O SQLite e o cache das páginas ficam em `data/` por padrão. Use `PROVA_DATA_DIR` para apontar para outro diretório persistente. Catálogo e histórico são associados ao cookie do navegador. Retome pelo mesmo navegador e pela mesma origem.

## Importar uma prova

1. Baixe o caderno e o gabarito definitivo da mesma edição, fase, dia e versão diretamente da banca.
2. Em **Importar prova**, informe a identificação e a duração oficial, cole os links de origem e envie os dois PDFs.
3. Compare a prévia com os PDFs. Confira a sequência e o gabarito de todas as questões, além das páginas e alternativas. Informe a página de apoio e a página da proposta de redação quando necessário. PDFs sem camada de texto ou com diagramação incompatível exigem correção manual do mapeamento.
4. Confirme a conferência e selecione **Disponibilizar simulado**. Ao enviar a mesma edição com os mesmos arquivos, a aplicação reaproveita a importação existente.

O ENEM usa a divisão de áreas e a numeração da aplicação regular no formato atual. No primeiro dia, apenas uma das duas línguas entra na tentativa. O painel apresenta acertos objetivos, exclui questões anuladas do denominador e disponibiliza o texto da redação entregue. A dificuldade aparece como “Sem classificação” quando não há evidência registrada. Para outras bancas, o painel apresenta acertos brutos em conhecimentos gerais. Pesos institucionais e fases discursivas não são calculados.

O aplicativo usa recortes do caderno quando a diagramação permite detectar os limites de uma questão. A página original fica acessível para conferir textos compartilhados, figuras e alternativas com extração incompleta.

## Edições disponíveis e fontes

Nenhuma edição oficial foi publicada no catálogo inicial. O proxy do ambiente retornou HTTP 403 ao tentar abrir o acervo e baixar o caderno do Inep. A validação automatizada usa PDFs sintéticos criados durante os testes, sem semear provas no catálogo.

- [ENEM — Inep](https://www.gov.br/inep/pt-br/areas-de-atuacao/avaliacao-e-exames-educacionais/enem/provas-e-gabaritos)
- [FUVEST — acervo de vestibulares](https://www.fuvest.br/acervo-vestibular/)
- [Unicamp — vestibulares anteriores da Comvest](https://www.comvest.unicamp.br/vestibulares-anteriores/)
- [Unesp — Vunesp](https://www.vunesp.com.br/)

Os testes de Node.js cobrem importação, incompatibilidade de caderno, reimportação, renderização da página do PDF, idioma, persistência, entrega pelo prazo e agregação dos resultados.
