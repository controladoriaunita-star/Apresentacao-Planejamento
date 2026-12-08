/**
 * Gestão de usuários (Dev e, v41.3, Planejamento — capacidade gerenciarUsuarios). O Planejamento cria, edita e exclui
 * usuários de qualquer papel menos Dev, e não mexe nos usuários Dev (podeGerenciarPapel). No modo Supabase os usuários
 * são convidados por e-mail pelo Supabase Auth.
 *
 * v42 — Coordenador/Gerente: só usuários de papel Obra e só nas obras vinculadas a ele. A lista traz só quem tem alguma
 * obra dele; ao salvar, só envia obras dele e as obras de outros responsáveis continuam gravadas; excluir ou desativar
 * só quem não tem obra de outro responsável. Regras em public/js/domain/acesso.js.
 */
import { validarTipoLogin } from '../auth/autenticacao.mjs';
import { validarSenha } from '../auth/senha.mjs';
import { enderecoDoApp } from './auth.mjs';
import { enviarJson, erro, lerJson } from '../http/respostas.mjs';
import { normalizarAcesso, obrasAoSalvar, obrasGeridas, podeGerenciarUsuario, podeRemoverUsuario } from '../../public/js/domain/acesso.js';
import { papelValido, podeGerenciarPapel } from '../../public/js/domain/permissoes.js';

/** v26: obras e apresentações liberadas (restringem os papéis Viewer e Obra). Campo ausente fica como está. */
function acessoDoCorpo(corpo) {
  try {
    return normalizarAcesso(corpo);
  } catch (e) {
    throw erro(400, e.message);
  }
}

/** O usuário logado pode gerenciar quem tem (ou passará a ter) o papel `alvo`? */
function exigirPapel(usuario, alvo) {
  if (!podeGerenciarPapel(usuario.papel, alvo)) throw erro(403, 'Seu perfil não pode gerenciar usuários com este papel.');
}

/** v42 — Obras a gravar em `campos` (o Coordenador/Gerente só vincula as obras dele e não mexe nas dos outros). */
function obrasDoGestor(usuario, alvo, campos) {
  if (campos.obras === undefined && !obrasGeridas(usuario)) return;
  try {
    campos.obras = obrasAoSalvar(usuario, alvo, campos.obras === undefined ? [] : campos.obras);
  } catch (e) {
    throw erro(403, e.message);
  }
}

const SO_OUTRO_RESPONSAVEL = 'Este usuário também tem obras de outro responsável: retire só as suas obras (o Planejamento exclui ou desativa).';

export function registrarUsuarios(rotas, { autenticacao }) {
  /** Usuário existente que o logado pode gerenciar (404 se não existe). */
  async function alvoGerenciavel(id, usuario) {
    const alvo = (await autenticacao.listar()).find((u) => u.id === id);
    if (!alvo) throw erro(404, 'Usuário não encontrado.');
    exigirPapel(usuario, alvo.papel);
    if (!podeGerenciarUsuario(usuario, alvo)) throw erro(403, 'Este usuário não está vinculado às suas obras.');
    return alvo;
  }

  rotas.adicionar('GET', '/api/usuarios', { permissao: 'gerenciarUsuarios' }, async ({ req, res, usuario }) => {
    const lista = await autenticacao.listar();
    enviarJson(req, res, 200, obrasGeridas(usuario) ? lista.filter((u) => podeGerenciarUsuario(usuario, u)) : lista);
  });

  rotas.adicionar('POST', '/api/usuarios', { permissao: 'gerenciarUsuarios' }, async ({ req, res, usuario }) => {
    const corpo = await lerJson(req);
    const { nome, email, papel, senha, login } = corpo;
    if (papelValido(papel)) exigirPapel(usuario, papel); // papel inválido: 400 na validação do cadastro
    const acesso = acessoDoCorpo(corpo);
    obrasDoGestor(usuario, {}, acesso);
    if (obrasGeridas(usuario) && !acesso.obras.length) throw erro(400, 'Marque ao menos uma das suas obras.');
    enviarJson(req, res, 201, await autenticacao.criar({ nome, email, papel, senha, login, ...acesso }, enderecoDoApp(req)));
  });

  /** Reenvia o e-mail de acesso (convite ou link de nova senha). Só no Supabase. */
  rotas.adicionar('POST', '/api/usuarios/:id/acesso', { permissao: 'gerenciarUsuarios' }, async ({ req, res, params, usuario }) => {
    await alvoGerenciavel(params.id, usuario);
    await autenticacao.enviarAcesso(params.id, enderecoDoApp(req));
    enviarJson(req, res, 200, { ok: true });
  });

  rotas.adicionar('PUT', '/api/usuarios/:id', { permissao: 'gerenciarUsuarios' }, async ({ req, res, params, usuario }) => {
    const alvo = await alvoGerenciavel(params.id, usuario);
    const corpo = await lerJson(req);
    const { nome, papel, ativo, senha, login } = corpo;
    const campos = acessoDoCorpo(corpo);
    if (campos.obras !== undefined) obrasDoGestor(usuario, alvo, campos);
    if (nome !== undefined) campos.nome = String(nome).trim();
    if (login !== undefined) {
      validarTipoLogin(login);
      campos.login = login;
    }
    if (papel !== undefined) {
      if (!papelValido(papel)) throw erro(400, 'Papel inválido.');
      exigirPapel(usuario, papel); // o Planejamento não promove ninguém a Dev
      campos.papel = papel;
    }
    if (ativo !== undefined) campos.ativo = Boolean(ativo);
    if (campos.ativo === false && alvo.ativo !== false && !podeRemoverUsuario(usuario, alvo)) throw erro(403, SO_OUTRO_RESPONSAVEL);
    if (senha) {
      const problema = validarSenha(senha);
      if (problema) throw erro(400, problema);
      campos.senha = senha;
    }
    if (params.id === usuario.id && (campos.ativo === false || (campos.papel && campos.papel !== usuario.papel))) {
      throw erro(400, 'Você não pode mudar o seu próprio papel nem se desativar.');
    }
    enviarJson(req, res, 200, await autenticacao.atualizar(params.id, campos));
  });

  rotas.adicionar('DELETE', '/api/usuarios/:id', { permissao: 'gerenciarUsuarios' }, async ({ req, res, params, usuario }) => {
    if (params.id === usuario.id) throw erro(400, 'Você não pode excluir o próprio usuário.');
    const alvo = await alvoGerenciavel(params.id, usuario);
    if (!podeRemoverUsuario(usuario, alvo)) throw erro(403, SO_OUTRO_RESPONSAVEL);
    await autenticacao.remover(params.id);
    enviarJson(req, res, 200, { ok: true });
  });
}
