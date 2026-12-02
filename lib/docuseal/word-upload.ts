import PizZip from 'pizzip';

/** Taille maximale d'un Word corrigé importé par le client. */
export const MAX_WORD_UPLOAD_BYTES = 15 * 1024 * 1024;
const MAX_ENTRIES = 2000;
const MAX_DOCUMENT_XML_CHARS = 50 * 1024 * 1024;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Message d'erreur affichable, ou null si le fichier est un .docx acceptable. */
export function validateWordUpload(bytes: Uint8Array): string | null {
  if (bytes.length === 0) return 'Le fichier est vide.';
  if (bytes.length > MAX_WORD_UPLOAD_BYTES) return `Le fichier est trop volumineux (${MAX_WORD_UPLOAD_BYTES / 1024 / 1024} Mo maximum).`;
  const invalid = 'Le fichier doit être un document Word (.docx).';
  try {
    const zip = new PizZip(bytes);
    const names = Object.keys(zip.files);
    if (names.length > MAX_ENTRIES) return invalid;
    if (!zip.file('[Content_Types].xml') || !zip.file('word/document.xml')) return invalid;
    if (names.some((n) => /vbaProject\.bin$/i.test(n))) return 'Les documents avec macros ne sont pas acceptés : enregistrez-le au format .docx.';
    if (zip.file('word/document.xml')!.asText().length > MAX_DOCUMENT_XML_CHARS) return 'Le document est trop volumineux.';
    return null;
  } catch {
    return invalid;
  }
}

function assertId(value: string, label: string): string {
  if (!UUID_RE.test(value)) throw new Error(`${label} invalide`);
  return value;
}

export function overrideFolder(organizationId: string, propositionId: string): string {
  return `${assertId(organizationId, 'organisation')}/${assertId(propositionId, 'proposition')}/signature-word`;
}

/** `document` : 'main' ou l'id d'une annexe ; `variantId` : variante de la proposition, ou null. */
export function overrideKey(organizationId: string, propositionId: string, variantId: string | null, document: string): string {
  const doc = document === 'main' ? 'main' : assertId(document, 'document');
  const variant = variantId === null ? 'base' : assertId(variantId, 'variante');
  return `${overrideFolder(organizationId, propositionId)}/${variant}-${doc}.docx`;
}
