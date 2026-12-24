import { describe, expect, it } from 'vitest';
import { calculateSaCartSummary } from '../sp/calculateSaCart';
import { calculateCanonicalSaAnalysis, type InvoiceAnalysisReport } from './invoice-analysis';
import { buildLegacySaData, type StructuredSa } from './structure-sa';

const evidence = [{ document_index: 0, page: 1, text: 'source' }];
const activeFields = ['client.raison_sociale', 'situation_actuelle.abonnements[].libelle'];

const report: InvoiceAnalysisReport = {
  summary: 'Résumé',
  declared_monthly_total_ht: 301.46,
  field_coverage: activeFields.map((field) => ({ field, status: 'found', value_json: field.startsWith('client') ? '"Client test"' : '["Accès IP","Remise"]', evidence, reason: null })),
  invoices: [{
    document_index: 0,
    invoice_number: 'F1',
    supplier: 'Orange',
    account_number: null,
    site: null,
    period_start: null,
    period_end: null,
    billing_months: 1,
    printed_total_ht: 301.46,
    printed_total_ttc: null,
    lines: [
      {
        id: 'charge', label: 'Accès IP', category: 'subscription', amount_ht_signed: 338.66, amount_ttc_signed: null,
        vat_rate: null, quantity: 1, amount_scope: 'line_total', recurring: true, billing_months: 1,
        source_periodicity: 'mensuel', related_line_id: null, operator: 'Orange', site: null, phone_number: null,
        contract_reference: null, evidence,
      },
      {
        id: 'discount', label: 'Remise', category: 'discount', amount_ht_signed: -37.2, amount_ttc_signed: null,
        vat_rate: null, quantity: 1, amount_scope: 'line_total', recurring: true, billing_months: 1,
        source_periodicity: 'mensuel', related_line_id: 'charge', operator: 'Orange', site: null, phone_number: null,
        contract_reference: null, evidence,
      },
    ],
  }],
};

const structured: StructuredSa = {
  mapped_fields: activeFields.map((field) => ({ field, value_json: report.field_coverage.find((item) => item.field === field)?.value_json ?? null })),
  fournisseur: 'Orange',
  client: { nom: null, prenom: null, email: null, fonction: null, mobile: null, fixe: null, raison_sociale: 'Valeur agent 2', adresse: null, code_postal: null, ville: null, siret: null, ape: null, capital: null, forme_juridique: null, rcs: null },
  situation_actuelle: { documents: [], operateurs: [], leasers: [], sites: [], lignes: [], engagements: [] },
  resume: 'Résumé structuré',
};

describe('buildLegacySaData', () => {
  it('protège le total canonique et conserve la remise dans le panier SA', () => {
    const canonical = calculateCanonicalSaAnalysis(report, activeFields);
    const data = buildLegacySaData(structured, report, canonical, true);
    const situation = data.situation_actuelle as Record<string, unknown>;
    const summary = calculateSaCartSummary(data);

    expect(situation.total_ht_mensuel_client).toBe(301.46);
    expect(summary.totalMensuel).toBe(301.46);
    expect(summary.details).toContainEqual(expect.objectContaining({ libelle: 'Remise', montant: -37.2 }));
    expect((data.client as Record<string, unknown>).raison_sociale).toBe('Client test');
  });

  // Régression : une charge hors forfait marquée `recurring: false` par
  // l'IA d'extraction (ex. proposition ETS LOUBET, 19,94€ perdus) doit
  // malgré tout être facturée réellement et comptée dans le total mensuel.
  it("compte une charge variable dans le total même quand l'IA l'a marquée non récurrente", () => {
    const reportWithVariable: InvoiceAnalysisReport = {
      ...report,
      declared_monthly_total_ht: 321.4,
      invoices: [{
        ...report.invoices[0],
        printed_total_ht: 321.4,
        lines: [
          ...report.invoices[0].lines,
          {
            id: 'hors-forfait', label: 'Consommation hors forfait', category: 'variable',
            amount_ht_signed: 19.94, amount_ttc_signed: null, vat_rate: null, quantity: 1,
            amount_scope: 'line_total', recurring: false, billing_months: 1,
            source_periodicity: 'mensuel', related_line_id: null, operator: 'Orange', site: null,
            phone_number: null, contract_reference: null, evidence,
          },
        ],
      }],
    };

    const canonical = calculateCanonicalSaAnalysis(reportWithVariable, activeFields, true);
    const data = buildLegacySaData(structured, reportWithVariable, canonical, true);
    const situation = data.situation_actuelle as Record<string, unknown>;
    const summary = calculateSaCartSummary(data);

    expect(situation.total_ht_mensuel_client).toBe(321.4);
    expect(summary.totalMensuel).toBe(321.4);
    expect(summary.details).toContainEqual(expect.objectContaining({ libelle: 'Consommation hors forfait', montant: 19.94 }));
  });

  it('mensualise les loyers trimestriels bureautique et synchronise client.contact.* ainsi que les tableaux bureautique', () => {
    const bureautiqueFields = [
      'client.contact.nom',
      'client.contact.telephone',
      'materiels[].modele',
      'facturation_clics[].prix_clic_couleur',
      'situation_actuelle',
    ];
    const bureautiqueReport: InvoiceAnalysisReport = {
      summary: 'Parc 1 copieur Ricoh IM C3000 : loyer Locam 660 € HT/trimestre (220 €/mois) + maintenance 45 €/mois + dépassement copies 12 €/mois.',
      declared_monthly_total_ht: 277,
      field_coverage: [
        { field: 'client.contact.nom', status: 'found', value_json: '"Martin"', evidence, reason: null },
        { field: 'client.contact.telephone', status: 'found', value_json: '"01 40 50 60 70"', evidence, reason: null },
        { field: 'materiels[].modele', status: 'found', value_json: '["IM C3000"]', evidence, reason: null },
        { field: 'facturation_clics[].prix_clic_couleur', status: 'found', value_json: '[0.045]', evidence, reason: null },
        { field: 'situation_actuelle', status: 'found', value_json: '"{}"', evidence, reason: null },
      ],
      invoices: [
        {
          document_index: 0,
          invoice_number: 'LOC-2026-Q1',
          supplier: 'Locam',
          account_number: null,
          site: 'Siège',
          period_start: '01/01/2026',
          period_end: '31/03/2026',
          billing_months: 3,
          printed_total_ht: 660,
          printed_total_ttc: 792,
          lines: [
            {
              id: 'loyer-copieur', label: 'Location financière Ricoh IM C3000', category: 'location',
              amount_ht_signed: 660, amount_ttc_signed: 792, vat_rate: 20, quantity: 1,
              amount_scope: 'line_total', recurring: true, billing_months: 3,
              source_periodicity: 'trimestriel', related_line_id: null, operator: 'Locam', site: 'Siège',
              phone_number: 'SN-RICOH-001', contract_reference: 'CTR-LOC-99', evidence,
            },
          ],
        },
        {
          document_index: 1,
          invoice_number: 'MAINT-2026-03',
          supplier: 'Koesio',
          account_number: null,
          site: 'Siège',
          period_start: '01/03/2026',
          period_end: '31/03/2026',
          billing_months: 1,
          printed_total_ht: 57,
          printed_total_ttc: 68.4,
          lines: [
            {
              id: 'forfait-clic', label: 'Forfait maintenance & copies incluses', category: 'subscription',
              amount_ht_signed: 45, amount_ttc_signed: null, vat_rate: 20, quantity: 1,
              amount_scope: 'line_total', recurring: true, billing_months: 1,
              source_periodicity: 'mensuel', related_line_id: null, operator: 'Koesio', site: 'Siège',
              phone_number: 'SN-RICOH-001', contract_reference: 'CTR-MNT-01', evidence,
            },
            {
              id: 'depassement-clic', label: 'Dépassement copies couleur', category: 'one_time',
              amount_ht_signed: 12, amount_ttc_signed: null, vat_rate: 20, quantity: 1,
              amount_scope: 'line_total', recurring: false, billing_months: 1,
              source_periodicity: 'mensuel', related_line_id: null, operator: 'Koesio', site: 'Siège',
              phone_number: 'SN-RICOH-001', contract_reference: 'CTR-MNT-01', evidence,
            },
          ],
        },
      ],
    };
    const bureautiqueStructured: StructuredSa = {
      ...structured,
      mapped_fields: bureautiqueReport.field_coverage.map((item) => ({ field: item.field, value_json: item.value_json })),
    };

    const canonical = calculateCanonicalSaAnalysis(bureautiqueReport, bureautiqueFields, true);
    const data = buildLegacySaData(bureautiqueStructured, bureautiqueReport, canonical, true);
    const client = data.client as Record<string, unknown>;
    const sa = data.situation_actuelle as Record<string, unknown>;

    expect(canonical.total_ht_mensuel_client).toBe(277);
    expect(sa.total_materiel).toBe(220);
    expect(sa.total_abonnements).toBe(45);
    expect(client.nom).toBe('Martin');
    expect(client.fixe).toBe('01 40 50 60 70');
    expect((client.contact as Record<string, unknown>).nom).toBe('Martin');
    expect(data.materiels).toEqual([{ modele: 'IM C3000' }]);
    expect(data.facturation_clics).toEqual([{ prix_clic_couleur: 0.045 }]);
  });
});
