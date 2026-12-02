import PizZip from 'pizzip';
import { describe, expect, it } from 'vitest';
import { applySignatureTags, PARAPHE_PLACEHOLDER, SIGNATURE_PLACEHOLDER } from '@/lib/docuseal/signature-tags';
import { prepareDocusignDocuments } from './documents';

function taggedDocument(text: string, autoBlock = true) {
  const zip = new PizZip();
  zip.file('word/document.xml', `<w:document><w:body><w:p><w:r /><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`);
  zip.file('word/footer1.xml', `<w:ftr><w:p><w:r><w:t>${PARAPHE_PLACEHOLDER}</w:t></w:r></w:p></w:ftr>`);
  return applySignatureTags(zip.generate({ type: 'uint8array' }), { autoBlock }).buffer;
}

describe('prepareDocusignDocuments', () => {
  it('places signature and initial anchors while preserving the adjacent styled text', () => {
    const result = prepareDocusignDocuments([{ buffer: taggedDocument(`Avant ${SIGNATURE_PLACEHOLDER} après`) }]);
    const zip = new PizZip(result.documents[0].buffer);
    const xml = zip.file('word/document.xml')?.asText();
    expect(xml).toContain('<w:r /><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Avant </w:t></w:r>');
    expect(xml).toContain('<w:color w:val="FFFFFF"/></w:rPr><w:t>XPROPOBOOSTSIGNHEREX</w:t>');
    expect(xml).toContain('<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve"> après</w:t></w:r>');
    expect(zip.file('word/footer1.xml')?.asText()).toContain('XPROPOBOOSTINITIALX');
    expect(Object.keys(result.tabs)).toEqual(['signHereTabs', 'initialHereTabs']);
    expect(result.tabs.initialHereTabs).toEqual([expect.objectContaining({ anchorUnits: 'pixels', anchorYOffset: '24' })]);
    expect(result.tabs.signHereTabs).toEqual([expect.objectContaining({ anchorYOffset: '-8' })]);
  });

  it('adds name and date for the automatic approval block only on the main document', () => {
    const result = prepareDocusignDocuments([
      { buffer: taggedDocument('Proposition') },
      { buffer: taggedDocument('Annexe', false) },
    ]);
    const main = new PizZip(result.documents[0].buffer).file('word/document.xml')?.asText();
    const annex = new PizZip(result.documents[1].buffer).file('word/document.xml')?.asText();
    expect(main).toContain('Bon pour accord');
    expect(main).toContain('XPROPOBOOSTFULLNAMEX');
    expect(main).toContain('XPROPOBOOSTDATESIGNEDX');
    expect(annex).not.toContain('XPROPOBOOST');
    expect(Object.keys(result.tabs)).toEqual(['signHereTabs', 'fullNameTabs', 'dateSignedTabs', 'initialHereTabs']);
  });
});
