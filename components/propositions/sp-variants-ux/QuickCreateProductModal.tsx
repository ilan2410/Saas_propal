'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Plus, Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';
import type {
  CatalogueCategorie,
  CatalogueProduit,
  CatalogueSecteur,
  SpBureautiqueSpecs,
} from '@/types';
import type { FrameCategory } from './useEditableSpResumeController';

export interface QuickCreateCategoryConfig {
  frame: FrameCategory;
  categorie: CatalogueCategorie;
  type_frequence: 'mensuel' | 'unique';
  title: string;
  badgeLabel: string;
  priceLabel: string;
  showFas: boolean;
  showCopieurSpecs: boolean;
  showClicPrices: boolean;
}

export function resolveQuickCreateCategoryConfig(
  frameCategory: FrameCategory,
  secteur: CatalogueSecteur,
  customFrameLabel?: string,
): QuickCreateCategoryConfig {
  if (secteur === 'bureautique') {
    switch (frameCategory) {
      case 'materiel':
        return {
          frame: 'materiel',
          categorie: 'copieur',
          type_frequence: 'unique',
          title: 'Nouveau copieur / matériel',
          badgeLabel: customFrameLabel || 'Matériel / Copieurs',
          priceLabel: 'Prix unitaire HT (€)',
          showFas: false,
          showCopieurSpecs: true,
          showClicPrices: true,
        };
      case 'options':
        return {
          frame: 'options',
          categorie: 'equipement',
          type_frequence: 'unique',
          title: 'Nouvelle option / accessoire',
          badgeLabel: customFrameLabel || 'Options & Accessoires',
          priceLabel: 'Prix unitaire HT (€)',
          showFas: false,
          showCopieurSpecs: false,
          showClicPrices: false,
        };
      case 'mobile':
        return {
          frame: 'mobile',
          categorie: 'maintenance',
          type_frequence: 'mensuel',
          title: 'Nouveau contrat de maintenance',
          badgeLabel: customFrameLabel || 'Maintenance',
          priceLabel: 'Forfait mensuel HT (€ / mois)',
          showFas: false,
          showCopieurSpecs: false,
          showClicPrices: true,
        };
      case 'fixe':
        return {
          frame: 'fixe',
          categorie: 'copieur',
          type_frequence: 'mensuel',
          title: 'Nouvelle location copieur',
          badgeLabel: customFrameLabel || 'Copieurs (mensuel)',
          priceLabel: 'Prix mensuel HT (€ / mois)',
          showFas: false,
          showCopieurSpecs: true,
          showClicPrices: true,
        };
      case 'internet':
        return {
          frame: 'internet',
          categorie: 'logiciel',
          type_frequence: 'mensuel',
          title: 'Nouveau logiciel / solution GED',
          badgeLabel: customFrameLabel || 'Logiciels & Cloud',
          priceLabel: 'Abonnement mensuel HT (€ / mois)',
          showFas: false,
          showCopieurSpecs: false,
          showClicPrices: false,
        };
      case 'cadeaux':
        return {
          frame: 'cadeaux',
          categorie: 'cadeau',
          type_frequence: 'unique',
          title: 'Nouveau cadeau',
          badgeLabel: customFrameLabel || 'Cadeaux',
          priceLabel: 'Montant HT (€)',
          showFas: false,
          showCopieurSpecs: false,
          showClicPrices: false,
        };
    }
  }

  switch (frameCategory) {
    case 'mobile':
      return {
        frame: 'mobile',
        categorie: 'mobile',
        type_frequence: 'mensuel',
        title: 'Nouveau forfait mobile',
        badgeLabel: customFrameLabel || 'Mobile',
        priceLabel: 'Prix mensuel HT (€ / mois)',
        showFas: true,
        showCopieurSpecs: false,
        showClicPrices: false,
      };
    case 'fixe':
      return {
        frame: 'fixe',
        categorie: 'fixe',
        type_frequence: 'mensuel',
        title: 'Nouveau produit fixe',
        badgeLabel: customFrameLabel || 'Fixe',
        priceLabel: 'Prix mensuel HT (€ / mois)',
        showFas: true,
        showCopieurSpecs: false,
        showClicPrices: false,
      };
    case 'internet':
      return {
        frame: 'internet',
        categorie: 'internet',
        type_frequence: 'mensuel',
        title: 'Nouveau produit internet',
        badgeLabel: customFrameLabel || 'Internet',
        priceLabel: 'Prix mensuel HT (€ / mois)',
        showFas: true,
        showCopieurSpecs: false,
        showClicPrices: false,
      };
    case 'materiel':
    case 'options':
      return {
        frame: 'materiel',
        categorie: 'equipement',
        type_frequence: 'unique',
        title: 'Nouveau matériel / équipement',
        badgeLabel: customFrameLabel || 'Matériel',
        priceLabel: 'Prix unitaire HT (€)',
        showFas: true,
        showCopieurSpecs: false,
        showClicPrices: false,
      };
    case 'cadeaux':
      return {
        frame: 'cadeaux',
        categorie: 'cadeau',
        type_frequence: 'unique',
        title: 'Nouveau cadeau',
        badgeLabel: customFrameLabel || 'Cadeaux',
        priceLabel: 'Montant HT (€)',
        showFas: false,
        showCopieurSpecs: false,
        showClicPrices: false,
      };
  }
}

export function getSectorFrameChoices(
  secteur: CatalogueSecteur,
): Array<{ frame: FrameCategory; label: string }> {
  if (secteur === 'bureautique') {
    return [
      { frame: 'materiel', label: 'Matériel / Copieur' },
      { frame: 'options', label: 'Options & Accessoires' },
      { frame: 'mobile', label: 'Maintenance' },
      { frame: 'fixe', label: 'Copieurs (mensuel)' },
      { frame: 'internet', label: 'Logiciel / Cloud' },
      { frame: 'cadeaux', label: 'Cadeau' },
    ];
  }
  return [
    { frame: 'mobile', label: 'Mobile' },
    { frame: 'fixe', label: 'Fixe' },
    { frame: 'internet', label: 'Internet' },
    { frame: 'materiel', label: 'Matériel' },
    { frame: 'cadeaux', label: 'Cadeau' },
  ];
}

export interface QuickCreateProductModalProps {
  open: boolean;
  onClose: () => void;
  secteur: CatalogueSecteur;
  /** Si fourni, verrouille automatiquement la catégorie sur la fenêtre d'origine. */
  lockedFrameCategory?: FrameCategory;
  frameLabel?: string;
  initialName?: string;
  defaultFournisseur?: string;
  onProductCreated: (product: CatalogueProduit) => void;
}

export function QuickCreateProductModal({
  open,
  onClose,
  secteur,
  lockedFrameCategory,
  frameLabel,
  initialName = '',
  defaultFournisseur = '',
  onProductCreated,
}: QuickCreateProductModalProps) {
  const defaultFrame: FrameCategory = lockedFrameCategory ?? (secteur === 'bureautique' ? 'materiel' : 'mobile');
  const [selectedFrame, setSelectedFrame] = useState<FrameCategory>(defaultFrame);
  const [nom, setNom] = useState(initialName);
  const [prix, setPrix] = useState('');
  const [fournisseur, setFournisseur] = useState(defaultFournisseur);
  const [description, setDescription] = useState('');
  const [prixInstallation, setPrixInstallation] = useState('');
  const [modeFas, setModeFas] = useState<'fixe_par_selection' | 'multiplie_par_quantite'>('fixe_par_selection');
  const [bureautiqueSpecs, setBureautiqueSpecs] = useState<SpBureautiqueSpecs>({
    format: '',
    couleur: '',
    vitesse_ppm: '',
    prix_clic_nb: '',
    prix_clic_couleur: '',
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setSelectedFrame(lockedFrameCategory ?? (secteur === 'bureautique' ? 'materiel' : 'mobile'));
    setNom(initialName);
    setPrix('');
    setFournisseur(defaultFournisseur);
    setDescription('');
    setPrixInstallation('');
    setModeFas('fixe_par_selection');
    setBureautiqueSpecs({
      format: '',
      couleur: '',
      vitesse_ppm: '',
      prix_clic_nb: '',
      prix_clic_couleur: '',
    });
    setError('');
  }, [open, lockedFrameCategory, secteur, initialName, defaultFournisseur]);

  if (!open || typeof document === 'undefined') return null;

  const activeFrame = lockedFrameCategory ?? selectedFrame;
  const cfg = resolveQuickCreateCategoryConfig(
    activeFrame,
    secteur,
    lockedFrameCategory ? frameLabel : undefined,
  );
  const frameChoices = getSectorFrameChoices(secteur);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedNom = nom.trim();
    if (!trimmedNom) {
      setError('Veuillez renseigner le nom du produit.');
      return;
    }

    const normalizedPrix = prix.trim() === '' ? 0 : Number(prix.replace(',', '.'));
    if (!Number.isFinite(normalizedPrix) || normalizedPrix < 0) {
      setError('Veuillez saisir un prix HT valide.');
      return;
    }

    const normalizedFas =
      cfg.showFas && prixInstallation.trim() !== ''
        ? Number(prixInstallation.replace(',', '.'))
        : null;
    if (normalizedFas !== null && (!Number.isFinite(normalizedFas) || normalizedFas < 0)) {
      setError('Veuillez saisir un montant FAS valide.');
      return;
    }

    const caracteristiques: Record<string, string> = {};
    if (cfg.showCopieurSpecs) {
      if (bureautiqueSpecs.format?.trim()) caracteristiques.format = bureautiqueSpecs.format.trim();
      if (bureautiqueSpecs.couleur?.trim()) caracteristiques.couleur = bureautiqueSpecs.couleur.trim();
      if (bureautiqueSpecs.vitesse_ppm?.trim()) caracteristiques.vitesse_ppm = bureautiqueSpecs.vitesse_ppm.trim();
    }
    if (cfg.showClicPrices) {
      if (bureautiqueSpecs.prix_clic_nb?.trim()) {
        caracteristiques.prix_clic_nb = bureautiqueSpecs.prix_clic_nb.trim().replace(',', '.');
      }
      if (bureautiqueSpecs.prix_clic_couleur?.trim()) {
        caracteristiques.prix_clic_couleur = bureautiqueSpecs.prix_clic_couleur.trim().replace(',', '.');
      }
    }

    const payload = {
      secteur_catalogue: secteur,
      categorie: cfg.categorie,
      nom: trimmedNom,
      description: description.trim() || null,
      fournisseur: fournisseur.trim() || null,
      type_frequence: cfg.type_frequence,
      mode_fas: cfg.showFas ? modeFas : 'fixe_par_selection',
      prix_mensuel: cfg.type_frequence === 'mensuel' ? normalizedPrix : null,
      prix_vente: cfg.type_frequence === 'unique' ? normalizedPrix : null,
      prix_installation: normalizedFas && normalizedFas > 0 ? normalizedFas : null,
      caracteristiques,
      actif: true,
    };

    setIsSubmitting(true);
    setError('');
    try {
      const res = await fetch('/api/catalogue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || 'Impossible de créer le produit');
      }

      const createdProduct = json.produit as CatalogueProduit;
      toast.success(`Produit « ${createdProduct.nom} » créé et ajouté à la SP`);
      onProductCreated(createdProduct);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la création du produit');
    } finally {
      setIsSubmitting(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose();
      }}
    >
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-xs" />

      <div className="relative z-10 w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
        {/* En-tête */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/80 px-5 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-100 text-blue-600">
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 truncate">{cfg.title}</h3>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="inline-flex items-center rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700 border border-blue-200">
                  {cfg.badgeLabel}
                </span>
                <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                  {secteur === 'bureautique' ? 'Mode Bureautique' : 'Mode Téléphonie'}
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-600 transition-colors"
            aria-label="Fermer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Formulaire */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
          {!lockedFrameCategory && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Catégorie de destination
              </label>
              <div className="flex flex-wrap gap-1.5">
                {frameChoices.map((choice) => {
                  const active = selectedFrame === choice.frame;
                  return (
                    <button
                      key={choice.frame}
                      type="button"
                      onClick={() => setSelectedFrame(choice.frame)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                        active
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {choice.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nom du produit <span className="text-red-500">*</span>
              </label>
              <input
                autoFocus
                type="text"
                value={nom}
                onChange={(e) => setNom(e.target.value)}
                placeholder={
                  secteur === 'bureautique'
                    ? cfg.categorie === 'copieur'
                      ? 'Ex : Ricoh IM C3010'
                      : cfg.categorie === 'maintenance'
                        ? 'Ex : Contrat Maintenance Omnium'
                        : 'Ex : Solution GED Zeendoc'
                    : cfg.categorie === 'mobile'
                      ? 'Ex : Forfait Mobile Pro 100 Go 5G'
                      : cfg.categorie === 'internet'
                        ? 'Ex : Fibre Dédiée FTTO 1 Gb/s'
                        : 'Ex : Poste Yealink T54W'
                }
                className="w-full h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {cfg.priceLabel} <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={prix}
                onChange={(e) => setPrix(e.target.value)}
                placeholder="0,00"
                className="w-full h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {secteur === 'bureautique' ? 'Marque / Fournisseur' : 'Fournisseur / Opérateur'}
              </label>
              <input
                type="text"
                value={fournisseur}
                onChange={(e) => setFournisseur(e.target.value)}
                placeholder={secteur === 'bureautique' ? 'Ex : Ricoh, Canon, Konica…' : 'Ex : Orange, Bouygues, SFR…'}
                className="w-full h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          {/* Champs FAS (Téléphonie) */}
          {cfg.showFas && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    FAS / Frais d&apos;installation HT (€)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={prixInstallation}
                    onChange={(e) => setPrixInstallation(e.target.value)}
                    placeholder="0,00 (optionnel)"
                    className="w-full h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Mode de calcul FAS
                  </label>
                  <select
                    value={modeFas}
                    onChange={(e) =>
                      setModeFas(e.target.value as 'fixe_par_selection' | 'multiplie_par_quantite')
                    }
                    className="w-full h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="fixe_par_selection">Fixe (1 fois par ligne)</option>
                    <option value="multiplie_par_quantite">Multiplié par la quantité</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* Champs spécifiques Bureautique : Specs copieur + Coûts copie */}
          {(cfg.showCopieurSpecs || cfg.showClicPrices) && (
            <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-3 space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-indigo-800">
                Paramètres Bureautique
              </p>

              {cfg.showCopieurSpecs && (
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Format
                    </label>
                    <select
                      value={bureautiqueSpecs.format ?? ''}
                      onChange={(e) =>
                        setBureautiqueSpecs((prev) => ({ ...prev, format: e.target.value }))
                      }
                      className="w-full h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900"
                    >
                      <option value="">Non défini</option>
                      <option value="A3">A3</option>
                      <option value="A4">A4</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Impression
                    </label>
                    <select
                      value={bureautiqueSpecs.couleur ?? ''}
                      onChange={(e) =>
                        setBureautiqueSpecs((prev) => ({ ...prev, couleur: e.target.value }))
                      }
                      className="w-full h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900"
                    >
                      <option value="">Non défini</option>
                      <option value="Couleur">Couleur</option>
                      <option value="Noir & Blanc">Noir &amp; Blanc</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Vitesse (ppm)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={bureautiqueSpecs.vitesse_ppm ?? ''}
                      onChange={(e) =>
                        setBureautiqueSpecs((prev) => ({ ...prev, vitesse_ppm: e.target.value }))
                      }
                      placeholder="Ex : 30"
                      className="w-full h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                    />
                  </div>
                </div>
              )}

              {cfg.showClicPrices && (
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Coût copie N&amp;B (€ HT / clic)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.0001"
                      value={bureautiqueSpecs.prix_clic_nb ?? ''}
                      onChange={(e) =>
                        setBureautiqueSpecs((prev) => ({ ...prev, prix_clic_nb: e.target.value }))
                      }
                      placeholder="Ex : 0.005"
                      className="w-full h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 tabular-nums"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Coût copie Couleur (€ HT / clic)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.0001"
                      value={bureautiqueSpecs.prix_clic_couleur ?? ''}
                      onChange={(e) =>
                        setBureautiqueSpecs((prev) => ({
                          ...prev,
                          prix_clic_couleur: e.target.value,
                        }))
                      }
                      placeholder="Ex : 0.045"
                      className="w-full h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 tabular-nums"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Description courte */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Description courte (optionnel)
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ex : Appels illimités + 100 Go data UE…"
              className="w-full h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 transition-colors"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Création…
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5" />
                  Créer et ajouter à la SP
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
