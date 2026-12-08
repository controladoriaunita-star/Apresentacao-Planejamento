-- ─────────────────────────────────────────────────────────────────────────────
-- v41.2 — Papel "Obra" (equipe de obra): só a apresentação Obra das obras vinculadas a ele (coluna `obras`,
-- migration 005) e as fotos do Acompanhamento Fotográfico dessas obras (public/js/domain/permissoes.js e
-- acesso.js). Amplia a lista de papéis aceitos na tabela `perfis`.
--
-- Para o papel Obra, `obras` null ou vazio = nenhuma obra (um usuário Obra sem obras vinculadas não vê nada).
--
-- Rodar uma vez no SQL Editor do Supabase, depois do 008 e ANTES de publicar (é idempotente).
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.perfis drop constraint if exists perfis_papel_check;
alter table public.perfis
  add constraint perfis_papel_check check (papel in ('dev', 'planejamento', 'seguranca', 'obra', 'viewer'));
