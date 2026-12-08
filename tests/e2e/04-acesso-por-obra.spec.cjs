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
  await expect(modal.getByLabel('Papel').locator('option')).toHaveText(['Planejamento', 'Segurança', 'Obra', 'Viewer']);
  await modal.getByLabel('Nome').fill('Cliente E2E');
  await modal.getByLabel('E-mail').fill('cliente@e2e.test');
  await modal.getByLabel('Senha inicial').fill('senha-e2e-111');
  await modal.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByRole('row', { name: /Cliente E2E/ })).toContainText('Viewer');
});
