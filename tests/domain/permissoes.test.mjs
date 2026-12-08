import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acessoDe, dividirObras, obrasAoSalvar, podeGerenciarUsuario, podeRemoverUsuario } from '../../public/js/domain/acesso.js';
import { capacidadeMidia, papelValido, pode, podeGerenciarPapel } from '../../public/js/domain/permissoes.js';

test('Exportar PDF da apresentação Cliente: só Dev e Planejamento', () => {
  assert.equal(pode('dev', 'exportarPdf'), true);
  assert.equal(pode('planejamento', 'exportarPdf'), true);
  assert.equal(pode('viewer', 'exportarPdf'), false);
  assert.equal(pode('seguranca', 'exportarPdf'), false);
  assert.equal(pode('obra', 'exportarPdf'), false);
  assert.equal(pode(undefined, 'exportarPdf'), false);
});

test('v41.2 — papel Obra: vê as apresentações e a Segurança (leitura) e só edita fotos', () => {
  assert.equal(papelValido('obra'), true);
  for (const c of ['conta', 'ver', 'verSeguranca', 'editarFotos']) assert.equal(pode('obra', c), true, c);
  for (const c of ['editarConteudo', 'editarSeguranca', 'exportarPdf', 'administrar']) assert.equal(pode('obra', c), false, c);
});

test('editarFotos: Dev, Planejamento e Obra; TxC continua em editarConteudo', () => {
  assert.deepEqual(['dev', 'planejamento', 'seguranca', 'obra', 'viewer'].filter((p) => pode(p, 'editarFotos')), ['dev', 'planejamento', 'obra']);
  assert.equal(capacidadeMidia('foto'), 'editarFotos');
  assert.equal(capacidadeMidia('txc'), 'editarConteudo');
});

test('pode() com lista: basta uma das capacidades', () => {
  assert.equal(pode('obra', ['editarSeguranca', 'editarFotos']), true);
  assert.equal(pode('seguranca', ['editarSeguranca', 'editarFotos']), true);
  assert.equal(pode('viewer', ['editarSeguranca', 'editarFotos']), false);
});

test('acesso do papel Obra: só a apresentação Obra e só as obras vinculadas', () => {
  const a = acessoDe({ papel: 'obra', obras: ['residencial alpha'], apresentacoes: 'ambas' });
  assert.equal(a.restrito, true);
  assert.deepEqual(a.visoes, ['obra'], 'nunca a Cliente, mesmo com "ambas" gravado');
  assert.equal(a.obra('Residencial Alpha'), true);
  assert.equal(a.obra('Edifício Beta'), false);
});

test('papel Obra sem obras vinculadas (null ou vazio) não vê nenhuma obra', () => {
  for (const obras of [null, undefined, []]) {
    const a = acessoDe({ papel: 'obra', obras });
    assert.equal(a.todasObras, false, String(obras));
    assert.equal(a.obra('Residencial Alpha'), false, String(obras));
  }
  // Viewer sem lista continua vendo tudo (compatível com a v26).
  assert.equal(acessoDe({ papel: 'viewer', obras: null }).todasObras, true);
  assert.equal(acessoDe({ papel: 'planejamento', obras: [] }).restrito, false);
});

test('v41.3 — usuários: Dev gerencia todos os papéis; Planejamento todos menos Dev; os outros, nenhum', () => {
  const papeis = ['dev', 'planejamento', 'seguranca', 'obra', 'viewer'];
  assert.deepEqual(papeis.filter((p) => pode(p, 'gerenciarUsuarios')), ['dev', 'planejamento']);
  assert.deepEqual(papeis.filter((alvo) => podeGerenciarPapel('dev', alvo)), papeis);
  assert.deepEqual(papeis.filter((alvo) => podeGerenciarPapel('planejamento', alvo)), ['planejamento', 'seguranca', 'obra', 'viewer']);
  for (const quem of ['seguranca', 'obra', 'viewer']) assert.equal(papeis.some((alvo) => podeGerenciarPapel(quem, alvo)), false, quem);
  assert.equal(podeGerenciarPapel('planejamento', 'chefe'), false, 'papel inválido');
  assert.equal(pode('planejamento', 'administrar'), false, 'diagnóstico e layout continuam só do Dev');
});

test('v42 — Coordenador/Gerente: apresentações, Segurança (leitura), fotos e usuários; sem PDF nem conteúdo', () => {
  assert.equal(papelValido('coordenador'), true);
  for (const c of ['conta', 'ver', 'verSeguranca', 'editarFotos', 'gerenciarUsuarios']) assert.equal(pode('coordenador', c), true, c);
  for (const c of ['editarConteudo', 'editarSeguranca', 'exportarPdf', 'administrar']) assert.equal(pode('coordenador', c), false, c);
  const papeis = ['dev', 'planejamento', 'seguranca', 'coordenador', 'obra', 'viewer'];
  assert.deepEqual(papeis.filter((alvo) => podeGerenciarPapel('coordenador', alvo)), ['obra'], 'só a equipe de obra');
  assert.deepEqual(papeis.filter((alvo) => podeGerenciarPapel('planejamento', alvo)), papeis.slice(1), 'Planejamento gerencia o Coordenador');
  assert.equal(podeGerenciarPapel('obra', 'obra'), false);
});

test('v42 — acesso do Coordenador/Gerente: Obra e Cliente, só as obras vinculadas (sem lista = nenhuma)', () => {
  const a = acessoDe({ papel: 'coordenador', obras: ['residencial alpha'], apresentacoes: 'obra' });
  assert.deepEqual(a.visoes, ['obra', 'cliente']);
  assert.equal(a.restrito, true);
  assert.equal(a.obra('Residencial Alpha'), true);
  assert.equal(a.obra('Edifício Beta'), false);
  for (const obras of [null, undefined, []]) assert.equal(acessoDe({ papel: 'coordenador', obras }).obra('Residencial Alpha'), false, String(obras));
});

test('v42 — Coordenador/Gerente gerencia usuários Obra só nas obras dele; as dos outros ficam', () => {
  const coord = { papel: 'coordenador', obras: ['a', 'b'] };
  const so = { papel: 'obra', obras: ['a'] };
  const dividido = { papel: 'obra', obras: ['b', 'c'] };
  const deFora = { papel: 'obra', obras: ['c'] };
  assert.deepEqual(dividirObras(coord, dividido), { minhas: ['b'], outras: ['c'] });
  assert.deepEqual([so, dividido, deFora].map((u) => podeGerenciarUsuario(coord, u)), [true, true, false]);
  assert.deepEqual([so, dividido].map((u) => podeRemoverUsuario(coord, u)), [true, false], 'não exclui/desativa quem tem obra de outro');
  assert.equal(podeGerenciarUsuario(coord, { papel: 'viewer', obras: ['a'] }), false, 'só papel Obra');
  assert.equal(podeGerenciarUsuario(coord, { papel: 'obra', obras: null }), false, 'Obra sem obras: de ninguém');
  assert.equal(podeGerenciarUsuario({ papel: 'coordenador', obras: [] }, so), false, 'coordenador sem obras não gerencia ninguém');

  assert.deepEqual(obrasAoSalvar(coord, dividido, ['a']), ['c', 'a'], 'troca só as dele');
  assert.deepEqual(obrasAoSalvar(coord, dividido, []), ['c'], 'retirar as dele mantém as dos outros');
  assert.deepEqual(obrasAoSalvar(coord, {}, ['a', 'b']), ['a', 'b']);
  assert.throws(() => obrasAoSalvar(coord, so, ['c']), /suas obras|ligadas ao seu usuário/);
  assert.throws(() => obrasAoSalvar(coord, so, null), /ligadas ao seu usuário/, 'nunca "todas as obras"');

  // Dev e Planejamento: sem mudança (gravam o que enviaram e removem qualquer um que gerenciam).
  const plan = { papel: 'planejamento' };
  assert.equal(obrasAoSalvar(plan, dividido, null), null);
  assert.equal(podeRemoverUsuario(plan, dividido), true);
  assert.equal(podeGerenciarUsuario(plan, { papel: 'dev' }), false);
});
