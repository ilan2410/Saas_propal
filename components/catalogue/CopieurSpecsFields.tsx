'use client';

import { useId, useState } from 'react';
import type { SpBureautiqueSpecs } from '@/types';

type Option = { value: string; label: string };

/** Valeurs les plus courantes, préremplies à la création d'un copieur. */
export const DEFAULT_COPIEUR_SPECS: SpBureautiqueSpecs = {
  format: 'A3',
  couleur: 'Couleur',
  recto_verso: 'Recto verso',
};

const toOptions = (values: string[], label: (v: string) => string = (v) => v): Option[] =>
  values.map((value) => ({ value, label: label(value) }));

const euros = (v: string) => `${v.replace('.', ',')} €`;

const FORMATS = toOptions(['A4', 'A3']);
const COULEURS = toOptions(['Couleur', 'Noir & Blanc']);
const IMPRESSIONS = toOptions(['Recto', 'Recto verso']);
const VITESSES = toOptions(['20', '25', '30', '35', '40', '45', '50', '55', '60', '70'], (v) => `${v} ppm`);
const PRIX_NB = toOptions(['0.0035', '0.004', '0.0045', '0.005', '0.006', '0.007', '0.008', '0.01'], euros);
const PRIX_COULEUR = toOptions(['0.035', '0.04', '0.045', '0.05', '0.06', '0.07', '0.08'], euros);

const CUSTOM = '__autre__';
const FIELD_CLASS = 'w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500';

function SpecSelect({
  label,
  value = '',
  options,
  onChange,
  customPlaceholder,
}: {
  label: string;
  value?: string;
  options: Option[];
  onChange: (value: string) => void;
  /** Si fourni, ajoute « Autre… » pour saisir une valeur hors liste. */
  customPlaceholder?: string;
}) {
  const id = useId();
  const [isCustom, setIsCustom] = useState(false);
  // Une valeur déjà enregistrée hors liste reste sélectionnée telle quelle
  const shown = value && !isCustom && !options.some((o) => o.value === value)
    ? [...options, { value, label: value }]
    : options;

  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-slate-700 mb-1">{label}</label>
      <select
        id={id}
        value={isCustom ? CUSTOM : value}
        onChange={(e) => {
          const next = e.target.value;
          setIsCustom(next === CUSTOM);
          onChange(next === CUSTOM ? '' : next);
        }}
        className={FIELD_CLASS}
      >
        <option value="">Non défini</option>
        {shown.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
        {customPlaceholder && <option value={CUSTOM}>Autre…</option>}
      </select>
      {isCustom && (
        <input
          autoFocus
          aria-label={`${label} (autre valeur)`}
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={customPlaceholder}
          className={`${FIELD_CLASS} mt-1.5`}
        />
      )}
    </div>
  );
}

export function CopieurSpecsFields({
  specs,
  onChange,
  showSpecs = true,
  showPrices = true,
  compact = false,
}: {
  specs: SpBureautiqueSpecs;
  onChange: (patch: Partial<SpBureautiqueSpecs>) => void;
  showSpecs?: boolean;
  showPrices?: boolean;
  /** Deux colonnes, pour les conteneurs étroits comme un popup. */
  compact?: boolean;
}) {
  // Sans la section specs, la couleur n'est pas saisie : on propose les deux prix
  const monochrome = showSpecs && specs.couleur === 'Noir & Blanc';

  return (
    <div className="space-y-3">
      {showSpecs && (
        <div className={`grid grid-cols-2 gap-3 ${compact ? '' : 'sm:grid-cols-4'}`}>
          <SpecSelect label="Format" value={specs.format} options={FORMATS} onChange={(format) => onChange({ format })} />
          <SpecSelect
            label="Couleur / N&B"
            value={specs.couleur}
            options={COULEURS}
            onChange={(couleur) => onChange(couleur === 'Noir & Blanc' ? { couleur, prix_clic_couleur: '' } : { couleur })}
          />
          <SpecSelect label="Impression" value={specs.recto_verso} options={IMPRESSIONS} onChange={(recto_verso) => onChange({ recto_verso })} />
          <SpecSelect label="Vitesse d'impression" value={specs.vitesse_ppm} options={VITESSES} onChange={(vitesse_ppm) => onChange({ vitesse_ppm })} customPlaceholder="Ex : 33" />
        </div>
      )}
      {showPrices && (
        <div className="grid grid-cols-2 gap-3">
          <SpecSelect label="Coût copie N&B (€ HT)" value={specs.prix_clic_nb} options={PRIX_NB} onChange={(prix_clic_nb) => onChange({ prix_clic_nb })} customPlaceholder="Ex : 0,0055" />
          {!monochrome && (
            <SpecSelect label="Coût copie Couleur (€ HT)" value={specs.prix_clic_couleur} options={PRIX_COULEUR} onChange={(prix_clic_couleur) => onChange({ prix_clic_couleur })} customPlaceholder="Ex : 0,055" />
          )}
        </div>
      )}
    </div>
  );
}
