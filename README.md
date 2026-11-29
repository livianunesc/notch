# Notch

Plataforma de treino para ENEM, FUVEST, Unicamp e Unesp. Escolha uma prova oficial por ano, monte um bloco curto ou agende uma sessão com amigos.

## Interface

![Estação Notch no modo Sol, com nuvens, astronauta 3D, estrela-guia e catálogo de provas](docs/notch-inicio.webp)

[Modo Lua](docs/notch-noite.webp) · [Lançamento do foguete](docs/notch-lancamento.webp) · [Nome de astronauta](docs/notch-astronauta.webp) · [Guia da estrela](docs/notch-guia.webp) · [Celular de 360 px](docs/notch-celular.webp)

Ao criar a conta, escolha como quer ser chamado. O nome de preferência fica no seu perfil privado. A estrela apresenta os simulados, o ranking e o caderno de erros. O guia pode ser retomado ou aberto de novo pela tela inicial e pelo perfil.

O botão Sol/Lua troca o cenário de nuvens pelo céu com planetas e estrela cadente. Cada troca lança o foguete com a dupla. O modo fica salvo neste navegador e a interface respeita a preferência por movimento reduzido.

## Executar

Abra a pasta que contém `index.js` no VS Code. Com Node.js 24 ou superior, execute os comandos no terminal.

```sh
npm ci
npm start
```

No PowerShell, você também pode executar `node .\index.js`. Abra `http://localhost:3000/index.html` e mantenha o terminal aberto. O servidor parte de `index.js` e serve `index.html`. Provas oficiais, páginas e gabaritos já vêm no repositório. O SQLite fica no servidor. O Poppler é necessário para importar PDFs próprios e executar a suíte completa.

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
| `#banco` | Treinos de 15 minutos ou até cinco questões, filtros salvos e favoritos |
| `#revisao`, `#revisao/:sessão` | Cadernos, seleção manual, sessões de foco e confirmação espaçada |
| `#agenda` | Calendário, compromissos, lembretes, ofensiva e conquistas |
| `#amigos`, `#comunidade` | Código de amizade, convites, grupos privados e relatório da sala |
| `#perfil`, `#historico`, `#ranking` | Meta, recordes, evolução e classificação compartilhada |
| `#cadastro`, `#entrar`, `#recuperacao` | Conta, preferências e recuperação por código ou e-mail verificado |
| `#apelido`, `#guia` | Nome de preferência e apresentação da plataforma pela estrela |
| `#minhas-provas` | Importação e conferência de cadernos particulares |

O servidor encerra o simulado no prazo com as respostas recebidas. Se a conexão cair durante a prova, o navegador guarda as alterações como rascunho. Ao voltar antes do prazo, o app sincroniza o rascunho e pede uma escolha quando a mesma resposta mudou em outro lugar. Depois do prazo, o rascunho pode ser baixado separadamente.

O cadastro oferece a opção de transferir o histórico do visitante para a conta. Em **Perfil → Segurança**, gere um código de recuperação com a senha atual e guarde-o. Com o serviço de e-mail configurado, verifique o endereço em **Perfil → Segurança** para também receber links de recuperação. E-mails, respostas e redações são privados. As regras e a pontuação ficam em **Ranking → Como pontuamos**.

## Jornada de estudo

1. Abra **Provas → Banco de questões**. Escolha 15 minutos ou até cinco questões. Combine os filtros e confira a quantidade e a duração previstas. Você pode começar como visitante.
2. Na questão, abra **Ferramentas da questão** para usar folha branca ou quadriculada, grifar, digitar uma nota e riscar alternativas. A marca de revisão fica ao lado da questão. Use o link do PDF para ampliar o enunciado e conferir figuras e alternativas.
3. Entregue e navegue por **Resumo**, **Por questão** e **Replay**. Os marcos reabrem os registros salvos. **Refazer em folha limpa** cria outra tentativa. O resultado original permanece no histórico.
4. Abra **Revisão**, escolha um caderno e refaça um erro. Quando houver uma questão de habilidade equivalente conferida, agende o retorno em **Confirmar com outra questão**. Abra a atividade pelo caderno ou pela agenda no horário escolhido.
5. Em dois navegadores ou perfis independentes, entre com contas diferentes. Em **Perfil → Amigos**, compartilhe o código e aceite a solicitação. Em **Grupos privados**, crie um grupo, agende uma sala e convide a segunda conta. Aceite pelo sino ou pela comunidade. Os participantes entram pela sala no horário marcado. Depois das entregas ou do prazo, abrem a classificação e os acertos por matéria. Cada pessoa controla se compartilha um desenho específico.
6. Em **Início → Agenda**, crie um compromisso pessoal e ajuste a antecedência. Consulte a estrela de atividade nos dias em que você resolveu alguma questão ou concluiu uma revisão.

O banco conta 1.795 registros em 26 sessões, com 1.646 questões objetivas válidas e 437 sem alternativas estruturadas. Essas alternativas continuam no PDF. A classificação inicial cobre 12 questões reais de Matemática do ENEM de 2022 a 2024. O nível editorial descreve as etapas de resolução observadas. As outras questões continuam disponíveis e aparecem com classificação pendente. [Classificação e fontes](catalog/question-editorial.json)

## Importar, verificar e atualizar

- **Provas próprias** recebe caderno e gabarito em PDF. Confira as páginas e as respostas antes de publicar no seu acervo.
- Para atualizar os manifestos compartilhados, siga os comandos e os formatos registrados nos relatórios de cada banca. Os geradores usam Python, PyMuPDF e Poppler. `scripts/render-catalog.py` usa também Pillow.
- Execute `npm run catalog:validate` para validar número de itens, gabarito, arquivos locais e imagens referenciadas. O servidor cadastra os manifestos no primeiro início. Reiniciar reaproveita os mesmos identificadores.
- Quando uma edição receber gabarito retificado, atualize a mesma sessão no manifesto e publique os arquivos verificados. No próximo início, o servidor registra a versão e recalcula resultados e ranking sem descartar respostas.
- A taxonomia editorial de Ciências da Natureza para o ENEM 2024, dia 2, pode ser ampliada em `catalog/subjects.json`. Os outros cadernos usam a área disponível quando a disciplina ainda não foi conferida. Inglês e Espanhol ficam em cadernos distintos.

### Migração do SQLite

Pare o servidor e copie a pasta de dados antes de atualizar. A nova versão adiciona as tabelas necessárias ao iniciar. A verificação desta expansão usa uma cópia do banco anterior e duas partidas consecutivas. Respostas e redações continuam associadas às tentativas originais. Os bancos de outros usuários devem ficar fora do Git.

Para voltar à versão anterior, aponte `PROVA_DATA_DIR` para a cópia criada antes da atualização e inicie a versão correspondente.

### Moderação opcional

A remoção de conteúdo público fica disponível quando o operador configura `NOTCH_MODERATION_TOKEN`. Use `POST /api/profiles/:handle/moderate` com o token no cabeçalho `Authorization: Bearer …` e um JSON com `fields` e `reason`. Os campos aceitos são `nickname`, `bio`, `goal`, `records`, `avatar` e `banner`. A razão, a data e os campos removidos ficam no histórico de moderação.

### E-mail e Web Push

Defina as variáveis no ambiente do processo antes de iniciar. Em produção, use HTTPS e preserve o diretório do SQLite entre reinícios.

| Serviço | Configuração |
| --- | --- |
| E-mail | `NOTCH_MAIL_URL` aponta para um endpoint HTTPS que recebe JSON com `from`, `to` (lista), `subject` e `text`. `NOTCH_MAIL_TOKEN` é a credencial Bearer do serviço. `NOTCH_MAIL_FROM` é o remetente autorizado. `NOTCH_PUBLIC_ORIGIN` é a origem pública usada nos links. |
| Web Push | Gere as chaves com `npx web-push generate-vapid-keys`. Defina `NOTCH_PUSH_PUBLIC_KEY`, `NOTCH_PUSH_PRIVATE_KEY` e `NOTCH_PUSH_SUBJECT` com um contato válido, como o formato `mailto:`. Em **Agenda → Preferências**, ative as notificações neste navegador e confirme a permissão. |
| Moderação e piloto | `NOTCH_MODERATION_TOKEN` protege as rotas administrativas. Com o cabeçalho Bearer, `GET /api/friends/reports` lista denúncias e `GET /api/pilot` mostra contagens por evento e o recorte de visitantes. |

Os avisos internos funcionam sem Web Push. A recuperação por código funciona sem provedor de e-mail. A configuração de e-mail foi testada com uma caixa de entrada simulada e a fila de Push com um provedor simulado. Use credenciais reais da implantação para verificar a entrega externa.

As métricas do piloto são agregadas por conclusão de treino curto, abertura do Replay, revisão concluída, retorno à questão nova e acerto confirmado. Elas guardam identificadores técnicos para deduplicação. Notas, desenhos e respostas ficam fora da medição.

## Verificação

```sh
npm run build
npm test
```

O build confere os manifestos e as páginas do catálogo. A suíte cobre correção, anulações, limite do destaque, concorrência de entrega, prazo sem navegador aberto, contas, nome de preferência, privacidade, recuperação, revisões, retificações e ranking. As capturas foram obtidas em Chromium com o banco em um diretório de teste.

[Comparação antes e depois e capturas dos novos fluxos](docs/expansao.md).
