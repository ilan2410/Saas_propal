import { afterEach, describe, expect, it, vi } from 'vitest';
import PizZip from 'pizzip';
import { generatePropositionFile } from './index';

const upload = vi.fn().mockResolvedValue({ error: null });
const getPublicUrl = vi.fn().mockReturnValue({ data: { publicUrl: 'https://example.test/generated.docx' } });
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: () => ({ storage: { from: () => ({ upload, getPublicUrl }) } }),
}));

function makeDocx(text = '{{societe}} - {{sp_reference}} - {{sepa_rum}} - {{sp_date_limite_souscription-15}}'): Buffer {
  const zip = new PizZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
  return zip.generate({ type: 'nodebuffer' });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('generatePropositionFile Word', () => {
  it('rend les opérateurs télécom SA sans confondre le distributeur et les leasers', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://storage.example.test');
    const docx = makeDocx('{{sa_operateur_telephonique}}');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => Uint8Array.from(docx).buffer }));
    await generatePropositionFile({
      template: { id: 'word', file_type: 'word', file_url: 'https://storage.example.test/template.docx', file_config: {}, champs_actifs: [] },
      donnees: {
        fournisseur: 'Distributeur distinct',
        situation_actuelle: {
          operateurs: [
            { nom: 'Orange', type: 'operateur_telecom' },
            { nom: 'SFR', type: 'operateur_telecom' },
            { nom: 'Banque', type: 'organisme_financement' },
          ],
        },
      },
      organization_id: 'org-1', proposition_id: 'prop-1',
    });
    const xml = new PizZip(Buffer.from(upload.mock.calls[0][1])).file('word/document.xml')!.asText();
    expect(xml).toContain('Orange, SFR');
    expect(xml).not.toContain('Distributeur distinct');
  });

  it.each([false, true])('applique le regroupement optionnel des numéros aux tableaux Word (%s)', async enabled => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://storage.example.test');
    const docx = makeDocx('{{#lignes}}{{designation}}:{{numero}}:{{tarif}};{{/lignes}}');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => Uint8Array.from(docx).buffer }));
    await generatePropositionFile({
      template: { id: 'word', file_type: 'word', file_url: 'https://storage.example.test/template.docx',
        file_config: { prioriserLignesAvecNumero: enabled }, champs_actifs: [] },
      donnees: { lignes: [{ designation: 'Option', numero: '', tarif: 12 },
        { designation: 'Mobile', numero: '0600225566', tarif: 13.83 },
        { designation: 'Remise', numero: '', tarif: -20 },
        { designation: 'Fixe', numero: '0155662255', tarif: 4.55 }] },
      organization_id: 'org-1', proposition_id: 'prop-1',
    });
    const xml = new PizZip(Buffer.from(upload.mock.calls[0][1])).file('word/document.xml')!.asText();
    expect(xml).toContain(enabled
      ? 'Mobile:0600225566:13.83;Fixe:0155662255:4.55;Option::12;Remise::-20;'
      : 'Option::12;Mobile:0600225566:13.83;Remise::-20;Fixe:0155662255:4.55;');
  });
  it('rend le nouveau prix total dans une boucle sans changer quantité ni tarif', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://storage.example.test');
    const docx = makeDocx('{{#lignes}}{{quantite}} | {{tarif}} | {{prix_total}}{{/lignes}}');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => Uint8Array.from(docx).buffer }));
    await generatePropositionFile({
      template: { id: 'word', file_type: 'word', file_url: 'https://storage.example.test/template.docx', file_config: {}, champs_actifs: [] },
      donnees: { lignes: [{ designation: 'Forfait', quantite: 3, tarif: 45.9 }] },
      organization_id: 'org-1', proposition_id: 'prop-1',
    });
    const xml = new PizZip(Buffer.from(upload.mock.calls[0][1])).file('word/document.xml')!.asText();
    expect(xml).toContain('3 | 45.9 | 137,70 €');
  });
  it('rend un DOCX avec mapping, référence et date dynamique sans dépendre du rendu Excel', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://storage.example.test');
    const docx = makeDocx();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => Uint8Array.from(docx).buffer }));
    const url = await generatePropositionFile({
      template: {
        id: 'template-word', file_type: 'word', file_url: 'https://storage.example.test/template.docx',
        file_config: { fieldMappings: { '{{societe}}': 'client.raison_sociale' } }, champs_actifs: [],
      },
      donnees: { client: { raison_sociale: 'SOCIÉTÉ TEST' } },
      organization_id: 'org-1', proposition_id: 'prop-1',
      proposition_created_at: '2026-09-07T00:00:00.000Z', variant_name: 'Variante 2', sp_reference: 'REF-42', sepa_rum: 'MANDAT-00042',
    });
    expect(url).toBe('https://example.test/generated.docx');
    expect(upload).toHaveBeenCalledOnce();
    const [path, bytes, config] = upload.mock.calls[0];
    expect(path).toMatch(/^generated\/org-1\/prop-1\/template-word\/[0-9a-f-]+\/Propal_SOCIT_TEST_Variante_2\.docx$/);
    expect(config.contentType).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    const xml = new PizZip(Buffer.from(bytes)).file('word/document.xml')!.asText();
    expect(xml).toContain('Société Test');
    expect(xml).toContain('REF-42');
    expect(xml).toContain('MANDAT-00042');
    expect(xml).toContain('22/09/2026');
  });
});

vi.mock('@/lib/security/storage-access', () => ({ signedOrganizationStorageUrl: async (_client: unknown, url: string) => url }));
