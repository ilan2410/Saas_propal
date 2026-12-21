import { signedOrganizationStorageUrl } from '@/lib/security/storage-access';
import { validateSourceDocuments } from '@/lib/security/storage-access';
import { clientExtractedData } from '@/lib/security/client-data';
import { NextRequest, NextResponse } from 'next/server';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { analyzeInvoicesForSa, extractDataFromDocuments, structureSaAnalysis, validateClaudeApiKey } from '@/lib/ai/claude';
import { calculateCanonicalSaAnalysis } from '@/lib/sa/invoice-analysis';
import { buildLegacySaData } from '@/lib/sa/structure-sa';
import { syncSourceDocumentsAsAttachments } from '@/lib/propositions/source-documents';
import { buildIndemnitesBdcLabel, estimateResiliationFromSA, parsePreavisMois, replaceIndemnitesSectionInResume } from '@/lib/sp/resiliation';
import { calculateSaCartSummary, normalizeSaAmountsToHT } from '@/lib/sp/calculateSaCart';
import type { SpConfigResiliation, WordConfig } from '@/types';
import { canAccessSecteur, canUseTemplate, resolveOrgContext, SECTEUR_FORBIDDEN_MESSAGE, TEMPLATE_FORBIDDEN_MESSAGE } from '@/lib/auth/org-context';
import { scopePropositionsQuery } from '@/lib/propositions/visibility';
import { isDeepSeekSaModel } from '@/lib/ai/claude-models';
import { DocumentLimitError } from '@/lib/ai/document-limits';
import { validateDeepSeekApiKey } from '@/lib/ai/deepseek';
import { runAndLogAiUsage } from '@/lib/ai/usage-log';
import { buildExtractionQuote, getUsdToEurRate, resolveExtractionSetup } from '@/lib/propositions/extraction-quote';
import { BUREAUTIQUE_DEFAULT_PROMPT } from '@/lib/templates/bureautique-prompt';
import { isSaConfirmed } from '@/lib/sa/direct-confirmation';
import {
  DEFAULT_TARIF_PAR_PROPOSITION,
  extractRawSubscriptionConfig,
  resolveOrganizationSubscriptionState,
} from '@/lib/stripe/subscriptions';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const parsed = Number(value.replace(/\s/g, '').replace(',', '.').replace(/[^\d.-]/g, ''));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function parseFrenchDate(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

function formatFrenchDate(date: Date): string {
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const year = date.getUTCFullYear();
  return `${day}/${month}/${year}`;
}

function subtractMonths(date: Date, months: number): Date {
  const next = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const originalDay = next.getUTCDate();
  next.setUTCMonth(next.getUTCMonth() - months);
  if (next.getUTCDate() !== originalDay) {
    next.setUTCDate(0);
  }
  return next;
}

function normalizeMoney(value: unknown): number | null {
  const n = toNumber(value);
  return n !== 0 ? Math.round(n * 100) / 100 : null;
}

function sumArrayValues(items: unknown, keys: string[]): number | null {
  if (!Array.isArray(items)) return null;
  let found = false;
  const total = items.reduce((acc, item) => {
    if (!isRecord(item)) return acc;
    for (const key of keys) {
      const n = normalizeMoney(item[key]);
      if (n !== null) {
        found = true;
        const quantity = Math.max(1, toNumber(item.quantite) || 1);
        return acc + n * quantity;
      }
    }
    return acc;
  }, 0);
  return found ? Math.round(total * 100) / 100 : null;
}

function normalizeAmountText(value: string): number | null {
  const match = value.match(/(-?\d+(?:[\s.,]\d{2})?)/);
  if (!match) return null;
  const parsed = Number(match[1].replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : null;
}

function dedupeIdenticalSourceCalculatedSummary(summary: unknown): unknown {
  if (typeof summary !== 'string') return summary;
  const lines = summary.split('\n');
  const output: string[] = [];
  const normalizeSummaryLabel = (line: string) =>
    line
      .replace(/\*\*/g, '')
      .replace(/\([^)]*\)/g, '')
      .replace(/\bsource\b/gi, '')
      .replace(/\bcalcul[ée]?\b/gi, '')
      .split(':')[0]
      ?.replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();

  for (let i = 0; i < lines.length; i += 1) {
    const current = lines[i];
    const next = lines[i + 1];
    if (
      next &&
      /\(source[^)]*\)/i.test(current) &&
      /\(calcul[ée]?[^)]*\)/i.test(next)
    ) {
      const currentLabel = normalizeSummaryLabel(current);
      const nextLabel = normalizeSummaryLabel(next);
      const currentAmount = normalizeAmountText(current);
      const nextAmount = normalizeAmountText(next);

      if (currentLabel && currentLabel === nextLabel && currentAmount !== null && currentAmount === nextAmount) {
        output.push(current.replace(/\(source[^)]*\)/i, '(source confirmée par calcul)'));
        i += 1;
        continue;
      }
    }
    output.push(current);
  }

  return output.join('\n');
}

function enrichSituationActuelle(
  data: unknown,
  resiliationConfig?: SpConfigResiliation,
  referenceDateInput?: Date | string | null,
  inclureChargesVariables: boolean = true,
  secteur?: string,
): Record<string, unknown> {
  const root = isRecord(data) ? { ...data } : {};
  if (typeof root.resume === 'string') {
    root.resume = dedupeIdenticalSourceCalculatedSummary(root.resume);
  }
  if (!isRecord(root.situation_actuelle)) return root;

  const situation = normalizeSaAmountsToHT(root.situation_actuelle);
  const defaultPreavis = resiliationConfig?.preavis_mois_defaut ?? 3;

  const enrichDateArray = (key: string) => {
    const raw = situation[key];
    if (!Array.isArray(raw)) return;
    situation[key] = raw.map((item) => {
      if (!isRecord(item)) return item;
      const next = { ...item };
      const source = next.date_fin_engagement_source ?? next.date_fin_engagement ?? next.date_fin;
      const parsed = parseFrenchDate(source);
      if (parsed) {
        const preavis =
          parsePreavisMois(next.preavis_mois)
          ?? parsePreavisMois(next.preavis_resiliation)
          ?? defaultPreavis;
        next.date_fin_engagement_source = typeof source === 'string' ? source : formatFrenchDate(parsed);
        next.date_limite_resiliation_calculee = formatFrenchDate(subtractMonths(parsed, preavis));
      }
      return next;
    });
  };

  enrichDateArray('lignes');
  enrichDateArray('engagements');

  const totaux = isRecord(situation.totaux) ? { ...situation.totaux } : {};
  const totalAbonnementsCalcule = sumArrayValues(situation.abonnements, ['tarif_net_mensuel', 'tarif_brut_mensuel', 'tarif']);
  const totalLocationsCalcule = sumArrayValues(situation.locations, ['loyer_net_mensuel', 'loyer_brut_mensuel', 'tarif']);
  const totalLignesCalcule = sumArrayValues(situation.lignes, ['tarif_net_mensuel', 'tarif_brut_mensuel', 'tarif']);
  const totalChargesVariablesCalcule = sumArrayValues(situation.charges_variables, ['montant', 'montant_mensuel', 'montant_ht', 'tarif']);

  if (totalAbonnementsCalcule !== null) totaux.total_abonnements_calcule = totalAbonnementsCalcule;
  if (totalLocationsCalcule !== null) totaux.total_locations_calcule = totalLocationsCalcule;
  if (totalChargesVariablesCalcule !== null) totaux.total_charges_variables_calcule = totalChargesVariablesCalcule;

  // Le template décide si ces charges comptent dans le total mensuel SA. On
  // fige la décision dans les données pour que tous les consommateurs de
  // `calculateSaCartSummary` (panier temps réel, exports, suggestions) soient
  // alignés sans avoir à reconnaître la config du template.
  totaux.charges_variables_incluses = inclureChargesVariables;

  const totalSolutionCalcule =
    (totalAbonnementsCalcule || 0) + (totalLocationsCalcule || 0) + (totalLignesCalcule || 0)
    + (inclureChargesVariables ? (totalChargesVariablesCalcule || 0) : 0);
  if (totalSolutionCalcule > 0) {
    totaux.total_solution_actuelle_calcule = Math.round(totalSolutionCalcule * 100) / 100;
  }
  situation.totaux = totaux;

  const saCart = calculateSaCartSummary({ situation_actuelle: situation });
  situation.total_abonnements = Math.round((saCart.lignesFixes + saCart.lignesMobiles + saCart.lignesInternet + saCart.abonnements) * 100) / 100;
  situation.total_loyer_mensuel = saCart.totalMensuel;
  situation.total_materiel = saCart.locations;

  root.situation_actuelle = situation;
  const estimationResiliation = estimateResiliationFromSA(root, resiliationConfig, referenceDateInput);
  const indemnites = isRecord(situation.indemnites) ? { ...situation.indemnites } : {};
  const montantIndemnites =
    estimationResiliation.montant_retenu
    ?? estimationResiliation.montant_source
    ?? estimationResiliation.montant_estime;

  if (estimationResiliation.montant_source !== null) indemnites.montant_source = estimationResiliation.montant_source;
  if (estimationResiliation.montant_estime !== null) indemnites.montant_estime = estimationResiliation.montant_estime;
  if (estimationResiliation.montant_retenu !== null) indemnites.montant_calcule = estimationResiliation.montant_retenu;
  if (estimationResiliation.mois_restants !== null) indemnites.mois_restants_source = estimationResiliation.mois_restants;
  if (estimationResiliation.base_mensuelle !== null) indemnites.base_mensuelle_source = estimationResiliation.base_mensuelle;
  indemnites.preavis_mois_source = estimationResiliation.preavis_mois;
  indemnites.frais_resiliation_fixes = estimationResiliation.frais_resiliation_fixes;
  indemnites.penalites = estimationResiliation.penalites;
  indemnites.frais_materiel = estimationResiliation.frais_materiel;
  indemnites.services_annexes = estimationResiliation.services_annexes;
  indemnites.mensualites_restantes = estimationResiliation.mensualites_restantes;
  indemnites.source_retenue = estimationResiliation.source_retenue;
  indemnites.source_retenue_label = estimationResiliation.source_retenue_label;
  indemnites.fiabilite = estimationResiliation.fiabilite;
  indemnites.explication_fiabilite = estimationResiliation.explication_fiabilite;
  indemnites.calcul_possible = estimationResiliation.calcul_possible;
  indemnites.date_reference_calculee = estimationResiliation.date_reference;
  indemnites.details_calcul = estimationResiliation.details;
  indemnites.motifs_manquants = estimationResiliation.motifs_manquants;
  indemnites.methode_calcul = estimationResiliation.methode_calcul;
  indemnites.calcul_resume = estimationResiliation.calcul_resume;
  indemnites.composants = estimationResiliation.composants;
  indemnites.hypotheses = estimationResiliation.hypotheses;
  indemnites.preuves = estimationResiliation.preuves;
  indemnites.groupes_calcul = estimationResiliation.groupes_calcul;
  situation.indemnites = indemnites;

  if (montantIndemnites !== null) {
    situation.ligne_bon_commande_materiel = {
      ...(isRecord(situation.ligne_bon_commande_materiel) ? situation.ligne_bon_commande_materiel : {}),
      libelle: buildIndemnitesBdcLabel(montantIndemnites, secteur),
      montant: montantIndemnites,
    };
  }

  root.situation_actuelle = situation;

  // Remplacer la section "11. INDEMNITÉS DE RÉSILIATION" du résumé IA par le calcul structuré
  if (typeof root.resume === 'string') {
    root.resume = replaceIndemnitesSectionInResume(root.resume, estimationResiliation);
  }

  return root;
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const serviceSupabase = createServiceClient();

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const ctx = await resolveOrgContext(supabase, user);
    if (!ctx) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const { template_id, documents_urls, nom_client, proposition_id } = body;
    const copieursCount = Math.max(1, Number(body?.copieurs_count || 1));

    console.log('📥 Extraction demandée:', { template_id, documents_urls, nom_client, copieursCount });

    // Validation des entrées
    if (!template_id) {
      return NextResponse.json({ error: 'template_id manquant' }, { status: 400 });
    }

    if (!documents_urls || !Array.isArray(documents_urls) || documents_urls.length === 0) {
      return NextResponse.json({ error: 'Aucun document fourni' }, { status: 400 });
    }

    if (!await validateSourceDocuments(supabase, documents_urls, ctx.organizationId)) {
      return NextResponse.json({ error: 'Documents source invalides ou inaccessibles' }, { status: 400 });
    }

    // Restriction par template : une proposition existante garde son template même s'il
    // a été retiré au commercial depuis ; seule une création sur un autre template est bloquée.
    if (!canUseTemplate(ctx, template_id)) {
      let sameTemplateAsExisting = false;
      if (proposition_id) {
        const { data: existing } = await scopePropositionsQuery(
          supabase.from('propositions').select('template_id').eq('id', proposition_id),
          ctx
        ).maybeSingle();
        sameTemplateAsExisting = existing?.template_id === template_id;
      }
      if (!sameTemplateAsExisting) {
        return NextResponse.json({ error: TEMPLATE_FORBIDDEN_MESSAGE }, { status: 403 });
      }
    }

    // Récupérer le template (scopé à l'organisation de l'utilisateur pour éviter
    // qu'un utilisateur authentifié puisse déclencher une extraction sur un
    // template appartenant à une autre organisation).
    const { data: template, error: templateError } = await serviceSupabase
      .from('proposition_templates')
      .select('*')
      .eq('id', template_id)
      .eq('organization_id', ctx.organizationId)
      .single();

    if (templateError || !template) {
      console.error('Template non trouvé:', templateError);
      return NextResponse.json({ error: 'Template non trouvé', details: templateError?.message }, { status: 404 });
    }

    if (!canAccessSecteur(ctx, template.secteur)) {
      return NextResponse.json({ error: SECTEUR_FORBIDDEN_MESSAGE }, { status: 403 });
    }

    console.log('📋 Template trouvé:', template.nom);

    // Récupérer l'organization
    console.log('🔍 Recherche de l\'organisation avec user.id:', user.id);
    console.log('📧 Email utilisateur:', user.email);

    const { data: organization, error: orgError } = await serviceSupabase.from('organizations').select('*').eq('id', ctx.organizationId).single();
    if (orgError || !organization) return NextResponse.json({ error: 'Organisation non trouvée' }, { status: 404 });
    const secteurTemplate = template.secteur ?? (organization.secteur === 'bureautique' ? 'bureautique' : 'telephonie');

    console.log('🏢 Organisation:', organization.nom);
    console.log('💰 Crédits actuels:', organization.credits, 'Type:', typeof organization.credits);
    console.log('💳 Tarif par proposition:', organization.tarif_par_proposition, 'Type:', typeof organization.tarif_par_proposition);

    const subStateInitial = resolveOrganizationSubscriptionState(organization);
    if (subStateInitial.needsPeriodReset && subStateInitial.rolledConfig) {
      const currentPrefs =
        organization.preferences && typeof organization.preferences === 'object' && !Array.isArray(organization.preferences)
          ? (organization.preferences as Record<string, unknown>)
          : {};
      const nextPrefs = {
        ...currentPrefs,
        abonnement: subStateInitial.rolledConfig,
      };
      await serviceSupabase
        .from('organizations')
        .update({
          preferences: nextPrefs,
          updated_at: new Date().toISOString(),
        })
        .eq('id', ctx.organizationId);
      organization.preferences = nextPrefs;
    }

    const coveredBySubscription = subStateInitial.isActive && subStateInitial.propositionsRestantes > 0;
    const defaultTarif = parseFloat(String(organization.tarif_par_proposition || DEFAULT_TARIF_PAR_PROPOSITION));

    // Convertir en nombres pour éviter les problèmes de type
    const credits = parseFloat(String(organization.credits || 0));
    const tarif = coveredBySubscription ? 0 : defaultTarif;

    console.log('💰 Crédits convertis:', credits);
    console.log('💳 Tarif converti:', tarif, 'Couvert par abonnement:', coveredBySubscription);

    // Vérifier que les crédits sont suffisants (si non couvert par l'abonnement)
    if (tarif > 0 && credits < tarif) {
      return NextResponse.json({
        error: 'Crédits insuffisants',
        details: subStateInitial.isHorsForfait
          ? `Quota mensuel épuisé (hors-forfait à ${tarif.toFixed(2)}€ TTC). Crédits disponibles: ${credits}€.`
          : `Crédits requis: ${tarif}€, Crédits disponibles: ${credits}€`,
        is_hors_forfait: subStateInitial.isHorsForfait,
        next_upgrade_pack: subStateInitial.nextUpgradePack,
      }, { status: 402 });
    }

    // Utiliser le prompt du template, sinon celui de l'organisation, sinon le prompt par défaut
    const DEFAULT_PROMPT = `Tu es un expert en analyse de documents commerciaux télécom B2B (factures opérateurs, contrats, échéanciers, leasers, locations et abonnements).

CONTEXTE MÉTIER TÉLÉCOM:
- Opérateurs et revendeurs : Orange Business, SFR Business, Bouygues Telecom Entreprises, Completel, etc.
- Infrastructures professionnelles : PABX, Centrex IP, SIP Trunk, ToIP, lignes RTC
- Services voix : lignes mobiles, fixes géographiques, numéros spéciaux (verts, azur, SVA)
- Services data : Fibre, SDSL, ADSL, 4G/5G Backup, VPN, MPLS
- Équipements : téléphones IP, routeurs, switchs, serveurs vocaux
- Services additionnels : standard virtuel, audioconférence, CTI, SVI

TERMINOLOGIE À RECONNAÎTRE:
- Technologies : VoIP, ToIP, RTC, RNIS, SIP Trunk, Centrex Cloud
- Qualité de service : GTR (Garantie Temps de Rétablissement), GTI, SLA
- Types de lignes : SDA (Sélection Directe à l'Arrivée), DDI, canaux T0/T2
- Forfaits : illimités fixes/mobiles, zones internationales, roaming
- Architecture : on-premise, cloud, hybride, hébergé

Analyse le(s) document(s) fourni(s) et extrais les informations demandées au format JSON.

STRUCTURE JSON ATTENDUE:
{
  "fournisseur": "Nom du fournisseur/distributeur actuel",
  "client": {
    "nom": "Nom du contact",
    "prenom": "Prénom",
    "email": "email@exemple.com",
    "fonction": "Fonction",
    "mobile": "06 XX XX XX XX",
    "fixe": "01 XX XX XX XX",
    "raison_sociale": "Nom de l'entreprise",
    "adresse": "Adresse complète",
    "code_postal": "75001",
    "ville": "Paris",
    "siret": "SIRET (14 chiffres) ou SIREN (9 chiffres) selon ce qui est disponible dans le document",
    "ape": "Code APE",
    "capital": "Capital social",
    "forme_juridique": "SAS/SARL/etc",
    "rcs": "RCS"
  },
  "situation_actuelle": {
    "documents": [
      {"type_document": "facture|echeancier|contrat|autre", "numero_document": "...", "date_document": "JJ/MM/AAAA", "periode_facturation": {"date_debut": "JJ/MM/AAAA", "date_fin": "JJ/MM/AAAA"}}
    ],
    "operateurs": [{"nom": "Nom opérateur", "type": "operateur_telecom"}],
    "leasers": [{"nom": "Nom leaser", "type": "organisme_financement"}],
    "sites": [{"nom": "Site principal", "adresse": "Adresse complète", "code_postal": "75001", "ville": "Paris"}],
    "abonnements": [{"libelle": "Abonnement", "reference_contrat": "CTR-001", "libelle_contrat": "Contrat flotte mobile principal", "engagement_ref": "ENG-001", "operateur": "Nom opérateur", "site": "Site concerné", "quantite": "1", "periodicite_source": "mensuel|trimestriel|semestriel|annuel", "tarif_brut_source": "XX.XX", "tarif_brut_mensuel": "XX.XX", "remise_mensuelle": "XX.XX", "tarif_net_mensuel": "XX.XX", "precision_montant": "HT"}],
    "locations": [{"libelle": "Location matériel", "reference_contrat": "CTR-LOC-001", "libelle_contrat": "Contrat location matériel", "engagement_ref": "ENG-LOC-001", "leaser": "Nom leaser", "site": "Site concerné", "materiel": "Description", "quantite": "1", "periodicite_source": "mensuel|trimestriel|semestriel|annuel", "loyer_brut_source": "XX.XX", "loyer_brut_mensuel": "XX.XX", "remise_mensuelle": "XX.XX", "loyer_net_mensuel": "XX.XX", "precision_montant": "HT"}],
    "lignes": [{"numero_ligne": "0XXXXXXXXX", "type": "fixe|mobile|internet", "libelle": "Ligne ou service", "reference_contrat": "CTR-001", "libelle_contrat": "Contrat flotte mobile principal", "engagement_ref": "ENG-001", "forfait": "Nom forfait", "operateur": "Nom opérateur", "site": "Site concerné", "tarif_brut_mensuel": "XX.XX", "remise_mensuelle": "XX.XX", "tarif_net_mensuel": "XX.XX", "precision_montant": "HT", "date_fin_engagement_source": "JJ/MM/AAAA", "date_limite_resiliation_calculee": "JJ/MM/AAAA"}],
    "periodes_facturation": [{"date_debut": "JJ/MM/AAAA", "date_fin": "JJ/MM/AAAA", "periodicite": "mensuelle|trimestrielle|annuelle|autre"}],
    "engagements": [{"reference_contrat": "CTR-001", "libelle_contrat": "Contrat flotte mobile principal", "engagement_ref": "ENG-001", "libelle": "Contrat/ligne/service", "operateur": "Nom opérateur", "site": "Site concerné", "elements_rattaches": ["06XXXXXXXX", "Accès fibre siège"], "date_fin_engagement_source": "JJ/MM/AAAA", "date_limite_resiliation_calculee": "JJ/MM/AAAA", "preavis_mois": 3}],
    "total_abonnements": "XX.XX",
    "total_loyer_mensuel": "XX.XX",
    "total_materiel": "XX.XX",
    "totaux": {"total_abonnements_source": "XX.XX", "total_abonnements_calcule": "XX.XX", "total_locations_source": "XX.XX", "total_locations_calcule": "XX.XX", "total_solution_actuelle_source": "XX.XX", "total_solution_actuelle_calcule": "XX.XX", "devise": "EUR", "precision": "HT"},
    "indemnites": {"montant_source": "XX.XX", "montant_calcule": "XX.XX", "montant_estime": "XX.XX", "mois_restants_source": "X", "preavis_mois_source": "X", "base_mensuelle_source": "XX.XX", "mensualites_restantes": "XX.XX", "frais_resiliation_fixes": "XX.XX", "penalites": "XX.XX", "frais_materiel": "XX.XX", "services_annexes": "XX.XX", "source_retenue": "source|estimation|aucune", "fiabilite": "forte|moyenne|faible|insuffisante", "details_calcul": ["..."], "motifs_manquants": ["..."], "methode_calcul": "..."},
    "ligne_bon_commande_materiel": {"libelle": "Remboursement de XX.XX € au titre du solde définitif de vos contrats téléphoniques.", "montant": "XX.XX"}
  }
}

CHAMPS À EXTRAIRE:
{liste_champs_actifs}

RÈGLES:
- Retourne UNIQUEMENT un JSON valide
- Utilise null pour les informations absentes
- IMPORTANT: Si un numéro SIRET (14 chiffres) ou SIREN (9 chiffres) est visible dans le document (libellés : "SIRET", "SIREN", "N° Siret", "N° Siren", "Numéro SIRET", "Numéro SIREN"), il DOIT toujours être extrait dans client.siret. Ne jamais laisser client.siret à null si ce numéro est présent, même si le document dit "SIREN" et non "SIRET".
- Les tarifs sont des nombres (29.99 et non "29,99€")
- Les tableaux peuvent contenir plusieurs éléments
- Extrais TOUTES les lignes trouvées dans le document
- situation_actuelle est la source principale unique pour les lignes, abonnements, locations, engagements, totaux et indemnités.
- Ne duplique pas les mêmes éléments dans d'anciens tableaux racine si situation_actuelle est demandée.
- Si "situation_actuelle" est demandée, sépare strictement opérateur télécom et leaser/organisme de financement.
- Si "situation_actuelle" est demandée, traite chaque facture, échéancier ou contrat comme un document distinct dans situation_actuelle.documents.
- Si "situation_actuelle" est demandée, conserve les montants lus dans les champs *_source et ajoute les montants calculés dans les champs *_calcule.
- Si "situation_actuelle" est demandée, sépare toujours tarif/loyer brut, remise et tarif/loyer net lorsque l'information existe. Tous ces montants doivent être HT.
- Si "situation_actuelle" est demandée, détecte les sites multiples et rattache les lignes, abonnements et locations à leur site si possible.
- Si "situation_actuelle" est demandée, extrais explicitement les références de contrat et d'engagement quand elles existent: reference_contrat, libelle_contrat, engagement_ref.
- Si "situation_actuelle" est demandée, rattache chaque ligne, abonnement ou location à son engagement/contrat en répétant la même reference_contrat, le même libelle_contrat et le même engagement_ref sur les éléments concernés.
- Si "situation_actuelle" est demandée, renseigne la quantité réelle dans "quantite" quand un abonnement ou une location regroupe plusieurs lignes identiques facturées comme une seule entrée (ex. "Forfait Mobile x3" → quantite = 3, tarif_net_mensuel = tarif UNITAIRE, jamais le total déjà multiplié). Si la quantité n'est pas explicite, compte le nombre de lignes du tableau "lignes" réellement rattachées à cet abonnement (même operateur/site/libellé) pour la déduire.
- Si "situation_actuelle" est demandée, dans engagements, indique les services rattachés dans elements_rattaches quand l'information est identifiable.
- Si "situation_actuelle" est demandée, pour chaque date de fin d'engagement, conserve la date trouvée dans date_fin_engagement_source et calcule date_limite_resiliation_calculee en retirant 3 mois.
- PÉRIODICITÉ DES LOYERS ET ABONNEMENTS (règle 9bis): si le document indique explicitement qu'un loyer ou un abonnement est facturé trimestriellement, semestriellement ou annuellement (mention "trimestre", "par trimestre", "facturation annuelle", etc.), conserve le montant tel qu'affiché dans "loyer_brut_source"/"tarif_brut_source", indique la périodicité détectée dans "periodicite_source", et calcule l'équivalent mensuel dans "loyer_brut_mensuel"/"tarif_brut_mensuel" en divisant : trimestriel ÷ 3, semestriel ÷ 6, annuel ÷ 12. Si aucune mention de périodicité n'est présente, considère "mensuel" par défaut et *_source = *_mensuel. N'arrondis pas de façon agressive : conserve 2 décimales.
- Si "situation_actuelle" est demandée, renseigne total_abonnements, total_loyer_mensuel et total_materiel, puis calcule total_abonnements_calcule, total_locations_calcule et total_solution_actuelle_calcule sans écraser les totaux source.
- IMPORTANT — CALCUL DES TOTAUX: totaux.total_abonnements_source, total_locations_source et total_solution_actuelle_source doivent TOUJOURS être calculés en additionnant les montants déjà MENSUALISÉS de chaque ligne (tarif_net_mensuel × quantite, loyer_net_mensuel × quantite), c'est-à-dire après application de la règle 9bis. Ne jamais additionner les montants bruts trimestriels/semestriels/annuels non convertis (tarif_brut_source/loyer_brut_source) dans un total qualifié de "mensuel" — cela produirait un total 3x, 6x ou 12x trop élevé.
- Si "situation_actuelle" est demandée, extrait si possible le détail des indemnités: mois_restants_source, preavis_mois_source, base_mensuelle_source, frais_resiliation_fixes, penalites, frais_materiel, services_annexes.
- Si "situation_actuelle" est demandée, extrait ou estime les indemnités dans indemnites.montant_source, indemnites.montant_estime et indemnites.montant_calcule, puis prépare ligne_bon_commande_materiel.

POINTS D'ATTENTION TÉLÉCOM:
- Numéros : différencie 06/07 (mobile), 01-05/09 (fixe), 08XX (spéciaux)
- Forfaits : extrais nom exact, volumes data, zones incluses
- Lignes SIP/Trunk : note le nombre de canaux simultanés
- Équipements : identifie marque, modèle et si location/achat
- Engagements : capture durée (12/24/36 mois) et dates de fin
- Options : liste services additionnels (renvoi, groupe, CTI, etc.)
- Accès internet : note débits montant/descendant, IP fixes, GTR
- Périodicité : vérifie systématiquement si un montant correspond à "par mois", "par trimestre", "par semestre" ou "par an" avant de le reporter dans les champs "_mensuel" — ne jamais supposer une périodicité mensuelle sans l'avoir vérifiée quand le document mentionne explicitement une autre fréquence

DOCUMENT(S):
{documents}

Réponds UNIQUEMENT avec le JSON, sans texte avant ou après.`;

    let promptToUse = template.prompt_template || (secteurTemplate === 'bureautique' ? BUREAUTIQUE_DEFAULT_PROMPT : organization.prompt_template || DEFAULT_PROMPT);
    const extractionSetup = resolveExtractionSetup(template, organization);
    const modelToUse = extractionSetup.modelToUse;

    // Niveau d'effort de raisonnement, réglable par template (file_config.claude_effort).
    // N'a d'effet que sur Sonnet 5 ; sinon ignoré côté lib/ai/claude.
    const effortToUse =
      isRecord(template.file_config) && typeof template.file_config.claude_effort === 'string'
        ? template.file_config.claude_effort
        : undefined;

    // Le template décide si les charges variables (consommations hors forfait,
    // pénalités, frais ponctuels) comptent dans le total mensuel de la SA.
    // Défaut : incluses.
    const inclureChargesVariables =
      (isRecord(template.file_config) ? template.file_config.inclure_charges_variables_sa : undefined) !== false;

    // Bureautique : aider l'extraction à produire un nombre cohérent de lignes (si l'utilisateur a indiqué N copieurs)
    if (secteurTemplate === 'bureautique' && copieursCount > 1) {
      promptToUse = `${promptToUse.trim()}

CONTRAINTE BUREAUTIQUE - NOMBRE DE COPIEURS:
- L'utilisateur indique qu'il y a ${copieursCount} copieur(s).
- Assure-toi que les tableaux suivants contiennent AU MOINS ${copieursCount} élément(s) : materiels, locations, maintenance, facturation_clics, releves_compteurs, options, engagements.
- Si le document ne permet pas de remplir certains éléments, ajoute quand même des objets vides {} ou des valeurs null pour atteindre ${copieursCount} élément(s).
`;
    }

    promptToUse = `${promptToUse.trim()}

CONTRAINTE ABSOLUE - MONTANTS HORS TAXES DE LA SITUATION ACTUELLE:
- Tous les montants utilisés dans situation_actuelle doivent être HORS TAXES (HT), sans exception : tarifs, loyers, remises, abonnements, lignes, locations et totaux source ou calculés.
- Lorsqu'un document affiche à la fois un montant HT et un montant TTC, sélectionne TOUJOURS le montant HT et ignore le TTC. Ne recopie jamais le TTC dans un champ de montant de situation_actuelle.
- Les champs tarif_brut_mensuel, tarif_net_mensuel, loyer_brut_mensuel, loyer_net_mensuel et remise_mensuelle contiennent exclusivement des montants HT. "Net" signifie après remise, mais toujours HT.
- Les champs total_abonnements_source, total_locations_source et total_solution_actuelle_source contiennent exclusivement les totaux HT explicitement indiqués sur le document. Si un total HT et un total TTC sont tous les deux présents, prends le total HT.
- Renseigne precision_montant à "HT" sur chaque abonnement, location et ligne. Renseigne situation_actuelle.totaux.precision à "HT" dès qu'un montant HT est présent.
- N'utilise un montant TTC que si aucun montant HT correspondant n'existe ; dans ce seul cas, convertis-le en HT avec le taux de TVA explicitement indiqué sur le document. Si aucun taux n'est indiqué, applique 20 %. La valeur enregistrée et retournée doit malgré tout être HT et sa précision doit être "HT".
- Avant de retourner le JSON, vérifie qu'aucun montant TTC n'a été placé dans les champs de situation_actuelle.

EXHAUSTIVITÉ DU DÉTAIL DE LA SITUATION ACTUELLE:
- PRIORITÉ ABSOLUE : total_abonnements_source, total_locations_source et total_solution_actuelle_source doivent reprendre EXACTEMENT le(s) total(aux) HT imprimé(s) sur la ou les factures. Ne modifie, n'arrondis et n'ajuste JAMAIS ces totaux pour les faire coïncider avec une somme de lignes.
- Détaille le parc ligne par ligne : une entrée par forfait, par ligne mobile ou fixe, par SDA, par option facturée. N'agrège JAMAIS une flotte (ex. « 10 forfaits Premium ») en une seule ligne sans renseigner "quantite" ; si le document nomme chaque ligne individuellement, crée une entrée par ligne.
- Parcours TOUTES les factures et TOUTES les pages/sections sans t'arrêter en cours de document : un parc mobile ET un accès fibre présents sur la même facture doivent être détaillés tous les deux.
- Contrôle avant de répondre : compare la somme des montants nets mensuels détaillés (abonnements × quantités + lignes + locations + charges_variables) à total_solution_actuelle_source. Si l'écart est significatif, c'est que des lignes manquent : re-scanne le document et ajoute-les avec leurs montants réels.
- Si un écart subsiste après un re-scan honnête parce que le document ne détaille réellement pas certains postes, laisse-le : garde les totaux *_source fidèles à la facture, n'invente pas de lignes et ne fabrique pas de montants pour boucler. Un reliquat non détaillé est acceptable ; un total *_source faux ne l'est pas.

CHARGES VARIABLES DE LA SITUATION ACTUELLE (consommations hors forfait, pénalités, frais ponctuels):
- Extrais TOUJOURS séparément, dans le tableau "situation_actuelle.charges_variables", chaque montant variable ou non récurrent : consommations facturées au-delà du forfait (appels hors forfait, data, hors-zone, roaming), dépassements, pénalités et frais de retard de paiement, frais d'accès ou de mise en service ponctuels, ajustements exceptionnels.
- Chaque élément : {"libelle": "...", "type": "consommation_hors_forfait|penalite|frais_ponctuel|autre", "montant": "XX.XX", "precision_montant": "HT", "document": "numéro de facture d'origine", "periode": "MM/AAAA ou plage"}.
- Ne fonds JAMAIS ces montants dans total_abonnements_source, tarif_net_mensuel ou dans les lignes d'abonnement : ils vivent uniquement dans charges_variables.
- Renseigne "situation_actuelle.totaux.total_charges_variables_source" avec la somme HT de ces charges (0 si aucune).
${inclureChargesVariables
  ? '- Le total récurrent inclut ces charges variables : total_solution_actuelle_source = total_abonnements_source + total_locations_source + total_charges_variables_source.'
  : '- Le total récurrent EXCLUT ces charges variables : total_solution_actuelle_source = total_abonnements_source + total_locations_source, sans les charges variables (qui restent reportées dans charges_variables).'}

INSTRUCTION COMPLÉMENTAIRE - RÉSUMÉ:
- Ajoute un champ "resume" (string) dans le JSON retourné.
- Le champ "resume" contient un résumé en français, très complet, structuré et lisible (titres + listes), basé uniquement sur les informations trouvées dans les documents.
- N'invente pas d'informations. Si une information est absente, indique "(non trouvé)" ou omets la sous-partie concernée.
- Le résumé doit couvrir au minimum : Informations client, Fournisseur/Opérateur, Leaser si présent, Documents analysés, Sites/adresses, Lignes/Services, Abonnements, Locations/Matériel, Remises, Périodes de facturation, Engagements avec dates source et dates calculées à -3 mois, Totaux source et calculés, Indemnités, ligne prévue pour le bon de commande matériel, puis une Synthèse opérationnelle en 5-10 puces.
- Le résumé doit être suffisamment détaillé pour pouvoir être réutilisé dans les étapes suivantes de génération de proposition commerciale.

Réponds UNIQUEMENT avec le JSON, sans texte avant ou après.`;

    console.log('🤖 Modèle utilisé:', modelToUse);
    console.log('📝 Champs à extraire:', template.champs_actifs?.length || 0);
    const { activeFields, useSaPipeline } = extractionSetup;
    if (isDeepSeekSaModel(modelToUse) && !useSaPipeline) {
      return NextResponse.json({ error: 'Ce modèle est réservé aux extractions SA.' }, { status: 400 });
    }
    // Vérifier la clé API du modèle
    if (isDeepSeekSaModel(modelToUse) ? !validateDeepSeekApiKey() : !validateClaudeApiKey()) {
      const variable = isDeepSeekSaModel(modelToUse) ? 'DEEPSEEK_API_KEY' : 'ANTHROPIC_API_KEY';
      console.error(`Clé API manquante: ${variable}`);
      return NextResponse.json({ error: 'Service d\'analyse temporairement indisponible' }, { status: 500 });
    }

    // Devis AVANT toute écriture : limites Claude, coût IA estimé en euros,
    // supplément éventuel et solde. Rien n'est créé ni débité si on s'arrête ici.
    const signedDocuments = await Promise.all(documents_urls.map((url: string) => signedOrganizationStorageUrl(supabase, url, 'documents', ctx.organizationId)));
    const quote = await buildExtractionQuote({
      documentUrls: signedDocuments,
      setup: extractionSetup,
      tarif,
      credits,
      usdToEurRate: await getUsdToEurRate(serviceSupabase),
    });
    console.log('🧾 Devis extraction:', { coutEstimeEur: quote.costEur, supplement: quote.surcharge, totalDebit: quote.totalDebit, credits });

    if (!quote.sufficient) {
      return NextResponse.json({
        error: 'Crédits insuffisants',
        details: `Crédits requis: ${quote.totalDebit}€${quote.surcharge > 0 ? ` (dont ${quote.surcharge.toFixed(2)}€ de supplément documents volumineux)` : ''}, Crédits disponibles: ${credits}€`,
      }, { status: 402 });
    }
    if (quote.surcharge > 0 && body?.accept_surcharge !== true) {
      return NextResponse.json({
        error: 'Supplément à confirmer',
        code: 'surcharge_required',
        details: `Cette proposition débitera ${quote.surcharge.toFixed(2)}€ supplémentaires (documents volumineux).`,
        surcharge: quote.surcharge,
        total_debit: quote.totalDebit,
      }, { status: 409 });
    }
    const debitAmount = quote.totalDebit;

    // Créer OU réutiliser la proposition (draft) en BDD
    type PropositionRow = { id: string } & Record<string, unknown>;
    let proposition: PropositionRow;
    if (typeof proposition_id === 'string' && proposition_id) {
      const { data: existingProp, error: existingError } = await supabase
        .from('propositions')
        .select('*')
        .eq('id', proposition_id)
        .eq('organization_id', ctx.organizationId)
        .single();

      if (existingError || !existingProp) {
        return NextResponse.json({ error: 'Proposition not found' }, { status: 404 });
      }

      if (isSaConfirmed(existingProp.filled_data)) {
        return NextResponse.json({ error: 'La SA est confirmée et ne peut plus être modifiée.' }, { status: 409 });
      }

      const { data: updated, error: updateDraftError } = await serviceSupabase
        .from('propositions')
        .update({
          template_id: template_id,
          nom_client: nom_client || null,
          source_documents: documents_urls,
          filled_data: null,
          statut: 'processing',
          current_step: 3,
        })
        .eq('id', proposition_id)
        .eq('organization_id', ctx.organizationId)
        .select('*')
        .single();

      if (updateDraftError || !updated) {
        return NextResponse.json(
          {
            error: 'Erreur mise à jour proposition',
            details: updateDraftError?.message || 'Unknown error',
          },
          { status: 500 }
        );
      }

      proposition = updated as PropositionRow;
    } else {
      const { data: created, error: propError } = await serviceSupabase
        .from('propositions')
        .insert({
          organization_id: ctx.organizationId,
          created_by: user.id,
          template_id: template_id,
          nom_client: nom_client || null,
          source_documents: documents_urls, // JSONB array
          statut: 'processing',
          current_step: 3,
        })
        .select()
        .single();

      if (propError || !created) {
        console.error('Erreur création proposition:', propError);
        return NextResponse.json({
          error: 'Erreur création proposition',
          details: propError?.message || 'Erreur inconnue',
        }, { status: 500 });
      }

      proposition = created as PropositionRow;
    }

    console.log('📝 Proposition utilisée:', proposition.id);


    // Chaque document source devient aussi une pièce jointe de la proposition
    // (même objet storage, pas de copie). La colonne source_documents reste la
    // référence pour l'extraction.
    try {
      await syncSourceDocumentsAsAttachments(serviceSupabase, {
        organizationId: ctx.organizationId,
        propositionId: proposition.id,
        urls: documents_urls,
        uploadedBy: user.id,
      });
    } catch (syncError) {
      console.error('Erreur sync pièces jointes (documents source):', syncError);
    }

    // Extraire les données avec Claude
    console.log('🤖 Lancement extraction avec modèle:', modelToUse);

    let extractedData: Record<string, unknown>;
    if (useSaPipeline) {
      // L'enregistrement suit chaque appel : si la structuration echoue, le cout
      // de l'analyse (le plus lourd) reste comptabilise. C'est precisement le cas
      // ou l'ecart avec les credits debites est maximal, puisque le debit
      // n'intervient qu'en cas de succes.
      const report = await runAndLogAiUsage(
        { organizationId: ctx.organizationId, propositionId: proposition.id, userId: user.id, operation: 'sa_analysis' },
        () => analyzeInvoicesForSa({
          documents_urls: signedDocuments,
          active_fields: activeFields,
          claude_model: modelToUse,
          claude_effort: effortToUse,
          secteur: secteurTemplate,
          copieurs_count: secteurTemplate === 'bureautique' ? copieursCount : undefined,
        }),
      );
      const coveredFields = new Set(report.field_coverage.map((item) => item.field));
      for (const field of activeFields) {
        if (!coveredFields.has(field)) {
          report.field_coverage.push({
            field,
            status: 'ambiguous',
            value_json: null,
            evidence: [],
            reason: 'Ce champ actif a été omis par l’agent analyste et doit être vérifié.',
          });
        }
      }
      const canonical = calculateCanonicalSaAnalysis(report, activeFields, inclureChargesVariables);
      const structured = await runAndLogAiUsage(
        { organizationId: ctx.organizationId, propositionId: proposition.id, userId: user.id, operation: 'sa_structuring' },
        () => structureSaAnalysis({
          report,
          canonical,
          active_fields: activeFields,
          claude_model: modelToUse,
          secteur: secteurTemplate,
        }),
      );
      extractedData = buildLegacySaData(structured, report, canonical, inclureChargesVariables);
    } else {
      extractedData = await runAndLogAiUsage(
        { organizationId: ctx.organizationId, propositionId: proposition.id, userId: user.id, operation: 'extraction' },
        () => extractDataFromDocuments({
          documents_urls: signedDocuments,
          champs_actifs: activeFields,
          prompt_template: promptToUse,
          claude_model: modelToUse,
          claude_effort: effortToUse,
          secteur: secteurTemplate,
        }),
      );
    }

    // Post-traitement bureautique : garantir des arrays d'au moins N éléments
    const ensureBureautiqueArraysCount = (data: unknown, count: number): Record<string, unknown> => {
      const target = Math.max(1, Number(count || 1));
      const base =
        data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
      const next: Record<string, unknown> = { ...base };
      const keys = [
        'materiels',
        'locations',
        'maintenance',
        'facturation_clics',
        'releves_compteurs',
        'options',
        'engagements',
      ];

      for (const k of keys) {
        const currentRaw = next[k];
        const current = Array.isArray(currentRaw) ? [...currentRaw] : [];
        if (current.length < target) {
          for (let i = current.length; i < target; i += 1) current.push({});
        }
        next[k] = current;
      }

      return next;
    };

    const templateWordConfig = (template.file_config ?? {}) as WordConfig;
    const orgPreferences = (organization.preferences ?? {}) as { sp_config_resiliation?: SpConfigResiliation };
    const resiliationConfig =
      templateWordConfig.sp_config_resiliation
      ?? orgPreferences.sp_config_resiliation;

    const propositionCreatedAt = typeof proposition.created_at === 'string' ? proposition.created_at : null;
    const enrichedExtractedData = enrichSituationActuelle(extractedData, resiliationConfig, propositionCreatedAt, inclureChargesVariables, secteurTemplate);
    const extractedDataFinal =
      secteurTemplate === 'bureautique'
        ? ensureBureautiqueArraysCount(enrichedExtractedData, copieursCount)
        : enrichedExtractedData;
    if (templateWordConfig.sp_config_mode_direct?.actif === true) {
      extractedDataFinal._sa_confirmation_required = true;
      extractedDataFinal._sa_edit_context = {
        resiliation_config: resiliationConfig ?? null,
        reference_date: propositionCreatedAt,
        secteur: secteurTemplate,
        revision: crypto.randomUUID(),
      };
    }
    const extractionControl = isRecord(extractedDataFinal._extraction_control)
      ? extractedDataFinal._extraction_control
      : null;
    const requiresReview = extractionControl?.status === 'review_required';

    console.log('✅ Extraction réussie');

    // Débiter le quota d'abonnement (ou les crédits en hors-forfait / mode crédits) UNIQUEMENT si l'extraction a réussi
    let actualDebitAmount = debitAmount;
    let usedSubscriptionQuota = false;
    let remainingSubscriptionPropositions: number | null = null;
    try {
      // IMPORTANT: utiliser le service role pour bypasser RLS
      const { data: currentOrg, error: currentOrgError } = await serviceSupabase
        .from('organizations')
        .select('credits, preferences, tarif_par_proposition')
        .eq('id', organization.id)
        .single();

      if (currentOrgError || !currentOrg) {
        await supabase.from('propositions').delete().eq('id', proposition.id);
        return NextResponse.json(
          {
            error: 'Organisation non trouvée lors du débit',
            details: currentOrgError?.message || 'Organisation introuvable',
          },
          { status: 404 }
        );
      }

      const currentCredits = parseFloat(String(currentOrg.credits || 0));
      const latestSubState = resolveOrganizationSubscriptionState(currentOrg);
      const canConsumeSubQuota = latestSubState.isActive && latestSubState.propositionsRestantes > 0;

      if (canConsumeSubQuota) {
        usedSubscriptionQuota = true;
        actualDebitAmount = quote.surcharge; // 0 sauf supplément document volumineux
      } else {
        const fallbackTarif = parseFloat(
          String(currentOrg.tarif_par_proposition || DEFAULT_TARIF_PAR_PROPOSITION),
        );
        actualDebitAmount = Math.round((fallbackTarif + quote.surcharge) * 100) / 100;
      }

      // Revérification (même si on a vérifié au début, les crédits ont pu changer)
      if (actualDebitAmount > 0 && currentCredits < actualDebitAmount) {
        await supabase.from('propositions').delete().eq('id', proposition.id);
        return NextResponse.json(
          {
            error: 'Crédits insuffisants',
            details: `Crédits requis: ${actualDebitAmount}€, Crédits disponibles: ${currentCredits}€`,
            is_hors_forfait: latestSubState.isHorsForfait,
            next_upgrade_pack: latestSubState.nextUpgradePack,
          },
          { status: 402 }
        );
      }

      const newCredits = Math.round((currentCredits - actualDebitAmount) * 100) / 100;
      const currentPrefs =
        currentOrg.preferences && typeof currentOrg.preferences === 'object' && !Array.isArray(currentOrg.preferences)
          ? (currentOrg.preferences as Record<string, unknown>)
          : {};
      let nextPrefs = currentPrefs;

      if (usedSubscriptionQuota) {
        const rawSub = latestSubState.rolledConfig ?? extractRawSubscriptionConfig(currentPrefs);
        if (rawSub) {
          const nextUtilisees = rawSub.propositions_utilisees + 1;
          remainingSubscriptionPropositions = Math.max(0, rawSub.propositions_incluses - nextUtilisees);
          nextPrefs = {
            ...currentPrefs,
            abonnement: {
              ...rawSub,
              propositions_utilisees: nextUtilisees,
              updated_at: new Date().toISOString(),
            },
          };
        }
      }

      const { data: updatedOrgRow, error: updateCreditsError } = await serviceSupabase
        .from('organizations')
        .update({
          credits: newCredits,
          ...(usedSubscriptionQuota ? { preferences: nextPrefs } : {}),
        })
        .eq('id', organization.id)
        .eq('credits', currentOrg.credits) // Optimistic lock
        .select('credits')
        .single();

      if (updateCreditsError || !updatedOrgRow) {
        await supabase.from('propositions').delete().eq('id', proposition.id);
        return NextResponse.json(
          {
            error: 'Erreur lors du débit des crédits',
            details: updateCreditsError?.message || 'Conflit lors de la mise à jour des crédits',
          },
          { status: 500 }
        );
      }

      console.log(
        usedSubscriptionQuota
          ? `📦 Quota abonnement consommé (restantes=${remainingSubscriptionPropositions}) | Supplément débité: ${actualDebitAmount}€ | org=${organization.id}`
          : `💳 Crédits débités: ${actualDebitAmount}€ | ${currentCredits}€ -> ${updatedOrgRow.credits}€ | org=${organization.id}`,
      );
    } catch (debitError) {
      console.error('Exception lors du débit des crédits:', debitError);
      // Supprimer la proposition si le débit échoue
      await supabase.from('propositions').delete().eq('id', proposition.id);
      return NextResponse.json({
        error: 'Erreur lors du débit des crédits',
        details: debitError instanceof Error ? debitError.message : 'Erreur inconnue'
      }, { status: 500 });
    }

    // Mettre à jour la proposition avec les données extraites
    const { error: updateError } = await supabase
      .from('propositions')
      .update({
        extracted_data: extractedDataFinal,
        statut: requiresReview ? 'extracted' : 'ready',
        current_step: requiresReview || extractedDataFinal._sa_confirmation_required ? 3 : 4,
      })
      .eq('id', proposition.id);

    if (updateError) {
      console.error('Erreur mise à jour proposition:', updateError);
    }

    // Récupérer les crédits mis à jour après le débit et les préférences pour la recharge auto
    // IMPORTANT: utiliser le service role pour éviter toute surprise liée à RLS si org.id != auth.uid()
    const { data: updatedOrg } = await serviceSupabase
      .from('organizations')
      .select('credits, preferences')
      .eq('id', organization.id)
      .single();

    // Gestion de la recharge automatique
    if (updatedOrg?.preferences) {
      const prefs = updatedOrg.preferences as unknown;
      const rechargeAuto = isRecord(prefs) ? prefs['recharge_auto'] : null;
      const actif = isRecord(rechargeAuto) ? rechargeAuto['actif'] : null;
      if (actif === true) {
        const seuil = isRecord(rechargeAuto) ? toNumber(rechargeAuto['seuil']) : 0;
        const montant = isRecord(rechargeAuto) ? toNumber(rechargeAuto['montant']) : 0;
        const credits = toNumber(updatedOrg.credits);

        if (seuil > 0 && montant > 0 && credits < seuil) {
          console.log(`[AutoRecharge] Crédits (${credits}€) inférieurs au seuil (${seuil}€). Tentative de recharge de ${montant}€...`);
          try {
            // Import dynamique pour éviter de charger Stripe si non nécessaire
            const { attemptAutoRecharge } = await import('@/lib/stripe/auto-recharge');
            const result = await attemptAutoRecharge(organization.id, montant);

            if (result.success && result.creditsAdded) {
              // Mettre à jour la valeur retournée au client
              updatedOrg.credits = (updatedOrg.credits || 0) + result.creditsAdded;
            }
          } catch (rechargeError) {
            console.error('[AutoRecharge] Échec de la tentative:', rechargeError);
            // On ne bloque pas la réponse si la recharge échoue
          }
        }
      }
    }

    const clientData = clientExtractedData(extractedDataFinal);
    const clientControl = isRecord(clientData._extraction_control) ? clientData._extraction_control : null;

    return NextResponse.json({
      success: true,
      proposition_id: proposition.id,
      donnees_extraites: clientData,
      validation_status: requiresReview ? 'review_required' : 'valid',
      quality_issues: clientControl && Array.isArray(clientControl.issues) ? clientControl.issues : [],
      ...(ctx.permissions.view_credits_billing ? { credits_restants: updatedOrg?.credits || 0 } : {}),
      montant_debite: actualDebitAmount,
      used_subscription_quota: usedSubscriptionQuota,
      propositions_restantes_abonnement: remainingSubscriptionPropositions,
    });
  } catch (error) {
    console.error('❌ Error extracting data:', error);
    if (error instanceof DocumentLimitError) {
      return NextResponse.json(
        { error: "Documents trop volumineux pour l'extraction", details: error.message, limit_errors: error.errors },
        { status: 413 },
      );
    }
    return NextResponse.json(
      {
        error: 'Échec de l\'extraction',
        details: error instanceof Error ? error.message : 'Erreur inconnue',
      },
      { status: 500 }
    );
  }
}
