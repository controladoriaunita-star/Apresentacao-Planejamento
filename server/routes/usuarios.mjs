/**
 * Gestão de usuários (somente Dev). No modo Supabase os usuários são convidados por e-mail pelo Supabase Auth.
 */
import { validarTipoLogin } from '../auth/autenticacao.mjs';
import { validarSenha } from '../auth/senha.mjs';
import { enderecoDoApp } from './auth.mjs';
import { enviarJson, erro, lerJson } from '../http/respostas.mjs';
import { normalizarAcesso } from '../../public/js/domain/acesso.js';
import { papelValido } from '../../public/js/domain/permissoes.js';

/** v26: obras e apresentações liberadas (restringem os papéis Viewer e Obra). Campo ausente fica como está. */
function acessoDoCorpo(corpo) {
  try {
    return normalizarAcesso(corpo);
  } catch (e) {
    throw erro(400, e.message);
  }
}

export function registrarUsuarios(rotas, { autenticacao }) {
  rotas.adicionar('GET', '/api/usuarios', { permissao: 'administrar' }, async ({ req, res }) => {
    enviarJson(req, res, 200, await autenticacao.listar());
  });

  rotas.adicionar('POST', '/api/usuarios', { permissao: 'administrar' }, async ({ req, res }) => {
    const corpo = await lerJson(req);
    const { nome, email, papel, senha, login } = corpo;
    enviarJson(req, res, 201, await autenticacao.criar({ nome, email, papel, senha, login, ...acessoDoCorpo(corpo) }, enderecoDoApp(req)));
  });

  /** Reenvia o e-mail de acesso (convite ou link de nova senha). Só no Supabase. */
  rotas.adicionar('POST', '/api/usuarios/:id/acesso', { permissao: 'administrar' }, async ({ req, res, params }) => {
    await autenticacao.enviarAcesso(params.id, enderecoDoApp(req));
    enviarJson(req, res, 200, { ok: true });
  });

  rotas.adicionar('PUT', '/api/usuarios/:id', { permissao: 'administrar' }, async ({ req, res, params, usuario }) => {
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
      campos.papel = papel;
    }
    if (ativo !== undefined) campos.ativo = Boolean(ativo);
    if (senha) {
      const problema = validarSenha(senha);
      if (problema) throw erro(400, problema);
      campos.senha = senha;
    }
    if (params.id === usuario.id && (campos.ativo === false || (campos.papel && campos.papel !== 'dev'))) {
      throw erro(400, 'Você não pode remover o seu próprio acesso de Dev.');
    }
    enviarJson(req, res, 200, await autenticacao.atualizar(params.id, campos));
  });

  rotas.adicionar('DELETE', '/api/usuarios/:id', { permissao: 'administrar' }, async ({ req, res, params, usuario }) => {
    if (params.id === usuario.id) throw erro(400, 'Você não pode excluir o próprio usuário.');
    await autenticacao.remover(params.id);
    enviarJson(req, res, 200, { ok: true });
  });
}
