# Verificação da expansão da Notch

A referência foi o commit `503879a`. As capturas foram feitas no Chromium em três larguras, com os temas Sol e Lua e a preferência por movimento reduzido. Cada montagem contém o estado anterior e o novo lado a lado por largura. A agenda foi incluída depois do destaque inicial. Os controles de resultado aparecem abaixo do bilhete existente.

| Tela | Sol | Lua |
| --- | --- | --- |
| Início | [360, 768 e 1440 px](expansao/inicio-sol.webp) | [360, 768 e 1440 px](expansao/inicio-lua.webp) |
| Cadernos | [360, 768 e 1440 px](expansao/revisao-sol.webp) | [360, 768 e 1440 px](expansao/revisao-lua.webp) |
| Resultado | [360, 768 e 1440 px](expansao/resultado-sol.webp) | [360, 768 e 1440 px](expansao/resultado-lua.webp) |

## Novas telas

| Fluxo | Captura |
| --- | --- |
| Banco de questões | [Celular, Sol](expansao/celular-sol-banco.webp) |
| Rascunho durante o treino | [Celular, Sol](expansao/celular-sol-rascunho.webp) · [Janela horizontal](expansao/horizontal-sol-rascunho.webp) |
| Grifo no PDF | [Celular, Sol](expansao/celular-sol-grifo.webp) |
| Replay com rascunho salvo | [Celular, Sol](expansao/celular-sol-replay.webp) |
| Resultado por questão | [Celular, Lua](expansao/celular-lua-por-questao.webp) |
| Agenda | [Celular, Lua](expansao/celular-lua-agenda.webp) |
| Sala de espera | [Tablet, Sol](expansao/tablet-sol-sala-de-espera.webp) |
| Classificação privada | [Desktop, Lua](expansao/desktop-lua-ranking-privado.webp) |

As capturas de sala usam contas fictícias e um bloco de quatro questões oficiais. O teste percorreu o banco, treino como visitante, alterações de alternativa, desenho, mudança de orientação, zoom, grifo no PDF, recarga, entrega, Replay e criação de compromisso. Em dois contextos independentes, seguiu cadastro, amizade, convite, espera, entrada, bloqueio do resultado após a primeira entrega e classificação após a segunda.

Os testes automatizados incluem o relatório de 63 de 90, deduplicação de eventos e sobreposição de abas, funcionamento do caderno e da confirmação editorial, notificação reagendada, autorização de imagens e recuperação de senha. A verificação da migração usa uma base da versão anterior com uma conta de teste, código de recuperação, uma redação entregue, caderno de erros e uma tentativa aberta.

E-mail e Web Push têm testes com serviços simulados. O recebimento por provedores reais e o uso com caneta digital física dependem da implantação e do dispositivo. Instruções para executar e configurar os serviços em [README](../README.md).
