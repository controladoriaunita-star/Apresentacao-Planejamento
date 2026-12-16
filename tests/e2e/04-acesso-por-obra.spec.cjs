/**
 * v26: Dev libera para um Viewer só uma obra e só a apresentação Cliente (Administração → Usuários); o Viewer
 * entra direto no Cliente, sem o seletor Obra/Cliente, e o filtro de obras só tem a obra liberada.
 * Roda depois do 01 (Dev já criado).
 */
const path = require('node:path');
const { DEV, entrar, expect, test } = require('./fixture.cjs');

const RESTRITO = { nome: 'Restrito E2E', email: 'restrito@e2e.test', senha: 'senha-e2e-321' };

test('Viewer restrito por obra e por apresentação só vê o que foi liberado', async ({ page }) => {
  await entrar(page, DEV);
  await page.goto('/#/admin/usuarios');
  await page.getByRole('button', { name: 'Novo usuário' }).click();
  const modal = page.getByRole('dialog');
  const acesso = modal.getByRole('group', { name: 'Acesso do Viewer' });
  await modal.getByLabel('Nome').fill(RESTRITO.nome);
  await modal.getByLabel('E-mail').fill(RESTRITO.email);
  await modal.getByLabel('Papel').selectOption('planejamento');
  await expect(acesso).toBeHidden(); // só o Viewer é restrito
  await modal.getByLabel('Papel').selectOption('viewer');
  await expect(acesso).toBeVisible();
  await expect(modal.getByRole('group', { name: 'Obras liberadas' })).toBeHidden(); // padrão: todas as obras
  await acesso.getByRole('combobox', { name: 'Apresentação' }).selectOption('cliente');
  await acesso.getByLabel('Somente as obras selecionadas').check();
  await modal.getByRole('group', { name: 'Obras liberadas' }).getByRole('checkbox', { name: 'Residencial Alpha' }).check();
  await modal.getByLabel('Senha inicial').fill(RESTRITO.senha);
  await modal.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByRole('row', { name: /Restrito E2E/ })).toContainText('1 obra · Somente Cliente');

  await page.getByRole('button', { name: 'Sair' }).click();
  await entrar(page, RESTRITO);
  await expect(page).toHaveURL(/#\/cliente\/inicio$/);
  await expect(page.getByRole('group', { name: 'Apresentação' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Residencial Alpha' })).toBeVisible();

  // Rota direta da apresentação Obra leva à mesma aba no Cliente; o filtro só tem a obra liberada.
  await page.goto('/#/obra/resumo-geral');
  await expect(page).toHaveURL(/#\/cliente\/resumo-geral$/);
  await page.locator('[data-teste="filtro-obras"]').click();
  await expect(page.getByRole('dialog').getByText('Residencial Alpha')).toBeVisible();
  await expect(page.getByRole('dialog').getByText('Edifício Beta')).toHaveCount(0);
  await expect(page.getByRole('dialog').getByText('1 de 1')).toBeVisible();
});

/**
 * v41.2: papel Obra — Dev vincula a obra (Administração → Usuários); a equipe vê só a apresentação Obra dessa obra,
 * sem Administração nem Exportar PDF, e cadastra, edita e exclui as fotos pela aba Acompanhamento Fotográfico.
 */
const EQUIPE = { nome: 'Equipe E2E', email: 'equipe@e2e.test', senha: 'senha-e2e-654' };

test('papel Obra: só a apresentação Obra das obras vinculadas e as fotos delas', async ({ page }) => {
  await entrar(page, DEV);
  await page.goto('/#/admin/usuarios');
  await page.getByRole('button', { name: 'Novo usuário' }).click();
  const modal = page.getByRole('dialog');
  await modal.getByLabel('Nome').fill(EQUIPE.nome);
  await modal.getByLabel('E-mail').fill(EQUIPE.email);
  await modal.getByLabel('Papel').selectOption('obra');
  const acesso = modal.getByRole('group', { name: 'Obras da equipe' });
  await expect(acesso).toBeVisible();
  await expect(acesso.getByRole('combobox', { name: 'Apresentação' })).toBeHidden(); // sempre a Obra
  await expect(acesso.getByLabel('Todas as obras')).toBeHidden(); // nunca todas
  await modal.getByRole('group', { name: 'Obras liberadas' }).getByRole('checkbox', { name: 'Residencial Alpha' }).check();
  await modal.getByLabel('Senha inicial').fill(EQUIPE.senha);
  await modal.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByRole('row', { name: /Equipe E2E/ })).toContainText('1 obra · Somente Obra');

  await page.getByRole('button', { name: 'Sair' }).click();
  await entrar(page, EQUIPE);
  await expect(page).toHaveURL(/#\/obra\/inicio$/);
  await expect(page.getByRole('group', { name: 'Apresentação' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Administração' })).toHaveCount(0);
  for (const rota of ['/#/cliente/inicio', '/#/admin/midias']) {
    await page.goto(rota);
    await expect(page).toHaveURL(/#\/obra\/inicio$/);
  }

  // TxC: só leitura. Fotos: cadastrar, editar a legenda e excluir pela própria aba.
  await page.goto('/#/obra/tempo-caminho');
  await expect(page.getByRole('heading', { name: 'Residencial Alpha' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Cadastrar TxC/ })).toHaveCount(0);
  await page.goto('/#/obra/fotos');
  await page.getByRole('button', { name: /Cadastrar fotos/ }).click();
  const form = page.getByRole('dialog');
  await expect(form.getByRole('combobox', { name: /^Obra/ }).locator('option')).toHaveText(['Residencial Alpha']);
  await expect(form.getByRole('combobox', { name: /^Apresentação/ })).toHaveCount(0); // v42: sempre Obra e Cliente
  await form.getByLabel('Local').fill('Equipe E2E');
  await form.locator('input[type=file]').setInputFiles(path.join(__dirname, '..', 'fixtures', 'imagens', 'foto.bmp'));
  await expect(form.locator('.arquivos-escolhidos .arquivo-nome b')).toHaveText(['foto.png'], { timeout: 30000 });
  await form.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('1 imagem(ns) cadastrada(s)')).toBeVisible();

  await page.getByRole('tab', { name: /Equipe E2E/ }).click();
  await page.locator('.galeria-lateral').getByRole('button', { name: 'Editar' }).click();
  await page.getByRole('dialog').getByLabel('Comentário').fill('Concretagem da laje');
  await page.getByRole('dialog').getByRole('button', { name: 'Salvar' }).click();
  await expect(page.locator('.galeria-comentario')).toContainText('Concretagem da laje'); // continua na foto editada

  await page.locator('.galeria-lateral').getByRole('button', { name: 'Excluir' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click();
  await expect(page.getByText('Imagem excluída')).toBeVisible();
});

/**
 * v41.3: o Planejamento abre Administração → Usuários e cadastra usuários de qualquer papel menos Dev; os usuários
 * Dev aparecem na lista, mas sem Editar nem Excluir.
 */
const PLANEJAMENTO = { nome: 'Planejamento E2E', email: 'planejamento@e2e.test', senha: 'senha-e2e-987' };

test('Planejamento cadastra usuários, menos Dev', async ({ page }) => {
  await entrar(page, DEV);
  await page.goto('/#/admin/usuarios');
  await page.getByRole('button', { name: 'Novo usuário' }).click();
  let modal = page.getByRole('dialog');
  await modal.getByLabel('Nome').fill(PLANEJAMENTO.nome);
  await modal.getByLabel('E-mail').fill(PLANEJAMENTO.email);
  await modal.getByLabel('Papel').selectOption('planejamento');
  await modal.getByLabel('Senha inicial').fill(PLANEJAMENTO.senha);
  await modal.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByRole('cell', { name: PLANEJAMENTO.email })).toBeVisible();

  await page.getByRole('button', { name: 'Sair' }).click();
  await entrar(page, PLANEJAMENTO);
  await page.goto('/#/admin/usuarios');
  await expect(page.getByRole('heading', { name: 'Usuários' })).toBeVisible();
  const linhaDev = page.getByRole('row', { name: new RegExp(DEV.email) });
  await expect(linhaDev.getByRole('button')).toHaveCount(0); // sem Editar/Excluir em usuário Dev

  await page.getByRole('button', { name: 'Novo usuário' }).click();
  modal = page.getByRole('dialog');
  await expect(modal.getByLabel('Papel').locator('option')).toHaveText(['Planejamento', 'Segurança', 'Coordenador/Gerente', 'Obra', 'Viewer']);
  await modal.getByLabel('Nome').fill('Cliente E2E');
  await modal.getByLabel('E-mail').fill('cliente@e2e.test');
  await modal.getByLabel('Senha inicial').fill('senha-e2e-111');
  await modal.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByRole('row', { name: /Cliente E2E/ })).toContainText('Viewer');
});

/**
 * v42: Coordenador/Gerente — Dev vincula a obra; ele vê Obra e Cliente (sem Exportar PDF) e, em Administração →
 * Usuários, só os usuários Obra das obras dele, cadastrando novos só com o papel Obra e só nas obras dele.
 */
const COORDENADOR = { nome: 'Coordenador E2E', email: 'coordenador@e2e.test', senha: 'senha-e2e-753' };

test('Coordenador/Gerente cadastra a equipe só nas obras dele', async ({ page }) => {
  await entrar(page, DEV);
  await page.goto('/#/admin/usuarios');
  await page.getByRole('button', { name: 'Novo usuário' }).click();
  let modal = page.getByRole('dialog');
  await modal.getByLabel('Nome').fill(COORDENADOR.nome);
  await modal.getByLabel('E-mail').fill(COORDENADOR.email);
  await modal.getByLabel('Papel').selectOption('coordenador');
  const acesso = modal.getByRole('group', { name: 'Obras do coordenador/gerente' });
  await expect(acesso).toBeVisible();
  await expect(acesso.getByRole('combobox', { name: 'Apresentação' })).toBeHidden(); // sempre Obra e Cliente
  await expect(acesso.getByLabel('Todas as obras')).toBeHidden();
  await modal.getByRole('group', { name: 'Obras liberadas' }).getByRole('checkbox', { name: 'Residencial Alpha' }).check();
  await modal.getByLabel('Senha inicial').fill(COORDENADOR.senha);
  await modal.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByRole('row', { name: /Coordenador E2E/ })).toContainText('1 obra · Obra e Cliente');

  await page.getByRole('button', { name: 'Sair' }).click();
  await entrar(page, COORDENADOR);
  await expect(page.getByRole('group', { name: 'Apresentação' })).toHaveCount(1); // Obra e Cliente
  await page.goto('/#/cliente/inicio');
  await expect(page.getByRole('heading', { name: 'Residencial Alpha' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Exportar PDF/ })).toHaveCount(0);

  await page.goto('/#/admin/usuarios');
  await expect(page.getByRole('heading', { name: 'Usuários' })).toBeVisible();
  await expect(page.getByRole('row', { name: /Equipe E2E/ })).toBeVisible(); // papel Obra da Alpha (teste anterior)
  await expect(page.getByRole('row', { name: /Restrito E2E/ })).toHaveCount(0); // Viewer
  await expect(page.getByRole('row', { name: new RegExp(DEV.email) })).toHaveCount(0);

  await page.getByRole('button', { name: 'Novo usuário' }).click();
  modal = page.getByRole('dialog');
  await expect(modal.getByLabel('Papel').locator('option')).toHaveText(['Obra']);
  const obras = modal.getByRole('group', { name: 'Obras liberadas' });
  await expect(obras.getByRole('checkbox', { name: 'Edifício Beta' })).toHaveCount(0);
  await modal.getByLabel('Nome').fill('Equipe Coord E2E');
  await modal.getByLabel('E-mail').fill('equipe-coord@e2e.test');
  await obras.getByRole('checkbox', { name: 'Residencial Alpha' }).check();
  await modal.getByLabel('Senha inicial').fill('senha-e2e-222');
  await modal.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByRole('row', { name: /Equipe Coord E2E/ })).toContainText('1 obra · Somente Obra');
});

/** v42.1: busca pelo nome em Administração → Usuários — sem diferenciar maiúsculas nem acentos. */
test('Busca de usuários pelo nome', async ({ page }) => {
  await entrar(page, DEV);
  await page.goto('/#/admin/usuarios');
  const busca = page.getByRole('searchbox', { name: 'Buscar usuário pelo nome' });
  await busca.fill('RESTRÍTO');
  await expect(page.getByRole('row', { name: /Restrito E2E/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /Equipe E2E/ })).toHaveCount(0);
  await busca.fill('ninguém com este nome');
  await expect(page.getByText('Nenhum usuário encontrado.')).toBeVisible();
  await busca.fill('');
  await expect(page.getByRole('row', { name: /Equipe E2E/ })).toBeVisible();
});

/**
 * v42.4: primeiro acesso do cliente — com o e-mail fictício cadastrado pela Unità, ele informa o próprio e-mail,
 * cria a senha e entra; o acesso por obra continua o mesmo.
 */
test('Primeiro acesso do cliente troca o e-mail e mantém o acesso', async ({ page }) => {
  await entrar(page, DEV);
  await page.goto('/#/admin/usuarios');
  await page.getByRole('button', { name: 'Novo usuário' }).click();
  const modal = page.getByRole('dialog');
  await modal.getByLabel('Nome').fill('Cliente Ficticio E2E');
  await modal.getByLabel('E-mail').fill('cliente.ficticio@e2e.test');
  await modal.getByRole('group', { name: 'Acesso do Viewer' }).getByRole('combobox', { name: 'Apresentação' }).selectOption('cliente');
  await modal.getByLabel('Somente as obras selecionadas').check();
  await modal.getByRole('group', { name: 'Obras liberadas' }).getByRole('checkbox', { name: 'Residencial Alpha' }).check();
  await modal.getByLabel('Tipo de login').selectOption('senha');
  await modal.getByLabel('Senha inicial').fill('provisoria-e2e-1');
  await modal.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByRole('row', { name: /Cliente Ficticio E2E/ })).toContainText('1 obra · Somente Cliente');
  await page.getByRole('button', { name: 'Sair' }).click();

  await page.getByRole('button', { name: 'Primeiro acesso' }).click();
  await page.getByLabel('E-mail recebido da Unità').fill('cliente.ficticio@e2e.test');
  await page.getByLabel('Seu e-mail', { exact: true }).fill('joao@cliente-e2e.test');
  await page.getByLabel('Repita o seu e-mail').fill('joao@cliente-e2e.test');
  await page.getByLabel('Crie uma senha').fill('senha-cliente-1');
  await page.getByLabel('Repita a senha').fill('senha-cliente-1');
  await page.getByRole('button', { name: 'Criar acesso e entrar' }).click();
  await expect(page).toHaveURL(/#\/cliente\/inicio$/);
  await expect(page.getByRole('heading', { name: 'Residencial Alpha' })).toBeVisible();

  await page.getByRole('button', { name: 'Sair' }).click(); // "uma vez só" fica no teste de contrato (o 400 sujaria o console)
  await entrar(page, { email: 'joao@cliente-e2e.test', senha: 'senha-cliente-1' });
  await expect(page).toHaveURL(/#\/cliente\/inicio$/);
});
