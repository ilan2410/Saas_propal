'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Plus, Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';
import { CopieurSpecsFields, DEFAULT_COPIEUR_SPECS } from '@/components/catalogue/CopieurSpecsFields';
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
  namePlaceholder: string;
  fournisseurLabel: string;
  fournisseurPlaceholder: string;
  descriptionPlaceholder: string;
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
          namePlaceholder: 'Ex : Ricoh IM C3010',
          fournisseurLabel: 'Marque / Fournisseur',
          fournisseurPlaceholder: 'Ex : Ricoh, Canon, Konica Minolta…',
          descriptionPlaceholder: 'Ex : Copieur multifonction A3 couleur 30 ppm…',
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
          namePlaceholder: 'Ex : Meuble copieur, module de finition…',
          fournisseurLabel: 'Marque / Fournisseur',
          fournisseurPlaceholder: 'Ex : Ricoh, Canon, Konica Minolta…',
          descriptionPlaceholder: 'Ex : Module de finition agrafage, 4 bacs…',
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
          namePlaceholder: 'Ex : Contrat Maintenance Tout Inclus',
          fournisseurLabel: 'Fournisseur',
          fournisseurPlaceholder: 'Ex : Ricoh, Canon, Konica Minolta…',
          descriptionPlaceholder: 'Ex : Pièces, main d’œuvre et déplacements inclus…',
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
          namePlaceholder: 'Ex : Location Konica Bizhub C300i',
          fournisseurLabel: 'Marque / Fournisseur',
          fournisseurPlaceholder: 'Ex : Ricoh, Canon, Konica Minolta…',
          descriptionPlaceholder: 'Ex : Location 48 mois, maintenance incluse…',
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
          namePlaceholder: 'Ex : GED Zeendoc, dématérialisation factures…',
          fournisseurLabel: 'Éditeur / Fournisseur',
          fournisseurPlaceholder: 'Ex : Zeendoc, Yooz, Docaposte…',
          descriptionPlaceholder: 'Ex : GED + workflow de validation factures…',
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
          namePlaceholder: 'Ex : PC portable HP, Tablette iPad…',
          fournisseurLabel: 'Marque / Fournisseur',
          fournisseurPlaceholder: 'Ex : Apple, HP, Lenovo…',
          descriptionPlaceholder: 'Ex : Offert pour toute location 48 mois…',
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
        namePlaceholder: 'Ex : Forfait Mobile Pro 100 Go 5G',
        fournisseurLabel: 'Opérateur / Fournisseur',
        fournisseurPlaceholder: 'Ex : Orange, SFR, Bouygues…',
        descriptionPlaceholder: 'Ex : Appels/SMS/MMS illimités + 100 Go 5G…',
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
        namePlaceholder: 'Ex : Ligne Fixe Pro + Trunk SIP 10 canaux',
        fournisseurLabel: 'Opérateur / Fournisseur',
        fournisseurPlaceholder: 'Ex : Orange, SFR, Coriolis…',
        descriptionPlaceholder: 'Ex : Appels illimités vers fixes et mobiles…',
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
        namePlaceholder: 'Ex : Fibre Dédiée FTTO 1 Gb/s',
        fournisseurLabel: 'Opérateur / Fournisseur',
        fournisseurPlaceholder: 'Ex : Orange, SFR, Adista…',
        descriptionPlaceholder: 'Ex : Fibre pro 1 Gb/s, IP fixe, GTR 4h…',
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
        namePlaceholder: 'Ex : Poste Yealink T54W, Switch TP-Link…',
        fournisseurLabel: 'Marque / Fournisseur',
        fournisseurPlaceholder: 'Ex : Yealink, TP-Link, Cisco…',
        descriptionPlaceholder: 'Ex : Téléphone IP Wi-Fi, écran couleur, PoE…',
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
        namePlaceholder: 'Ex : iPhone 16, TV Samsung 55"…',
        fournisseurLabel: 'Marque / Fournisseur',
        fournisseurPlaceholder: 'Ex : Apple, Samsung…',
        descriptionPlaceholder: 'Ex : Offert pour toute souscription 24 mois…',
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

export function mapCatalogueCategorieToFrame(
  categorie: string,
  secteur: CatalogueSecteur,
  typeFacturation?: 'mensuel' | 'unique' | 'tous',
): FrameCategory | undefined {
  const cat = categorie.trim().toLowerCase();
  if (secteur === 'bureautique') {
    if (cat === 'copieur') return typeFacturation === 'mensuel' ? 'fixe' : 'materiel';
    if (cat === 'equipement' || cat === 'installation') return 'options';
    if (cat === 'maintenance' || cat === 'mobile') return 'mobile';
    if (cat === 'logiciel' || cat === 'internet') return 'internet';
    if (cat === 'fixe') return 'fixe';
    if (cat === 'cadeau') return 'cadeaux';
    return undefined;
  }

  if (cat === 'mobile') return 'mobile';
  if (cat === 'fixe') return 'fixe';
  if (cat === 'internet') return 'internet';
  if (cat === 'equipement' || cat === 'installation' || cat === 'copieur') return 'materiel';
  if (cat === 'cadeau') return 'cadeaux';
  return undefined;
}

export function resolveQuestionCatalogueCreateConfig({
  secteur,
  categories,
  typeFacturation,
  candidateProducts,
}: {
  secteur: CatalogueSecteur;
  categories?: string[];
  typeFacturation?: 'mensuel' | 'unique' | 'tous';
  candidateProducts?: CatalogueProduit[];
}): {
  lockedFrameCategory?: FrameCategory;
  initialFrameCategory?: FrameCategory;
} {
  const cleanCats = (categories ?? []).map((c) => c.trim()).filter(Boolean);
  if (cleanCats.length === 1) {
    const mapped = mapCatalogueCategorieToFrame(cleanCats[0], secteur, typeFacturation);
    if (mapped) {
      return { lockedFrameCategory: mapped, initialFrameCategory: mapped };
    }
  }
  if (cleanCats.length > 1) {
    for (const c of cleanCats) {
      const mapped = mapCatalogueCategorieToFrame(c, secteur, typeFacturation);
      if (mapped) return { initialFrameCategory: mapped };
    }
  }
  if (candidateProducts && candidateProducts.length > 0) {
    const uniqueCats = Array.from(new Set(candidateProducts.map((p) => p.categorie)));
    const uniqueFreqs = Array.from(new Set(candidateProducts.map((p) => p.type_frequence)));
    const inferredFreq = uniqueFreqs.length === 1 ? uniqueFreqs[0] : typeFacturation;
    if (uniqueCats.length === 1) {
      const mapped = mapCatalogueCategorieToFrame(uniqueCats[0], secteur, inferredFreq);
      if (mapped) return { initialFrameCategory: mapped };
    }
  }
  return {};
}

export interface QuickCreateProductModalProps {
  open: boolean;
  onClose: () => void;
  secteur: CatalogueSecteur;
  /** Si fourni, verrouille automatiquement la catégorie sur la fenêtre d'origine. */
  lockedFrameCategory?: FrameCategory;
  /** Catégorie pré-sélectionnée par défaut lorsque la catégorie n'est pas verrouillée. */
  initialFrameCategory?: FrameCategory;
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
  initialFrameCategory,
  frameLabel,
  initialName = '',
  defaultFournisseur = '',
  onProductCreated,
}: QuickCreateProductModalProps) {
  const defaultFrame: FrameCategory =
    lockedFrameCategory ?? initialFrameCategory ?? (secteur === 'bureautique' ? 'materiel' : 'mobile');
  const [selectedFrame, setSelectedFrame] = useState<FrameCategory>(defaultFrame);
  const [nom, setNom] = useState(initialName);
  const [prix, setPrix] = useState('');
  const [fournisseur, setFournisseur] = useState(defaultFournisseur);
  const [description, setDescription] = useState('');
  const [prixInstallation, setPrixInstallation] = useState('');
  const [modeFas, setModeFas] = useState<'fixe_par_selection' | 'multiplie_par_quantite'>('fixe_par_selection');
  const [bureautiqueSpecs, setBureautiqueSpecs] = useState<SpBureautiqueSpecs>(DEFAULT_COPIEUR_SPECS);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setSelectedFrame(
      lockedFrameCategory ?? initialFrameCategory ?? (secteur === 'bureautique' ? 'materiel' : 'mobile'),
    );
    setNom(initialName);
    setPrix('');
    setFournisseur(defaultFournisseur);
    setDescription('');
    setPrixInstallation('');
    setModeFas('fixe_par_selection');
    setBureautiqueSpecs(DEFAULT_COPIEUR_SPECS);
    setError('');
  }, [open, lockedFrameCategory, initialFrameCategory, secteur, initialName, defaultFournisseur]);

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
      if (bureautiqueSpecs.recto_verso?.trim()) caracteristiques.recto_verso = bureautiqueSpecs.recto_verso.trim();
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
                placeholder={cfg.namePlaceholder}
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
                {cfg.fournisseurLabel}
              </label>
              <input
                type="text"
                value={fournisseur}
                onChange={(e) => setFournisseur(e.target.value)}
                placeholder={cfg.fournisseurPlaceholder}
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

              <CopieurSpecsFields
                compact
                specs={bureautiqueSpecs}
                showSpecs={cfg.showCopieurSpecs}
                showPrices={cfg.showClicPrices}
                onChange={(patch) => setBureautiqueSpecs((prev) => ({ ...prev, ...patch }))}
              />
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
              placeholder={cfg.descriptionPlaceholder}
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
