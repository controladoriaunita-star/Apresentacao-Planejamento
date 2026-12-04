/** INCC-DI: atualização pela série 192 do SGS/Banco Central (com um fetch falso). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FonteIncc } from '../../server/sources/incc.mjs';

const resposta = (status, corpo) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });

function fonteCom(fetchFalso) {
  const dataDir = mkdtempSync(join(tmpdir(), 'incc-teste-'));
  const fonte = new FonteIncc({ dataDir, incc: { serieSgs: '192', atualizarOnline: true } }, fetchFalso);
  return { fonte, limpar: () => rmSync(dataDir, { recursive: true, force: true }) };
}

test('INCC: encadeia os meses novos do Banco Central a partir do último índice', async () => {
  const pedidas = [];
  const { fonte, limpar } = fonteCom(async (url) => {
    pedidas.push(url);
    return resposta(200, [{ data: '01/09/2026', valor: '0.22' }, { data: '01/10/2026', valor: '0.37' }]);
  });
  try {
    const antes = (await fonte.listar()).itens.at(-1);
    assert.deepEqual(await fonte.atualizar({ forcar: true }), { novos: 2 });
    assert.match(pedidas[0], /bcdata\.sgs\.192\/dados\?formato=json&dataInicial=01\/09\/2026$/);
    const ultimo = (await fonte.listar()).itens.at(-1);
    assert.equal(ultimo.mes, '2026-10');
    assert.ok(Math.abs(ultimo.indice - antes.indice * 1.0022 * 1.0037) < 1e-3);
  } finally {
    limpar();
  }
});

test('INCC: 404 "Value(s) not found" do Banco Central = nenhum mês novo publicado, não é falha', async () => {
  const { fonte, limpar } = fonteCom(async () => resposta(404, { erro: { statusCode: 404, detail: 'SGSNegocioException: Value(s) not found' } }));
  try {
    const antes = await fonte.listar();
    assert.deepEqual(await fonte.atualizar({ forcar: true }), { novos: 0 });
    const depois = await fonte.listar();
    assert.equal(depois.itens.length, antes.itens.length);
    assert.ok(depois.atualizadoEm, 'registra a consulta');
  } finally {
    limpar();
  }
});

test('INCC: outros erros do Banco Central continuam aparecendo', async () => {
  const { fonte, limpar } = fonteCom(async () => resposta(503, { erro: 'indisponível' }));
  try {
    await assert.rejects(fonte.atualizar({ forcar: true }), /Banco Central respondeu 503/);
  } finally {
    limpar();
  }
});
