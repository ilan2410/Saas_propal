'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Download, FileText, Loader2, RotateCcw, Upload } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { SIGNATURE_PROVIDER_NAMES, type SignatureProvider } from '@/lib/signature-providers';

export interface PreviewDocument {
  /** 'main' pour la proposition, sinon l'id de l'annexe. */
  key: string;
  label: string;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  propositionId: string;
  provider: SignatureProvider;
  spVariantId?: string | null;
  documents: PreviewDocument[];
}

/**
 * Aperçu PDF produit par le prestataire sélectionné, avec des repères lisibles
 * à l'emplacement des champs de signature.
 */
export function SignaturePreviewDialog({ open, onOpenChange, propositionId, provider, spVariantId, documents }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92vh] flex-col sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Aperçu avant envoi</DialogTitle>
          <DialogDescription>
            Aperçu généré par {SIGNATURE_PROVIDER_NAMES[provider]}. Les repères « [ Signature du client ] » et « [ Paraphe ] » indiquent où le client signe ou paraphe.
          </DialogDescription>
        </DialogHeader>
        {/* Recréé à chaque ouverture (et au changement de variante) : état et PDF repartent de zéro. */}
        {open && <PreviewBody key={`${provider}:${spVariantId ?? ''}`} propositionId={propositionId} provider={provider} spVariantId={spVariantId} documents={documents} />}
      </DialogContent>
    </Dialog>
  );
}

function PreviewBody({ propositionId, provider, spVariantId, documents }: Omit<Props, 'open' | 'onOpenChange'>) {
  const [active, setActive] = useState('main');
  // Fait changer l'URL à chaque ouverture (pas de PDF périmé) mais pas pendant la
  // durée de la fenêtre : le navigateur réutilise le PDF déjà reçu au changement d'onglet.
  const [session] = useState(() => Date.now());
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [placements, setPlacements] = useState<Record<string, string | null>>({});
  const requestedMeta = useRef(new Set<string>());
  // Versions corrigées par le client (document → date d'import) ; `version` relance l'aperçu après un import.
  const [corrected, setCorrected] = useState<Record<string, string>>({});
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  const base = `/api/propositions/${propositionId}/signature/preview`;
  const query = useMemo(
    () => new URLSearchParams({ provider, document: active, ...(spVariantId ? { variant: spVariantId } : {}), t: `${session}-${version}` }),
    [provider, active, spVariantId, session, version],
  );
  const pdfSrc = `${base}?${query}`;

  // Indication « bloc ajouté automatiquement », sans appel au prestataire.
  useEffect(() => {
    const metaKey = `${active}:${version}`;
    if (requestedMeta.current.has(metaKey)) return;
    requestedMeta.current.add(metaKey);
    const params = new URLSearchParams(query);
    params.set('meta', '1');
    void fetch(`${base}?${params}`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data === 'object') setPlacements((prev) => ({ ...prev, [active]: typeof data.placement === 'string' ? data.placement : null }));
      })
      .catch(() => {});
  }, [active, query, base, version]);

  const wordBase = `/api/propositions/${propositionId}/signature/word`;
  const wordParams = (extra: Record<string, string> = {}) => new URLSearchParams({ ...(spVariantId ? { variant: spVariantId } : {}), ...extra });

  useEffect(() => {
    const params = new URLSearchParams({ ...(spVariantId ? { variant: spVariantId } : {}), meta: '1' });
    void fetch(`/api/propositions/${propositionId}/signature/word?${params}`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (data?.overrides) setCorrected(data.overrides); })
      .catch(() => {});
  }, [propositionId, spVariantId]);

  const upload = async (file: File) => {
    setBusy(true);
    setMessage(null);
    try {
      const body = new FormData();
      body.set('file', file);
      body.set('document', active);
      const res = await fetch(`${wordBase}?${wordParams()}`, { method: 'POST', body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Import impossible');
      setCorrected(data.overrides ?? {});
      setVersion((v) => v + 1);
      setMessage(data.placement === 'auto_block'
        ? { kind: 'info', text: 'Aucune zone de signature dans votre fichier : un bloc « Bon pour accord » a été ajouté en fin de document.' }
        : null);
    } catch (e) {
      setMessage({ kind: 'error', text: e instanceof Error ? e.message : 'Import impossible' });
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const revert = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`${wordBase}?${wordParams({ document: active })}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Suppression impossible');
      setCorrected(data.overrides ?? {});
      setVersion((v) => v + 1);
    } catch (e) {
      setMessage({ kind: 'error', text: e instanceof Error ? e.message : 'Suppression impossible' });
    } finally {
      setBusy(false);
    }
  };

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

      <div>
        <button
          type="button"
          onClick={() => setHelpOpen((v) => !v)}
          aria-expanded={helpOpen}
          className="inline-flex items-center gap-1 text-sm text-blue-700 hover:underline"
        >
          Une mise en page à corriger ? Cliquez ici.
          <ChevronDown className={cn('h-4 w-4 transition-transform', helpOpen && 'rotate-180')} />
        </button>
        {helpOpen && (
          <div className="mt-2 space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs text-gray-600">
              Un tableau coupé entre deux pages ou un grand blanc ? Vous pouvez retoucher le document dans Word, puis le renvoyer ici : c’est cette version corrigée qui sera envoyée en signature.
            </p>
            <ol className="list-decimal space-y-1 pl-5 text-xs text-gray-700">
              <li>Téléchargez le document Word.</li>
              <li>Corrigez la mise en page dans Word, et laissez les repères {'{{Signature…}}'} à leur place.</li>
              <li>Enregistrez, puis importez votre fichier corrigé : l’aperçu se met à jour.</li>
            </ol>
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild type="button" variant="outline" size="sm">
                <a href={`${wordBase}?${wordParams({ document: active })}`} download>
                  <Download className="h-4 w-4" /> Télécharger le Word
                </a>
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => fileInput.current?.click()}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Remplacer par ma version corrigée
              </Button>
              <input
                ref={fileInput}
                type="file"
                accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="hidden"
                onChange={(e) => { const file = e.target.files?.[0]; if (file) void upload(file); }}
              />
            </div>
          </div>
        )}
      </div>

      {corrected[active] && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-blue-50 px-3 py-2 text-xs text-blue-800">
          <span>Version corrigée importée le {new Date(corrected[active]).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} : elle est envoyée à la place du document généré, sans tenir compte des modifications faites depuis dans la proposition.</span>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void revert()}>
            <RotateCcw className="h-3.5 w-3.5" /> Revenir à la version générée
          </Button>
        </div>
      )}
      {message && (
        <p className={cn('rounded-md px-3 py-2 text-xs', message.kind === 'error' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-800')}>{message.text}</p>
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
    </>
  );
}
