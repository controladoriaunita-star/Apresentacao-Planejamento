/**
 * Papéis e capacidades — fonte única usada pelo servidor (bloqueio) e pelo front (o que mostrar).
 *
 * - dev: visão de todo o projeto (inclui usuários e diagnóstico das fontes);
 * - planejamento: cadastra fotos, TxC, arquivos, telas da apresentação Cliente, o cadastro das obras e (v41.3) os
 *   usuários, menos os de papel Dev;
 * - seguranca: só a Administração → Segurança do Trabalho (acidentes) e o Dashboard Segurança;
 * - obra (v41.2): equipe de obra — só a apresentação Obra das obras vinculadas a ela (acesso.js) e as fotos do
 *   Acompanhamento Fotográfico dessas obras (cadastra, edita e exclui);
 * - viewer: só visualiza as abas das apresentações.
 */
export const PAPEIS = Object.freeze({
  dev: { nome: 'Dev', descricao: 'Acesso total, inclusive usuários e diagnóstico' },
  planejamento: { nome: 'Planejamento', descricao: 'Cadastra fotos, TxC, arquivos, telas do cliente e usuários (menos Dev)' },
  seguranca: { nome: 'Segurança', descricao: 'Somente os dados e o dashboard de Segurança do Trabalho' },
  obra: { nome: 'Obra', descricao: 'Apresentação Obra e fotos das obras vinculadas' },
  viewer: { nome: 'Viewer', descricao: 'Somente visualiza as apresentações' },
});

export const CAPACIDADES = Object.freeze({
  conta: 'conta', // minha conta (trocar a própria senha) — todo usuário logado
  ver: 'ver', // abrir as apresentações
  verSeguranca: 'verSeguranca', // ler acidentes e indicadores (aba da apresentação e Administração → Segurança)
  editarSeguranca: 'editarSeguranca', // Administração → Segurança do Trabalho e Dashboard Segurança
  editarFotos: 'editarFotos', // fotos do Acompanhamento Fotográfico (papel Obra: só das obras vinculadas)
  editarConteudo: 'editarConteudo', // TxC, telas do cliente, cadastro de obras, atualizar dados
  exportarPdf: 'exportarPdf', // "Exportar PDF" da apresentação Cliente (material enviado ao cliente)
  gerenciarUsuarios: 'gerenciarUsuarios', // Administração → Usuários (Planejamento: menos os de papel Dev — podeGerenciarPapel)
  administrar: 'administrar', // diagnóstico, layout e nomes de colunas; usuários de qualquer papel
});

const C = CAPACIDADES;
const MATRIZ = {
  dev: [C.conta, C.ver, C.verSeguranca, C.editarSeguranca, C.editarFotos, C.editarConteudo, C.exportarPdf, C.gerenciarUsuarios, C.administrar],
  planejamento: [C.conta, C.ver, C.verSeguranca, C.editarSeguranca, C.editarFotos, C.editarConteudo, C.exportarPdf, C.gerenciarUsuarios],
  seguranca: [C.conta, C.verSeguranca, C.editarSeguranca],
  obra: [C.conta, C.ver, C.verSeguranca, C.editarFotos],
  viewer: [C.conta, C.ver, C.verSeguranca],
};

/** `capacidade` também aceita uma lista: basta ter uma delas. */
export function pode(papel, capacidade) {
  return [].concat(capacidade).some((c) => Boolean(MATRIZ[papel]?.includes(c)));
}

/** Capacidade que edita mídias do `tipo`: fotos têm a própria (papel Obra); TxC segue com o conteúdo. */
export const capacidadeMidia = (tipo) => (tipo === 'foto' ? C.editarFotos : C.editarConteudo);

export const papelValido = (papel) => Object.hasOwn(PAPEIS, papel);

/**
 * v41.3 — Quem gerencia usuários pode criar, editar ou excluir um usuário de papel `alvo`? O Dev, qualquer um; os
 * demais (Planejamento), todos menos o Dev — ninguém dá a outro (nem a si) mais acesso do que tem.
 */
export function podeGerenciarPapel(papel, alvo) {
  if (!pode(papel, C.gerenciarUsuarios) || !papelValido(alvo)) return false;
  return pode(papel, C.administrar) || alvo !== 'dev';
}
