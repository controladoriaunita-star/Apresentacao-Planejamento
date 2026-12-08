# Implantação — Supabase + Vercel

| Onde | O que fica |
|---|---|
| **SharePoint** (Microsoft Graph) | Obras e curvas: `BD_Infos Gerais`, `BD_Físico por atividade`, `BD_Orc`, `BD_Econômico` — só leitura |
| **Supabase Auth** | Login, senhas e criação de usuários |
| **Supabase (Postgres)** | `perfis` (papel de cada usuário), `cadastro_obras`, `arquivos`, `midias` (TxC/fotos), `telas`, `acidentes` (Segurança do Trabalho, v22 — migration `003`) |
| **Supabase Storage** (bucket privado `apresentacao`) | Anexos (`anexos/<id>`) e documentos do sistema (`sistema/…`: cache das planilhas e INCC) |
| **Vercel** | Front (`public/`, estático) e a API (`api/index.mjs`, função única) |

O navegador nunca acessa o Supabase com chave: tudo passa pela API, que usa a service role só no servidor.
Os anexos vão do navegador direto ao Storage por URL assinada (curta, gerada pela API), o que evita o
limite de 4,5 MB por requisição da Vercel.

## 1. Criar o projeto no Supabase

1. Crie um projeto **novo, só deste app** (região São Paulo, se disponível).
2. **SQL Editor** → cole e rode, em ordem, os arquivos de `supabase/migrations/` (`001_apresentacao.sql`,
   `002_destino_telas_midias.sql`, `003_seguranca_trabalho.sql`, `004_papel_seguranca.sql`,
   `005_acesso_por_obra.sql`…). Podem rodar de novo sem problema.
   - **Projeto já existente (v42):** rode o `010_papel_coordenador.sql` (aceita o papel `coordenador` em `perfis`)
     **antes** de publicar: sem ele, criar ou mudar um usuário para Coordenador/Gerente dá erro no banco.
   - **Projeto já existente (v41.2):** rode o `009_papel_obra.sql` (aceita o papel `obra` em `perfis`) **antes** de
     publicar: sem ele, criar ou mudar um usuário para o papel Obra dá erro no banco.
   - **Projeto já existente (v26):** rode só o `005_acesso_por_obra.sql` (colunas `obras` e `apresentacoes` em
     `perfis`, para o acesso por obra e por apresentação em Administração → Usuários). Rode **antes** de publicar a
     v26: sem as colunas, salvar o acesso de um Viewer dá erro. Os usuários atuais continuam vendo tudo.
3. **Authentication → Providers → Email**: deixe "Email" ligado. Desligue **"Allow new users to sign up"** — os
   usuários são convidados só pelo Dev, dentro do app.
4. **Project Settings → API**: copie *Project URL*, a chave **anon/publishable** e a **service_role/secret**.
5. **E-mails de convite e de nova senha** (ver [Login e convites](#login-e-convites)):
   - **v36 (recomendado)**: o app envia pelo Microsoft 365 com `EMAIL_REMETENTE` — ver
     [E-mails pelo Microsoft 365](#e-mails-pelo-microsoft-365-v36). Assim o SMTP do Supabase não é necessário.
   - Sem `EMAIL_REMETENTE`: **Authentication → Emails → SMTP Settings** precisa de um SMTP próprio. Sem isso o
     Supabase só envia para os membros do projeto, poucas mensagens por hora.
   - **Authentication → URL Configuration**: *Site URL* = endereço de produção do app. Em *Redirect URLs*, adicione
     o de produção (`https://<app>.vercel.app/**`) e o das prévias da Vercel do time
     (`https://*-<time>.vercel.app/**`). Não use `https://*.vercel.app/**`: qualquer pessoa publica nesse domínio.
   - (Opcional) **Authentication → Emails → Templates**: textos em português para *Invite user* e *Reset password*.

## 2. Testar no computador antes de publicar

No `.env.local` (fica fora do git):

```
STORE=supabase
SUPABASE_URL=https://<projeto>.supabase.co
SUPABASE_ANON_KEY=<anon / publishable>
SUPABASE_SERVICE_ROLE_KEY=<service_role / secret>
```

Rode `npm start` e abra `http://localhost:5210`: como o banco está vazio, aparece o **primeiro acesso** para criar o
usuário Dev (ele é criado no Supabase Auth).

### Levar o que já foi cadastrado no modo local

Se já existem obras, imagens, telas ou usuários cadastrados em `data/`:

```powershell
$env:MIGRACAO_SENHA_TEMPORARIA="uma-senha-forte-temporaria"
npm run migrar:supabase
```

Copia cadastro de obras, anexos (com os arquivos), TxC/fotos, telas, INCC e usuários. As senhas antigas não migram
(o Supabase não aceita o formato): cada usuário entra com a senha temporária e troca em "Minha conta".
Rode a migração **antes** do primeiro acesso (com o banco vazio), senão o Dev criado no primeiro acesso e o Dev
migrado ficam duplicados por e-mail — o script pula e-mails que já existem.

## 3. Publicar na Vercel

1. Suba o projeto para um repositório no GitHub (a pasta `data/`, o `.env.local` e os arquivos de referência
   `.pbix/.xlsx` já estão no `.gitignore`).
2. Na Vercel: **Add New → Project** → escolha o repositório. Framework: **Other**. O `vercel.json` já define:
   build `npm run verificar:vercel` (checagens + testes), saída `public/` e a função `api/index.mjs` (60 s).
3. **Settings → Environment Variables** (Production e Preview):

| Variável | Valor |
|---|---|
| `STORE` | `supabase` |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | do passo 1 |
| `SESSION_SECRET` | texto aleatório longo (trocar encerra todas as sessões) |
| `DOMINIO_EMAIL` | opcional; padrão `unitaengenharia.com.br` (exigido para Conta Microsoft; clientes com Senha do app: qualquer domínio) |
| `MS_GRAPH_TENANT_ID`, `MS_GRAPH_CLIENT_ID`, `MS_GRAPH_CLIENT_SECRET` | mesmos do `.env.local` |
| `MS_GRAPH_DRIVE_ID`, `MS_GRAPH_ITEM_ID` | os da planilha (ver `.env.example`) |
| `AUTH_MODE`, `APP_URL` | v35 — login com a conta Microsoft; ver "Login com a conta Microsoft" abaixo |
| `EMAIL_REMETENTE` | v36 — caixa do 365 que envia convite e nova senha; ver "E-mails pelo Microsoft 365" abaixo |

4. **Deploy**. Na Vercel o cookie sai com `SameSite=None; Secure; Partitioned`, o que permite o login dentro do
   iframe do Portal Unità.

## Login e convites

- **Novo colaborador**: o Dev abre *Administração → Usuários → Novo usuário* e informa nome, e-mail
  `@unitaengenharia.com.br` (cliente com *Senha do app*: e-mail de qualquer domínio) e papel (padrão Viewer). O Supabase envia o convite; o link abre o app numa tela para a
  pessoa criar a senha, e ela já entra. *Editar → Reenviar e-mail de acesso* manda o link de novo (ou o de nova
  senha, para quem já entrou).
- **Esqueci minha senha**: na tela de login; chega um link para criar uma nova senha.
- **Dentro do Portal Unità (iframe)**: o login é separado do da aba aberta direto no app (cookie particionado por
  site). O convite e o "esqueci minha senha" abrem numa aba própria; depois a pessoa entra no portal com e-mail e
  senha. Safari bloqueia cookies dentro de iframes de outro site: lá, abrir o app numa aba.
- **Papéis**: Dev (tudo, inclusive usuários), Planejamento (conteúdo e usuários, menos Dev — v41.3), Segurança (só Segurança do Trabalho),
  Coordenador/Gerente (Obra e Cliente, fotos e usuários Obra das obras vinculadas — v42), Obra
  (equipe de obra: apresentação Obra e fotos das obras vinculadas — v41.2) e Viewer (só vê). Mudar papel ou desativar
  vale na hora.

## Login com a conta Microsoft (v35)

Com `AUTH_MODE=entra`, a equipe entra com a conta do Office 365 (botão **Entrar com a conta Microsoft**) e quem
não tem conta no 365 (clientes) continua com e-mail e senha do app. Cada usuário tem um **Tipo de login**
(*Administração → Usuários*): **Conta Microsoft** (padrão de todos os usuários atuais) ou **Senha do app**.
Quem é "Conta Microsoft" não entra mais com senha nem recebe convite / link de nova senha. Só entra quem está
cadastrado e ativo no app, com o **mesmo e-mail** da conta Microsoft; contas de outra organização são recusadas.

**Ativação sem parar o app — nesta ordem:**

1. **Entra ID** (portal.azure.com → Registros de aplicativo → o app do `MS_GRAPH_CLIENT_ID`):
   - *Autenticação → Adicionar plataforma → Web* → URI de redirecionamento
     `https://<domínio de produção>/api/auth/microsoft/callback` (sem barra no fim; igual a `APP_URL` + o caminho).
   - *Permissões de API*: `Microsoft Graph → openid, profile, email` (delegadas). Se a organização exigir,
     *Conceder consentimento de administrador*.
   - Usa o mesmo segredo do Graph (`MS_GRAPH_CLIENT_SECRET`). Para um segredo só do login, crie outro e
     cadastre `ENTRA_CLIENT_SECRET` (e, se for outro registro, `ENTRA_TENANT_ID`/`ENTRA_CLIENT_ID`).
2. **Supabase → SQL Editor**: rode `supabase/migrations/006_login_microsoft.sql` (só acrescenta a coluna `login`).
3. **Publique a v35** sem `AUTH_MODE`: o app continua 100% como hoje (todos com senha).
4. **Marque os clientes** como *Senha do app* (Administração → Usuários → Editar → Tipo de login).
5. **Vercel → Environment Variables**: `AUTH_MODE=entra` e `APP_URL=https://<domínio de produção>` → **Redeploy**.
6. Teste: conta da equipe pelo botão Microsoft (aba própria e dentro do Portal), cliente com senha, e um e-mail
   sem cadastro (deve aparecer "ainda não tem acesso").

**Voltar atrás**: remova `AUTH_MODE` na Vercel e faça Redeploy — todos voltam a entrar com a senha do app.

- **Dentro do Portal Unità**: a Microsoft não abre em iframe; o botão abre um pop-up e, ao terminar, o app entra
  sozinho no portal (o pedido temporário fica 10 min em `sistema/login-microsoft/` no Storage). Se o navegador
  bloquear o pop-up, permita pop-ups para o domínio do app.
- **Segredo vencido** (`AADSTS7000222`) ou trocado (`AADSTS7000215`): gere outro no Entra ID e atualize a variável.
- **`AADSTS50011`**: a URI cadastrada no Entra ID é diferente de `APP_URL` + `/api/auth/microsoft/callback`.

## E-mails pelo Microsoft 365 (v36)

O convite, o "Reenviar e-mail de acesso" e o "Esqueci minha senha" dos clientes (Tipo de login = Senha do app) saem
da caixa `EMAIL_REMETENTE` pelo Microsoft Graph. O Supabase só gera o link (que continua voltando ao app para a
pessoa criar a senha). Usa o mesmo registro do Entra ID do SharePoint (`MS_GRAPH_*`).

1. **Entra ID** → Registros de aplicativo → o app do `MS_GRAPH_CLIENT_ID` → *Permissões de API* → *Adicionar* →
   *Microsoft Graph* → **Permissões de aplicativo** → `Mail.Send` → **Conceder consentimento de administrador**.
2. **Recomendado — limitar a uma caixa**: `Mail.Send` de aplicativo permite enviar como qualquer caixa da empresa.
   No Exchange Online (PowerShell, por um admin), restrinja o app à caixa remetente, por exemplo com
   `New-ApplicationAccessPolicy -AppId <MS_GRAPH_CLIENT_ID> -PolicyScopeGroupId <grupo com a caixa> -AccessRight RestrictAccess`.
   **Atenção (v40.3)**: a IAT/IST sai da caixa de quem está logado. Com a política, o grupo precisa conter também as
   caixas de quem envia IAT/IST (Dev, Planejamento e Segurança); senão o Graph recusa o envio delas.
3. **Vercel** → `EMAIL_REMETENTE=planejamento.controle@unitaengenharia.com.br` → **Redeploy**.
4. Teste: "Esqueci minha senha" com o e-mail de um cliente; o e-mail chega da caixa acima.

Sem a permissão, o app mostra "Não foi possível enviar o e-mail" (e, ao criar um usuário, "Usuário criado, mas o
convite não foi enviado" — o cadastro fica salvo e o Dev usa *Reenviar e-mail de acesso* depois). **Voltar atrás**:
remova `EMAIL_REMETENTE` e o Supabase volta a enviar.

## Como funciona por dentro

- **Login**: `POST /api/auth/login` → a API faz o login no Supabase Auth e guarda os tokens num cookie
  `HttpOnly` assinado (o JavaScript da página não lê tokens). Quando o token vence, a API renova sozinha.
- **Papel**: lido da tabela `perfis` a cada requisição — mudar papel ou desativar vale na hora. Desativar também
  bloqueia o usuário no Supabase Auth.
- **Anexo**: `POST /api/arquivos/envio` cria o registro e uma URL assinada de envio → o navegador faz `PUT` direto
  no Storage. Para exibir, `GET /api/arquivos/:id` redireciona para uma URL assinada de leitura (1 h).
- **Planilhas**: cada instância da Vercel guarda as abas em memória por `CACHE_MINUTOS`; a última leitura também
  fica no Storage (`sistema/cache/…`), então uma instância nova começa por ela em vez de esperar o SharePoint
  (a aba de atividades leva ~10 s).

## Desenvolvimento e testes continuam sem Supabase

`STORE=local` (padrão) guarda tudo em `data/`. A suíte de contrato roda nos dois modos — no Supabase, contra um
simulador em memória (`tests/api/supabase-falso.mjs`) — então `npm run verificar` não precisa de internet.
