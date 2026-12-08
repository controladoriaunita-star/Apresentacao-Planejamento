/**
 * Gestão de usuários (Dev e, v41.3, Planejamento — capacidade gerenciarUsuarios). O Planejamento cria, edita e exclui
 * usuários de qualquer papel menos Dev, e não mexe nos usuários Dev (podeGerenciarPapel). No modo Supabase os usuários
 * são convidados por e-mail pelo Supabase Auth.
 */
import { validarTipoLogin } from '../auth/autenticacao.mjs';
import { validarSenha } from '../auth/senha.mjs';
import { enderecoDoApp } from './auth.mjs';
import { enviarJson, erro, lerJson } from '../http/respostas.mjs';
import { normalizarAcesso } from '../../public/js/domain/acesso.js';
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

export function registrarUsuarios(rotas, { autenticacao }) {
  /** Usuário existente que o logado pode gerenciar (404 se não existe). */
  async function alvoGerenciavel(id, usuario) {
    const alvo = (await autenticacao.listar()).find((u) => u.id === id);
    if (!alvo) throw erro(404, 'Usuário não encontrado.');
    exigirPapel(usuario, alvo.papel);
    return alvo;
  }

  rotas.adicionar('GET', '/api/usuarios', { permissao: 'gerenciarUsuarios' }, async ({ req, res }) => {
    enviarJson(req, res, 200, await autenticacao.listar());
  });

  rotas.adicionar('POST', '/api/usuarios', { permissao: 'gerenciarUsuarios' }, async ({ req, res, usuario }) => {
    const corpo = await lerJson(req);
    const { nome, email, papel, senha, login } = corpo;
    if (papelValido(papel)) exigirPapel(usuario, papel); // papel inválido: 400 na validação do cadastro
    enviarJson(req, res, 201, await autenticacao.criar({ nome, email, papel, senha, login, ...acessoDoCorpo(corpo) }, enderecoDoApp(req)));
  });

  /** Reenvia o e-mail de acesso (convite ou link de nova senha). Só no Supabase. */
  rotas.adicionar('POST', '/api/usuarios/:id/acesso', { permissao: 'gerenciarUsuarios' }, async ({ req, res, params, usuario }) => {
    await alvoGerenciavel(params.id, usuario);
    await autenticacao.enviarAcesso(params.id, enderecoDoApp(req));
    enviarJson(req, res, 200, { ok: true });
  });

  rotas.adicionar('PUT', '/api/usuarios/:id', { permissao: 'gerenciarUsuarios' }, async ({ req, res, params, usuario }) => {
    await alvoGerenciavel(params.id, usuario);
    const corpo = await lerJson(req);
    const { nome, papel, ativo, senha, login } = corpo;
    const campos = acessoDoCorpo(corpo);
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
    await alvoGerenciavel(params.id, usuario);
    await autenticacao.remover(params.id);
    enviarJson(req, res, 200, { ok: true });
  });
}
