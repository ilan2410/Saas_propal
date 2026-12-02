import PizZip from 'pizzip';
import { DATE_TAG, NAME_TAG, PARAPHE_TAG, SIGNATURE_TAG } from '@/lib/docuseal/signature-tags';

const ANCHORS = {
  signHereTabs: { tag: SIGNATURE_TAG, anchor: 'XPROPOBOOSTSIGNHEREX', offset: '-8' },
  // AutoPlace positions the bottom of the initial tab at the anchor by default.
  // Lower it so the initials sit beside the footer text.
  initialHereTabs: { tag: PARAPHE_TAG, anchor: 'XPROPOBOOSTINITIALX', offset: '24' },
  fullNameTabs: { tag: NAME_TAG, anchor: 'XPROPOBOOSTFULLNAMEX', offset: '0' },
  dateSignedTabs: { tag: DATE_TAG, anchor: 'XPROPOBOOSTDATESIGNEDX', offset: '0' },
} as const;

type TabType = keyof typeof ANCHORS;

export function prepareDocusignDocuments<T extends { buffer: Uint8Array }>(documents: T[]) {
  const used = new Set<TabType>();
  const converted = documents.map((document) => {
    const zip = new PizZip(document.buffer);
    for (const part of Object.keys(zip.files)) {
      if (!/^word\/(document|header\d*|footer\d*)\.xml$/.test(part)) continue;
      let xml = zip.file(part)?.asText();
      if (!xml) continue;
      for (const type of Object.keys(ANCHORS) as TabType[]) {
        const { tag, anchor } = ANCHORS[type];
        if (!xml.includes(tag)) continue;
        used.add(type);
        // Keep the anchor in its own white-text run and preserve surrounding text and styles.
        xml = xml.replace(/<w:r(?=[\s>])([^>]*)(?<!\/)>([\s\S]*?)<\/w:r>/g, (run, attributes: string, content: string) => {
          if (!content.includes(tag)) return run;
          const properties = content.match(/^<w:rPr(?:\s[^>]*)?(?:\/>|>[\s\S]*?<\/w:rPr>)/)?.[0] ?? '';
          const anchorRun = `<w:r><w:rPr><w:color w:val="FFFFFF"/></w:rPr><w:t>${anchor}</w:t></w:r>`;
          return run.replace(/(<w:t(?=[\s>])[^>]*>)([^<]*)(<\/w:t>)/g, (textNode: string, open: string, value: string, close: string) => {
            if (!value.includes(tag)) return textNode;
            const boundary = `${close}</w:r>${anchorRun}<w:r${attributes}>${properties}${open}`;
            return `${open}${value.split(tag).join(boundary)}${close}`;
          });
        });
      }
      zip.file(part, xml);
    }
    return { ...document, buffer: zip.generate({ type: 'uint8array', compression: 'DEFLATE' }) };
  });

  // DocuSign places a tab at each occurrence, including repeated footer anchors.
  const tabs = Object.fromEntries(Array.from(used, (type) => [type, [{
    anchorString: ANCHORS[type].anchor,
    anchorUnits: 'pixels',
    anchorYOffset: ANCHORS[type].offset,
    anchorIgnoreIfNotPresent: 'false',
    anchorCaseSensitive: 'true',
  }]]));
  return { documents: converted, tabs };
}
