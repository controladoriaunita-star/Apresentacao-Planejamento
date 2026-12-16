/**
 * Regressão do contrato REST (docs/API.md), executada nos dois armazenamentos:
 * contrato-local.test.mjs (arquivos JSON) e contrato-supabase.test.mjs (Supabase simulado).
 * A futura versão PHP deve passar nestes mesmos cenários.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { cookieExpirado, cookieSessao } from '../../server/auth/sessao.mjs';
import { cliente, enviarArquivo, subirServidor } from './servidor.mjs';

export function suiteContrato(store) {
describe(`contrato REST (${store})`, () => {

let srv;
let dev;
let planejamento;
let viewer;
let anonimo;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

before(async () => {
  srv = await subirServidor({ store });
  dev = cliente(srv.base, srv.fetchExterno);
  planejamento = cliente(srv.base, srv.fetchExterno);
  viewer = cliente(srv.base, srv.fetchExterno);
  anonimo = cliente(srv.base, srv.fetchExterno);
});
after(() => srv.fechar());

test('primeiro acesso cria o Dev e depois fica bloqueado', async () => {
  let r = await anonimo('GET', '/api/auth/sessao');
  assert.deepEqual(r.dados, { usuario: null, precisaConfigurar: true, convite: store === 'supabase', microsoft: false });

  r = await anonimo('POST', '/api/auth/configurar', { nome: 'Fora', email: 'fora@gmail.com', senha: 'senha-forte-1' });
  assert.equal(r.status, 400, 'só e-mails do DOMINIO_EMAIL');
  assert.match(r.dados.erro, /@unita\.com\.br/);

  r = await dev('POST', '/api/auth/configurar', { nome: 'Lucas', email: 'Lucas@Unita.com.br', senha: 'senha-forte-1' });
  assert.equal(r.status, 201);
  assert.equal(r.dados.usuario.papel, 'dev');
  assert.equal(r.dados.usuario.email, 'lucas@unita.com.br');
  assert.equal(r.dados.usuario.senhaHash, undefined, 'hash nunca sai na API');

  r = await anonimo('POST', '/api/auth/configurar', { nome: 'Outro', email: 'outro@unita.com.br', senha: 'senha-forte-1' });
  assert.equal(r.status, 409);
  if (store === 'supabase') {
    assert.equal(srv.supabase.usuarios.size, 1, 'usuário criado no Supabase Auth');
    assert.equal(srv.supabase.tabelas.get('perfis')?.[0]?.papel, 'dev', 'papel na tabela perfis');
  }
});

/**
 * Local: o Dev define a senha inicial. Supabase: o Dev só convida e a pessoa cria a senha pelo link do e-mail
 * (o simulador guarda o token que o link levaria).
 */
async function cadastrar(nome, email, papel, senha, extra = {}) {
  if (store === 'local') return dev('POST', '/api/usuarios', { nome, email, papel, senha, ...extra });
  const r = await dev('POST', '/api/usuarios', { nome, email, papel, ...extra });
  if (r.status !== 201) return r;
  const convite = srv.supabase.emails.at(-1);
  assert.deepEqual([convite.tipo, convite.email], ['invite', email]);
  assert.match(convite.endereco, /^http:\/\/127\.0\.0\.1:\d+\/$/, 'link volta para o próprio app');
  const definida = await cliente(srv.base, srv.fetchExterno)('POST', '/api/auth/definir-senha', { token: convite.token, senha });
  assert.equal(definida.status, 200, JSON.stringify(definida.dados));
  assert.equal(definida.dados.usuario.papel, papel);
  return r;
}

test('dev cria usuários de Planejamento e Viewer; login e erros', async () => {
  for (const [email, papel] of [['plan@unita.com.br', 'planejamento'], ['ver@unita.com.br', 'viewer']]) {
    const r = await cadastrar(papel, email, papel, 'senha-forte-2');
    assert.equal(r.status, 201, JSON.stringify(r.dados));
  }
  assert.equal((await dev('POST', '/api/usuarios', { nome: 'x', email: 'ver@unita.com.br', papel: 'viewer', senha: 'senha-forte-2' })).status, 409);
  assert.equal((await dev('POST', '/api/usuarios', { nome: 'x', email: 'z@unita.com.br', papel: 'chefe', senha: 'senha-forte-2' })).status, 400);
  assert.equal((await dev('POST', '/api/usuarios', { nome: 'x', email: 'z@gmail.com', papel: 'viewer', senha: 'senha-forte-2' })).status, 400, 'fora do domínio');
  if (store === 'local') assert.equal((await dev('POST', '/api/usuarios', { nome: 'x', email: 'z@unita.com.br', papel: 'viewer', senha: 'curta' })).status, 400);

  assert.equal((await viewer('POST', '/api/auth/login', { email: 'ver@unita.com.br', senha: 'errada-123' })).status, 401);
  assert.equal((await viewer('POST', '/api/auth/login', { email: 'ver@unita.com.br', senha: 'senha-forte-2' })).status, 200);
  assert.equal((await planejamento('POST', '/api/auth/login', { email: 'plan@unita.com.br', senha: 'senha-forte-2' })).status, 200);
});

test('e-mail de acesso: reenvio, esqueci minha senha e link inválido', async () => {
  const usuarios = (await dev('GET', '/api/usuarios')).dados;
  const ver = usuarios.find((u) => u.email === 'ver@unita.com.br');
  if (store === 'local') {
    assert.equal((await dev('POST', `/api/usuarios/${ver.id}/acesso`)).status, 400, 'sem e-mail no modo local');
    assert.equal((await anonimo('POST', '/api/auth/recuperar', { email: ver.email })).status, 400);
    return;
  }
  const emails = srv.supabase.emails;
  assert.equal((await viewer('POST', `/api/usuarios/${ver.id}/acesso`)).status, 403, 'só o Dev reenvia');
  assert.equal((await dev('POST', `/api/usuarios/${ver.id}/acesso`)).status, 200);
  assert.equal(emails.at(-1).tipo, 'recovery', 'quem já confirmou recebe o link de nova senha');

  const antes = emails.length;
  assert.equal((await anonimo('POST', '/api/auth/recuperar', { email: 'ninguem@unita.com.br' })).status, 200, 'não revela se existe');
  assert.equal(emails.length, antes);
  assert.equal((await anonimo('POST', '/api/auth/recuperar', { email: 'VER@unita.com.br' })).status, 200);
  const link = emails.at(-1);
  assert.deepEqual([link.tipo, link.email], ['recovery', 'ver@unita.com.br']);

  assert.equal((await anonimo('POST', '/api/auth/definir-senha', { token: 'falso', senha: 'senha-nova-123' })).status, 400);
  assert.equal((await anonimo('POST', '/api/auth/definir-senha', { token: link.token, senha: 'curta' })).status, 400);
  const nova = cliente(srv.base, srv.fetchExterno);
  assert.equal((await nova('POST', '/api/auth/definir-senha', { token: link.token, senha: 'senha-forte-2' })).status, 200);
  assert.equal((await nova('GET', '/api/auth/sessao')).dados.usuario.email, 'ver@unita.com.br', 'já entra');
});

test('cookie de sessão: SameSite=Lax em http (local); em HTTPS, SameSite=None; Secure; Partitioned (iframe do portal)', async () => {
  const r = await cliente(srv.base, srv.fetchExterno)('POST', '/api/auth/login', { email: 'ver@unita.com.br', senha: 'senha-forte-2' });
  const cookie = r.res.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.doesNotMatch(cookie, /Secure/);
  assert.equal(cookieSessao('x', { seguro: true }), 'sessao=x; Path=/; HttpOnly; SameSite=None; Secure; Partitioned; Max-Age=43200');
  assert.equal(cookieExpirado({ seguro: true }), 'sessao=; Path=/; HttpOnly; SameSite=None; Secure; Partitioned; Max-Age=0');
});

test('sem login, nada de dados', async () => {
  assert.equal((await anonimo('GET', '/api/dados/resumo')).status, 401);
  assert.equal((await anonimo('GET', '/api/midias')).status, 401);
});

test('escrita sem o cabeçalho do app é recusada (CSRF)', async () => {
  const r = await viewer('POST', '/api/auth/logout', null, { 'x-requested-with': '' });
  assert.equal(r.status, 403);
});

test('dados: resumo com as 3 abas, cadastro e INCC; físico por obra', async () => {
  const r = await viewer('GET', '/api/dados/resumo', null, { 'accept-encoding': 'gzip' });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.dados.abas).sort(), ['BD_Econômico', 'BD_Infos Gerais', 'BD_Orc']);
  assert.ok(r.dados.abas['BD_Infos Gerais'].linhas.length > 60);
  assert.ok(r.dados.incc.length > 300, 'histórico do INCC-DI desde 1994');
  assert.equal(r.dados.fonte, 'Dados de exemplo (fictícios)');

  const f = await viewer('GET', `/api/dados/fisico?obra=${encodeURIComponent('residencial ALPHA')}`);
  assert.equal(f.status, 200);
  assert.equal(f.dados.linhas.length, 24 * 4, '4 itens × 24 meses, filtro ignora caixa');
});

test('permissões: viewer só lê; planejamento edita conteúdo e usuários; só dev administra', async () => {
  assert.equal((await viewer('POST', '/api/dados/atualizar')).status, 403);
  assert.equal((await viewer('PUT', '/api/obras/cadastro', { obra: 'X' })).status, 403);
  assert.equal((await viewer('GET', '/api/usuarios')).status, 403);
  assert.equal((await planejamento('GET', '/api/usuarios')).status, 200, 'v41.3: Planejamento gerencia usuários (menos Dev)');
  const atualizado = await planejamento('POST', '/api/dados/atualizar');
  assert.equal(atualizado.status, 200);
  assert.ok(atualizado.dados.abas['BD_Infos Gerais'].linhas.length, 'devolve o resumo já relido');
  assert.ok(atualizado.dados.atualizadoEm);
  assert.equal((await dev('GET', '/api/usuarios')).status, 200);
});

test('layout do Resumo Geral: só o dev salva, sem sobreposição, e vale para todos no resumo', async () => {
  assert.equal((await viewer('GET', '/api/dados/resumo')).dados.layoutResumoGeral, null, 'sem layout salvo = padrão do app');
  const layout = {
    cef: { x: 1, y: 1, w: 6, h: 11 }, economica: { x: 1, y: 12, w: 6, h: 13 }, curva: { x: 7, y: 1, w: 18, h: 8 },
    barras: { x: 7, y: 9, w: 18, h: 5 }, assertividade: { x: 7, y: 14, w: 18, h: 5 }, custos: { x: 7, y: 19, w: 7, h: 6 },
    incc: { x: 14, y: 19, w: 4, h: 6 }, nhnu: { x: 18, y: 19, w: 3, h: 6 }, andamento: { x: 21, y: 19, w: 4, h: 6 },
  };
  assert.equal((await viewer('PUT', '/api/layouts/resumo-geral', { layout })).status, 403);
  assert.equal((await planejamento('PUT', '/api/layouts/resumo-geral', { layout })).status, 403);
  const sobreposto = await dev('PUT', '/api/layouts/resumo-geral', { layout: { ...layout, andamento: layout.incc } });
  assert.equal(sobreposto.status, 400);
  assert.match(sobreposto.dados.erro, /INCC e Andamento geral/);
  const salvo = await dev('PUT', '/api/layouts/resumo-geral', { layout });
  assert.equal(salvo.status, 200);
  assert.deepEqual(salvo.dados.layout, layout);
  assert.deepEqual((await viewer('GET', '/api/dados/resumo')).dados.layoutResumoGeral, layout, 'todos recebem o layout do dev');
});

test('escala da fonte por quadro (v31): só o dev salva, valores limitados, e todos recebem no resumo', async () => {
  assert.deepEqual((await viewer('GET', '/api/dados/resumo')).dados.escalasResumoGeral, {}, 'sem escala salva = 100%');
  const escalas = { curva: 1.24, cef: 9, barras: 1, inexistente: 1.2, incc: 'x' };
  assert.equal((await viewer('PUT', '/api/layouts/escalas-fonte', { escalas })).status, 403);
  assert.equal((await planejamento('PUT', '/api/layouts/escalas-fonte', { escalas })).status, 403);
  assert.equal((await dev('PUT', '/api/layouts/escalas-fonte', { escalas: [1] })).status, 400);
  const salvo = await dev('PUT', '/api/layouts/escalas-fonte', { escalas });
  assert.equal(salvo.status, 200);
  assert.deepEqual(salvo.dados.escalas, { cef: 1.6, curva: 1.2 }, 'só quadros conhecidos, entre 60% e 160%, sem os de 100%');
  assert.deepEqual((await viewer('GET', '/api/dados/resumo')).dados.escalasResumoGeral, { cef: 1.6, curva: 1.2 });
});

test('ordem das abas (v28): só o dev salva e vale para todos no resumo', async () => {
  assert.equal((await viewer('GET', '/api/dados/resumo')).dados.ordemAbas, null, 'sem ordem salva = ordem do app');
  const ordem = ['resumo-economico', 'inicio', 'resumo-geral', 'resumo-fisico'];
  assert.equal((await viewer('PUT', '/api/layouts/abas', { ordem })).status, 403);
  assert.equal((await planejamento('PUT', '/api/layouts/abas', { ordem })).status, 403);
  assert.equal((await dev('PUT', '/api/layouts/abas', { ordem: 'inicio' })).status, 400);
  const salvo = await dev('PUT', '/api/layouts/abas', { ordem: [...ordem, 'inicio', 7] });
  assert.equal(salvo.status, 200);
  assert.deepEqual(salvo.dados.ordem, ordem, 'sem repetição nem valores inválidos');
  assert.deepEqual((await viewer('GET', '/api/dados/resumo')).dados.ordemAbas, ordem, 'todos recebem a ordem do dev');
});

test('nomes das colunas (v29): só o dev salva, só chaves conhecidas, e todos recebem no resumo', async () => {
  assert.deepEqual((await viewer('GET', '/api/dados/resumo')).dados.nomesColunas, {}, 'sem nomes = originais');
  const nomes = { 'economico.coluna.custoLancado': '  Custo   incorrido ', 'fisico.grupo.pesos': 'Pesos (%)', 'economico.coluna.inexistente': 'x', 'fisico.coluna.iec': 'IEC' };
  assert.equal((await viewer('PUT', '/api/layouts/nomes-colunas', { nomes })).status, 403);
  assert.equal((await planejamento('PUT', '/api/layouts/nomes-colunas', { nomes })).status, 403);
  assert.equal((await dev('PUT', '/api/layouts/nomes-colunas', { nomes: [] })).status, 400);
  const salvo = await dev('PUT', '/api/layouts/nomes-colunas', { nomes });
  assert.equal(salvo.status, 200);
  const esperado = { 'economico.coluna.custoLancado': 'Custo incorrido', 'fisico.grupo.pesos': 'Pesos (%)' };
  assert.deepEqual(salvo.dados.nomes, esperado, 'sem chave desconhecida nem nome igual ao original');
  assert.deepEqual((await viewer('GET', '/api/dados/resumo')).dados.nomesColunas, esperado);
  await dev('PUT', '/api/layouts/nomes-colunas', { nomes: {} });
});

test('colunas ocultas no Cliente (v34): só o dev define; chaves desconhecidas saem', async () => {
  assert.deepEqual((await viewer('GET', '/api/dados/resumo')).dados.colunasOcultas, [], 'sem nada oculto');
  const ocultas = ['economico.iec', 'fisico.pesoAtraso', 'fisico.inexistente'];
  assert.equal((await viewer('PUT', '/api/layouts/colunas-ocultas', { ocultas })).status, 403);
  assert.equal((await planejamento('PUT', '/api/layouts/colunas-ocultas', { ocultas })).status, 403);
  assert.equal((await dev('PUT', '/api/layouts/colunas-ocultas', { ocultas: {} })).status, 400);
  const salvo = await dev('PUT', '/api/layouts/colunas-ocultas', { ocultas });
  assert.equal(salvo.status, 200);
  assert.deepEqual(salvo.dados.ocultas, ['fisico.pesoAtraso', 'economico.iec']);
  assert.deepEqual((await viewer('GET', '/api/dados/resumo')).dados.colunasOcultas, ['fisico.pesoAtraso', 'economico.iec']);
  await dev('PUT', '/api/layouts/colunas-ocultas', { ocultas: [] });
});

test('comentários por tela (v29): equipe interna lê, só o dev escreve e apaga, por obra e mês', async () => {
  const q = 'obra=Residencial%20Alpha&mes=2026-03';
  assert.equal((await viewer('GET', `/api/comentarios-telas?${q}`)).status, 403, 'Viewer não vê');
  assert.deepEqual((await planejamento('GET', `/api/comentarios-telas?${q}`)).dados.comentarios, []);
  assert.equal((await dev('GET', '/api/comentarios-telas?obra=Residencial%20Alpha&mes=2026-3')).status, 400);
  const novo = { obra: 'Residencial Alpha', mes: '2026-03', tela: 'resumo-geral', visao: 'cliente', texto: '  Revisar curva  ' };
  assert.equal((await planejamento('POST', '/api/comentarios-telas', novo)).status, 403, 'Planejamento só lê');
  assert.equal((await dev('POST', '/api/comentarios-telas', { ...novo, texto: '   ' })).status, 400);
  const criado = await dev('POST', '/api/comentarios-telas', novo);
  assert.equal(criado.status, 201);
  assert.equal(criado.dados.texto, 'Revisar curva');
  assert.equal(criado.dados.tela, 'resumo-geral');
  assert.equal(criado.dados.visao, 'cliente');
  const lidos = (await planejamento('GET', `/api/comentarios-telas?${q}`)).dados.comentarios;
  assert.deepEqual(lidos.map((c) => c.id), [criado.dados.id]);
  assert.deepEqual((await dev('GET', '/api/comentarios-telas?obra=Residencial%20Alpha&mes=2026-04')).dados.comentarios, [], 'outro mês: vazio');
  assert.equal((await planejamento('DELETE', `/api/comentarios-telas/${criado.dados.id}?${q}`)).status, 403);
  assert.equal((await dev('DELETE', `/api/comentarios-telas/${criado.dados.id}?${q}`)).status, 200);
  assert.equal((await dev('DELETE', `/api/comentarios-telas/${criado.dados.id}?${q}`)).status, 404);
  assert.deepEqual((await dev('GET', `/api/comentarios-telas?${q}`)).dados.comentarios, []);
});

test('cadastro de obra: salvar, atualizar pela chave e importar planilha', async () => {
  let r = await planejamento('PUT', '/api/obras/cadastro', { obra: 'Residencial Alpha', numeroUH: '200', areaEquivalente: '10.000,5', inicioObra: '15/01/2025' });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(r.dados.numeroUH, 200);
  assert.equal(r.dados.areaEquivalente, 10000.5);
  assert.equal(r.dados.inicioObra, '2025-01-15');

  r = await planejamento('POST', '/api/obras/cadastro/importar', { linhas: [{ Obras: 'residencial alpha', "Nº UH's": 210 }, { Obras: 'Edifício Beta', 'INCC (Orç. Base)': 1000 }] });
  assert.equal(r.dados.importados, 2);
  const lista = (await viewer('GET', '/api/obras/cadastro')).dados;
  assert.equal(lista.length, 2, 'Alpha atualizada, não duplicada');
  if (store === 'supabase') assert.equal(srv.supabase.tabelas.get('cadastro_obras').length, 2, 'cadastro gravado no Supabase');
  assert.equal(lista.find((c) => c.chave === 'residencial alpha').numeroUH, 210);

  assert.equal((await planejamento('PUT', '/api/obras/cadastro', { numeroUH: 1 })).status, 400);
});

test('mídias: upload da imagem, cadastro por obra/mês, filtro, exclusão', async () => {
  assert.equal((await viewer('POST', '/api/arquivos', PNG, { 'content-type': 'image/png' })).status, 403);
  assert.equal((await planejamento('POST', '/api/arquivos', PNG, { 'content-type': 'application/x-msdownload' })).status, 415);

  const up = await planejamento('POST', '/api/arquivos', PNG, { 'content-type': 'image/png', 'x-nome-arquivo': encodeURIComponent('TxC torre A.png') });
  assert.equal(up.status, 201);
  assert.equal(up.dados.nome, 'TxC torre A.png');

  const baixado = await viewer('GET', `/api/arquivos/${up.dados.id}`);
  assert.equal(baixado.status, 200);
  assert.deepEqual(new Uint8Array(baixado.dados), PNG);

  assert.equal((await planejamento('POST', '/api/midias', { tipo: 'txc', obra: 'Residencial Alpha', mes: '2026-13', arquivoId: up.dados.id })).status, 400);
  const m = await planejamento('POST', '/api/midias', { tipo: 'txc', obra: 'Residencial Alpha', mes: '2026-03', grupo: 'Torre A', arquivoId: up.dados.id });
  assert.equal(m.status, 201);
  assert.equal(m.dados.destino, 'ambas', 'sem destino = Obra e Cliente');
  assert.equal(m.dados.visivelCliente, true);

  // Destino: só Cliente; o PUT parcial mantém o que não foi enviado.
  let ed = await planejamento('PUT', `/api/midias/${m.dados.id}`, { destino: 'cliente' });
  assert.equal(ed.status, 200);
  assert.deepEqual([ed.dados.destino, ed.dados.visivelCliente, ed.dados.grupo], ['cliente', true, 'Torre A']);
  ed = await planejamento('PUT', `/api/midias/${m.dados.id}`, { destino: 'obra' });
  assert.deepEqual([ed.dados.destino, ed.dados.visivelCliente], ['obra', false]);
  ed = await planejamento('PUT', `/api/midias/${m.dados.id}`, { destino: 'ambas' });
  assert.equal(ed.dados.destino, 'ambas');

  const lista = await viewer('GET', '/api/midias?tipo=txc&chaveObra=residencial%20alpha&mes=2026-03');
  assert.equal(lista.dados.length, 1);
  assert.equal((await viewer('GET', '/api/midias?tipo=foto')).dados.length, 0);

  assert.equal((await planejamento('DELETE', `/api/midias/${m.dados.id}`)).status, 200);
  assert.equal((await viewer('GET', `/api/arquivos/${up.dados.id}`)).status, 404, 'imagem apagada junto');
});

test('telas do cliente: criar com blocos, validar e remover arquivos órfãos', async () => {
  const img = await planejamento('POST', '/api/arquivos', PNG, { 'content-type': 'image/png' });
  const csv = await planejamento('POST', '/api/arquivos', new TextEncoder().encode('a;b\n1;2'), { 'content-type': 'text/csv' });
  assert.equal((await planejamento('POST', '/api/telas', { titulo: '' })).status, 400);
  assert.equal((await planejamento('POST', '/api/telas', { titulo: 'X', blocos: [{ tipo: 'imagem' }] })).status, 400);

  const t = await planejamento('POST', '/api/telas', {
    titulo: 'Cronograma de entregas', obras: ['Residencial Alpha'],
    blocos: [{ tipo: 'imagem', arquivoId: img.dados.id }, { tipo: 'planilha', arquivoId: csv.dados.id, largura: 'metade' }, { tipo: 'texto', texto: 'Observações' }],
  });
  assert.equal(t.status, 201, JSON.stringify(t.dados));
  assert.deepEqual(t.dados.obras, ['residencial alpha']);
  assert.equal(t.dados.destino, 'cliente', 'sem destino = Somente Cliente, como antes');

  const daObra = await planejamento('POST', '/api/telas', { titulo: 'Equipe da obra', destino: 'obra', blocos: [{ tipo: 'texto', texto: 'Interno' }] });
  assert.equal(daObra.status, 201);
  assert.equal(daObra.dados.destino, 'obra');
  const editada = await planejamento('PUT', `/api/telas/${daObra.dados.id}`, { ...daObra.dados, destino: 'ambas' });
  assert.equal(editada.dados.destino, 'ambas');
  assert.equal((await viewer('GET', '/api/telas')).dados.find((x) => x.id === daObra.dados.id).destino, 'ambas');
  assert.equal((await planejamento('DELETE', `/api/telas/${daObra.dados.id}`)).status, 200);

  const sem = await planejamento('PUT', `/api/telas/${t.dados.id}`, { ...t.dados, blocos: t.dados.blocos.slice(1) });
  assert.equal(sem.status, 200);
  assert.equal((await viewer('GET', `/api/arquivos/${img.dados.id}`)).status, 404, 'imagem retirada da tela foi apagada');

  assert.equal((await planejamento('DELETE', `/api/telas/${t.dados.id}`)).status, 200);
  assert.equal((await viewer('GET', `/api/arquivos/${csv.dados.id}`)).status, 404);
});

test('envio em dois passos: pede o modo, envia e lê de volta', async () => {
  assert.equal((await viewer('POST', '/api/arquivos/envio', { nome: 'x.png', tipo: 'image/png', tamanho: 10 })).status, 403);
  assert.equal((await planejamento('POST', '/api/arquivos/envio', { nome: 'x.exe', tipo: 'application/x-msdownload', tamanho: 10 })).status, 415);
  assert.equal((await planejamento('POST', '/api/arquivos/envio', { nome: 'x.png', tipo: 'image/png', tamanho: 999_999_999 })).status, 413);
  const preparo = await planejamento('POST', '/api/arquivos/envio', { nome: 'foto.png', tipo: 'image/png', tamanho: PNG.length });
  assert.equal(preparo.dados.envio.modo, store === 'supabase' ? 'direto' : 'servidor');
  const enviado = await enviarArquivo(planejamento, srv.fetchExterno, PNG, 'image/png', 'Fachada março.png');
  assert.equal(enviado.status, 201);
  const lido = await viewer('GET', `/api/arquivos/${enviado.dados.id}`);
  assert.equal(lido.status, 200);
  assert.deepEqual(new Uint8Array(lido.dados), PNG);
  assert.equal((await planejamento('DELETE', `/api/arquivos/${enviado.dados.id}`)).status, 200);
  assert.equal((await viewer('GET', `/api/arquivos/${enviado.dados.id}`)).status, 404);
  if (store === 'supabase') {
    assert.ok(srv.supabase.chamadas.some((c) => c.startsWith('PUT /storage/v1/object/upload/sign/apresentacao/anexos/')), 'navegador enviou direto ao Storage');
    assert.equal([...srv.supabase.objetos.keys()].filter((k) => k.includes(enviado.dados.id)).length, 0, 'arquivo removido do Storage');
  }
});

/**
 * v26 — Viewer restrito por obra e por apresentação: o servidor só entrega as obras liberadas (planilhas,
 * cadastro, físico, mídias, telas e arquivos) e, para quem tem só o Cliente, sem as colunas "- Obra".
 */
test('acesso por obra e apresentação: viewer restrito só recebe o que foi liberado', async () => {
  const PREVISTO_OBRA = 'Previsto Original Acumulado - Obra';
  const PREVISTO_CLIENTE = 'Previsto Original Acumulado - Cliente';
  const restrito = cliente(srv.base, srv.fetchExterno);
  assert.equal((await dev('POST', '/api/usuarios', { nome: 'x', email: 'x1@unita.com.br', papel: 'viewer', senha: 'senha-forte-2', apresentacoes: 'tudo' })).status, 400);
  assert.equal((await dev('POST', '/api/usuarios', { nome: 'x', email: 'x2@unita.com.br', papel: 'viewer', senha: 'senha-forte-2', obras: 'Residencial Alpha' })).status, 400);
  const criado = await cadastrar('Restrito', 'restrito@unita.com.br', 'viewer', 'senha-forte-5', { obras: ['Residencial Alpha'], apresentacoes: 'cliente' });
  assert.equal(criado.status, 201, JSON.stringify(criado.dados));
  assert.deepEqual([criado.dados.obras, criado.dados.apresentacoes], [['residencial alpha'], 'cliente'], 'obras gravadas pela chave');
  assert.equal((await restrito('POST', '/api/auth/login', { email: 'restrito@unita.com.br', senha: 'senha-forte-5' })).status, 200);
  assert.equal((await restrito('GET', '/api/auth/sessao')).dados.usuario.apresentacoes, 'cliente', 'o front sabe o que mostrar');

  // Planilhas: só as linhas da Alpha e, só com o Cliente, sem as colunas "- Obra".
  let r = await restrito('GET', '/api/dados/resumo');
  const infos = r.dados.abas['BD_Infos Gerais'];
  const iNome = infos.colunas.indexOf('Nome da Obra');
  assert.ok(infos.linhas.length > 0);
  assert.deepEqual([...new Set(infos.linhas.map((l) => l[iNome]))], ['Residencial Alpha']);
  assert.ok(!infos.colunas.includes(PREVISTO_OBRA), 'colunas internas não saem');
  assert.ok(infos.colunas.includes(PREVISTO_CLIENTE));
  for (const aba of ['BD_Orc', 'BD_Econômico']) {
    const m = r.dados.abas[aba];
    const i = m.colunas.indexOf('Nome da Obra');
    assert.deepEqual([...new Set(m.linhas.map((l) => l[i]))], ['Residencial Alpha'], aba);
  }
  assert.deepEqual(r.dados.cadastro.map((c) => c.chave), ['residencial alpha'], 'cadastro só da obra liberada');
  assert.deepEqual((await restrito('GET', '/api/obras/cadastro')).dados.map((c) => c.chave), ['residencial alpha']);
  assert.equal((await restrito('GET', `/api/dados/fisico?obra=${encodeURIComponent('Edifício Beta')}`)).status, 403);
  r = await restrito('GET', `/api/dados/fisico?obra=${encodeURIComponent('Residencial Alpha')}`);
  assert.equal(r.status, 200);
  assert.equal(r.dados.linhas.length, 24 * 4);
  assert.ok(!r.dados.colunas.includes('Comentários - Obra'));

  // Mídias, telas e arquivos: obra liberada e destino na apresentação liberada.
  const arquivo = async () => (await planejamento('POST', '/api/arquivos', PNG, { 'content-type': 'image/png' })).dados.id;
  const midia = async (obra, destino) => (await planejamento('POST', '/api/midias', { tipo: 'foto', obra, mes: '2026-03', arquivoId: await arquivo(), destino })).dados;
  const alphaCliente = await midia('Residencial Alpha', 'ambas');
  const alphaObra = await midia('Residencial Alpha', 'obra');
  const beta = await midia('Edifício Beta', 'ambas');
  assert.deepEqual((await restrito('GET', '/api/midias?tipo=foto')).dados.map((m) => m.id), [alphaCliente.id]);
  assert.equal((await viewer('GET', '/api/midias?tipo=foto')).dados.length, 3, 'viewer sem restrição vê tudo');
  assert.equal((await restrito('GET', `/api/arquivos/${alphaCliente.arquivoId}`)).status, 200);
  assert.equal((await restrito('GET', `/api/arquivos/${beta.arquivoId}`)).status, 404, 'imagem de obra não liberada');
  assert.equal((await restrito('GET', `/api/arquivos/${alphaObra.arquivoId}`)).status, 404, 'imagem só da Obra');

  const tela = async (titulo, destino, obras) => (await planejamento('POST', '/api/telas', { titulo, destino, obras, blocos: [{ tipo: 'texto', texto: titulo }] })).dados;
  const telas = [await tela('Geral cliente', 'cliente', []), await tela('Alpha e Beta', 'ambas', ['Residencial Alpha', 'Edifício Beta']), await tela('Só Beta', 'ambas', ['Edifício Beta']), await tela('Interna', 'obra', [])];
  r = await restrito('GET', '/api/telas');
  assert.deepEqual(r.dados.map((t) => t.titulo).sort(), ['Alpha e Beta', 'Geral cliente']);
  assert.deepEqual(r.dados.find((t) => t.titulo === 'Alpha e Beta').obras, ['residencial alpha'], 'sem o nome das obras não liberadas');

  // Só a Obra e todas as obras: recebe as duas variantes de coluna (o Painel de obras usa as "- Cliente").
  const id = criado.dados.id;
  assert.equal((await dev('PUT', `/api/usuarios/${id}`, { apresentacoes: 'x' })).status, 400);
  r = await dev('PUT', `/api/usuarios/${id}`, { obras: null, apresentacoes: 'obra' });
  assert.deepEqual([r.dados.obras, r.dados.apresentacoes], [null, 'obra']);
  r = await restrito('GET', '/api/dados/resumo');
  assert.equal(new Set(r.dados.abas['BD_Infos Gerais'].linhas.map((l) => l[iNome])).size, 3, 'vale na hora, sem novo login');
  assert.ok(r.dados.abas['BD_Infos Gerais'].colunas.includes(PREVISTO_OBRA));
  assert.ok(r.dados.abas['BD_Infos Gerais'].colunas.includes(PREVISTO_CLIENTE));
  assert.deepEqual((await restrito('GET', '/api/telas')).dados.map((t) => t.titulo).sort(), ['Alpha e Beta', 'Interna', 'Só Beta']);

  // Lista vazia = nenhuma obra.
  await dev('PUT', `/api/usuarios/${id}`, { obras: [] });
  r = await restrito('GET', '/api/dados/resumo');
  assert.equal(r.dados.abas['BD_Infos Gerais'].linhas.length, 0);
  assert.equal(r.dados.cadastro.length, 0);

  // Só o Viewer é restrito: Planejamento com obras gravadas continua vendo tudo.
  const plan = (await dev('GET', '/api/usuarios')).dados.find((u) => u.papel === 'planejamento');
  await dev('PUT', `/api/usuarios/${plan.id}`, { obras: [], apresentacoes: 'cliente' });
  r = await planejamento('GET', '/api/dados/resumo');
  assert.equal(new Set(r.dados.abas['BD_Infos Gerais'].linhas.map((l) => l[iNome])).size, 3);
  await dev('PUT', `/api/usuarios/${plan.id}`, { obras: null, apresentacoes: 'ambas' });

  for (const m of [alphaCliente, alphaObra, beta]) await planejamento('DELETE', `/api/midias/${m.id}`);
  for (const t of telas) await planejamento('DELETE', `/api/telas/${t.id}`);
});

/**
 * v41.2 — Papel Obra (equipe de obra): só a apresentação Obra das obras vinculadas e as fotos dessas obras
 * (cadastra, edita e exclui qualquer foto delas). O servidor bloqueia o resto, não só o front.
 */
test('papel Obra: só as obras vinculadas e só as fotos delas', async () => {
  const equipe = cliente(srv.base, srv.fetchExterno);
  const criado = await cadastrar('Equipe Alpha', 'equipe@unita.com.br', 'obra', 'senha-forte-7', { obras: ['Residencial Alpha'] });
  assert.equal(criado.status, 201, JSON.stringify(criado.dados));
  assert.equal((await equipe('POST', '/api/auth/login', { email: 'equipe@unita.com.br', senha: 'senha-forte-7' })).status, 200);
  assert.equal((await equipe('GET', '/api/auth/sessao')).dados.usuario.papel, 'obra');

  // Dados: só a Alpha (com as colunas "- Obra", que a apresentação Obra usa).
  let r = await equipe('GET', '/api/dados/resumo');
  const infos = r.dados.abas['BD_Infos Gerais'];
  const iNome = infos.colunas.indexOf('Nome da Obra');
  assert.deepEqual([...new Set(infos.linhas.map((l) => l[iNome]))], ['Residencial Alpha']);
  assert.ok(infos.colunas.includes('Previsto Original Acumulado - Obra'));

  // Fotos: cadastra só nas obras dele; TxC não.
  const arquivo = async (quem = equipe) => (await quem('POST', '/api/arquivos', PNG, { 'content-type': 'image/png' })).dados.id;
  const foto = (obra, arquivoId) => ({ tipo: 'foto', obra, mes: '2026-03', grupo: 'Fachada', arquivoId });
  r = await equipe('POST', '/api/midias', { ...foto('Residencial Alpha', await arquivo()), destino: 'obra' });
  assert.deepEqual([r.status, r.dados.destino], [201, 'ambas'], 'v42: foto da equipe vai para Obra e Cliente');
  const minha = r.dados;
  assert.equal((await equipe('POST', '/api/midias', foto('Edifício Beta', await arquivo()))).status, 403, 'obra não vinculada');
  assert.equal((await equipe('POST', '/api/midias', { ...foto('Residencial Alpha', await arquivo()), tipo: 'txc' })).status, 403, 'TxC não');

  // Qualquer foto das obras dele (inclusive as do Planejamento): edita legenda e exclui; das outras obras, não.
  const doPlan = (await planejamento('POST', '/api/midias', foto('Residencial Alpha', await arquivo(planejamento)))).dados;
  const beta = (await planejamento('POST', '/api/midias', foto('Edifício Beta', await arquivo(planejamento)))).dados;
  r = await equipe('PUT', `/api/midias/${doPlan.id}`, { comentario: 'Concretagem da laje' });
  assert.deepEqual([r.status, r.dados.comentario], [200, 'Concretagem da laje']);
  assert.equal((await equipe('PUT', `/api/midias/${doPlan.id}`, { obra: 'Edifício Beta' })).status, 403, 'não leva para obra não vinculada');
  assert.equal((await equipe('PUT', `/api/midias/${doPlan.id}`, { tipo: 'txc' })).status, 403, 'não vira TxC');
  assert.equal((await equipe('PUT', `/api/midias/${beta.id}`, { comentario: 'x' })).status, 403);
  assert.equal((await equipe('DELETE', `/api/midias/${beta.id}`)).status, 403);
  assert.equal((await equipe('DELETE', `/api/arquivos/${beta.arquivoId}`)).status, 403, 'arquivo de outro usuário');
  assert.equal((await equipe('GET', `/api/arquivos/${beta.arquivoId}`)).status, 404);
  assert.deepEqual((await equipe('GET', '/api/midias?tipo=foto')).dados.map((m) => m.id).sort(), [minha.id, doPlan.id].sort());
  assert.equal((await equipe('DELETE', `/api/midias/${doPlan.id}`)).status, 200);
  assert.equal((await equipe('DELETE', `/api/midias/${minha.id}`)).status, 200);

  // Nada além das fotos: telas, cadastro, dados, INCC, comentários, usuários e Segurança (escrita).
  for (const [metodo, caminho, corpo] of [
    ['POST', '/api/telas', { titulo: 'x', blocos: [] }], ['PUT', '/api/obras/cadastro', { obra: 'Residencial Alpha' }],
    ['POST', '/api/dados/atualizar', {}], ['PUT', '/api/incc/2026-09', { indice: 1 }],
    ['GET', '/api/comentarios-telas'], ['GET', '/api/usuarios'], ['POST', '/api/seguranca/acidentes', {}],
  ]) assert.equal((await equipe(metodo, caminho, corpo)).status, 403, `${metodo} ${caminho}`);
  assert.equal((await viewer('POST', '/api/midias', foto('Residencial Alpha', 'x'))).status, 403, 'viewer segue sem editar');

  // Sem obras vinculadas: não vê nenhuma (nunca todas).
  r = await dev('PUT', `/api/usuarios/${criado.dados.id}`, { obras: null });
  assert.equal(r.dados.obras, null);
  assert.equal((await equipe('GET', '/api/dados/resumo')).dados.abas['BD_Infos Gerais'].linhas.length, 0);
  assert.equal((await equipe('POST', '/api/midias', foto('Residencial Alpha', await arquivo()))).status, 403);

  await planejamento('DELETE', `/api/midias/${beta.id}`);
});

test('INCC manual prevalece', async () => {
  const r = await planejamento('PUT', '/api/incc/2026-09', { indice: 1300.5 });
  assert.equal(r.status, 200);
  assert.deepEqual(r.dados.itens.find((i) => i.mes === '2026-09'), { mes: '2026-09', indice: 1300.5, origem: 'manual' });
  assert.equal((await planejamento('PUT', '/api/incc/setembro', { indice: 1 })).status, 400);
});

/** v41.3 — O Planejamento cadastra usuários de qualquer papel menos Dev e não mexe nos usuários Dev. */
test('Planejamento gerencia usuários, menos os de papel Dev', async () => {
  const comSenha = (corpo) => (store === 'local' ? { ...corpo, senha: 'senha-forte-8' } : corpo); // Supabase: convite
  let r = await planejamento('POST', '/api/usuarios', comSenha({ nome: 'Novo Viewer', email: 'novo-viewer@unita.com.br', papel: 'viewer' }));
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  const novo = r.dados;
  r = await planejamento('POST', '/api/usuarios', comSenha({ nome: 'Equipe Plan', email: 'equipe-plan@unita.com.br', papel: 'obra', obras: ['Residencial Alpha'] }));
  assert.deepEqual([r.status, r.dados.obras], [201, ['residencial alpha']], 'vincula as obras do papel Obra');
  const equipe = r.dados;
  assert.equal((await planejamento('POST', '/api/usuarios', comSenha({ nome: 'X', email: 'x-dev@unita.com.br', papel: 'dev' }))).status, 403, 'não cria Dev');

  const lista = (await planejamento('GET', '/api/usuarios')).dados;
  const umDev = lista.find((u) => u.papel === 'dev');
  const eu = lista.find((u) => u.email === 'plan@unita.com.br');
  assert.equal((await planejamento('PUT', `/api/usuarios/${novo.id}`, { papel: 'planejamento' })).dados.papel, 'planejamento');
  assert.equal((await planejamento('PUT', `/api/usuarios/${novo.id}`, { papel: 'dev' })).status, 403, 'não promove a Dev');
  assert.equal((await planejamento('PUT', `/api/usuarios/${umDev.id}`, { nome: 'Outro nome' })).status, 403, 'não edita Dev');
  assert.equal((await planejamento('PUT', `/api/usuarios/${umDev.id}`, { ativo: false })).status, 403, 'não desativa Dev');
  assert.equal((await planejamento('POST', `/api/usuarios/${umDev.id}/acesso`)).status, 403);
  assert.equal((await planejamento('DELETE', `/api/usuarios/${umDev.id}`)).status, 403, 'não exclui Dev');
  assert.equal((await planejamento('PUT', `/api/usuarios/${eu.id}`, { papel: 'viewer' })).status, 400, 'não muda o próprio papel');
  assert.equal((await planejamento('PUT', '/api/usuarios/nao-existe', { nome: 'x' })).status, 404);
  assert.equal((await viewer('GET', '/api/usuarios')).status, 403, 'Viewer segue sem acesso');
  assert.equal((await planejamento('PUT', '/api/layouts/abas', { ordem: [] })).status, 403, 'layout continua só do Dev');

  for (const u of [novo, equipe]) assert.equal((await planejamento('DELETE', `/api/usuarios/${u.id}`)).status, 200);
});

/**
 * v42 — Coordenador/Gerente: Obra e Cliente das obras vinculadas, fotos delas e usuários de papel Obra só dessas obras.
 * Usuário Obra compartilhado com outro responsável: cada um mexe só nas próprias obras; excluir/desativar, não.
 */
test('Coordenador/Gerente: obras vinculadas, fotos e usuários Obra só das obras dele', async () => {
  const coord = cliente(srv.base, srv.fetchExterno);
  const criado = await cadastrar('Coord Alpha', 'coord@unita.com.br', 'coordenador', 'senha-forte-9', { obras: ['Residencial Alpha'] });
  assert.deepEqual([criado.status, criado.dados.obras], [201, ['residencial alpha']], JSON.stringify(criado.dados));
  assert.equal((await coord('POST', '/api/auth/login', { email: 'coord@unita.com.br', senha: 'senha-forte-9' })).status, 200);

  // Dados: só a Alpha, com as colunas "- Obra" (vê também a apresentação Cliente).
  const infos = (await coord('GET', '/api/dados/resumo')).dados.abas['BD_Infos Gerais'];
  const iNome = infos.colunas.indexOf('Nome da Obra');
  assert.deepEqual([...new Set(infos.linhas.map((l) => l[iNome]))], ['Residencial Alpha']);
  assert.ok(infos.colunas.includes('Previsto Original Acumulado - Obra'));

  // Fotos só das obras dele.
  const arquivo = async () => (await coord('POST', '/api/arquivos', PNG, { 'content-type': 'image/png' })).dados.id;
  const foto = (obra, arquivoId) => ({ tipo: 'foto', obra, mes: '2026-03', grupo: 'Fachada', arquivoId });
  let r = await coord('POST', '/api/midias', { ...foto('Residencial Alpha', await arquivo()), destino: 'obra' });
  assert.deepEqual([r.status, r.dados.destino], [201, 'ambas'], 'foto da equipe vai para Obra e Cliente');
  assert.equal((await coord('PUT', `/api/midias/${r.dados.id}`, { destino: 'obra', comentario: 'x' })).dados.destino, 'ambas', 'não troca a apresentação');
  const doPlan = (await planejamento('PUT', `/api/midias/${r.dados.id}`, { destino: 'obra' })).dados;
  assert.equal((await coord('PUT', `/api/midias/${doPlan.id}`, { comentario: 'y', destino: 'ambas' })).dados.destino, 'obra', 'o destino do Planejamento continua');
  assert.equal((await coord('POST', '/api/midias', foto('Edifício Beta', await arquivo()))).status, 403, 'obra não vinculada');
  assert.equal((await coord('DELETE', `/api/midias/${r.dados.id}`)).status, 200);

  // Usuários: só papel Obra e só nas obras dele.
  const comSenha = (corpo) => (store === 'local' ? { ...corpo, senha: 'senha-forte-8' } : corpo); // Supabase: convite
  const equipe = (nome, email, obras) => ({ nome, email, papel: 'obra', obras });
  r = await coord('POST', '/api/usuarios', comSenha(equipe('Equipe Coord', 'equipe-coord@unita.com.br', ['Residencial Alpha'])));
  assert.deepEqual([r.status, r.dados.obras], [201, ['residencial alpha']], JSON.stringify(r.dados));
  const minha = r.dados;
  assert.equal((await coord('POST', '/api/usuarios', comSenha(equipe('X', 'x1@unita.com.br', ['Edifício Beta'])))).status, 403, 'obra de outro');
  assert.equal((await coord('POST', '/api/usuarios', comSenha(equipe('X', 'x2@unita.com.br', null)))).status, 403, 'nunca todas as obras');
  assert.equal((await coord('POST', '/api/usuarios', comSenha(equipe('X', 'x3@unita.com.br', [])))).status, 400, 'ao menos uma obra');
  assert.equal((await coord('POST', '/api/usuarios', comSenha(equipe('X', 'x4@unita.com.br')))).status, 400, 'sem obras');
  for (const papel of ['viewer', 'coordenador', 'planejamento', 'dev']) {
    assert.equal((await coord('POST', '/api/usuarios', comSenha({ nome: 'X', email: `x-${papel}@unita.com.br`, papel, obras: ['Residencial Alpha'] }))).status, 403, papel);
  }

  // Compartilhado (Alpha e Beta) e de fora (só Beta), criados pelo Planejamento.
  const compartilhado = (await planejamento('POST', '/api/usuarios', comSenha(equipe('Equipe AB', 'equipe-ab@unita.com.br', ['Residencial Alpha', 'Edifício Beta'])))).dados;
  const deFora = (await planejamento('POST', '/api/usuarios', comSenha(equipe('Equipe B', 'equipe-b@unita.com.br', ['Edifício Beta'])))).dados;
  const lista = (await coord('GET', '/api/usuarios')).dados;
  assert.deepEqual(lista.map((u) => u.email).sort(), ['equipe-ab@unita.com.br', 'equipe-coord@unita.com.br'], 'só usuários Obra com obra dele');

  assert.equal((await coord('PUT', `/api/usuarios/${deFora.id}`, { nome: 'x' })).status, 403, 'usuário de fora');
  assert.equal((await coord('DELETE', `/api/usuarios/${deFora.id}`)).status, 403);
  assert.equal((await coord('POST', `/api/usuarios/${deFora.id}/acesso`)).status, 403);
  assert.equal((await coord('PUT', `/api/usuarios/${minha.id}`, { papel: 'viewer' })).status, 403, 'não troca o papel');
  assert.equal((await coord('PUT', `/api/usuarios/${minha.id}`, { obras: ['Edifício Beta'] })).status, 403, 'não vincula obra de outro');
  assert.equal((await coord('PUT', `/api/usuarios/${criado.dados.id}`, { obras: ['Edifício Beta'] })).status, 403, 'não mexe em si mesmo');
  r = await coord('PUT', `/api/usuarios/${compartilhado.id}`, { nome: 'Equipe AB2', obras: [] });
  assert.deepEqual([r.status, r.dados.nome, r.dados.obras], [200, 'Equipe AB2', ['edificio beta']], 'retira só a obra dele');
  assert.equal((await coord('PUT', `/api/usuarios/${compartilhado.id}`, { nome: 'x' })).status, 403, 'sem obra dele, sai da lista dele');
  await planejamento('PUT', `/api/usuarios/${compartilhado.id}`, { obras: ['Residencial Alpha', 'Edifício Beta'] });
  assert.equal((await coord('PUT', `/api/usuarios/${compartilhado.id}`, { ativo: false })).status, 403, 'não desativa compartilhado');
  assert.equal((await coord('DELETE', `/api/usuarios/${compartilhado.id}`)).status, 403, 'não exclui compartilhado');
  assert.equal((await coord('PUT', `/api/usuarios/${minha.id}`, { ativo: false })).dados.ativo, false, 'desativa o que é só dele');
  assert.equal((await coord('DELETE', `/api/usuarios/${minha.id}`)).status, 200);

  // Nada de conteúdo, PDF, administração ou Segurança (escrita).
  for (const [metodo, caminho, corpo] of [
    ['POST', '/api/telas', { titulo: 'x', blocos: [] }], ['PUT', '/api/obras/cadastro', { obra: 'Residencial Alpha' }],
    ['POST', '/api/dados/atualizar', {}], ['GET', '/api/comentarios-telas'], ['POST', '/api/seguranca/acidentes', {}],
    ['PUT', '/api/layouts/abas', { ordem: [] }],
  ]) assert.equal((await coord(metodo, caminho, corpo)).status, 403, `${metodo} ${caminho}`);

  for (const u of [compartilhado, deFora, criado.dados]) assert.equal((await planejamento('DELETE', `/api/usuarios/${u.id}`)).status, 200);
});

test('primeiro acesso do cliente (v42.4): e-mail cadastrado vira o do cliente, uma vez só, com os vínculos', async () => {
  await cliente(srv.base, srv.fetchExterno)('POST', '/api/auth/login', { email: 'lucas@unita.com.br', senha: 'senha-forte-1' }); // zera o limite por IP
  const criado = await dev('POST', '/api/usuarios', {
    nome: 'Cliente Alpha', email: 'cliente.alpha@ficticio.com', papel: 'viewer', login: 'senha', obras: ['Residencial Alpha'], apresentacoes: 'cliente',
    ...(store === 'local' ? { senha: 'provisoria-123' } : {}),
  });
  assert.equal(criado.status, 201, JSON.stringify(criado.dados));
  const primeiro = (email, novoEmail, c = anonimo) => c('POST', '/api/auth/primeiro-acesso', { email, novoEmail, senha: 'senha-forte-9' });
  assert.equal((await primeiro('nao.existe@ficticio.com', 'a@b.com')).status, 400);
  assert.equal((await primeiro('plan@unita.com.br', 'a@b.com')).status, 400, 'conta Microsoft e quem já entrou não');
  assert.equal((await primeiro('cliente.alpha@ficticio.com', 'ver@unita.com.br')).status, 409, 'e-mail de outro usuário');

  const joao = cliente(srv.base, srv.fetchExterno);
  const r = await primeiro('Cliente.Alpha@ficticio.com', 'Joao@Cliente.com', joao);
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(r.dados.usuario.id, criado.dados.id, 'o mesmo usuário');
  assert.deepEqual([r.dados.usuario.email, r.dados.usuario.obras, r.dados.usuario.apresentacoes], ['joao@cliente.com', ['residencial alpha'], 'cliente']);
  assert.equal((await joao('GET', '/api/auth/sessao')).dados.usuario.email, 'joao@cliente.com', 'já entra');

  assert.equal((await primeiro('cliente.alpha@ficticio.com', 'outro@x.com')).status, 400, 'o e-mail antigo não vale mais');
  assert.equal((await primeiro('joao@cliente.com', 'outro@x.com')).status, 400, 'uma vez só');
  assert.equal((await cliente(srv.base, srv.fetchExterno)('POST', '/api/auth/login', { email: 'joao@cliente.com', senha: 'senha-forte-9' })).status, 200);
});

test('usuário desativado perde o acesso na hora', async () => {
  const lista = (await dev('GET', '/api/usuarios')).dados;
  const ver = lista.find((u) => u.email === 'ver@unita.com.br');
  assert.equal((await dev('PUT', `/api/usuarios/${ver.id}`, { ativo: false })).status, 200);
  assert.equal((await viewer('GET', '/api/dados/resumo')).status, 401);
  assert.equal((await viewer('POST', '/api/auth/login', { email: 'ver@unita.com.br', senha: 'senha-forte-2' })).status, 401, 'nem entra de novo');
  const eu = lista.find((u) => u.papel === 'dev');
  assert.equal((await dev('PUT', `/api/usuarios/${eu.id}`, { papel: 'viewer' })).status, 400, 'dev não rebaixa a si mesmo');
});

test('estáticos e caminho fora de public', async () => {
  const r = await anonimo('GET', '/');
  assert.equal(r.status, 200);
  assert.equal((await anonimo('GET', '/..%2F.env.local')).status, 404);
  assert.equal((await anonimo('GET', '/api/nada')).status, 404);
});
});
}
