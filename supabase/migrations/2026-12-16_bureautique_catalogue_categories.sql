-- Étend les catégories de produits du catalogue pour supporter les catégories métier bureautique
ALTER TABLE public.catalogues_produits
  DROP CONSTRAINT IF EXISTS catalogues_produits_categorie_check;

ALTER TABLE public.catalogues_produits
  ADD CONSTRAINT catalogues_produits_categorie_check
  CHECK (categorie IN (
    'mobile',
    'internet',
    'fixe',
    'cloud',
    'equipement',
    'autre',
    'cadeau',
    'installation',
    'copieur',
    'maintenance',
    'logiciel'
  ));
