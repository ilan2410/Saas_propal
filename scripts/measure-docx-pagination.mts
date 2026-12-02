/**
 * Mesure l'effet de `normalizeDocxLayout` sur de vrais fichiers Word : chaque variante
 * est convertie en PDF par DocuSeal (même moteur que l'aperçu et la signature), puis on
 * compte les pages et les pages quasi vides. Les PDF sont enregistrés pour comparaison.
 *
 * Usage : npx tsx scripts/measure-docx-pagination.mts <fichier.docx> [<fichier2.docx> …]
 * Clé : DOCUSEAL_TEST_KEY (environnement ou .env.local), région : DOCUSEAL_TEST_REGION (eu|us, défaut eu).
 * La clé n'est jamais affichée. Chaque modèle temporaire est archivé après conversion.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import PizZip from 'pizzip';
import { PDFParse } from 'pdf-parse';
import { convertPageBreakParagraphs, keepSmallTablesTogether, makeRowsUnsplittable } from '../lib/docuseal/docx-layout.ts';

const NEAR_EMPTY_CHARS = 80;
const HOSTS = { eu: 'https://api.docuseal.eu', us: 'https://api.docuseal.com' } as const;

function readKey(): string {
  if (process.env.DOCUSEAL_TEST_KEY) return process.env.DOCUSEAL_TEST_KEY;
  if (existsSync('.env.local')) {
    const line = readFileSync('.env.local', 'utf8').split(/\r?\n/).find((l) => l.startsWith('DOCUSEAL_TEST_KEY='));
    if (line) return line.slice(line.indexOf('=') + 1).trim().replace(/^['"]|['"]$/g, '');
  }
  throw new Error('DOCUSEAL_TEST_KEY introuvable (environnement ou .env.local).');
}

const region = (process.env.DOCUSEAL_TEST_REGION ?? 'eu') as keyof typeof HOSTS;
const base = HOSTS[region];
const key = readKey();

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${base}${path}`, { ...init, headers: { 'X-Auth-Token': key, 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
}

async function convert(name: string, docx: Uint8Array): Promise<Uint8Array> {
  const res = await api('/templates/docx', { method: 'POST', body: JSON.stringify({ name: `Mesure – ${name}`, documents: [{ name, file: Buffer.from(docx).toString('base64') }] }) });
  if (!res.ok) throw new Error(`Conversion refusée (${res.status})`);
  const template = (await res.json()) as { id: number; documents?: { url?: string }[] };
  try {
    const url = template.documents?.[0]?.url;
    if (!url) throw new Error('Aucun PDF renvoyé');
    const pdf = await fetch(url);
    if (!pdf.ok) throw new Error(`Téléchargement refusé (${pdf.status})`);
    return new Uint8Array(await pdf.arrayBuffer());
  } finally {
    await api(`/templates/${template.id}`, { method: 'DELETE' }).catch(() => {});
  }
}

function transform(docx: Uint8Array, rules: (xml: string) => string): Uint8Array {
  const zip = new PizZip(docx);
  zip.file('word/document.xml', rules(zip.file('word/document.xml')!.asText()));
  return zip.generate({ type: 'uint8array', compression: 'DEFLATE' });
}

async function measure(pdf: Uint8Array): Promise<{ pages: number; nearEmpty: number[] }> {
  const parser = new PDFParse({ data: pdf });
  const { pages } = await parser.getText();
  await parser.destroy();
  const nearEmpty = pages.filter((p) => p.text.replace(/\s+/g, '').length < NEAR_EMPTY_CHARS).map((p) => p.num);
  return { pages: pages.length, nearEmpty };
}

const variants: { label: string; apply: ((xml: string) => string) | null }[] = [
  { label: 'original', apply: null },
  { label: 'règles 1+3', apply: (x) => convertPageBreakParagraphs(makeRowsUnsplittable(x)) },
  ...[4, 8, 12].map((n) => ({ label: `règles 1-3 (maxRows=${n})`, apply: (x: string) => keepSmallTablesTogether(convertPageBreakParagraphs(makeRowsUnsplittable(x)), n) })),
];

const files = process.argv.slice(2);
if (files.length === 0) throw new Error('Usage : measure-docx-pagination.mts <fichier.docx> …');

for (const file of files) {
  const source = new Uint8Array(readFileSync(file));
  console.log(`\n${basename(file)}`);
  for (const { label, apply } of variants) {
    const docx = apply ? transform(source, apply) : source;
    const pdf = await convert(basename(file), docx);
    const { pages, nearEmpty } = await measure(pdf);
    const out = join(dirname(file), `mesure-${basename(file, '.docx')}-${label.replace(/[^\w]+/g, '_')}.pdf`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, pdf);
    console.log(`  ${label.padEnd(26)} ${String(pages).padStart(3)} pages, quasi vides : ${nearEmpty.length ? nearEmpty.join(', ') : 'aucune'}  →  ${out}`);
  }
}
