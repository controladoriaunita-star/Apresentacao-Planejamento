import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acessoDe } from '../../public/js/domain/acesso.js';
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
