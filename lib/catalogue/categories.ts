import type { CatalogueCategorie, CatalogueSecteur } from '@/types';

export interface CategorieOption {
  value: CatalogueCategorie;
  label: string;
}

const CATEGORIES: Record<CatalogueSecteur, CategorieOption[]> = {
  telephonie: [
    { value: 'mobile', label: 'Mobile' },
    { value: 'internet', label: 'Internet' },
    { value: 'fixe', label: 'Fixe' },
    { value: 'cloud', label: 'Cloud' },
    { value: 'equipement', label: 'Équipement' },
    { value: 'cadeau', label: 'Cadeau' },
    { value: 'installation', label: 'Installation' },
    { value: 'autre', label: 'Autre' },
  ],
  bureautique: [
    { value: 'copieur', label: 'Copieur / Multifonction' },
    { value: 'maintenance', label: 'Maintenance' },
    { value: 'logiciel', label: 'Logiciel / GED' },
    { value: 'equipement', label: 'Équipement / Option' },
    { value: 'cloud', label: 'Cloud' },
    { value: 'installation', label: 'Installation / Livraison' },
    { value: 'cadeau', label: 'Cadeau' },
    { value: 'autre', label: 'Autre' },
  ],
};

/** Sans secteur (catalogue global « Tous »), les catégories des deux secteurs sont réunies. */
export function getCategorieOptions(secteur?: CatalogueSecteur): CategorieOption[] {
  if (secteur) return CATEGORIES[secteur];
  const telephonie = CATEGORIES.telephonie;
  const known = new Set(telephonie.map((o) => o.value));
  return [...telephonie, ...CATEGORIES.bureautique.filter((o) => !known.has(o.value))];
}

export function isCategorieDuSecteur(categorie: unknown, secteur: CatalogueSecteur): categorie is CatalogueCategorie {
  return CATEGORIES[secteur].some((o) => o.value === categorie);
}

export function normalizeCategorie(categorie: unknown, secteur: CatalogueSecteur): CatalogueCategorie {
  return isCategorieDuSecteur(categorie, secteur) ? categorie : CATEGORIES[secteur][0].value;
}
