import { describe, expect, it } from 'vitest';
import { buildSaWordData, type UnknownRecord } from './word-data-utils';

function euro(value: number): string {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(value);
}

describe('buildSaWordData', () => {
  it('ventile la SA au centime par catégorie et conserve les remises dans les montants nets', () => {
    const data = buildSaWordData({
      situation_actuelle: {
        abonnements: [
          { libelle: 'Maintenance de services', tarif_net_mensuel: 13.83, type: 'fixe' },
          { libelle: 'Abonnement SDA', tarif_net_mensuel: 4.55 },
          { libelle: 'Fibre FTTH', tarif_net_mensuel: 160 },
          { libelle: 'Adresses IP supplémentaires', tarif_net_mensuel: 12, type: 'Internet' },
          { libelle: 'Forfait opérateurs', tarif_net_mensuel: 40 },
          { libelle: 'Remise forfait mobile', tarif_net_mensuel: -20 },
          { libelle: 'Remise abonnement fibre', tarif_net_mensuel: -16 },
        ],
        lignes: [{ libelle: 'Forfait opérateurs', type: 'mobile', tarif_net_mensuel: 40 }],
        locations: [{ libelle: 'Interface PBX', loyer_net_mensuel: 12 }],
        charges_variables: [{ libelle: 'Services spéciaux', montant: 1.77 }],
        totaux: { total_solution_actuelle_source: 208.15 },
      },
    });
    expect(data.sa_synthese_categories).toEqual([
      { designation: 'Abonnements fixes', prix_mensuel_ht: euro(18.38) },
      { designation: 'Abonnements mobiles', prix_mensuel_ht: euro(20) },
      { designation: 'Abonnements internet', prix_mensuel_ht: euro(156) },
      { designation: 'Matériel et locations', prix_mensuel_ht: euro(12) },
      { designation: 'Frais variables', prix_mensuel_ht: euro(1.77) },
    ]);
    expect(data.sa_synthese_categories_avec_remises).toEqual([
      { designation: 'Abonnements fixes', prix_mensuel_ht: euro(18.38) },
      { designation: 'Abonnements mobiles', prix_mensuel_ht: euro(40) },
      { designation: 'Abonnements internet', prix_mensuel_ht: euro(172) },
      { designation: 'Matériel et locations', prix_mensuel_ht: euro(12) },
      { designation: 'Frais variables', prix_mensuel_ht: euro(1.77) },
      { designation: 'Remises', prix_mensuel_ht: euro(-36) },
    ]);
  });

  it('isole un montant non ventilé et suit le réglage d’inclusion des frais variables', () => {
    const data = buildSaWordData({
      situation_actuelle: {
        lignes: [{ libelle: 'Forfait fixe', type: 'fixe', tarif_net_mensuel: 50 }],
        charges_variables: [{ libelle: 'Hors forfait', montant: 1.77 }],
        totaux: { charges_variables_incluses: false, total_solution_actuelle_source: 55 },
      },
    });
    expect(data.sa_synthese_categories).toEqual([
      { designation: 'Abonnements fixes', prix_mensuel_ht: euro(50) },
      { designation: 'Autres éléments', prix_mensuel_ht: euro(5) },
    ]);
    expect(data.sa_synthese_categories_avec_remises).toEqual(data.sa_synthese_categories);
  });

  it('reprend le tarif net et conserve une remise sans catégorie comme montant négatif', () => {
    const data = buildSaWordData({
      situation_actuelle: {
        abonnements: [
          { libelle: 'Forfait mobile', tarif_brut_mensuel: 45, tarif_net_mensuel: 40, remise_mensuelle: 5 },
          { libelle: 'Remise globale', tarif_net_mensuel: -10 },
        ],
      },
    });
    expect(data.sa_synthese_categories).toEqual([
      { designation: 'Abonnements mobiles', prix_mensuel_ht: euro(40) },
      { designation: 'Autres éléments', prix_mensuel_ht: euro(-10) },
    ]);
    expect(data.sa_synthese_categories_avec_remises).toEqual([
      { designation: 'Abonnements mobiles', prix_mensuel_ht: euro(45) },
      { designation: 'Remises', prix_mensuel_ht: euro(-15) },
    ]);
  });

  it('compte une remise totale, une remise sur location et un avoir typé sans les doubler', () => {
    const ligne = { libelle: 'Forfait mobile offert', type: 'mobile', tarif_brut_mensuel: 10, tarif_net_mensuel: '0,00', quantite: 2 };
    const data = buildSaWordData({
      situation_actuelle: {
        lignes: [ligne],
        abonnements: [ligne, { libelle: 'Ajustement commercial', tarif_net_mensuel: -4, type_ligne_source: 'discount', remise_mensuelle: 4 }],
        locations: [{ materiel: 'Routeur', loyer_brut_mensuel: 20, remise_mensuelle: 2 }],
      },
    });
    expect(data.sa_synthese_categories_avec_remises).toEqual([
      { designation: 'Abonnements mobiles', prix_mensuel_ht: euro(20) },
      { designation: 'Matériel et locations', prix_mensuel_ht: euro(20) },
      { designation: 'Remises', prix_mensuel_ht: euro(-26) },
    ]);
  });

  // Régression : la charge variable (hors forfait) doit apparaître dans le
  // même tableau {{#lignes}} que les autres lignes SA, avec les mêmes clés
  // {{designation}}/{{prix_mensuel_ht}} — pas dans un tableau Word séparé.
  it('fusionne les charges variables dans {{#lignes}} avec designation/prix_mensuel_ht', () => {
    const baseData: UnknownRecord = {
      situation_actuelle: {
        abonnements: [
          { libelle: 'Forfait Pro', tarif_net_mensuel: 50, quantite: 1 },
        ],
        charges_variables: [
          { libelle: 'Consommation hors forfait', montant: 19.94 },
        ],
        totaux: { charges_variables_incluses: true },
      },
    };

    const out = buildSaWordData(baseData);
    const lignes = out.lignes as UnknownRecord[];

    expect(Array.isArray(lignes)).toBe(true);
    const variableLine = lignes.find((l) => l.designation === 'Consommation Hors Forfait');
    expect(variableLine).toBeDefined();
    expect(variableLine?.prix_mensuel_ht).toBe(euro(19.94));
  });

  it("ne fusionne pas la charge variable quand le template l'exclut du total (charges_variables_incluses: false)", () => {
    const baseData: UnknownRecord = {
      situation_actuelle: {
        abonnements: [
          { libelle: 'Forfait Pro', tarif_net_mensuel: 50, quantite: 1 },
        ],
        charges_variables: [
          { libelle: 'Consommation hors forfait', montant: 19.94 },
        ],
        totaux: { charges_variables_incluses: false },
      },
    };

    const out = buildSaWordData(baseData);
    const lignes = out.lignes as UnknownRecord[];

    expect(lignes.some((l) => l.designation === 'Consommation Hors Forfait')).toBe(false);
  });

  it('ne duplique pas la charge variable si elle est déjà présente via le tableau de secours', () => {
    // Un seul abonnement + une charge variable : buildSituationActuelleLines()
    // (chemin de secours) inclut déjà la charge variable dans son propre
    // calcul ; la fusion ne doit pas l'ajouter une seconde fois.
    const baseData: UnknownRecord = {
      situation_actuelle: {
        abonnements: [
          { libelle: 'Forfait Pro', tarif_net_mensuel: 50, quantite: 1 },
        ],
        charges_variables: [
          { libelle: 'Consommation hors forfait', montant: 19.94 },
        ],
        totaux: { charges_variables_incluses: true },
      },
    };

    const out = buildSaWordData(baseData);
    const lignes = out.lignes as UnknownRecord[];
    const matches = lignes.filter((l) => l.designation === 'Consommation Hors Forfait');
    expect(matches.length).toBe(1);
  });

  it('regroupe les numéros mobiles et fixes détectés dans un tableau SA dédié', () => {
    const baseData: UnknownRecord = {
      lignes_mobiles: [
        { numero_ligne: '06.12.34.56.78', tarif: 19.99 },
      ],
      situation_actuelle: {
        lignes: [
          { type: 'fixe', numero_ligne: '01 23 45 67 89', tarif_brut_mensuel: 35, tarif_net_mensuel: 29 },
          { type: 'internet', numero_ligne: '09 87 65 43 21', tarif_net_mensuel: 40 },
          { type: 'mobile', numero_ligne: '', tarif_net_mensuel: 12 },
        ],
      },
    };

    const out = buildSaWordData(baseData);

    expect(out.sa_lignes_telephoniques).toEqual([
      { sa_type_ligne: 'Mobile', sa_numero: '06 12 34 56 78', sa_prix_mensuel_ht: euro(19.99), sa_operateur: '' },
      { sa_type_ligne: 'Fixe', sa_numero: '01 23 45 67 89', sa_prix_mensuel_ht: euro(29), sa_operateur: '' },
    ]);
  });

  it('expose les opérateurs télécom distincts et leur nom sur chaque ligne téléphonique', () => {
    const out = buildSaWordData({
      situation_actuelle: {
        operateurs: [
          { nom: ' Orange Business ', type: 'operateur_telecom' },
          { nom: 'SFR Business', type: 'operateur_telecom' },
          { nom: 'orange business', type: 'operateur_telecom' },
          { nom: 'Leaser', type: 'organisme_financement' },
        ],
        lignes: [
          { numero_ligne: '0612345678', type: 'mobile', operateur: 'Orange Business' },
          { numero_ligne: '0123456789', type: 'fixe', operateur: 'SFR Business' },
        ],
      },
    });

    expect(out.sa_operateur_telephonique).toBe('Orange Business, SFR Business');
    expect(out.sa_lignes_telephoniques).toEqual([
      { sa_type_ligne: 'Mobile', sa_numero: '06 12 34 56 78', sa_prix_mensuel_ht: '', sa_operateur: 'Orange Business' },
      { sa_type_ligne: 'Fixe', sa_numero: '01 23 45 67 89', sa_prix_mensuel_ht: '', sa_operateur: 'SFR Business' },
    ]);
  });

  it('n’attribue pas arbitrairement un des opérateurs à une ligne sans opérateur', () => {
    const out = buildSaWordData({
      situation_actuelle: {
        operateurs: [{ nom: 'Orange', type: 'operateur_telecom' }, { nom: 'SFR', type: 'operateur_telecom' }],
        lignes: [{ numero_ligne: '0612345678', type: 'mobile' }],
      },
    });
    expect((out.sa_lignes_telephoniques as UnknownRecord[])[0].sa_operateur).toBe('');
    expect(buildSaWordData({
      situation_actuelle: {
        operateurs: [{ nom: 'Orange', type: 'operateur_telecom' }],
        lignes: [{ numero_ligne: '0612345678', type: 'mobile' }],
      },
    }).sa_lignes_telephoniques).toEqual([
      { sa_type_ligne: 'Mobile', sa_numero: '06 12 34 56 78', sa_prix_mensuel_ht: '', sa_operateur: 'Orange' },
    ]);
  });

  it('retrouve l’opérateur dans les anciennes lignes SA sans liste operateurs', () => {
    const out = buildSaWordData({
      lignes_mobiles: [{ numero_ligne: '0612345678', operateur: 'SFR Business' }],
      fournisseur: 'Revendeur',
    });
    expect(out.sa_operateur_telephonique).toBe('SFR Business');
    expect((out.sa_lignes_telephoniques as UnknownRecord[])[0].sa_operateur).toBe('SFR Business');
  });

  it('conserve le type de chaque ligne SA dans le tableau de secours sans se fier à son rang', () => {
    const source: UnknownRecord = {
      situation_actuelle: {
        lignes: [
          { libelle: 'Acces fibre', numero_ligne: '09 87 65 43 21', type: 'internet', tarif_net_mensuel: 40 },
          { libelle: 'Forfait mobile', numero_ligne: '06 12 34 56 78', type: 'mobile', tarif_net_mensuel: 20 },
          { libelle: 'Ligne fixe', numero_ligne: '01 23 45 67 89', type: 'fixe', tarif_net_mensuel: 30 },
        ],
        abonnements: [
          { libelle: 'Ligne fixe', tarif_net_mensuel: 30 },
          { libelle: 'Acces fibre', tarif_net_mensuel: 40 },
          { libelle: 'Forfait mobile', tarif_net_mensuel: 20 },
        ],
      },
    };
    const lines = buildSaWordData(source).lignes as UnknownRecord[];

    expect(lines.map(({ designation, type }) => [designation, type])).toEqual([
      ['Ligne Fixe', 'Fixe'],
      ['Acces Fibre', 'Internet'],
      ['Forfait Mobile', 'Mobile'],
    ]);
    expect(lines.map(({ designation, prix_mensuel_ht }) => [designation, prix_mensuel_ht])).toEqual([
      ['Ligne Fixe', euro(30)],
      ['Acces Fibre', euro(40)],
      ['Forfait Mobile', euro(20)],
    ]);
  });

  it('conserve l’opérateur de chaque ligne dans le tableau SA fusionné, y compris dans le tableau de secours', () => {
    const source: UnknownRecord = {
      situation_actuelle: {
        operateurs: [
          { nom: 'Orange Business', type: 'operateur_telecom' },
          { nom: 'SFR Business', type: 'operateur_telecom' },
        ],
        lignes: [
          { libelle: 'Forfait mobile', numero_ligne: '0612345678', type: 'mobile', operateur: 'Orange Business', tarif_net_mensuel: 20 },
          { libelle: 'Fibre', numero_ligne: '0987654321', type: 'internet', operateur: 'SFR Business', tarif_net_mensuel: 40 },
        ],
        abonnements: [
          { libelle: 'Fibre', tarif_net_mensuel: 40, operateur: 'SFR Business' },
          { libelle: 'Forfait mobile', tarif_net_mensuel: 20, operateur: 'Orange Business' },
        ],
      },
    };
    const rows = buildSaWordData(source).lignes as UnknownRecord[];
    expect(rows.map(({ designation, operateur }) => [designation, operateur])).toEqual([
      ['Fibre', 'SFR Business'],
      ['Forfait Mobile', 'Orange Business'],
    ]);
  });

  it('ne remplit pas arbitrairement l’opérateur du tableau fusionné si plusieurs opérateurs sont possibles', () => {
    const source: UnknownRecord = {
      situation_actuelle: {
        operateurs: [
          { nom: 'Orange', type: 'operateur_telecom' },
          { nom: 'SFR', type: 'operateur_telecom' },
        ],
        lignes: [{ libelle: 'Forfait mobile', numero_ligne: '0612345678', type: 'mobile', tarif_net_mensuel: 20 }],
      },
    };
    expect((buildSaWordData(source).lignes as UnknownRecord[])[0].operateur).toBeFalsy();
    const singleOperator = {
      situation_actuelle: {
        ...source.situation_actuelle as UnknownRecord,
        operateurs: [{ nom: 'Orange Business', type: 'operateur_telecom' }],
      },
    };
    expect((buildSaWordData(singleOperator).lignes as UnknownRecord[])[0].operateur).toBe('Orange Business');
  });

  it('ne change ni lignes ni montants pour un modele SA sans {{type}}', () => {
    const source: UnknownRecord = {
      situation_actuelle: {
        lignes: [
          { libelle: 'Forfait mobile', numero_ligne: '06 12 34 56 78', type: 'mobile', tarif_net_mensuel: 20 },
          { libelle: 'Acces fibre', type: 'internet', tarif_net_mensuel: 40 },
        ],
      },
    };
    const lines = buildSaWordData(source).lignes as UnknownRecord[];
    expect(lines.map(({ type: _type, ...fields }) => fields)).toEqual([
      {
        designation: 'Forfait Mobile', libelle: 'Forfait Mobile', numero: '06 12 34 56 78',
        numero_ligne: '06 12 34 56 78', quantite: 1, prix_mensuel_ht: euro(20), tarif: euro(20),
        prix_total: '20,00 €',
      },
      {
        designation: 'Acces Fibre', libelle: 'Acces Fibre', numero: '',
        numero_ligne: '', quantite: 1, prix_mensuel_ht: euro(40), tarif: euro(40),
        prix_total: '40,00 €',
      },
    ]);
    expect(lines.map(({ type }) => type)).toEqual(['Mobile', 'Internet']);
  });

  it('ne devine pas un type lorsque le libelle et le numero ne permettent pas de le determiner', () => {
    const lines = buildSaWordData({
      situation_actuelle: { lignes: [{ libelle: 'Service Pro', tarif_net_mensuel: 15 }] },
    }).lignes as UnknownRecord[];
    expect(lines[0].type).toBe('');
  });

  it('complete le type a partir du libelle ou du numero si la SA ne le fournit pas', () => {
    const lines = buildSaWordData({
      situation_actuelle: {
        lignes: [
          { libelle: 'Acces fibre pro', numero_ligne: '09 87 65 43 21', type: null, tarif_net_mensuel: 40 },
          { libelle: 'Forfait Pro', numero_ligne: '06 12 34 56 78', type: null, tarif_net_mensuel: 20 },
        ],
      },
    }).lignes as UnknownRecord[];
    expect(lines.map(({ type }) => type)).toEqual(['Internet', 'Mobile']);
  });

  it('construit les variables et tableaux Word pour un dossier SA bureautique', () => {
    const out = buildSaWordData({
      fournisseur: 'Koesio',
      materiels: [{ type: 'copieur', marque: 'Ricoh', modele: 'IM C3000', format: 'A3', couleur: 'couleur', numero_serie: 'SN-RICOH-001', site: 'Siège' }],
      locations: [{ materiel: 'Ricoh IM C3000', loyer_mensuel: 220, date_fin: '31/12/2027', valeur_residuelle: 150 }],
      maintenance: [{ materiel: 'Ricoh IM C3000', tarif_mensuel: 45, sla: '4h' }],
      facturation_clics: [{ materiel: 'Ricoh IM C3000', prix_clic_noir: 0.0045, prix_clic_couleur: 0.045, depassement_couleur: 12 }],
      situation_actuelle: {
        leasers: [{ nom: 'Locam', type: 'organisme_financement' }],
        locations: [{ libelle: 'Location Ricoh IM C3000', leaser: 'Locam', loyer_net_mensuel: 220, numero_ligne: 'SN-RICOH-001' }],
        abonnements: [{ libelle: 'Maintenance Ricoh IM C3000', operateur: 'Koesio', tarif_net_mensuel: 45 }],
        charges_variables: [{ libelle: 'Dépassement copies couleur', montant: 12 }],
      },
    });

    expect(out.sa_prestataire_bureautique).toBe('Koesio');
    expect(out.sa_leaser_actuel).toBe('Locam');
    expect(out.sa_operateur_telephonique).toContain('Koesio');
    expect(out.sa_parc_materiels).toEqual(expect.arrayContaining([
      expect.objectContaining({
        sa_type_ligne: 'Location',
        sa_materiel: 'Location Ricoh Im C3000',
        sa_prix_mensuel_ht: euro(220),
      }),
    ]));
    expect(out.parc_bureautique).toEqual([
      expect.objectContaining({
        marque: 'Ricoh',
        modele: 'Im C3000',
        prix_clic_noir: 0.0045,
        prix_clic_couleur: 0.045,
      }),
    ]);
    expect(out.sa_synthese_categories).toEqual(expect.arrayContaining([
      expect.objectContaining({
        designation: 'Matériel et locations',
        prix_mensuel_ht: euro(220),
        prix_trimestriel_ht: euro(660),
      }),
    ]));
    expect(out.sa_total_mensuel_ht).toBe(euro(277));
    expect(out.sa_total_trimestriel_ht).toBe(euro(831));
  });

  it('reconcilie les montants trimestriels SA issus d une facture trimestrielle divisee par 3', () => {
    const out = buildSaWordData({
      situation_actuelle: {
        abonnements: [{ libelle: 'Forfait MultiServices', operateur: 'RICOH', tarif_net_mensuel: 486 }],
        charges_variables: [{ libelle: 'Coûts copies supplémentaires', operateur: 'RICOH', montant: 42.33 }],
      },
    });
    const lignes = out.lignes as UnknownRecord[];
    expect(lignes[0].prix_trimestriel_ht).toBe(euro(1458));
    expect(lignes[1].prix_trimestriel_ht).toBe(euro(127));
    expect(out.sa_total_trimestriel_ht).toBe(euro(1585));
  });
});
