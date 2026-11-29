# Notch

Caderno de treino para ENEM, FUVEST, Unicamp e Unesp. Comece pelo catálogo ou importe uma prova em **Provas próprias**.

## Interface

![Estação Notch no modo Sol, com nuvens, astronauta 3D, estrela-guia e catálogo de provas](docs/notch-inicio.webp)

[Modo Lua](docs/notch-noite.webp) · [Lançamento do foguete](docs/notch-lancamento.webp) · [Nome de astronauta](docs/notch-astronauta.webp) · [Guia da estrela](docs/notch-guia.webp) · [Celular de 360 px](docs/notch-celular.webp)

Ao criar a conta, escolha como quer ser chamado. O nome de preferência fica no seu perfil privado. A estrela apresenta os simulados, o ranking e o caderno de erros. O guia pode ser retomado ou aberto de novo pela tela inicial e pelo perfil.

O botão Sol/Lua troca o cenário de nuvens pelo céu com planetas e estrela cadente. Cada troca lança o foguete com a dupla. O modo fica salvo neste navegador e a interface respeita a preferência por movimento reduzido.

## Executar

Abra a pasta que contém `index.js` no VS Code. Com Node.js 24 ou superior, execute o comando no terminal.

```sh
npm start
```

No PowerShell, você também pode executar `node .\index.js`. Abra `http://localhost:3000/index.html` e mantenha o terminal aberto. As provas do catálogo, o SQLite e as fontes da interface funcionam localmente. O Poppler é necessário para importar PDFs próprios e executar a suíte completa.

`PORT` define a porta, `HOST` o endereço de escuta e `PROVA_DATA_DIR` a pasta do SQLite. O padrão para os dados é `data/`. Contas, histórico, revisão e classificação são compartilhados entre navegadores que acessam a mesma instalação.

## Acervo disponível

| Banca | Sessões objetivas ou mistas | Sessões discursivas |
| --- | --- | --- |
| ENEM | 2022, 2023 e 2024, os dois dias | Redação incluída no 1º dia |
| FUVEST | 2022 a 2025, 1ª fase | Cadernos por carreira ainda pendentes |
| Unicamp | 2022 a 2025, 1ª fase | 2022 a 2025, 2ª fase, dia 2 de Exatas |
| Unesp | 2022 a 2026, 1ª fase | 2024 e 2025, 2ª fase, dia 1. 2026, 2ª fase, dia 2 com redação |

São 26 sessões no total. Todas as 15 sessões objetivas ou mistas solicitadas para 2022–2024 estão disponíveis. As sessões discursivas salvam as respostas e a autoavaliação. A Notch calcula acertos objetivos e mostra a redação sem nota.

Os cadernos e gabaritos foram conferidos com as cópias disponíveis. A consulta direta a parte dos acervos retornou HTTP 403 no ambiente de desenvolvimento. Os relatórios por banca indicam as fontes, os dias de segunda fase ausentes e a cobertura de critérios oficiais ou de retificações posteriores. [ENEM](catalog/SOURCES.md) · [FUVEST e Unicamp](catalog/FUVEST-COMVEST.md) · [Unesp](catalog/VUNESP.md)

## Rotas e dados

| Rota no navegador | Fluxo |
| --- | --- |
| `#inicio`, `#catalogo` | Próxima sessão, banca, filtros e retomada de prova |
| `#preparar/:sessão`, `#prova/:tentativa` | Simulado cronometrado, treino livre e resultado |
| `#revisao`, `#revisao/:sessão` | Cadernos, seleção de erros e sessões de foco |
| `#perfil`, `#historico`, `#ranking` | Meta, recordes, evolução e classificação compartilhada |
| `#cadastro`, `#entrar`, `#recuperacao` | Conta, preferências e recuperação por código de uso único |
| `#apelido`, `#guia` | Nome de preferência e apresentação da plataforma pela estrela |
| `#minhas-provas` | Importação e conferência de cadernos particulares |

O servidor encerra o simulado no prazo com as respostas recebidas. Se a conexão cair durante a prova, o navegador guarda as alterações como rascunho. Ao voltar antes do prazo, o app sincroniza o rascunho e pede uma escolha quando a mesma resposta mudou em outro lugar. Depois do prazo, o rascunho pode ser baixado separadamente.

O cadastro oferece a opção de transferir o histórico do visitante para a conta. Em **Perfil → Segurança**, gere um código de recuperação com a senha atual e guarde-o. A recuperação opera por código. E-mails, respostas e redações são privados. As regras e a pontuação ficam em **Ranking → Como pontuamos**.

## Importar, verificar e atualizar

- **Provas próprias** recebe caderno e gabarito em PDF. Confira as páginas e as respostas antes de publicar no seu acervo.
- Para atualizar os manifestos compartilhados, siga os comandos e os formatos registrados nos relatórios de cada banca. Os geradores usam Python, PyMuPDF e Poppler. `scripts/render-catalog.py` usa também Pillow.
- Execute `npm run catalog:validate` para validar número de itens, gabarito, arquivos locais e imagens referenciadas. O servidor cadastra os manifestos no primeiro início. Reiniciar reaproveita os mesmos identificadores.
- Quando uma edição receber gabarito retificado, atualize a mesma sessão no manifesto e publique os arquivos verificados. No próximo início, o servidor registra a versão e recalcula resultados e ranking sem descartar respostas.
- A taxonomia editorial de Ciências da Natureza para o ENEM 2024, dia 2, pode ser ampliada em `catalog/subjects.json`. Os outros cadernos usam a área disponível quando a disciplina ainda não foi conferida. Inglês e Espanhol ficam em cadernos distintos.

### Migração do SQLite

Pare o servidor e copie a pasta de dados antes de atualizar. A nova versão adiciona as tabelas necessárias ao iniciar. O teste em uma cópia da revisão `f79ff2f` conservou conta, sessão, respostas e resultado. Dois inícios consecutivos mantiveram a mesma quantidade de provas e entregas.

Para voltar à versão anterior, aponte `PROVA_DATA_DIR` para a cópia criada antes da atualização e inicie a versão correspondente.

### Moderação opcional

A remoção de conteúdo público fica disponível quando o operador configura `NOTCH_MODERATION_TOKEN`. Use `POST /api/profiles/:handle/moderate` com o token no cabeçalho `Authorization: Bearer …` e um JSON com `fields` e `reason`. Os campos aceitos são `nickname`, `bio`, `goal` e `records`. A razão, a data e os campos removidos ficam no histórico de moderação.

## Verificação

```sh
npm run build
npm test
```

O build confere os manifestos e as páginas do catálogo. A suíte cobre correção, anulações, limite do destaque, concorrência de entrega, prazo sem navegador aberto, contas, nome de preferência, privacidade, recuperação, revisões, retificações e ranking. As capturas foram obtidas em Chromium com o banco em um diretório de teste.
