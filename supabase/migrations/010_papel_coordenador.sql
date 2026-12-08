-- ─────────────────────────────────────────────────────────────────────────────
-- v42 — Papel "Coordenador/Gerente": apresentações Obra e Cliente só das obras vinculadas a ele (coluna `obras`,
-- migration 005), as fotos dessas obras e os usuários de papel Obra dessas obras (public/js/domain/permissoes.js e
-- acesso.js). Amplia a lista de papéis aceitos na tabela `perfis`.
--
-- Para o Coordenador/Gerente, `obras` null ou vazio = nenhuma obra (como o papel Obra).
--
-- Rodar uma vez no SQL Editor do Supabase, depois do 009 e ANTES de publicar (é idempotente).
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.perfis drop constraint if exists perfis_papel_check;
alter table public.perfis
  add constraint perfis_papel_check check (papel in ('dev', 'planejamento', 'seguranca', 'coordenador', 'obra', 'viewer'));
