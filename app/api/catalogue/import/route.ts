import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { canAccessSecteur, resolveOrgContext, SECTEUR_FORBIDDEN_MESSAGE } from '@/lib/auth/org-context';
import { createServiceClient } from '@/lib/supabase/server';
import { defaultSecteur, isAllowedSecteur, isCatalogueSecteur } from '@/lib/sectors';
import type { Secteur } from '@/types';
import { CatalogueCategorie, UpdateMode } from '@/types';

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const ctx = await resolveOrgContext(supabase, user);
    const { products, is_global, update_mode, secteur_catalogue } = await request.json() as {
      products: unknown[];
      is_global?: boolean;
      update_mode?: UpdateMode;
      secteur_catalogue?: string;
    };
    const isGlobalImport = is_global === true && user.app_metadata?.role === 'admin';
    if (!ctx && !isGlobalImport) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!isGlobalImport && ctx?.role !== 'owner' && !ctx?.permissions.manage_catalogue) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const service = createServiceClient();
    const { data: organization } = isGlobalImport ? { data: null } : await service.from('organizations')
      .select('secteur').eq('id', ctx!.organizationId).single();
    const orgSecteur = organization?.secteur as Secteur;
    const secteur = secteur_catalogue ?? ctx?.secteur ?? (orgSecteur && defaultSecteur(orgSecteur));
    if (isGlobalImport ? !isCatalogueSecteur(secteur) : !orgSecteur || (orgSecteur === 'mixte' && secteur_catalogue === undefined) || !isAllowedSecteur(orgSecteur, secteur)) {
      return NextResponse.json({ error: 'Secteur invalide' }, { status: 400 });
    }
    if (!isGlobalImport && ctx && !canAccessSecteur(ctx, secteur)) {
      return NextResponse.json({ error: SECTEUR_FORBIDDEN_MESSAGE }, { status: 403 });
    }

    if (!Array.isArray(products)) {
      return NextResponse.json({ error: 'Format invalide' }, { status: 400 });
    }

    const mode: UpdateMode = update_mode === 'upsert' ? 'upsert' : 'skip';

    // Vérifier le rôle admin si is_global est demandé

    let created = 0;
    let updated = 0;
    let skipped = 0;
    const errors: string[] = [];

    // Valid categories
    const validCategories: CatalogueCategorie[] = [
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
      'logiciel',
    ];

    for (let i = 0; i < products.length; i++) {
      const p = products[i] as Record<string, unknown>;
      const rowNum = i + 1;

      // Basic Validation
      if (!p.nom) {
        errors.push(`Ligne ${rowNum}: Nom manquant`);
        continue;
      }

      // Clean/Normalize data
      const categorie = validCategories.includes((p.categorie as string)?.toLowerCase() as CatalogueCategorie)
        ? (p.categorie as string).toLowerCase()
        : 'autre';

      const type_frequence = p.type_frequence === 'unique' ? 'unique' : 'mensuel';
      const mode_fas = p.mode_fas === 'multiplie_par_quantite' ? 'multiplie_par_quantite' : 'fixe_par_selection';

      // Parse numbers
      const prix_mensuel = p.prix_mensuel ? parseFloat(String(p.prix_mensuel).replace(',', '.')) : null;
      const prix_vente = p.prix_vente ? parseFloat(String(p.prix_vente).replace(',', '.')) : null;
      const prix_installation = p.prix_installation ? parseFloat(String(p.prix_installation).replace(',', '.')) : null;
      const engagement_mois = p.engagement_mois ? parseInt(String(p.engagement_mois)) : null;

      // Tags
      const tags = typeof p.tags === 'string'
        ? p.tags.split(',').map((t: string) => t.trim()).filter(Boolean)
        : [];

      const remise_valeur = p.remise_valeur ? parseFloat(String(p.remise_valeur).replace(',', '.')) : null;
      const remise_type = (p.remise_type === 'fixe' || p.remise_type === 'pourcentage') ? p.remise_type : null;

      const actif = p.actif !== undefined && p.actif !== null
        ? !['false', '0', 'non', 'no'].includes(String(p.actif).toLowerCase().trim())
        : true;

      const parseBool = (val: unknown) => {
        if (val === undefined || val === null) return true;
        const s = String(val).toLowerCase().trim();
        return !(s === 'false' || s === '0' || s === 'non' || s === 'no');
      };
      const destinations = {
        proposition: parseBool(p.destinations_proposition ?? p.proposition),
        bdc_operateur: parseBool(p.destinations_bdc_operateur ?? p.bdc_operateur),
        bdc_materiel: parseBool(p.destinations_bdc_materiel ?? p.bdc_materiel),
      };

      const orgId = isGlobalImport ? null : ctx!.organizationId;

      // Check duplicate by nom + fournisseur + tarif
      let matchesQuery = (isGlobalImport ? service : supabase)
        .from('catalogues_produits')
        .select('id, fournisseur, prix_mensuel, prix_vente')
        .eq('nom', p.nom)
        .eq('secteur_catalogue', secteur);
      matchesQuery = orgId === null ? matchesQuery.is('organization_id', null) : matchesQuery.eq('organization_id', orgId);
      const { data: matches } = await matchesQuery;

      const existing = matches?.find((m) => {
        const sameFournisseur = (m.fournisseur ?? '') === ((p.fournisseur as string) ?? '');
        const sameTarif = type_frequence === 'mensuel'
          ? m.prix_mensuel === prix_mensuel
          : m.prix_vente === prix_vente;
        return sameFournisseur && sameTarif;
      });

      const payload = {
        organization_id: isGlobalImport ? null : ctx!.organizationId,
        secteur_catalogue: secteur,
        nom: p.nom,
        categorie,
        description: (p.description as string) || null,
        fournisseur: (p.fournisseur as string) || null,
        type_frequence,
        mode_fas,
        prix_mensuel,
        remise_type,
        remise_valeur,
        prix_vente,
        prix_installation,
        engagement_mois,
        image_url: (p.image_url as string) || null,
        tags,
        caracteristiques: {}, // Default empty
        est_produit_base: false,
        actif,
        destinations,
      };

      try {
        if (existing) {
          if (mode === 'upsert') {
            const { error } = await (isGlobalImport ? service : supabase)
              .from('catalogues_produits')
              .update(payload)
              .eq('id', existing.id);

            if (error) {
              errors.push(`Ligne ${rowNum}: ${error.message}`);
            } else {
              updated++;
            }
          } else {
            errors.push(`Ligne ${rowNum}: Doublon ignoré — le produit "${p.nom}" existe déjà`);
            skipped++;
          }
        } else {
          const { error } = await (isGlobalImport ? service : supabase).from('catalogues_produits').insert(payload);

          if (error) {
            errors.push(`Ligne ${rowNum}: ${error.message}`);
          } else {
            created++;
          }
        }
      } catch (err) {
        errors.push(`Ligne ${rowNum}: Erreur serveur`);
      }
    }

    return NextResponse.json({ success: true, created, updated, skipped, errors });

  } catch (error) {
    return NextResponse.json({ error: 'Erreur lors de l\'importation' }, { status: 500 });
  }
}
