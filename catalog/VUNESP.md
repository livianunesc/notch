# Unesp / Fundação Vunesp

Estes registros usam os documentos da Fundação Vunesp para ingresso na Unesp. Cada edição é identificada pelo ano de ingresso. A duração de 5 horas vem da capa de cada caderno.

| Ingresso | Processo | Primeira fase disponível | Segunda fase disponível |
| --- | --- | --- | --- |
| 2022 | [VNSP2105](https://www.vunesp.com.br/VNSP2105) | 90 objetivas · 15/11/2021 · caderno 002, versão 1, Exatas e Humanidades | Materiais pendentes |
| 2023 | [VNSP2206](https://www.vunesp.com.br/VNSP2206) | 90 objetivas · 15/11/2022 · caderno 001, versão 1 | Materiais pendentes |
| 2024 | [VNSP2303](https://www.vunesp.com.br/VNSP2303) | 90 objetivas · 15/11/2023 · caderno 001, versão 1 | Dia 1 · 24 discursivas |
| 2025 | [VNSP2404](https://www.vunesp.com.br/VNSP2404) | 90 objetivas · 15/11/2024 · caderno 001, versão 1 | Dia 1 · 24 discursivas |
| 2026 | [VNSP2504](https://www.vunesp.com.br/VNSP2504) | 90 objetivas · 02/11/2025 · caderno 001, versão 1 | Dia 2 · 12 discursivas e redação |

## Proveniência e conferência

A consulta direta à Vunesp foi bloqueada pelo proxy HTTP 403 em 28/11/2026. Os arquivos locais são cópias PDF dos cadernos e gabaritos impressos da banca, obtidas em [um espelho fixado a uma revisão](https://github.com/diogopelaes/provas-vestibulares/tree/1f4fc673c24b8e4134edb4925030a3afc081e5ed/media/UNESP). O manifesto em `vunesp.json` registra o endereço individual de cada cópia, seu SHA-256 e o processo da Vunesp. O caderno, a paginação, as figuras e as atribuições permanecem acessíveis no PDF local.

Para as cinco primeiras fases foram comparados o código do processo, o código do caderno, a versão impressa do gabarito, a numeração de 1 a 90 e as opções A a E de cada item. A data de aplicação vem do gabarito original. A confirmação de retificações posteriores depende de acesso ao acervo da banca. Os recortes preservam o contexto comum e a sequência original de leitura, inclusive questões que mudam de coluna. A matéria principal é uma classificação editorial para o caderno de revisão.

Os cadernos discursivos verificados trazem o enunciado original e a redação de 2026. Critérios oficiais de correção para essas sessões ainda não estão disponíveis nesta cópia. O dia 2 de 2024 e 2025, o dia 1 de 2026 e as fases 2 de 2022 e 2023 precisam de documentos adicionais. As datas dos dias discursivos ficam em aberto até conferência de uma fonte da banca.

## Regenerar

Com Python, PyMuPDF e Pillow instalados, rode a partir da raiz do repositório.

```sh
python scripts/build-vunesp.py
python scripts/build-vunesp.py --verify
python scripts/render-catalog.py --manifest catalog/vunesp.json
```

A reconstrução é determinística. A verificação compara a extração ao manifesto salvo e acusa divergência de arquivo, ordem, formato ou gabarito para as edições registradas.
