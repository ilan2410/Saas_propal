import { NextRequest, NextResponse } from 'next/server';
import { rateLimit } from '@/lib/security/rate-limit';
import { resolveSignatureAccess } from '@/lib/docuseal/proposition-access';
import { loadSignatureDocumentContext, renderSignatureDocuments } from '@/lib/docuseal/proposition-documents';
import { deleteWordOverride, listWordOverrides, saveWordOverride } from '@/lib/docuseal/word-override';
import { MAX_WORD_UPLOAD_BYTES, validateWordUpload } from '@/lib/docuseal/word-upload';

export const maxDuration = 120;
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

type Params = { params: Promise<{ id: string }> };

function bad(error: string, status: number, headers?: HeadersInit) {
  return NextResponse.json({ error }, { status, headers });
}

/** Authentifie, vérifie le droit d'envoi et charge la proposition / variante demandées. */
async function resolve(request: NextRequest, id: string, document: string | null) {
  const access = await resolveSignatureAccess(id);
  if (access instanceof NextResponse) return access;
  if (!access.canSend) return bad("Vous n'avez pas la permission d'envoyer en signature.", 403);
  if (document !== null && document !== 'main' && !UUID_RE.test(document)) return bad('Document invalide', 400);

  const variantParam = request.nextUrl.searchParams.get('variant');
  if (variantParam && !UUID_RE.test(variantParam)) return bad('Variante invalide', 400);
  const context = await loadSignatureDocumentContext(access.supabase, access.ctx.organizationId, access.userId, access.proposition, variantParam);
  if (context === 'variant_not_found') return bad('Variante introuvable', 404);
  const { template } = context;
  if (!template || template.file_type !== 'word') return bad('Seules les propositions Word peuvent être envoyées en signature.', 400);
  const annex = document && document !== 'main' ? context.annexes.find((a) => a.id === document) : null;
  if (document && document !== 'main' && (!annex || annex.file_type !== 'word')) return bad('Annexe introuvable', 404);
  return { access, context: { ...context, template }, annex: annex ?? null, variantId: context.variant?.id ?? null };
}

// GET ?variant=<id>&meta=1                      → { overrides: { <document>: <date d'import> } }
// GET ?variant=<id>&document=<main|annexe>      → le Word qui partirait en signature (corrigé s'il existe)
//     &generated=1                              → la version générée, sans la correction
export async function GET(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const meta = request.nextUrl.searchParams.get('meta') === '1';
  const document = meta ? null : request.nextUrl.searchParams.get('document') ?? 'main';
  const resolved = await resolve(request, id, document);
  if (resolved instanceof NextResponse) return resolved;
  const { access, context, annex, variantId } = resolved;

  try {
    if (meta) {
      return NextResponse.json({ overrides: await listWordOverrides(access.ctx.organizationId, id, variantId) }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const limit = rateLimit(`signature-word:${access.ctx.organizationId}`, 60, 10 * 60_000);
    if (!limit.allowed) return bad('Trop de téléchargements, réessayez plus tard.', 429, { 'Retry-After': String(limit.retryAfter) });

    const generated = request.nextUrl.searchParams.get('generated') === '1';
    const { documents } = await renderSignatureDocuments(access.supabase, access.ctx, context, annex ? [annex] : [], document!, { ignoreCorrected: generated });
    const doc = documents[0];
    if (!doc) return bad('Document introuvable', 404);
    const name = doc.name.replace(/[^\w. -]+/g, '_').slice(0, 120) || 'document.docx';
    return new NextResponse(Buffer.from(doc.buffer), {
      headers: {
        'Content-Type': DOCX,
        'Content-Disposition': `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(doc.name)}`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error('Word signature (lecture)', error);
    return bad('Téléchargement impossible', 500);
  }
}

// POST multipart : document (main|annexe), variant (query), file (.docx corrigé)
export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  const document = (form?.get('document') as string | null) ?? 'main';
  if (!(file instanceof File)) return bad('Aucun fichier reçu.', 400);
  if (file.size > MAX_WORD_UPLOAD_BYTES) return bad(`Le fichier est trop volumineux (${MAX_WORD_UPLOAD_BYTES / 1024 / 1024} Mo maximum).`, 413);

  const resolved = await resolve(request, id, document);
  if (resolved instanceof NextResponse) return resolved;
  const { access, variantId } = resolved;

  const limit = rateLimit(`signature-word-upload:${access.ctx.organizationId}`, 30, 10 * 60_000);
  if (!limit.allowed) return bad('Trop d’imports, réessayez plus tard.', 429, { 'Retry-After': String(limit.retryAfter) });

  const bytes = new Uint8Array(await file.arrayBuffer());
  const invalid = validateWordUpload(bytes);
  if (invalid) return bad(invalid, 400);

  try {
    const { placement } = await saveWordOverride(access.ctx.organizationId, id, variantId, document, bytes);
    return NextResponse.json({ ok: true, placement, overrides: await listWordOverrides(access.ctx.organizationId, id, variantId) });
  } catch (error) {
    console.error('Word signature (import)', error);
    return bad('Import impossible', 500);
  }
}

// DELETE ?variant=<id>&document=<main|annexe> : retour à la version générée
export async function DELETE(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const document = request.nextUrl.searchParams.get('document') ?? 'main';
  const resolved = await resolve(request, id, document);
  if (resolved instanceof NextResponse) return resolved;
  const { access, variantId } = resolved;
  try {
    await deleteWordOverride(access.ctx.organizationId, id, variantId, document);
    return NextResponse.json({ ok: true, overrides: await listWordOverrides(access.ctx.organizationId, id, variantId) });
  } catch (error) {
    console.error('Word signature (suppression)', error);
    return bad('Suppression impossible', 500);
  }
}
