# FUVEST e Unicamp

O catálogo usa os cadernos originais da FUVEST e da Comvest. Cada registro indica a edição de ingresso, a fase, a versão, a duração impressa, a fonte, o status de conferência e o SHA-256 do arquivo. As páginas são reproduzidas como fac-símiles para manter figuras, fórmulas, opções e créditos. Os materiais de terceiros conservam seus respectivos direitos. [Acervo FUVEST](https://www.fuvest.br/acervo-vestibular/) · [Acervo Comvest](https://www.comvest.unicamp.br/vestibulares-anteriores/)

## Sessões disponíveis

| Banca | Edição | Fase e caderno | Questões | Duração | Aplicação impressa no gabarito |
| --- | --- | --- | ---: | ---: | --- |
| FUVEST | 2022 | 1ª fase, prova V | 90 | 5 h | 12/12/2021 |
| FUVEST | 2023 | 1ª fase, prova V | 90 | 5 h | 04/12/2022 |
| FUVEST | 2024 | 1ª fase, prova V | 90 | 5 h | 19/11/2023 |
| FUVEST | 2025 | 1ª fase, prova V1 | 90 | 5 h | 17/11/2024 |
| Unicamp | 2022 | 1ª fase, Q e X | 72 | 4 h | — |
| Unicamp | 2023 | 1ª fase, Q e Z | 72 | 5 h | — |
| Unicamp | 2024 | 1ª fase, Q e Y | 72 | 5 h | — |
| Unicamp | 2025 | 1ª fase, Q e Z | 72 | 5 h | — |
| Unicamp | 2022 | 2ª fase, dia 2, Ciências Exatas / Tecnológicas | 22 discursivas | 5 h | — |
| Unicamp | 2023 | 2ª fase, dia 2, Ciências Exatas / Tecnológicas | 20 discursivas | 5 h | — |
| Unicamp | 2024 | 2ª fase, dia 2, Ciências Exatas / Tecnológicas | 20 discursivas | 5 h | — |
| Unicamp | 2025 | 2ª fase, dia 2, Ciências Exatas / Tecnológicas | 20 discursivas | 5 h | — |

A identificação, a ordem e os rótulos das alternativas foram conferidos para 648 questões objetivas, incluindo os itens ilustrados e os que continuam em outra coluna. As questões anuladas são FUVEST 2022 nº 54, Unicamp 2022 nº 42, Unicamp 2023 nº 23 e Unicamp 2025 nº 53. As primeiras fases são apresentadas como Conhecimentos Gerais, área que consta dos cadernos. A classificação por disciplina dependerá de conferência individual.

## Origem e lacunas

O proxy respondeu 403 ao baixar diretamente dos domínios oficiais. As cópias usadas vieram da revisão fixa `1f4fc673c24b8e4134edb4925030a3afc081e5ed` do espelho abaixo. As datas da primeira fase FUVEST foram extraídas dos próprios gabaritos. Os documentos Comvest dessa revisão informam o ano da edição e a fase. A data exata de aplicação fica ausente onde não havia confirmação documental. [Cópias FUVEST e Comvest](https://github.com/diogopelaes/provas-vestibulares/tree/1f4fc673c24b8e4134edb4925030a3afc081e5ed/media)

As 90 letras de cada gabarito FUVEST de 2022 e 2024 também conferem com outra extração do PDF. O arquivo do gabarito FUVEST 2025 é byte a byte idêntico na segunda fonte. [Amostras de conferência da FUVEST](https://github.com/RafaelPeixoto01/simulado-fuvest/tree/16d459df46bad6778e313d61d4f8f0fab8093693/backend/tests/fixtures)

| Banca | Edições | Material pendente de conferência |
| --- | --- | --- |
| FUVEST | 2022, 2023 e 2024 | O caderno consolidado do dia 2 contém 36 questões. São necessárias as combinações de 12 questões designadas oficialmente a cada carreira. Ainda falta o caderno comum do dia 1. |
| FUVEST | 2025 | A cópia disponível do dia 2 contém apenas 6 questões de Física. Ainda faltam os demais cadernos discursivos. |
| Unicamp | 2022 a 2025 | Faltam os cadernos do dia 1, as outras áreas do dia 2 e as respostas esperadas ou critérios oficiais. As respostas de Exatas cadastradas são salvas para autoavaliação. |

## Regerar os dados

Com Python, PyMuPDF e Poppler instalados, a partir da raiz:

```sh
python scripts/build-fuvest-comvest.py --consulted 2026-11-28 \
  fuvest-2022-1 fuvest-2023-1 fuvest-2024-1 fuvest-2025-1 \
  unicamp-2022-1 unicamp-2023-1 unicamp-2024-1 unicamp-2025-1 \
  unicamp-2022-2 unicamp-2023-2 unicamp-2024-2 unicamp-2025-2
python scripts/render-catalog.py --manifest catalog/fuvest-comvest.json
```

Essas ferramentas são usadas para atualizar o acervo. O servidor consulta os PDFs, o manifesto e as páginas WebP incluídas no repositório.
