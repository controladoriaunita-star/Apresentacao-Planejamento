/**
 * v40.7 — Lista de `<link rel="modulepreload">` do public/index.html.
 *
 * Sem build, o navegador só descobre um módulo depois de baixar quem o importa (main → páginas → ui → domain →
 * core): várias idas e voltas ao servidor em sequência. Com todos os módulos estáticos listados no HTML, ele baixa
 * tudo em paralelo logo no início. Imports dinâmicos (`import('...')`) ficam de fora: continuam sob demanda.
 *
 *   npm run preload   → atualiza o bloco entre os marcadores do index.html
 *   npm run check     → reprova se o bloco estiver desatualizado
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PUBLICO = join(RAIZ, 'public');
const ENTRADA = join(PUBLICO, 'js', 'main.js');
export const INDEX = join(PUBLICO, 'index.html');
const INICIO = '<!-- modulepreload:inicio (gerado por `npm run preload`; não editar à mão) -->';
const FIM = '<!-- modulepreload:fim -->';
const IMPORT = /^\s*(?:import|export)\b[^'"]*?(?:\bfrom\s+)?['"](\.{1,2}\/[^'"]+)['"]/gm;

/** Módulos importados estaticamente a partir de main.js (exceto ele, que já está no <script>), em ordem estável. */
export function modulosEstaticos() {
  const vistos = new Set();
  const visitar = (arquivo) => {
    if (vistos.has(arquivo)) return;
    vistos.add(arquivo);
    for (const [, alvo] of readFileSync(arquivo, 'utf8').matchAll(IMPORT)) visitar(resolve(dirname(arquivo), alvo));
  };
  visitar(ENTRADA);
  vistos.delete(ENTRADA);
  return [...vistos].map((a) => relative(PUBLICO, a).replaceAll('\\', '/')).sort();
}

/** Bloco esperado no index.html (com a indentação do <head>). */
export function blocoPreload() {
  return [INICIO, ...modulosEstaticos().map((m) => `<link rel="modulepreload" href="${m}" />`), FIM].map((l) => `  ${l}`).join('\n');
}

/** Trecho atual do index.html entre os marcadores (ou null se não houver). */
export function blocoAtual(html = readFileSync(INDEX, 'utf8')) {
  const i = html.indexOf(INICIO);
  const f = html.indexOf(FIM);
  if (i < 0 || f < 0) return null;
  const inicioLinha = html.lastIndexOf('\n', i) + 1;
  return html.slice(inicioLinha, f + FIM.length);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const html = readFileSync(INDEX, 'utf8');
  const atual = blocoAtual(html);
  if (atual === null) throw new Error(`Marcadores do modulepreload não encontrados em ${INDEX}.`);
  writeFileSync(INDEX, html.replace(atual, blocoPreload()));
  console.log(`✔ index.html: ${modulosEstaticos().length} módulos em modulepreload`);
}
