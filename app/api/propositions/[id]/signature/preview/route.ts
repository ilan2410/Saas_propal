import { NextRequest, NextResponse } from 'next/server';
import { rateLimit } from '@/lib/security/rate-limit';
import { credentialsFromSettings, isSignatureAvailable, loadDocusealSettings } from '@/lib/docuseal/settings';
import { DocusealError, renderDocxPreviewPdf } from '@/lib/docuseal/client';
import { resolveSignatureAccess } from '@/lib/docuseal/proposition-access';
import { loadSignatureDocumentContext, renderSignatureDocuments } from '@/lib/docuseal/proposition-documents';
import { previewSignatureLabels } from '@/lib/docuseal/signature-tags';
import { DocusignError, renderDocusignPreview } from '@/lib/docusign/client';
import { docusignCredentials, loadDocusignSettings } from '@/lib/docusign/settings';

export const maxDuration = 120;
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

/**
 * Le mode PDF est chargé dans une iframe : une erreur en JSON s'y afficherait
 * brute. On renvoie donc une petite page lisible ; le mode `meta` reste en JSON.
 */
function fail(message: string, status: number, asHtml: boolean, headers?: HeadersInit): NextResponse {
  if (!asHtml) return NextResponse.json({ error: message }, { status, headers });
  const html = `<!doctype html><html lang="fr"><meta charset="utf-8"><body style="margin:0;display:flex;height:100vh;align-items:center;justify-content:center;font:14px system-ui,sans-serif;color:#be123c;padding:24px;text-align:center">${escapeHtml(message)}</body></html>`;
  return new NextResponse(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...(headers as Record<string, string> | undefined) } });
}

// GET ?variant=<id>&document=main|<annexId>
//   (défaut)  PDF du fichier Word exact qui partira en signature (variante appliquée,
//             zone de signature rendue lisible), converti par le prestataire : même rendu
//             que le document signé. Servi depuis notre domaine pour l'iframe.
//   &meta=1   JSON { placement } : indique si un bloc « Bon pour accord » a été ajouté.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const meta = request.nextUrl.searchParams.get('meta') === '1';
  const html = !meta;

  const access = await resolveSignatureAccess(id);
  if (access instanceof NextResponse) return html ? fail('Accès refusé.', access.status, true) : access;
  const { ctx, proposition: parent, canSend, supabase, userId } = access;
  if (!canSend) return fail("Vous n'avez pas la permission d'envoyer en signature.", 403, html);

  const provider = request.nextUrl.searchParams.get('provider') ?? 'docuseal';
  if (provider !== 'docuseal' && provider !== 'docusign') return fail('Prestataire de signature invalide.', 400, html);
  const settings = provider === 'docuseal' ? await loadDocusealSettings(ctx.organizationId).catch(() => null) : null;
  const docusign = provider === 'docusign' ? await loadDocusignSettings(ctx.organizationId).catch(() => null) : null;
  if (!isSignatureAvailable(settings) && !docusign?.enabled) return fail('La signature électronique n’est pas activée pour votre compte.', 403, html);

  const document = request.nextUrl.searchParams.get('document') ?? 'main';
  if (document !== 'main' && !UUID_RE.test(document)) return fail('Document invalide', 400, html);

  // Seule la génération du PDF appelle le prestataire.
  if (!meta) {
    const limit = rateLimit(`signature-preview:${ctx.organizationId}`, 60, 10 * 60_000);
    if (!limit.allowed) return fail('Trop d’aperçus, réessayez plus tard.', 429, html, { 'Retry-After': String(limit.retryAfter) });
  }

  try {
    const context = await loadSignatureDocumentContext(supabase, ctx.organizationId, userId, parent, request.nextUrl.searchParams.get('variant'));
    if (context === 'variant_not_found') return fail('Variante introuvable', 404, html);
    const { template } = context;
    if (!template || template.file_type !== 'word') return fail('Seules les propositions Word peuvent être envoyées en signature.', 400, html);

    const annex = document === 'main' ? null : context.annexes.find((a) => a.id === document);
    if (document !== 'main' && (!annex || annex.file_type !== 'word')) return fail('Annexe introuvable', 404, html);

    const { documents, placement } = await renderSignatureDocuments(supabase, ctx, { ...context, template }, annex ? [annex] : [], document);
    const doc = documents[0];
    if (!doc) return fail('Document introuvable', 404, html);

    if (meta) {
      return NextResponse.json({ placement: placement ?? null, name: doc.name }, { headers: { 'Cache-Control': 'no-store' } });
    }

    const body = previewSignatureLabels(doc.buffer);
    const name = doc.name.replace(/[^\w. -]+/g, '_').slice(0, 120) || 'document.docx';
    const pdf = docusign
      ? await renderDocusignPreview(docusignCredentials(docusign), { name, buffer: body })
      : await renderDocxPreviewPdf(credentialsFromSettings(settings!), { name, docxBase64: Buffer.from(body).toString('base64') });

    return new NextResponse(Buffer.from(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'inline; filename="apercu.pdf"',
        // L'URL porte un identifiant d'ouverture : le navigateur réutilise le PDF
        // pendant la durée de la fenêtre (changement d'onglet).
        'Cache-Control': 'private, max-age=600',
      },
    });
  } catch (error) {
    console.error('Aperçu signature', error);
    if (error instanceof DocusignError) return fail(error.message, 502, html);
    if (error instanceof DocusealError) {
      const message = error.code === 'unauthorized'
        ? 'Clé API DocuSeal refusée : vérifiez la configuration de la signature.'
        : error.code === 'network' ? 'DocuSeal est injoignable, réessayez dans un instant.' : 'DocuSeal n’a pas pu générer l’aperçu.';
      return fail(message, 502, html);
    }
    const message = error instanceof Error && error.message.startsWith('Erreur Docxtemplater') ? error.message : 'Aperçu impossible';
    return fail(message, 500, html);
  }
}
