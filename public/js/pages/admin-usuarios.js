/**
 * Administração → Usuários (Dev e Planejamento): criar, mudar papel, desativar e redefinir senha.
 * v41.3: o Planejamento gerencia todos os papéis menos Dev — não vê Dev na lista de papéis nem edita/exclui usuários
 * Dev (o servidor também bloqueia).
 * Com o Supabase (`estado.convite`) o Dev não define senha: o usuário recebe um convite por e-mail e cria a sua.
 * v26: para o papel Viewer, escolhe quais obras (todas ou só as marcadas) e qual apresentação (Obra, Cliente ou
 * ambas) a pessoa vê — regras em domain/acesso.js, aplicadas pelo servidor.
 * v41.2: para o papel Obra, só as obras vinculadas (sempre a lista marcada; nenhuma = não vê nenhuma obra) —
 * a apresentação é sempre a Obra.
 * v42: Coordenador/Gerente — para ele, a lista e a escolha do papel trazem só usuários Obra com alguma obra dele, e a lista
 * de obras só as dele (as de outros responsáveis ficam gravadas, fora da lista). Excluir/desativar só quem não tem obra
 * de outro responsável. Para o papel Coordenador/Gerente, só a lista de obras (vê Obra e Cliente).
 * v35: tipo de login — conta Microsoft (padrão, Office 365) ou senha do app (quem não tem conta no 365, ex.: clientes).
 * Com o login Microsoft ativo, quem é "Microsoft" não tem senha nem convite no app.
 */
import { api } from '../core/api.js';
import { h, montar } from '../core/dom.js';
import { fmtDataHora } from '../core/formato.js';
import { estado } from '../core/estado.js';
import { APRESENTACOES, dividirObras, obrasGeridas, podeGerenciarUsuario, podeRemoverUsuario } from '../domain/acesso.js';
import { semAcento } from '../domain/normalizar.js';
import { PAPEIS, podeGerenciarPapel } from '../domain/permissoes.js';
import { abrirModal, alerta, badge, botaoAcao, campo, carregando, confirmar, toast } from '../ui/componentes.js';

export async function renderAdminUsuarios(alvo) {
  let termo = ''; // v42.1: busca pelo nome — continua aplicada quando a lista recarrega (salvar/excluir)
  const desenhar = async () => {
    montar(alvo, carregando(4));
    let usuarios;
    try {
      usuarios = await api.get('/usuarios');
    } catch (e) {
      return montar(alvo, alerta('error', 'Erro ao carregar', e.message));
    }
    const corpo = h('tbody');
    const filtrar = () => {
      const texto = semAcento(termo.trim());
      const visiveis = usuarios.filter((u) => semAcento(u.nome).includes(texto));
      montar(corpo, visiveis.length ? visiveis.map(linha) : h('tr', {}, h('td', { class: 'muted', colspan: 8 }, 'Nenhum usuário encontrado.')));
    };
    const busca = h('input', { type: 'search', class: 'busca-usuarios', value: termo, placeholder: 'Buscar pelo nome', autocomplete: 'off', 'aria-label': 'Buscar usuário pelo nome', oninput: (e) => { termo = e.target.value; filtrar(); } });
    const linha = (u) => h('tr', {},
      h('td', { class: 'first' }, u.nome),
      h('td', { class: 'esq' }, u.email),
      h('td', { class: 'esq' }, PAPEIS[u.papel]?.nome ?? u.papel),
      h('td', { class: 'esq' }, resumoAcesso(u)),
      h('td', { class: 'esq' }, TIPOS_LOGIN[tipoLogin(u)]),
      h('td', {}, situacao(u)),
      h('td', { class: 'muted' }, fmtDataHora(u.ultimoAcesso)),
      h('td', { class: 'acoes' },
        gerenciavel(u) ? h('button', { class: 'btn ghost sm', type: 'button', onclick: () => abrirForm(u, desenhar) }, 'Editar') : null,
        u.id !== estado.usuario.id && podeRemoverUsuario(estado.usuario, u) ? h('button', { class: 'btn ghost sm', type: 'button', onclick: async () => {
          if (!(await confirmar('Excluir usuário?', `${u.nome} perderá o acesso.`, { rotulo: 'Excluir', perigo: true }))) return;
          await api.del(`/usuarios/${u.id}`);
          toast('success', 'Usuário excluído');
          desenhar();
        } }, 'Excluir') : null));
    filtrar();
    montar(alvo,
      h('div', { class: 'titulo-pagina' },
        h('div', {}, h('h1', {}, 'Usuários'), h('p', {}, Object.values(PAPEIS).map((p) => `${p.nome}: ${p.descricao}`).join(' · '))),
        h('div', { class: 'row' }, busca,
          h('button', { class: 'btn primary', type: 'button', onclick: () => abrirForm({}, desenhar) }, 'Novo usuário'))),
      h('div', { class: 'sheet' }, h('table', { class: 'lista-admin' },
        h('thead', {}, h('tr', {}, h('th', { class: 'first' }, 'Nome'), h('th', {}, 'E-mail'), h('th', {}, 'Papel'), h('th', {}, 'Acesso'), h('th', {}, 'Login'), h('th', {}, 'Situação'), h('th', {}, 'Último acesso'), h('th', {}))),
        corpo)));
  };
  await desenhar();
}

const gerenciavel = (u) => podeGerenciarUsuario(estado.usuario, u);
/** Papéis com só a lista de obras (nenhuma marcada = não vê nenhuma obra, nunca "Todas"). */
const SO_LISTA = ['obra', 'coordenador'];

function situacao(u) {
  if (!u.ativo) return badge('Inativo', 'neutral');
  return estado.convite && !u.ultimoAcesso && !usaMicrosoft(tipoLogin(u)) ? badge('Convite enviado', 'warning') : badge('Ativo', 'success');
}

// v35 — tipo de login (campo ausente = conta Microsoft, como no servidor)
const TIPOS_LOGIN = { microsoft: 'Conta Microsoft', senha: 'Senha do app' };
const tipoLogin = (u) => (u.login === 'senha' ? 'senha' : 'microsoft');
const usaMicrosoft = (tipo) => estado.microsoft && tipo === 'microsoft';

/** "Todas as obras · Obra e Cliente", "2 obras · Somente Cliente"… (só Viewer, Obra e Coordenador/Gerente são restritos). */
function resumoAcesso(u) {
  const contar = (n) => (n === 1 ? '1 obra' : n ? `${n} obras` : 'Nenhuma obra');
  if (u.papel === 'obra') return `${contar(u.obras?.length ?? 0)} · ${APRESENTACOES.obra}`;
  if (u.papel === 'coordenador') return `${contar(u.obras?.length ?? 0)} · ${APRESENTACOES.ambas}`;
  if (u.papel !== 'viewer') return h('span', { class: 'muted' }, 'Tudo');
  const obras = Array.isArray(u.obras) ? contar(u.obras.length) : 'Todas as obras';
  return `${obras} · ${APRESENTACOES[u.apresentacoes] ?? APRESENTACOES.ambas}`;
}

/**
 * Obras e apresentação liberadas: "Todas as obras" (inclui as que entrarem depois) ou só as marcadas, agrupadas
 * por cliente com uma caixa que marca/desmarca o cliente inteiro.
 */
function seletorAcesso(inicial) {
  const geridas = obrasGeridas(estado.usuario); // Coordenador/Gerente: só as obras dele
  const obras = (estado.base('obra')?.obras ?? []).filter((o) => !geridas || geridas.has(o.chave));
  const { minhas, outras } = dividirObras(estado.usuario, inicial);
  const marcadas = new Set(minhas);
  const conhecidas = new Set(obras.map((o) => o.chave));
  const apresentacoes = h('select', { 'aria-label': 'Apresentação' }, Object.entries(APRESENTACOES).map(([k, nome]) => h('option', { value: k, selected: k === (inicial.apresentacoes ?? 'ambas') }, nome)));
  const nomeRadio = `obras-${Math.random().toString(36).slice(2)}`;
  const todas = h('input', { type: 'radio', name: nomeRadio, checked: !Array.isArray(inicial.obras), onchange: () => atualizar() });
  const selecionadas = h('input', { type: 'radio', name: nomeRadio, checked: Array.isArray(inicial.obras), onchange: () => atualizar() });
  const contagem = h('small', { class: 'muted' });
  const lista = h('div', { class: 'acesso-obras', role: 'group', 'aria-label': 'Obras liberadas' });

  const grupos = new Map();
  for (const o of obras) {
    const g = o.cliente ?? 'Sem cliente';
    if (!grupos.has(g)) grupos.set(g, []);
    grupos.get(g).push(o);
  }
  const desenharLista = () => montar(lista, [...grupos].map(([cliente, membros]) => {
    const n = membros.filter((o) => marcadas.has(o.chave)).length;
    const doCliente = h('input', { type: 'checkbox', checked: n === membros.length, onchange: (e) => {
      for (const o of membros) e.target.checked ? marcadas.add(o.chave) : marcadas.delete(o.chave);
      desenharLista();
    } });
    doCliente.indeterminate = n > 0 && n < membros.length;
    return h('div', { class: 'acesso-cliente' },
      h('label', { class: 'check' }, doCliente, h('b', {}, cliente), h('small', { class: 'muted' }, `${membros.length}`)),
      h('div', { class: 'acesso-membros' }, membros.map((o) => h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: marcadas.has(o.chave), onchange: (e) => { e.target.checked ? marcadas.add(o.chave) : marcadas.delete(o.chave); desenharLista(); } }),
        o.nome))));
  }));
  let papel = 'viewer';
  const soMarcadas = () => SO_LISTA.includes(papel) || selecionadas.checked; // Obra e Coordenador nunca têm "Todas as obras"
  const atualizar = () => {
    lista.hidden = !soMarcadas();
    contagem.textContent = soMarcadas() ? `${[...marcadas].filter((c) => conhecidas.has(c)).length} de ${obras.length} obras marcadas — nenhuma marcada = não vê nenhuma obra.` : 'Inclui as obras que entrarem depois na planilha.';
  };
  desenharLista();

  const legenda = h('legend', {});
  const campoApresentacao = campo('Apresentação', apresentacoes);
  const escolha = h('div', { class: 'row' },
    h('label', { class: 'check' }, todas, 'Todas as obras'),
    h('label', { class: 'check' }, selecionadas, 'Somente as obras selecionadas'));
  const deOutros = outras.length ? h('small', { class: 'muted' }, `Também vinculado a ${outras.length === 1 ? '1 obra' : `${outras.length} obras`} de outro responsável (continua como está).`) : null;
  const elemento = h('fieldset', { class: 'acesso-usuario stack' }, legenda, campoApresentacao, escolha, contagem, lista, deOutros);
  return {
    elemento,
    /**
     * Viewer, Obra e Coordenador/Gerente têm acesso por obra; Obra e Coordenador, só a lista (Obra: apresentação Obra;
     * Coordenador: Obra e Cliente) e nada de "Todas".
     */
    mostrarPara(novo) {
      papel = novo;
      elemento.hidden = papel !== 'viewer' && !SO_LISTA.includes(papel);
      legenda.textContent = { obra: 'Obras da equipe', coordenador: 'Obras do coordenador/gerente' }[papel] ?? 'Acesso do Viewer';
      elemento.setAttribute('aria-label', legenda.textContent);
      campoApresentacao.hidden = escolha.hidden = SO_LISTA.includes(papel);
      atualizar();
    },
    // Obras marcadas que sumiram da planilha continuam gravadas (voltam a valer se a obra reaparecer).
    valor: () => (SO_LISTA.includes(papel)
      ? { obras: [...marcadas], apresentacoes: papel === 'obra' ? 'obra' : 'ambas' }
      : { obras: selecionadas.checked ? [...marcadas] : null, apresentacoes: apresentacoes.value }),
  };
}

function abrirForm(inicial, aoSalvar) {
  const editando = Boolean(inicial.id);
  const erro = h('div');
  const nome = h('input', { value: inicial.nome ?? '', autocomplete: 'off' });
  const email = h('input', { type: 'email', value: inicial.email ?? '', disabled: editando, autocomplete: 'off' });
  const papel = h('select', {}, Object.entries(PAPEIS).filter(([k]) => podeGerenciarPapel(estado.usuario.papel, k))
    .map(([k, p]) => h('option', { value: k, selected: k === (inicial.papel ?? 'viewer') }, p.nome)));
  const senha = h('input', { type: 'password', autocomplete: 'new-password', placeholder: editando ? 'Deixe vazio para manter' : 'Mínimo de 8 caracteres' });
  // v42: o Coordenador/Gerente não desativa quem também tem obras de outro responsável (o servidor também bloqueia).
  const ativo = h('input', { type: 'checkbox', checked: inicial.ativo !== false, disabled: editando && inicial.ativo !== false && !podeRemoverUsuario(estado.usuario, inicial) });
  const tipoInicial = tipoLogin(inicial);
  const login = h('select', {}, Object.entries(TIPOS_LOGIN).map(([k, rotulo]) => h('option', { value: k, selected: k === tipoInicial }, k === 'microsoft' ? `${rotulo} (Office 365)` : `${rotulo} (sem conta 365)`)));
  const acessoPorObra = seletorAcesso(inicial);
  const mostrarAcesso = () => acessoPorObra.mostrarPara(papel.value);
  papel.addEventListener('change', mostrarAcesso);
  mostrarAcesso();
  const acesso = estado.convite
    ? (editando
      ? botaoAcao('Reenviar e-mail de acesso', async () => {
        montar(erro);
        try {
          await api.post(`/usuarios/${inicial.id}/acesso`);
          toast('success', 'E-mail enviado', `Link para ${inicial.email} criar a senha.`);
        } catch (e) {
          montar(erro, alerta('error', 'Não foi possível enviar', e.message));
        }
      })
      : alerta('info', 'Convite por e-mail', 'A pessoa recebe um e-mail com o link para criar a própria senha.'))
    : campo(editando ? 'Nova senha' : 'Senha inicial', senha, 'Combine a senha com a pessoa por um canal seguro.');
  const avisoMicrosoft = alerta('info', 'Entra com a conta Microsoft', 'Usa o e-mail e a senha do Office 365 — o app não guarda senha nem envia convite.');
  const blocoAcesso = h('div', {}, acesso);
  const mostrarLogin = () => {
    const microsoft = usaMicrosoft(login.value);
    blocoAcesso.hidden = microsoft;
    avisoMicrosoft.hidden = !microsoft;
  };
  login.addEventListener('change', mostrarLogin);
  mostrarLogin();
  const m = abrirModal({
    titulo: editando ? `Editar ${inicial.nome}` : 'Novo usuário',
    conteudo: h('div', { class: 'stack' }, erro,
      campo('Nome', nome), campo('E-mail', email), campo('Papel', papel), acessoPorObra.elemento,
      campo('Tipo de login', login, 'Senha do app: só para quem não tem conta no Office 365 (ex.: clientes).'), avisoMicrosoft, blocoAcesso,
      editando ? h('label', { class: 'check' }, ativo, 'Usuário ativo') : null),
    acoes: [
      h('button', { class: 'btn ghost', type: 'button', onclick: () => m.fechar() }, 'Cancelar'),
      botaoAcao('Salvar', async () => {
        montar(erro);
        try {
          const liberado = ['viewer', ...SO_LISTA].includes(papel.value) ? acessoPorObra.valor() : {}; // os outros papéis veem tudo
          const comSenha = !usaMicrosoft(login.value);
          const tipo = login.value !== tipoInicial ? { login: login.value } : {}; // só envia se mudou
          if (editando) await api.put(`/usuarios/${inicial.id}`, { nome: nome.value, papel: papel.value, ativo: ativo.checked, ...liberado, ...tipo, ...(comSenha && senha.value ? { senha: senha.value } : {}) });
          else await api.post('/usuarios', { nome: nome.value, email: email.value, papel: papel.value, login: login.value, ...liberado, ...(estado.convite || !comSenha ? {} : { senha: senha.value }) });
          m.fechar();
          toast('success', 'Usuário salvo', !editando && estado.convite && comSenha ? `Convite enviado para ${email.value}.` : null);
          aoSalvar();
        } catch (e) {
          montar(erro, alerta('error', 'Não foi possível salvar', e.message));
        }
      }, 'btn primary'),
    ],
  });
}
