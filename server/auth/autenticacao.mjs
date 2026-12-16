/**
 * Autenticação e gestão de usuários, com duas implementações de mesma interface:
 *
 * - AutenticacaoLocal (STORE=local): usuários em DATA_DIR/usuarios.json, senha PBKDF2.
 * - AutenticacaoSupabase (STORE=supabase): login, senha e criação de usuários no Supabase Auth; nome,
 *   papel e situação na tabela `perfis` (id = id do usuário no Auth). Desativar um usuário também o
 *   bloqueia no Auth.
 *
 * v26: o usuário também guarda `obras` (null = todas) e `apresentacoes` ("ambas" | "obra" | "cliente") —
 * regras em public/js/domain/acesso.js. Quem não tem os campos vê tudo.
 *
 * Nos dois casos o navegador recebe o cookie `sessao`, assinado com HMAC (o JS da página não lê tokens).
 * O papel é relido a cada requisição: mudar papel ou desativar vale na hora. Só entram e-mails do domínio
 * DOMINIO_EMAIL (config.dominioEmail).
 *
 * Novos usuários: no local o Dev define a senha inicial; no Supabase (`porConvite`) o Dev só informa nome, e-mail
 * e papel e o Supabase envia o convite — o link volta ao app com um token e a pessoa define a própria senha.
 *
 * Interface:
 *   porConvite · precisaConfigurar() · configurar({nome,email,senha}) · entrar(email, senha)
 *   identificar(req) → { usuario, cookie? } · sair(req) → cookie
 *   listar() · criar(dados, endereco) · atualizar(id, campos) · remover(id) · trocarSenha(usuario, atual, nova)
 *   enviarAcesso(id, endereco) · recuperarSenha(email, endereco) · definirSenha(token, senha) → { usuario, cookie }
 *   usuarioPorEmail(email) · sessaoMicrosoft(usuario) → { usuario, cookie }   (v35 — login Microsoft)
 *   primeiroAcesso({ email, novoEmail, senha }) → { usuario, cookie }   (v42.4 — cliente troca o e-mail e cria a senha)
 *
 * v36: com EMAIL_REMETENTE, convite e "esqueci minha senha" saem pelo Microsoft 365 (auth/correio.mjs); o Supabase
 * só gera o link. Sem a variável, o próprio Supabase envia, como antes.
 *
 * v35: cada usuário tem `login` = "microsoft" (padrão: conta do Office 365, sem senha no app) ou "senha" (quem não
 * tem conta no 365, ex.: clientes). Com o login Microsoft ativo (microsoftAtivo), quem é "microsoft" não entra mais
 * com senha nem recebe convite ou link de nova senha. Desligado (sem AUTH_MODE=entra), tudo funciona como antes.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { microsoftAtivo } from '../config.mjs';
import { erro } from '../http/respostas.mjs';
import { papelValido } from '../../public/js/domain/permissoes.js';
import { ColecaoJson } from '../store/json-store.mjs';
import { ColecaoSupabase } from '../store/supabase-store.mjs';
import { conferirSenha, gerarHash, validarSenha } from './senha.mjs';
import { cookieExpirado, cookieSessao, lerCookie, NOME_COOKIE } from './sessao.mjs';

const DURACAO_MS = 12 * 60 * 60 * 1000;
const SO_SUPABASE = 'Envio de e-mail só existe com o Supabase. Peça ao Dev para definir uma nova senha.';

export function validarEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email ?? '').trim()) ? null : 'Informe um e-mail válido.';
}

/** Nunca devolver o hash da senha. */
export function usuarioPublico({ senhaHash, ...resto }) {
  return resto;
}

const normalizarEmail = (email) => String(email ?? '').trim().toLowerCase();

// ── v35: tipo de login ───────────────────────────────────────────────
export const TIPOS_LOGIN = Object.freeze(['microsoft', 'senha']);
const MSG_MICROSOFT = 'Seu acesso é pela conta Microsoft. Use o botão "Entrar com a conta Microsoft".';
const MSG_SENHA_365 = 'Sua senha é a da conta Microsoft: troque-a no Office 365.';

/** Campo ausente (usuários de antes da v35 / antes da migration 006) = conta Microsoft. */
export const tipoLogin = (usuario) => (usuario?.login === 'senha' ? 'senha' : 'microsoft');

/** Só pode entrar pela Microsoft: o login Microsoft está ativo e o usuário não é do tipo "senha". */
const soMicrosoft = (config, usuario) => microsoftAtivo(config) && tipoLogin(usuario) === 'microsoft';

/** v36.3: o domínio (DOMINIO_EMAIL) só vale para contas Microsoft; clientes ("Senha do app") podem ter e-mail de qualquer domínio. */
const dominioExigido = (config, dados) => (tipoLogin(dados) === 'senha' ? null : config.dominioEmail);

export function validarTipoLogin(login) {
  if (login !== undefined && !TIPOS_LOGIN.includes(login)) throw erro(400, 'Tipo de login inválido.');
}

/** v36.1 — Log (Vercel → Logs) de cada e-mail de acesso, com o endereço mascarado: "cli…@empresa.com". */
const mascarar = (email) => String(email ?? '').replace(/^(.{1,3})[^@]*@/, '$1…@');
const registrarEmail = (evento, email) => console.info(`[e-mail de acesso] ${evento} → ${mascarar(email)}`);

/** Só grava o tipo "senha": o padrão do banco é "microsoft" (assim criar usuários não depende da migration 006). */
const loginInicial = (login) => (login === 'senha' ? { login } : {});

/**
 * Acesso de um usuário novo. Só grava o que foge do padrão (todas as obras, Obra e Cliente): assim o app
 * continua criando usuários no Supabase mesmo antes de rodar a migration 005 (colunas novas em `perfis`).
 */
function acessoInicial({ obras, apresentacoes }) {
  return {
    ...(Array.isArray(obras) ? { obras } : {}),
    ...(apresentacoes && apresentacoes !== 'ambas' ? { apresentacoes } : {}),
  };
}

/**
 * v42.4 — Primeiro acesso do cliente: o e-mail cadastrado pela Unità (caixa fictícia) é a chave, uma única vez —
 * só usuário ativo, "Senha do app" e que nunca entrou. Troca o e-mail pelo do cliente (o id não muda, então obras e
 * demais vínculos continuam) e grava a senha. → e-mail novo normalizado.
 */
async function exigirPrimeiroAcesso(usuario, { novoEmail, senha }, buscarPorEmail) {
  if (!usuario?.ativo || tipoLogin(usuario) !== 'senha' || usuario.ultimoAcesso) {
    throw erro(400, 'E-mail não encontrado ou primeiro acesso já feito. Se já criou sua senha, use "Entrar".');
  }
  const novo = normalizarEmail(novoEmail);
  const problema = validarEmail(novo) ?? validarSenha(senha);
  if (problema) throw erro(400, problema);
  if (novo !== usuario.email && (await buscarPorEmail(novo))) throw erro(409, 'Este e-mail já está em uso por outro usuário.');
  return novo;
}

function exigirDados({ nome, email, senha, papel }, { dominio, comSenha = true, comPapel = false }) {
  const problema = (String(nome ?? '').trim() ? null : 'Informe o nome.')
    ?? validarEmail(email)
    ?? (dominio && !normalizarEmail(email).endsWith(`@${dominio}`) ? `Use um e-mail @${dominio}.` : null)
    ?? (comPapel && !papelValido(papel) ? 'Papel inválido.' : null)
    ?? (comSenha ? validarSenha(senha) : null);
  if (problema) throw erro(400, problema);
}

/** Cookie assinado: base64url(JSON) + "." + HMAC-SHA256. */
export function assinar(segredo, dados) {
  const corpo = Buffer.from(JSON.stringify(dados)).toString('base64url');
  return `${corpo}.${createHmac('sha256', segredo).update(corpo).digest('base64url')}`;
}

export function verificar(segredo, token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [corpo, assinatura] = token.split('.');
  const esperada = Buffer.from(createHmac('sha256', segredo).update(corpo).digest('base64url'));
  const recebida = Buffer.from(assinatura ?? '');
  if (esperada.length !== recebida.length || !timingSafeEqual(esperada, recebida)) return null;
  try { return JSON.parse(Buffer.from(corpo, 'base64url').toString('utf8')); } catch { return null; }
}

// ── Local ─────────────────────────────────────────────────────────────
export class AutenticacaoLocal {
  porConvite = false;

  constructor(config) {
    this.config = config;
    this.usuarios = new ColecaoJson(config.dataDir, 'usuarios');
  }

  #cookie(usuario) {
    return cookieSessao(assinar(this.config.segredoSessao, { u: usuario.id, exp: Date.now() + DURACAO_MS }), { seguro: this.config.cookieSeguro });
  }

  async precisaConfigurar() {
    return (await this.usuarios.listar()).length === 0;
  }

  async configurar(dados) {
    exigirDados(dados, { dominio: this.config.dominioEmail });
    if (!(await this.precisaConfigurar())) throw erro(409, 'O primeiro acesso já foi configurado.');
    const usuario = await this.usuarios.inserir({ nome: dados.nome.trim(), email: normalizarEmail(dados.email), papel: 'dev', ativo: true, senhaHash: gerarHash(dados.senha) });
    return { usuario: usuarioPublico(usuario), cookie: this.#cookie(usuario) };
  }

  async entrar(email, senha) {
    const usuario = await this.usuarios.buscarPor('email', normalizarEmail(email));
    if (usuario?.ativo && soMicrosoft(this.config, usuario)) throw erro(403, MSG_MICROSOFT);
    if (!usuario || !usuario.ativo || !conferirSenha(senha, usuario.senhaHash)) return null;
    return this.sessaoMicrosoft(usuario);
  }

  async usuarioPorEmail(email) {
    const usuario = await this.usuarios.buscarPor('email', normalizarEmail(email));
    return usuario?.ativo ? usuario : null;
  }

  /** Abre a sessão de um usuário já identificado (senha conferida ou conta Microsoft validada). */
  async sessaoMicrosoft(usuario) {
    await this.usuarios.atualizar(usuario.id, { ultimoAcesso: new Date().toISOString() });
    return { usuario: usuarioPublico(usuario), cookie: this.#cookie(usuario) };
  }

  async identificar(req) {
    const dados = verificar(this.config.segredoSessao, lerCookie(req, NOME_COOKIE));
    if (!dados || !(dados.exp > Date.now())) return null;
    const usuario = await this.usuarios.obter(dados.u);
    return usuario?.ativo ? { usuario } : null;
  }

  async sair() {
    return cookieExpirado({ seguro: this.config.cookieSeguro });
  }

  async listar() {
    return (await this.usuarios.listar()).map(usuarioPublico);
  }

  async criar(dados) {
    validarTipoLogin(dados.login);
    const semSenha = soMicrosoft(this.config, dados); // conta Microsoft: o app não guarda senha
    exigirDados(dados, { dominio: dominioExigido(this.config, dados), comPapel: true, comSenha: !semSenha });
    const email = normalizarEmail(dados.email);
    if (await this.usuarios.buscarPor('email', email)) throw erro(409, 'Já existe um usuário com este e-mail.');
    return usuarioPublico(await this.usuarios.inserir({
      nome: dados.nome.trim(), email, papel: dados.papel, ativo: true, ...acessoInicial(dados), ...loginInicial(dados.login),
      senhaHash: semSenha ? null : gerarHash(dados.senha),
    }));
  }

  async atualizar(id, campos) {
    const alteracao = { ...campos };
    if (campos.senha) alteracao.senhaHash = gerarHash(campos.senha);
    delete alteracao.senha;
    const atualizado = await this.usuarios.atualizar(id, alteracao);
    if (!atualizado) throw erro(404, 'Usuário não encontrado.');
    return usuarioPublico(atualizado);
  }

  async remover(id) {
    if (!(await this.usuarios.remover(id))) throw erro(404, 'Usuário não encontrado.');
  }

  async trocarSenha(usuario, atual, nova) {
    if (soMicrosoft(this.config, usuario)) throw erro(400, MSG_SENHA_365);
    if (!conferirSenha(atual, usuario.senhaHash)) throw erro(400, 'A senha atual não confere.');
    await this.usuarios.atualizar(usuario.id, { senhaHash: gerarHash(nova) });
  }

  async primeiroAcesso({ email, novoEmail, senha }) {
    const usuario = await this.usuarios.buscarPor('email', normalizarEmail(email));
    const novo = await exigirPrimeiroAcesso(usuario, { novoEmail, senha }, (e) => this.usuarios.buscarPor('email', e));
    return this.sessaoMicrosoft(await this.usuarios.atualizar(usuario.id, { email: novo, senhaHash: gerarHash(senha) }));
  }

  enviarAcesso() { throw erro(400, SO_SUPABASE); }
  recuperarSenha() { throw erro(400, SO_SUPABASE); }
  definirSenha() { throw erro(400, SO_SUPABASE); }
}

// ── Supabase ──────────────────────────────────────────────────────────
/** v40.7 — Validade do perfil em cache por instância (ver AutenticacaoSupabase#cachePerfis). */
const CACHE_PERFIL_MS = 30_000;
export class AutenticacaoSupabase {
  porConvite = true;

  /**
   * v40.7 — Perfil de quem está logado, guardado por alguns segundos nesta instância: antes cada requisição
   * (inclusive cada imagem) consultava a tabela `perfis` no Supabase. Alterar ou excluir o usuário por aqui limpa o
   * cache na hora; numa outra instância da Vercel a mudança (ex.: desativar) vale em até CACHE_PERFIL_MS.
   */
  #cachePerfis = new Map();

  /** `correio` (v36, opcional): envia convite e nova senha pelo Microsoft 365 em vez do e-mail do Supabase. */
  constructor(config, cliente, correio = null) {
    this.config = config;
    this.cliente = cliente;
    this.correio = correio?.ativo ? correio : null;
    this.perfis = new ColecaoSupabase(cliente, 'perfis', { ordem: 'nome.asc' });
  }

  /**
   * v36 — Convite ("invite", cria o usuário no Auth) ou nova senha ("recovery"). Com o correio, o Supabase só gera o
   * link e o app o envia pelo 365; sem ele, o próprio Supabase envia, como antes. → { id, link? }
   */
  async #linkDeAcesso(tipo, email, endereco) {
    if (this.correio) {
      // v36.2: o link vai direto ao app (#token_hash=…), sem passar pelo /verify do Supabase — leitores de link do
      // Outlook não gastam o token de uso único e não depende da lista de Redirect URLs do Supabase.
      const gerado = await this.cliente.gerarLink(tipo, email, endereco);
      if (gerado.hash) gerado.link = `${endereco}#${new URLSearchParams({ token_hash: gerado.hash, type: tipo })}`;
      if (!gerado.link) throw erro(502, 'O Supabase não devolveu o link de acesso.');
      return gerado;
    }
    if (tipo === 'invite') return this.cliente.convidar(email, endereco);
    await this.cliente.recuperarSenha(email, endereco);
    return {};
  }

  /** v36 — Entrega o link pelo 365 (não faz nada quando o Supabase já enviou). */
  async #entregar(tipo, { email, nome }, link) {
    if (!this.correio || !link) return registrarEmail(`${tipo} entregue ao Supabase (sem EMAIL_REMETENTE)`, email);
    try {
      await this.correio.enviarAcesso(tipo, { email, nome, link });
      registrarEmail(`${tipo} enviado pelo 365 (${this.correio.remetente})`, email);
    } catch (e) {
      console.error('[e-mail de acesso]', mascarar(email), e.message);
      throw erro(502, e.message);
    }
  }

  #cookie(sessao) {
    const dados = { u: sessao.user.id, a: sessao.access_token, r: sessao.refresh_token, exp: Date.now() + (sessao.expires_in ?? 3600) * 1000 };
    return cookieSessao(assinar(this.config.segredoSessao, dados), { seguro: this.config.cookieSeguro });
  }

  /** v35: sessão de quem entrou pela Microsoft — sem tokens do Supabase Auth, vale 12 h (`m` = Microsoft). */
  #cookieMicrosoft(perfil) {
    return cookieSessao(assinar(this.config.segredoSessao, { u: perfil.id, m: 1, exp: Date.now() + DURACAO_MS }), { seguro: this.config.cookieSeguro });
  }

  async precisaConfigurar() {
    return (await this.perfis.listar()).length === 0;
  }

  async configurar(dados) {
    exigirDados(dados, { dominio: this.config.dominioEmail });
    if (!(await this.precisaConfigurar())) throw erro(409, 'O primeiro acesso já foi configurado.');
    const perfil = await this.#criarNoAuth({ ...dados, papel: 'dev' });
    if (soMicrosoft(this.config, perfil)) return this.sessaoMicrosoft(perfil); // v35: o Dev já entra; depois, pela Microsoft
    const resultado = await this.entrar(dados.email, dados.senha);
    if (!resultado) throw erro(500, 'Usuário criado, mas o login falhou. Tente entrar novamente.');
    return resultado;
  }

  async entrar(email, senha) {
    if (microsoftAtivo(this.config)) {
      const perfil = await this.perfis.buscarPor('email', normalizarEmail(email));
      if (perfil?.ativo && soMicrosoft(this.config, perfil)) throw erro(403, MSG_MICROSOFT);
    }
    let sessao;
    try {
      sessao = await this.cliente.entrarComSenha(normalizarEmail(email), senha);
    } catch (e) {
      if (e.status === 400 || e.status === 401 || e.status === 422) return null; // credenciais inválidas
      throw e;
    }
    const perfil = await this.perfis.obter(sessao.user.id);
    if (!perfil?.ativo) return null;
    await this.perfis.atualizar(perfil.id, { ultimoAcesso: new Date().toISOString() });
    return { usuario: perfil, cookie: this.#cookie(sessao) };
  }

  async usuarioPorEmail(email) {
    const perfil = await this.perfis.buscarPor('email', normalizarEmail(email));
    return perfil?.ativo ? perfil : null;
  }

  async sessaoMicrosoft(perfil) {
    await this.perfis.atualizar(perfil.id, { ultimoAcesso: new Date().toISOString() });
    return { usuario: perfil, cookie: this.#cookieMicrosoft(perfil) };
  }

  async identificar(req) {
    const dados = verificar(this.config.segredoSessao, lerCookie(req, NOME_COOKIE));
    if (!dados?.u) return null;
    if (dados.m) { // sessão do login Microsoft: não há token do Supabase para renovar
      if (!(dados.exp > Date.now())) return null;
      const perfil = await this.#perfilDaSessao(dados.u);
      return perfil?.ativo ? { usuario: perfil } : null;
    }
    let cookie = null;
    if (!(dados.exp > Date.now() + 30_000)) {
      // Token de acesso vencendo: renova com o refresh token e devolve um cookie novo.
      try {
        const sessao = await this.cliente.renovarSessao(dados.r);
        cookie = this.#cookie(sessao);
      } catch {
        return null;
      }
    }
    const perfil = await this.#perfilDaSessao(dados.u);
    return perfil?.ativo ? { usuario: perfil, cookie } : null;
  }

  async #perfilDaSessao(id) {
    const guardado = this.#cachePerfis.get(id);
    if (guardado && guardado.ate > Date.now()) return guardado.perfil;
    const perfil = await this.perfis.obter(id);
    this.#cachePerfis.set(id, { perfil, ate: Date.now() + CACHE_PERFIL_MS });
    return perfil;
  }

  async sair(req) {
    const dados = verificar(this.config.segredoSessao, lerCookie(req, NOME_COOKIE));
    if (dados?.a) await this.cliente.sair(dados.a);
    return cookieExpirado({ seguro: this.config.cookieSeguro });
  }

  listar() {
    return this.perfis.listar();
  }

  /** Com senha: usuário já confirmado (primeiro acesso). Sem senha: convite por e-mail que volta a `endereco`. */
  async #criarNoAuth({ nome, email, papel, senha, login, ...resto }, endereco) {
    let criado;
    // v35: conta Microsoft entra pelo 365 — fica no Auth com senha aleatória (ninguém a conhece) e sem convite.
    if (!senha && soMicrosoft(this.config, { login })) senha = `${randomBytes(24).toString('base64url')}Aa1!`;
    try {
      criado = senha
        ? await this.cliente.criarUsuarioAuth(normalizarEmail(email), senha)
        : await this.#linkDeAcesso('invite', normalizarEmail(email), endereco);
    } catch (e) {
      if (e.status === 422 || e.status === 409) throw erro(409, 'Já existe um usuário com este e-mail.');
      throw e;
    }
    const id = criado.id ?? criado.user?.id;
    const perfil = await this.perfis.inserir({ id, nome: nome.trim(), email: normalizarEmail(email), papel, ativo: true, ...acessoInicial(resto), ...loginInicial(login) });
    try {
      if (!senha) await this.#entregar('invite', perfil, criado.link); // com senha não há convite
    } catch (e) {
      throw erro(502, `Usuário criado, mas o convite não foi enviado (${e.message}) Use "Reenviar e-mail de acesso".`);
    }
    return perfil;
  }

  async criar(dados, endereco) {
    validarTipoLogin(dados.login);
    exigirDados(dados, { dominio: dominioExigido(this.config, dados), comPapel: true, comSenha: false });
    return this.#criarNoAuth({ ...dados, senha: null }, endereco);
  }

  /** Reenvia o convite; quem já confirmou o e-mail (o Supabase recusa o convite) recebe o link de nova senha. */
  async enviarAcesso(id, endereco) {
    const perfil = await this.perfis.obter(id);
    if (!perfil) throw erro(404, 'Usuário não encontrado.');
    if (soMicrosoft(this.config, perfil)) throw erro(400, 'Este usuário entra com a conta Microsoft: não há e-mail de acesso a enviar.');
    let tipo = 'invite';
    let gerado;
    try {
      gerado = await this.#linkDeAcesso(tipo, perfil.email, endereco);
    } catch (e) {
      if (e.status !== 422) throw e;
      tipo = 'recovery';
      gerado = await this.#linkDeAcesso(tipo, perfil.email, endereco);
    }
    await this.#entregar(tipo, perfil, gerado.link);
  }

  /** "Esqueci minha senha": só envia para usuários ativos e não revela se o e-mail existe. */
  async recuperarSenha(email, endereco) {
    const perfil = await this.perfis.buscarPor('email', normalizarEmail(email));
    if (!perfil?.ativo || soMicrosoft(this.config, perfil)) {
      const motivo = !perfil ? 'e-mail sem cadastro' : !perfil.ativo ? 'usuário inativo' : 'usuário entra com a conta Microsoft';
      return registrarEmail(`recovery ignorado: ${motivo}`, email);
    }
    const { link } = await this.#linkDeAcesso('recovery', perfil.email, endereco);
    try {
      await this.#entregar('recovery', perfil, link);
    } catch {
      throw erro(502, 'Não foi possível enviar o e-mail agora. Tente de novo em alguns minutos.');
    }
  }

  /** Link do e-mail (convite ou nova senha): o token prova o dono do e-mail; grava a senha e já entra. */
  async definirSenha(token, senha, { tokenHash, tipo } = {}) {
    const problema = validarSenha(senha);
    if (problema) throw erro(400, problema);
    let dono;
    try {
      dono = tokenHash // v36.2: link do e-mail do 365 (token_hash); o antigo (#access_token) continua valendo
        ? (await this.cliente.verificarLink(tipo === 'invite' ? 'invite' : 'recovery', String(tokenHash))).user
        : await this.cliente.usuarioDoToken(String(token ?? ''));
      if (!dono?.id) throw new Error('sem usuário');
    } catch {
      throw erro(400, 'O link expirou ou já foi usado. Peça um novo ao Dev ou use "Esqueci minha senha".');
    }
    const perfil = await this.perfis.obter(dono.id);
    if (!perfil?.ativo) throw erro(403, 'Seu acesso está desativado. Fale com o Dev.');
    if (soMicrosoft(this.config, perfil)) throw erro(403, MSG_MICROSOFT);
    await this.cliente.atualizarUsuarioAuth(perfil.id, { password: senha });
    const resultado = await this.entrar(perfil.email, senha);
    if (!resultado) throw erro(500, 'Senha gravada, mas o login falhou. Tente entrar novamente.');
    return resultado;
  }

  async primeiroAcesso({ email, novoEmail, senha }) {
    const perfil = await this.perfis.buscarPor('email', normalizarEmail(email));
    const novo = await exigirPrimeiroAcesso(perfil, { novoEmail, senha }, (e) => this.perfis.buscarPor('email', e));
    try {
      await this.cliente.atualizarUsuarioAuth(perfil.id, { email: novo, email_confirm: true, password: senha });
    } catch (e) {
      if (e.status === 422 || e.status === 409) throw erro(409, 'Este e-mail já está em uso por outro usuário.');
      throw e;
    }
    this.#cachePerfis.delete(perfil.id);
    await this.perfis.atualizar(perfil.id, { email: novo });
    const resultado = await this.entrar(novo, senha);
    if (!resultado) throw erro(500, 'Acesso criado, mas o login falhou. Entre com o e-mail novo e a senha.');
    return resultado;
  }

  async atualizar(id, campos) {
    const { senha, ...perfil } = campos;
    const auth = {};
    if (senha) auth.password = senha;
    if (campos.ativo !== undefined) auth.ban_duration = campos.ativo ? 'none' : '876000h'; // desativado = bloqueado no Auth
    if (Object.keys(auth).length) await this.cliente.atualizarUsuarioAuth(id, auth);
    this.#cachePerfis.delete(id);
    const atualizado = await this.perfis.atualizar(id, perfil);
    if (!atualizado) throw erro(404, 'Usuário não encontrado.');
    return atualizado;
  }

  async remover(id) {
    if (!(await this.perfis.obter(id))) throw erro(404, 'Usuário não encontrado.');
    this.#cachePerfis.delete(id);
    await this.cliente.removerUsuarioAuth(id);
    await this.perfis.remover(id);
  }

  async trocarSenha(usuario, atual, nova) {
    if (soMicrosoft(this.config, usuario)) throw erro(400, MSG_SENHA_365);
    try {
      await this.cliente.entrarComSenha(usuario.email, atual);
    } catch {
      throw erro(400, 'A senha atual não confere.');
    }
    await this.cliente.atualizarUsuarioAuth(usuario.id, { password: nova });
  }
}
