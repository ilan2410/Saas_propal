import { afterEach, describe, expect, it, vi } from 'vitest';
import PizZip from 'pizzip';
import { convertPageBreakParagraphs, keepSmallTablesTogether, makeRowsUnsplittable, normalizeDocxLayout } from './docx-layout';

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

function docxWith(bodyXml: string, extra: Record<string, string> = {}): Uint8Array {
  const zip = new PizZip();
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${bodyXml}</w:body></w:document>`);
  for (const [name, content] of Object.entries(extra)) zip.file(name, content);
  return zip.generate({ type: 'uint8array' });
}

function bodyOf(docx: Uint8Array): string {
  const xml = new PizZip(docx).file('word/document.xml')!.asText();
  return xml.slice(xml.indexOf('<w:body>') + 8, xml.lastIndexOf('</w:body>'));
}

const p = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
const row = (...cells: string[]) => `<w:tr>${cells.map((c) => `<w:tc>${c}</w:tc>`).join('')}</w:tr>`;
const table = (...rows: string[]) => `<w:tbl><w:tblPr/>${rows.join('')}</w:tbl>`;
const BREAK = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
const count = (s: string, sub: string) => s.split(sub).length - 1;

afterEach(() => vi.restoreAllMocks());

describe('lignes insécables', () => {
  it('ajoute cantSplit à chaque ligne de tableau', () => {
    const out = makeRowsUnsplittable(table(row(p('a')), row(p('b'))));
    expect(count(out, '<w:tr><w:trPr><w:cantSplit/></w:trPr>')).toBe(2);
  });

  it('insère cantSplit avant trHeight dans un trPr existant, une seule fois', () => {
    const src = `<w:tr><w:trPr><w:trHeight w:val="400"/></w:trPr><w:tc>${p('a')}</w:tc></w:tr>`;
    const out = makeRowsUnsplittable(src);
    expect(out).toContain('<w:trPr><w:cantSplit/><w:trHeight w:val="400"/></w:trPr>');
    expect(count(makeRowsUnsplittable(out), '<w:cantSplit')).toBe(1);
  });

  it('place trPr après tblPrEx', () => {
    const out = makeRowsUnsplittable('<w:tr><w:tblPrEx><w:jc w:val="left"/></w:tblPrEx><w:tc/></w:tr>');
    expect(out).toContain('</w:tblPrEx><w:trPr><w:cantSplit/></w:trPr><w:tc/>');
  });

  it('remplit un trPr vide', () => {
    expect(makeRowsUnsplittable('<w:tr><w:trPr/><w:tc/></w:tr>')).toContain('<w:trPr><w:cantSplit/></w:trPr><w:tc/>');
  });

  it('traite les tableaux imbriqués', () => {
    const out = makeRowsUnsplittable(table(row(table(row(p('x'))))));
    expect(count(out, '<w:cantSplit/>')).toBe(2);
  });

  it('renvoie les octets d’origine si le fichier n’est pas un docx', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad = new Uint8Array([1, 2, 3]);
    expect(normalizeDocxLayout(bad)).toEqual(bad);
    expect(spy).toHaveBeenCalled();
  });

  it('ne touche pas aux autres parties du zip', () => {
    const header = '<w:hdr><w:tr><w:tc/></w:tr></w:hdr>';
    const out = normalizeDocxLayout(docxWith(table(row(p('a'))), { 'word/header1.xml': header }));
    expect(new PizZip(out).file('word/header1.xml')!.asText()).toBe(header);
    expect(bodyOf(out)).toContain('<w:cantSplit/>');
  });
});

describe('sauts de page forcés', () => {
  it('retire le paragraphe de saut et marque le paragraphe suivant', () => {
    const out = convertPageBreakParagraphs(BREAK + p('Suite'));
    expect(out).not.toContain('w:br');
    expect(out).toBe('<w:p><w:pPr><w:pageBreakBefore/></w:pPr><w:r><w:t>Suite</w:t></w:r></w:p>');
  });

  it('insère pageBreakBefore après pStyle et keepNext', () => {
    const next = '<w:p><w:pPr><w:pStyle w:val="T1"/><w:keepNext/><w:jc w:val="left"/></w:pPr><w:r><w:t>S</w:t></w:r></w:p>';
    expect(convertPageBreakParagraphs(BREAK + next)).toContain('<w:pPr><w:pStyle w:val="T1"/><w:keepNext/><w:pageBreakBefore/><w:jc w:val="left"/></w:pPr>');
  });

  it('ne duplique pas pageBreakBefore', () => {
    const next = '<w:p><w:pPr><w:pageBreakBefore/></w:pPr><w:r><w:t>S</w:t></w:r></w:p>';
    expect(count(convertPageBreakParagraphs(BREAK + next), '<w:pageBreakBefore/>')).toBe(1);
  });

  it('marque le premier paragraphe de la première cellule quand un tableau suit', () => {
    const out = convertPageBreakParagraphs(BREAK + table(row(p('a'), p('b')), row(p('c'))));
    expect(out.startsWith('<w:tbl>')).toBe(true);
    expect(count(out, '<w:pageBreakBefore/>')).toBe(1);
    expect(out.indexOf('<w:pageBreakBefore/>')).toBeLessThan(out.indexOf('>a<'));
  });

  it('laisse intact un saut au milieu d’un paragraphe de texte', () => {
    const mid = '<w:p><w:r><w:t>A</w:t></w:r><w:r><w:br w:type="page"/></w:r><w:r><w:t>B</w:t></w:r></w:p>';
    expect(convertPageBreakParagraphs(mid + p('C'))).toBe(mid + p('C'));
  });

  it('laisse intact un saut dans une cellule de tableau', () => {
    const src = table(row(BREAK + p('x'))) + p('après');
    expect(convertPageBreakParagraphs(src)).toBe(src);
  });

  it('deux sauts consécutifs donnent un seul pageBreakBefore', () => {
    const out = convertPageBreakParagraphs(BREAK + BREAK + p('Suite'));
    expect(out).not.toContain('w:br');
    expect(count(out, '<w:pageBreakBefore/>')).toBe(1);
  });

  it('laisse intact un saut final sans paragraphe suivant', () => {
    const src = p('Fin') + BREAK + '<w:sectPr/>';
    expect(convertPageBreakParagraphs(src)).toBe(src);
  });

  it('ne retire pas un paragraphe portant un saut de section', () => {
    const sect = '<w:p><w:pPr><w:sectPr/></w:pPr><w:r><w:br w:type="page"/></w:r></w:p>';
    expect(convertPageBreakParagraphs(sect + p('S'))).toBe(sect + p('S'));
  });

  it('ne supprime pas le texte situé avant un saut dont le run porte un rPr', () => {
    const styled = '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Gras</w:t></w:r></w:p>';
    const breakWithProps = '<w:p><w:r><w:rPr><w:b/></w:rPr><w:br w:type="page"/></w:r></w:p>';
    const out = convertPageBreakParagraphs(styled + p('Milieu') + breakWithProps + p('Suite'));
    expect(out).toContain('Gras');
    expect(out).toContain('Milieu');
    expect(out).not.toContain('w:br');
    expect(count(out, '<w:pageBreakBefore/>')).toBe(1);
  });

  it('marque un paragraphe vide auto-fermé', () => {
    expect(convertPageBreakParagraphs(BREAK + '<w:p/>')).toBe('<w:p><w:pPr><w:pageBreakBefore/></w:pPr></w:p>');
  });
});

describe('petits tableaux d’un seul tenant', () => {
  it('ajoute keepNext aux paragraphes de toutes les lignes sauf la dernière', () => {
    const out = keepSmallTablesTogether(table(row(p('1')), row(p('2')), row(p('3'))));
    expect(out).toContain('<w:pPr><w:keepNext/></w:pPr><w:r><w:t>1<');
    expect(out).toContain('<w:pPr><w:keepNext/></w:pPr><w:r><w:t>2<');
    expect(out).not.toContain('<w:pPr><w:keepNext/></w:pPr><w:r><w:t>3<');
  });

  it('laisse intact un tableau de plus de maxRows lignes', () => {
    const src = table(...Array.from({ length: 9 }, (_, i) => row(p(String(i)))));
    expect(keepSmallTablesTogether(src, 8)).toBe(src);
  });

  it('tableau de 100 lignes : aucun keepNext', () => {
    const src = table(...Array.from({ length: 100 }, (_, i) => row(p(String(i)))));
    expect(keepSmallTablesTogether(src)).toBe(src);
  });

  it('insère keepNext après pStyle et avant keepLines', () => {
    const para = '<w:p><w:pPr><w:pStyle w:val="T"/><w:keepLines/></w:pPr><w:r><w:t>a</w:t></w:r></w:p>';
    const out = keepSmallTablesTogether(table(row(para), row(p('b'))));
    expect(out).toContain('<w:pPr><w:pStyle w:val="T"/><w:keepNext/><w:keepLines/></w:pPr>');
  });

  it('ne duplique pas keepNext', () => {
    const para = '<w:p><w:pPr><w:keepNext/></w:pPr><w:r><w:t>a</w:t></w:r></w:p>';
    expect(count(keepSmallTablesTogether(table(row(para), row(p('b')))), '<w:keepNext/>')).toBe(1);
  });

  it('ignore les tableaux imbriqués dans le décompte des lignes', () => {
    const nested = table(row(p('n1')), row(p('n2')));
    const out = keepSmallTablesTogether(table(row(nested), row(p('fin'))));
    expect(out).not.toContain('<w:pPr><w:keepNext/></w:pPr><w:r><w:t>fin');
    expect(out).toContain('<w:keepNext/>');
  });

  it('un tableau d’une seule ligne n’est pas modifié', () => {
    const src = table(row(p('seule')));
    expect(keepSmallTablesTogether(src)).toBe(src);
  });
});

describe('normalizeDocxLayout', () => {
  const body = p('Intro') + BREAK + table(row(p('a')), row(p('b'))) + p('Fin');

  it('applique les trois règles', () => {
    const out = bodyOf(normalizeDocxLayout(docxWith(body)));
    expect(out).not.toContain('w:br');
    expect(count(out, '<w:cantSplit/>')).toBe(2);
    expect(out).toContain('<w:pageBreakBefore/>');
    expect(out).toContain('<w:keepNext/>');
  });

  it('est idempotent', () => {
    const once = normalizeDocxLayout(docxWith(body));
    expect(bodyOf(normalizeDocxLayout(once))).toBe(bodyOf(once));
  });

  it('renvoie le même fichier quand rien ne change', () => {
    const src = docxWith(p('Texte seul'));
    expect(normalizeDocxLayout(src)).toBe(src);
  });
});
