import { clientPreferences } from '@/lib/security/client-data';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { NextResponse } from 'next/server';
import { OrganizationPreferences } from '@/types';
import { resolveOrgContext } from '@/lib/auth/org-context';
import { normalizeSepaRumConfig } from '@/lib/sp/sepaRum';
import { isSaCategorieOrder, isSaRemisesMode } from '@/lib/sa/categoryOrder';
import { isSpOrder } from '@/lib/sp/categoryOrder';

export async function PATCH(request: Request) {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { error: 'Non authentifié' },
        { status: 401 }
      );
    }

    const ctx = await resolveOrgContext(supabase, user);
    if (!ctx) {
      return NextResponse.json(
        { error: 'Non authentifié' },
        { status: 401 }
      );
    }

    const body = await request.json();
    const newPreferences = { ...(body as Partial<OrganizationPreferences>) };
    if (user.app_metadata?.role !== 'admin') {
      delete newPreferences.client_config_enabled;
      delete newPreferences.client_config_permissions;
    }

    // Cette route sert plusieurs onglets aux permissions différentes :
    // - `notifications` (préférences de notification) et `apparence` (theme/densite/page_accueil)
    //   restent ouverts à tout commercial (pas d'effet de gestion d'organisation au sens produit).
    // - `sp_*` (barèmes loyer, résiliation, remises, mois offerts, codes promo, personnalisation
    //   SP, objectifs, ordre des catégories) relèvent des onglets "Questions SP"/"Calculs"/"Remises",
    //   gardés par `manage_templates`.
    // - `recharge_auto` relève de l'onglet Facturation ; par cohérence avec update-billing (écriture
    //   réservée au propriétaire), on la restreint de la même façon plutôt que via `view_credits_billing`.
    const SP_TEMPLATE_KEYS: (keyof OrganizationPreferences)[] = [
      'sp_config_loyer',
      'sp_config_resiliation',
      'sp_regles_remise',
      'sp_customization',
      'sp_config_mois_offerts',
      'sp_codes_promo',
      'sp_codes_promo_mode',
      'sp_codes_promo_masquer_saisie',
      'sp_objectifs_config',
      'sp_categories_order',
      'sp_remises_mode',
      'sp_categories_order_bureautique',
      'sp_remises_mode_bureautique',
      'sa_categories_order',
      'sa_remises_mode',
      'sa_categories_order_bureautique',
      'sa_remises_mode_bureautique',
      'sepa_rum_config',
    ];
    const bodyKeys = Object.keys(newPreferences) as (keyof OrganizationPreferences)[];
    const touchesSpTemplateSettings = bodyKeys.some((k) => SP_TEMPLATE_KEYS.includes(k));
    if (touchesSpTemplateSettings && ctx.role !== 'owner' && !ctx.permissions.manage_templates) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const touchesBillingSettings = bodyKeys.includes('recharge_auto');
    if (touchesBillingSettings && ctx.role !== 'owner') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    if (newPreferences.sa_categories_order !== undefined && !isSaCategorieOrder(newPreferences.sa_categories_order)) {
      return NextResponse.json({ error: 'Ordre des catégories SA invalide' }, { status: 400 });
    }
    if (newPreferences.sa_remises_mode !== undefined && !isSaRemisesMode(newPreferences.sa_remises_mode)) {
      return NextResponse.json({ error: 'Affichage des remises SA invalide' }, { status: 400 });
    }
    if (newPreferences.sa_categories_order_bureautique !== undefined && !isSaCategorieOrder(newPreferences.sa_categories_order_bureautique)) {
      return NextResponse.json({ error: 'Ordre des catégories SA bureautique invalide' }, { status: 400 });
    }
    if (newPreferences.sa_remises_mode_bureautique !== undefined && !isSaRemisesMode(newPreferences.sa_remises_mode_bureautique)) {
      return NextResponse.json({ error: 'Affichage des remises SA bureautique invalide' }, { status: 400 });
    }
    if (newPreferences.sp_categories_order !== undefined && !isSpOrder(newPreferences.sp_categories_order)) {
      return NextResponse.json({ error: 'Ordre des catégories SP invalide' }, { status: 400 });
    }
    if (newPreferences.sp_remises_mode !== undefined && !isSaRemisesMode(newPreferences.sp_remises_mode)) {
      return NextResponse.json({ error: 'Affichage des remises SP invalide' }, { status: 400 });
    }
    if (newPreferences.sp_categories_order_bureautique !== undefined && !isSpOrder(newPreferences.sp_categories_order_bureautique)) {
      return NextResponse.json({ error: 'Ordre des catégories SP bureautique invalide' }, { status: 400 });
    }
    if (newPreferences.sp_remises_mode_bureautique !== undefined && !isSaRemisesMode(newPreferences.sp_remises_mode_bureautique)) {
      return NextResponse.json({ error: 'Affichage des remises SP bureautique invalide' }, { status: 400 });
    }

    // Récupérer les préférences actuelles
    const { data: organization, error: orgError } = await createServiceClient().from('organizations')
      .select('preferences')
      .eq('id', ctx.organizationId)
      .single();

    if (orgError || !organization) {
      return NextResponse.json(
        { error: 'Organisation non trouvée' },
        { status: 404 }
      );
    }

    const currentPreferences = (organization.preferences as OrganizationPreferences) || {};

    // Deep merge des préférences
    // Note: Une implémentation simple de merge.
    // Si on utilisait lodash.merge ce serait plus robuste, mais on fait simple ici.
    // Pour les préférences JSONB, on peut souvent juste merger au premier niveau si la structure est plate,
    // mais ici on a des objets imbriqués (notifications, recharge_auto).

    // Approche manuelle pour garantir la structure
    const updatedPreferences: OrganizationPreferences = {
      ...currentPreferences,
      ...newPreferences,
      notifications: {
        ...(currentPreferences.notifications || {}),
        ...(newPreferences.notifications || {})
      },
      recharge_auto: {
        ...(currentPreferences.recharge_auto || {}),
        ...(newPreferences.recharge_auto || {})
      },
      ...(newPreferences.sp_config_loyer !== undefined
        ? { sp_config_loyer: newPreferences.sp_config_loyer }
        : {}),
      ...(newPreferences.sp_config_resiliation !== undefined
        ? { sp_config_resiliation: newPreferences.sp_config_resiliation }
        : {}),
      ...(newPreferences.sp_config_mois_offerts !== undefined
        ? { sp_config_mois_offerts: newPreferences.sp_config_mois_offerts }
        : {}),
      ...(newPreferences.sp_regles_remise !== undefined
        ? { sp_regles_remise: newPreferences.sp_regles_remise }
        : {}),
      ...(newPreferences.sp_codes_promo !== undefined
        ? { sp_codes_promo: newPreferences.sp_codes_promo }
        : {}),
      ...(newPreferences.sp_codes_promo_mode !== undefined
        ? { sp_codes_promo_mode: newPreferences.sp_codes_promo_mode }
        : {}),
      ...(newPreferences.sp_codes_promo_masquer_saisie !== undefined
        ? { sp_codes_promo_masquer_saisie: newPreferences.sp_codes_promo_masquer_saisie }
        : {}),
      ...(newPreferences.sp_objectifs_config !== undefined
        ? { sp_objectifs_config: newPreferences.sp_objectifs_config }
        : {}),
      ...(newPreferences.sp_categories_order !== undefined
        ? { sp_categories_order: newPreferences.sp_categories_order }
        : {}),
      ...(newPreferences.sepa_rum_config !== undefined
        ? { sepa_rum_config: normalizeSepaRumConfig(newPreferences.sepa_rum_config) }
        : {}),
    };

    const supabaseAdmin = createServiceClient();
    const { data: updatedOrg, error: updateError } = await supabaseAdmin
      .from('organizations')
      .update({
        preferences: updatedPreferences,
        updated_at: new Date().toISOString()
      })
      .eq('id', ctx.organizationId)
      .select('preferences')
      .single();

    if (updateError) {
      console.error('Update preferences error:', updateError);
      return NextResponse.json(
        { error: 'Erreur lors de la mise à jour des préférences' },
        { status: 500 }
      );
    }

    const response = NextResponse.json({ preferences: clientPreferences(updatedOrg.preferences, ctx) });

    if (typeof updatedPreferences.theme === 'string') {
      response.cookies.set('appearance_theme', updatedPreferences.theme, {
        path: '/',
        sameSite: 'lax',
        maxAge: 60 * 60 * 24 * 365,
      });
    }

    if (typeof updatedPreferences.densite === 'string') {
      response.cookies.set('appearance_density', updatedPreferences.densite, {
        path: '/',
        sameSite: 'lax',
        maxAge: 60 * 60 * 24 * 365,
      });
    }

    if (typeof updatedPreferences.page_accueil === 'string') {
      response.cookies.set('appearance_home', updatedPreferences.page_accueil, {
        path: '/',
        sameSite: 'lax',
        maxAge: 60 * 60 * 24 * 365,
      });
    }

    return response;
  } catch (error) {
    console.error('Erreur inattendue:', error);
    return NextResponse.json(
      { error: 'Une erreur interne est survenue' },
      { status: 500 }
    );
  }
}
