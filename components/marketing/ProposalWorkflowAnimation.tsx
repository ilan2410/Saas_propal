'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, CloudUpload, FileCheck2, FileText, Image as ImageIcon, ListChecks, Pause, Play, Plus, ScanLine, Search, ShoppingCart } from 'lucide-react';
import styles from './ProposalWorkflowAnimation.module.css';

const previewCard = 'w-full min-w-0 rounded-2xl border border-blue-100 bg-white shadow-[0_16px_42px_-22px_rgba(29,65,129,0.48)]';
const previewTitle = 'flex items-center gap-2 text-sm font-semibold text-slate-950 sm:text-base';

function UploadPreview() {
  return (
    <div className={`${previewCard} p-3 sm:p-5`}>
      <p className={previewTitle}><CloudUpload className="size-5 shrink-0 text-blue-700" />Documents du client</p>
      <div className={`${styles.dropzone} mt-4 grid min-h-37 place-content-center justify-items-center gap-3 rounded-xl border border-dashed border-blue-300 bg-blue-50/80 px-2 py-4 sm:min-h-43`}>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <span className={`${styles.pdf} inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-800 shadow-sm sm:px-3.5 sm:text-sm`}><FileText className="size-4 shrink-0 text-rose-700" />Facture PDF</span>
          <span className={`${styles.photo} inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-800 shadow-sm sm:px-3.5 sm:text-sm`}><ImageIcon className="size-4 shrink-0 text-violet-700" />Photo</span>
        </div>
        <span className="text-center text-xs font-medium text-slate-600 sm:text-sm">Zone de dépôt des fichiers</span>
      </div>
    </div>
  );
}

function ExtractionPreview() {
  return (
    <div className={`${previewCard} relative overflow-hidden px-4 py-4 sm:px-5`}>
      <span className={styles.scanLine} />
      <p className={previewTitle}><ScanLine className="size-5 shrink-0 text-blue-700" />Situation actuelle</p>
      <dl className="mt-3 divide-y divide-slate-100 text-xs sm:text-sm">
        <div className={`${styles.row} flex justify-between gap-2 py-2.5`}><dt className="text-slate-600">Lignes mobiles</dt><dd className="text-right font-medium text-slate-900">Lignes et forfaits</dd></div>
        <div className={`${styles.row} flex justify-between gap-2 py-2.5`}><dt className="text-slate-600">Accès internet</dt><dd className="text-right font-medium text-slate-900">Abonnement fibre</dd></div>
        <div className={`${styles.row} flex justify-between gap-2 py-2.5`}><dt className="text-slate-600">Facturation</dt><dd className="text-right font-medium text-slate-900">Montants HT</dd></div>
      </dl>
      <p className={`${styles.status} mt-2 flex items-center gap-1.5 text-xs font-semibold text-blue-800`}><CheckCircle2 className="size-4 shrink-0" />Données extraites à vérifier</p>
    </div>
  );
}

function SolutionPreview() {
  return (
    <div className={`${previewCard} px-4 py-4 sm:px-5`}>
      <p className={previewTitle}><ShoppingCart className="size-5 shrink-0 text-blue-700" />Solution proposée</p>
      <ul className="mt-3 space-y-1.5 text-xs font-medium text-slate-800 sm:text-sm">
        {['Forfaits mobiles', 'Accès internet fibre', 'Standard cloud'].map((item) => (
          <li key={item} className={`${styles.row} flex items-center gap-2 rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-2`}><Check className="size-4 shrink-0 text-blue-700" />{item}</li>
        ))}
      </ul>
      <p className={`${styles.status} mt-3 text-xs font-semibold text-blue-800`}>Offre chiffrée à partir du catalogue</p>
    </div>
  );
}

function DocumentPreview() {
  return (
    <div className={`${previewCard} ${styles.document} overflow-hidden`}>
      <div className="bg-[#102342] px-4 py-3 sm:px-5">
        <p className="flex items-center gap-2 text-sm font-semibold text-white sm:text-base"><FileCheck2 className="size-5 shrink-0 text-blue-200" />Proposition commerciale</p>
        <p className="mt-1 text-xs text-blue-100">Votre modèle Word ou Excel</p>
      </div>
      <div className="space-y-2.5 px-4 py-3.5 text-xs font-semibold text-slate-700 sm:px-5 sm:text-sm">
        {['Situation actuelle', 'Solution proposée'].map((item) => (
          <div className={styles.row} key={item}>
            <p>{item}</p>
            <span className="mt-1.5 block h-1 w-5/6 rounded-full bg-blue-100" />
          </div>
        ))}
        <p className={`${styles.status} flex w-fit items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800`}><Check className="size-4 shrink-0" />Prête à envoyer</p>
      </div>
    </div>
  );
}

function OfferModesPreview() {
  return (
    <div className={styles.offerModes}>
      <div className={`${previewCard} overflow-hidden`}>
        <p className="flex items-center gap-2 border-b border-blue-100 bg-blue-50 px-3 py-3 text-sm font-semibold text-blue-950"><ListChecks className="size-4 shrink-0 text-blue-700" />Questions SP</p>
        <div className={`${styles.swap} p-3`}>
          <div className={`${styles.before} space-y-3`}>
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-slate-600">Question 1 sur 2</p>
              <div className="h-1.5 rounded-full bg-slate-100"><div className="h-full w-1/2 rounded-full bg-blue-600" /></div>
            </div>
            <p className="text-sm font-semibold leading-snug text-slate-950">Faut-il proposer du matériel&nbsp;?</p>
            <div className="flex gap-2 text-xs font-semibold text-slate-700">
              <span className={`${styles.yes} inline-flex rounded-lg border border-slate-200 px-3 py-1.5`}>Oui</span>
              <span className="inline-flex rounded-lg border border-slate-200 px-3 py-1.5">Non</span>
            </div>
          </div>
          <div className={`${styles.after} space-y-3`}>
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-slate-600">Question 2 sur 2</p>
              <div className="h-1.5 rounded-full bg-blue-600" />
            </div>
            <p className="text-sm font-semibold leading-snug text-slate-950">Combien de lignes mobiles prévoir&nbsp;?</p>
            <div className="flex min-h-8 items-center justify-between rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-sm font-semibold text-blue-950">
              <span className={styles.answer}>8</span>
              <Check className={`${styles.answer} size-4 shrink-0 text-blue-700`} />
            </div>
            <p className="text-xs text-slate-600">Matériel proposé&nbsp;: oui</p>
          </div>
        </div>
      </div>

      <div className={`${previewCard} overflow-hidden`}>
        <p className="flex items-center gap-2 border-b border-blue-100 bg-blue-50 px-3 py-3 text-sm font-semibold text-blue-950"><ShoppingCart className="size-4 shrink-0 text-blue-700" />Mode direct</p>
        <div className="space-y-3 p-3 text-xs">
          <div className="space-y-1.5">
            <p className="flex items-center gap-1.5 text-slate-600"><Search className="size-3.5 shrink-0" />Rechercher un produit…</p>
            <div className="flex min-h-8 items-center justify-between gap-2 rounded-lg border border-slate-200 px-2 font-medium text-slate-900">
              <div className={styles.swap}>
                <span className={styles.before}>Forfait mobile</span>
                <span className={styles.after}>Fibre pro</span>
              </div>
              <Plus className={`${styles.addProduct} size-4 shrink-0 rounded-sm text-blue-700`} />
            </div>
          </div>
          <div className="space-y-1.5 border-t border-slate-100 pt-2">
            <p className="font-semibold text-slate-950">Panier SP</p>
            <div className={`${styles.firstProduct} flex items-center justify-between gap-2 rounded-md bg-slate-50 px-2 py-1.5 text-slate-700`}>
              <span>Forfait mobile</span>
              <span className={`${styles.swap} shrink-0 text-right font-medium text-blue-900`}><span className={styles.before}>Qté 1</span><span className={styles.after}>Qté 8</span></span>
            </div>
            <div className={`${styles.secondProduct} flex items-center justify-between gap-2 rounded-md bg-slate-50 px-2 py-1.5 text-slate-700`}><span>Fibre pro</span><span className="shrink-0 font-medium text-blue-900">Qté 1</span></div>
          </div>
        </div>
      </div>
    </div>
  );
}

const stages = [
  { label: 'Import', title: 'Importez les documents du client', description: 'Déposez les factures opérateurs, les contrats et les photos dans le même dossier.', duration: 3600, Preview: UploadPreview },
  { label: 'Extraction', title: 'Vérifiez la situation actuelle', description: 'Proboost extrait les lignes, les services et les montants. Vérifiez et corrigez les informations du client.', duration: 4000, Preview: ExtractionPreview },
  { label: 'Solution', title: 'Construisez la solution proposée', description: 'Sélectionnez les produits et services de votre catalogue pour composer et chiffrer l’offre.', duration: 4000, Preview: SolutionPreview },
  { label: 'Génération', title: 'Générez la proposition commerciale', description: 'La situation actuelle et la solution proposée s’intègrent dans votre propre modèle Word ou Excel.', duration: 4200, Preview: DocumentPreview },
];

const featurePreviews = {
  extraction: { Preview: ExtractionPreview, description: 'Exemple de situation actuelle. Proboost extrait les lignes mobiles, les abonnements et les montants à vérifier.' },
  document: { Preview: DocumentPreview, description: 'Aperçu d’une proposition commerciale avec la situation actuelle et la solution proposée dans un modèle Word ou Excel.' },
  offerModes: { Preview: OfferModesPreview, description: 'Exemples de construction de la situation proposée. Dans le questionnaire SP, le commercial répond à une question sur le matériel puis indique le nombre de lignes mobiles. En mode direct, il ajoute un forfait mobile et un accès fibre depuis le catalogue, puis ajuste la quantité dans le panier SP.' },
};

function usePreviewVisibility() {
  const figureRef = useRef<HTMLElement>(null);
  const [isVisible, setIsVisible] = useState(false);
  const [hasBeenVisible, setHasBeenVisible] = useState(false);

  useEffect(() => {
    const figure = figureRef.current;
    if (!figure || !('IntersectionObserver' in window)) return;

    const observer = new IntersectionObserver(([entry]) => {
      const visible = (entry?.intersectionRatio ?? 0) >= 0.25;
      setIsVisible(visible);
      if (visible) setHasBeenVisible(true);
    }, { threshold: 0.25 });

    observer.observe(figure);
    return () => observer.disconnect();
  }, []);

  return { figureRef, isVisible, hasBeenVisible };
}

export function ProposalWorkflowAnimation() {
  const { figureRef, isVisible, hasBeenVisible } = usePreviewVisibility();
  const [activeStep, setActiveStep] = useState(0);
  const [paused, setPaused] = useState(false);
  const [staticFrame, setStaticFrame] = useState(false);
  const isPlaying = isVisible && !paused;

  return (
    <figure ref={figureRef} data-playing={isPlaying ? '' : undefined} className={`${styles.player} rounded-[1.75rem] border border-blue-100 bg-[#eaf2ff] p-2.5 shadow-[0_24px_64px_-32px_rgba(37,70,128,0.4)] sm:p-4`}>
      <figcaption className="sr-only">Animation du parcours Proboost, de l’import des factures et des photos à la proposition commerciale. Les données extraites sont vérifiées, puis le commercial construit et chiffre la solution proposée avant la génération dans son modèle Word ou Excel.</figcaption>
      <div className="overflow-hidden rounded-[1.25rem] border border-blue-100 bg-white">
        <div className="flex min-h-13 items-center justify-between gap-2 border-b border-blue-100 px-3 sm:px-6">
          <p className="flex items-center gap-2 text-sm font-semibold text-slate-800"><FileText className="size-4 shrink-0 text-blue-700" aria-hidden="true" />Dossier télécom</p>
          <button
            type="button"
            onClick={() => { setPaused(!paused); if (paused) setStaticFrame(false); }}
            className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-blue-800 transition-colors hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 motion-reduce:hidden sm:px-3 sm:text-sm"
          >
            {paused ? <Play className="size-3.5" aria-hidden="true" /> : <Pause className="size-3.5" aria-hidden="true" />}
            {paused ? 'Reprendre' : 'Mettre en pause'}
          </button>
        </div>
        <div className={styles.screen} aria-hidden="true">
          {stages.map(({ title, description, Preview }, index) => (
            <div key={title} className={styles.scene} data-active={activeStep === index ? '' : undefined} data-animate={hasBeenVisible && activeStep === index && !staticFrame ? '' : undefined}>
              <div>
                <p className="text-balance text-2xl font-semibold leading-tight tracking-tight text-slate-950 sm:text-3xl lg:text-[2.5rem]">{title}</p>
                <p className="mt-2 max-w-md text-pretty text-sm leading-6 text-slate-600 sm:mt-3 sm:text-base sm:leading-7">{description}</p>
              </div>
              <Preview />
            </div>
          ))}
        </div>
      </div>

      <div role="group" aria-label="Étapes de l’animation" className="mt-2 grid grid-cols-2 gap-1 min-[390px]:grid-cols-4 sm:gap-3">
        {stages.map(({ label, duration }, index) => (
          <button
            key={label}
            type="button"
            aria-current={activeStep === index ? 'step' : undefined}
            onClick={() => { setActiveStep(index); setStaticFrame(paused); }}
            className={`${styles.step} flex min-h-12 min-w-0 cursor-pointer flex-col justify-center gap-1.5 rounded-lg px-1.5 text-left text-xs font-medium text-slate-600 transition-colors hover:bg-white/75 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700 sm:px-2.5 sm:text-sm`}
          >
            <span aria-hidden="true" className={styles.track}>
              {activeStep === index && <span className={styles.progress} style={{ animationDuration: `${duration}ms` }} onAnimationEnd={() => setActiveStep((step) => (step + 1) % stages.length)} />}
            </span>
            <span>{label}</span>
          </button>
        ))}
      </div>
    </figure>
  );
}

export function ProposalFeatureAnimation({ feature }: { feature: keyof typeof featurePreviews }) {
  const { figureRef, isVisible } = usePreviewVisibility();
  const { Preview, description } = featurePreviews[feature];

  return (
    <figure ref={figureRef} className={`${styles.feature} min-w-0 rounded-2xl border border-blue-100 p-3 sm:p-6`}>
      <figcaption className="sr-only">{description}</figcaption>
      <div aria-hidden="true" data-animate={isVisible ? '' : undefined}><Preview /></div>
    </figure>
  );
}
