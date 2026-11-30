import { describe, expect, it } from 'vitest';
import { calculateSaCartSummary } from './calculateSaCart';
import {
  getSaCategoryReference,
  getSaReferenceGroup,
  groupSaReferenceLines,
  inferSaTelecomCategorie,
  listSaOperateurs,
} from './saReference';

describe('saReference', () => {
  it('regroupe les lignes télécom par catégorie avec total et quantités', () => {
    const summary = calculateSaCartSummary({
      situation_actuelle: {
        lignes: [
          { type: 'mobile', forfait: 'Forfait 100 Go', tarif_net_mensuel: 15, quantite: 2, operateur: 'Orange' },
          { type: 'mobile', forfait: 'Forfait 5 Go', tarif_net_mensuel: 8.5, operateur: 'orange' },
          { type: 'fixe', forfait: 'Ligne fixe', tarif_net_mensuel: 20, operateur: 'SFR' },
        ],
      },
    });

    const mobile = getSaReferenceGroup(summary, 'mobile');
    expect(mobile.lines).toHaveLength(2);
    expect(mobile.total).toBe(38.5);
    expect(mobile.quantite).toBe(3);
    expect(mobile.counted).toBe(true);

    expect(groupSaReferenceLines(summary).map((g) => g.categorie)).toEqual(['mobile', 'fixe']);
    expect(listSaOperateurs(summary)).toEqual(['Orange', 'SFR']);
  });

  it('marque les lignes télécom comme non comptées quand les abonnements font foi', () => {
    const summary = calculateSaCartSummary({
      situation_actuelle: {
        abonnements: [{ libelle: 'Pack Pro', tarif_net_mensuel: 50 }],
        lignes: [{ type: 'mobile', forfait: 'Forfait 100 Go', tarif_net_mensuel: 15 }],
      },
    });

    expect(getSaReferenceGroup(summary, 'mobile').counted).toBe(false);
    expect(getSaReferenceGroup(summary, 'abonnement').counted).toBe(true);
  });

  it('renvoie un groupe vide pour une catégorie absente', () => {
    const summary = calculateSaCartSummary({ situation_actuelle: {} });
    const internet = getSaReferenceGroup(summary, 'internet');
    expect(internet.lines).toHaveLength(0);
    expect(internet.total).toBe(0);
    expect(groupSaReferenceLines(summary)).toEqual([]);
  });

  it('rattache les abonnements aux catégories télécom quand la SA n’a pas de lignes typées', () => {
    const summary = calculateSaCartSummary({
      situation_actuelle: {
        abonnements: [
          { libelle: 'MCO FLEX BIV Maintenance de services', tarif_net_mensuel: 13.83 },
          { libelle: 'abonnement SDA', tarif_net_mensuel: 0.91, quantite: 5 },
          { libelle: 'BIV Série2 200 Intense FTTH 500M', tarif_net_mensuel: 160 },
          { libelle: 'abonnement 5 @IP supplémentaires', tarif_net_mensuel: 12 },
          { libelle: 'interface PBX', tarif_net_mensuel: 12 },
        ],
      },
    });

    const internet = getSaCategoryReference(summary, 'internet');
    expect(internet.inferred).toBe(true);
    expect(internet.counted).toBe(true);
    expect(internet.lines.map((l) => l.libelle)).toEqual([
      'BIV Série2 200 Intense FTTH 500M',
      'abonnement 5 @IP supplémentaires',
    ]);
    expect(internet.total).toBe(172);

    const fixe = getSaCategoryReference(summary, 'fixe');
    expect(fixe.lines.map((l) => l.libelle)).toEqual(['abonnement SDA', 'interface PBX']);
    expect(fixe.quantite).toBe(6);

    expect(getSaCategoryReference(summary, 'mobile').lines).toHaveLength(0);
  });

  it('préfère les lignes typées aux abonnements devinés', () => {
    const summary = calculateSaCartSummary({
      situation_actuelle: {
        abonnements: [{ libelle: 'Forfait mobile 100 Go', tarif_net_mensuel: 20 }],
        lignes: [{ type: 'mobile', forfait: 'Forfait 100 Go', tarif_net_mensuel: 20 }],
      },
    });
    const mobile = getSaCategoryReference(summary, 'mobile');
    expect(mobile.inferred).toBe(false);
    expect(mobile.lines.map((l) => l.libelle)).toEqual(['Forfait 100 Go']);
  });

  it('devine la catégorie par le numéro quand le libellé ne suffit pas', () => {
    expect(inferSaTelecomCategorie({ libelle: 'Forfait Pro', numero: '06 12 34 56 78' })).toBe('mobile');
    expect(inferSaTelecomCategorie({ libelle: 'Forfait Pro', numero: '0145678900' })).toBe('fixe');
    expect(inferSaTelecomCategorie({ libelle: 'Maintenance' })).toBeNull();
  });
});
