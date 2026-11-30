/**
 * Dados das apresentações: planilhas do SharePoint (cruas, em matriz), cadastro de obras e INCC.
 * O servidor não calcula medidas — os cálculos ficam em public/js/domain (testados e reaproveitados),
 * o que mantém este backend fino e fácil de reescrever em PHP.
 */
import { filtrarMatriz } from '../../public/js/domain/acesso.js';
import { ABAS } from '../../public/js/domain/colunas.js';
import { associarObrasConhecidas, cadastrosDePlanilha, emailValido, normalizarCadastro, normalizarEmails } from '../../public/js/domain/cadastro-obra.js';
import { normalizarEscalas, normalizarLayout } from '../../public/js/domain/layout-resumo.js';
import { normalizarOcultas } from '../../public/js/domain/colunas-ocultas.js';
import { normalizarNomes } from '../../public/js/domain/nomes-colunas.js';
import { normalizarOrdemAbas } from '../../public/js/domain/ordem-abas.js';
import { chaveObra } from '../../public/js/domain/normalizar.js';
import { enviarJson, erro, lerJson } from '../http/respostas.mjs';

/** Documento do armazém com o layout do Resumo Geral definido pelo Dev (vale para todas as apresentações). */
const DOC_LAYOUT = 'layout-resumo-geral';
/** v28 — Documento com a ordem das abas do menu superior (vale para todas as apresentações). */
const DOC_ORDEM_ABAS = 'ordem-abas';
/** v29 — Documento com os nomes das colunas do Resumo Físico e Econômico definidos pelo Dev. */
const DOC_NOMES_COLUNAS = 'nomes-colunas';
/** v34 — Documento com as colunas do Físico e do Econômico que o Dev oculta na apresentação Cliente. */
const DOC_COLUNAS_OCULTAS = 'colunas-ocultas';
/** v31 — Documento com a escala da fonte de cada quadro do Resumo Geral (botões A− / A+ do Dev). */
const DOC_ESCALAS = 'escalas-fonte-resumo-geral';

export function registrarDados(rotas, { planilhas, incc, cadastro, acidentes, armazem, config }) {
  /** Abas do resumo + cadastro + INCC (o que a apresentação carrega ao abrir). */
  async function resumo(acesso) {
    incc.atualizar().catch(() => {}); // segundo plano, no máximo 1× por dia
    // v26: usuário restrito só recebe as linhas das obras liberadas (e, só com o Cliente, sem as colunas "- Obra").
    const aba = (nome, matriz) => semData(filtrarMatriz(matriz, nome, acesso));
    // v40.7: tudo em paralelo (antes cadastro, INCC e os 5 documentos de layout eram lidos um após o outro).
    const doc = (nome) => armazem.ler(nome).catch(() => null);
    const [infos, orc, econ, cadastros, inccs, layout, escalas, ordem, nomes, ocultas] = await Promise.all([
      planilhas.aba(ABAS.infosGerais), planilhas.aba(ABAS.orcamento), planilhas.aba(ABAS.economico),
      cadastro.listar(), incc.listar(),
      doc(DOC_LAYOUT), doc(DOC_ESCALAS), doc(DOC_ORDEM_ABAS), doc(DOC_NOMES_COLUNAS), doc(DOC_COLUNAS_OCULTAS),
    ]);
    return {
      fonte: planilhas.descricao,
      aviso: planilhas.aviso,
      atualizadoEm: [infos.lidoEm, orc.lidoEm, econ.lidoEm].sort()[0],
      abas: {
        [ABAS.infosGerais]: aba(ABAS.infosGerais, infos),
        [ABAS.orcamento]: aba(ABAS.orcamento, orc),
        [ABAS.economico]: aba(ABAS.economico, econ),
      },
      cadastro: cadastros.filter((c) => acesso.obra(c.chave)),
      incc: inccs.itens.map(({ mes, indice }) => ({ mes, indice })),
      layoutResumoGeral: layout?.layout ?? null,
      escalasResumoGeral: escalas?.escalas ?? {},
      ordemAbas: ordem?.ordem ?? null,
      nomesColunas: nomes?.nomes ?? {},
      colunasOcultas: ocultas?.ocultas ?? [],
    };
  }

  rotas.adicionar('GET', '/api/dados/resumo', { permissao: 'ver' }, async ({ req, res, acesso }) => {
    enviarJson(req, res, 200, await resumo(acesso));
  });

  rotas.adicionar('GET', '/api/dados/fisico', { permissao: 'ver' }, async ({ req, res, url, acesso }) => {
    const obra = url.searchParams.get('obra');
    if (!obra) throw erro(400, 'Informe a obra.');
    if (!acesso.obra(obra)) throw erro(403, 'Você não tem acesso a esta obra.');
    enviarJson(req, res, 200, semData(filtrarMatriz(await planilhas.fisicoDaObra(obra), ABAS.fisicoAtividade, acesso)));
  });

  rotas.adicionar('POST', '/api/dados/atualizar', { permissao: 'editarConteudo' }, async ({ req, res, acesso }) => {
    // Devolve o resumo já relido nesta mesma instância: na Vercel um GET seguinte pode cair em outra
    // instância, com o cache em memória ainda antigo.
    await planilhas.atualizarTudo();
    enviarJson(req, res, 200, { ok: true, ...(await resumo(acesso)) });
  });

  /** Layout do Resumo Geral (grade 24 × 24): só o Dev define; sem sobreposição de quadros. */
  rotas.adicionar('PUT', '/api/layouts/resumo-geral', { permissao: 'administrar' }, async ({ req, res, usuario }) => {
    const { layout } = await lerJson(req);
    let normalizado;
    try {
      normalizado = normalizarLayout(layout, { estrito: true });
    } catch (e) {
      throw erro(400, e.message);
    }
    await armazem.gravar(DOC_LAYOUT, { layout: normalizado, atualizadoEm: new Date().toISOString(), por: usuario.email });
    enviarJson(req, res, 200, { layout: normalizado });
  });

  /** v31 — Escala da fonte por quadro do Resumo Geral: só o Dev define (vale para todos e para o PDF). */
  rotas.adicionar('PUT', '/api/layouts/escalas-fonte', { permissao: 'administrar' }, async ({ req, res, usuario }) => {
    const { escalas } = await lerJson(req);
    if (!escalas || typeof escalas !== 'object' || Array.isArray(escalas)) throw erro(400, 'Informe a escala de cada quadro.');
    const normalizadas = normalizarEscalas(escalas);
    await armazem.gravar(DOC_ESCALAS, { escalas: normalizadas, atualizadoEm: new Date().toISOString(), por: usuario.email });
    enviarJson(req, res, 200, { escalas: normalizadas });
  });

  /** v28 — Ordem das abas do menu superior: só o Dev define (Resumo Geral → "Editar layout"). */
  rotas.adicionar('PUT', '/api/layouts/abas', { permissao: 'administrar' }, async ({ req, res, usuario }) => {
    const { ordem } = await lerJson(req);
    if (!Array.isArray(ordem)) throw erro(400, 'Informe a ordem das abas (lista de ids).');
    const normalizada = normalizarOrdemAbas(ordem);
    await armazem.gravar(DOC_ORDEM_ABAS, { ordem: normalizada, atualizadoEm: new Date().toISOString(), por: usuario.email });
    enviarJson(req, res, 200, { ordem: normalizada });
  });

  /** v29 — Nomes das colunas do Resumo Físico e Econômico: só o Dev define (vale para Obra, Cliente e PDF). */
  rotas.adicionar('PUT', '/api/layouts/nomes-colunas', { permissao: 'administrar' }, async ({ req, res, usuario }) => {
    const { nomes } = await lerJson(req);
    if (!nomes || typeof nomes !== 'object' || Array.isArray(nomes)) throw erro(400, 'Informe os nomes das colunas.');
    const normalizados = normalizarNomes(nomes);
    await armazem.gravar(DOC_NOMES_COLUNAS, { nomes: normalizados, atualizadoEm: new Date().toISOString(), por: usuario.email });
    enviarJson(req, res, 200, { nomes: normalizados });
  });

  /** v34 — Colunas do Físico e do Econômico ocultas na apresentação Cliente (tela e PDF): só o Dev define. */
  rotas.adicionar('PUT', '/api/layouts/colunas-ocultas', { permissao: 'administrar' }, async ({ req, res, usuario }) => {
    const { ocultas } = await lerJson(req);
    if (!Array.isArray(ocultas)) throw erro(400, 'Informe a lista de colunas ocultas.');
    const normalizadas = normalizarOcultas(ocultas);
    await armazem.gravar(DOC_COLUNAS_OCULTAS, { ocultas: normalizadas, atualizadoEm: new Date().toISOString(), por: usuario.email });
    enviarJson(req, res, 200, { ocultas: normalizadas });
  });

  rotas.adicionar('GET', '/api/incc', { permissao: 'ver' }, async ({ req, res }) => {
    enviarJson(req, res, 200, await incc.listar());
  });

  rotas.adicionar('POST', '/api/incc/atualizar', { permissao: 'editarConteudo' }, async ({ req, res }) => {
    try {
      const { novos } = await incc.atualizar({ forcar: true });
      enviarJson(req, res, 200, { novos, ...(await incc.listar()) });
    } catch (e) {
      throw erro(502, `Não foi possível consultar o Banco Central: ${e.message}`);
    }
  });

  rotas.adicionar('PUT', '/api/incc/:mes', { permissao: 'editarConteudo' }, async ({ req, res, params }) => {
    const { indice } = await lerJson(req);
    if (!/^\d{4}-\d{2}$/.test(params.mes) || !(Number(indice) > 0)) throw erro(400, 'Informe o mês (AAAA-MM) e um índice maior que zero.');
    await incc.definirManual(params.mes, Number(indice));
    enviarJson(req, res, 200, await incc.listar());
  });

  // ── Cadastro de obras ────────────────────────────────────────────────
  rotas.adicionar('GET', '/api/obras/cadastro', { permissao: 'ver' }, async ({ req, res, acesso }) => {
    enviarJson(req, res, 200, (await cadastro.listar()).filter((c) => acesso.obra(c.chave)));
  });

  rotas.adicionar('PUT', '/api/obras/cadastro', { permissao: 'editarConteudo' }, async ({ req, res, usuario }) => {
    let registro;
    try {
      registro = normalizarCadastro(await lerJson(req));
    } catch (e) {
      throw erro(400, e.message);
    }
    const salvo = await cadastro.upsertPor('chave', { ...registro, atualizadoPor: usuario.email });
    enviarJson(req, res, 200, salvo);
  });

  /**
   * E-mails da obra (Cadastro de obras → Cadastrar e-mails, ou Segurança do Trabalho → E-mails das obras): recebem a
   * IAT e a IST desta obra. Capacidade da Segurança (Dev, Planejamento e o papel Segurança), não a do cadastro.
   */
  rotas.adicionar('PUT', '/api/obras/cadastro/:id/emails', { permissao: 'editarSeguranca' }, async ({ req, res, params, usuario }) => {
    const { emails } = await lerJson(req);
    if (!Array.isArray(emails)) throw erro(400, 'Envie a lista de e-mails.');
    const invalidos = emails.filter((e) => !emailValido(e));
    if (invalidos.length) throw erro(400, `E-mail inválido: ${invalidos.slice(0, 3).join(', ')}.`);
    if (!(await cadastro.obter(params.id))) throw erro(404, 'Cadastro não encontrado.');
    enviarJson(req, res, 200, await cadastro.atualizar(params.id, { emails: normalizarEmails(emails), atualizadoPor: usuario.email }));
  });

  /** Importação: corpo = linhas da planilha "Painel de Obras" já lidas no navegador (objetos por cabeçalho). */
  rotas.adicionar('POST', '/api/obras/cadastro/importar', { permissao: 'editarConteudo' }, async ({ req, res, usuario }) => {
    const { linhas } = await lerJson(req, 10 * 1024 * 1024);
    if (!Array.isArray(linhas)) throw erro(400, 'Envie as linhas da planilha.');
    const infos = await planilhas.aba(ABAS.infosGerais).catch(() => ({ colunas: [], linhas: [] }));
    const iNome = infos.colunas.findIndex((c) => chaveObra(c) === 'nome da obra');
    const nomesPlanilha = new Map(iNome < 0 ? [] : infos.linhas.filter((l) => l[iNome]).map((l) => [chaveObra(l[iNome]), String(l[iNome]).trim()]));
    const nomesCadastro = new Map((await cadastro.listar()).map((c) => [c.chave, c.obra]));
    const registros = associarObrasConhecidas(cadastrosDePlanilha(linhas), [nomesPlanilha, nomesCadastro]);
    for (const r of registros) await cadastro.upsertPor('chave', { ...r, atualizadoPor: usuario.email });
    enviarJson(req, res, 200, { importados: registros.length, obras: registros.map((r) => r.obra) });
  });

  rotas.adicionar('DELETE', '/api/obras/cadastro/:id', { permissao: 'editarConteudo' }, async ({ req, res, params }) => {
    // v22: acidentes da Segurança do Trabalho apontam para o cadastro (no Supabase, FK on delete restrict).
    const vinculados = acidentes ? await acidentes.contarDaObra(params.id) : 0;
    if (vinculados) throw erro(409, `Esta obra tem ${vinculados} acidente(s) na Segurança do Trabalho. Exclua ou mova os acidentes antes de excluir o cadastro.`);
    if (!(await cadastro.remover(params.id))) throw erro(404, 'Cadastro não encontrado.');
    enviarJson(req, res, 200, { ok: true });
  });

  rotas.adicionar('GET', '/api/saude', { permissao: null }, async ({ req, res }) => {
    // v36.1: `emails` diz por onde saem convite e nova senha ("365" com EMAIL_REMETENTE; senão "supabase").
    enviarJson(req, res, 200, { ok: true, fonte: config.fonteDados, armazenamento: config.store, emails: config.emailRemetente ? '365' : 'supabase' });
  });
}

const semData = ({ colunas, linhas }) => ({ colunas, linhas });
