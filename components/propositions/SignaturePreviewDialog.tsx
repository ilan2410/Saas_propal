'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

export interface PreviewDocument {
  /** 'main' pour la proposition, sinon l'id de l'annexe. */
  key: string;
  label: string;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  propositionId: string;
  spVariantId?: string | null;
  documents: PreviewDocument[];
}

/**
 * Aperçu des fichiers Word exacts qui partiront en signature (même génération que
 * l'envoi). Le PDF est produit par DocuSeal, qui convertit le Word comme pour la
 * signature : l'aperçu reflète donc le document réellement signé.
 */
export function SignaturePreviewDialog({ open, onOpenChange, propositionId, spVariantId, documents }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92vh] flex-col sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Aperçu avant envoi</DialogTitle>
          <DialogDescription>
            Documents Word tels qu’ils partiront en signature. La zone de signature est indiquée par « [ Signature du client ] », les paraphes par « [ Paraphe ] ».
          </DialogDescription>
        </DialogHeader>
        {/* Recréé à chaque ouverture (et au changement de variante) : état et PDF repartent de zéro. */}
        <PreviewBody key={spVariantId ?? 'none'} propositionId={propositionId} spVariantId={spVariantId} documents={documents} />
      </DialogContent>
    </Dialog>
  );
}

function PreviewBody({ propositionId, spVariantId, documents }: Omit<Props, 'open' | 'onOpenChange'>) {
  const [active, setActive] = useState('main');
  // Fait changer l'URL à chaque ouverture (pas de PDF périmé) mais pas pendant la
  // durée de la fenêtre : le navigateur réutilise le PDF déjà reçu au changement d'onglet.
  const [session] = useState(() => Date.now());
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [placements, setPlacements] = useState<Record<string, string | null>>({});
  const requestedMeta = useRef(new Set<string>());

  const base = `/api/propositions/${propositionId}/signature/preview`;
  const query = useMemo(
    () => new URLSearchParams({ document: active, ...(spVariantId ? { variant: spVariantId } : {}), t: String(session) }),
    [active, spVariantId, session],
  );
  const pdfSrc = `${base}?${query}`;

  // Indication « bloc ajouté automatiquement » : appel léger, sans DocuSeal.
  useEffect(() => {
    if (requestedMeta.current.has(active)) return;
    requestedMeta.current.add(active);
    const params = new URLSearchParams(query);
    params.set('meta', '1');
    void fetch(`${base}?${params}`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data === 'object') setPlacements((prev) => ({ ...prev, [active]: typeof data.placement === 'string' ? data.placement : null }));
      })
      .catch(() => {});
  }, [active, query, base]);

  const loading = loadedSrc !== pdfSrc;
  const activeLabel = documents.find((d) => d.key === active)?.label ?? 'Document';

  return (
    <>
      {documents.length > 1 && (
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Documents envoyés">
          {documents.map((doc) => (
            <button
              key={doc.key}
              type="button"
              role="tab"
              aria-selected={active === doc.key}
              onClick={() => setActive(doc.key)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm transition-colors',
                active === doc.key ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-gray-200 text-gray-700 hover:bg-gray-50',
              )}
            >
              <FileText className="h-3.5 w-3.5" /> {doc.label}
            </button>
          ))}
        </div>
      )}

      {active === 'main' && placements.main === 'auto_block' && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Le modèle ne contient pas la variable {'{{signature_client}}'} : un bloc « Bon pour accord » a été ajouté en fin de document.
        </p>
      )}

      <div className="relative h-[70vh]">
        <iframe
          key={pdfSrc}
          src={pdfSrc}
          title={activeLabel}
          onLoad={() => setLoadedSrc(pdfSrc)}
          className="h-full w-full rounded-md border border-slate-200 bg-white"
        />
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 rounded-md bg-white text-sm text-gray-600">
            <Loader2 className="h-4 w-4 animate-spin" /> Génération de l’aperçu…
          </div>
        )}
      </div>
      <p className="shrink-0 text-xs text-slate-500">Aperçu généré par DocuSeal : c’est le rendu du document qui sera signé.</p>
    </>
  );
}
