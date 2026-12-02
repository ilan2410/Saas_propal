import PizZip from 'pizzip';

/**
 * Retouche de pagination du Word envoyé en signature.
 *
 * Le prestataire convertit le Word en PDF avec un moteur qui ne pagine pas comme
 * Microsoft Word : tableaux coupés entre deux pages, pages quasi vides après un saut
 * de page forcé. On réécrit donc `word/document.xml` avec trois règles prudentes ;
 * en cas de moindre doute le fichier d'origine est renvoyé (jamais d'envoi bloqué).
 */

/** Un tableau d'au plus ce nombre de lignes reste d'un seul tenant. */
export const SMALL_TABLE_MAX_ROWS = 8;

const DOCUMENT_PART = 'word/document.xml';

// ── Règle 1 : lignes de tableau insécables ─────────────────────────────────

// <w:tr …> (pas <w:trPr>), éventuel <w:tblPrEx>, éventuel <w:trPr> (vide ou non).
const ROW_RE = /(<w:tr(?:\s[^>]*)?>)(\s*<w:tblPrEx>[\s\S]*?<\/w:tblPrEx>)?(\s*<w:trPr\/>|\s*<w:trPr>([\s\S]*?)<\/w:trPr>)?/g;

export function makeRowsUnsplittable(xml: string): string {
  return xml.replace(ROW_RE, (_all, open: string, ex: string | undefined, pr: string | undefined, inner: string | undefined) => {
    const head = open + (ex ?? '');
    if (pr === undefined) return `${head}<w:trPr><w:cantSplit/></w:trPr>`;
    if (inner === undefined) return `${head}<w:trPr><w:cantSplit/></w:trPr>`;
    if (/<w:cantSplit[\s/>]/.test(inner)) return _all;
    const ws = pr.match(/^\s*/)![0];
    return `${head}${ws}<w:trPr><w:cantSplit/>${inner}</w:trPr>`;
  });
}

// ── Aide : propriétés de paragraphe dans l'ordre OOXML ─────────────────────

type ParaProp = 'keepNext' | 'pageBreakBefore';

// Éléments qui doivent précéder la propriété dans <w:pPr>.
const PRECEDING: Record<ParaProp, string> = {
  keepNext: 'pStyle',
  pageBreakBefore: 'pStyle|keepNext|keepLines',
};

const PARA_OPEN = '<w:p(?:\\s[^>]*?)?(\\/)?>(\\s*<w:pPr\\/>|\\s*<w:pPr>([\\s\\S]*?)<\\/w:pPr>)?';

/** Ajoute `prop` au(x) paragraphe(s) ouvert(s) dans `xml` (le premier seulement si `firstOnly`). */
function addParagraphProp(xml: string, prop: ParaProp, firstOnly = false): string {
  const re = new RegExp(PARA_OPEN, firstOnly ? '' : 'g');
  const tag = `<w:${prop}/>`;
  const prefixRe = new RegExp(`^(?:\\s*<w:(?:${PRECEDING[prop]})(?:\\s[^>]*)?\\/>)*`);
  return xml.replace(re, (all: string, selfClose: string | undefined, pPr: string | undefined, inner: string | undefined) => {
    const open = all.slice(0, all.length - (pPr?.length ?? 0));
    if (selfClose) return `${open.slice(0, -2)}><w:pPr>${tag}</w:pPr></w:p>`;
    if (pPr === undefined) return `${open}<w:pPr>${tag}</w:pPr>`;
    if (inner === undefined) return `${open}<w:pPr>${tag}</w:pPr>`;
    if (new RegExp(`<w:${prop}[\\s/>]`).test(inner)) return all;
    const cut = inner.match(prefixRe)![0].length;
    const ws = pPr.match(/^\s*/)![0];
    return `${open}${ws}<w:pPr>${inner.slice(0, cut)}${tag}${inner.slice(cut)}</w:pPr>`;
  });
}

// ── Aide : repérage des tableaux de premier niveau ─────────────────────────

type Range = { start: number; end: number };
type TableInfo = Range & { rows: Range[] };

const TOKEN_RE = /<(\/?)w:(tbl|tr)(?=[\s>/])[^>]*>/g;

function topLevelTables(xml: string): TableInfo[] {
  const tables: TableInfo[] = [];
  let tblDepth = 0;
  let trDepth = 0;
  let current: TableInfo | null = null;
  let rowStart = -1;
  for (const m of xml.matchAll(TOKEN_RE)) {
    if (m[0].endsWith('/>')) continue;
    const closing = m[1] === '/';
    const idx = m.index!;
    if (m[2] === 'tbl') {
      if (!closing) {
        if (tblDepth === 0) current = { start: idx, end: -1, rows: [] };
        tblDepth++;
      } else {
        tblDepth--;
        if (tblDepth === 0 && current) {
          current.end = idx + m[0].length;
          tables.push(current);
          current = null;
        }
        if (tblDepth < 0) throw new Error('Tableaux déséquilibrés');
      }
    } else if (!closing) {
      if (tblDepth === 1 && trDepth === 0) rowStart = idx;
      trDepth++;
    } else {
      trDepth--;
      if (tblDepth === 1 && trDepth === 0 && current) current.rows.push({ start: rowStart, end: idx + m[0].length });
      if (trDepth < 0) throw new Error('Lignes déséquilibrées');
    }
  }
  if (tblDepth !== 0 || trDepth !== 0) throw new Error('Tableaux non refermés');
  return tables;
}

// ── Règle 3 : saut de page forcé → « nouvelle page avant » ─────────────────

const PAGE_BREAK_RUN = '<w:r(?:\\s[^>]*)?>(?:<w:rPr>(?:(?!<\\/w:rPr>)[\\s\\S])*<\\/w:rPr>)?<w:br w:type="page"\\/><\\/w:r>';
// Paragraphe dont l'unique contenu est un ou plusieurs sauts de page (et pas de saut de section).
const BREAK_PARAGRAPH = `<w:p(?:\\s[^>]*)?>(?:<w:pPr>(?:(?!<\\/w:pPr>|<w:sectPr)[\\s\\S])*<\\/w:pPr>)?(?:${PAGE_BREAK_RUN})+<\\/w:p>`;
const NEXT_BLOCK_RE = /^\s*(?:<w:p(?=[\s>/])|<w:tbl>)/;

export function convertPageBreakParagraphs(xml: string): string {
  const tables = topLevelTables(xml);
  const runRe = new RegExp(`(?:${BREAK_PARAGRAPH}\\s*)+`, 'g');
  const runs: Range[] = [];
  for (const m of xml.matchAll(runRe)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (tables.some((t) => start >= t.start && start < t.end)) continue;
    if (!NEXT_BLOCK_RE.test(xml.slice(end))) continue;
    runs.push({ start, end });
  }
  // De la fin vers le début pour garder valides les positions des sauts précédents.
  let out = xml;
  for (const { start, end } of runs.reverse()) {
    out = out.slice(0, start) + addParagraphProp(out.slice(end), 'pageBreakBefore', true);
  }
  return out;
}

// ── Règle 2 : petits tableaux d'un seul tenant ─────────────────────────────

export function keepSmallTablesTogether(xml: string, maxRows: number = SMALL_TABLE_MAX_ROWS): string {
  let out = xml;
  const rows = topLevelTables(xml)
    .filter((t) => t.rows.length > 1 && t.rows.length <= maxRows)
    .flatMap((t) => t.rows.slice(0, -1));
  for (const { start, end } of rows.reverse()) {
    out = out.slice(0, start) + addParagraphProp(out.slice(start, end), 'keepNext') + out.slice(end);
  }
  return out;
}

// ── Point d'entrée ─────────────────────────────────────────────────────────

export function normalizeDocxLayout(docx: Uint8Array): Uint8Array {
  try {
    const zip = new PizZip(docx);
    const part = zip.file(DOCUMENT_PART);
    if (!part) throw new Error(`${DOCUMENT_PART} introuvable`);
    const original = part.asText();
    let xml = makeRowsUnsplittable(original);
    xml = convertPageBreakParagraphs(xml);
    xml = keepSmallTablesTogether(xml);
    if (xml === original) return docx;
    zip.file(DOCUMENT_PART, xml);
    return zip.generate({ type: 'uint8array', compression: 'DEFLATE' });
  } catch (error) {
    console.error('Nettoyage de pagination du Word ignoré', error);
    return docx;
  }
}
