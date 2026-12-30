import type { SpLibelleKey, SpLibellesConfig, SpWidgetLibelleKey } from '@/types';

export const SP_WIDGET_LIBELLES_DEFAUT: Record<SpWidgetLibelleKey, string> = {
  marge: 'Marge & Loyer',
  indemnite: 'Indemnité rés.',
};

export function resolveWidgetLibelle(config: SpLibellesConfig | undefined, key: SpWidgetLibelleKey): string {
  return config?.widgets?.[key]?.trim() || SP_WIDGET_LIBELLES_DEFAUT[key];
}

export const SP_LIBELLES_DEFAUT: Record<SpLibelleKey, string> = {
  fixe: 'Fixe',
  mobile: 'Mobile',
  internet: 'Internet',
  autres_mensuels: 'Autres',
  total_mensuel: 'Total mensuel',
  montant_annee_lissee: 'Montant année lissée',
  materiel: 'Matériel',
  cadeaux: 'Cadeaux',
  installations: 'Installations',
  fas: 'FAS',
  autres_ponctuels: 'Autres',
  total_ponctuel: 'Total ponctuel',
  loyer_total_ponctuel: 'Total ponctuel',
  remise_mois_offert: 'Remise mois offert',
  indemnites: 'Indemnités',
  marge: 'Marge',
  base_loyer: 'Base loyer',
  loyer_mensuel: 'Mensuel',
  loyer_trimestriel: 'Trimestriel',
  montant_finance: 'Montant financé',
  copies_mensuelles: 'Copies/trimestre',
};

/** Lignes masquées tant qu'elles ne sont pas activées explicitement. */
const MASQUE_PAR_DEFAUT: ReadonlySet<SpLibelleKey> = new Set(['montant_finance', 'montant_annee_lissee']);

export const SP_LIBELLES_GROUPES: { titre: string; cles: SpLibelleKey[] }[] = [
  { titre: 'Abonnements', cles: ['fixe', 'mobile', 'internet', 'autres_mensuels', 'total_mensuel'] },
  {
    titre: 'Ponctuel',
    cles: ['materiel', 'cadeaux', 'installations', 'fas', 'autres_ponctuels', 'total_ponctuel'],
  },
  {
    titre: 'Loyer',
    cles: [
      'loyer_total_ponctuel',
      'remise_mois_offert',
      'indemnites',
      'marge',
      'base_loyer',
      'loyer_mensuel',
      'loyer_trimestriel',
      'montant_annee_lissee',
      'montant_finance',
    ],
  },
  { titre: 'Parc bureautique', cles: ['copies_mensuelles'] },
];

export const SP_LIBELLES_BUREAUTIQUE_DEFAUT: Partial<Record<SpLibelleKey, string>> = {
  fixe: 'Location Copieurs',
  mobile: 'Maintenance',
  internet: 'Logiciels & Cloud',
  autres_mensuels: 'Autres abonnements',
  total_mensuel: 'Total maintenance & abonnements',
  materiel: 'Copieurs',
  installations: 'Options',
  cadeaux: 'Cadeaux',
  fas: 'Frais de dossier / FAS',
  autres_ponctuels: 'Autres frais ponctuels',
  total_ponctuel: 'Total copieurs & options',
  loyer_total_ponctuel: 'Total copieurs & options',
  indemnites: 'Rachat de contrat',
  marge: 'Marge',
  base_loyer: 'Base loyer',
  loyer_mensuel: 'Loyer mensuel',
  loyer_trimestriel: 'Loyer trimestriel',
  montant_annee_lissee: 'Montant année lissée',
  montant_finance: 'Montant financé',
  copies_mensuelles: 'Copies/trimestre',
};

export function resolveLibelle(
  config: SpLibellesConfig | undefined,
  key: SpLibelleKey,
  secteur?: string,
): string {
  const custom = config?.[key]?.label?.trim();
  if (custom) {
    if (secteur === 'bureautique' && key === 'mobile' && custom === 'Maintenance & Clics') {
      return 'Maintenance';
    }
    if (secteur === 'bureautique' && key === 'materiel' && custom === 'Copieurs & Options') {
      return 'Copieurs';
    }
    if (key === 'copies_mensuelles' && custom === 'Copies/mois') {
      return 'Copies/trimestre';
    }
    return custom;
  }
  if (secteur === 'bureautique' && SP_LIBELLES_BUREAUTIQUE_DEFAUT[key]) {
    return SP_LIBELLES_BUREAUTIQUE_DEFAUT[key]!;
  }
  return SP_LIBELLES_DEFAUT[key];
}

export function isLibelleVisible(
  config: SpLibellesConfig | undefined,
  key: SpLibelleKey,
  secteur?: string,
): boolean {
  if (secteur === 'bureautique' && key === 'remise_mois_offert') return false;
  return config?.[key]?.visible ?? !MASQUE_PAR_DEFAUT.has(key);
}

/** Ne conserve que les libellés et visibilités qui diffèrent des valeurs par défaut. */
export function compacterLibelles(config: SpLibellesConfig, secteur?: string): SpLibellesConfig {
  const out: SpLibellesConfig = {};
  for (const key of Object.keys(SP_LIBELLES_DEFAUT) as SpLibelleKey[]) {
    if (secteur === 'bureautique' && key === 'remise_mois_offert') continue;
    const label = config[key]?.label?.trim();
    const defaultLabel = resolveLibelle(undefined, key, secteur);
    const customLabel = label && label !== defaultLabel ? label : undefined;
    const visible = isLibelleVisible(config, key, secteur);
    const defaultVisible = isLibelleVisible(undefined, key, secteur);
    if (!customLabel && visible === defaultVisible) continue;
    out[key] = {
      ...(customLabel ? { label: customLabel } : {}),
      ...(visible !== defaultVisible ? { visible } : {}),
    };
  }
  for (const key of Object.keys(SP_WIDGET_LIBELLES_DEFAUT) as SpWidgetLibelleKey[]) {
    const label = config.widgets?.[key]?.trim();
    if (label && label !== SP_WIDGET_LIBELLES_DEFAUT[key]) {
      out.widgets = { ...out.widgets, [key]: label };
    }
  }
  return out;
}
