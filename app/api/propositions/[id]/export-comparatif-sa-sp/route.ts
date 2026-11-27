import { loadSpVariant } from '@/lib/propositions/sp-variant-server';
import { applySpVariant, variantFileSuffix } from '@/lib/propositions/sp-variants';
import { NextRequest, NextResponse } from 'next/server';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import type {
  CatalogueProduit,
  OrganizationPreferences,
  SpConfigLoyer,
  SpCustomization,
  SpQuestion,
  SpQuestionReponse,
  SpPreferencesProduits,
  SuggestionsSpCompletes,
} from '@/types';
import { generateComparatifSaSpExcel } from '@/lib/excel/comparatif-sa-sp-generator';
import { generateComparatifSaSpWord } from '@/lib/word/comparatif-sa-sp-generator';
import { calculateCartSummary } from '@/lib/sp/calculateCart';
import { buildExportSaSpData } from '@/lib/sp/buildExportSaSpData';
import { resolveOrgContext, SECTEUR_FORBIDDEN_MESSAGE } from '@/lib/auth/org-context';
import { scopePropositionsQuery, propositionSecteurBlocked } from '@/lib/propositions/visibility';

type RouteParams = { params: Promise<{ id: string }> };

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const format = req.nextUrl.searchParams.get('format') ?? 'excel';

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await resolveOrgContext(supabase, user);
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  if (await propositionSecteurBlocked(ctx, id)) {
    return NextResponse.json({ error: SECTEUR_FORBIDDEN_MESSAGE }, { status: 403 });
  }

  if (ctx.role !== 'owner' && !ctx.permissions.download_comparatif_sa_sp) {
    return NextResponse.json(
      { error: "Vous n'avez pas la permission de télécharger les comparatifs SA/SP." },
      { status: 403 },
    );
  }

  // 1. Récupérer la proposition (avec sp_reponses, extracted_data, filled_data)
  const { data: parentProposition, error } = await scopePropositionsQuery(
    supabase
      .from('propositions')
      .select(`
        template_id,
        nom_client,
        extracted_data,
        filled_data,
        suggestions_sp_completes,
        sp_reponses,
        organization_id
      `)
      .eq('id', id),
    ctx
  ).single();

  if (error || !parentProposition) {
    return NextResponse.json({ error: 'Proposition introuvable' }, { status: 404 });
  }

  const variantId = req.nextUrl.searchParams.get('variant');
  const variant = variantId ? await loadSpVariant(id, ctx.organizationId, variantId) : null;
  if (variantId && !variant) return NextResponse.json({ error: 'Variante introuvable' }, { status: 404 });
  const proposition = variant ? applySpVariant(parentProposition, variant) : parentProposition;
  const suffix = variant ? '-' + variantFileSuffix(variant.nom) : '';

  // Preferences are private columns: read only after the user-scoped proposal
  // authorizes access, and keep them server-side for document generation.
  const { data: org, error: orgError } = await createServiceClient()
    .from('organizations')
    .select('nom, preferences, logo_url, pdf_header_logo_url, sp_questions')
    .eq('id', ctx.organizationId)
    .single();
  if (orgError || !org) {
    return NextResponse.json({ error: 'Erreur de chargement de la configuration du comparatif' }, { status: 500 });
  }

  const prefs = (isRecord(org?.preferences) ? org.preferences : {}) as OrganizationPreferences;
  const spCustom = (isRecord(prefs.sp_customization) ? prefs.sp_customization : {}) as SpCustomization;
  const companyName = (typeof spCustom.company_name === 'string' && spCustom.company_name.trim())
    || (typeof org?.nom === 'string' ? org.nom : '')
    || 'Organisation';
  const primaryColor = typeof spCustom.primary_color === 'string' ? spCustom.primary_color : '#0D4073';
  const logoUrl = typeof spCustom.logo_url === 'string'
    ? spCustom.logo_url
    : typeof org?.pdf_header_logo_url === 'string'
      ? org.pdf_header_logo_url
      : typeof org?.logo_url === 'string'
        ? org.logo_url
        : undefined;

  const clientName = (proposition as unknown as { nom_client?: string }).nom_client || 'Client';

  // 2. Construire donneesExtraites (filled_data prioritaire sur extracted_data)
  const extracted = isRecord((proposition as Record<string, unknown>).extracted_data)
    ? ((proposition as Record<string, unknown>).extracted_data as Record<string, unknown>)
    : {};
  const filled = isRecord((proposition as Record<string, unknown>).filled_data)
    ? ((proposition as Record<string, unknown>).filled_data as Record<string, unknown>)
    : {};
  const donneesExtraites: Record<string, unknown> = { ...extracted, ...filled };

  // 3. Récupérer les questions SP de l'organisation, filtrées par template
  const allQuestions = Array.isArray(org?.sp_questions) ? (org!.sp_questions as SpQuestion[]) : [];
  const templateId = (proposition as Record<string, unknown>).template_id;
  const { data: sectorTemplate } = typeof templateId === 'string'
    ? await supabase.from('proposition_templates').select('secteur').eq('id', templateId).eq('organization_id', ctx.organizationId).single()
    : { data: null };
  const questions: SpQuestion[] = templateId
    ? allQuestions.filter((q) => q.template_id === templateId)
    : allQuestions;

  // 4. Récupérer le catalogue (org + globaux)
  const { data: catalogueRows } = await supabase
    .from('catalogues_produits')
    .select('*')
    .eq('actif', true)
    .or(`organization_id.eq.${ctx.organizationId},organization_id.is.null`);
  const catalogue: CatalogueProduit[] = Array.isArray(catalogueRows)
    ? (catalogueRows as CatalogueProduit[]).filter((p) => p.secteur_catalogue === (sectorTemplate?.secteur ?? 'telephonie'))
    : [];

  // 5. Réponses SP (peuvent être absentes pour d'anciennes propositions)
  const reponses: SpQuestionReponse[] = Array.isArray((proposition as Record<string, unknown>).sp_reponses)
    ? ((proposition as Record<string, unknown>).sp_reponses as SpQuestionReponse[])
    : [];

  // 6. Récupérer la config loyer (depuis preferences ou template file_config)
  let spConfigLoyer: SpConfigLoyer | undefined;
  let templateFileCfg: Record<string, unknown> = {};
  if (isRecord(prefs.sp_config_loyer)) {
    spConfigLoyer = prefs.sp_config_loyer as unknown as SpConfigLoyer;
  }
  if (typeof templateId === 'string') {
    const { data: tmpl } = await supabase
      .from('proposition_templates')
      .select('file_config')
      .eq('id', templateId)
      .single();
    templateFileCfg = isRecord(tmpl?.file_config) ? (tmpl.file_config as Record<string, unknown>) : {};
    if (templateFileCfg.comparatif_sa_sp_actif === false) {
      return NextResponse.json(
        { error: "L'export comparatif SA/SP n'est pas activé sur ce template." },
        { status: 403 },
      );
    }
    if (isRecord(templateFileCfg.sp_config_loyer)) {
      spConfigLoyer = templateFileCfg.sp_config_loyer as unknown as SpConfigLoyer;
    }
  }

  // 7. Calculer le panier SP en temps réel
  const spPreferencesProduits = isRecord(templateFileCfg.sp_preferences_produits) ? (templateFileCfg.sp_preferences_produits as unknown as SpPreferencesProduits) : undefined;
  const modeDirect = isRecord(templateFileCfg.sp_config_mode_direct) && templateFileCfg.sp_config_mode_direct.actif === true;
  const cart = calculateCartSummary(reponses, questions, catalogue, donneesExtraites, spConfigLoyer, undefined, spPreferencesProduits, modeDirect);
  const storedSpCompletes = (proposition.suggestions_sp_completes ?? null) as SuggestionsSpCompletes | null;
  const storedIndemnites = storedSpCompletes?.sp_indemnites_calcul?.montant_retenu;
  // Ne retomber sur l'estimation automatique que si aucune valeur n'a été résolue
  // (réponse SP manuelle absente) : la saisie de l'utilisateur reste prioritaire.
  if (!(cart.indemnites > 0) && typeof storedIndemnites === 'number' && Number.isFinite(storedIndemnites)) {
    cart.indemnites = storedIndemnites;
  }

  // 8. Construire les données d'export
  const exportData = buildExportSaSpData({
    cart,
    questions,
    reponses,
    catalogue,
    donneesExtraites,
    companyName,
    primaryColor,
    logoUrl,
  });

  // Si le client a renseigné nom_client mais pas raison_sociale extraite → fallback
  if (!exportData.clientRaisonSociale && clientName !== 'Client') {
    exportData.clientRaisonSociale = clientName;
  }

  // Nom de fichier basé sur la raison sociale du client (comme les propositions)
  const fileClientName = (exportData.clientRaisonSociale && exportData.clientRaisonSociale.trim())
    || clientName;
  const safeClient = fileClientName
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // enlever les accents
    .replace(/[^a-zA-Z0-9-_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    || 'Client';

  try {
    if (format === 'word') {
      const buf = await generateComparatifSaSpWord(exportData);
      return new NextResponse(buf as unknown as BodyInit, {
        status: 200,
        headers: {
          'Content-Type': 'application/msword',
          'Content-Disposition': `attachment; filename="comparatif-sa-sp-${safeClient}${suffix}.doc"`,
          'Content-Length': buf.length.toString(),
        },
      });
    }

    const buf = await generateComparatifSaSpExcel(exportData);
    return new NextResponse(buf as unknown as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="comparatif-sa-sp-${safeClient}${suffix}.xlsx"`,
        'Content-Length': buf.length.toString(),
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: 'Erreur génération export', details: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
