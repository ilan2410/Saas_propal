import { describe, expect, it } from 'vitest';
import PizZip from 'pizzip';
import { MAX_WORD_UPLOAD_BYTES, overrideFolder, overrideKey, validateWordUpload } from './word-upload';

const ORG = '11111111-1111-4111-8111-111111111111';
const PROP = '22222222-2222-4222-8222-222222222222';
const VAR = '33333333-3333-4333-8333-333333333333';

function zipOf(files: Record<string, string>): Uint8Array {
  const zip = new PizZip();
  for (const [name, content] of Object.entries(files)) zip.file(name, content);
  return zip.generate({ type: 'uint8array' });
}
const VALID = { '[Content_Types].xml': '<Types/>', 'word/document.xml': '<w:document/>' };

describe('validateWordUpload', () => {
  it('accepte un docx minimal', () => {
    expect(validateWordUpload(zipOf(VALID))).toBeNull();
  });
  it('refuse un fichier vide', () => {
    expect(validateWordUpload(new Uint8Array())).toMatch(/vide/);
  });
  it('refuse un fichier trop gros', () => {
    expect(validateWordUpload(new Uint8Array(MAX_WORD_UPLOAD_BYTES + 1))).toMatch(/volumineux/);
  });
  it('refuse un fichier qui n’est pas un zip', () => {
    expect(validateWordUpload(new TextEncoder().encode('%PDF-1.4 hello'))).toMatch(/Word/);
  });
  it('refuse un zip sans word/document.xml', () => {
    expect(validateWordUpload(zipOf({ '[Content_Types].xml': '<Types/>', 'xl/workbook.xml': '<a/>' }))).toMatch(/Word/);
  });
  it('refuse un document avec macros', () => {
    expect(validateWordUpload(zipOf({ ...VALID, 'word/vbaProject.bin': 'x' }))).toMatch(/macro/i);
  });
});

describe('overrideKey', () => {
  it('range le fichier sous l’organisation et la proposition', () => {
    expect(overrideKey(ORG, PROP, VAR, 'main')).toBe(`${ORG}/${PROP}/signature-word/${VAR}-main.docx`);
    expect(overrideFolder(ORG, PROP)).toBe(`${ORG}/${PROP}/signature-word`);
  });
  it('utilise « base » sans variante', () => {
    expect(overrideKey(ORG, PROP, null, 'main')).toBe(`${ORG}/${PROP}/signature-word/base-main.docx`);
  });
  it('refuse un identifiant qui pourrait sortir du dossier', () => {
    expect(() => overrideKey(ORG, PROP, null, '../x')).toThrow();
    expect(() => overrideKey(ORG, '../p', null, 'main')).toThrow();
    expect(() => overrideKey(ORG, PROP, 'a/b', 'main')).toThrow();
  });
});
