/**
 * Conteúdo cadastrado pelo Planejamento: arquivos, mídias (TxC/fotos) e telas do cliente.
 * v41.2: as fotos do acompanhamento também pelo papel Obra, só das obras vinculadas a ele.
 *
 * Envio de arquivo em dois passos (mesmo contrato nos dois modos de armazenamento):
 *   1. POST /api/arquivos/envio {nome, tipo, tamanho} → { arquivo?, envio: { modo, url, metodo, cabecalhos } }
 *   2. modo "direto": o navegador envia ao Storage pela URL assinada e usa `arquivo.id`;
 *      modo "servidor": o navegador envia o corpo cru para POST /api/arquivos.
 */
import { podeVerMidia, podeVerTela } from '../../public/js/domain/acesso.js';
import { normalizarMidia, normalizarTela } from '../../public/js/domain/conteudo.js';
import { arquivosDoInformativo } from '../../public/js/domain/informativos.js';
import { capacidadeMidia, pode } from '../../public/js/domain/permissoes.js';
import { enviarBinario, enviarJson, erro, lerCorpo, lerJson } from '../http/respostas.mjs';
import { TIPOS_ACEITOS } from '../store/arquivos.mjs';

const MENSAGEM_TIPO = 'Tipo de arquivo não aceito. Envie imagem (PNG, JPG, WEBP, GIF — o app converte os demais formatos), PDF ou planilha (XLSX, XLS, CSV).';
const nomeSeguro = (nome) => String(nome ?? 'arquivo').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 180);

export function registrarConteudo(rotas, { arquivos, midias, telas, iat, ist, config }) {
  const limite = config.limiteUploadMB * 1024 * 1024;

  // Subir arquivo: Dev, Planejamento e também os papéis Segurança (PDF do e-mail, fotos e evidências da IAT/IST)
  // e Obra (fotos do acompanhamento). Só sobe: ligar o arquivo a uma apresentação continua exigindo a capacidade
  // da mídia ou da tela (abaixo).
  const ENVIAR = ['editarSeguranca', 'editarFotos'];
  rotas.adicionar('POST', '/api/arquivos/envio', { permissao: ENVIAR }, async ({ req, res, usuario }) => {
    const { nome, tipo, tamanho } = await lerJson(req);
    if (!TIPOS_ACEITOS[tipo]) throw erro(415, MENSAGEM_TIPO);
    if (!(Number(tamanho) > 0)) throw erro(400, 'Arquivo vazio.');
    if (Number(tamanho) > limite) throw erro(413, `Arquivo maior que o limite de ${config.limiteUploadMB} MB.`);
    const { registro, envio } = await arquivos.prepararEnvio({ nome: nomeSeguro(nome), tipo, tamanho: Number(tamanho), usuario: usuario.email });
    enviarJson(req, res, 200, { arquivo: registro ?? null, envio });
  });

  // Envio pelo servidor: corpo binário cru (portável para PHP com php://input).
  rotas.adicionar('POST', '/api/arquivos', { permissao: ENVIAR }, async ({ req, res, usuario }) => {
    const tipo = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (!TIPOS_ACEITOS[tipo]) throw erro(415, MENSAGEM_TIPO);
    const nome = nomeSeguro(decodeURIComponent(String(req.headers['x-nome-arquivo'] ?? 'arquivo')));
    const dados = await lerCorpo(req, limite);
    if (!dados.length) throw erro(400, 'Arquivo vazio.');
    enviarJson(req, res, 201, await arquivos.salvar({ nome, tipo, dados, usuario: usuario.email }));
  });

  /** Arquivos da Segurança do Trabalho: fotos, evidências e PDFs enviados das IAT/IST. */
  async function arquivoDaSeguranca(id) {
    for (const colecao of [iat, ist]) {
      if (colecao && (await colecao.listar()).some((d) => arquivosDoInformativo(d).includes(id))) return true;
    }
    return false;
  }

  /** Papel Segurança (não vê as apresentações): só os arquivos da Segurança e os que ele mesmo enviou. */
  async function arquivoDoPapelSeguranca(id, usuario) {
    const registro = await arquivos.registro(id).catch(() => null);
    return Boolean(registro) && (registro.enviadoPor === usuario.email || (await arquivoDaSeguranca(id)));
  }

  /** v26: usuário restrito só baixa arquivo de mídia ou tela que ele pode ver. */
  async function arquivoLiberado(id, acesso, usuario) {
    if (!pode(usuario.papel, 'ver')) return arquivoDoPapelSeguranca(id, usuario);
    if (!acesso.restrito) return true;
    if ((await midias.listar()).some((m) => m.arquivoId === id && podeVerMidia(m, acesso))) return true;
    return (await telas.listar()).some((t) => t.ativa !== false && podeVerTela(t, acesso) && t.blocos.some((b) => b.arquivoId === id));
  }

  rotas.adicionar('GET', '/api/arquivos/:id', { permissao: 'verSeguranca' }, async ({ res, params, acesso, usuario }) => {
    if (!(await arquivoLiberado(params.id, acesso, usuario))) throw erro(404, 'Arquivo não encontrado.');
    const arquivo = await arquivos.ler(params.id).catch(() => null);
    if (!arquivo) throw erro(404, 'Arquivo não encontrado.');
    if (arquivo.redirecionar) {
      res.writeHead(302, { location: arquivo.redirecionar, 'cache-control': 'private, max-age=600' });
      return res.end();
    }
    const { registro, dados } = arquivo;
    enviarBinario(res, 200, dados, registro.tipo, {
      'cache-control': 'private, max-age=86400',
      'content-disposition': `${registro.categoria === 'imagem' || registro.categoria === 'pdf' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(registro.nome)}`,
    });
  });

  /** Descarta um arquivo cujo envio direto falhou (ou que não chegou a ser usado). */
  // Papéis Segurança e Obra só apagam o que eles mesmos enviaram (ex.: PDF de um envio cancelado).
  rotas.adicionar('DELETE', '/api/arquivos/:id', { permissao: ENVIAR }, async ({ req, res, params, usuario }) => {
    if (!pode(usuario.papel, 'editarConteudo')) {
      const registro = await arquivos.registro(params.id).catch(() => null);
      if (!registro || registro.enviadoPor !== usuario.email) throw erro(403, 'Seu perfil não tem permissão para esta ação.');
    }
    await arquivos.remover(params.id);
    enviarJson(req, res, 200, { ok: true });
  });

  // ── Mídias (TxC e fotos) ──
  rotas.adicionar('GET', '/api/midias', { permissao: 'ver' }, async ({ req, res, url, acesso }) => {
    const filtro = Object.fromEntries(['tipo', 'chaveObra', 'mes'].map((k) => [k, url.searchParams.get(k)]).filter(([, v]) => v));
    const lista = (await midias.listar())
      .filter((m) => Object.entries(filtro).every(([k, v]) => m[k] === v) && (!acesso.restrito || podeVerMidia(m, acesso)))
      .sort((a, b) => b.mes.localeCompare(a.mes) || a.ordem - b.ordem);
    enviarJson(req, res, 200, lista);
  });

  /**
   * v41.2 — Quem grava a mídia: fotos exigem editarFotos e TxC editarConteudo; o papel Obra (restrito) só mexe
   * nas fotos das obras vinculadas a ele.
   */
  function exigirMidia(midia, usuario, acesso) {
    if (!pode(usuario.papel, capacidadeMidia(midia.tipo))) throw erro(403, 'Seu perfil não tem permissão para esta ação.');
    if (!acesso.obra(midia.chaveObra)) throw erro(403, 'Esta obra não está vinculada ao seu usuário.');
  }
  const EDITAR_MIDIA = ['editarFotos', 'editarConteudo'];
  /**
   * v42 — Quem só edita fotos (papéis Obra e Coordenador/Gerente) não escolhe a apresentação: a foto que ele cadastra
   * vai para Obra e Cliente, e ao editar o destino continua o que estava (o Planejamento decide).
   */
  const destinoFixo = (usuario) => !pode(usuario.papel, 'editarConteudo');

  rotas.adicionar('POST', '/api/midias', { permissao: EDITAR_MIDIA }, async ({ req, res, usuario, acesso }) => {
    const corpo = await lerJson(req);
    const dados = validar(normalizarMidia, destinoFixo(usuario) ? { ...corpo, destino: 'ambas' } : corpo);
    exigirMidia(dados, usuario, acesso);
    enviarJson(req, res, 201, await midias.inserir({ ...dados, criadoPor: usuario.email }));
  });

  rotas.adicionar('PUT', '/api/midias/:id', { permissao: EDITAR_MIDIA }, async ({ req, res, params, usuario, acesso }) => {
    const atual = await midias.obter(params.id);
    if (!atual) throw erro(404, 'Mídia não encontrada.');
    exigirMidia(atual, usuario, acesso);
    const corpo = await lerJson(req);
    if (destinoFixo(usuario)) delete corpo.destino; // o destino gravado prevalece sobre visivelCliente
    const dados = validar(normalizarMidia, { ...atual, ...corpo });
    exigirMidia(dados, usuario, acesso); // nem virar TxC nem ir para uma obra não vinculada
    const atualizada = await midias.atualizar(params.id, { ...dados, atualizadoPor: usuario.email });
    if (dados.arquivoId !== atual.arquivoId) await arquivos.remover(atual.arquivoId); // imagem substituída
    enviarJson(req, res, 200, atualizada);
  });

  rotas.adicionar('DELETE', '/api/midias/:id', { permissao: EDITAR_MIDIA }, async ({ req, res, params, usuario, acesso }) => {
    const atual = await midias.obter(params.id);
    if (!atual) throw erro(404, 'Mídia não encontrada.');
    exigirMidia(atual, usuario, acesso);
    const removida = await midias.remover(params.id);
    if (!removida) throw erro(404, 'Mídia não encontrada.');
    await arquivos.remover(removida.arquivoId);
    enviarJson(req, res, 200, { ok: true });
  });

  // ── Telas da apresentação Cliente ──
  rotas.adicionar('GET', '/api/telas', { permissao: 'ver' }, async ({ req, res, acesso }) => {
    let lista = await telas.listar();
    // v26: usuário restrito só recebe as telas ativas que pode ver, sem os nomes das obras não liberadas.
    if (acesso.restrito) {
      lista = lista.filter((t) => t.ativa !== false && podeVerTela(t, acesso)).map((t) => ({ ...t, obras: t.obras.filter((o) => acesso.obra(o)) }));
    }
    enviarJson(req, res, 200, lista.sort((a, b) => a.ordem - b.ordem));
  });

  rotas.adicionar('POST', '/api/telas', { permissao: 'editarConteudo' }, async ({ req, res, usuario }) => {
    const dados = validar(normalizarTela, await lerJson(req));
    enviarJson(req, res, 201, await telas.inserir({ ...dados, criadoPor: usuario.email }));
  });

  rotas.adicionar('PUT', '/api/telas/:id', { permissao: 'editarConteudo' }, async ({ req, res, params, usuario }) => {
    const atual = await telas.obter(params.id);
    if (!atual) throw erro(404, 'Tela não encontrada.');
    const dados = validar(normalizarTela, await lerJson(req));
    const atualizada = await telas.atualizar(params.id, { ...dados, atualizadoPor: usuario.email });
    // Arquivos que saíram da tela são apagados.
    const mantidos = new Set(dados.blocos.map((b) => b.arquivoId).filter(Boolean));
    for (const b of atual.blocos) if (b.arquivoId && !mantidos.has(b.arquivoId)) await arquivos.remover(b.arquivoId);
    enviarJson(req, res, 200, atualizada);
  });

  rotas.adicionar('DELETE', '/api/telas/:id', { permissao: 'editarConteudo' }, async ({ req, res, params }) => {
    const removida = await telas.remover(params.id);
    if (!removida) throw erro(404, 'Tela não encontrada.');
    for (const b of removida.blocos) if (b.arquivoId) await arquivos.remover(b.arquivoId);
    enviarJson(req, res, 200, { ok: true });
  });
}

function validar(normalizar, entrada) {
  try {
    return normalizar(entrada);
  } catch (e) {
    throw erro(400, e.message);
  }
}
