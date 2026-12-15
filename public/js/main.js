/**
 * Inicialização: sessão, shell (header + filtros), rotas e redesenho quando o filtro muda.
 *
 * Rotas:
 *   #/obra/<aba>            apresentação Obra
 *   #/cliente/<aba>         apresentação Cliente (colunas "- Cliente")
 *   #/<visão>/tela/<id>     tela extra (Administração → Novas telas) da apresentação Obra ou Cliente
 *   #/admin/<seção>         administração (Planejamento/Dev; papel Segurança: só Segurança do Trabalho)
 *
 * v26: Viewer restrito por obra (o servidor só entrega as obras liberadas) e por apresentação — a rota da
 * apresentação não liberada leva à mesma aba da outra, e o seletor Obra/Cliente só mostra as liberadas.
 *   #/conta                 minha conta
 */
import { api } from './core/api.js';
import { h, montar } from './core/dom.js';
import { estado } from './core/estado.js';
import { caminhoAtual, ir, resolver, rota } from './core/roteador.js';
import { acessoDe } from './domain/acesso.js';
import { telasDaObra } from './domain/conteudo.js';
import { ordenarAbas } from './domain/ordem-abas.js';
import { PAPEIS, pode } from './domain/permissoes.js';
import { botaoComentarios } from './ui/comentarios-telas.js';
import { alerta, carregando, toast } from './ui/componentes.js';
import { barraFiltros } from './ui/filtros.js';
import { icone } from './ui/icones.js';
import { renderAdminCadastro } from './pages/admin-cadastro.js';
import { renderAdminFontes } from './pages/admin-fontes.js';
import { renderAdminMidias } from './pages/admin-midias.js';
import { renderAdminSeguranca } from './pages/admin-seguranca.js';
import { renderDashboardSeguranca } from './pages/dashboard-seguranca.js';
import { abrirExportarPdf } from './pages/exportar-pdf.js';
import { renderSegurancaTrabalho } from './pages/seguranca-trabalho.js';
import { renderAdminTelas } from './pages/admin-telas.js';
import { renderAdminUsuarios } from './pages/admin-usuarios.js';
import { renderConta } from './pages/conta.js';
import { renderGaleria } from './pages/galeria.js';
import { renderInicio } from './pages/inicio.js';
import { renderDefinirSenha, renderLogin, renderPopupMicrosoft, retornoDoEmail, retornoMicrosoft } from './pages/login.js';
import { renderInformativoIat } from './pages/informativo-iat.js';
import { renderInformativoIst } from './pages/informativo-ist.js';
import { renderResumoEconomico } from './pages/resumo-economico.js';
import { renderResumoFisico } from './pages/resumo-fisico.js';
import { renderResumoGeral } from './pages/resumo-geral.js';
import { renderTelaExtra } from './pages/tela-extra.js';

const raiz = document.getElementById('app');

/**
 * Abas das apresentações, na ordem pedida.
 * `capa: true` = sem barra de filtros e largura total.
 * `icone` e `descricao` aparecem nos atalhos da capa.
 * `cliente: 'opcional'` = na apresentação Cliente só aparece se alguma obra do filtro estiver marcada no
 * Cadastro de obras (campo em `opcaoCliente`); na Obra aparece sempre.
 */
const ABAS = [
  { id: 'inicio', nome: 'Início', render: renderInicio, capa: true, icone: 'casa' },
  { id: 'resumo-geral', nome: 'Resumo Geral', render: renderResumoGeral, icone: 'grafico', descricao: 'Curvas, CEF × físico e análise econômica' },
  { id: 'resumo-fisico', nome: 'Resumo Físico', render: renderResumoFisico, icone: 'fisico', descricao: 'Avanço por atividade da EAP' },
  { id: 'resumo-economico', nome: 'Resumo Econômico', render: renderResumoEconomico, icone: 'economico', descricao: 'IEC, custos e resultado por item' },
  { id: 'tempo-caminho', nome: 'Tempo x Caminho', render: (a, c) => renderGaleria(a, c, 'txc'), icone: 'caminho', descricao: 'Linhas de balanço por torre' },
  { id: 'fotos', nome: 'Acompanhamento Fotográfico', render: (a, c) => renderGaleria(a, c, 'foto'), icone: 'camera', descricao: 'Fotos do mês por local' },
  // v22 — Segurança do Trabalho (dados e Dashboard Segurança: Administração → Segurança do Trabalho)
  { id: 'seguranca-trabalho', nome: 'Segurança do Trabalho', render: renderSegurancaTrabalho, icone: 'alerta', descricao: 'Acidentes ocorridos no mês por tipo', cliente: 'opcional', opcaoCliente: 'segurancaCliente' },
];

const SECOES_ADMIN = [
  { id: 'cadastro-obras', nome: 'Cadastro de obras', render: renderAdminCadastro, capacidade: 'editarConteudo' },
  { id: 'midias', nome: 'TxC e fotos', render: renderAdminMidias, capacidade: 'editarConteudo' },
  { id: 'telas', nome: 'Novas telas', render: renderAdminTelas, capacidade: 'editarConteudo' },
  { id: 'seguranca', nome: 'Segurança do Trabalho', render: renderAdminSeguranca, capacidade: 'editarSeguranca' },
  // Sub-aba de Segurança do Trabalho (botão "Dashboard Segurança"); não aparece na lista lateral.
  { id: 'seguranca-dashboard', nome: 'Dashboard Segurança', render: renderDashboardSeguranca, capacidade: 'editarSeguranca', dentroDe: 'seguranca' },
  // Nova IAT / Nova IST (rota #/admin/seguranca-iat/<id|nova>), também dentro de Segurança do Trabalho.
  { id: 'seguranca-iat', nome: 'IAT', render: renderInformativoIat, capacidade: 'editarSeguranca', dentroDe: 'seguranca' },
  { id: 'seguranca-ist', nome: 'IST', render: renderInformativoIst, capacidade: 'editarSeguranca', dentroDe: 'seguranca' },
  { id: 'usuarios', nome: 'Usuários', render: renderAdminUsuarios, capacidade: 'gerenciarUsuarios' }, // v41.3: Dev e Planejamento; v42: Coordenador/Gerente (só Obra)
  { id: 'fontes', nome: 'Fontes e INCC', render: renderAdminFontes, capacidade: 'editarConteudo' },
];

let telasExtras = [];

/** Telas extras que aparecem na apresentação `visao` para as obras filtradas. */
const telasDaVisao = (visao) => (visao ? telasDaObra(telasExtras, estado.filtro.obras ?? [], visao) : []);

/**
 * Abas da apresentação `visao`: as opcionais do Cliente só entram se alguma obra do filtro (ou de `obras`,
 * na exportação em PDF) estiver marcada.
 */
function abasDaVisao(visao, obras = estado.filtro.obras) {
  if (visao !== 'cliente') return ABAS;
  const filtradas = new Set(obras ?? []);
  const marcadas = (campo) => (estado.bruto?.cadastro ?? []).some((c) => filtradas.has(c.chave) && c[campo] === 'sim');
  return ABAS.filter((a) => a.cliente !== 'opcional' || marcadas(a.opcaoCliente));
}

/** Papel Segurança não abre as apresentações: entra direto na Administração → Segurança do Trabalho. */
const veApresentacoes = () => pode(estado.usuario?.papel, 'ver');
const secoesPermitidas = () => SECOES_ADMIN.filter((s) => !s.dentroDe && pode(estado.usuario?.papel, s.capacidade));
/** Apresentações liberadas para o usuário (v26: o Viewer pode ter só a Obra ou só o Cliente). */
const visoesLiberadas = () => acessoDe(estado.usuario).visoes;
const rotaInicial = () => (veApresentacoes() ? `/${visoesLiberadas()[0]}/inicio` : `/admin/${secoesPermitidas()[0]?.id ?? 'seguranca'}`);

// ── Rotas ────────────────────────────────────────────────────────────
for (const visao of ['obra', 'cliente']) {
  rota(`/${visao}/:aba`, ({ aba }) => {
    if (!visoesLiberadas().includes(visao)) return ir(`/${visoesLiberadas()[0]}/${aba}`);
    const encontrada = abasDaVisao(visao).find((a) => a.id === aba);
    // Aba opcional desligada para as obras do filtro (ex.: trocou a obra estando nela): volta à capa.
    if (!encontrada && ABAS.some((a) => a.id === aba)) return ir(`/${visao}/inicio`);
    return paginaApresentacao(visao, encontrada ?? ABAS[0]);
  });
  rota(`/${visao}/tela/:id`, ({ id }) => (!visoesLiberadas().includes(visao) ? ir(rotaInicial()) : paginaApresentacao(visao, {
    id: `tela-${id}`, nome: 'Tela', render: (alvo) => renderTelaExtra(alvo, telasExtras.find((t) => t.id === id), visao),
  })));
}
rota('/admin/:secao', ({ secao }) => paginaAdmin(SECOES_ADMIN.find((s) => s.id === secao) ?? SECOES_ADMIN[0]));
rota('/admin/:secao/:id', ({ secao, id }) => paginaAdmin(SECOES_ADMIN.find((s) => s.id === secao) ?? SECOES_ADMIN[0], { id }));
rota('/conta', () => paginaSimples(renderConta));

// ── Shell ────────────────────────────────────────────────────────────
function cabecalho(visao, abaAtual) {
  const u = estado.usuario;
  const telas = telasDaVisao(visao);
  const apresentacoes = veApresentacoes();
  const admin = secoesPermitidas()[0];
  const link = (href, texto, atual) => h('a', { href: `#${href}`, 'aria-current': atual ? 'page' : null }, texto);
  const mesmaAba = (v) => (abasDaVisao(v).some((a) => a.id === abaAtual) ? abaAtual : 'inicio');
  // v28: abas e telas extras na ordem salva pelo Dev (Resumo Geral → "Editar layout"); `data-aba` e
  // `data-natural` servem à edição da ordem (ui/ordenar-abas.js).
  const abasDoMenu = visao ? [
    ...abasDaVisao(visao).map((a) => ({ id: a.id, href: `/${visao}/${a.id}`, texto: a.nome, atual: a.id === abaAtual })),
    ...telas.map((t) => ({ id: `tela-${t.id}`, href: `/${visao}/tela/${t.id}`, texto: t.titulo, atual: abaAtual === `tela-${t.id}` })),
  ].map((a, i) => ({ ...a, natural: i })) : [];
  return h('header', { class: 'app-header' }, h('div', { class: 'in' },
    h('a', { href: `#${rotaInicial()}`, 'aria-label': 'Início' }, h('img', { class: 'logo', src: 'assets/brand/logo-unita-white.png', alt: 'Unità Engenharia' })),
    visao ? h('nav', { 'aria-label': 'Abas da apresentação' },
      ordenarAbas(abasDoMenu, estado.bruto?.ordemAbas).map((a) => {
        const el = link(a.href, a.texto, a.atual);
        Object.assign(el.dataset, { aba: a.id, natural: a.natural });
        return el;
      })) : h('nav', {}),
    h('div', { class: 'direita' },
      apresentacoes && visoesLiberadas().length > 1 ? h('div', { class: 'visao', role: 'group', 'aria-label': 'Apresentação' },
        h('a', { href: `#/obra/${mesmaAba('obra')}`, 'aria-current': String(visao === 'obra') }, 'Obra'),
        h('a', { href: `#/cliente/${mesmaAba('cliente')}`, 'aria-current': String(visao === 'cliente') }, 'Cliente')) : null,
      visao === 'cliente' && estado.bruto && pode(u.papel, 'exportarPdf')
        ? h('button', { class: 'btn inverse sm so-edicao', type: 'button', 'data-teste': 'exportar-pdf', title: 'Exportar PDF', onclick: exportarPdf }, icone('baixar', { tamanho: 16 }), h('span', { class: 'rotulo' }, 'Exportar PDF')) : null,
      // v29: em telas médias os botões ficam só com o ícone (`.rotulo` some; o nome continua no title/leitor de tela)
      apresentacoes ? h('button', { class: 'btn inverse sm btn-apresentar', type: 'button', title: 'Apresentar (tela cheia)', onclick: alternarApresentacao }, icone('telaCheia', { tamanho: 16 }), h('span', { class: 'rotulo' }, 'Apresentar')) : null,
      apresentacoes && admin ? h('a', { class: 'btn inverse sm so-edicao', href: `#/admin/${admin.id}`, title: 'Administração' }, icone('engrenagem', { tamanho: 16 }), h('span', { class: 'rotulo' }, 'Administração')) : null,
      h('a', { class: 'usuario', href: '#/conta', style: { textDecoration: 'none' } }, h('b', {}, u.nome), h('span', {}, PAPEIS[u.papel]?.nome)),
      h('button', { class: 'btn inverse sm', type: 'button', onclick: sair, 'aria-label': 'Sair' }, icone('sair', { tamanho: 16 })))));
}

/**
 * "Exportar PDF" da apresentação Cliente: seções = abas e telas extras do Cliente para a obra escolhida,
 * na mesma ordem do menu (ordem salva em "Editar layout").
 */
function exportarPdf() {
  abrirExportarPdf({
    secoesDaObra: (chave) => ordenarAbas([
      ...abasDaVisao('cliente', [chave]).filter((a) => !a.capa),
      ...telasDaObra(telasExtras, [chave], 'cliente').map((t) => ({ id: `tela-${t.id}`, nome: t.titulo, render: (alvo) => renderTelaExtra(alvo, t, 'cliente') })),
    ], estado.bruto?.ordemAbas),
  });
}

function alternarApresentacao() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().catch(() => {});
}
document.addEventListener('fullscreenchange', () => document.body.classList.toggle('apresentando', Boolean(document.fullscreenElement)));

/** Esquece os dados do usuário que saiu (senão o próximo a entrar nesta aba os veria até recarregar). */
function encerrarSessao() {
  estado.limparSessao();
  telasExtras = [];
}

async function sair() {
  await api.post('/auth/logout').catch(() => {});
  encerrarSessao();
  iniciar();
}

function estadoDosDados() {
  if (estado.carregando && !estado.bruto) return carregando(8);
  if (estado.erro) return alerta('error', 'Não foi possível carregar os dados', estado.erro);
  return null;
}

async function paginaApresentacao(visao, aba) {
  if (!veApresentacoes()) return ir(rotaInicial());
  const conteudo = h('main', { class: `conteudo ${aba.capa ? 'cheio' : ''}`, id: 'conteudo' });
  const bloqueio = estadoDosDados();
  const base = estado.base(visao);
  const filtros = base && !aba.capa ? barraFiltros() : null;
  // v29: comentários da equipe sobre esta tela (obra + mês), ao lado de "Atualizar dados".
  filtros?.querySelector('.info')?.append(botaoComentarios({ visao, aba }) ?? '');
  montar(raiz, cabecalho(visao, aba.id), filtros, conteudo);
  ajustarCabecalho(); // antes de montar a aba: as páginas medem a altura livre abaixo do cabeçalho
  if (estado.bruto?.aviso) conteudo.append(alerta('warning', 'Dados possivelmente desatualizados', estado.bruto.aviso));
  if (bloqueio || !base) return conteudo.append(bloqueio ?? carregando(8));
  if (!base.obras.length) return conteudo.append(alerta('info', 'Nenhuma obra liberada', 'Seu usuário ainda não tem obras liberadas. Fale com o Dev.'));
  const alvo = h('div');
  conteudo.append(alvo);
  try {
    await aba.render(alvo, { base, filtro: estado.filtro, visao, usuario: estado.usuario, abas: abasDaVisao(visao), telas: telasDaVisao(visao) });
  } catch (e) {
    console.error(e);
    montar(alvo, alerta('error', 'Erro ao montar a aba', e.message));
  }
}

async function paginaAdmin(secao, params = {}) {
  if (!pode(estado.usuario.papel, secao.capacidade)) return ir(rotaInicial());
  const alvo = h('div', { class: 'painel-admin' });
  montar(raiz, cabecalho(null, null), h('main', { class: 'conteudo' }, h('div', { class: 'admin' },
    h('aside', {}, h('div', { class: 'eyebrow' }, 'Administração'), h('h3', {}, 'Conteúdo da apresentação'),
      h('nav', { 'aria-label': 'Seções' }, secoesPermitidas()
        .map((s) => h('a', { href: `#/admin/${s.id}`, 'aria-current': s.id === (secao.dentroDe ?? secao.id) ? 'page' : null }, s.nome)))),
    alvo)));
  const bloqueio = estadoDosDados();
  // Papel Segurança não carrega os dados das apresentações, só as obras do cadastro (estado.carregarObrasSeguranca).
  const pronto = veApresentacoes() ? estado.bruto : estado.obrasSeguranca;
  if (bloqueio || !pronto) return montar(alvo, bloqueio ?? carregando(6));
  try {
    await secao.render(alvo, params);
  } catch (e) {
    montar(alvo, alerta('error', 'Erro ao montar a seção', e.message));
  }
}

function paginaSimples(render) {
  const alvo = h('main', { class: 'conteudo' });
  montar(raiz, cabecalho(null, null), alvo);
  render(alvo);
}

function desenhar() {
  if (!estado.usuario) return;
  const r = resolver();
  if (!r) return ir(rotaInicial());
  r.tratador(r.params);
}

/**
 * v29 — Cabeçalho responsivo: se as abas não cabem ao lado do logo e dos botões, descem para uma linha própria
 * (`.duas-linhas`, quebrando em mais linhas se preciso). A altura dessa área vira --menu-h, que as páginas
 * descontam da altura da tela. Vale para qualquer quantidade de abas (inclusive as Novas telas).
 */
function ajustarCabecalho() {
  const cabecalhoEl = document.querySelector('.app-header');
  const nav = cabecalhoEl?.querySelector('nav[aria-label="Abas da apresentação"]');
  const raizCss = document.documentElement.style;
  if (!nav) return raizCss.setProperty('--menu-h', '0px');
  cabecalhoEl.classList.remove('duas-linhas');
  const naoCabe = nav.scrollWidth > nav.clientWidth + 1 || nav.clientWidth < 120;
  cabecalhoEl.classList.toggle('duas-linhas', naoCabe);
  raizCss.setProperty('--menu-h', naoCabe ? `${nav.offsetHeight}px` : '0px');
}
let esperaCabecalho = 0;
window.addEventListener('resize', () => { cancelAnimationFrame(esperaCabecalho); esperaCabecalho = requestAnimationFrame(ajustarCabecalho); });
new MutationObserver(() => ajustarCabecalho()).observe(raiz, { childList: true });
// v40.7: a fonte da marca chega depois da primeira exibição (index.html); a largura das abas muda, então remede.
document.fonts?.ready.then(ajustarCabecalho).catch(() => {});

// ── Inicialização ────────────────────────────────────────────────────
async function iniciar() {
  const microsoft = retornoMicrosoft(); // v35: pop-up do portal ou erro na volta da Microsoft
  if (microsoft?.modo === 'popup' || microsoft?.modo === 'fim') return renderPopupMicrosoft(raiz, microsoft);
  const retorno = retornoDoEmail(); // link do convite / nova senha
  const aoEntrar = (usuario) => { estado.usuario = usuario; carregarTudo(); };
  montar(raiz, carregando(3));
  let sessao;
  try {
    sessao = await api.get('/auth/sessao');
  } catch (e) {
    return montar(raiz, h('main', { class: 'conteudo' }, alerta('error', 'Servidor indisponível', e.message)));
  }
  estado.convite = sessao.convite;
  estado.microsoft = Boolean(sessao.microsoft);
  if (retorno?.token) return renderDefinirSenha(raiz, { ...retorno, aoEntrar });
  if (!sessao.usuario) return renderLogin(raiz, { precisaConfigurar: sessao.precisaConfigurar, convite: sessao.convite, microsoft: estado.microsoft, aviso: retorno?.erro ?? microsoft?.erro, aoEntrar });
  estado.usuario = sessao.usuario;
  carregarTudo();
}

async function carregarTudo() {
  if (!caminhoAtual().startsWith('/') || caminhoAtual() === '/') ir(rotaInicial());
  desenhar();
  if (!veApresentacoes()) return estado.carregarObrasSeguranca();
  await Promise.all([estado.carregarDados(), carregarTelas()]);
  desenhar(); // as telas extras podem chegar depois dos dados: redesenha para o menu e a capa mostrarem
}

/** Relê as telas extras; devolve true se mudaram (para redesenhar só quando preciso). */
async function carregarTelas() {
  // v42.3: falha na releitura (rede, servidor acordando) mantém as telas já carregadas — antes zerava e elas sumiam do menu.
  const novas = await api.get('/telas').catch(() => telasExtras);
  const mudou = JSON.stringify(novas) !== JSON.stringify(telasExtras);
  telasExtras = novas;
  return mudou;
}

estado.ouvir(() => { if (!estado.carregando || !estado.bruto) desenhar(); });
// v40.7: a aba abre na hora com as telas extras já carregadas; a releitura vai em segundo plano e só
// redesenha se as telas mudaram (antes cada clique esperava a resposta de /telas para aparecer).
window.addEventListener('hashchange', () => {
  desenhar();
  const caminho = caminhoAtual();
  if (veApresentacoes() && /^\/(obra|cliente|admin\/telas)/.test(caminho)) {
    carregarTelas().then((mudou) => { if (mudou && caminhoAtual() === caminho) desenhar(); });
  }
});
window.addEventListener('sessao-expirada', () => {
  if (!estado.usuario) return;
  encerrarSessao();
  toast('warning', 'Sua sessão expirou', 'Entre novamente.');
  iniciar();
});

iniciar();
