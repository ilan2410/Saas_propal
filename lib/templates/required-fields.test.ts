import { describe, expect, it } from 'vitest';
import { withRequiredTemplateFields } from './required-fields';
import { BUREAUTIQUE_DEFAULT_PROMPT } from './bureautique-prompt';
import { updateExpectedJsonStructureFromFields } from '@/lib/utils/prompt';
import { BUREAUTIQUE_FIELDS, getArrayFieldsForSecteur, getSelectedTelecomCategories } from '@/components/admin/organizationFormConfig';

describe('champs obligatoires du template', () => {
  it('ajoute SA à la téléphonie et à la bureautique sans doubler les champs SA existants', () => {
    expect(withRequiredTemplateFields('telephonie', ['client.nom'])).toEqual(['client.nom', 'situation_actuelle']);
    expect(withRequiredTemplateFields('telephonie', ['situation_actuelle.lignes'])).toEqual(['situation_actuelle.lignes']);
    expect(withRequiredTemplateFields('bureautique', ['materiels[].modele'])).toEqual(['materiels[].modele', 'situation_actuelle']);
    expect(withRequiredTemplateFields('bureautique', ['situation_actuelle.locations'])).toEqual(['situation_actuelle.locations']);
  });

  it('permet de fusionner les catégories bureautique en un tableau consolidé', () => {
    const selected = getSelectedTelecomCategories(['materiels', 'locations', 'maintenance', 'client'], 'bureautique');
    expect(selected).toEqual(['materiels', 'locations', 'maintenance']);

    const arrays = getArrayFieldsForSecteur('bureautique', ['materiels', 'locations', 'maintenance']);
    expect(arrays[0]?.id).toBe('lignes');
    expect(arrays[0]?.label).toContain('Matériels');
    expect(arrays[0]?.label).toContain('Locations');
    expect(arrays[0]?.rowFields.some((f) => f.id === 'numero_serie')).toBe(true);
    expect(arrays[0]?.rowFields.some((f) => f.id === 'loyer_mensuel')).toBe(true);
  });

  it('produit un JSON bureautique correspondant aux champs sélectionnés', () => {
    const result = updateExpectedJsonStructureFromFields(
      BUREAUTIQUE_DEFAULT_PROMPT,
      ['client.contact.nom', 'materiels[].modele', 'facturation_clics[].prix_clic_couleur'],
      { prune: true },
    );
    const json = result.split('STRUCTURE JSON ATTENDUE:\n')[1].split('\n\nCHAMPS À EXTRAIRE:')[0];
    expect(JSON.parse(json)).toEqual({
      client: { contact: { nom: 'Nom' } },
      materiels: [{ modele: 'Modèle' }],
      facturation_clics: [{ prix_clic_couleur: 0 }],
    });
    expect(result).toContain('{documents}');
    expect(result).toContain('{liste_champs_actifs}');
  });

  it('génère une situation_actuelle bureautique sans jargon télécom ni doublons', () => {
    const allBureautiqueFields = Object.values(BUREAUTIQUE_FIELDS).flat();
    const result = updateExpectedJsonStructureFromFields(
      BUREAUTIQUE_DEFAULT_PROMPT,
      allBureautiqueFields,
      { prune: true },
    );
    expect(result).not.toContain('fixe|mobile|internet');
    expect(result).not.toContain('0XXXXXXXXX');
    expect(result).not.toContain('contrats téléphoniques');
    expect(result).not.toContain('flotte mobile');
    const json = JSON.parse(result.split('STRUCTURE JSON ATTENDUE:\n')[1].split('\n\nCHAMPS À EXTRAIRE:')[0]);
    expect(json.situation_actuelle.lignes[0].type).toBe('materiel|maintenance|option');
    expect(json.situation_actuelle.ligne_bon_commande_materiel.libelle).toContain('contrats bureautique');
    expect(json.releves_compteurs[0].volume_mensuel_noir).toBe(0);
    expect(json.releves_compteurs[0].volume_mensuel_couleur).toBe(0);
    // Pas de doublon entre la racine et situation_actuelle
    expect(json.situation_actuelle.materiels).toBeUndefined();
    expect(json.situation_actuelle.releves_compteurs).toBeUndefined();
  });
});
