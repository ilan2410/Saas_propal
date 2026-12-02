import 'server-only';
import { createServiceClient } from '@/lib/supabase/server';
import { applySignatureTags, hasSignatureTag, type SignaturePlacement } from './signature-tags';
import { overrideFolder, overrideKey } from './word-upload';

// Word corrigé par le client (téléchargé, retouché, réimporté) : il remplace le document
// généré dans l'aperçu et l'envoi en signature, jusqu'à ce que le client revienne à la
// version générée. Stocké dans le bucket des pièces jointes (Supabase), sans table dédiée.

const BUCKET = 'proposition-attachments';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export interface WordOverride {
  buffer: Uint8Array;
}

/** Le fichier corrigé, ou null s'il n'y en a pas. */
export async function loadWordOverride(organizationId: string, propositionId: string, variantId: string | null, document: string): Promise<WordOverride | null> {
  const { data, error } = await createServiceClient().storage.from(BUCKET).download(overrideKey(organizationId, propositionId, variantId, document));
  if (error || !data) return null;
  return { buffer: new Uint8Array(await data.arrayBuffer()) };
}

/**
 * Enregistre le Word corrigé (remplace le précédent). Sans zone de signature, la proposition
 * principale reçoit le bloc « Bon pour accord » ; une annexe reste telle quelle.
 */
export async function saveWordOverride(
  organizationId: string, propositionId: string, variantId: string | null, document: string, docx: Uint8Array,
): Promise<{ placement: SignaturePlacement | null }> {
  let body = docx;
  let placement: SignaturePlacement | null = hasSignatureTag(docx) ? 'placeholder' : null;
  if (!placement && document === 'main') {
    const tagged = applySignatureTags(docx);
    body = tagged.buffer;
    placement = tagged.placement;
  }
  const { error } = await createServiceClient().storage.from(BUCKET)
    .upload(overrideKey(organizationId, propositionId, variantId, document), Buffer.from(body), { contentType: DOCX, upsert: true });
  if (error) throw error;
  return { placement };
}

export async function deleteWordOverride(organizationId: string, propositionId: string, variantId: string | null, document: string): Promise<void> {
  const { error } = await createServiceClient().storage.from(BUCKET).remove([overrideKey(organizationId, propositionId, variantId, document)]);
  if (error) throw error;
}

/** Documents (clé → date d'import ISO) qui ont une version corrigée pour cette variante. */
export async function listWordOverrides(organizationId: string, propositionId: string, variantId: string | null): Promise<Record<string, string>> {
  const prefix = `${variantId ?? 'base'}-`;
  const { data, error } = await createServiceClient().storage.from(BUCKET).list(overrideFolder(organizationId, propositionId), { limit: 100 });
  if (error) throw error;
  const result: Record<string, string> = {};
  for (const file of data ?? []) {
    if (!file.name.startsWith(prefix) || !file.name.endsWith('.docx')) continue;
    result[file.name.slice(prefix.length, -'.docx'.length)] = file.updated_at ?? file.created_at ?? new Date().toISOString();
  }
  return result;
}
