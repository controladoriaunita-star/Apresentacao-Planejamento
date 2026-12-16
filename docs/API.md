# Contrato REST — Apresentação Planejamento

Base: `/api` (configurável no front em `<meta name="api-base">`). Respostas em JSON (UTF-8).
Erro: status HTTP + `{ "erro": "mensagem para o usuário" }`.

Este contrato é o mesmo nos dois armazenamentos (`STORE=local` e `STORE=supabase`) e é o que uma versão PHP
precisa reproduzir. Os cenários obrigatórios estão em `tests/api/contrato.mjs`, executados nos dois modos.

## Regras gerais

| Regra | Detalhe |
|---|---|
| Sessão | Cookie `sessao` = `base64url(JSON {u, exp}) + "." + HMAC-SHA256(segredo)`. HttpOnly, 12 h. Em HTTPS `SameSite=None; Secure; Partitioned` (o app abre no iframe do Portal Unità); em http, `SameSite=Lax`. |
| Domínio | Só e-mails `@DOMINIO_EMAIL` (padrão `unitaengenharia.com.br`) no primeiro acesso e na criação de usuários do tipo Conta Microsoft; outro → 400. Tipo `senha` (clientes): qualquer domínio (v36.3). |
| CSRF | Todo método ≠ GET exige o cabeçalho `X-Requested-With: fetch`; sem ele → 403. |
| Permissão | 401 sem sessão; 403 se o papel não tem a capacidade. Papel relido do cadastro a cada requisição. |
| Papéis | `dev` (tudo) · `planejamento` (ver, verSeguranca, editarSeguranca, editarFotos, editarConteudo, exportarPdf, gerenciarUsuarios) · `seguranca` (verSeguranca, editarSeguranca) · `coordenador` (ver, verSeguranca, editarFotos, gerenciarUsuarios — v42) · `obra` (ver, verSeguranca, editarFotos — v41.2) · `viewer` (ver, verSeguranca). Todos têm `conta`. Rota com lista de capacidades: basta uma. |
| Acesso por obra (v26) | Para os papéis `viewer`, `obra` e `coordenador` (v41.2/v42; para `obra` e `coordenador`, `obras` null ou `[]` = nenhuma obra; `apresentacoes` é sempre `"obra"` para `obra` e `"ambas"` para `coordenador`): `usuario.obras` (null = todas; lista de chaves = só essas; `[]` = nenhuma) e `usuario.apresentacoes` (`"ambas"` \| `"obra"` \| `"cliente"`). O servidor filtra **todas** as leituras: linhas das planilhas e do físico, cadastro, mídias, telas, arquivos e acidentes. Com só `"cliente"`, as colunas `"- Obra"` das planilhas (as que têm variante `"- Cliente"` em `public/js/domain/colunas.js`) não saem. Regras em `public/js/domain/acesso.js`. Os outros papéis veem tudo. |
| Senhas | Supabase: no Supabase Auth. Local: PBKDF2-SHA256, 210.000 iterações (`pbkdf2$<iter>$<sal b64>$<hash b64>`). |
| Cookie (Supabase) | Além do id, guarda os tokens do Supabase Auth; a API renova o token vencido e devolve um cookie novo. Login Microsoft (v35): só o id, válido por 12 h. |
| Login Microsoft (v35) | Com `AUTH_MODE=entra`, `usuario.login` = `"microsoft"` (padrão; entra pela conta do Office 365 e não usa senha do app — login com senha, troca de senha, convite e "esqueci minha senha" recusam ou ignoram) ou `"senha"` (e-mail e senha do app, ex.: clientes sem conta no 365). Desligado, tudo funciona como antes. Regras em `server/auth/microsoft.mjs` e `server/auth/autenticacao.mjs`. |
| Compressão | JSON > 2 KB sai com gzip se o cliente aceitar. |

## Autenticação

| Método | Caminho | Permissão | Corpo → Resposta |
|---|---|---|---|
| GET | `/auth/sessao` | pública | → `{ usuario \| null, precisaConfigurar, convite, microsoft }` (`convite`: novos usuários entram por e-mail — Supabase; `microsoft`: login com a conta Microsoft ativo) |
| POST | `/auth/login` | pública | `{ email, senha }` → `{ usuario }` + cookie. 401 se errado; 403 se o usuário entra pela conta Microsoft (v35); 429 após 8 tentativas/min por IP |
| GET | `/auth/microsoft/entrar` | pública | v35 — 302 para a Microsoft + cookie `sessao_oidc` (10 min). Navegação de página inteira, não fetch |
| GET | `/auth/microsoft/callback` | pública | v35 — Redirect URI cadastrada no Entra ID. Aba própria → 302 `/` + cookie de sessão; pop-up → 302 `/?login-microsoft=fim`; erro → `?erro-login=<mensagem>` |
| POST | `/auth/microsoft/preparar` | pública | v35, pop-up do Portal — `{ pedido }` (SHA-256 hex do verificador sorteado pelo iframe) → `{ url }` da Microsoft + cookie `sessao_oidc` |
| POST | `/auth/microsoft/concluir` | pública | v35, iframe do Portal — `{ verificador }` → 200 `{ usuario }` + cookie (uso único) · 202 `{ pendente }` · 403 com a mensagem de erro do login |
| POST | `/auth/logout` | pública | → `{ ok }` e expira o cookie |
| POST | `/auth/configurar` | pública, só sem usuários | `{ nome, email, senha }` → 201 `{ usuario }` (papel dev). 409 se já configurado |
| PUT | `/auth/senha` | conta | `{ senhaAtual, novaSenha }` → `{ ok }` |
| POST | `/auth/recuperar` | pública | `{ email }` → `{ ok }` (igual exista ou não o e-mail; envia o link de nova senha). Local: 400. Conta no limite de 8/min |
| POST | `/auth/definir-senha` | pública | `{ token, senha }` ou `{ tokenHash, tipo, senha }` → `{ usuario }` + cookie. `token` = `access_token` do link do Supabase (`#access_token=…&type=invite\|recovery`); `tokenHash`/`tipo` = link do e-mail do 365 (v36.2, `#token_hash=…&type=invite\|recovery`), trocado por sessão só nesta chamada. 400 token inválido/vencido; 403 usuário inativo. Local: 400 |
| POST | `/auth/primeiro-acesso` | pública | v42.4 — `{ email, novoEmail, senha }` → `{ usuario }` + cookie. Primeiro acesso do cliente: `email` = o cadastrado pela Unità (caixa fictícia), uma única vez — só usuário ativo, Tipo de login = Senha do app e sem `ultimoAcesso`. Troca o e-mail pelo `novoEmail` (mesmo `id`: obras e apresentações continuam) e grava a senha. 400 e-mail não encontrado / acesso já feito / dados inválidos; 409 `novoEmail` de outro usuário; 429 limite de tentativas por IP |

`usuario` = `{ id, nome, email, papel, ativo, criadoEm, ultimoAcesso?, obras?, apresentacoes? }` (nunca o hash).
Sem `obras`/`apresentacoes` (usuários anteriores à v26) = todas as obras, Obra e Cliente.

## Usuários (gerenciarUsuarios — Dev, Planejamento e Coordenador/Gerente)

v41.3: o Planejamento cria, edita e exclui usuários de qualquer papel **menos Dev**: criar ou promover a `dev`, ou editar,
excluir e reenviar o acesso de um usuário Dev → **403** (`podeGerenciarPapel` em `public/js/domain/permissoes.js`). A lista
(`GET`) traz todos.

v42 — Coordenador/Gerente: só usuários de papel `obra` com alguma obra dele (a lista `GET` traz só esses). Criar exige
`obras` com ao menos uma obra dele (400 sem nenhuma); obra de fora ou `null` → 403. No `PUT`, `obras` traz só as obras
dele: as de outros responsáveis continuam gravadas. `DELETE` e `ativo: false` → 403 se o usuário também tem obra de
outro responsável. Outro papel ou usuário sem obra dele (inclusive o próprio) → 403. Regras em `public/js/domain/acesso.js`.

| Método | Caminho | Corpo → Resposta |
|---|---|---|
| GET | `/usuarios` | → `usuario[]` |
| POST | `/usuarios` | `{ nome, email, papel, senha, login?, obras?, apresentacoes? }` → 201 `usuario`. `login` (v35): `"microsoft"` (padrão; com o login Microsoft ativo, sem senha nem convite) \| `"senha"`. `obras`: `null` (todas) ou lista de nomes/chaves, gravada pela chave; `apresentacoes`: `"ambas"` (padrão) \| `"obra"` \| `"cliente"`; outro valor → 400. 409 e-mail repetido; 400 validação. Supabase: sem `senha` — envia o convite por e-mail |
| POST | `/usuarios/:id/acesso` | → `{ ok }`. Reenvia o convite (ou o link de nova senha, se o e-mail já foi confirmado). Local: 400 |
| PUT | `/usuarios/:id` | `{ nome?, papel?, ativo?, senha?, login?, obras?, apresentacoes? }` → `usuario` (vale na hora, sem novo login). 400 se o usuário tentar mudar o próprio papel ou se desativar; 404 id inexistente |
| DELETE | `/usuarios/:id` | → `{ ok }`. 400 para o próprio usuário |

## Dados das apresentações

| Método | Caminho | Permissão | Resposta |
|---|---|---|---|
| GET | `/dados/resumo` | ver | `{ fonte, aviso, atualizadoEm, abas: { "BD_Infos Gerais", "BD_Orc", "BD_Econômico" }, cadastro[], incc[], layoutResumoGeral, ordemAbas }` — `layoutResumoGeral` = layout salvo pelo Dev ou `null` (padrão do app) (v24); `ordemAbas` = ordem das abas do menu salva pelo Dev ou `null` (v28) |
| GET | `/dados/fisico?obra=<nome>` | ver | `{ colunas, linhas }` do BD_Físico por atividade só da obra (nome comparado sem acento/caixa). **403** se a obra não estiver liberada (v26) |
| POST | `/dados/atualizar` | editarConteudo | relê as 4 abas no SharePoint → `{ ok, ...mesmo corpo de /dados/resumo }` (já relido na mesma instância) |
| GET | `/saude` | pública | `{ ok, fonte }` |
| PUT | `/layouts/resumo-geral` | administrar | `{ layout: { <quadro>: { x, y, w, h } } }` → `{ layout }`. Grade de 24 × 24 (`public/js/domain/layout-resumo.js`): valores ajustados aos limites, quadros sobrepostos → 400. Gravado no armazém de documentos (`DATA_DIR/layout-resumo-geral.json` ou Storage `sistema/` no Supabase), vale para todas as apresentações (v24) |
| PUT | `/layouts/abas` | administrar | `{ ordem: string[] }` (ids das abas e `tela-<id>`) → `{ ordem }` sem repetições nem valores inválidos; não-lista → 400. Gravado no armazém (`ordem-abas`) e devolvido como `ordemAbas` em `/dados/resumo`; vale para todas as apresentações (v28) |
| PUT | `/layouts/nomes-colunas` | administrar | `{ nomes: { <chave>: string } }` → `{ nomes }`: só chaves de `public/js/domain/nomes-colunas.js` (`fisico.coluna.<id>`, `fisico.grupo.<id>`, `economico.coluna.<campo>`, `economico.grupo.<grupo>`), sem vazio nem igual ao original, até 60 caracteres; não-objeto → 400. Devolvido como `nomesColunas` em `/dados/resumo` (v29) |
| PUT | `/layouts/colunas-ocultas` | administrar | `{ ocultas: string[] }` → `{ ocultas }`: colunas do Físico/Econômico ocultas **só na apresentação Cliente** (tela e PDF); chaves de `public/js/domain/colunas-ocultas.js` (`fisico.<id>`, `economico.<campo>`), cada tabela mantém ao menos uma coluna; não-lista → 400. Devolvido como `colunasOcultas` em `/dados/resumo` (v34) |
| GET | `/comentarios-telas?obra=&mes=AAAA-MM` | editarConteudo | `{ comentarios: [{ id, tela, visao, texto, autor, email, criadoEm }] }` da obra no mês; obra não liberada → 403 (v29) |
| POST | `/comentarios-telas` | administrar | `{ obra, mes, tela, visao, texto }` → 201 com o comentário; texto vazio/maior que 2000, mês ou tela inválidos → 400 (v29) |
| DELETE | `/comentarios-telas/:id?obra=&mes=` | administrar | `{ ok: true }`; inexistente → 404 (v29) |

Cada aba é a matriz crua do Graph: `{ colunas: string[], linhas: unknown[][] }` (datas como serial do Excel).
**O servidor não calcula medidas** — os cálculos estão em `public/js/domain` e rodam no navegador.

`aviso`: preenchido quando o SharePoint falhou e o servidor devolveu o último cache gravado.

### Leitura no SharePoint (Microsoft Graph, app-only)

```
POST https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token   (client_credentials, scope .default)
GET  https://graph.microsoft.com/v1.0/drives/{drive}/items/{item}/workbook/worksheets('{aba}')/usedRange(valuesOnly=true)?$select=values
```
Cache por aba de `CACHE_MINUTOS` (memória + `DATA_DIR/cache/*.json`).

## INCC

| Método | Caminho | Permissão | Corpo → Resposta |
|---|---|---|---|
| GET | `/incc` | ver | → `{ atualizadoEm, itens: [{ mes: "AAAA-MM", indice, origem, variacao? }] }` |
| POST | `/incc/atualizar` | editarConteudo | busca meses novos no BCB → `{ novos, atualizadoEm, itens }`; 502 se o BCB falhar |
| PUT | `/incc/:mes` | editarConteudo | `{ indice }` → série atualizada (manual prevalece) |

Fonte online: `https://api.bcb.gov.br/dados/serie/bcdata.sgs.192/dados?formato=json&dataInicial=01/MM/AAAA`
(variação % mensal do INCC-DI). Índice do mês = índice anterior × (1 + variação/100).

## Cadastro de obras

| Método | Caminho | Permissão | Corpo → Resposta |
|---|---|---|---|
| GET | `/obras/cadastro` | ver | → `cadastro[]` (só as obras liberadas, v26) |
| PUT | `/obras/cadastro` | editarConteudo | campos de `public/js/domain/cadastro-obra.js` → cadastro salvo (um por obra; atualiza pela `chave`) |
| POST | `/obras/cadastro/importar` | editarConteudo | `{ linhas: [ { "<cabeçalho do Painel de Obras>": valor } ] }` → `{ importados, obras }` |
| DELETE | `/obras/cadastro/:id` | editarConteudo | → `{ ok }`. **409** se a obra tiver acidentes na Segurança do Trabalho (v22) |

## Arquivos, mídias (TxC/fotos) e telas extras

| Método | Caminho | Permissão | Corpo → Resposta |
|---|---|---|---|
| POST | `/arquivos/envio` | editarSeguranca ou editarFotos | `{ nome, tipo, tamanho }` → `{ arquivo, envio: { modo, url, metodo, cabecalhos } }`. **modo `direto`** (Supabase): o navegador faz `PUT` do arquivo em `url` e usa `arquivo.id`. **modo `servidor`** (local): enviar para `POST /arquivos`. 415/413 como abaixo |
| POST | `/arquivos` | editarSeguranca ou editarFotos | **corpo binário** (`Content-Type` do arquivo, `X-Nome-Arquivo` URL-encoded) → 201 `{ id, nome, tipo, categoria, tamanho }`. 415 tipo não aceito (imagens: PNG, JPG, WEBP, GIF — o front converte os demais formatos antes, v23); 413 acima de `UPLOAD_LIMITE_MB` |
| GET | `/arquivos/:id` | ver | bytes do arquivo (local) ou **302** para URL assinada de leitura (Supabase). Viewer restrito (v26): **404** se o arquivo não for de mídia ou tela que ele vê |
| DELETE | `/arquivos/:id` | editarSeguranca ou editarFotos | descarta um arquivo (ex.: envio direto que falhou). Sem editarConteudo, só o que o próprio usuário enviou |
| GET | `/midias?tipo=&chaveObra=&mes=` | ver | → `midia[]` (mês decrescente). Viewer restrito (v26): só obras liberadas e destino em apresentação liberada |
| POST | `/midias` | editarFotos (`foto`) ou editarConteudo (`txc`) | `{ tipo: "txc"\|"foto", obra, mes: "AAAA-MM", grupo?, comentario?, arquivoId, destino?, ordem? }` → 201. `destino`: `"ambas"` (padrão) \| `"obra"` \| `"cliente"`; `visivelCliente` (antigo) ainda é aceito e é devolvido derivado do destino |
| PUT | `/midias/:id` | idem | campos parciais → mídia (arquivo trocado é apagado). v42: sem editarConteudo (papéis `obra` e `coordenador`), o `destino` enviado é ignorado — no POST grava sempre `"ambas"` (Obra e Cliente); no PUT mantém o gravado |
| DELETE | `/midias/:id` | idem | apaga a mídia e o arquivo. Papel `obra` (v41.2): mídia (antes e depois do PUT) só de obra vinculada → senão 403 |
| GET | `/telas` | ver | → `tela[]` por ordem. Viewer restrito (v26): só telas ativas com destino em apresentação liberada e de todas as obras ou de alguma liberada; `obras` vem sem as não liberadas |
| POST/PUT | `/telas`, `/telas/:id` | editarConteudo | `{ titulo, subtitulo?, destino: "obra"\|"cliente"\|"ambas" (padrão "cliente"), obras: [nome\|chave], ordem, ativa, blocos: [{ tipo: "imagem"\|"planilha"\|"texto", titulo?, arquivoId?, aba?, texto?, largura: "inteira"\|"metade" }] }` |
| DELETE | `/telas/:id` | editarConteudo | apaga a tela e seus arquivos |

Tipos aceitos no upload: PNG, JPEG, WEBP, GIF, PDF, CSV, XLS, XLSX, XLSM.

## Segurança do Trabalho (v22)

Regras em `public/js/domain/seguranca.js`; detalhes em `docs/SEGURANCA_TRABALHO.md`. Acidente =
`{ id, obraId, data, faseObra, nomeAcidentado, funcao, empresa, tipo: "CPT"|"SPT"|"TRJ"|"FT", parteCorpo, diasAfastamento, resumo, origem, criadoPor, criadoEm, atualizadoPor, atualizadoEm }`.
Nas respostas vêm também `obra`, `chaveObra`, `incorporador` (= Cliente) e `metodoConstrutivo` (= Sistema estrutural), lidos do Cadastro de obras.
Viewer restrito (v26): acidentes e indicadores só das obras liberadas; com só a apresentação Cliente, só das obras
marcadas em "Segurança do Trabalho na apresentação Cliente".

| Método | Caminho | Permissão | Corpo → Resposta |
|---|---|---|---|
| GET | `/seguranca/obras` | editarSeguranca | → `[{ id, chave, obra, cliente, sistemaEstrutural }]` — obras do cadastro para o papel Segurança, que não lê `/dados/resumo` (v23) |
| GET | `/seguranca/acidentes?obras=<ids>\|chaves=<chaves>&de=&ate=&tipos=CPT,SPT&nome=&empresa=&ordem=asc\|desc&pagina=1&tamanho=50` | verSeguranca | → `{ itens, total, pagina, tamanho }`. `tamanho` até 200; `tamanho=todos` (abas da apresentação) até 5000 |
| GET | `/seguranca/indicadores?obras=\|chaves=&anos=2025,2026` | verSeguranca | → `{ anosDisponiveis, anos, indicadores }` (`calcularIndicadores`) |
| POST | `/seguranca/acidentes` | editarSeguranca | campos do acidente → 201. 400 campo inválido/obra sem Cliente ou Sistema estrutural; **409** acidente já existe (`chaveDedup`) |
| PUT | `/seguranca/acidentes/:id` | editarSeguranca | campos parciais → acidente (mesmas validações; 409 se virar duplicado) |
| DELETE | `/seguranca/acidentes/:id` | editarSeguranca | → `{ ok }` |
| POST | `/seguranca/importacao/analisar` | editarSeguranca | `{ linhas: [ { "<cabeçalho>": valor, __linha } ], mapaObras?: { "<chave do nome>": "<id do cadastro>" } }` → `{ linhas: [{ linha, situacao: "novo"\|"existente"\|"repetido"\|"erro", erros, avisos, entrada, acidente }], totais, obrasNaoEncontradas }` — não grava |
| POST | `/seguranca/importacao` | editarSeguranca | mesmo corpo → reanalisa e grava só os `novo` num único comando → `{ importados, jaExistentes, repetidos, comErro, erros: [{ linha, erros }] }` |
