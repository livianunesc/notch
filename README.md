# Prova em Ponto

Simulados do ENEM com cadernos oficiais, tempo de prova e correção objetiva pelo gabarito do Inep.

## Executar

Abra a pasta do projeto no VS Code. No terminal dessa pasta, com Node.js 24 ou superior, execute:

```sh
npm start
```

O comando inicia o servidor pelo `index.js`. Abra `http://localhost:3000/index.html` no navegador e mantenha o terminal aberto. Na tela inicial, selecione o ano e o dia da prova. No primeiro dia, escolha inglês ou espanhol para iniciar.

Os cadernos, gabaritos e imagens das questões acompanham o repositório. Ao iniciar, o servidor cadastra as provas automaticamente no SQLite. As provas prontas funcionam sem download adicional ou instalação de dependências npm.

O servidor usa a porta 3000 por padrão e mantém os dados em `data/`. Use `PORT` para alterar a porta ou `PROVA_DATA_DIR` para escolher outro diretório de dados. Para retomar uma tentativa, use o mesmo endereço e navegador.

## Provas disponíveis

| Edição | Primeiro dia | Segundo dia |
| --- | --- | --- |
| 2024 | Caderno 1 azul · 5h30 | Caderno 7 azul · 5h |
| 2023 | Caderno 1 azul · 5h30 | Caderno 7 azul · 5h |
| 2022 | Caderno 1 azul · 5h30 | Caderno 7 azul · 5h |

Cada dia tem 90 questões. O primeiro também inclui a proposta de redação e um editor de texto. O resultado mostra acertos objetivos e questões anuladas. O cálculo da nota oficial pela TRI e a correção da redação ficam fora desse resultado.

Os cadernos são da aplicação regular. Os links do Inep, a proveniência das cópias locais e a conferência dos gabaritos estão em [catalog/SOURCES.md](catalog/SOURCES.md).

## Provas próprias e testes

O link **Provas próprias**, no rodapé, abre a área de importação de outros cadernos. Para usar essa função ou executar todos os testes, instale o Poppler e deixe `pdftotext` e `pdftoppm` no PATH. No Ubuntu e Debian, use o pacote `poppler-utils`.

```sh
npm test
```

Os testes cobrem o catálogo compartilhado, os cadernos e o gabarito de 2024, o isolamento das tentativas, a importação particular, as anulações e o cronômetro.
