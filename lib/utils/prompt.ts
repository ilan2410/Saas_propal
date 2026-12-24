import { MERGEABLE_CATEGORIES, BUREAUTIQUE_MERGEABLE_CATEGORIES, getMergeLabel } from '@/components/admin/organizationFormConfig';

export function generateMergedPrompt(
  basePrompt: string,
  mergedCategories: string[]
): string {
  const promptWithoutPreviousMergeRule = basePrompt
    .replace(/\n{0,2}RÈGLE DE FUSION (?:TÉLÉCOM|BUREAUTIQUE):\n(?:- .*\n?)+/g, '')
    .trim();

  const isBureautiqueMerge = mergedCategories.some((cat) =>
    BUREAUTIQUE_MERGEABLE_CATEGORIES.some((b) => b.id === cat)
  );
  const includesMateriel = mergedCategories.includes('location_materiel');
  const mergedTypes = mergedCategories
    .map((cat) => MERGEABLE_CATEGORIES.find((m) => m.id === cat)?.type)
    .filter((t): t is string => Boolean(t));

  if (isBureautiqueMerge) {
    return `${promptWithoutPreviousMergeRule}

RÈGLE DE FUSION BUREAUTIQUE:
- Les catégories fusionnées (${getMergeLabel(mergedCategories)}) doivent être consolidées par machine/copieur dans situation_actuelle.lignes (et/ou dans le tableau unifié lignes).
- Chaque entrée correspond à un matériel identifié par son numéro de série ou modèle + site, regroupant ses informations de location, maintenance, facturation clics, compteurs, options et engagements.
`;
  }

  if (promptWithoutPreviousMergeRule.includes('"situation_actuelle"')) {
    return `${promptWithoutPreviousMergeRule}

RÈGLE DE FUSION TÉLÉCOM:
- Les catégories fusionnées (${getMergeLabel(mergedCategories)}) doivent être extraites dans situation_actuelle.lignes uniquement.
- Utilise situation_actuelle.lignes[].type pour distinguer les valeurs parmi : ${mergedTypes.join(', ')}.
- Ne crée pas de tableaux racine séparés lignes_mobiles, lignes_fixes, lignes_internet${includesMateriel ? ' ou location_materiel' : ''} lorsque situation_actuelle est présente.${includesMateriel ? `
- Pour les éléments de type "materiel", remplis libellé/matériel, quantité, tarif/loyer, leaser si présent, et date de fin d'engagement dans situation_actuelle.lignes.` : ''}
`;
  }

  const types = mergedTypes.length > 0 ? mergedTypes : mergedCategories;
  const mergedRowFields = includesMateriel
    ? `"numero_ligne": "0XXXXXXXXX", "type": "${types.join('|')}", "libelle": "Ligne ou matériel", "forfait": "Nom forfait", "materiel": "Description matériel", "quantite": "1", "tarif": "XX.XX", "date_fin_engagement": "JJ/MM/AAAA"`
    : `"numero_ligne": "0XXXXXXXXX", "type": "${types.join('|')}", "forfait": "Nom forfait", "quantite": "1", "tarif": "XX.XX", "date_fin_engagement": "JJ/MM/AAAA"`;
  const mergedStructure = `"lignes": [
    {${mergedRowFields}}
  ]`;

  let modifiedPrompt = basePrompt;

  for (const cat of mergedCategories) {
    const regex = new RegExp(`"${cat}":\\s*\\[[^\\]]*\\],?\\s*`, 'g');
    modifiedPrompt = modifiedPrompt.replace(regex, '');
  }

  if (mergedCategories.includes('location_materiel')) {
    modifiedPrompt = modifiedPrompt.replace(
      /("client":\s*\{[^}]*\}),?\s*/,
      `$1,\n  ${mergedStructure},\n  `
    );
  } else {
    const beforeInsert = modifiedPrompt;
    modifiedPrompt = modifiedPrompt.replace(
      /("client":\s*\{[^}]*\}),?\s*("lignes_|"location_)/,
      `$1,\n  ${mergedStructure},\n  $2`
    );

    if (modifiedPrompt === beforeInsert) {
      modifiedPrompt = modifiedPrompt.replace(
        /("client":\s*\{[^}]*\}),?\s*/,
        `$1,\n  ${mergedStructure},\n  `
      );
    }
  }

  modifiedPrompt = modifiedPrompt.replace(/,(\s*[}\]])/g, '$1');
  modifiedPrompt = modifiedPrompt.replace(/,\s*,/g, ',');

  return modifiedPrompt;
}

export function ensureChampsActifsPlaceholder(prompt: string): string {
  if (!prompt) return 'CHAMPS À EXTRAIRE:\n{liste_champs_actifs}';
  if (prompt.includes('{liste_champs_actifs}')) return prompt;

  const lines = prompt.split(/\r?\n/);
  const indexChamps = lines.findIndex((l) => /^\s*CHAMPS\s*[ÀA]\s*EXTRAIRE\s*:\s*$/i.test(l));

  if (indexChamps >= 0) {
    const alreadyInserted =
      lines[indexChamps + 1] && lines[indexChamps + 1].includes('{liste_champs_actifs}');
    if (alreadyInserted) return prompt;

    const nextLine = lines[indexChamps + 1] ?? '';
    if (!nextLine.trim()) {
      lines.splice(indexChamps + 1, 1, '{liste_champs_actifs}');
    } else {
      lines.splice(indexChamps + 1, 0, '{liste_champs_actifs}');
    }

    return lines.join('\n');
  }

  const indexRegles = lines.findIndex((l) => /^\s*R[ÈE]GLES\s*:\s*$/i.test(l));
  if (indexRegles >= 0) {
    lines.splice(indexRegles, 0, 'CHAMPS À EXTRAIRE:', '{liste_champs_actifs}', '');
    return lines.join('\n');
  }

  return `${prompt.trim()}\n\nCHAMPS À EXTRAIRE:\n{liste_champs_actifs}`;
}

export function renderPromptTemplate(options: {
  prompt_template: string;
  champs_actifs: string[];
  documentsPlaceholder?: string;
  secteur?: string;
}): string {
  const { prompt_template, champs_actifs, documentsPlaceholder = '[Documents fournis ci-dessus]', secteur = 'télécom' } = options;

  const safeTemplate = ensureChampsActifsPlaceholder(prompt_template);
  const champs = (champs_actifs || []).map((f) => `- ${f}`).join('\n');

  return safeTemplate
    .replace('{liste_champs_actifs}', champs)
    .replace('{documents}', documentsPlaceholder)
    .replace('{secteur}', secteur);
}

const BUREAUTIQUE_KEY_EXAMPLES: Record<string, unknown> = {
  fournisseur: 'Prestataire, distributeur ou constructeur actuel',
  raison_sociale: 'Entreprise cliente',
  nom: 'Nom',
  prenom: 'Prénom',
  fonction: 'Fonction',
  adresse: 'Adresse',
  code_postal: '75001',
  ville: 'Paris',
  siret: 'SIRET ou SIREN indiqué',
  ape: 'Code APE',
  capital: 'Capital social',
  forme_juridique: 'SAS/SARL/etc.',
  rcs: 'RCS',
  fax: '01 XX XX XX XX',
  marque: 'Marque',
  modele: 'Modèle',
  format: 'A3|A4|autre',
  couleur: 'couleur|noir et blanc',
  quantite: 1,
  numero_serie: 'Numéro de série',
  site: 'Site',
  materiel: 'Modèle ou numéro de série',
  loyer_mensuel: 0,
  duree_engagement_mois: 0,
  valeur_residuelle: 0,
  toner_inclus: true,
  pieces_incluses: true,
  main_oeuvre_incluse: true,
  sla: "Délai d'intervention",
  tarif_mensuel: 0,
  volume_inclus_noir: 0,
  volume_inclus_couleur: 0,
  prix_clic_noir: 0,
  prix_clic_couleur: 0,
  depassement_noir: 0,
  depassement_couleur: 0,
  compteur_noir: 0,
  compteur_couleur: 0,
  volume_mensuel_noir: 0,
  volume_mensuel_couleur: 0,
  description: 'Description',
  duree_mois: 0,
  reconduction_tacite: true,
  preavis_resiliation: 'Délai et unité',
};

function getExampleValueForKey(key: string, parentKey?: string, isBureautique = false): unknown {
  const k = key.toLowerCase();
  if (isBureautique) {
    if (k === 'type') {
      if (parentKey === 'materiels') return 'copieur|imprimante|scanner|multifonction';
      if (parentKey === 'options') return 'Option';
      if (parentKey === 'lignes') return 'materiel|maintenance|option';
    }
    if (k === 'numero_ligne') return 'Numéro de série ou contrat';
    if (k in BUREAUTIQUE_KEY_EXAMPLES) return BUREAUTIQUE_KEY_EXAMPLES[k];
  }
  if (k === 'numero_serie') return 'Numéro de série';
  if (k === 'numero_document') return 'FAC-2026-001';
  if (k.includes('email')) return 'email@exemple.com';
  if (k.includes('mobile')) return '06 XX XX XX XX';
  if (k.includes('fixe') || k.includes('telephone') || k.includes('téléphone')) return '01 XX XX XX XX';
  if (k.includes('date')) return 'JJ/MM/AAAA';
  if (k.includes('tarif') || k.includes('prix') || k.includes('montant') || k.includes('loyer')) return 'XX.XX';
  if (k.includes('quantite') || k.includes('quantité') || k.includes('qty')) return '1';
  if (k.includes('numero') || k.includes('numéro')) return isBureautique ? 'Numéro de série ou contrat' : '0XXXXXXXXX';
  return '...';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const SITUATION_ACTUELLE_STRUCTURE = {
  documents: [
    {
      type_document: 'facture|echeancier|contrat|autre',
      numero_document: '...',
      date_document: 'JJ/MM/AAAA',
      periode_facturation: {
        date_debut: 'JJ/MM/AAAA',
        date_fin: 'JJ/MM/AAAA',
      },
    },
  ],
  operateurs: [
    {
      nom: 'Nom opérateur',
      type: 'operateur_telecom',
    },
  ],
  leasers: [
    {
      nom: 'Nom leaser',
      type: 'organisme_financement',
    },
  ],
  sites: [
    {
      nom: 'Site principal',
      adresse: 'Adresse complète',
      code_postal: '75001',
      ville: 'Paris',
    },
  ],
  abonnements: [
    {
      libelle: 'Abonnement',
      reference_contrat: 'CTR-001',
      libelle_contrat: 'Contrat flotte mobile principal',
      engagement_ref: 'ENG-001',
      operateur: 'Nom opérateur',
      site: 'Site concerné',
      quantite: '1',
      tarif_brut_mensuel: 'XX.XX',
      remise_mensuelle: 'XX.XX',
      tarif_net_mensuel: 'XX.XX',
      precision_montant: 'HT',
      periode_facturation: 'mensuelle|trimestrielle|annuelle|autre',
    },
  ],
  locations: [
    {
      libelle: 'Location matériel',
      reference_contrat: 'CTR-LOC-001',
      libelle_contrat: 'Contrat location matériel',
      engagement_ref: 'ENG-LOC-001',
      leaser: 'Nom leaser',
      site: 'Site concerné',
      materiel: 'Description',
      quantite: '1',
      loyer_brut_mensuel: 'XX.XX',
      remise_mensuelle: 'XX.XX',
      loyer_net_mensuel: 'XX.XX',
      precision_montant: 'HT',
    },
  ],
  lignes: [
    {
      numero_ligne: '0XXXXXXXXX',
      type: 'fixe|mobile|internet|materiel',
      libelle: 'Ligne ou matériel',
      reference_contrat: 'CTR-001',
      libelle_contrat: 'Contrat flotte mobile principal',
      engagement_ref: 'ENG-001',
      forfait: 'Nom forfait',
      operateur: 'Nom opérateur',
      leaser: 'Nom leaser si type=materiel',
      site: 'Site concerné',
      materiel: 'Description si type=materiel',
      quantite: '1',
      tarif_brut_mensuel: 'XX.XX',
      remise_mensuelle: 'XX.XX',
      tarif_net_mensuel: 'XX.XX',
      precision_montant: 'HT',
      date_fin_engagement_source: 'JJ/MM/AAAA',
      date_limite_resiliation_calculee: 'JJ/MM/AAAA',
    },
  ],
  periodes_facturation: [
    {
      date_debut: 'JJ/MM/AAAA',
      date_fin: 'JJ/MM/AAAA',
      periodicite: 'mensuelle|trimestrielle|annuelle|autre',
    },
  ],
  engagements: [
    {
      reference_contrat: 'CTR-001',
      libelle_contrat: 'Contrat flotte mobile principal',
      engagement_ref: 'ENG-001',
      libelle: 'Contrat/ligne/service',
      operateur: 'Nom opérateur',
      site: 'Site concerné',
      elements_rattaches: ['06XXXXXXXX', 'Accès fibre siège'],
      date_fin_engagement_source: 'JJ/MM/AAAA',
      date_limite_resiliation_calculee: 'JJ/MM/AAAA',
      preavis_mois: 3,
    },
  ],
  total_abonnements: 'XX.XX',
  total_loyer_mensuel: 'XX.XX',
  total_materiel: 'XX.XX',
  totaux: {
    total_abonnements_source: 'XX.XX',
    total_abonnements_calcule: 'XX.XX',
    total_locations_source: 'XX.XX',
    total_locations_calcule: 'XX.XX',
    total_solution_actuelle_source: 'XX.XX',
    total_solution_actuelle_calcule: 'XX.XX',
    devise: 'EUR',
    precision: 'HT',
  },
  indemnites: {
    montant_source: 'XX.XX',
    montant_calcule: 'XX.XX',
    montant_estime: 'XX.XX',
    mois_restants_source: 'X',
    preavis_mois_source: 'X',
    base_mensuelle_source: 'XX.XX',
    mensualites_restantes: 'XX.XX',
    frais_resiliation_fixes: 'XX.XX',
    penalites: 'XX.XX',
    frais_materiel: 'XX.XX',
    services_annexes: 'XX.XX',
    source_retenue: 'source|estimation|aucune',
    fiabilite: 'forte|moyenne|faible|insuffisante',
    details_calcul: ['...'],
    motifs_manquants: ['...'],
    methode_calcul: '...',
  },
  ligne_bon_commande_materiel: {
    libelle: 'Remboursement de XX.XX € au titre du solde définitif de vos contrats téléphoniques.',
    montant: 'XX.XX',
  },
};

const BUREAUTIQUE_SITUATION_ACTUELLE_STRUCTURE = {
  documents: [
    {
      type_document: 'facture|echeancier|contrat|autre',
      numero_document: 'FAC-2026-001',
      date_document: 'JJ/MM/AAAA',
      periode_facturation: {
        date_debut: 'JJ/MM/AAAA',
        date_fin: 'JJ/MM/AAAA',
      },
    },
  ],
  operateurs: [
    {
      nom: 'Nom mainteneur / distributeur',
      type: 'mainteneur_bureautique',
    },
  ],
  leasers: [
    {
      nom: 'Nom leaser',
      type: 'organisme_financement',
    },
  ],
  sites: [
    {
      nom: 'Site principal',
      adresse: 'Adresse complète',
      code_postal: '75001',
      ville: 'Paris',
    },
  ],
  abonnements: [
    {
      libelle: 'Forfait maintenance & copies',
      reference_contrat: 'CTR-MNT-001',
      libelle_contrat: 'Contrat de maintenance copieurs',
      engagement_ref: 'ENG-MNT-001',
      operateur: 'Nom mainteneur',
      site: 'Site concerné',
      quantite: 1,
      tarif_brut_mensuel: 'XX.XX',
      remise_mensuelle: 'XX.XX',
      tarif_net_mensuel: 'XX.XX',
      precision_montant: 'HT',
      periode_facturation: 'mensuelle|trimestrielle|annuelle|autre',
    },
  ],
  locations: [
    {
      libelle: 'Location copieur / multifonction',
      reference_contrat: 'CTR-LOC-001',
      libelle_contrat: 'Contrat location financière copieurs',
      engagement_ref: 'ENG-LOC-001',
      leaser: 'Nom leaser',
      site: 'Site concerné',
      materiel: 'Modèle ou numéro de série',
      quantite: 1,
      loyer_brut_mensuel: 'XX.XX',
      remise_mensuelle: 'XX.XX',
      loyer_net_mensuel: 'XX.XX',
      precision_montant: 'HT',
    },
  ],
  lignes: [
    {
      numero_ligne: 'Numéro de série ou contrat',
      type: 'materiel|maintenance|option',
      libelle: 'Copieur, contrat de maintenance ou option',
      reference_contrat: 'CTR-001',
      libelle_contrat: 'Contrat bureautique',
      engagement_ref: 'ENG-001',
      operateur: 'Nom mainteneur ou leaser',
      leaser: 'Nom leaser si location',
      site: 'Site concerné',
      materiel: 'Marque et modèle du copieur',
      quantite: 1,
      tarif_brut_mensuel: 'XX.XX',
      remise_mensuelle: 'XX.XX',
      tarif_net_mensuel: 'XX.XX',
      precision_montant: 'HT',
      date_fin_engagement_source: 'JJ/MM/AAAA',
      date_limite_resiliation_calculee: 'JJ/MM/AAAA',
    },
  ],
  periodes_facturation: [
    {
      date_debut: 'JJ/MM/AAAA',
      date_fin: 'JJ/MM/AAAA',
      periodicite: 'mensuelle|trimestrielle|annuelle|autre',
    },
  ],
  engagements: [
    {
      reference_contrat: 'CTR-001',
      libelle_contrat: 'Contrat location ou maintenance copieurs',
      engagement_ref: 'ENG-001',
      libelle: 'Copieur ou contrat concerné',
      operateur: 'Nom leaser ou mainteneur',
      site: 'Site concerné',
      elements_rattaches: ['Numéro de série ou modèle copieur'],
      date_fin_engagement_source: 'JJ/MM/AAAA',
      date_limite_resiliation_calculee: 'JJ/MM/AAAA',
      preavis_mois: 3,
    },
  ],
  total_abonnements: 'XX.XX',
  total_loyer_mensuel: 'XX.XX',
  total_materiel: 'XX.XX',
  totaux: {
    total_abonnements_source: 'XX.XX',
    total_abonnements_calcule: 'XX.XX',
    total_locations_source: 'XX.XX',
    total_locations_calcule: 'XX.XX',
    total_solution_actuelle_source: 'XX.XX',
    total_solution_actuelle_calcule: 'XX.XX',
    devise: 'EUR',
    precision: 'HT',
  },
  indemnites: {
    montant_source: 'XX.XX',
    montant_calcule: 'XX.XX',
    montant_estime: 'XX.XX',
    mois_restants_source: 'X',
    preavis_mois_source: 'X',
    base_mensuelle_source: 'XX.XX',
    mensualites_restantes: 'XX.XX',
    frais_resiliation_fixes: 'XX.XX',
    penalites: 'XX.XX',
    frais_materiel: 'XX.XX',
    services_annexes: 'XX.XX',
    source_retenue: 'source|estimation|aucune',
    fiabilite: 'forte|moyenne|faible|insuffisante',
    details_calcul: ['...'],
    motifs_manquants: ['...'],
    methode_calcul: '...',
  },
  ligne_bon_commande_materiel: {
    libelle: 'Remboursement de XX.XX € HT au titre du solde de rachat de vos contrats bureautique.',
    montant: 'XX.XX',
  },
};

const BUREAUTIQUE_SA_EXTRA_STRUCTURE = {
  materiels: [
    {
      type: 'copieur|imprimante|scanner|multifonction',
      marque: 'Marque',
      modele: 'Modèle',
      format: 'A3|A4|autre',
      couleur: 'couleur|noir et blanc',
      quantite: 1,
      numero_serie: 'Numéro de série',
      site: 'Site',
    },
  ],
  maintenance: [
    {
      materiel: 'Modèle ou numéro de série',
      toner_inclus: true,
      pieces_incluses: true,
      main_oeuvre_incluse: true,
      sla: "Délai d'intervention",
      tarif_mensuel: 0,
    },
  ],
  facturation_clics: [
    {
      materiel: 'Modèle ou numéro de série',
      volume_inclus_noir: 0,
      volume_inclus_couleur: 0,
      prix_clic_noir: 0,
      prix_clic_couleur: 0,
      depassement_noir: 0,
      depassement_couleur: 0,
    },
  ],
  releves_compteurs: [
    {
      materiel: 'Modèle ou numéro de série',
      date_releve: 'JJ/MM/AAAA',
      compteur_noir: 0,
      compteur_couleur: 0,
      volume_mensuel_noir: 0,
      volume_mensuel_couleur: 0,
    },
  ],
  options: [
    {
      materiel: 'Modèle ou numéro de série',
      type: 'Option',
      description: 'Description',
      tarif_mensuel: 0,
    },
  ],
};

function ensureSituationActuelleStructure(root: Record<string, unknown>, isBureautique = false): void {
  if (!isPlainObject(root.situation_actuelle)) {
    root.situation_actuelle = {};
  }
  const baseSaStructure = isBureautique
    ? BUREAUTIQUE_SITUATION_ACTUELLE_STRUCTURE
    : SITUATION_ACTUELLE_STRUCTURE;
  // En bureautique, n'injecte dans situation_actuelle que les blocs qui ne sont
  // pas déjà déclarés à la racine (évite les doublons racine + SA).
  const extraBureautique: Record<string, unknown> = {};
  if (isBureautique) {
    for (const [k, v] of Object.entries(BUREAUTIQUE_SA_EXTRA_STRUCTURE)) {
      if (!(k in root)) extraBureautique[k] = v;
    }
  }
  root.situation_actuelle = {
    ...(root.situation_actuelle as Record<string, unknown>),
    ...baseSaStructure,
    ...extraBureautique,
  };
  if (isBureautique) {
    const sa = root.situation_actuelle as Record<string, unknown>;
    for (const k of Object.keys(BUREAUTIQUE_SA_EXTRA_STRUCTURE)) {
      if (k in root) delete sa[k];
    }
  }
  delete root.location_materiel;
  delete root.lignes_mobiles;
  delete root.lignes_fixes;
  delete root.lignes_internet;
}

function isGenericPlaceholder(val: unknown, isBureautique: boolean): boolean {
  if (val === undefined || val === '...') return true;
  if (isBureautique && typeof val === 'string') {
    if (val === '0XXXXXXXXX' || val === 'fixe|mobile|internet|materiel') return true;
    if (/contrats téléphoniques|flotte mobile|operateur_telecom/i.test(val)) return true;
  }
  return false;
}

function applyFieldPathToStructure(root: unknown, fieldPath: string, isBureautique = false): void {
  if (!isPlainObject(root)) return;
  if (!fieldPath || typeof fieldPath !== 'string') return;

  const segments = fieldPath.split('.').filter(Boolean);
  if (segments.length === 0) return;

  let cursor: Record<string, unknown> = root;
  let parentKey: string | undefined;

  for (let i = 0; i < segments.length; i += 1) {
    const rawSeg = segments[i];
    const isArray = rawSeg.endsWith('[]');
    const key = isArray ? rawSeg.slice(0, -2) : rawSeg;
    const isLeaf = i === segments.length - 1;

    if (isLeaf) {
      if (!isArray) {
        if (isGenericPlaceholder(cursor[key], isBureautique)) {
          cursor[key] = getExampleValueForKey(key, parentKey, isBureautique);
        }
      } else {
        if (!Array.isArray(cursor[key])) {
          cursor[key] = [{}];
        }
      }
      return;
    }

    if (isArray) {
      if (!Array.isArray(cursor[key])) {
        cursor[key] = [{}];
      }
      const arr = cursor[key] as unknown[];
      if (arr.length === 0 || !isPlainObject(arr[0])) {
        cursor[key] = [{}];
      }
      cursor = (cursor[key] as unknown[])[0] as Record<string, unknown>;
    } else {
      if (!isPlainObject(cursor[key])) {
        cursor[key] = {};
      }
      cursor = cursor[key] as Record<string, unknown>;
    }
    parentKey = key;
  }
}

type AllowedNode = {
  leaf?: boolean;
  isArray?: boolean;
  children?: Record<string, AllowedNode>;
  item?: AllowedNode;
};

function buildAllowedTree(fields: string[]): AllowedNode {
  const root: AllowedNode = { children: {} };

  for (const fieldPath of fields || []) {
    if (!fieldPath || typeof fieldPath !== 'string') continue;

    const segments = fieldPath.split('.').filter(Boolean);
    if (segments.length === 0) continue;

    let cursor = root;

    for (let i = 0; i < segments.length; i += 1) {
      const rawSeg = segments[i];
      const isArray = rawSeg.endsWith('[]');
      const key = isArray ? rawSeg.slice(0, -2) : rawSeg;
      if (!key) continue;

      if (!cursor.children) cursor.children = {};

      if (!cursor.children[key]) {
        cursor.children[key] = isArray ? { isArray: true, item: { children: {} } } : { children: {} };
      }

      const next = cursor.children[key];
      const isLeaf = i === segments.length - 1;

      if (isLeaf) {
        next.leaf = true;
      }

      if (isArray) {
        if (!next.item) next.item = { children: {} };
        cursor = next.item;
      } else {
        cursor = next;
      }
    }
  }

  return root;
}

function pruneStructureByAllowedTree(obj: unknown, allowed: AllowedNode): void {
  if (!isPlainObject(obj)) return;

  const allowedChildren = allowed.children || {};

  for (const key of Object.keys(obj)) {
    const rule = allowedChildren[key];
    if (!rule) {
      delete obj[key];
      continue;
    }

    const value = obj[key];

    if (Array.isArray(value)) {
      const itemRule = rule.isArray ? rule.item : rule.item || rule;

      const arr = value as unknown[];
      if (arr.length > 0 && isPlainObject(arr[0])) {
        pruneStructureByAllowedTree(arr[0], itemRule || { children: {} });
        arr.splice(1);
      }

      const first = arr[0];
      const firstIsEmptyObject =
        isPlainObject(first) && Object.keys(first).length === 0;

      if (!rule.leaf && (!itemRule || arr.length === 0 || firstIsEmptyObject)) {
        delete obj[key];
      }
      continue;
    }

    if (isPlainObject(value)) {
      const nextAllowed = rule.isArray ? rule.item || { children: {} } : rule;
      pruneStructureByAllowedTree(value, nextAllowed);

      if (!rule.leaf && Object.keys(value).length === 0) {
        delete obj[key];
      }
      continue;
    }

    if (!rule.leaf) {
      delete obj[key];
    }
  }
}

export function updateExpectedJsonStructureFromFields(
  prompt: string,
  fields: string[],
  options?: { prune?: boolean }
): string {
  if (!prompt) return prompt;
  if (!fields || fields.length === 0) return prompt;

  const structureIndex = prompt.search(/\bSTRUCTURE\s+JSON\s+ATTENDUE\s*:/i);
  if (structureIndex < 0) return prompt;

  const champsIndex = prompt.search(/^\s*CHAMPS\s*[ÀA]\s*EXTRAIRE\s*:\s*$/im);
  if (champsIndex < 0) return prompt;

  const jsonStart = prompt.indexOf('{', structureIndex);
  if (jsonStart < 0 || jsonStart > champsIndex) return prompt;

  const jsonEnd = prompt.lastIndexOf('}', champsIndex);
  if (jsonEnd < 0 || jsonEnd <= jsonStart) return prompt;

  const jsonText = prompt.slice(jsonStart, jsonEnd + 1);
  let parsed: unknown;

  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return prompt;
  }

  if (!isPlainObject(parsed)) return prompt;

  const isBureautiquePrompt =
    /bureautique|copieur|facturation_clics/i.test(prompt) ||
    Boolean(parsed.facturation_clics || parsed.materiels);

  if (fields.some((f) => f === 'situation_actuelle' || f.startsWith('situation_actuelle.'))) {
    ensureSituationActuelleStructure(parsed, isBureautiquePrompt);
  }

  for (const f of fields) {
    applyFieldPathToStructure(parsed, f, isBureautiquePrompt);
  }

  if (options?.prune) {
    const allowed = buildAllowedTree(fields);
    pruneStructureByAllowedTree(parsed, allowed);
  }

  if (fields.some((f) => f === 'situation_actuelle' || f.startsWith('situation_actuelle.'))) {
    if (!options?.prune || fields.includes('situation_actuelle')) {
      ensureSituationActuelleStructure(parsed, isBureautiquePrompt);
    } else if (isPlainObject(parsed.situation_actuelle)) {
      const baseSa = isBureautiquePrompt
        ? BUREAUTIQUE_SITUATION_ACTUELLE_STRUCTURE
        : SITUATION_ACTUELLE_STRUCTURE;
      const sa = parsed.situation_actuelle as Record<string, unknown>;
      sa.totaux = baseSa.totaux;
      sa.indemnites = baseSa.indemnites;
      sa.ligne_bon_commande_materiel = baseSa.ligne_bon_commande_materiel;
      if (isBureautiquePrompt) {
        for (const k of Object.keys(BUREAUTIQUE_SA_EXTRA_STRUCTURE)) {
          if (k in parsed) delete sa[k];
        }
      }
    }
  }

  const updatedJson = JSON.stringify(parsed, null, 2);
  return `${prompt.slice(0, jsonStart)}${updatedJson}${prompt.slice(jsonEnd + 1)}`;
}
