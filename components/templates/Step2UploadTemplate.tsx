'use client';
import { renderSandboxedDocx } from '@/lib/security/docx-preview';

import { storageFileUrl } from '@/lib/security/storage-file-url';

import { useState, useRef, useEffect } from 'react';
import { tableTotalSource, withTableTotalField } from '@/lib/generators/table-row-total';
import { Upload, Loader2, FileSpreadsheet, FileText, X, Check, Play, HelpCircle, ChevronRight, ChevronLeft } from 'lucide-react';
import { TemplateData, ExcelState } from './TemplateWizard';
import { ExcelMultiSheetMapper } from './ExcelMultiSheetMapper';
import { ExcelTemplateOptions } from './ExcelTemplateOptions';
import { buildExcelReplacementConfig, mergeExcelTemplateConfig, validateExcelMappings } from '@/lib/excel/template-config';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { getArrayFieldsForSecteur, type ArrayFieldDefinition } from '@/components/admin/organizationFormConfig';
import { SpCustomVariablesEditor } from './SpCustomVariablesEditor';
import { SpClausesManager } from './SpClausesManager';
import type { SpVariableCustom, SpTableauFusionne, SpClauseConditionnelle, ExcelConfig } from '@/types';
import '@js-preview/excel/lib/index.css';

interface SheetMapping {
  sheetName: string;
  mapping: { [fieldName: string]: string | string[] };
}

interface Props {
  organizationId?: string;
  subTemplateId?: string;
  templateData: Partial<TemplateData>;
  updateTemplateData: (data: Partial<TemplateData>) => void;
  excelState: ExcelState;
  updateExcelState: (data: Partial<ExcelState>) => void;
  secteur: string;
  onNext: () => void;
  onPrev: () => void;
  isLoading?: boolean;
  onSave?: () => void;
  onExcelSave?: (excelUpdate: Partial<TemplateData>) => void;
}

interface ValidationError {
  type: 'warning' | 'error';
  message: string;
  details?: string;
}

interface TableValidation {
  arrayId: string;
  arrayLabel: string;
  found: boolean;
  hasStartTag: boolean;
  hasEndTag: boolean;
  foundFields: string[];
  missingFields: string[];
  extraFields: string[];
  columnCount?: number;
  expectedColumnCount?: number;
  errors: ValidationError[];
}

type Step = 'upload' | 'parse-excel' | 'map-sheets' | 'parse-word' | 'preview-word' | 'uploading';

type CustomFieldConfig = Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getString(obj: Record<string, unknown>, key: string): string | undefined {
  const v = obj[key];
  return typeof v === 'string' ? v : undefined;
}

function getArrayOfRecords(obj: Record<string, unknown>, key: string): Record<string, unknown>[] {
  const v = obj[key];
  if (!Array.isArray(v)) return [];
  return v.filter(isRecord);
}

function inferFileTypeFromName(fileName?: string | null): 'excel' | 'word' | 'pdf' | undefined {
  if (!fileName) return undefined;
  const extension = fileName.split('.').pop()?.toLowerCase();
  if (extension === 'xlsx' || extension === 'xls') return 'excel';
  if (extension === 'docx') return 'word';
  if (extension === 'pdf') return 'pdf';
  return undefined;
}

// Variables du profil Entreprise (Paramètres > Profil), préfixées `entreprise_`
// pour bien les distinguer des variables SA (client) et SP (situation proposée).
const ENTREPRISE_VARS = [
  { key: 'entreprise_nom', label: "Nom de l'entreprise" },
  { key: 'entreprise_email', label: 'Email' },
  { key: 'entreprise_secteur', label: "Secteur d'activité" },
  { key: 'entreprise_contact_prenom', label: 'Prénom du contact' },
  { key: 'entreprise_contact_nom', label: 'Nom du contact' },
  { key: 'entreprise_telephone_fixe', label: 'Téléphone fixe' },
  { key: 'entreprise_telephone_mobile', label: 'Téléphone mobile' },
  { key: 'entreprise_siret', label: 'SIRET' },
  { key: 'entreprise_adresse', label: 'Adresse' },
  { key: 'entreprise_code_postal', label: 'Code postal' },
  { key: 'entreprise_ville', label: 'Ville' },
  { key: 'entreprise_logo_image_url', label: 'Logo (image) — balise {{%entreprise_logo_image_url}}' },
  { key: 'sepa_rum', label: 'Référence Unique de Mandat SEPA (RUM)' },
];

const SP_SIMPLE_VARS = [
  { key: 'sp_economie_mensuelle', label: 'Économie mensuelle (ex: "45,00 €")' },
  { key: 'sp_economie_trimestrielle', label: 'Économie trimestrielle' },
  { key: 'sp_economie_annuelle', label: 'Économie annuelle' },
  { key: 'sp_total_actuel', label: 'Total situation actuelle mensuel HT' },
  { key: 'sp_total_actuel_trimestriel', label: 'Total situation actuelle trimestriel HT' },
  { key: 'sp_total_propose', label: 'Total situation proposée mensuel HT' },
  { key: 'sp_total_propose_trimestriel', label: 'Total situation proposée trimestriel HT' },
  { key: 'sa_total_mensuel_ht', label: 'Total mensuel SA HT' },
  { key: 'sa_total_trimestriel_ht', label: 'Total trimestriel SA HT' },
  { key: 'sa_total_annuel_ht', label: 'Total annuel SA HT' },
  { key: 'sp_ameliorations', label: "Points clés de l'offre proposée" },
  { key: 'sp_fournisseur_propose', label: 'Fournisseur retenu' },
  { key: 'sp_nb_lignes', label: 'Nombre de lignes analysées' },
  { key: 'sp_est_economie', label: '"Oui" ou "Non"' },
  { key: 'sp_reference', label: 'Référence proposition (partie fixe + partie variable)' },
  { key: 'sepa_rum', label: 'Référence Unique de Mandat SEPA (RUM)' },
  { key: 'sepa_titulaire', label: 'Titulaire du mandat SEPA (raison sociale ou nom)' },
  { key: 'sepa_adresse', label: 'Adresse du titulaire (mandat SEPA)' },
  { key: 'sepa_cp', label: 'Code postal (mandat SEPA)' },
  { key: 'sepa_ville', label: 'Ville (mandat SEPA)' },
  { key: 'sepa_pays', label: 'Pays (mandat SEPA)' },
  { key: 'sepa_adresse_complete', label: 'Adresse complète (mandat SEPA)' },
  { key: 'sepa_siren', label: 'SIREN (mandat SEPA)' },
  { key: 'sepa_iban', label: 'IBAN (mandat SEPA)' },
  { key: 'sepa_bic', label: 'BIC (mandat SEPA)' },
  { key: 'sp_adresse_facturation', label: 'Adresse facturation complète' },
  { key: 'sp_adresse_livraison', label: 'Adresse livraison complète' },
  { key: 'sp_livraison_identique', label: '"Oui" ou "Non"' },
  { key: 'Adresse_facturation_SP_societe', label: 'Société (facturation)' },
  { key: 'Adresse_facturation_SP_nom', label: 'Nom (facturation)' },
  { key: 'Adresse_facturation_SP_prenom', label: 'Prénom (facturation)' },
  { key: 'Adresse_facturation_SP_fonction', label: 'Fonction (facturation)' },
  { key: 'Adresse_facturation_SP_adresse', label: 'Adresse (facturation)' },
  { key: 'Adresse_facturation_SP_cp', label: 'Code postal (facturation)' },
  { key: 'Adresse_facturation_SP_ville', label: 'Ville (facturation)' },
  { key: 'Adresse_facturation_SP_contact', label: 'Contact (facturation)' },
  { key: 'Adresse_facturation_SP_ligne_fixe', label: 'Ligne fixe (facturation)' },
  { key: 'Adresse_facturation_SP_ligne_mobile', label: 'Ligne mobile (facturation)' },
  { key: 'Adresse_facturation_SP_email', label: 'Email (facturation)' },
  { key: 'Adresse_facturation_SP_siret', label: 'SIRET (facturation)' },
  { key: 'Adresse_livraison_SP_societe', label: 'Société (livraison)' },
  { key: 'Adresse_livraison_SP_nom', label: 'Nom (livraison)' },
  { key: 'Adresse_livraison_SP_prenom', label: 'Prénom (livraison)' },
  { key: 'Adresse_livraison_SP_fonction', label: 'Fonction (livraison)' },
  { key: 'Adresse_livraison_SP_adresse', label: 'Adresse (livraison)' },
  { key: 'Adresse_livraison_SP_cp', label: 'Code postal (livraison)' },
  { key: 'Adresse_livraison_SP_ville', label: 'Ville (livraison)' },
  { key: 'Adresse_livraison_SP_contact', label: 'Contact (livraison)' },
  { key: 'Adresse_livraison_SP_ligne_fixe', label: 'Ligne fixe (livraison)' },
  { key: 'Adresse_livraison_SP_ligne_mobile', label: 'Ligne mobile (livraison)' },
  { key: 'Adresse_livraison_SP_email', label: 'Email (livraison)' },
  { key: 'Adresse_livraison_SP_siret', label: 'SIRET (livraison)' },
  { key: 'sp_fas_total', label: 'Total FAS (Frais d\'installation/mise en service)' },
  { key: 'sp_total_recurrent', label: 'Total récurrent mensuel HT' },
  { key: 'sp_total_recurrent_trimestriel', label: 'Total récurrent trimestriel HT' },
  { key: 'sp_total_ponctuel', label: 'Total ponctuel HT' },
  { key: 'sp_total_mensuel_final', label: 'Total mensuel final HT (abonnements et/ou loyer selon le réglage "Total mensuel affiché")' },
  { key: 'sp_total_mensuel_final_trimestriel', label: 'Total trimestriel final HT (abonnements et/ou loyer × 3)' },
  { key: 'sp_total_trimestriel_final', label: 'Total trimestriel final HT (alias de sp_total_mensuel_final_trimestriel)' },
  { key: 'sp_total_indemnites', label: 'Total des indemnités HT' },
  { key: 'sp_remise_mois_offert', label: 'Remise mois offert HT' },
  { key: 'sp_total_remise', label: 'Total des remises produits HT' },
  { key: 'sp_remise_fixe', label: 'Remise lignes fixes HT' },
  { key: 'sp_remise_mobile', label: 'Remise lignes mobiles HT' },
  { key: 'sp_remise_abonnement', label: 'Remise abonnement (fixe + mobile) HT' },
  { key: 'sp_remise_internet', label: 'Remise internet HT' },
  { key: 'sp_total_installation', label: 'Total installation HT' },
  { key: 'sp_total_materiel_achat', label: 'Total matériel achat HT' },
  { key: 'sp_loyer_mensuel', label: 'Loyer mensuel HT' },
  { key: 'sp_loyer_trimestriel', label: 'Loyer trimestriel HT' },
  { key: 'sp_marge', label: 'Marge HT' },
  { key: 'sp_duree_mois', label: 'Durée en mois' },
  { key: 'sp_trimestres', label: 'Nombre de trimestres' },
  { key: 'sp_mois_offerts', label: 'Nombre de mois offerts' },
  { key: 'sp_date_limite_souscription', label: 'Date limite de souscription (= date de création ; suffixe -N pour +N jours, ex. {{sp_date_limite_souscription-15}})' },
  { key: 'sp_duree_trimestres', label: 'Durée en trimestres' },
  { key: 'sp_total_forfaits_mensuel_ht', label: 'Total forfaits mensuel HT' },
  { key: 'sp_total_forfaits_mensuel_ht_avant_remise_operateur', label: 'Total forfaits mensuel HT avant remise opérateur (fixe + mobile + internet)' },
  { key: 'sp_total_materiel_ht', label: 'Total matériel HT' },
  { key: 'sp_total_bdc_operateur_ht', label: 'Total BDC opérateur HT' },
  { key: 'sp_total_bdc_internet_ht', label: 'Total BDC internet HT' },
  { key: 'sp_total_bdc_materiel_ht', label: 'Total BDC matériel HT' },
  { key: 'sp_total_cadeaux_ht', label: 'Total cadeaux HT' },
  { key: 'sp_total_complet', label: 'Total complet HT' },
];

const SP_TABLE_BLOCKS = [
  {
    arrayId: 'sp_synthese_categories',
    label: 'Synthèse mensuelle par catégorie (SP)',
    fullBlock: `{{#sp_synthese_categories}}\n{{designation}}  {{prix_mensuel_ht}}\n{{/sp_synthese_categories}}`,
    hint: 'Montants mensuels HT nets par catégorie. Pour le total, utilisez sp_total_mensuel_final.',
  },
  {
    arrayId: 'sp_synthese_categories_avec_remises',
    label: 'Synthèse mensuelle par catégorie avec remises (SP)',
    fullBlock: `{{#sp_synthese_categories_avec_remises}}\n{{designation}}  {{prix_mensuel_ht}}\n{{/sp_synthese_categories_avec_remises}}`,
    hint: 'Montants mensuels HT avant remise, avec une ligne pour les remises sur les abonnements et produits mensuels.',
  },
  {
    arrayId: 'sp_lignes_mobiles',
    label: 'Tableau lignes mobiles',
    fullBlock: `{{#sp_lignes_mobiles}}\n{{sp_type_ligne}}  {{sp_produit}}  {{sp_numero}}  {{sp_prix_propose}}\n{{/sp_lignes_mobiles}}`,
    hint: 'Contient uniquement les lignes mobiles du panier SP : type, produit, numéro associé et prix proposé.',
  },
  {
    arrayId: 'sp_lignes_fixes',
    label: 'Tableau lignes fixes',
    fullBlock: `{{#sp_lignes_fixes}}\n{{sp_type_ligne}}  {{sp_produit}}  {{sp_numero}}  {{sp_prix_propose}}\n{{/sp_lignes_fixes}}`,
    hint: 'Contient uniquement les lignes fixes du panier SP : type, produit, numéro associé et prix proposé.',
  },
  {
    arrayId: 'sp_internet',
    label: 'Tableau internet proposé',
    fullBlock: `{{#sp_internet}}\n{{sp_nom_ligne}}  {{sp_produit}}  {{sp_prix_actuel}}  {{sp_prix_propose}}  {{sp_economie}}  {{sp_analyse}}\n{{/sp_internet}}`,
  },
  {
    arrayId: 'sp_situation_proposee_forfaits',
    label: 'Tableau solution proposée forfaits',
    fullBlock: `{{#sp_situation_proposee_forfaits}}\n{{sp_sp_type}}  {{sp_sp_produit}}  {{sp_sp_description}}  {{sp_sp_numero}}  {{sp_sp_quantite}}  {{sp_sp_fournisseur}}  {{sp_sp_prix_avant_remise_operateur}}  {{sp_sp_prix_total_avant_remise_operateur}}  {{sp_sp_prix_propose}}  {{sp_sp_analyse}}\n{{/sp_situation_proposee_forfaits}}`,
    hint: 'Contient tous les forfaits mensuels proposés : fixe + mobile + internet. sp_sp_description reprend la description de la fiche produit. sp_sp_prix_avant_remise_operateur indique le tarif mensuel unitaire HT avant remise (tarif saisi dans le panier, sinon catalogue) ; sp_sp_prix_total_avant_remise_operateur indique ce tarif × quantité. prix_total indique le total mensuel HT après remise.',
  },
  {
    arrayId: 'sp_situation_proposee_forfaits_sans_remise',
    label: 'Tableau forfaits sans remise',
    fullBlock: `{{#sp_situation_proposee_forfaits_sans_remise}}\n{{sp_sp_type}}  {{sp_sp_produit}}  {{sp_sp_numero}}  {{sp_sp_quantite}}  {{sp_sp_fournisseur}}  {{sp_sp_prix_propose}}  {{sp_sp_analyse}}\n{{/sp_situation_proposee_forfaits_sans_remise}}`,
    hint: 'Contient les mêmes forfaits avec les tarifs catalogue sans remise, puis ajoute une dernière ligne "Remise" en prix mensuel H.T. si applicable.',
  },
  {
    arrayId: 'sp_situation_proposee_complet',
    label: 'Tableau solution proposée complet',
    fullBlock: `{{#sp_situation_proposee_complet}}\n{{sp_sp_type}}  {{sp_sp_produit}}  {{sp_sp_numero}}  {{sp_sp_quantite}}  {{sp_sp_fournisseur}}  {{sp_sp_prix_propose}}  {{sp_sp_analyse}}\n{{/sp_situation_proposee_complet}}`,
    hint: 'Contient la solution proposée complète : forfaits + matériel. Pour un tableau 100% SP, utilisez plutôt sp_sp_produit et sp_sp_prix_propose.',
  },
  {
    arrayId: 'sp_materiel_detail',
    label: 'Tableau matériel proposé',
    fullBlock: `{{#sp_materiel_detail}}\n{{%sp_matd_image_url}}\n{{sp_matd_nom}}  {{sp_matd_ref}}  {{sp_matd_fournisseur}}  {{sp_matd_quantite}}  {{sp_matd_prix_ht}}  {{sp_matd_prix_trimestriel_ht}}  {{sp_matd_frequence}}  {{sp_matd_description}}  {{sp_format}}  {{sp_couleur}}  {{sp_recto_verso}}  {{sp_vitesse_ppm}}  {{sp_volume_inclus_nb}}  {{sp_volume_inclus_couleur}}  {{sp_prix_clic_nb}}  {{sp_prix_clic_couleur}}\n{{/sp_materiel_detail}}`,
    hint: 'Dans Word, placez {{%sp_matd_image_url}} seul dans sa cellule ou son paragraphe, et ne mettez pas {{#sp_materiel_detail}} dans cette cellule ni {{/sp_materiel_detail}} dans une autre cellule de la meme ligne.',
  },
  {
    arrayId: 'sp_bdc_operateur_table',
    label: 'Tableau BDC opérateur',
    fullBlock: `{{#sp_bdc_operateur_table}}\n{{sp_bdc_op_type}}  {{sp_bdc_op_nom}}  {{sp_bdc_op_numero}}  {{sp_bdc_op_produit}}  {{sp_bdc_op_fournisseur}}  {{sp_bdc_op_quantite}}  {{sp_bdc_op_prix_mensuel_ht}}  {{sp_bdc_op_prix_mensuel_ht_sans_remise}}  {{sp_bdc_op_prix_actuel}}  {{sp_bdc_op_economie}}\n{{/sp_bdc_operateur_table}}`,
  },
  {
    arrayId: 'sp_bdc_operateur_numeros_table',
    label: 'Tableau BDC opérateur avec numéros',
    fullBlock: `{{#sp_bdc_operateur_numeros_table}}\n{{sp_bdc_op_type}}  {{sp_bdc_op_nom}}  {{sp_bdc_op_numero}}  {{sp_bdc_op_produit}}  {{sp_bdc_op_fournisseur}}  {{sp_bdc_op_quantite}}  {{sp_bdc_op_prix_mensuel_ht}}  {{sp_bdc_op_prix_mensuel_ht_sans_remise}}  {{sp_bdc_op_prix_actuel}}  {{sp_bdc_op_economie}}\n{{/sp_bdc_operateur_numeros_table}}`,
    hint: 'Dans ce tableau, le numéro associé dans le panier SP est automatiquement ajouté à sp_bdc_op_nom, séparé par un tiret.',
  },
  {
    arrayId: 'sp_bdc_internet_table',
    label: 'Tableau internet BDC',
    fullBlock: `{{#sp_bdc_internet_table}}\n{{sp_bdc_int_nom}}  {{sp_bdc_int_produit}}  {{sp_bdc_int_fournisseur}}  {{sp_bdc_int_quantite}}  {{sp_bdc_int_prix_mensuel_ht}}  {{sp_bdc_int_prix_mensuel_ht_sans_remise}}  {{sp_bdc_int_prix_actuel}}\n{{/sp_bdc_internet_table}}`,
  },
  {
    arrayId: 'sp_bdc_materiel_table',
    label: 'Tableau matériel BDC',
    fullBlock: `{{#sp_bdc_materiel_table}}\n{{sp_bdc_mat_nom}}  {{sp_bdc_mat_ref}}  {{sp_bdc_mat_description}}  {{sp_bdc_mat_fournisseur}}  {{sp_bdc_mat_quantite}}  {{sp_bdc_mat_prix_ht}}  {{sp_bdc_mat_prix_trimestriel_ht}}  {{sp_bdc_mat_frequence}}  {{sp_format}}  {{sp_couleur}}  {{sp_recto_verso}}  {{sp_vitesse_ppm}}  {{sp_volume_inclus_nb}}  {{sp_volume_inclus_couleur}}  {{sp_prix_clic_nb}}  {{sp_prix_clic_couleur}}\n{{/sp_bdc_materiel_table}}`,
  },
  {
    arrayId: 'sp_cadeaux_table',
    label: 'Tableau cadeaux',
    fullBlock: `{{#sp_cadeaux_table}}\n{{sp_cadeau_nom}}  {{sp_cadeau_ref}}  {{sp_cadeau_quantite}}  {{sp_cadeau_valeur_ht}}\n{{/sp_cadeaux_table}}`,
  },
  {
    arrayId: 'sp_materiels_bureautique',
    label: 'Tableau copieurs / matériels bureautique proposés (SP)',
    fullBlock: `{{#sp_materiels_bureautique}}\n{{sp_materiel_nom}}  {{sp_materiel_ref}}  {{sp_materiel_description}}  {{sp_materiel_fournisseur}}  {{sp_materiel_quantite}}  {{sp_materiel_prix_mensuel}}  {{sp_materiel_prix_trimestriel}}  {{sp_format}}  {{sp_couleur}}  {{sp_recto_verso}}  {{sp_vitesse_ppm}}  {{sp_volume_inclus_nb}}  {{sp_volume_inclus_couleur}}  {{sp_prix_clic_nb}}  {{sp_prix_clic_couleur}}\n{{/sp_materiels_bureautique}}`,
    hint: 'Contient uniquement les copieurs/multifonctions proposés en bureautique (sans les options), avec description, volumes copies inclus et coûts clic.',
  },
  {
    arrayId: 'sp_maintenance_clics',
    label: 'Tableau maintenance proposée (SP)',
    fullBlock: `{{#sp_maintenance_clics}}\n{{sp_sp_produit}}  {{sp_sp_description}}  {{sp_sp_numero}}  {{sp_sp_quantite}}  {{sp_sp_fournisseur}}  {{sp_sp_prix_propose}}  {{sp_sp_prix_propose_trimestriel}}  {{sp_volume_inclus_nb}}  {{sp_volume_inclus_couleur}}  {{sp_prix_clic_nb}}  {{sp_prix_clic_couleur}}\n{{/sp_maintenance_clics}}`,
    hint: 'Contient les contrats de maintenance proposés.',
  },
  {
    arrayId: 'sp_options_bureautique',
    label: 'Tableau options & logiciels proposés (SP)',
    fullBlock: `{{#sp_options_bureautique}}\n{{sp_sp_produit}}  {{sp_sp_description}}  {{sp_sp_quantite}}  {{sp_sp_fournisseur}}  {{sp_sp_prix_propose}}  {{sp_sp_prix_propose_trimestriel}}\n{{/sp_options_bureautique}}`,
    hint: 'Contient les options matérielles (équipements, finitions, installations) et logicielles/GED proposées.',
  },
].map(block => (tableTotalSource(spBlockColumns(block.fullBlock).map(field => field.id))
    || ['sp_lignes_mobiles', 'sp_lignes_fixes', 'sp_internet'].includes(block.arrayId))
  ? { ...block, fullBlock: block.fullBlock.replace(/(\n\{\{\/)/, '  {{prix_total}}$1') }
  : block);

// Colonnes mappables d'un bloc SP, incluant les images, hors balises de boucle.
// Utilisé pour proposer les tableaux SP au
// mapping Excel (zone → tableau, colonne → champ).
function spBlockColumns(fullBlock: string): ArrayFieldDefinition['rowFields'] {
  const ids: string[] = [];
  const re = /\{\{([^#/^][^}]*)\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(fullBlock)) !== null) {
    const id = m[1].trim().replace(/^%/, '');
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids.map((id) => {
    if (id === 'designation') return { id, label: 'Désignation', type: 'string' as const };
    if (id === 'prix_mensuel_ht') return { id, label: 'Prix mensuel HT', type: 'number' as const };
    if (id === 'prix_trimestriel_ht') return { id, label: 'Prix trimestriel HT', type: 'number' as const };
    return { id, label: id, type: 'string' as const };
  });
}

// Les synthèses par catégorie n'exposent le montant trimestriel qu'en bureautique.
function spTableBlocks(secteur: string) {
  if (secteur !== 'bureautique') return SP_TABLE_BLOCKS;
  return SP_TABLE_BLOCKS.map((block) => block.arrayId.startsWith('sp_synthese_categories')
    ? { ...block, fullBlock: block.fullBlock.replace('{{prix_mensuel_ht}}', '{{prix_mensuel_ht}}  {{prix_trimestriel_ht}}') }
    : block);
}

// Tableaux SP standard exposés au mapping de cellules Excel.
function spTableDefs(secteur: string): ArrayFieldDefinition[] {
  return spTableBlocks(secteur).map((b) => ({
    id: b.arrayId,
    label: b.label,
    description: 'hint' in b && b.hint ? (b.hint as string) : '',
    rowFields: spBlockColumns(b.fullBlock),
  }));
}

// Colonnes télécom communes pour les tableaux fusionnés (mobiles/fixes/internet).
const SP_MERGED_TABLE_ROWFIELDS: ArrayFieldDefinition['rowFields'] = [
  { id: 'sp_nom_ligne', label: 'sp_nom_ligne', type: 'string' },
  { id: 'sp_produit', label: 'sp_produit', type: 'string' },
  { id: 'sp_prix_actuel', label: 'sp_prix_actuel', type: 'string' },
  { id: 'sp_prix_propose', label: 'sp_prix_propose', type: 'string' },
  { id: 'sp_economie', label: 'sp_economie', type: 'string' },
  { id: 'sp_analyse', label: 'sp_analyse', type: 'string' },
  { id: 'prix_total', label: 'Prix total HT (quantité × prix unitaire)', type: 'number' },
];

const VARIABLE_HELP: Record<string, { label: string; description: string; example: string }> = {
  sa_operateur_telephonique: {
    label: 'Opérateur / Prestataire actuel (SA)',
    description: 'Noms distincts des opérateurs télécom ou prestataires/leasers bureautique de la situation actuelle, séparés par des virgules.',
    example: 'Orange Business, SFR Business',
  },
  sa_prestataire_bureautique: {
    label: 'Prestataire / Mainteneur bureautique actuel (SA)',
    description: 'Noms des distributeurs ou mainteneurs bureautique identifiés dans la situation actuelle.',
    example: 'Ricoh France, Koesio',
  },
  sa_leaser_actuel: {
    label: 'Leaser / Loueur financier actuel (SA)',
    description: 'Noms des organismes de financement (leasers) identifiés dans la situation actuelle.',
    example: 'Locam, Grenke',
  },
  fournisseur: {
    label: 'Fournisseur actuel',
    description: 'Nom du fournisseur, opérateur ou distributeur télécom actuellement identifié dans les documents.',
    example: 'Orange Business',
  },
  'client.nom': {
    label: 'Nom du contact',
    description: 'Nom de famille de la personne contact chez le client.',
    example: 'Dupont',
  },
  'client.prenom': {
    label: 'Prénom du contact',
    description: 'Prénom de la personne contact chez le client.',
    example: 'Jean',
  },
  'client.email': {
    label: 'Email du contact',
    description: 'Adresse email professionnelle du contact client.',
    example: 'jean.dupont@societe.fr',
  },
  'client.fonction': {
    label: 'Fonction du contact',
    description: 'Poste ou rôle du contact dans son entreprise.',
    example: 'Directeur administratif',
  },
  'client.mobile': {
    label: 'Téléphone mobile',
    description: 'Numéro de téléphone portable du contact client.',
    example: '06 12 34 56 78',
  },
  'client.fixe': {
    label: 'Téléphone fixe',
    description: 'Numéro de téléphone fixe du client ou de son entreprise.',
    example: '01 45 67 89 10',
  },
  'client.fax': {
    label: 'Fax',
    description: 'Numéro de fax du client si cette information existe dans les documents.',
    example: '01 45 67 89 11',
  },
  'client.raison_sociale': {
    label: 'Raison sociale',
    description: 'Nom officiel de l’entreprise cliente.',
    example: 'Société ABC SARL',
  },
  'client.adresse': {
    label: 'Adresse',
    description: 'Adresse postale complète du client.',
    example: '12 rue de Paris',
  },
  'client.code_postal': {
    label: 'Code postal',
    description: 'Code postal de l’adresse du client.',
    example: '75008',
  },
  'client.ville': {
    label: 'Ville',
    description: 'Ville de l’adresse du client.',
    example: 'Paris',
  },
  'client.siret': {
    label: 'SIRET',
    description: 'Numéro SIRET de l’entreprise cliente.',
    example: '12345678900012',
  },
  'client.siren': {
    label: 'SIREN',
    description: 'Numéro SIREN de l’entreprise cliente (9 premiers chiffres du SIRET).',
    example: '123456789',
  },
  'client.ape': {
    label: 'Code APE',
    description: 'Code d’activité principale de l’entreprise.',
    example: '6202A',
  },
  'client.capital': {
    label: 'Capital social',
    description: 'Montant du capital social de l’entreprise.',
    example: '10 000 €',
  },
  'client.forme_juridique': {
    label: 'Forme juridique',
    description: 'Statut juridique de l’entreprise cliente.',
    example: 'SAS',
  },
  'client.rcs': {
    label: 'RCS',
    description: 'Ville ou numéro d’immatriculation au registre du commerce.',
    example: 'RCS Paris 123 456 789',
  },
  'situation_actuelle.total_abonnements': {
    label: 'Total abonnements',
    description: 'Total mensuel des abonnements des lignes fixes, mobiles et internet.',
    example: '245.90',
  },
  'situation_actuelle.total_loyer_mensuel': {
    label: 'Total loyer mensuel',
    description: 'Total mensuel SA extrait, tout compris.',
    example: '334.90',
  },
  'situation_actuelle.total_materiel': {
    label: 'Total matériel',
    description: 'Total mensuel du matériel, locations et loyers.',
    example: '89.00',
  },
};

function getVariableHelp(field: string): { label: string; description: string; example: string } {
  const direct = VARIABLE_HELP[field];
  if (direct) return direct;
  const readable = field
    .replace(/\[\]/g, '')
    .replace(/\./g, ' > ')
    .replace(/_/g, ' ');
  return {
    label: readable,
    description: 'Information extraite automatiquement depuis les documents fournis.',
    example: field.includes('date') ? '31/12/2026' : field.includes('montant') || field.includes('total') || field.includes('tarif') ? '99.90' : 'Exemple de valeur détectée',
  };
}

export function Step2UploadTemplate({
  subTemplateId,
  organizationId,
  templateData,
  updateTemplateData,
  excelState,
  updateExcelState,
  secteur,
  onNext,
  onPrev,
  isLoading = false,
  onSave,
  onExcelSave,
}: Props) {
  // Utiliser l'état Excel partagé du wizard
  const { file, fileName, sheets: excelSheets, mappings: savedMappings, arrayMappings: savedArrayMappings } = excelState;
  const savedComposedMappings = (templateData.file_config as ExcelConfig | undefined)?.composedMappings ?? [];
  const hasSavedData = excelSheets.length > 0;

  // Obtenir les champs de type tableau pour ce secteur, en tenant compte des fusions
  const baseArrayFields = getArrayFieldsForSecteur(secteur, templateData.merge_config);
  const fileConfig = (templateData.file_config || {}) as CustomFieldConfig;
  const customFields = getArrayOfRecords(fileConfig, 'custom_fields');
  const customArrayCats = getArrayOfRecords(fileConfig, 'custom_array_fields');

  const baseArrayIds = new Set(baseArrayFields.map((a) => a.id));

  const arrayIdsFromCustomFields = new Set(
    customFields
      .filter((d) => getString(d, 'fieldType') === 'array')
      .map((d) => {
        const arrayId = getString(d, 'arrayId');
        if (arrayId && arrayId.trim()) return arrayId.trim();
        const fieldPath = getString(d, 'fieldPath');
        if (fieldPath) {
          const m = fieldPath.match(/^([^\[]+)\[\]\./);
          if (m?.[1]) return m[1];
        }
        return null;
      })
      .filter(Boolean)
  );

  const customArrayLabelById = new Map(
    customArrayCats
      .map((c) => {
        const id = getString(c, 'id')?.trim();
        if (!id) return null;
        const label = getString(c, 'label')?.trim();
        return [id, label && label.length > 0 ? label : id] as const;
      })
      .filter(Boolean) as Array<readonly [string, string]>
  );

  const extraArrayDefs: ArrayFieldDefinition[] = Array.from(
    new Set([
      ...customArrayCats
        .map((c) => getString(c, 'id')?.trim() || null)
        .filter(Boolean),
      ...Array.from(arrayIdsFromCustomFields),
    ])
  )
    .filter((id): id is string => !!id && !baseArrayIds.has(id))
    .map((id) => ({
      id,
      label: customArrayLabelById.get(id) || id,
      description: '',
      rowFields: [],
    }));

  const arrayFields = [...baseArrayFields, ...extraArrayDefs].map((arr) => {
    const customForArray = customFields
      .filter((d) => getString(d, 'fieldType') === 'array')
      .filter((d) => getString(d, 'arrayId') === arr.id)
      .map((d) => getString(d, 'key')?.trim() || null)
      .filter(Boolean) as string[];

    if (customForArray.length === 0) return arr;

    const existing = new Set(arr.rowFields.map((rf) => rf.id));
    const extraRowFields = customForArray
      .filter((key: string) => !existing.has(key))
      .map((key: string) => ({ id: key, label: key, type: 'string' as const }));

    if (extraRowFields.length === 0) return arr;

    return {
      ...arr,
      rowFields: [...arr.rowFields, ...extraRowFields],
    };
  }).map(withTableTotalField);

  // ── Variables et tableaux SP exposés au mapping Excel (parité avec Word) ──
  // Toujours disponibles : l'utilisateur mappe sur des cellules ce dont il a besoin.
  const spFileConfig = (templateData?.file_config ?? {}) as {
    spVariablesCustom?: SpVariableCustom[];
    spTableauxFusionnes?: SpTableauFusionne[];
    spClausesConditionnelles?: SpClauseConditionnelle[];
    fieldTypes?: ExcelConfig['fieldTypes'];
  };
  const spCustomVars = Array.isArray(spFileConfig.spVariablesCustom) ? spFileConfig.spVariablesCustom : [];
  const spMergedTables = Array.isArray(spFileConfig.spTableauxFusionnes) ? spFileConfig.spTableauxFusionnes : [];

  const spSimpleFieldKeys = [
    ...SP_SIMPLE_VARS.map((v) => v.key),
    ...spCustomVars.filter((v) => v.type !== 'tableau').map((v) => v.key),
    ...(spFileConfig.spClausesConditionnelles ?? []).map(clause => `sp_clause_${clause.cle_variable}`),
    'sp_date_limite_souscription',
    ...Object.keys(spFileConfig.fieldTypes ?? {}).filter(key => key.startsWith('sp_date_limite_souscription-')),
  ];

  const spArrayDefs: ArrayFieldDefinition[] = [
    ...spTableDefs(secteur),
    ...spMergedTables.map((t) => ({
      id: t.id,
      label: `Tableau fusionné — ${t.label}`,
      description: '',
      rowFields: SP_MERGED_TABLE_ROWFIELDS,
    })),
    ...spCustomVars
      .filter((v) => v.type === 'tableau')
      .map((v) => ({
        id: v.key,
        label: v.label || v.key,
        description: v.description || '',
        rowFields: (v.rowFields ?? []).map((rf) => ({ id: rf.id, label: rf.label, type: rf.type })),
      })),
  ];

  const excelMapperFields = Array.from(
    new Set([...((templateData.champs_actifs ?? []) as string[]), 'sa_operateur_telephonique', 'client.siren', ...spSimpleFieldKeys, ...ENTREPRISE_VARS.map(v => v.key)])
  );
  const excelMapperArrayFields: ArrayFieldDefinition[] = [...arrayFields, ...spArrayDefs].map(withTableTotalField);

  const [parseError, setParseError] = useState<string | null>(null);
  const [wordPreviewHtml, setWordPreviewHtml] = useState<string | null>(null);
  const [wordParseError, setWordParseError] = useState<string | null>(null);
  const [wordParseMessages, setWordParseMessages] = useState<string[]>([]);
  const [isRenderingDocx, setIsRenderingDocx] = useState(false);
  const [docxRenderError, setDocxRenderError] = useState<string | null>(null);
  const docxPreviewRef = useRef<HTMLDivElement>(null);
  const [previewMode, setPreviewMode] = useState<'raw' | 'filled'>('raw');
  const [filledPreviewBuffer, setFilledPreviewBuffer] = useState<ArrayBuffer | null>(null);
  const [isLoadingFilledPreview, setIsLoadingFilledPreview] = useState(false);
  const [filledPreviewError, setFilledPreviewError] = useState<string | null>(null);
  const [noPropositionData, setNoPropositionData] = useState(false);
  // Aperçu Excel (parité avec l'aperçu Word) : toggle template brut / valeurs remplies.
  const excelPreviewRef = useRef<HTMLDivElement>(null);
  const [excelPreviewMode, setExcelPreviewMode] = useState<'raw' | 'filled'>('raw');
  const [excelFilledBuffer, setExcelFilledBuffer] = useState<ArrayBuffer | null>(null);
  const [isLoadingExcelFilled, setIsLoadingExcelFilled] = useState(false);
  const [excelFilledError, setExcelFilledError] = useState<string | null>(null);
  const [excelNoProposition, setExcelNoProposition] = useState(false);
  const [isRenderingExcel, setIsRenderingExcel] = useState(false);
  const [excelRenderError, setExcelRenderError] = useState<string | null>(null);
  const [excelValidationError, setExcelValidationError] = useState<string | null>(null);
  const [isValidatingExcel, setIsValidatingExcel] = useState(false);
  const excelPreviewRequest = useRef(0);
  useEffect(() => {
    if (templateData.file_type !== 'excel') return;
    excelPreviewRequest.current++;
    setExcelFilledBuffer(null);
    setExcelPreviewMode('raw');
    setIsLoadingExcelFilled(false);
  }, [savedMappings, savedArrayMappings, templateData.file_config, templateData.file_type]);
  const [copiedKeys, setCopiedKeys] = useState<Record<string, true>>({});
  const [showHelp, setShowHelp] = useState(false);
  const [currentHelpStep, setCurrentHelpStep] = useState(0);
  const [validationResults, setValidationResults] = useState<{
    simpleFields: { found: string[]; missing: string[] };
    tables: TableValidation[];
    errors: ValidationError[];
  } | null>(null);
  const [hasUploadedBefore, setHasUploadedBefore] = useState(false);
  const [collapsedAdvanced, setCollapsedAdvanced] = useState<Record<string, boolean>>({});
  const [isReplacingFile, setIsReplacingFile] = useState(false);
  const [pendingExcelFile, setPendingExcelFile] = useState<File | null>(null);
  const [retainedExcelMappings, setRetainedExcelMappings] = useState(false);
  const retainedMappingIssues = retainedExcelMappings
    ? validateExcelMappings({ sheetMappings: savedMappings, arrayMappings: savedArrayMappings, composedMappings: savedComposedMappings }, excelSheets)
    : [];

  const hasExistingFile =
    !!templateData.file_url &&
    !!templateData.file_name &&
    !isReplacingFile &&
    !file;
  const selectedFileType = inferFileTypeFromName(file?.name || fileName);
  const effectiveFileType =
    templateData.file_type ||
    selectedFileType ||
    inferFileTypeFromName(templateData.file_name);

  const champsActifs = Array.isArray(templateData.champs_actifs) ? templateData.champs_actifs : [];
  const champsSimples = champsActifs.filter((f): f is string => typeof f === 'string' && !f.includes('[]'));
  const exempleTableau = arrayFields.find((a) => a.id === 'lignes') || arrayFields[0];
  const exempleTableauFieldIds = (exempleTableau?.rowFields || []).slice(0, 3).map((rf) => rf.id);
  const hasCriticalValidationErrors =
    validationResults !== null &&
    (validationResults.errors.some((e) => e.type === 'error') ||
      validationResults.tables.some((t) => t.errors.some((e) => e.type === 'error')));

  const getInitialStep = (): Step => {
    if (hasSavedData && (savedMappings.length > 0 || savedComposedMappings.length > 0)) {
      return 'map-sheets';
    }
    if (hasSavedData) {
      return 'upload';
    }
    return 'upload';
  };
  const [step, setStep] = useState<Step>(getInitialStep());
  const hasWordPreviewSource =
    step === 'preview-word' &&
    effectiveFileType === 'word' &&
    (!!file || !!templateData.file_url);

  // Render docx-preview when a Word file is ready
  useEffect(() => {
    if (!hasWordPreviewSource) return;
    // En mode "valeurs réelles", on attend que le buffer rempli soit prêt
    if (previewMode === 'filled' && !filledPreviewBuffer) return;

    let cancelled = false;
    setIsRenderingDocx(true);
    setDocxRenderError(null);

    (async () => {
      try {
        const { renderAsync } = await import('docx-preview');
        let arrayBuffer: ArrayBuffer;
        if (previewMode === 'filled' && filledPreviewBuffer) {
          // Copie défensive : renderAsync peut détacher le buffer
          arrayBuffer = filledPreviewBuffer.slice(0);
        } else {
          arrayBuffer = file
            ? await file.arrayBuffer()
            : await fetch(storageFileUrl(templateData.file_url as string)).then(async (response) => {
                if (!response.ok) {
                  throw new Error("Impossible de charger le document Word existant.");
                }
                return response.arrayBuffer();
              });
        }
        if (cancelled || !docxPreviewRef.current) return;
        await renderSandboxedDocx(arrayBuffer, docxPreviewRef.current, renderAsync);
      } catch {
        if (!cancelled) setDocxRenderError("Impossible de générer l'aperçu pour ce document.");
      } finally {
        if (!cancelled) setIsRenderingDocx(false);
      }
    })();

    return () => { cancelled = true; };
  }, [file, step, hasWordPreviewSource, templateData.file_url, previewMode, filledPreviewBuffer]);

  // Render Excel preview (template brut ou valeurs remplies) via @js-preview/excel
  useEffect(() => {
    if (effectiveFileType !== 'excel' || step !== 'map-sheets') return;
    const rawSource: File | string | null = file ?? (templateData.file_url ?? null);
    if (excelPreviewMode === 'raw' && !rawSource) return;
    if (excelPreviewMode === 'filled' && !excelFilledBuffer) return;

    let cancelled = false;
    let previewer: {
      preview: (src: string | ArrayBuffer | Blob) => Promise<unknown>;
      destroy: () => void;
    } | null = null;
    setIsRenderingExcel(true);
    setExcelRenderError(null);

    (async () => {
      try {
        const mod = await import('@js-preview/excel');
        if (cancelled || !excelPreviewRef.current) return;
        const jsPreviewExcel = mod.default;
        excelPreviewRef.current.innerHTML = '';
        previewer = jsPreviewExcel.init(excelPreviewRef.current);
        const src: Blob | File | string =
          excelPreviewMode === 'filled' && excelFilledBuffer
            ? new Blob([excelFilledBuffer.slice(0)], {
                type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              })
            : (typeof rawSource === 'string' ? storageFileUrl(rawSource) : rawSource as File);
        await previewer.preview(src);
      } catch (e) {
        const raw = typeof e === 'string' ? e : e && typeof e === 'object' ? JSON.stringify(e) : undefined;
        const message = e instanceof Error ? e.message : raw || "Impossible de générer l'aperçu Excel.";
        console.error('Erreur aperçu Excel:', e);
        if (!cancelled) setExcelRenderError(message);
      } finally {
        if (!cancelled) setIsRenderingExcel(false);
      }
    })();

    return () => {
      cancelled = true;
      try { previewer?.destroy(); } catch { /* ignore */ }
    };
  }, [effectiveFileType, step, file, templateData.file_url, excelPreviewMode, excelFilledBuffer]);

  // Charge l'aperçu rempli avec les valeurs de la dernière proposition
  async function loadFilledPreview() {
    if (!templateData.id) {
      setFilledPreviewError("Sauvegardez d'abord le template pour utiliser cet aperçu.");
      return;
    }
    setIsLoadingFilledPreview(true);
    setFilledPreviewError(null);
    setNoPropositionData(false);
    try {
      const formData = new FormData();
      formData.append('templateId', templateData.id);
      if (subTemplateId) formData.append('subTemplateId', subTemplateId);
      formData.append('fileConfig', JSON.stringify(templateData.file_config ?? {}));
      if (organizationId) formData.append('organizationId', organizationId);
      if (file) formData.append('file', file);

      const response = await fetch('/api/templates/preview-word', {
        method: 'POST',
        body: formData,
      });

      const contentType = response.headers.get('content-type') || '';

      if (!response.ok) {
        let message = "Impossible de générer l'aperçu avec les valeurs.";
        if (contentType.includes('application/json')) {
          const body = (await response.json().catch(() => null)) as { error?: string; details?: string } | null;
          if (body?.error) message = body.error;
          if (body?.details) message += ` — ${body.details}`;
        }
        throw new Error(message);
      }

      // Pas de proposition disponible : on bascule sur l'aperçu brut
      if (contentType.includes('application/json')) {
        const body = (await response.json().catch(() => null)) as { hasData?: boolean } | null;
        if (body && body.hasData === false) {
          setNoPropositionData(true);
          setFilledPreviewBuffer(null);
          setPreviewMode('raw');
          return;
        }
      }

      const buffer = await response.arrayBuffer();
      setFilledPreviewBuffer(buffer);
    } catch (error) {
      setFilledPreviewError(
        error instanceof Error ? error.message : "Impossible de générer l'aperçu avec les valeurs."
      );
      setPreviewMode('raw');
    } finally {
      setIsLoadingFilledPreview(false);
    }
  }

  function handleSelectPreviewMode(mode: 'raw' | 'filled') {
    setPreviewMode(mode);
    setFilledPreviewError(null);
    if (mode === 'filled' && !filledPreviewBuffer) {
      void loadFilledPreview();
    }
  }

  async function loadFilledExcelPreview() {
    if (!templateData?.id) {
      setExcelFilledError('Enregistrez le template pour afficher les valeurs de la dernière proposition.');
      setExcelPreviewMode('raw');
      return;
    }
    const requestId = ++excelPreviewRequest.current;
    try {
      setIsLoadingExcelFilled(true);
      setExcelFilledError(null);
      setExcelNoProposition(false);
      const fd = new FormData();
      fd.append('templateId', templateData.id);
      if (subTemplateId) fd.append('subTemplateId', subTemplateId);
      if (organizationId) fd.append('organizationId', organizationId);
      if (file) fd.append('file', file);
      fd.append('fileConfig', JSON.stringify(mergeExcelTemplateConfig(
        (templateData.file_config ?? {}) as Record<string, unknown>,
        { sheetMappings: savedMappings, arrayMappings: savedArrayMappings },
      )));
      const res = await fetch('/api/templates/preview-excel', { method: 'POST', body: fd });
      if (requestId !== excelPreviewRequest.current) return;
      const contentType = res.headers.get('Content-Type') ?? '';
      if (res.ok && contentType.includes('spreadsheet')) {
        const buf = await res.arrayBuffer();
        if (requestId !== excelPreviewRequest.current) return;
        setExcelFilledBuffer(buf);
      } else {
        const data = await res.json().catch(() => ({}));
        if (requestId !== excelPreviewRequest.current) return;
        if (data?.hasData === false) {
          setExcelNoProposition(true);
        } else {
          setExcelFilledError(data?.error ?? "Impossible de générer l'aperçu rempli.");
        }
        setExcelPreviewMode('raw');
      }
    } catch (e) {
      if (requestId !== excelPreviewRequest.current) return;
      setExcelFilledError(e instanceof Error ? e.message : 'Erreur réseau');
      setExcelPreviewMode('raw');
    } finally {
      if (requestId === excelPreviewRequest.current) setIsLoadingExcelFilled(false);
    }
  }

  function handleSelectExcelPreviewMode(mode: 'raw' | 'filled') {
    setExcelPreviewMode(mode);
    setExcelFilledError(null);
    if (mode === 'filled') {
      setExcelFilledBuffer(null);
      void loadFilledExcelPreview();
    }
  }

  // Aide contextuelle - étapes
  const helpSteps = [
    {
      title: "Bienvenue ! 👋",
      content: "Je vais vous montrer comment préparer votre document Word en 2 minutes. C'est très simple, vous allez voir !",
      icon: "👋"
    },
    {
      title: "Les variables, c'est quoi ? 🤔",
      content: "Imaginez votre document Word comme un formulaire papier avec des cases vides. Au lieu d'écrire manuellement chaque information, vous allez mettre des 'codes' qui seront remplis automatiquement.",
      icon: "💡"
    },
    {
      title: "Exemple concret 📱",
      content: "Au lieu d'écrire 'Client : Société ABC', vous mettez 'Client : {{nom_client}}'. Quand vous créez une proposition, PropoBoost remplace {{nom_client}} par le vrai nom !",
      icon: "✨"
    },
    {
      title: "Comment faire ? 📋",
      content: "C'est simple : 1) Cliquez sur 'Copier' à côté d'un champ, 2) Dans Word, cliquez où vous voulez la donnée, 3) Faites Ctrl+V. C'est tout !",
      icon: "🎯"
    }
  ];

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div>
          <h2 className="text-2xl font-bold text-gray-900 mb-2">
            {subTemplateId ? "Document annexe : fichier et mapping" : "Étape 2 : Upload du template master"}
          </h2>
          <p className="text-gray-600">
            Chargement du fichier template...
          </p>
        </div>
        <div className="flex items-center justify-center py-12 border-2 border-dashed border-gray-200 rounded-lg bg-gray-50">
          <div className="text-center">
            <Loader2 className="mx-auto h-12 w-12 text-blue-600 animate-spin mb-4" />
            <p className="text-gray-600 font-medium">Récupération du fichier et analyse...</p>
            <p className="text-sm text-gray-500 mt-1">Veuillez patienter</p>
          </div>
        </div>
      </div>
    );
  }

  const parseSelectedExcelFile = async (selectedFile: File, keepMappings: boolean) => {
    setStep('parse-excel');
    setParseError(null);
    setWordPreviewHtml(null);
    setWordParseError(null);
    setWordParseMessages([]);

    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      const response = await fetch('/api/templates/parse-excel', { method: 'POST', body: formData });
      if (!response.ok) throw new Error('Erreur lors de la lecture du fichier Excel');
      const result = (await response.json().catch(() => null)) as unknown;
      const sheets = isRecord(result) && Array.isArray(result.sheets) ? (result.sheets as ExcelState['sheets']) : [];
      if (!sheets.length) throw new Error('Aucune feuille Excel détectée dans le fichier.');

      const existingConfig = templateData.file_type === 'excel' ? (templateData.file_config ?? {}) : {};
      const config = buildExcelReplacementConfig(existingConfig, savedMappings, savedArrayMappings, keepMappings);
      updateExcelState({
        file: selectedFile,
        fileName: selectedFile.name,
        sheets,
        mappings: keepMappings ? savedMappings : [],
        arrayMappings: keepMappings ? savedArrayMappings : [],
      });
      updateTemplateData({ file_type: 'excel', file_config: config });
      setRetainedExcelMappings(keepMappings);
      setIsReplacingFile(false);
      setStep('map-sheets');
    } catch (error) {
      console.error('Erreur parsing Excel:', error);
      setParseError(error instanceof Error ? error.message : 'Erreur lors de la lecture du fichier Excel');
      setStep('upload');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (!selectedFile) return;

    const extension = selectedFile.name.split('.').pop()?.toLowerCase();
    if (extension === 'xls') {
      alert('Convertissez le fichier .xls au format .xlsx dans Excel avant de l’importer.');
      return;
    }
    let type: 'excel' | 'word' | 'pdf' | null = null;

    if (extension === 'xlsx') {
      type = 'excel';
    } else if (extension === 'docx') {
      type = 'word';
    } else if (extension === 'pdf' && !subTemplateId) {
      type = 'pdf';
    } else {
      alert('Format de fichier non supporté. Utilisez Excel, Word ou PDF.');
      return;
    }

    e.target.value = '';

    // Pour Excel, parser le fichier pour obtenir les feuilles
    if (type === 'excel') {
      if ((savedMappings.length > 0 || savedArrayMappings.length > 0 || savedComposedMappings.length > 0) &&
          (templateData.file_type === 'excel' || selectedFileType === 'excel')) {
        setPendingExcelFile(selectedFile);
      } else {
        await parseSelectedExcelFile(selectedFile, false);
      }
      return;
    }

    updateExcelState({ file: selectedFile, fileName: selectedFile.name, sheets: [], mappings: [], arrayMappings: [] });
    if (type === 'word') {
      await parseWordToPreview(selectedFile);
    } else {
      handleUploadFile(selectedFile, type);
    }
  };

  const confirmExcelReplacement = (keepMappings: boolean) => {
    const selectedFile = pendingExcelFile;
    setPendingExcelFile(null);
    if (selectedFile) void parseSelectedExcelFile(selectedFile, keepMappings);
  };

  const handleUploadFile = async (
    uploadFile: File,
    uploadType: 'excel' | 'word' | 'pdf',
    fileConfig?: Record<string, unknown>,
    isSave?: boolean
  ) => {
    setStep('uploading');

    try {
      const formData = new FormData();
      formData.append('file', uploadFile);
      formData.append('file_type', uploadType);
      if (organizationId) formData.append('organizationId', organizationId);

      const response = await fetch('/api/templates/upload', {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) throw new Error('Erreur upload');

      const result = (await response.json().catch(() => null)) as unknown;
      const url = isRecord(result) ? getString(result, 'url') : undefined;
      if (!url) throw new Error('Réponse upload invalide');

      updateTemplateData({
        file_type: uploadType,
        file_url: url,
        file_name: uploadFile.name,
        file_size_mb: uploadFile.size / (1024 * 1024),
        file_config: fileConfig || {},
      });

      if (isSave && onSave) {
        if (uploadType === 'excel' && onExcelSave) {
          onExcelSave({ file_type: 'excel', file_url: url, file_name: uploadFile.name,
            file_size_mb: uploadFile.size / (1024 * 1024), file_config: fileConfig || {} });
        } else onSave();
      } else {
        onNext();
      }
    } catch (error) {
      console.error('Erreur upload:', error);
      alert('Erreur lors de l\'upload du fichier');
      setStep('upload');
    }
  };

  const handleMultiSheetMappingComplete = async (
    sheetMappings: SheetMapping[],
    fileConfig: Record<string, unknown>,
    isSave?: boolean
  ) => {
    updateExcelState({ mappings: sheetMappings });

    const config = mergeExcelTemplateConfig((templateData.file_config ?? {}) as Record<string, unknown>, {
      ...fileConfig,
      sheetMappings,
    });

    setIsValidatingExcel(true);
    setExcelValidationError(null);
    try {
      const form = new FormData();
      form.append('fileConfig', JSON.stringify(config));
      if (organizationId) form.append('organizationId', organizationId);
      if (file) form.append('file', file);
      if (templateData.id) form.append('templateId', templateData.id);
      if (subTemplateId) form.append('subTemplateId', subTemplateId);
      const response = await fetch('/api/templates/validate-excel', { method: 'POST', body: form });
      const body = await response.json();
      if (!response.ok || body.valid !== true) throw new Error(body.error ?? 'Validation Excel impossible.');
    } catch (error) {
      setExcelValidationError(error instanceof Error ? error.message : 'Validation Excel impossible.');
      return;
    } finally {
      setIsValidatingExcel(false);
    }

    if (file) {
      await handleUploadFile(file, 'excel', config, isSave);
    } else {
      updateTemplateData({
        file_config: config,
      });

      if (isSave && onSave) {
        if (onExcelSave) onExcelSave({ file_type: 'excel', file_config: config });
        else onSave();
      } else {
        onNext();
      }
    }
  };

  const handleBackFromMapping = () => {
    setStep('upload');
  };

  const copyText = async (text: string) => {
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return;
      }
    } catch {}

    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    try {
      document.execCommand('copy');
    } finally {
      document.body.removeChild(textarea);
    }
  };

  const markCopied = (key: string) => {
    setCopiedKeys((prev) => ({ ...prev, [key]: true }));
  };

  const copyAndMark = async (text: string, key: string) => {
    await copyText(text);
    markCopied(key);
  };

  const validateWordVariables = (html: string, parsedVariables?: string[]) => {
    const errors: ValidationError[] = [];
    const foundSimpleFields: string[] = [];
    const missingSimpleFields: string[] = [];

    champsSimples.forEach((field) => {
      const pattern = `{{${field}}}`;
      // Prefer the API-parsed variables (raw text, handles split runs in Word XML)
      // Fall back to HTML search for backward compatibility
      const found = parsedVariables ? parsedVariables.includes(field) : html.includes(pattern);
      if (found) {
        foundSimpleFields.push(field);
      } else {
        missingSimpleFields.push(field);
      }
    });

    const tableValidations: TableValidation[] = arrayFields.map((arr) => {
      const startTag = `{{#${arr.id}}}`;
      const endTag = `{{/${arr.id}}}`;
      const hasStartTag = html.includes(startTag);
      const hasEndTag = html.includes(endTag);

      const validation: TableValidation = {
        arrayId: arr.id,
        arrayLabel: arr.label || arr.id,
        found: hasStartTag && hasEndTag,
        hasStartTag,
        hasEndTag,
        foundFields: [],
        missingFields: [],
        extraFields: [],
        errors: [],
      };

      if (!hasStartTag && !hasEndTag) {
        return validation;
      }

      if (hasStartTag && !hasEndTag) {
        validation.errors.push({
          type: 'error',
          message: `Le tableau "${validation.arrayLabel}" a une balise d'ouverture {{#${arr.id}}} mais pas de balise de fermeture {{/${arr.id}}}`,
          details: 'Ajoutez la balise de fermeture à la fin de votre ligne de tableau',
        });
      }

      if (!hasStartTag && hasEndTag) {
        validation.errors.push({
          type: 'error',
          message: `Le tableau "${validation.arrayLabel}" a une balise de fermeture {{/${arr.id}}} mais pas de balise d'ouverture {{#${arr.id}}}`,
          details: "Ajoutez la balise d'ouverture au début de votre ligne de tableau",
        });
      }

      if (!validation.found) {
        return validation;
      }

      const startIndex = html.indexOf(startTag);
      const endIndex = html.indexOf(endTag);

      if (startIndex === -1 || endIndex === -1 || startIndex >= endIndex) {
        validation.errors.push({
          type: 'error',
          message: `Le tableau "${validation.arrayLabel}" a des balises dans le mauvais ordre`,
          details: "La balise d'ouverture doit être avant la balise de fermeture",
        });
        return validation;
      }

      const tableContent = html.substring(startIndex, endIndex + endTag.length);

      arr.rowFields.forEach((rf) => {
        const fieldPattern = `{{${rf.id}}}`;
        if (tableContent.includes(fieldPattern)) {
          validation.foundFields.push(rf.id);
        } else {
          validation.missingFields.push(rf.id);
        }
      });

      const allFieldIds = arr.rowFields.map((rf) => rf.id);
      const variableRegex = /\{\{([^#/}][^}]*)\}\}/g;
      let match: RegExpExecArray | null;
      const foundVariables = new Set<string>();

      while ((match = variableRegex.exec(tableContent)) !== null) {
        const varName = (match[1] || '').trim();
        if (!varName) continue;
        foundVariables.add(varName);
        if (!allFieldIds.includes(varName)) {
          validation.extraFields.push(varName);
        }
      }

      const tdMatches = tableContent.match(/<td[^>]*>/g);
      if (tdMatches) {
        validation.columnCount = tdMatches.length;
        validation.expectedColumnCount = validation.foundFields.length + 2;
      }

      if (validation.missingFields.length > 0) {
        validation.errors.push({
          type: 'warning',
          message: `Le tableau "${validation.arrayLabel}" ne contient pas tous les champs`,
          details: `Champs manquants : ${validation.missingFields.join(', ')}`,
        });
      }

      if (validation.extraFields.length > 0) {
        validation.errors.push({
          type: 'warning',
          message: `Le tableau "${validation.arrayLabel}" contient des variables non configurées`,
          details: `Variables inconnues : ${validation.extraFields.join(', ')}. Ces variables ne seront pas remplies automatiquement.`,
        });
      }

      arr.rowFields.forEach((rf) => {
        const fieldPattern = `{{${rf.id}}}`;
        const fieldIndex = html.indexOf(fieldPattern);
        if (fieldIndex !== -1 && (fieldIndex < startIndex || fieldIndex > endIndex)) {
          validation.errors.push({
            type: 'error',
            message: `La variable {{${rf.id}}} est en dehors du bloc tableau`,
            details: `Elle doit être placée entre {{#${arr.id}}} et {{/${arr.id}}}`,
          });
        }
      });

      return validation;
    });

    if (foundSimpleFields.length === 0 && tableValidations.every((t) => !t.found)) {
      errors.push({
        type: 'error',
        message: 'Aucune variable détectée dans le document',
        details: "Assurez-vous d'avoir ajouté au moins quelques variables avant de continuer",
      });
    }

    return {
      simpleFields: {
        found: foundSimpleFields,
        missing: missingSimpleFields,
      },
      tables: tableValidations,
      errors,
    };
  };

  async function parseWordToPreview(nextFile: File) {
    setStep('parse-word');
    setWordPreviewHtml(null);
    setWordParseError(null);
    setWordParseMessages([]);
    setDocxRenderError(null);
    setIsRenderingDocx(false);
    setPreviewMode('raw');
    setFilledPreviewBuffer(null);
    setFilledPreviewError(null);
    setNoPropositionData(false);
    if (docxPreviewRef.current) docxPreviewRef.current.innerHTML = '';
    setValidationResults(null);

    try {
      const formData = new FormData();
      formData.append('file', nextFile);

      const response = await fetch('/api/templates/parse-word', {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) {
        throw new Error('Erreur lors du parsing du fichier Word');
      }

      const result = (await response.json().catch(() => null)) as unknown;
      const html = isRecord(result) ? getString(result, 'html') : undefined;
      const apiVariables = isRecord(result) && Array.isArray(result.variables)
        ? (result.variables as unknown[]).filter((v): v is string => typeof v === 'string')
        : undefined;
      const messages = isRecord(result) && Array.isArray(result.messages)
        ? (result.messages as unknown[]).filter((m): m is string => typeof m === 'string')
        : [];
      setWordPreviewHtml(html || null);
      setWordParseMessages(messages);
      if (hasUploadedBefore) {
        const validation = validateWordVariables(html || '', apiVariables);
        setValidationResults(validation);
      }
      setHasUploadedBefore(true);
      setStep('preview-word');
    } catch (error) {
      console.error('Erreur parsing Word:', error);
      setWordParseError('Erreur lors de la lecture du fichier Word');
      setStep('preview-word');
    }
  }

  const buildWordUploadConfig = () => {
    const wordFieldMappings = champsSimples.reduce<Record<string, string>>((acc, field) => {
      acc[`{{${field}}}`] = field;
      return acc;
    }, {});

    const existingFileConfig = isRecord(templateData.file_config) ? templateData.file_config : {};
    return {
      ...existingFileConfig,
      formatVariables: '{{var}}',
      fieldMappings: wordFieldMappings,
    };
  };

  const buildWordTableRowTsv = (arrayId: string, rowFieldIds: string[]) => {
    const tokens = rowFieldIds.map((id) => `{{${id}}}`);
    return [`{{#${arrayId}}}`, ...tokens, `{{/${arrayId}}}`].join('\t');
  };

  const handleCopyTableRow = async (arrayId: string, rowFieldIds: string[]) => {
    const tsv = buildWordTableRowTsv(arrayId, rowFieldIds);
    await copyAndMark(tsv, `row:${arrayId}`);
  };

  const handleWordFinalFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const finalFile = e.target.files?.[0];
    if (!finalFile) return;

    const extension = finalFile.name.split('.').pop()?.toLowerCase();
    if (extension !== 'docx') {
      alert('Seuls les fichiers .docx sont supportés pour Word.');
      return;
    }

    updateExcelState({
      file: finalFile,
      fileName: finalFile.name,
      sheets: [],
      mappings: [],
    });

    await parseWordToPreview(finalFile);
  };

  const handleSaveWordTemplate = async (isSave?: boolean) => {
    if (!isSave && hasCriticalValidationErrors) {
      alert('Veuillez corriger les erreurs critiques dans votre fichier Word avant de continuer.');
      return;
    }
    if (!file) {
      // Fichier existant conservé : on met à jour la config sans re-uploader
      const config = buildWordUploadConfig();
      updateTemplateData({ file_config: config });
      if (isSave && onSave) {
        onSave();
      } else {
        onNext();
      }
      return;
    }
    await handleUploadFile(file, 'word', buildWordUploadConfig(), isSave);
  };

  const handleChangeFile = () => {
    if (effectiveFileType === 'excel') {
      setIsReplacingFile(true);
      setStep('upload');
      return;
    }
    updateExcelState({
      file: null,
      fileName: null,
      sheets: [],
      mappings: [],
      arrayMappings: [],
    });
    setStep('upload');
    setWordPreviewHtml(null);
    setWordParseError(null);
    setWordParseMessages([]);
    setDocxRenderError(null);
    setIsRenderingDocx(false);
    setPreviewMode('raw');
    setFilledPreviewBuffer(null);
    setFilledPreviewError(null);
    setNoPropositionData(false);
    if (docxPreviewRef.current) docxPreviewRef.current.innerHTML = '';
    setCopiedKeys({});
    setValidationResults(null);
    setHasUploadedBefore(false);
    updateTemplateData({
      file_type: undefined,
      file_config: {},
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-gray-900 mb-2">
          Étape 2 : Upload du template master
        </h2>
        <p className="text-gray-600">
          {subTemplateId ? "Importez votre document annexe Word ou Excel" : "Uploadez votre fichier template (Excel, Word ou PDF)"}
        </p>
      </div>

      {/* Bouton d'aide flottant */}
      {templateData.file_type === 'word' && (
        <div className="rounded-xl border border-gray-200 bg-white p-5 space-y-3">
          <h4 className="font-semibold text-gray-900">Options des tableaux Word</h4>
          <label className="flex items-center gap-3 text-sm">
            <input type="checkbox"
              checked={(templateData.file_config as Record<string, unknown> | undefined)?.prioriserLignesAvecNumero === true}
              onChange={event => updateTemplateData({ file_config: {
                ...(templateData.file_config ?? {}), prioriserLignesAvecNumero: event.target.checked,
              } })} />
            Afficher d’abord les lignes avec un numéro de téléphone (tableaux SA et SP)
          </label>
          <p className="text-xs text-gray-600">La ligne entière est déplacée avec son offre, sa quantité et son prix. Les lignes sans numéro viennent ensuite, dans leur ordre initial.</p>
        </div>
      )}
      {step === 'preview-word' && (
        <button
          onClick={() => setShowHelp(true)}
          className="fixed bottom-6 right-6 bg-blue-600 text-white rounded-full w-14 h-14 flex items-center justify-center shadow-lg hover:bg-blue-700 transition-all hover:scale-110 z-50"
          title="Besoin d'aide ?"
        >
          <HelpCircle className="w-7 h-7" />
        </button>
      )}

      {/* Modal d'aide contextuelle */}
      {showHelp && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-8 relative shadow-2xl">
            <button
              onClick={() => setShowHelp(false)}
              className="absolute top-4 right-4 text-gray-400 hover:text-gray-600"
            >
              <X className="w-6 h-6" />
            </button>

            <div className="text-center mb-8">
              <div className="text-6xl mb-4">{helpSteps[currentHelpStep].icon}</div>
              <h3 className="text-2xl font-bold text-gray-900 mb-3">
                {helpSteps[currentHelpStep].title}
              </h3>
              <p className="text-gray-700 text-lg leading-relaxed">
                {helpSteps[currentHelpStep].content}
              </p>
            </div>

            <div className="flex items-center justify-between">
              <button
                onClick={() => setCurrentHelpStep(Math.max(0, currentHelpStep - 1))}
                disabled={currentHelpStep === 0}
                className="px-4 py-2 text-gray-600 hover:text-gray-900 disabled:opacity-30 disabled:cursor-not-allowed flex items-center gap-2"
              >
                <ChevronLeft className="w-5 h-5" />
                Précédent
              </button>

              <div className="flex gap-2">
                {helpSteps.map((_, idx) => (
                  <div
                    key={idx}
                    className={`w-2 h-2 rounded-full ${
                      idx === currentHelpStep ? 'bg-blue-600' : 'bg-gray-300'
                    }`}
                  />
                ))}
              </div>

              {currentHelpStep < helpSteps.length - 1 ? (
                <button
                  onClick={() => setCurrentHelpStep(currentHelpStep + 1)}
                  className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 flex items-center gap-2"
                >
                  Suivant
                  <ChevronRight className="w-5 h-5" />
                </button>
              ) : (
                <button
                  onClick={() => setShowHelp(false)}
                  className="px-6 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700"
                >
                  C&apos;est parti ! ✨
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Étape 1 : Upload */}
      {step === 'upload' && (
        <>
          {parseError && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-4 mb-4">
              <p className="text-red-800">{parseError}</p>
            </div>
          )}
          {wordParseError && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-4 mb-4">
              <p className="text-red-800">{wordParseError}</p>
            </div>
          )}

          {/* Fichier déjà sélectionné avec mappings */}
          {(file || fileName) && excelSheets.length > 0 && !isReplacingFile ? (
            <div className="space-y-4">
              <div className="border border-gray-200 rounded-lg p-4 bg-gray-50">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <FileSpreadsheet className="w-8 h-8 text-green-600" />
                    <div>
                      <p className="font-medium text-gray-900">{fileName}</p>
                      <p className="text-sm text-gray-500">
                        {excelSheets.length} feuille{excelSheets.length > 1 ? 's' : ''} détectée{excelSheets.length > 1 ? 's' : ''}
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={handleChangeFile}
                    className="text-sm text-gray-500 hover:text-red-600 flex items-center gap-1"
                  >
                    <X className="w-4 h-4" />
                    Changer
                  </button>
                </div>
              </div>

              {(savedMappings.length > 0 || savedComposedMappings.length > 0) && (
                <div className="border border-green-200 rounded-lg p-4 bg-green-50">
                  <h4 className="font-semibold text-green-900 mb-2">
                    ✓ Mappings configurés
                  </h4>
                  <div className="space-y-2">
                    {savedMappings.map((sm, idx) => (
                      <div key={idx} className="text-sm text-green-800">
                        <strong>{sm.sheetName}</strong> : {Object.keys(sm.mapping).length} champs
                      </div>
                    ))}
                    {savedComposedMappings.length > 0 && <p className="text-sm text-green-800">{savedComposedMappings.length} cellule{savedComposedMappings.length > 1 ? 's' : ''} composée{savedComposedMappings.length > 1 ? 's' : ''}</p>}
                  </div>
                </div>
              )}

              <button
                onClick={() => setStep('map-sheets')}
                className="w-full py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
              >
                {savedMappings.length > 0 || savedComposedMappings.length > 0 ? 'Modifier le mapping' : 'Configurer le mapping'}
              </button>
            </div>
          ) : hasExistingFile && isLoading ? (
            <div className="border border-gray-200 rounded-lg p-4 bg-gray-50">
              <div className="flex items-center gap-3">
                <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
                <div>
                  <p className="font-medium text-gray-900">{templateData.file_name}</p>
                  <p className="text-sm text-gray-500">Chargement du fichier...</p>
                </div>
              </div>
            </div>
          ) : hasExistingFile ? (
            <div className="space-y-4">
              <div className="border border-gray-200 rounded-lg p-4 bg-gray-50">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    {templateData.file_type === 'excel' ? (
                      <FileSpreadsheet className="w-8 h-8 text-green-600" />
                    ) : (
                      <FileText className="w-8 h-8 text-blue-600" />
                    )}
                    <div>
                      <p className="font-medium text-gray-900">{templateData.file_name}</p>
                      <p className="text-sm text-gray-500">
                        {templateData.file_type === 'excel'
                          ? 'Fichier Excel'
                          : templateData.file_type === 'word'
                          ? 'Document Word (.docx)'
                          : 'Fichier PDF'}
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => setIsReplacingFile(true)}
                    className="text-sm text-gray-500 hover:text-red-600 flex items-center gap-1"
                  >
                    <X className="w-4 h-4" />
                    Remplacer
                  </button>
                </div>
              </div>

              {templateData.file_type === 'word' && (
                <button
                  onClick={() => setStep('preview-word')}
                  className="w-full py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors flex items-center justify-center gap-2"
                >
                  <Check className="w-5 h-5" />
                  Conserver ce fichier et configurer les variables
                </button>
              )}
              {templateData.file_type === 'pdf' && (
                <button
                  onClick={onNext}
                  className="w-full py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors flex items-center justify-center gap-2"
                >
                  <Check className="w-5 h-5" />
                  Conserver ce fichier et continuer
                </button>
              )}
            </div>
          ) : (
            <>
              <div id="upload-zone" className="border-2 border-dashed border-gray-300 rounded-lg p-12">
                <div className="text-center">
                  <Upload className="mx-auto h-12 w-12 text-gray-400 mb-4" />
                  <div className="mb-4">
                    <label
                      htmlFor="file-upload"
                      className="cursor-pointer inline-flex items-center gap-2 px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
                    >
                      <Upload className="w-5 h-5" />
                      Choisir un fichier
                    </label>
                    <input
                      id="file-upload"
                      type="file"
                      className="hidden"
                      accept={subTemplateId ? ".xlsx,.docx" : ".xlsx,.xls,.docx,.pdf"}
                      onChange={handleFileChange}
                    />
                  </div>
                  <p className="text-sm text-gray-500">
                    {subTemplateId ? "Formats acceptés : Excel (.xlsx), Word (.docx)" : "Formats acceptés : Excel (.xlsx, .xls), Word (.docx), PDF (.pdf)"}
                  </p>
                  <p className="text-xs text-gray-400 mt-2">
                    Taille maximale : 50 MB
                  </p>
                </div>
              </div>
              {isReplacingFile && (
                <button
                  onClick={() => setIsReplacingFile(false)}
                  className="w-full py-2 border border-gray-300 text-gray-600 rounded-lg hover:bg-gray-50 transition-colors text-sm"
                >
                  Annuler le remplacement
                </button>
              )}
            </>
          )}

          <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
            <h3 className="font-semibold text-blue-900 mb-2">
              📌 Informations importantes
            </h3>
            <ul className="text-sm text-blue-800 space-y-1">
              <li>• Ce fichier sera votre <strong>template master</strong></li>
              <li>• Il ne sera <strong>jamais modifié</strong> directement</li>
              <li>• Chaque proposition créera une <strong>copie</strong> de ce fichier</li>
              <li>
                • Pour Excel : Mappez les cellules sur <strong>une ou plusieurs feuilles</strong>
              </li>
              <li>
                • Pour Word : Uploadez une première version pour aperçu, puis ajoutez les variables et ré-uploadez la version finale
              </li>
              
            </ul>
          </div>

          <div className="flex justify-between pt-6 border-t border-gray-200">
            <button
              onClick={onPrev}
              className="px-6 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
            >
              Précédent
            </button>
            {onSave && hasSavedData && !isReplacingFile && (
              <button
                onClick={onSave}
                className="px-6 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
              >
                Sauvegarder
              </button>
            )}
          </div>
        </>
      )}

      {/* Étape 2 : Parsing Excel en cours */}
      {step === 'parse-excel' && (
        <div className="flex items-center justify-center py-12">
          <div className="text-center">
            <Loader2 className="mx-auto h-12 w-12 text-blue-600 animate-spin mb-4" />
            <p className="text-gray-600">Analyse du fichier Excel...</p>
            <p className="text-sm text-gray-500 mt-2">Extraction des feuilles et cellules</p>
          </div>
        </div>
      )}

      {/* Étape 2 : Parsing Word en cours */}
      {step === 'parse-word' && (
        <div className="flex items-center justify-center py-12">
          <div className="text-center">
            <Loader2 className="mx-auto h-12 w-12 text-blue-600 animate-spin mb-4" />
            <p className="text-gray-600">Analyse du fichier Word...</p>
            <p className="text-sm text-gray-500 mt-2">Génération d&apos;un aperçu</p>
          </div>
        </div>
      )}

      {/* Étape 3 : Preview Word + guide AMÉLIORÉ */}
      {step === 'preview-word' && (
        <div className="space-y-6">
          {/* En-tête du fichier */}
          <div className="border border-gray-200 rounded-lg p-4 bg-gray-50">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <FileText className="w-8 h-8 text-blue-600" />
                <div>
                  <p className="font-medium text-gray-900">{fileName || 'Template Word'}</p>
                  <p className="text-sm text-gray-500">Document Word (.docx)</p>
                </div>
              </div>
              <button
                onClick={handleChangeFile}
                className="text-sm text-gray-500 hover:text-red-600 flex items-center gap-1"
              >
                <X className="w-4 h-4" />
                Changer
              </button>
            </div>
          </div>

          {validationResults && (
            <div className="space-y-4">
              {validationResults.errors.length > 0 && (
                <div className="bg-red-50 border-2 border-red-300 rounded-xl p-6">
                  <h3 className="font-bold text-red-900 mb-3 flex items-center gap-2 text-lg">
                    <span className="text-2xl">⚠️</span>
                    Problèmes détectés
                  </h3>
                  <div className="space-y-2">
                    {validationResults.errors.map((error, idx) => (
                      <div key={idx} className="bg-white border border-red-200 rounded-lg p-3">
                        <p className="font-medium text-red-900">{error.message}</p>
                        {error.details && <p className="text-sm text-red-700 mt-1">{error.details}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {validationResults.tables.some((t) => t.found || t.errors.length > 0) && (
                <div className="bg-white border-2 border-gray-200 rounded-xl p-6">
                  <h3 className="font-bold text-gray-900 mb-4 flex items-center gap-2 text-lg">
                    <span className="text-2xl">📊</span>
                    Vérification des tableaux
                  </h3>
                  <div className="space-y-4">
                    {validationResults.tables
                      .filter((t) => t.found || t.errors.length > 0)
                      .map((table, idx) => {
                        const hasErrors = table.errors.some((e) => e.type === 'error');
                        const hasWarnings = table.errors.some((e) => e.type === 'warning');
                        const isValid = table.found && !hasErrors && table.missingFields.length === 0;

                        return (
                          <div
                            key={idx}
                            className={`border-2 rounded-lg p-4 ${
                              hasErrors
                                ? 'border-red-300 bg-red-50'
                                : hasWarnings
                                  ? 'border-yellow-300 bg-yellow-50'
                                  : isValid
                                    ? 'border-green-300 bg-green-50'
                                    : 'border-gray-300 bg-gray-50'
                            }`}
                          >
                            <div className="flex items-start justify-between mb-3">
                              <div>
                                <h4 className="font-bold text-gray-900 flex items-center gap-2">
                                  {isValid ? '✅' : hasErrors ? '❌' : hasWarnings ? '⚠️' : '⏸️'}
                                  {table.arrayLabel}
                                </h4>
                                <p className="text-xs text-gray-500 font-mono">{table.arrayId}</p>
                              </div>
                              {isValid && (
                                <span className="text-sm text-green-700 font-medium bg-green-100 px-3 py-1 rounded-full">
                                  Valide
                                </span>
                              )}
                            </div>

                            {table.found && (
                              <div className="mb-3 grid grid-cols-2 gap-2 text-sm">
                                <div className="flex items-center gap-2">
                                  <span className={table.hasStartTag ? 'text-green-600' : 'text-red-600'}>
                                    {table.hasStartTag ? '✓' : '✗'}
                                  </span>
                                  <span className="text-gray-700">Balise d&apos;ouverture</span>
                                </div>
                                <div className="flex items-center gap-2">
                                  <span className={table.hasEndTag ? 'text-green-600' : 'text-red-600'}>
                                    {table.hasEndTag ? '✓' : '✗'}
                                  </span>
                                  <span className="text-gray-700">Balise de fermeture</span>
                                </div>
                              </div>
                            )}

                            {table.foundFields.length > 0 && (
                              <div className="mb-2">
                                <p className="text-sm font-semibold text-gray-700 mb-1">
                                  Champs détectés ({table.foundFields.length}) :
                                </p>
                                <div className="flex flex-wrap gap-1">
                                  {table.foundFields.map((field) => (
                                    <span
                                      key={field}
                                      className="text-xs bg-green-100 text-green-800 px-2 py-1 rounded font-mono"
                                    >
                                      {field}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}

                            {table.missingFields.length > 0 && (
                              <div className="mb-2">
                                <p className="text-sm font-semibold text-yellow-700 mb-1">
                                  Champs manquants ({table.missingFields.length}) :
                                </p>
                                <div className="flex flex-wrap gap-1">
                                  {table.missingFields.map((field) => (
                                    <span
                                      key={field}
                                      className="text-xs bg-yellow-100 text-yellow-800 px-2 py-1 rounded font-mono"
                                    >
                                      {field}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}

                            {table.extraFields.length > 0 && (
                              <div className="mb-2">
                                <p className="text-sm font-semibold text-orange-700 mb-1">
                                  Variables non configurées ({table.extraFields.length}) :
                                </p>
                                <div className="flex flex-wrap gap-1">
                                  {table.extraFields.map((field) => (
                                    <span
                                      key={field}
                                      className="text-xs bg-orange-100 text-orange-800 px-2 py-1 rounded font-mono"
                                    >
                                      {field}
                                    </span>
                                  ))}
                                </div>
                                <p className="text-xs text-orange-600 mt-1">
                                  Ces variables ne seront pas remplies automatiquement
                                </p>
                              </div>
                            )}

                            {table.errors.length > 0 && (
                              <div className="space-y-2 mt-3">
                                {table.errors.map((error, errIdx) => (
                                  <div
                                    key={errIdx}
                                    className={`text-sm p-2 rounded ${
                                      error.type === 'error'
                                        ? 'bg-red-100 text-red-800'
                                        : 'bg-yellow-100 text-yellow-800'
                                    }`}
                                  >
                                    <p className="font-medium">{error.message}</p>
                                    {error.details && <p className="text-xs mt-1">{error.details}</p>}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}

              <div className="bg-white border border-gray-200 rounded-xl p-6">
                <h3 className="font-bold text-gray-900 mb-4 flex items-center gap-2 text-lg">
                  <span className="text-2xl">📝</span>
                  Champs simples détectés
                </h3>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-sm font-semibold text-green-700 mb-2">
                      Trouvés ({validationResults.simpleFields.found.length})
                    </p>
                    {validationResults.simpleFields.found.length > 0 ? (
                      <div className="space-y-1">
                        {validationResults.simpleFields.found.slice(0, 5).map((field) => (
                          <div key={field} className="text-xs text-gray-600 flex items-center gap-1">
                            <span className="text-green-600">✓</span>
                            <span className="font-mono">&#123;&#123;{field}&#125;&#125;</span>
                          </div>
                        ))}
                        {validationResults.simpleFields.found.length > 5 && (
                          <p className="text-xs text-gray-500 italic">
                            ... et {validationResults.simpleFields.found.length - 5} autre(s)
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-gray-500 italic">Aucun champ simple trouvé</p>
                    )}
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-gray-600 mb-2">
                      Non utilisés ({validationResults.simpleFields.missing.length})
                    </p>
                    {validationResults.simpleFields.missing.length > 0 ? (
                      <div className="space-y-1">
                        {validationResults.simpleFields.missing.slice(0, 5).map((field) => (
                          <div key={field} className="text-xs text-gray-500 flex items-center gap-1">
                            <span className="text-gray-400">○</span>
                            <span className="font-mono">&#123;&#123;{field}&#125;&#125;</span>
                          </div>
                        ))}
                        {validationResults.simpleFields.missing.length > 5 && (
                          <p className="text-xs text-gray-400 italic">
                            ... et {validationResults.simpleFields.missing.length - 5} autre(s)
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-green-600 italic">Tous les champs sont utilisés !</p>
                    )}
                  </div>
                </div>
              </div>

              <button
                onClick={() => setValidationResults(null)}
                className="w-full py-2 text-sm text-gray-600 hover:text-gray-900 border border-gray-300 rounded-lg hover:bg-gray-50"
              >
                Masquer la validation
              </button>
            </div>
          )}

          {/* NOUVELLE SECTION : Explication métaphorique */}
          <div className="bg-gradient-to-r from-blue-50 to-indigo-50 border-2 border-blue-200 rounded-xl p-6">
            <div className="flex items-start gap-4">
              <div className="bg-blue-600 text-white rounded-full w-12 h-12 flex items-center justify-center text-2xl font-bold flex-shrink-0">
                💡
              </div>
              <div>
                <h3 className="text-xl font-bold text-gray-900 mb-3">
                  Comment ça marche ?
                </h3>
                <p className="text-gray-700 text-base leading-relaxed mb-3">
                  Imaginez votre document Word comme un formulaire papier avec des cases vides.
                  Au lieu d&apos;écrire &quot;Client : <span className="border-b-2 border-dashed border-gray-400 px-8"></span>&quot;, vous allez mettre &quot;Client : <span className="bg-yellow-200 px-2 py-0.5 rounded font-mono text-sm">&#123;&#123;nom_client&#125;&#125;</span>&quot;.
                </p>
                <p className="text-gray-700 text-base leading-relaxed">
                  Quand vous créerez une proposition, le système remplacera automatiquement
                  <span className="bg-yellow-200 px-2 py-0.5 rounded font-mono text-sm mx-1">&#123;&#123;nom_client&#125;&#125;</span> par le vrai nom du client !
                </p>
              </div>
            </div>
          </div>

          {/* NOUVELLE SECTION : Instructions en 3 étapes visuelles */}
          <div className="bg-white border-2 border-gray-200 rounded-xl p-6">
            <h3 className="text-lg font-bold text-gray-900 mb-6 text-center">
              3 étapes simples
            </h3>

            <div className="space-y-6">
              {/* Étape 1 */}
              <div className="flex gap-4">
                <div className="bg-blue-600 text-white rounded-full w-10 h-10 flex items-center justify-center text-lg font-bold flex-shrink-0">
                  1
                </div>
                <div className="flex-1">
                  <h4 className="font-bold text-gray-900 mb-2">Cliquez sur &quot;Copier&quot; à côté d&apos;un champ</h4>
                  <div className="bg-gray-50 border border-gray-200 rounded-lg p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-sm bg-white px-3 py-2 rounded border border-gray-300">&#123;&#123;nom_client&#125;&#125;</span>
                      <button className="bg-blue-600 text-white px-4 py-2 rounded text-sm font-medium flex items-center gap-2 hover:bg-blue-700">
                        📋 Copier
                      </button>
                    </div>
                  </div>
                  <p className="text-sm text-green-700 mt-2 font-medium flex items-center gap-1">
                    <Check className="w-4 h-4" />
                    Le code est maintenant copié dans votre presse-papier
                  </p>
                </div>
              </div>

              {/* Étape 2 */}
              <div className="flex gap-4">
                <div className="bg-blue-600 text-white rounded-full w-10 h-10 flex items-center justify-center text-lg font-bold flex-shrink-0">
                  2
                </div>
                <div className="flex-1">
                  <h4 className="font-bold text-gray-900 mb-2">Ouvrez votre Word et cliquez où vous voulez la donnée</h4>
                  <div className="bg-gradient-to-r from-gray-50 to-gray-100 border-2 border-dashed border-gray-300 rounded-lg p-4">
                    <p className="text-gray-700 text-base">
                      Client : <span className="inline-block w-32 h-6 bg-yellow-200 animate-pulse rounded"></span>
                    </p>
                    <p className="text-xs text-gray-500 mt-3 italic flex items-center gap-1">
                      <span className="text-xl">👆</span>
                      Cliquez juste après &quot;Client : &quot; dans votre document
                    </p>
                  </div>
                </div>
              </div>

              {/* Étape 3 */}
              <div className="flex gap-4">
                <div className="bg-blue-600 text-white rounded-full w-10 h-10 flex items-center justify-center text-lg font-bold flex-shrink-0">
                  3
                </div>
                <div className="flex-1">
                  <h4 className="font-bold text-gray-900 mb-2">Faites Ctrl+V (ou Cmd+V sur Mac)</h4>
                  <div className="bg-green-50 border-2 border-green-300 rounded-lg p-4">
                    <p className="text-gray-900 text-base">
                      Client : <span className="font-mono bg-green-200 px-3 py-1 rounded">&#123;&#123;nom_client&#125;&#125;</span>
                    </p>
                    <p className="text-sm text-green-700 mt-3 font-medium flex items-center gap-1">
                      <span className="text-xl">✨</span>
                      Parfait ! Quand vous ferez une proposition, ça deviendra : &quot;Client : Société ABC&quot;
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* NOUVELLE SECTION : Exemple concret du secteur télécom */}
          <div className="bg-amber-50 border-2 border-amber-300 rounded-xl p-6">
            <h3 className="font-bold text-amber-900 mb-4 flex items-center gap-2">
              <span className="text-2xl">📱</span>
              Exemple réel : Proposition mobile
            </h3>

            <div className="grid md:grid-cols-2 gap-4">
              <div>
                <p className="text-sm font-semibold text-gray-700 mb-2 flex items-center gap-1">
                  <X className="w-4 h-4 text-red-600" />
                  AVANT (statique)
                </p>
                <div className="bg-white border border-gray-300 rounded-lg p-4 text-sm">
                  <p className="mb-2"><strong>Fournisseur actuel :</strong> Orange</p>
                  <p className="mb-2"><strong>Forfait mobile :</strong> 50 GB à 29,99€</p>
                  <p><strong>Nombre de lignes :</strong> 12</p>
                </div>
                <p className="text-xs text-red-600 mt-2 flex items-center gap-1">
                  <span>⚠️</span>
                  Il faut tout réécrire manuellement à chaque fois !
                </p>
              </div>

              <div>
                <p className="text-sm font-semibold text-gray-700 mb-2 flex items-center gap-1">
                  <Check className="w-4 h-4 text-green-600" />
                  APRÈS (automatique)
                </p>
                <div className="bg-white border border-green-300 rounded-lg p-4 text-sm">
                  <p className="mb-2"><strong>Fournisseur actuel :</strong> <span className="font-mono bg-green-100 px-2 py-0.5 rounded text-xs">&#123;&#123;fournisseur&#125;&#125;</span></p>
                  <p className="mb-2"><strong>Forfait mobile :</strong> <span className="font-mono bg-green-100 px-2 py-0.5 rounded text-xs">&#123;&#123;forfait_actuel&#125;&#125;</span></p>
                  <p><strong>Nombre de lignes :</strong> <span className="font-mono bg-green-100 px-2 py-0.5 rounded text-xs">&#123;&#123;nb_lignes&#125;&#125;</span></p>
                </div>
                <p className="text-xs text-green-600 mt-2 flex items-center gap-1">
                  <span>✨</span>
                  Rempli automatiquement pour chaque client !
                </p>
              </div>
            </div>
          </div>

          {/* Section champs simples avec meilleur exemple */}
          <div id="variable-list-panel" className="bg-white border border-gray-200 rounded-xl p-6">
            <h4 className="font-semibold text-gray-900 mb-4 text-lg flex items-center gap-2">
              <span className="text-2xl">📝</span>
              Champs simples (informations uniques)
            </h4>

            {/* Exemple avant/après amélioré */}
            <div className="mb-4 bg-gray-50 border border-gray-200 rounded-lg p-4">
              <p className="text-sm font-semibold text-gray-900 mb-3">Exemples concrets :</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="border-2 border-gray-200 rounded-lg p-3 bg-white">
                  <p className="text-xs text-gray-500 mb-1">Dans Word (avant)</p>
                  <p className="text-sm text-gray-900 mb-3">Fournisseur :</p>
                  <p className="text-xs text-gray-500 mb-1">Dans Word (après)</p>
                  <p className="text-sm text-green-900 font-mono bg-green-50 p-2 rounded break-words">
                    Fournisseur : &#123;&#123;fournisseur&#125;&#125;
                  </p>
                </div>
                <div className="border-2 border-gray-200 rounded-lg p-3 bg-white">
                  <p className="text-xs text-gray-500 mb-1">Dans Word (avant)</p>
                  <p className="text-sm text-gray-900 mb-3">Nom du client :</p>
                  <p className="text-xs text-gray-500 mb-1">Dans Word (après)</p>
                  <p className="text-sm text-green-900 font-mono bg-green-50 p-2 rounded break-words">
                    Nom : &#123;&#123;client.nom&#125;&#125;
                  </p>
                </div>
              </div>
            </div>

            {/* Liste des champs */}
            <div id="btn-copy-variable" className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {Array.from(new Set([...champsSimples, 'sa_operateur_telephonique', 'client.siren'])).map((field) => {
                const token = `{{${field}}}`;
                const copied = copiedKeys[token] !== undefined;
                const help = getVariableHelp(field);

                return (
                  <div
                    key={field}
                    className={`group relative flex items-center justify-between border rounded-lg px-3 py-2 transition-all ${
                      copied ? 'border-green-300 bg-green-50 shadow-sm' : 'border-gray-200 hover:border-blue-300'
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="text-sm font-mono text-gray-900 break-all">{token}</span>
                      <span className="ml-2 text-xs text-gray-400">ⓘ</span>
                    </div>
                    <div className="pointer-events-none absolute left-3 top-full z-30 mt-2 hidden w-80 rounded-xl border border-gray-200 bg-white p-4 text-sm shadow-xl group-hover:block">
                      <p className="font-bold text-gray-900">{help.label}</p>
                      <p className="mt-1 text-gray-600">{help.description}</p>
                      <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-gray-400">Exemple</p>
                      <p className="mt-1 rounded bg-blue-50 px-2 py-1 font-mono text-blue-800">{help.example}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyAndMark(token, token)}
                      className={`text-sm px-3 py-1 border rounded transition-all ${
                        copied
                          ? 'border-green-300 bg-white text-green-700 font-medium'
                          : 'border-gray-300 hover:bg-gray-50 hover:border-blue-400'
                      }`}
                    >
                      {copied ? (
                        <span className="inline-flex items-center gap-1">
                          <Check className="w-4 h-4" />
                          Copié !
                        </span>
                      ) : (
                        '📋 Copier'
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* NOUVELLE SECTION TABLEAUX améliorée */}
          {arrayFields.length > 0 && (
            <div className="bg-purple-50 border-2 border-purple-300 rounded-xl p-6">
              <h3 className="font-bold text-purple-900 mb-4 flex items-center gap-2 text-lg">
                <span className="text-2xl">📊</span>
                Les tableaux (ex: liste de lignes mobiles)
              </h3>

              <div className="bg-white rounded-lg p-4 mb-4">
                <p className="text-sm text-gray-600 leading-relaxed mb-4">
                  Dans Word, créez votre tableau avec une ligne de données (les en-têtes au-dessus). Puis cliquez sur <strong className="text-purple-700">&quot;Copier pour Word&quot;</strong> ci-dessous et collez dans la <strong>1ère cellule</strong> de votre ligne — le système remplira automatiquement une ligne par entrée.
                </p>

                {/* Visuel avant/après */}
                <div className="grid md:grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs font-semibold text-gray-600 mb-2">Votre tableau Word</p>
                    <div className="border-2 border-gray-300 rounded-lg overflow-hidden text-xs">
                      <table className="w-full">
                        <thead className="bg-gray-100">
                          <tr>
                            <th className="border border-gray-300 p-2 text-left">N°</th>
                            <th className="border border-gray-300 p-2 text-left">Utilisateur</th>
                            <th className="border border-gray-300 p-2 text-left">Forfait</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr className="bg-yellow-50">
                            <td className="border border-gray-300 p-2">
                              <span className="bg-yellow-200 px-2 py-1 rounded font-mono text-[10px]">&#123;&#123;numero&#125;&#125;</span>
                            </td>
                            <td className="border border-gray-300 p-2">
                              <span className="bg-yellow-200 px-2 py-1 rounded font-mono text-[10px]">&#123;&#123;utilisateur&#125;&#125;</span>
                            </td>
                            <td className="border border-gray-300 p-2">
                              <span className="bg-yellow-200 px-2 py-1 rounded font-mono text-[10px]">&#123;&#123;forfait&#125;&#125;</span>
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    <p className="text-xs text-yellow-700 mt-2">↑ Une seule ligne avec les variables</p>
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-gray-600 mb-2">Résultat final (automatique)</p>
                    <div className="border-2 border-green-300 rounded-lg overflow-hidden text-xs">
                      <table className="w-full">
                        <thead className="bg-gray-100">
                          <tr>
                            <th className="border border-gray-300 p-2 text-left">N°</th>
                            <th className="border border-gray-300 p-2 text-left">Utilisateur</th>
                            <th className="border border-gray-300 p-2 text-left">Forfait</th>
                          </tr>
                        </thead>
                        <tbody className="bg-green-50">
                          <tr>
                            <td className="border border-gray-300 p-2">0612...</td>
                            <td className="border border-gray-300 p-2">Jean D.</td>
                            <td className="border border-gray-300 p-2">50GB</td>
                          </tr>
                          <tr>
                            <td className="border border-gray-300 p-2">0623...</td>
                            <td className="border border-gray-300 p-2">Marie L.</td>
                            <td className="border border-gray-300 p-2">100GB</td>
                          </tr>
                          <tr>
                            <td className="border border-gray-300 p-2">0634...</td>
                            <td className="border border-gray-300 p-2">Paul M.</td>
                            <td className="border border-gray-300 p-2">20GB</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    <p className="text-xs text-green-700 mt-2 flex items-center gap-1">
                      <span>✨</span>
                      Une ligne créée automatiquement pour chaque mobile !
                    </p>
                  </div>
                </div>
              </div>

              {/* Liste des tableaux */}
              <div className="space-y-4">
                {arrayFields.map((arr) => {
                  const startTag = `{{#${arr.id}}}`;
                  const endTag = `{{/${arr.id}}}`;
                  const startCopied = copiedKeys[startTag] !== undefined;
                  const endCopied = copiedKeys[endTag] !== undefined;
                  const rowKey = `row:${arr.id}`;
                  const rowCopied = copiedKeys[rowKey] !== undefined;
                  const rowFieldIds = arr.rowFields.map((rf) => rf.id);

                  const tableValidation = validationResults?.tables.find((t) => t.arrayId === arr.id);
                  const isAlreadyValid = tableValidation?.found && !tableValidation?.errors.some((e) => e.type === 'error') && (tableValidation?.missingFields.length ?? 0) === 0;
                  const hasTableErrors = tableValidation?.errors.some((e) => e.type === 'error');
                  const isAdvancedOpen = collapsedAdvanced[arr.id] === true;

                  return (
                    <div key={arr.id} className="border-2 border-purple-200 rounded-lg p-4 bg-white">
                      {/* Header */}
                      <div className="flex items-center justify-between gap-3 mb-2">
                        <p className="font-bold text-gray-900 text-base">{arr.label || arr.id}</p>
                        {isAlreadyValid ? (
                          <span className="text-sm text-green-700 font-semibold bg-green-100 border border-green-300 px-3 py-1.5 rounded-lg flex items-center gap-1.5">
                            <Check className="w-4 h-4" />
                            Déjà configuré
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={rowFieldIds.length === 0}
                            onClick={() => handleCopyTableRow(arr.id, rowFieldIds)}
                            className={`text-sm px-4 py-2 border-2 rounded-lg font-semibold transition-all ${
                              rowCopied
                                ? 'border-green-300 bg-green-50 text-green-700'
                                : rowFieldIds.length === 0
                                  ? 'border-gray-200 text-gray-400 cursor-not-allowed'
                                  : hasTableErrors
                                    ? 'border-orange-300 bg-orange-50 hover:bg-orange-100 text-orange-700'
                                    : 'border-purple-400 bg-purple-600 hover:bg-purple-700 text-white'
                            }`}
                          >
                            {rowCopied ? (
                              <span className="inline-flex items-center gap-1.5">
                                <Check className="w-4 h-4" />
                                Copié !
                              </span>
                            ) : hasTableErrors ? (
                              '🔄 Corriger'
                            ) : (
                              '📋 Copier pour Word'
                            )}
                          </button>
                        )}
                      </div>

                      {/* Instruction contextuelle */}
                      {!isAlreadyValid && rowFieldIds.length > 0 && !rowCopied && (
                        <p className="text-xs text-gray-500 mb-3">
                          Collez dans la <strong>première cellule de données</strong> de votre tableau Word (Ctrl+V)
                        </p>
                      )}
                      {rowCopied && (
                        <p className="text-xs text-green-600 font-medium mb-3 flex items-center gap-1">
                          <Check className="w-3.5 h-3.5" />
                          Collez maintenant dans la 1ère cellule de votre tableau Word (Ctrl+V)
                        </p>
                      )}

                      {/* Accordéon options avancées */}
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedAdvanced((prev) => ({ ...prev, [arr.id]: !prev[arr.id] }))
                        }
                        className="text-xs text-gray-400 hover:text-gray-600 flex items-center gap-1 transition-colors"
                      >
                        {isAdvancedOpen ? '▴' : '▾'} Options avancées
                      </button>

                      {isAdvancedOpen && (
                        <div className="mt-3 pt-3 border-t border-gray-100 space-y-3">
                          {arr.rowFields.length > 0 && (
                            <div>
                              <p className="text-xs font-semibold text-gray-600 mb-2">Champs individuels :</p>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                {arr.rowFields.map((rf) => {
                                  const rfTag = `{{${rf.id}}}`;
                                  const rfCopied = copiedKeys[rfTag] !== undefined;
                                  const rfHelp = getVariableHelp(rf.id);
                                  return (
                                    <div
                                      key={rf.id}
                                      className={`group relative flex items-center justify-between border rounded px-3 py-2 ${
                                        rfCopied ? 'border-green-300 bg-green-50' : 'border-gray-200'
                                      }`}
                                    >
                                      <div className="min-w-0">
                                        <span className="text-xs font-mono text-gray-900 break-all">{rfTag}</span>
                                        <span className="ml-1 text-[10px] text-gray-400">ⓘ</span>
                                      </div>
                                      <div className="pointer-events-none absolute left-3 top-full z-30 mt-2 hidden w-72 rounded-xl border border-gray-200 bg-white p-3 text-xs shadow-xl group-hover:block">
                                        <p className="font-bold text-gray-900">{rfHelp.label}</p>
                                        <p className="mt-1 text-gray-600">{rfHelp.description}</p>
                                        <p className="mt-2 font-semibold uppercase tracking-wide text-gray-400">Exemple</p>
                                        <p className="mt-1 rounded bg-purple-50 px-2 py-1 font-mono text-purple-800">{rfHelp.example}</p>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => copyAndMark(rfTag, rfTag)}
                                        className={`text-xs px-2 py-1 border rounded ${
                                          rfCopied ? 'border-green-300 bg-white text-green-700' : 'border-gray-300 hover:bg-gray-50'
                                        }`}
                                      >
                                        {rfCopied ? (
                                          <span className="inline-flex items-center gap-1">
                                            <Check className="w-3 h-3" />
                                            Copié
                                          </span>
                                        ) : (
                                          'Copier'
                                        )}
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          <div>
                            <p className="text-xs font-semibold text-gray-600 mb-2">Balises séparées :</p>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => copyAndMark(startTag, startTag)}
                                className={`text-xs px-2 py-1 border rounded ${
                                  startCopied ? 'border-green-300 bg-green-50 text-green-700' : 'border-gray-300 hover:bg-gray-50 text-gray-600'
                                }`}
                              >
                                {startCopied ? '✓ Début copié' : "Balise d'ouverture"}
                              </button>
                              <button
                                type="button"
                                onClick={() => copyAndMark(endTag, endTag)}
                                className={`text-xs px-2 py-1 border rounded ${
                                  endCopied ? 'border-green-300 bg-green-50 text-green-700' : 'border-gray-300 hover:bg-gray-50 text-gray-600'
                                }`}
                              >
                                {endCopied ? '✓ Fin copiée' : 'Balise de fermeture'}
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Section Variables Entreprise / Commercial - infos du profil (Paramètres > Profil),
              volontairement séparées des variables SA (client) et SP (situation proposée). */}
          {effectiveFileType === 'word' && (
            <div className="mt-6 border-t border-gray-200 pt-6">
              <h3 className="font-semibold text-gray-900 mb-4 flex items-center gap-2">
                Variables Entreprise / Commercial
                <span className="text-xs bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded">Profil de votre société</span>
              </h3>
              <p className="text-xs text-gray-500 mb-3">
                Issues de Paramètres → Profil. Distinctes des variables du client (SA) et de la situation proposée (SP).
              </p>
              <div className="grid grid-cols-1 gap-1">
                {ENTREPRISE_VARS.map(({ key, label }) => (
                  <div key={key} className="flex items-center justify-between py-1 px-2 rounded hover:bg-gray-50">
                    <div className="min-w-0">
                      <code className="text-xs text-emerald-700 font-mono break-all">{key.endsWith('_image_url') ? `{{%${key}}}` : `{{${key}}}`}</code>
                      <span className="text-xs text-gray-500 ml-2">{label}</span>
                    </div>
                    <button
                      onClick={() => navigator.clipboard.writeText(key.endsWith('_image_url') ? `{{%${key}}}` : `{{${key}}}`)}
                      className="text-xs text-gray-400 hover:text-gray-700 px-2 py-0.5 border rounded"
                    >Copier</button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Section Variables SP - balises {{}} à copier dans le document Word.
              (Pour Excel, ces mêmes variables se mappent sur des cellules.) */}
          {effectiveFileType === 'word' && (
            <div className="mt-6 border-t border-gray-200 pt-6">
              <h3 className="font-semibold text-gray-900 mb-4 flex items-center gap-2">
                Variables Situation Proposée (SP)
                <span className="text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded">Balises à copier dans Word</span>
              </h3>

              <div className="space-y-2 mb-6">
                <p className="text-sm text-gray-600 font-medium">Variables simples</p>
                <div className="grid grid-cols-1 gap-1">
                  {SP_SIMPLE_VARS.map(({ key, label }) => {
                    const help = {
                      label,
                      description: 'Variable remplie automatiquement avec les informations de la situation proposée générée par le système.',
                      example: label.includes('€') ? label.replace(/^.*ex:\s*/i, '').replace(/[()"]/g, '') : getVariableHelp(key).example,
                    };
                    return (
                      <div key={key} className="group relative flex items-center justify-between py-1 px-2 rounded hover:bg-gray-50">
                        <div className="min-w-0">
                          <code className="text-xs text-blue-700 font-mono break-all">{`{{${key}}}`}</code>
                          <span className="text-xs text-gray-500 ml-2">{label}</span>
                          <span className="ml-2 text-[10px] text-gray-400">ⓘ</span>
                        </div>
                        <div className="pointer-events-none absolute left-2 top-full z-30 mt-2 hidden w-80 rounded-xl border border-gray-200 bg-white p-3 text-xs shadow-xl group-hover:block">
                          <p className="font-bold text-gray-900">{help.label}</p>
                          <p className="mt-1 text-gray-600">{help.description}</p>
                          <p className="mt-2 font-semibold uppercase tracking-wide text-gray-400">Exemple</p>
                          <p className="mt-1 rounded bg-blue-50 px-2 py-1 font-mono text-blue-800">{help.example}</p>
                        </div>
                        <button
                          onClick={() => navigator.clipboard.writeText(`{{${key}}}`)}
                          className="text-xs text-gray-400 hover:text-gray-700 px-2 py-0.5 border rounded"
                        >Copier</button>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-4">
                <p className="text-sm text-gray-600 font-medium">Tableaux dynamiques</p>
                {spTableBlocks(secteur).map((block) => (
                  <div key={block.arrayId} className="border border-gray-200 rounded-lg p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-medium text-gray-800">{block.label}</p>
                      <button
                        onClick={() => navigator.clipboard.writeText(block.fullBlock)}
                        className="text-xs text-blue-600 hover:text-blue-800 px-2 py-0.5 border border-blue-200 rounded"
                      >Copier le bloc complet</button>
                    </div>
                    <pre className="text-xs text-gray-600 bg-gray-50 rounded p-2 overflow-x-auto">{block.fullBlock}</pre>
                    {'hint' in block && block.hint && (
                      <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                        {block.hint}
                      </p>
                    )}
                  </div>
                ))}
              </div>

              {/* Variables SP custom */}
              {templateData?.id && !subTemplateId && (
                <SpCustomVariablesEditor
                  templateId={templateData.id}
                  fileConfig={(templateData.file_config ?? {}) as Record<string, unknown>}
                  onSaved={(updatedConfig) => updateTemplateData({ file_config: updatedConfig })}
                />
              )}

              {/* Clauses conditionnelles */}
              {templateData?.id && !subTemplateId && (
                <SpClausesManager
                  adminOrgId={organizationId}
                  templateId={templateData.id}
                  fileConfig={(templateData.file_config ?? {}) as Record<string, unknown>}
                  onSaved={(updatedConfig) => updateTemplateData({ file_config: updatedConfig })}
                />
              )}
            </div>
          )}

          {/* Aperçu Word */}
          <div id="word-preview-panel" className="bg-white border border-gray-200 rounded-xl p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h4 className="font-semibold text-gray-900 text-lg flex items-center gap-2">
                <span className="text-2xl">👁️</span>
                Aperçu de votre document
              </h4>
              {hasWordPreviewSource && (
                <div className="inline-flex rounded-lg border border-gray-200 bg-gray-50 p-1">
                  <button
                    type="button"
                    onClick={() => handleSelectPreviewMode('raw')}
                    className={`px-3 py-1.5 text-sm rounded-md transition-colors ${
                      previewMode === 'raw'
                        ? 'bg-white text-gray-900 shadow-sm font-medium'
                        : 'text-gray-500 hover:text-gray-700'
                    }`}
                  >
                    Variables brutes
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectPreviewMode('filled')}
                    disabled={isLoadingFilledPreview}
                    className={`px-3 py-1.5 text-sm rounded-md transition-colors inline-flex items-center gap-1.5 ${
                      previewMode === 'filled'
                        ? 'bg-white text-gray-900 shadow-sm font-medium'
                        : 'text-gray-500 hover:text-gray-700'
                    } ${isLoadingFilledPreview ? 'opacity-60 cursor-wait' : ''}`}
                  >
                    {isLoadingFilledPreview && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Valeurs de la dernière proposition
                  </button>
                </div>
              )}
            </div>
            {filledPreviewError && (
              <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2">
                <p className="text-sm text-red-700">{filledPreviewError}</p>
              </div>
            )}
            {noPropositionData && (
              <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                <p className="text-sm text-amber-800">
                  Aucune proposition générée pour ce template : l&apos;aperçu affiche les variables brutes.
                </p>
              </div>
            )}
            {hasWordPreviewSource ? (
              <div className="border-2 border-gray-200 rounded-lg overflow-auto shadow-sm bg-white" style={{ minHeight: 420, maxHeight: 600 }}>
                {(isRenderingDocx || isLoadingFilledPreview) && (
                  <div className="flex items-center justify-center py-12">
                    <Loader2 className="h-8 w-8 text-blue-600 animate-spin mr-3" />
                    <span className="text-gray-600">Génération de l&apos;aperçu...</span>
                  </div>
                )}
                {docxRenderError && !isRenderingDocx && !isLoadingFilledPreview && (
                  <div className="p-8 text-center">
                    <p className="text-sm text-red-500">{docxRenderError}</p>
                  </div>
                )}
                <div ref={docxPreviewRef} className={(isRenderingDocx || isLoadingFilledPreview) ? 'hidden' : 'p-4'} />
              </div>
            ) : (
              <div className="border-2 border-dashed border-gray-300 rounded-lg p-8 text-center">
                <p className="text-sm text-gray-500">Aucun aperçu disponible. Uploadez un fichier Word pour voir l&apos;aperçu.</p>
              </div>
            )}
          </div>

          {/* Upload nouvelle version */}
          <div className="border-2 border-dashed border-blue-300 rounded-xl p-8 bg-blue-50">
            <div className="text-center">
              <div className="mb-4">
                <label
                  htmlFor="word-final-upload"
                  className="cursor-pointer inline-flex items-center gap-2 px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors shadow-md"
                >
                  <Upload className="w-5 h-5" />
                  Uploader une nouvelle version (.docx)
                </label>
                <input
                  id="word-final-upload"
                  type="file"
                  className="hidden"
                  accept=".docx"
                  onChange={handleWordFinalFileChange}
                />
              </div>
              <p className="text-sm text-blue-700 mb-2">
                <strong>Ajoutez vos variables dans Word, puis ré-uploadez ici</strong>
              </p>
              <p className="text-xs text-blue-600">
                L&apos;aperçu se mettra à jour automatiquement. Ensuite, cliquez sur &quot;Enregistrer et continuer&quot;.
              </p>
            </div>
          </div>

          {/* Boutons de navigation */}
          <div className="flex items-center justify-between pt-6 border-t-2 border-gray-200 gap-3">
            <button
              onClick={onPrev}
              className="px-6 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
            >
              ← Précédent
            </button>

            <div className="flex items-center gap-3">

              <button
                id="btn-validate-template"
                type="button"
                onClick={() => handleSaveWordTemplate(false)}
                disabled={hasCriticalValidationErrors}
                className={`px-8 py-3 rounded-lg transition-colors font-medium shadow-md ${
                  hasCriticalValidationErrors
                    ? 'bg-gray-300 text-gray-600 cursor-not-allowed'
                    : 'bg-green-600 text-white hover:bg-green-700'
                }`}
              >
                ✅ Enregistrer et continuer
              </button>
            </div>
          </div>
          {hasCriticalValidationErrors && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-3">
              <p className="text-sm text-red-800 font-medium">
                Vous ne pouvez pas continuer : corrigez d&apos;abord les erreurs critiques, puis ré-uploadez le .docx.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Étape 3 : Mapping multi-feuilles */}
      {step === 'map-sheets' && (
        <>
          {/* Aperçu du fichier Excel (template brut / valeurs de la dernière proposition) */}
          {(file || templateData.file_url) && (
            <div className="mb-6 bg-white border border-gray-200 rounded-xl p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <h4 className="font-semibold text-gray-900 text-lg flex items-center gap-2">
                  <span className="text-2xl">👁️</span>
                  Aperçu du fichier Excel
                </h4>
                <div className="inline-flex rounded-lg border border-gray-200 bg-gray-50 p-1">
                  <button
                    type="button"
                    onClick={() => handleSelectExcelPreviewMode('raw')}
                    className={`px-3 py-1.5 text-sm rounded-md transition-colors ${
                      excelPreviewMode === 'raw'
                        ? 'bg-white text-gray-900 shadow-sm font-medium'
                        : 'text-gray-500 hover:text-gray-700'
                    }`}
                  >
                    Template brut
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectExcelPreviewMode('filled')}
                    disabled={isLoadingExcelFilled}
                    className={`px-3 py-1.5 text-sm rounded-md transition-colors inline-flex items-center gap-1.5 ${
                      excelPreviewMode === 'filled'
                        ? 'bg-white text-gray-900 shadow-sm font-medium'
                        : 'text-gray-500 hover:text-gray-700'
                    } ${isLoadingExcelFilled ? 'opacity-60 cursor-wait' : ''}`}
                  >
                    {isLoadingExcelFilled && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Valeurs de la dernière proposition
                  </button>
                </div>
              </div>
              {excelFilledError && (
                <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2">
                  <p className="text-sm text-red-700">{excelFilledError}</p>
                </div>
              )}
              {excelNoProposition && (
                <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                  <p className="text-sm text-amber-800">
                    Aucune proposition générée pour ce template : l&apos;aperçu affiche le template brut.
                  </p>
                </div>
              )}
              <div className="relative border-2 border-gray-200 rounded-lg overflow-hidden shadow-sm bg-white" style={{ height: 600 }}>
                {/* Le conteneur du viewer doit rester monté et dimensionné : @js-preview/excel
                    mesure sa taille à l'initialisation et gère son propre défilement interne. */}
                <div ref={excelPreviewRef} style={{ height: '100%', width: '100%' }} />
                {(isRenderingExcel || isLoadingExcelFilled) && (
                  <div className="absolute inset-0 flex items-center justify-center bg-white/75">
                    <Loader2 className="h-8 w-8 text-blue-600 animate-spin mr-3" />
                    <span className="text-gray-600">Génération de l&apos;aperçu...</span>
                  </div>
                )}
                {excelRenderError && !isRenderingExcel && !isLoadingExcelFilled && (
                  <div className="absolute inset-0 flex items-center justify-center bg-white p-8 text-center">
                    <p className="text-sm text-red-500">{excelRenderError}</p>
                  </div>
                )}
              </div>
            </div>
          )}

          {excelSheets.length > 0 ? (
            <div id="excel-mapping-panel">
            {excelValidationError && <p role="alert" className="mb-4 whitespace-pre-line rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">{excelValidationError}</p>}
            {isValidatingExcel && <p role="status" className="mb-4 text-sm text-blue-700">Vérification du fichier et du mapping Excel…</p>}
            {retainedExcelMappings && (
              <p role="status" className="mb-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
                Mapping conservé sur le nouveau fichier. {retainedMappingIssues.length > 0
                  ? `${retainedMappingIssues.length} incompatibilité(s) à corriger ci-dessous avant de sauvegarder.`
                  : 'Vérifiez les feuilles et les positions des cellules avant de sauvegarder.'}
              </p>
            )}
            <ExcelTemplateOptions
              config={(templateData.file_config ?? {}) as ExcelConfig}
              fields={Array.from(new Set([...excelMapperFields, ...excelMapperArrayFields.flatMap(a => a.rowFields.map(f => f.id))]))}
              onChange={config => {
                updateTemplateData({ file_config: config as unknown as Record<string, unknown> });
                setExcelFilledBuffer(null);
                setExcelPreviewMode('raw');
              }}
            />
            <ExcelMultiSheetMapper
              sheets={excelSheets}
              fields={excelMapperFields}
              secteur={secteur}
              spFields={spSimpleFieldKeys}
              spArrayIds={spArrayDefs.map((d) => d.id)}
              arrayFields={excelMapperArrayFields}
              initialMappings={savedMappings}
              initialArrayMappings={savedArrayMappings}
              initialComposedMappings={savedComposedMappings}
              onComplete={handleMultiSheetMappingComplete}
              onBack={handleBackFromMapping}
              onArrayMappingsChange={(arrayMappings) => updateExcelState({ arrayMappings })}
              onSave={onSave}
              onMappingsChange={sheetMappings => updateExcelState({ mappings: sheetMappings })}
              onComposedMappingsChange={composedMappings => updateTemplateData({ file_config: { ...templateData.file_config, composedMappings } })}
              preserveFormulas={templateData.file_config?.preserverFormules !== false}
              isSaving={isValidatingExcel}
            />

            {/* Configuration SP (Situation Proposée) — parité avec les templates Word.
                Les variables/tableaux SP sont mappables sur des cellules dans le mapping
                ci-dessus, comme les champs SA. */}
            {templateData?.id && !subTemplateId && (
              <div className="mt-6 space-y-4 border-t border-gray-200 pt-6">
                <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3">
                  <p className="text-sm text-blue-900 font-medium">Variables Situation Proposée (SP)</p>
                  <p className="text-xs text-blue-800 mt-1">
                    Les variables simples SP (ex. <code>sp_economie_mensuelle</code>) et les tableaux SP
                    (ex. <code>sp_lignes_mobiles</code>) sont disponibles dans le mapping ci-dessus :
                    associez-les à une cellule ou à une zone de votre fichier Excel.
                  </p>
                </div>
                <SpCustomVariablesEditor
                  templateId={templateData.id}
                  fileConfig={(templateData.file_config ?? {}) as Record<string, unknown>}
                  onSaved={(updatedConfig) => updateTemplateData({ file_config: updatedConfig })}
                />
                <SpClausesManager
                  adminOrgId={organizationId}
                  templateId={templateData.id}
                  fileConfig={(templateData.file_config ?? {}) as Record<string, unknown>}
                  onSaved={(updatedConfig) => updateTemplateData({ file_config: updatedConfig })}
                />
              </div>
            )}

            </div>
          ) : (
            <div className="text-center py-12">
              <p className="text-gray-600 mb-4">Les données du fichier ne sont plus disponibles.</p>
              <button
                onClick={() => {
                  setStep('upload');
                  handleChangeFile();
                }}
                className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
              >
                Recharger le fichier
              </button>
            </div>
          )}
        </>
      )}

      {/* Étape 4 : Upload en cours */}
      {step === 'uploading' && (
        <div className="flex items-center justify-center py-12">
          <div className="text-center">
            <Loader2 className="mx-auto h-12 w-12 text-blue-600 animate-spin mb-4" />
            <p className="text-gray-600">Upload du fichier en cours...</p>
          </div>
        </div>
      )}

      <Dialog open={pendingExcelFile !== null} onOpenChange={(open) => {
        if (!open) { setPendingExcelFile(null); setIsReplacingFile(false); }
      }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Conserver le mapping Excel ?</DialogTitle>
            <DialogDescription>
              Le nouveau fichier « {pendingExcelFile?.name} » peut utiliser les mêmes associations de cellules.
              Si ses feuilles ou ses emplacements ont changé, vous devrez vérifier et corriger le mapping avant de sauvegarder.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <button type="button" onClick={() => { setPendingExcelFile(null); setIsReplacingFile(false); }}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">
              Annuler
            </button>
            <button type="button" onClick={() => confirmExcelReplacement(false)}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">
              Repartir de zéro
            </button>
            <button type="button" onClick={() => confirmExcelReplacement(true)}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
              Conserver le mapping
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
