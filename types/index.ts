// Types globaux pour l'application

export type Secteur = 'telephonie' | 'bureautique' | 'mixte';
export type FileType = 'excel' | 'word' | 'pdf';
export type TemplateStatus = 'brouillon' | 'teste' | 'actif';
export type PropositionStatus = 'draft' | 'processing' | 'ready' | 'extracted' | 'exported' | 'error';
export type TransactionStatus = 'pending' | 'succeeded' | 'failed' | 'refunded';
export type CatalogueCategorie = 'mobile' | 'internet' | 'fixe' | 'cloud' | 'equipement' | 'autre' | 'cadeau' | 'installation' | 'copieur' | 'maintenance' | 'logiciel';
export type CatalogueSecteur = 'telephonie' | 'bureautique';
export type UpdateMode = 'skip' | 'upsert';

// Organization (Client de la plateforme)
export interface Organization {
  id: string;
  nom: string;
  email: string;
  secteur: Secteur;
  claude_model: string;
  prompt_template: string;
  prompt_version: number;
  champs_defaut: string[];
  tarif_par_proposition: number;
  credits: number;
  quotas: {
    tailleMaxDocumentMB: number;
    nombreMaxDocumentsParProposition: number;
    tokensMaxParProposition: number;
  };
  stripe_customer_id?: string;
  pdf_header_logo_url?: string;
  pdf_footer_text?: string;
  
  // Nouveaux champs
  logo_url?: string;
  contact_prenom?: string;
  contact_nom?: string;
  telephone_fixe?: string;
  telephone_mobile?: string;
  siret?: string;
  adresse?: string;
  code_postal?: string;
  ville?: string;
  numero_tva?: string;
  nom_facturation?: string;
  adresse_facturation?: string; // Gardé pour rétrocompatibilité, mais on préfère les champs détaillés
  email_facturation?: string;
  adresse_ligne1_facturation?: string;
  adresse_ligne2_facturation?: string;
  ville_facturation?: string;
  code_postal_facturation?: string;
  pays_facturation?: string;
  telephone_facturation?: string;
  preferences?: OrganizationPreferences;
  sp_questions?: SpQuestion[];

  // Gestion d'équipe (sous-comptes commerciaux)
  commercial_default_permissions?: {
    view_all_propositions: boolean;
    manage_catalogue: boolean;
    manage_templates: boolean;
    view_credits_billing: boolean;
    download_proposition: boolean;
    download_comparatif_sa_sp: boolean;
    send_signature?: boolean;
  };

  created_at: string;
  updated_at: string;
}

export interface ClientConfigPermissions {
  templates: boolean;
  sp_questions: boolean;
  sp_mode_direct: boolean;
  sp_objectifs: boolean;
  sp_reference: boolean;
  sp_mode_client: boolean;
  sp_apparence: boolean;
  sp_preferences_produits: boolean;
  sp_ordre_categories: boolean;
  sp_libelles: boolean;
  sp_calcul_loyer: boolean;
  sp_calcul_resiliation: boolean;
  sp_remises_operateurs: boolean;
  sp_codes_promo: boolean;
}

export interface OrganizationPreferences {
  /** Autorise le client à accéder aux écrans de configuration Templates & SP (faux par défaut = mode clé en main). */
  client_config_enabled?: boolean;
  /** Permissions granulaires par onglet / sous-onglet de configuration côté client. */
  client_config_permissions?: Partial<ClientConfigPermissions>;
  theme?: 'light' | 'dark' | 'system';
  densite?: 'compact' | 'confortable';
  page_accueil?: '/dashboard' | '/templates' | '/propositions';
  notifications?: {
    alerte_credits_faibles?: boolean;
    seuil_credits?: number;
    email_proposition_generee?: boolean;
    email_recharge?: boolean;
    resume_hebdomadaire?: boolean;
    rappel_engagement?: boolean;
  };
  recharge_auto?: {
    actif?: boolean;
    seuil?: number;
    montant?: number;
  };
  abonnement?: {
    actif: boolean;
    statut: 'active' | 'trialing' | 'past_due' | 'canceled' | 'inactive';
    pack_id: 'starter' | 'pro' | 'business' | null;
    propositions_incluses: number;
    propositions_utilisees: number;
    periode_debut?: string | null;
    periode_fin?: string | null;
    stripe_subscription_id?: string | null;
    cancel_at_period_end?: boolean;
    source?: 'stripe' | 'admin';
    updated_at?: string;
  };
  sp_customization?: SpCustomization;
  sp_config_loyer?: SpConfigLoyer;
  sp_config_resiliation?: SpConfigResiliation;
  sp_config_mois_offerts?: SpConfigMoisOfferts;
  sp_regles_remise?: SpRegleRemise[];
  sp_codes_promo?: SpCodePromo[];
  sp_codes_promo_mode?: 'addition' | 'soustraction';
  sp_codes_promo_masquer_saisie?: boolean;
  sp_objectifs_config?: SpObjectifConfig[];
  /** Ordre des catégories SP (Internet, Fixe, Mobile, Matériel, bloc Remises) dans les tableaux SP. */
  sp_categories_order?: SpOrderItem[];
  /** Remises SP : regroupées dans un bloc positionnable, ou rangées avec leur catégorie. */
  sp_remises_mode?: SpRemisesMode;
  /** Ordre des catégories SP pour le secteur bureautique. */
  sp_categories_order_bureautique?: SpOrderItem[];
  /** Mode d'affichage des remises SP pour le secteur bureautique. */
  sp_remises_mode_bureautique?: SpRemisesMode;
  /** Ordre des catégories dans les tableaux SA multi-catégories (Word et Excel). */
  sa_categories_order?: SaOrderItem[];
  /** Remises SA : regroupées dans un bloc « Remises » positionnable, ou rangées avec leur catégorie. */
  sa_remises_mode?: SaRemisesMode;
  /** Ordre des catégories SA pour le secteur bureautique. */
  sa_categories_order_bureautique?: SaOrderItem[];
  /** Mode d'affichage des remises SA pour le secteur bureautique. */
  sa_remises_mode_bureautique?: SaRemisesMode;
  sepa_rum_config?: SepaRumConfig;
}

export type SepaRumMode = 'random' | 'prefix_random' | 'prefix_sequential';
export type SepaRumRandomCharset = 'digits' | 'alphanumeric';

export interface SepaRumConfig {
  actif?: boolean;
  mode: SepaRumMode;
  partie_fixe?: string;
  longueur_numero?: number;
  charset_aleatoire?: SepaRumRandomCharset;
  prochain_numero?: number;
}

export type SpCategorie = 'internet' | 'fixe' | 'mobile';
export type SaCategorie = 'fixe' | 'mobile' | 'internet' | 'location' | 'variable' | 'autre';
export type SaOrderItem = SaCategorie | 'remises';
export type SaRemisesMode = 'categorie' | 'separees';
export type SpOrderItem = SpCategorie | 'materiel' | 'remises';
export type SpRemisesMode = SaRemisesMode;

export type SpOutputFormat = 'pdf' | 'word';

export type SpLogoSize = 'small' | 'medium' | 'large';
export type SpLogoPosition = 'left' | 'right' | 'center' | 'above' | 'below';
export type SpTextAlignment = 'left' | 'center' | 'right';

export interface SpCustomization {
  logo_url?: string;
  /** @deprecated conservé pour rétro-compatibilité, plus modifiable depuis l'UI */
  company_name?: string;
  /** Design du questionnaire SP en réel : assistant guidé (par défaut) ou conversation type chat. */
  questionnaire_design?: 'wizard' | 'chat';
  primary_color?: string; // format hex #RRGGBB
  footer_text?: string;
  output_format?: SpOutputFormat;
  // Personnalisation du logo
  logo_size?: SpLogoSize;
  logo_position?: SpLogoPosition; // position relative au titre
  // Personnalisation du titre
  title_text?: string;
  title_size?: number; // en points
  title_color?: string; // hex #RRGGBB
  title_alignment?: SpTextAlignment; // alignement horizontal du titre
  // Personnalisation du sous-titre
  subtitle_text?: string;
  subtitle_size?: number; // en points
  subtitle_color?: string; // hex #RRGGBB
  subtitle_alignment?: SpTextAlignment; // alignement horizontal du sous-titre
  // Fond d'écran du questionnaire SP (plein écran derrière la FloatingModal)
  questionnaire_bg_type?: 'none' | 'color' | 'gradient' | 'image';
  questionnaire_bg_url?: string;
  questionnaire_bg_color?: string;
  questionnaire_bg_gradient?: { from: string; to: string; direction: string };
  questionnaire_bg_opacity?: number; // 0-100
  questionnaire_bg_blur?: number; // 0-20 px
  questionnaire_bg_overlay?: number; // 0-70 %
  questionnaire_bg_position?: string; // 'center', 'top left', etc.
  questionnaire_bg_size?: 'cover' | 'contain' | 'auto' | '100% 100%';
  questionnaire_bg_repeat?: 'no-repeat' | 'repeat' | 'repeat-x' | 'repeat-y';
}

// Template de proposition
export interface PropositionTemplate {
  id: string;
  organization_id: string;
  secteur?: CatalogueSecteur;
  nom: string;
  description?: string;
  file_url: string;
  file_name: string;
  file_type: FileType;
  file_size_mb: number;
  file_config: FileConfig;
  champs_actifs: string[];
  statut: TemplateStatus;
  test_result?: TestResult;
  created_at: string;
  updated_at: string;
}

// Configuration spécifique au format de fichier
export type FileConfig = ExcelConfig | WordConfig | PDFConfig;

export interface ExcelFieldStyle {
  horizontal?: 'left' | 'center' | 'right';
  vertical?: 'top' | 'middle' | 'bottom';
  bold?: boolean;
  fontSize?: number;
  /** Excel row height in points; shared by all cells on that row. */
  rowHeight?: number;
}

export type ExcelCompositionPartStyle = Pick<ExcelFieldStyle, 'bold' | 'fontSize'>;

export interface ExcelConfig {
  /** Group complete SA/SP table rows with a phone number first; disabled by default. */
  prioriserLignesAvecNumero?: boolean;
  /** Legacy single-sheet mapping, still accepted by the Excel generator. */
  feuilleCiblee?: string;
  cellMappings?: Record<string, string>;
  multiSheet?: boolean;
  sheetCount?: number;
  sheetMappings?: Array<{ sheetName: string; mapping: Record<string, string | string[]>; fieldStyles?: Record<string, ExcelFieldStyle> }>;
  composedMappings?: Array<{ sheetName: string; cellRef: string; template: string; style?: ExcelFieldStyle; fieldStyles?: Record<string, ExcelCompositionPartStyle> }>;
  arrayMappings?: Array<{
    arrayId: string;
    sheetName: string;
    startRow: number;
    stopCondition: 'empty_first_col' | 'max_rows';
    maxRows?: number;
    columnMapping: Record<string, string>;
    fieldStyles?: Record<string, ExcelFieldStyle>;
    composedColumns?: Array<{ column: string; template: string; style?: ExcelFieldStyle; fieldStyles?: Record<string, ExcelCompositionPartStyle> }>;
    overflowMode?: 'error' | 'insert_rows';
    /** Computed at generation time: worksheet rows per item (vertically merged template rows). */
    rowSpan?: number;
  }>;
  /** Explicit field types take priority over automatic money/identifier handling. */
  fieldTypes?: Record<string, 'text' | 'number' | 'date' | 'boolean' | 'image'>;
  forcerMajusculesVariables?: boolean;
  spVariablesCustom?: SpVariableCustom[];
  spTableauxFusionnes?: SpTableauFusionne[];
  spClausesConditionnelles?: SpClauseConditionnelle[];
  imageWidth?: number;
  imageHeight?: number;
  preserverFormules?: boolean;
  cellulesAvecFormules?: string[];
  tableauxDynamiques?: unknown[];
  /**
   * Si vrai : affiche les boutons d'export comparatif SA/SP (Excel et Word)
   * dans la fiche de proposition et à la génération. Défaut (absent) : false.
   */
  comparatif_sa_sp_actif?: boolean;
}

export type SpSortableTableId =
  | 'sp_situation_proposee_complet'
  | 'sp_situation_proposee_forfaits'
  | 'sp_materiel_detail'
  | 'sp_materiels_bureautique'
  | 'sp_maintenance_clics'
  | 'sp_options_bureautique'
  | 'sp_bdc_operateur_table'
  | 'sp_bdc_operateur_numeros_table'
  | 'sp_bdc_internet_table'
  | 'sp_bdc_materiel_table';

export type SpTableProductOrders = Partial<Record<SpSortableTableId, string[]>>;

export interface WordConfig {
  /** Group complete SA/SP table rows with a phone number first; disabled by default. */
  prioriserLignesAvecNumero?: boolean;
  formatVariables: string;
  fieldMappings: Record<string, string>;
  /**
   * Si vrai : toutes les variables ({{...}}) du document Word généré sont rendues
   * en MAJUSCULES. Le texte fixe du modèle n'est pas modifié. Défaut (absent) : false.
   */
  forcerMajusculesVariables?: boolean;
  tableauxDynamiques?: unknown[];
  imagesARemplacer?: Record<string, string>;
  // SP
  spEnabled?: boolean;
  spVariablesActives?: string[];
  spTableauxFusionnes?: SpTableauFusionne[];
  spVariablesCustom?: SpVariableCustom[];
  spClausesConditionnelles?: SpClauseConditionnelle[];
  sp_config_loyer?: SpConfigLoyer;
  sp_config_resiliation?: SpConfigResiliation;
  /**
   * Situation actuelle : comptabiliser les charges variables (consommations
   * hors forfait, pénalités de retard, frais ponctuels) dans le total mensuel.
   * Défaut (absent) : true.
   */
  inclure_charges_variables_sa?: boolean;
  sp_config_resume_ref?: SpConfigResumeRef;
  sp_config_mode_client?: SpConfigModeClient;
  sp_libelles?: SpLibellesConfig;
  sp_preferences_produits?: SpPreferencesProduits;
  sp_config_remises?: SpConfigRemises;
  sp_config_codes_promo?: SpConfigCodesPromo;
  sp_table_product_orders?: SpTableProductOrders;
  sp_config_mode_direct?: SpConfigModeDirect;
  /**
   * Si vrai : affiche les boutons d'export comparatif SA/SP (Excel et Word)
   * dans la fiche de proposition et à la génération. Défaut (absent) : false.
   */
  comparatif_sa_sp_actif?: boolean;
}

export interface PDFConfig {
  type: 'formulaire_remplissable';
  champsFormulaire: Record<string, string>;
}

// Résultat de test d'un template
export interface TestResult {
  extraction: {
    champsExtraits: Record<string, unknown>;
    confiance: Record<string, number>;
  };
  preview: {
    before: string;
    after: string;
  };
  validation: {
    champsManquants: string[];
    valeursIncertaines: Array<{
      champ: string;
      valeur: unknown;
      confiance: number;
    }>;
  };
  tokensUsed: {
    input: number;
    output: number;
    total: number;
  };
  cost: number;
}

// Proposition générée
export interface Proposition {
  selected_sub_template_ids?: string[] | null;
  id: string;
  template_id?: string;
  organization_id: string;
  nom_client?: string;
  source_documents: Array<{
    url: string;
    name: string;
    type: string;
  }>;
  extracted_data: Record<string, unknown>;
  extraction_confidence: Record<string, number>;
  filled_data?: Record<string, unknown>;
  original_template_url?: string;
  duplicated_template_url?: string;
  generated_file_name?: string;
  sepa_rum?: string | null;
  tokens_used: {
    input: number;
    output: number;
    total: number;
  };
  processing_time_ms?: number;
  cout_ia: number;
  champs_modifies?: string[];
  statut: PropositionStatus;
  error_message?: string;
  created_at: string;
  exported_at?: string;
  suggestions_generees?: SuggestionsGenerees;
  suggestions_editees?: SuggestionsGenerees;
}

export interface ModificationState {
  hasProductChanges: boolean;
  hasAnalysisUpdates: boolean;
  hasSynthesisUpdate: boolean;
  changedProductsCount: number;
}

// Analytics d'utilisation
export interface UsageAnalytics {
  id: string;
  organization_id: string;
  periode: string; // Format: 'YYYY-MM'
  propositions_count: number;
  tokens_total: {
    input: number;
    output: number;
    total: number;
  };
  cout_total: number;
  cout_ia_total: number;
  taux_succes: number;
  temps_moyen_ms: number;
  taux_modification: number;
  champs_plus_modifies: Array<{
    champ: string;
    count: number;
  }>;
  created_at: string;
}

// Transaction Stripe
export interface StripeTransaction {
  id: string;
  organization_id: string;
  stripe_payment_intent_id: string;
  stripe_session_id?: string;
  montant: number;
  credits_ajoutes: number;
  statut: TransactionStatus;
  created_at: string;
}

export interface CatalogueProduitTranche {
  id: string;
  qte_min: number;
  qte_max: number | null;
  prix_vente?: number;
  prix_mensuel?: number;
  prix_installation?: number;
}

export interface ProduitDestinations {
  proposition: boolean;
  bdc_operateur: boolean;
  bdc_materiel: boolean;
}

export interface CatalogueProduit {
  id: string;
  organization_id: string | null;
  secteur_catalogue?: CatalogueSecteur;
  categorie: CatalogueCategorie;
  nom: string;
  description?: string;
  fournisseur?: string;
  type_frequence: 'mensuel' | 'unique';
  mode_fas?: 'fixe_par_selection' | 'multiplie_par_quantite';
  prix_mensuel?: number;
  remise_type?: 'fixe' | 'pourcentage';
  remise_valeur?: number;
  prix_vente?: number;
  prix_installation?: number;
  engagement_mois?: number;
  image_url?: string;
  caracteristiques: Record<string, unknown>;
  tags: string[];
  est_produit_base: boolean;
  actif: boolean;
  prix_par_tranche?: CatalogueProduitTranche[];
  destinations?: ProduitDestinations;
  options_produits_ids?: string[];
  created_at: string;
  updated_at: string;
}

// Résultat d'extraction Claude
export interface ExtractionResult {
  data: Record<string, unknown>;
  confidence: Record<string, number>;
  tokensUsed: {
    input: number;
    output: number;
    total: number;
  };
  cost: number;
}

export type Suggestion = {
  ligne_actuelle: Record<string, unknown>;
  produit_propose_id?: string;
  produit_propose_nom: string;
  produit_propose_fournisseur?: string;
  prix_actuel: number;
  prix_propose: number;
  economie_mensuelle: number;
  justification: string;
};

export type SuggestionsSynthese = {
  cout_total_actuel: number;
  cout_total_propose: number;
  economie_mensuelle: number;
  economie_annuelle: number;
  ameliorations?: string[];
};

export type SuggestionsGenerees = {
  suggestions: Suggestion[];
  synthese: SuggestionsSynthese;
};

// ── Questions SP ──────────────────────────────────────────────────

export type SpQuestionSource =
  | 'catalogue'
  | 'aucune';

export interface SpCodePromo {
  id: string;
  nom: string;
  valeur: number;
}

/**
 * 'totalite' (défaut) et 'loyer' : la valeur du code est ajoutée/soustraite à la marge,
 * qui passe par la formule du loyer (comportement historique — identiques tant que le
 * code ne peut pas aussi impacter les abonnements).
 * 'abonnements' : la valeur est appliquée directement (1:1 €) sur le total des
 * abonnements, sans passer par la marge ni la formule du loyer.
 */
export type SpCibleCodePromo = 'totalite' | 'abonnements' | 'loyer';

export interface SpConfigCodesPromo {
  codes: SpCodePromo[];
  mode: 'addition' | 'soustraction';
  masquer_saisie: boolean;
  cible?: SpCibleCodePromo;
}

/** Détail d'un code promo appliqué sur la marge et/ou les abonnements SP (pour affichage/export). */
export interface SpCodePromoInfo {
  nom: string;
  valeur: number;
  mode: 'addition' | 'soustraction';
  cible: SpCibleCodePromo;
  /** Marge avant application du code promo (pertinent pour cible 'totalite' / 'loyer'). */
  margeAvant: number;
  /** Total abonnements avant application du code promo (pertinent pour cible 'abonnements'). */
  abonnementsAvant?: number;
}

export type SpQuestionAffichage =
  | 'boutons_choix_unique'
  | 'boutons_choix_multiple'
  | 'liste_deroulante'
  | 'liste_deroulante_choix_multiple'
  | 'oui_non'
  | 'texte_court'
  | 'texte_long'
  | 'nombre'
  | 'date'
  | 'remise_produits'
  | 'choix_liste_manuelle'
  | 'adresse_complete'
  | 'marge'
  | 'code_promo'
  | 'resume_ref'
  | 'affichage_loyer';

export type SpConditionOperateur =
  | 'egal'
  | 'different'
  | 'vide'
  | 'non_vide'
  | 'contient'
  | 'ne_contient_pas'
  | 'superieur'
  | 'inferieur'
  | 'plus_de_elements'
  | 'moins_de_elements'
  | 'element_ou'
  | 'quantite_superieure'
  | 'quantite_inferieure'
  | 'quantite_egale'
  | 'quantite_entre';

export type SpConditionLogique = 'ET' | 'OU';

export interface SpCondition {
  id: string;
  source: 'sa' | 'catalogue' | 'reponse_question' | 'suggestions' | 'panier_mot';
  variable_sa?: string;
  sous_champ_sa?: string;
  filtre_catalogue?: SpFiltresCatalogue;
  question_id?: string;
  /** Mot-clé recherché dans les noms de produits du panier SP (source "panier_mot"). */
  mot_cle?: string;
  operateur: SpConditionOperateur;
  valeur?: string | number;
  /** Borne supérieure pour l'opérateur "quantite_entre" (valeur = borne inférieure). */
  valeur_max?: string | number;
  logique?: SpConditionLogique;
}

export interface SpGroupeConditions {
  id: string;
  conditions: SpCondition[];
  logique_groupe?: SpConditionLogique;
}

export interface SpRegleRemise {
  id: string;
  nom: string;
  actif: boolean;
  groupes_conditions: SpGroupeConditions[];
  logique_declencheur?: SpConditionLogique;
  produits_ids?: string[];
  categories?: string[];
  fournisseurs?: string[];
}

export type SpModeRemiseTemplate = 'catalogue' | 'personnalisee' | 'aucune';

export interface SpRemiseProduitTemplate {
  mode: SpModeRemiseTemplate;
  remise_type?: 'fixe' | 'pourcentage';
  remise_valeur?: number;
}

export interface SpConfigRemises {
  actif: boolean;
  produits: Record<string, SpRemiseProduitTemplate>;
  regles: SpRegleRemise[];
  remise_globale?: {
    actif: boolean;
    remise_type: 'fixe' | 'pourcentage';
    remise_valeur: number;
  };
}

export interface SpRegleProduitAuto {
  id: string;
  nom: string;
  actif: boolean;
  produits_ids: string[];
  groupes_conditions: SpGroupeConditions[];
  logique_declencheur: SpConditionLogique;
}

export interface SpPreferencesProduits {
  produits_fixes_ids: string[];
  regles_auto: SpRegleProduitAuto[];
}

export interface SpFiltresCatalogue {
  categories?: string[];
  fournisseurs?: string[];
  type_facturation?: 'mensuel' | 'unique' | 'tous';
  produits_ids?: string[];
  depuis_reponse_question?: string;
  groupes?: SpGroupeConditions[];
  logique_racine?: SpConditionLogique;
}

export interface SpConsequence {
  type:
    | 'renseigner_variable'
    | 'afficher_question'
    | 'masquer_question'
    | 'filtrer_question'
    | 'aller_question'
    | 'afficher_message';
  variable_cible?: string;
  question_id?: string;
  filtre?: SpFiltresCatalogue;
  message_texte?: string;
  valeur_declencheur?: string;
}

export type SpQuestionSuggestionSource = 'indemnite_resiliation';

export interface SpQuestionNombreConfig {
  suggestion_source?: SpQuestionSuggestionSource;
  afficher_estimation?: boolean;
  afficher_detail_calcul?: boolean;
}

export interface SpQuestionBoucle {
  /** ID de la question dont la réponse donne le nombre d'itérations */
  source_nombre_question_id?: string;
  /** Nombre fixe d'itérations (alternatif à source_nombre_question_id) */
  nombre_fixe?: number;
  /** ID de la question dont la réponse (string[]) fournit les labels des itérations */
  source_labels_question_id?: string;
  /** Préfixe label par défaut (ex: "Site" → "Site 1", "Site 2"…) */
  label_prefix?: string;
  /** Champ SA contenant le tableau source des itérations — supporte les chemins imbriqués (ex: "situation_actuelle.lignes") */
  source_sa_array?: string;
  /** Sous-champ de chaque item SA à utiliser comme label d'itération (ex: "numero_ligne") */
  source_sa_label_champ?: string;
  /** Sous-champ sur lequel filtrer les items du tableau SA (ex: "type") */
  source_sa_filtre_champ?: string;
  /** Valeur attendue pour le filtre (ex: "mobile") */
  source_sa_filtre_valeur?: string;
}

export interface SpConfigResumeRef {
  partie_fixe: string;
  partie_variable?: 'loyer_sans_marge' | 'loyer_avec_marge' | 'aleatoire' | 'compteur' | 'date' | null;
  /** Prochain numéro du compteur (partie_variable = 'compteur'), incrémenté à chaque document généré. */
  prochain_numero?: number;
  /**
   * Moment où la partie variable de {{sp_reference}} est évaluée :
   * - `etat_final` (défaut, absent) : recalculée à la génération sur l'état
   *   final de toutes les réponses.
   * - `fige_popup` : on réutilise la valeur telle qu'affichée dans le popup
   *   `resume_ref` pendant le questionnaire (réponse `sp_reference_figee`).
   *   Fallback sur `etat_final` si aucune valeur figée n'a été enregistrée.
   */
  moment_calcul?: 'etat_final' | 'fige_popup';
}

export interface SpQuestion {
  id: string;
  template_id: string;
  ordre: number;
  actif: boolean;
  libelle: string;
  description?: string;
  source: SpQuestionSource;
  filtres_catalogue?: SpFiltresCatalogue;
  groupes_conditions?: SpGroupeConditions[];
  logique_declencheur?: SpConditionLogique;
  affichage: SpQuestionAffichage;
  options_libres?: boolean;
  nombre_max_resultats?: number;
  options_manuelles?: string[];
  validation_format?: 'aucune' | 'email' | 'telephone' | 'siret';
  obligatoire: boolean;
  valeur_defaut?: string;
  edition_type?: 'adresse_complete' | 'texte' | 'nombre' | 'date';
  nombre_config?: SpQuestionNombreConfig;
  consequences: SpConsequence[];
  priorite_ia: 'normale' | 'haute';
  sa_prefill?: boolean;
  /** Identifiant du groupe de boucle (toutes les questions avec le même id forment un bloc répété) */
  groupe_boucle_id?: string;
  /** Définition de la boucle (uniquement sur la première question du groupe) */
  boucle?: SpQuestionBoucle;
}

export interface SpQuestionReponse {
  question_id: string;
  valeur: string | boolean | string[] | SpAdresse;
}

// ── Objectifs SP ─────────────────────────────────────────────────

export interface SpObjectifMessage {
  id: string;
  ordre: number;
  label: string;
  texte: string;
  groupes_conditions: SpGroupeConditions[];
  logique_conditions: SpConditionLogique;
}

export interface SpObjectifConfig {
  id: string;
  template_id: string;
  ordre: number;
  actif: boolean;
  titre: string;
  question_id: string;
  icone?: string;
  messages: SpObjectifMessage[];
}

// ── Clauses conditionnelles (phrases injectées dans le Word) ──────────

export type SpClausePortee = 'global' | 'par_element';
export type SpClauseCollection = 'cadeaux_tous' | 'cadeaux_produits' | 'cadeaux_libres' | 'materiel';

/**
 * Phrase conditionnelle paramétrable, injectée dans le template Word via la
 * variable `{{sp_clause_<cle_variable>}}`. Le texte supporte des jetons `{nom}`
 * résolus à la génération (cf. lib/sp/renderClauses.ts). Stockée sur le template
 * dans `WordConfig.spClausesConditionnelles`.
 */
export interface SpClauseConditionnelle {
  id: string;
  actif: boolean;
  ordre: number;
  libelle: string;          // nom admin, ex: "Geste commercial"
  cle_variable: string;     // → {{sp_clause_<cle_variable>}}, ex: "geste"

  // Conditions (réutilise le moteur SpGroupeConditions / evaluateGroupes)
  groupes_conditions: SpGroupeConditions[];
  logique_conditions: SpConditionLogique;

  // Portée du rendu
  portee: SpClausePortee;
  collection?: SpClauseCollection;   // requis si portee = 'par_element'

  // Texte avec jetons {nom}, {montant}, {total_cadeaux}…
  texte: string;
  separateur?: string;      // séparateur entre éléments (par_element), défaut "\n"
}

/**
 * Saisie libre (option "Autre valeur") associée à une question SP catalogue
 * lorsque `options_libres === true`.
 * Stocké sous question_id = `libre_<instanceId>`, valeur = JSON stringifié.
 */
export interface SpProduitLibre {
  label: string;
  prix: number;
  categorie: CatalogueCategorie;
  type_frequence?: 'mensuel' | 'unique';
}

export interface SpAdresse {
  societe?: string;
  nom?: string;
  prenom?: string;
  fonction?: string;
  adresse: string;
  complement?: string;
  code_postal: string;
  ville: string;
  contact?: string;
  ligne_fixe?: string;
  ligne_mobile?: string;
  email?: string;
  siret?: string;
  pays?: string;
}

export interface SpMandatSepa {
  siren?: string;
  /** Raison sociale ou nom du titulaire du compte. */
  titulaire?: string;
  adresse?: string;
  code_postal?: string;
  ville?: string;
  pays?: string;
  iban?: string;
  bic?: string;
}

// ── Données SP structurées ────────────────────────────────────────

export interface SpBureautiqueSpecs {
  format?: string;
  couleur?: string;
  recto_verso?: string;
  vitesse_ppm?: string;
  volume_inclus_nb?: string;
  volume_inclus_couleur?: string;
  prix_clic_nb?: string;
  prix_clic_couleur?: string;
}

export interface SpBureautiqueWordFields {
  sp_format?: string;
  sp_couleur?: string;
  sp_recto_verso?: string;
  sp_vitesse_ppm?: string;
  sp_volume_inclus_nb?: string;
  sp_volume_inclus_couleur?: string;
  sp_prix_clic_nb?: string;
  sp_prix_clic_couleur?: string;
}

export interface SpLigneMobile extends SpBureautiqueWordFields {
  sp_nom_ligne: string;
  sp_numero?: string;
  sp_quantite?: string;
  sp_produit: string;
  sp_produit_id?: string;
  sp_produit_fournisseur?: string;
  sp_prix_actuel: string;
  sp_prix_actuel_trimestriel?: string;
  sp_prix_propose: string;
  sp_prix_propose_trimestriel?: string;
  sp_economie: string;
  sp_economie_trimestrielle?: string;
  sp_analyse: string;
  sp_justification: string;
  sp_type_ligne: 'Mobile';
  _prix_actuel_raw: number;
  _prix_propose_raw: number;
  _prix_avant_remise_operateur_raw?: number;
  _economie_raw: number;
}

type SpLigneBase = Omit<SpLigneMobile, 'sp_type_ligne'>;

export interface SpLigneFixe extends SpLigneBase {
  sp_type_ligne: 'Fixe';
}

export interface SpInternet extends SpLigneBase {
  sp_type_ligne: 'Internet';
}

export interface SpMateriel extends SpBureautiqueWordFields {
  sp_materiel_nom: string;
  sp_materiel_ref?: string;
  sp_materiel_description?: string;
  sp_materiel_quantite?: string;
  sp_materiel_prix_mensuel: string;
  sp_materiel_prix_trimestriel?: string;
  sp_materiel_duree_engagement: string;
  sp_materiel_commentaire: string;
  sp_materiel_produit_id?: string;
  sp_materiel_fournisseur?: string;
  sp_type_ligne: 'Materiel';
  _prix_mensuel_raw: number;
}

// ── Lot 4: Tables filtrées ────────────────────────────────────────

export interface SpSituationProposeeLigne extends SpBureautiqueWordFields {
  sp_sp_type: string;
  sp_sp_nom: string;
  sp_sp_numero?: string;
  sp_sp_quantite?: string;
  sp_sp_produit?: string;
  sp_sp_description: string;
  sp_sp_fournisseur?: string;
  sp_sp_prix_actuel?: string;
  sp_sp_prix_actuel_trimestriel?: string;
  sp_sp_prix_propose: string;
  sp_sp_prix_propose_trimestriel?: string;
  sp_sp_prix_avant_remise_operateur?: string;
  sp_sp_prix_total_avant_remise_operateur?: string;
  prix_total?: string;
  sp_sp_economie?: string;
  sp_sp_economie_trimestrielle?: string;
  sp_sp_analyse?: string;
  _prix_raw: number;
}

export interface SpMaterielDetail extends SpBureautiqueWordFields {
  sp_matd_nom: string;
  sp_matd_ref?: string;
  sp_matd_fournisseur?: string;
  sp_matd_quantite: string;
  sp_matd_prix_ht: string;
  sp_matd_prix_trimestriel_ht?: string;
  sp_matd_description: string;
  sp_matd_frequence: string;
  sp_matd_image_url?: string;
  sp_mat_image_url?: string;
  _prix_raw: number;
}

export interface SpBdcOperateurLigne extends SpBureautiqueWordFields {
  sp_bdc_op_type: string;
  sp_bdc_op_nom: string;
  sp_bdc_op_numero?: string;
  sp_bdc_op_produit?: string;
  sp_bdc_op_fournisseur?: string;
  sp_bdc_op_quantite: string;
  sp_bdc_op_prix_mensuel_ht: string;
  sp_bdc_op_prix_trimestriel_ht?: string;
  sp_bdc_op_prix_mensuel_ht_sans_remise: string;
  sp_bdc_op_prix_actuel?: string;
  sp_bdc_op_economie?: string;
  _prix_mensuel_raw: number;
}

export interface SpBdcInternetLigne extends SpBureautiqueWordFields {
  sp_bdc_int_nom: string;
  sp_bdc_int_produit?: string;
  sp_bdc_int_fournisseur?: string;
  sp_bdc_int_quantite: string;
  sp_bdc_int_prix_mensuel_ht: string;
  sp_bdc_int_prix_trimestriel_ht?: string;
  sp_bdc_int_prix_mensuel_ht_sans_remise: string;
  sp_bdc_int_prix_actuel?: string;
  _prix_mensuel_raw: number;
}

export interface SpBdcMaterielLigne extends SpBureautiqueWordFields {
  sp_bdc_mat_nom: string;
  sp_bdc_mat_ref?: string;
  sp_bdc_mat_description?: string;
  sp_bdc_mat_fournisseur?: string;
  sp_bdc_mat_quantite: string;
  sp_bdc_mat_prix_ht: string;
  sp_bdc_mat_prix_trimestriel_ht?: string;
  sp_bdc_mat_frequence: string;
  _prix_raw: number;
}

export interface SpCadeauLigne {
  sp_cadeau_nom: string;
  sp_cadeau_ref?: string;
  sp_cadeau_quantite: string;
  sp_cadeau_valeur_ht: string;
  _valeur_raw: number;
  /** true = saisie libre (« autre valeur »), false/absent = produit du catalogue */
  _libre?: boolean;
}

export interface SpIndemnitesCalculSnapshot {
  montant_source: number | null;
  montant_estime: number | null;
  montant_retenu: number | null;
  source_retenue: 'source' | 'estimation' | 'aucune';
  date_reference: string;
  preavis_mois: number;
  mois_restants: number | null;
  mois_restants_avant_preavis: number | null;
  base_mensuelle: number | null;
  mensualites_restantes: number | null;
  frais_resiliation_fixes: number;
  penalites: number;
  frais_materiel: number;
  services_annexes: number;
  fiabilite: 'forte' | 'moyenne' | 'faible' | 'insuffisante';
  calcul_possible: boolean;
  methode_calcul: string;
  calcul_resume: string;
  details: string[];
  motifs_manquants: string[];
  composants: Array<{
    id: string;
    label: string;
    montant: number | null;
    inclus: boolean;
    disponible: boolean;
    formule?: string;
  }>;
  hypotheses: Array<{ label: string; valeur: string }>;
  preuves: Array<{
    id: string;
    categorie: string;
    label: string;
    valeur: string;
    contexte?: string;
    groupe_id?: string;
  }>;
  groupes_calcul: Array<{
    id: string;
    type: 'service' | 'engagement';
    libelle: string;
    mois_restants: number | null;
    mois_avant_preavis: number | null;
    base_mensuelle: number | null;
    sous_total: number | null;
    methode: string;
    preuves: Array<{
      id: string;
      categorie: string;
      label: string;
      valeur: string;
      contexte?: string;
      groupe_id?: string;
    }>;
  }>;
}

export interface SuggestionsSpCompletes extends SuggestionsGenerees {
  sp_fournisseur_propose?: string;
  sp_adresse_facturation?: SpAdresse;
  sp_adresse_livraison?: SpAdresse | null;
  sp_livraison_identique?: boolean;
  /** Coordonnées du mandat de prélèvement SEPA (titulaire, adresse, IBAN/BIC). */
  sp_mandat_sepa?: SpMandatSepa;

  sp_lignes_mobiles: SpLigneMobile[];
  sp_lignes_fixes: SpLigneFixe[];
  sp_internet: SpInternet[];
  sp_materiel: SpMateriel[];

  // ── Tableaux SP dédiés Bureautique ──────────────────────────────
  sp_materiels_bureautique?: SpMateriel[];
  sp_maintenance_clics?: SpSituationProposeeLigne[];
  sp_options_bureautique?: SpSituationProposeeLigne[];

  sp_fixes_mobiles?: (SpLigneMobile | SpLigneFixe)[];
  sp_fixes_mobiles_internet?: (SpLigneMobile | SpLigneFixe | SpInternet)[];
  sp_toutes_lignes?: (SpLigneMobile | SpLigneFixe | SpInternet)[];
  sp_tout?: (SpLigneMobile | SpLigneFixe | SpInternet | SpMateriel)[];

  sp_economie_mensuelle: string;
  sp_economie_trimestrielle?: string;
  sp_economie_annuelle: string;
  sp_total_actuel: string;
  sp_total_actuel_trimestriel?: string;
  sp_total_propose: string;
  sp_total_propose_trimestriel?: string;
  sp_ameliorations: string;
  sp_nb_lignes: string;
  sp_est_economie: string;
  sp_taux_economie_pct?: number;

  // ── Récurrent / Ponctuel ───────────────────────────────────────
  sp_total_recurrent?: string;
  sp_total_recurrent_trimestriel?: string;
  sp_total_ponctuel?: string;
  /** Montant mensuel final affiché au client (abonnements et/ou loyer selon `SpConfigLoyer.mode_total_mensuel`). */
  sp_total_mensuel_final?: string;
  sp_total_mensuel_final_trimestriel?: string;
  sp_total_trimestriel_final?: string;
  sp_total_indemnites?: string;
  /** Calcul d'indemnité figé à la génération SP, partagé par tous les exports. */
  sp_indemnites_calcul?: SpIndemnitesCalculSnapshot;
  sp_remise_mois_offert?: string;
  sp_total_remise?: string;
  sp_remise_fixe?: string;
  sp_remise_mobile?: string;
  sp_remise_abonnement?: string;
  sp_remise_internet?: string;
  sp_total_fas?: string;
  sp_total_installation?: string;
  sp_total_materiel_achat?: string;
  sp_fas_total?: string;

  // ── Loyer / Marge ──────────────────────────────────────────────
  sp_loyer_mensuel?: string;
  sp_loyer_trimestriel?: string;
  sp_marge?: string;
  sp_duree_mois?: number;
  sp_trimestres?: number;
  sp_mois_offerts?: number;

  // ── Lot 4: Tables filtrées ─────────────────────────────────────
  sp_situation_proposee_complet?: SpSituationProposeeLigne[];
  sp_situation_proposee_forfaits?: SpSituationProposeeLigne[];
  sp_situation_proposee_forfaits_sans_remise?: SpSituationProposeeLigne[];
  sp_materiel_detail?: SpMaterielDetail[];
  sp_bdc_operateur_table?: SpBdcOperateurLigne[];
  sp_bdc_operateur_numeros_table?: SpBdcOperateurLigne[];
  sp_bdc_internet_table?: SpBdcInternetLigne[];
  sp_bdc_materiel_table?: SpBdcMaterielLigne[];
  sp_cadeaux_table?: SpCadeauLigne[];

  // ── Lot 4: Variables simples ────────────────────────────────────
  // sp_date_limite_souscription : variable Word dynamique résolue au rendu
  // ({{sp_date_limite_souscription}} / {{sp_date_limite_souscription-N}}), non stockée ici.
  sp_duree_trimestres?: string;
  sp_total_forfaits_mensuel_ht?: string;
  sp_total_forfaits_mensuel_ht_avant_remise_operateur?: string;
  sp_total_materiel_ht?: string;
  sp_total_bdc_operateur_ht?: string;
  sp_total_bdc_internet_ht?: string;
  sp_total_bdc_materiel_ht?: string;
  sp_total_cadeaux_ht?: string;
  sp_total_complet?: string;

  [key: string]: unknown;
}

// ── Config Loyer ─────────────────────────────────────────────────

export interface SpTauxDuree {
  duree_mois: number;
  taux_loyer: number;
  mois_offerts: number;
  trimestres: number;
}

export interface SpBareme {
  id: string;
  nom: string;
  ordre: number;
  groupes_conditions?: SpGroupeConditions[];
  logique_declencheur?: SpConditionLogique;
  taux_durees: SpTauxDuree[];
}

export type SpArrondiLoyer = 'superieur' | 'standard' | 'inferieur' | 'aucun';

/**
 * 'tout_compris' : le total mensuel affiché au client = loyer si présent, sinon abonnements (comportement historique).
 * 'separe' : le total mensuel affiché au client = abonnements + loyer (les deux montants s'additionnent).
 */
export type SpModeTotalMensuel = 'tout_compris' | 'separe';

export interface SpFormuleLoyer {
  diviseur: number;
  arrondi: SpArrondiLoyer;
  decimales: number;
}

export interface SpComposantesBaseLoyer {
  materiel: boolean;
  cadeaux: boolean;
  installations: boolean;
  fas: boolean;
  autres_ponctuels: boolean;
  mois_offerts: boolean;
  indemnites: boolean;
  marge: boolean;
  /** Montant année lissée (total mensuel des abonnements × multiplicateur). Défaut : non inclus. */
  annee_lissee?: boolean;
}

export type SpMargeOperande =
  | 'loyer_total_ponctuel'
  | 'remise_mois_offert'
  | 'indemnites'
  | 'montant_annee_lissee'
  | 'base_loyer'
  | 'loyer_mensuel'
  | 'loyer_trimestriel'
  | 'montant_finance';

export type SpMargeOperateur = '+' | '-' | '*' | '/';

export interface SpConfigWidgetMarge {
  mode: 'manuel' | 'automatique';
  visible_auto?: boolean;
  /** Marge automatique uniquement : le commercial peut saisir le loyer mensuel dans le panier. Défaut : désactivé. */
  loyer_modifiable?: boolean;
  operandes?: SpMargeOperande[];
  operateurs?: SpMargeOperateur[];
}

export interface SpConfigLoyer {
  baremes: SpBareme[];
  /** Durée du contrat en mois utilisée par défaut pour le calcul du loyer (fallback). */
  duree_mois_par_defaut?: number;
  /** Si vrai, la durée est lue depuis la réponse à la question SP `duree_question_id`. */
  duree_depends_question?: boolean;
  /** ID de la question SP dont la réponse fournit la durée du contrat (en mois). */
  duree_question_id?: string;
  mois_offerts_actifs?: boolean;
  formule?: SpFormuleLoyer;
  composantes_base?: SpComposantesBaseLoyer;
  /** Défaut : 'tout_compris'. Contrôle comment le total mensuel affiché au client combine abonnements et loyer. */
  mode_total_mensuel?: SpModeTotalMensuel;
  /** Multiplicateur du « Montant année lissée » (total mensuel des abonnements × N). Défaut : 12. */
  multiplicateur_annee_lissee?: number;
  widget_marge?: SpConfigWidgetMarge;
}

/** Lignes du panier SP dont le libellé et la visibilité sont personnalisables par template. */
export type SpLibelleKey =
  | 'fixe'
  | 'mobile'
  | 'internet'
  | 'autres_mensuels'
  | 'total_mensuel'
  | 'montant_annee_lissee'
  | 'materiel'
  | 'cadeaux'
  | 'installations'
  | 'fas'
  | 'autres_ponctuels'
  | 'total_ponctuel'
  | 'loyer_total_ponctuel'
  | 'remise_mois_offert'
  | 'indemnites'
  | 'marge'
  | 'base_loyer'
  | 'loyer_mensuel'
  | 'loyer_trimestriel'
  | 'montant_finance'
  | 'copies_mensuelles';

export interface SpLibelleOverride {
  /** Libellé affiché dans le panier. Vide/absent = libellé par défaut. */
  label?: string;
  /** Absent = valeur par défaut de la ligne (visible, sauf « Montant financé »). */
  visible?: boolean;
}

export type SpWidgetLibelleKey = 'marge' | 'indemnite';

export type SpLibellesConfig = Partial<Record<SpLibelleKey, SpLibelleOverride>> & {
  /** Titres des widgets flottants, indépendants des lignes du panier. */
  widgets?: Partial<Record<SpWidgetLibelleKey, string>>;
};

export type SpMoisOffertsCategorieIncluse = 'fixe' | 'mobile' | 'internet' | 'autres_mensuels';

export interface SpConfigMoisOfferts {
  categories_inclues: SpMoisOffertsCategorieIncluse[];
}

export interface SpConfigResiliationElements {
  lignes_mensuelles?: boolean;
  abonnements_mensuels?: boolean;
  locations_mensuelles?: boolean;
  frais_resiliation_fixes?: boolean;
  penalites?: boolean;
  frais_materiel?: boolean;
  services_annexes?: boolean;
}

export interface SpConfigResiliation {
  utiliser_montant_source_si_disponible?: boolean;
  preavis_mois_defaut?: number;
  elements_pris_en_compte?: SpConfigResiliationElements;
}

export interface SpConfigModeClient {
  actif: boolean;

  // Groupe 1 : Prix produits
  masquer_prix_produits: boolean;
  masquer_prix_confirmation: boolean;
  masquer_prix_remises: boolean;
  masquer_bouton_modifier_prix: boolean;
  masquer_prix_saisie_libre: boolean;
  masquer_categorie_saisie_libre: boolean;
  texte_substitution_prix?: string;

  // Groupe 2 : Étapes sensibles
  masquer_details_marge: boolean;
  passer_question_marge: boolean;
  passer_question_code_promo: boolean;
  passer_question_remises: boolean;
  masquer_estimation_resiliation: boolean;
  masquer_resume_final: boolean;

  // Groupe 3 : Widgets
  masquer_widgets_par_defaut: boolean;

  // Groupe 4 : UX commercial
  afficher_indicateur_mode_client: boolean;
  permettre_toggle_depuis_questionnaire: boolean;
  permettre_edition_panier_client: boolean;

  // Réglage widget — Marge
  garde_fou_marge_actif?: boolean;
  garde_fou_marge_seuil_question_id?: string;

  // Réglage widget — Indemnité
  garde_fou_indemnite_actif?: boolean;
  garde_fou_indemnite_seuil_question_id?: string;
}

export interface SpConfigModeDirect {
  /** Si true, active le Mode direct et désactive le questionnaire SP pour ce template (défaut : false). */
  actif: boolean;
  /** Mode d'application des remises opérateur dans le Résumé SP : 'manuel' (défaut) ou 'automatique'. */
  mode_remises_operateur?: 'manuel' | 'automatique';
}

// ── Extension WordConfig ──────────────────────────────────────────

export interface SpTableauFusionne {
  id: string;
  label: string;
  categories: Array<'mobiles' | 'fixes' | 'internet' | 'materiel'>;
}

export interface SpVariableCustom {
  key: string;
  label: string;
  description: string;
  type: 'string' | 'number' | 'tableau';
  rowFields?: Array<{
    id: string;
    label: string;
    type: 'string' | 'number' | 'date';
  }>;
}

// ── Export SA/SP récap (nouvelle structure) ─────────────────────────

export interface SaExportLine {
  operateur: string;
  dateFinEngagement: string;
  quantite: number;
  offre: string;
  numero: string;
  prixHt: number;
  indemnites: number;
}

export interface SpExportLine {
  operateur: string;
  quantite: number;
  offre: string;
  numero: string;
  prixUnitaire: number;
  prixTotal: number;
  /** true si cette ligne est la ligne synthétique "Remise" (non un produit). */
  isRemiseLine?: boolean;
}

export type RecapExportType = 'materiel' | 'installation' | 'cadeau' | 'fas' | 'marge';

export interface RecapExportLine {
  type: RecapExportType;
  libelle: string;
  puht: number | null;
  quantite: number | null;
  ptht: number;
}

export interface ExportSaSpInput {
  // En-tête client
  clientRaisonSociale?: string;
  clientAdresse?: string;
  clientCp?: string;
  clientVille?: string;
  clientTel?: string;
  clientEmail?: string;
  clientNom?: string;
  clientPrenom?: string;
  dateProposition: string;

  // Branding
  companyName: string;
  primaryColor: string;
  logoUrl?: string;

  // Tableau Situation Actuelle
  saLines: SaExportLine[];
  saTotalPrixHt: number;
  saTotalIndemnites: number;

  // Tableau Solution Proposée
  spLines: SpExportLine[];
  spTotalPrix: number;

  // Récapitulatif du dossier
  recapLines: RecapExportLine[];
  recapTotal: number;

  // Remise Commerciale
  remiseMoisOffert: number;
  remiseSoldeContrat: number;
  remiseTotalPonctuel: number;
  remiseTotal: number;

  /** Code promo appliqué sur la marge (optionnel, pour détail). */
  codePromo?: SpCodePromoInfo | null;
}
