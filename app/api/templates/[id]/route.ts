import { subTemplateFiles, removeSubTemplateFiles } from '@/lib/templates/sub-template-server';
import { organizationStoragePath } from '@/lib/security/storage-access';
import { CLIENT_TEMPLATE_COLUMNS, clientFileConfig, clientTemplate } from '@/lib/security/client-data';
import { NextRequest, NextResponse } from 'next/server';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { updateExpectedJsonStructureFromFields, generateMergedPrompt } from '@/lib/utils/prompt';
import { allowedSecteurs, resolveOrgContext } from '@/lib/auth/org-context';
import { withRequiredTemplateFields } from '@/lib/templates/required-fields';
import { conserverModeDirect } from '@/lib/templates/modeDirect';

interface RouteParams {
  params: Promise<{ id: string }>;
}

// GET - Récupérer un template
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const supabase = await createClient();

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const ctx = await resolveOrgContext(supabase, user);
    if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const db = user.app_metadata?.role === 'admin' ? createServiceClient() : supabase;
    const { data: template, error } = await db
      .from('proposition_templates')
      .select(CLIENT_TEMPLATE_COLUMNS)
      .eq('id', id)
      .eq('organization_id', ctx.organizationId)
      .in('secteur', allowedSecteurs(ctx))
      .single();

    if (error) {
      console.error('Erreur Supabase GET template:', error);
      return NextResponse.json({ error: 'Template introuvable' }, { status: 404 });
    }

    return NextResponse.json({ template: clientTemplate(template) });
  } catch (error) {
    console.error('Error fetching template:', error);
    return NextResponse.json(
      { error: 'Failed to fetch template' },
      { status: 500 }
    );
  }
}

// DELETE - Supprimer un template
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const supabase = await createClient();

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const ctx = await resolveOrgContext(supabase, user);
    if (!ctx) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (ctx.role !== 'owner' && !ctx.permissions.manage_templates) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // Récupérer le template pour connaître le fichier à nettoyer
    const { data: template } = await supabase
      .from('proposition_templates')
      .select('file_url')
      .eq('id', id)
      .eq('organization_id', ctx.organizationId)
      .in('secteur', allowedSecteurs(ctx))
      .single();
    if (!template) {
      return NextResponse.json({ error: 'Template introuvable' }, { status: 404 });
    }

    const annexFiles = await subTemplateFiles(id, ctx.organizationId);

    const { error } = await supabase
      .from('proposition_templates')
      .delete()
      .eq('id', id)
      .eq('organization_id', ctx.organizationId)
      .in('secteur', allowedSecteurs(ctx));

    if (error) {
      console.error('Erreur Supabase DELETE template:', error);
      return NextResponse.json({ error: 'Impossible de supprimer le template' }, { status: 500 });
    }

    await removeSubTemplateFiles(annexFiles, ctx.organizationId);

    // Nettoyage des données associées (best-effort : la ligne est déjà supprimée)

    // 1. Fichier dans le bucket Storage
    if (template?.file_url) {
      try {
        const urlParts = String(template.file_url).split('/templates/');
        if (urlParts.length > 1) {
          // `.remove()` rend une erreur au lieu de lever : sans ce controle,
          // un echec (RLS, fichier deja absent) passait totalement inapercu et
          // laissait un fichier orphelin en storage.
          const { error: removeError } = await supabase.storage
            .from('templates')
            .remove([decodeURIComponent(urlParts[1])]);
          if (removeError) {
            console.error('Fichier template non supprime du storage:', {
              templateId: id,
              path: decodeURIComponent(urlParts[1]),
              details: removeError.message,
            });
          }
        }
      } catch (err) {
        console.error('Erreur suppression fichier template:', err);
      }
    }

    // 2. Questions SP + objectifs SP (JSONB sur l'organisation, filtrés par template_id)
    try {
      const { data: org } = await createServiceClient().from('organizations')
        .select('sp_questions, preferences')
        .eq('id', ctx.organizationId)
        .single();

      if (org) {
        const questions = (org.sp_questions ?? []) as { template_id?: string }[];
        const remainingQuestions = questions.filter((q) => q.template_id !== id);

        const prefs = (org.preferences ?? {}) as Record<string, unknown>;
        const objectifs = Array.isArray(prefs.sp_objectifs_config)
          ? (prefs.sp_objectifs_config as { template_id?: string }[])
          : [];
        const remainingObjectifs = objectifs.filter((o) => o.template_id !== id);

        const updates: Record<string, unknown> = {};
        if (remainingQuestions.length !== questions.length) {
          updates.sp_questions = remainingQuestions;
        }
        if (remainingObjectifs.length !== objectifs.length) {
          updates.preferences = { ...prefs, sp_objectifs_config: remainingObjectifs };
        }

        if (Object.keys(updates).length > 0) {
          await createServiceClient().from('organizations')
            .update(updates)
            .eq('id', ctx.organizationId);
        }
      }
    } catch (err) {
      console.error('Erreur nettoyage réglages SP du template:', err);
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting template:', error);
    return NextResponse.json(
      { error: 'Failed to delete template' },
      { status: 500 }
    );
  }
}

// PATCH - Mettre à jour un template
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const supabase = await createClient();

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const ctx = await resolveOrgContext(supabase, user);
    if (!ctx) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (ctx.role !== 'owner' && !ctx.permissions.manage_templates) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const input = await request.json();
    const allowed = ['nom', 'description', 'file_url', 'file_name', 'file_type', 'file_size_mb', 'file_config', 'champs_actifs', 'merge_config', 'statut'];
    const body: Record<string, unknown> = Object.fromEntries(allowed.filter((key) => key in input).map((key) => [key, input[key]]));
    if (body.file_url && (typeof body.file_url !== 'string' || !organizationStoragePath(body.file_url, 'templates', ctx.organizationId))) {
      return NextResponse.json({ error: 'Fichier template invalide' }, { status: 400 });
    }
    const { data: current } = await createServiceClient().from('proposition_templates').select('*').eq('id', id).eq('organization_id', ctx.organizationId).in('secteur', allowedSecteurs(ctx)).single();
    if (!current) return NextResponse.json({ error: 'Template introuvable' }, { status: 404 });
    if (body.file_config !== undefined && body.file_config && typeof body.file_config === 'object' && !Array.isArray(body.file_config)) {
      const sanitizedConfig = clientFileConfig(body.file_config);
      const currentConfig = current.file_config && typeof current.file_config === 'object' && !Array.isArray(current.file_config)
        ? (current.file_config as Record<string, unknown>)
        : {};
      if (typeof currentConfig.claude_effort === 'string') {
        sanitizedConfig.claude_effort = currentConfig.claude_effort;
      }
      body.file_config = conserverModeDirect(sanitizedConfig, currentConfig);
    }
    if (body.champs_actifs !== undefined) {
      if (!Array.isArray(body.champs_actifs) || body.champs_actifs.some((field) => typeof field !== 'string')) return NextResponse.json({ error: 'Champs invalides' }, { status: 400 });
      body.champs_actifs = withRequiredTemplateFields(current.secteur ?? 'telephonie', body.champs_actifs as string[]);
      let prompt = updateExpectedJsonStructureFromFields(current.prompt_template ?? '', body.champs_actifs as string[], { prune: true });
      const merges = body.merge_config ?? current.merge_config;
      if (Array.isArray(merges) && merges.length > 1) prompt = generateMergedPrompt(prompt, merges);
      body.prompt_template = prompt;
    }

    // Si l'URL du fichier change, supprimer l'ancien fichier
    if (body.file_url) {
      try {
        // Récupérer l'ancien template
        const { data: oldTemplate } = await supabase
          .from('proposition_templates')
          .select('file_url')
          .eq('id', id)
          .eq('organization_id', ctx.organizationId)
          .single();

        if (oldTemplate?.file_url && oldTemplate.file_url !== body.file_url) {
          // Extraire le chemin du fichier depuis l'URL
          const urlParts = oldTemplate.file_url.split('/templates/');
          if (urlParts.length > 1) {
            const rawPath = urlParts[1];
            const filePath = decodeURIComponent(rawPath);
            console.log('Suppression de l\'ancien fichier (Client):', filePath);

            const { error: removeError } = await supabase.storage
              .from('templates')
              .remove([filePath]);
            if (removeError) {
              console.error('Ancien fichier template non supprime du storage:', {
                templateId: id,
                path: filePath,
                details: removeError.message,
              });
            }
          }
        }
      } catch (err) {
        console.error('Erreur nettoyage ancien fichier:', err);
        // On continue
      }
    }

    const { data: template, error } = await createServiceClient()
      .from('proposition_templates')
      .update(body)
      .eq('id', id)
      .eq('organization_id', ctx.organizationId)
      .select(CLIENT_TEMPLATE_COLUMNS)
      .single();

    if (error) {
      console.error('Erreur Supabase PATCH template:', error);
      return NextResponse.json({ error: 'Impossible de mettre à jour le template' }, { status: 500 });
    }

    return NextResponse.json({ success: true, template: clientTemplate(template) });
  } catch (error) {
    console.error('Error updating template:', error);
    return NextResponse.json(
      { error: 'Failed to update template' },
      { status: 500 }
    );
  }
}
