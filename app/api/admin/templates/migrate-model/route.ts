import { NextRequest, NextResponse } from 'next/server';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { CLAUDE_MODELS, DEFAULT_CLAUDE_MODEL, isDeepSeekSaModel } from '@/lib/ai/claude-models';

/**
 * Bascule en masse des templates vers un modèle Claude : aperçu (GET) puis
 * application (POST). Seule la colonne `claude_model` est modifiée : l'effort de
 * raisonnement (file_config.claude_effort) et le reste de la config sont intacts.
 * Le modèle cible doit appartenir à CLAUDE_MODELS ; par défaut, le modèle par défaut.
 * Les templates DeepSeek sont conservés, sauf demande explicite.
 */

/** Taille des pages de lecture et des lots d'ids (limite de longueur d'URL). */
const PAGE_SIZE = 1000;
const BATCH_SIZE = 100;

type Template = { id: string; claude_model: string | null };

async function requireAdmin() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || user.app_metadata?.role !== 'admin') return null;
  return user;
}

function resolveTarget(raw: unknown): string | null {
  const target = typeof raw === 'string' && raw ? raw : DEFAULT_CLAUDE_MODEL;
  return CLAUDE_MODELS.some((model) => model.value === target) ? target : null;
}

/**
 * Templates à basculer (modèle différent de la cible, ou non renseigné) et nombre
 * de templates DeepSeek laissés de côté. Le tri se fait ici : PostgREST refuse un
 * filtre `or` sur la colonne modifiée par un UPDATE, l'écriture vise donc des ids.
 */
async function findTemplates(
  service: ReturnType<typeof createServiceClient>,
  target: string,
  includeDeepSeek: boolean,
) {
  const aBasculer: Template[] = [];
  let deepSeekConserves = 0;
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await service
      .from('proposition_templates')
      .select('id, claude_model')
      .order('id')
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    for (const row of (data ?? []) as Template[]) {
      if (row.claude_model === target) continue;
      if (!includeDeepSeek && row.claude_model && isDeepSeekSaModel(row.claude_model)) deepSeekConserves += 1;
      else aBasculer.push(row);
    }
    if ((data?.length ?? 0) < PAGE_SIZE) return { aBasculer, deepSeekConserves };
  }
}

export async function GET(request: NextRequest) {
  if (!(await requireAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });

  const target = resolveTarget(request.nextUrl.searchParams.get('target'));
  if (!target) return NextResponse.json({ error: 'Modèle inconnu' }, { status: 400 });
  const includeDeepSeek = request.nextUrl.searchParams.get('includeDeepSeek') === 'true';

  try {
    const { aBasculer, deepSeekConserves } = await findTemplates(createServiceClient(), target, includeDeepSeek);
    const parModele: Record<string, number> = {};
    for (const row of aBasculer) {
      const key = row.claude_model || '(non renseigné)';
      parModele[key] = (parModele[key] ?? 0) + 1;
    }
    return NextResponse.json({ target, includeDeepSeek, total: aBasculer.length, parModele, deepSeekConserves });
  } catch (error) {
    const details = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: 'Aperçu impossible', details }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  if (!(await requireAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });

  const body = (await request.json().catch(() => ({}))) as {
    target?: unknown; confirm?: unknown; includeDeepSeek?: unknown;
  };
  if (body.confirm !== true) return NextResponse.json({ error: 'Confirmation requise' }, { status: 400 });

  const target = resolveTarget(body.target);
  if (!target) return NextResponse.json({ error: 'Modèle inconnu' }, { status: 400 });

  let modifies = 0;
  try {
    const service = createServiceClient();
    const { aBasculer } = await findTemplates(service, target, body.includeDeepSeek === true);
    for (let i = 0; i < aBasculer.length; i += BATCH_SIZE) {
      const { data, error } = await service
        .from('proposition_templates')
        .update({ claude_model: target })
        .in('id', aBasculer.slice(i, i + BATCH_SIZE).map((row) => row.id))
        .select('id');
      if (error) throw new Error(error.message);
      modifies += data?.length ?? 0;
    }
  } catch (error) {
    console.error('Bascule des templates impossible:', error);
    const details = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: 'Bascule impossible', details, modifies }, { status: 500 });
  }
  return NextResponse.json({ target, modifies });
}
