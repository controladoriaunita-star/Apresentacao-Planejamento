# Apresentação Planejamento — Unità

Apresentações **Obra** e **Cliente** que substituem o Power BI *One Page - Planejamento e Controle*. Obras e curvas
vêm das planilhas do SharePoint (Microsoft Graph); usuários, cadastros e anexos ficam no **Supabase**; publicação
na **Vercel** (`docs/SUPABASE_VERCEL.md`). Front em HTML/CSS/JS puro (sem build) no padrão visual Unità v1.0;
servidor fino em Node com contrato REST também portável para PHP.

## Rodar

```bash
npm install
npm start            # dados reais (SharePoint) em http://localhost:5210 — credenciais em .env.local
                     # STORE=local (padrão) guarda usuários/anexos em data/; STORE=supabase usa o Supabase
npm run exemplo      # demonstração com dados fictícios em http://localhost:5211
npm run exemplo:carga  # recria em data/exemplo as obras e acidentes da planilha ../Dados/Controle de Acidentes-Dashboard.xlsx (backup do que havia)
```

No primeiro acesso o app pede para criar o usuário **Dev**; ele cadastra os demais em Administração → Usuários.

## Papéis

| Papel | Pode |
|---|---|
| Dev | tudo, inclusive usuários e diagnóstico das fontes |
| Planejamento | cadastrar fotos, TxC, novas telas, cadastro de obras, acidentes; atualizar dados; cadastrar usuários de qualquer papel menos Dev (v41.3) |
| Segurança | só Administração → Segurança do Trabalho (acidentes) e o Dashboard Segurança |
| Coordenador/Gerente | apresentações Obra e Cliente das obras vinculadas a ele (sem Exportar PDF); fotos dessas obras; cadastra os usuários de papel Obra dessas obras (v42) |
| Obra | equipe de obra: só a apresentação Obra das obras vinculadas a ela; cadastra, edita e exclui as fotos do Acompanhamento Fotográfico dessas obras (v41.2) |
| Viewer | só visualizar as apresentações |

## Abas

Início · Resumo Geral · Resumo Físico · Resumo Econômico · Tempo x Caminho · Acompanhamento Fotográfico ·
Segurança do Trabalho (acidentes cadastrados em Administração → Segurança do Trabalho, que também tem o Dashboard
Segurança; ver `docs/SEGURANCA_TRABALHO.md`). A aba Segurança do Trabalho aparece sempre na Obra e, no Cliente, só
para as obras marcadas no Cadastro de obras.
A apresentação Cliente tem as mesmas abas com as colunas "- Cliente". As **novas telas** (planilhas somente leitura,
imagens e textos montados pelo Planejamento) e as imagens de TxC/fotos vão para a apresentação Obra, Cliente ou ambas. Botão **Apresentar** = tela cheia sem filtros.

## Estrutura

```
public/                 front (servido como estático; igual no Node e no PHP)
  css/tokens.css        única fonte de cores/tipografia (identidade Unità)
  js/domain/            cálculos puros (medidas do Power BI) — testados
  js/core, js/ui, js/pages
server/                 API Node sem framework (local ou Supabase; PHP: docs/MIGRACAO_PHP.md)
api/index.mjs           função única da Vercel (usa o mesmo server/app.mjs)
supabase/migrations/    SQL do banco (tabelas, RLS, bucket)
tests/                  domínio, contrato da API e testes de tela (Playwright + Edge)
docs/                   API.md, CALCULOS.md, MIGRACAO_PHP.md, ESTUDO_TXC.md
data/                   (fora do git) usuários, cadastros, arquivos enviados, cache
```

## Versões e testes de regressão

Toda alteração fecha uma versão (`v01`, `v02`…) registrada no `CHANGELOG.md` e só é liberada se passar:

```bash
npm run verificar    # checagens (sintaxe, cores fora dos tokens, segredos) + 62 testes + 16 testes de tela
npm run bateria -- https://apresentacao-planejamento.vercel.app   # bateria só de leitura contra um servidor no ar
```

Bug corrigido ganha um teste que o reproduz. Os testes de tela ficam em `.cjs` porque o carregador ESM do
Playwright trava com acentos no caminho da pasta no Windows.
