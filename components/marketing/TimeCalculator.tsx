'use client';

import { useState, type CSSProperties } from 'react';
import { landing } from '@/lib/marketing/landing';
import { estimateHours } from '@/lib/marketing/examples';
import { DemoButton } from './LandingActions';
import s from './LandingPage.module.css';

const duration = landing.TEMPS_PROBOOST;
const controls = [
  { key: 'team', label: 'Commerciaux', min: 1, max: 50, step: 1 },
  { key: 'weeklyOffers', label: 'Offres par commercial et par semaine', min: 1, max: 20, step: 1 },
  { key: 'minutes', label: duration === null ? 'Gain estimé par offre' : 'Temps actuel par offre', min: 0, max: 120, step: 5 },
  { key: 'rate', label: 'Coût horaire par commercial (hypothèse modifiable)', min: 0, max: 200, step: 1 },
] as const;

const hours = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });

export function TimeCalculator() {
  const [inputs, setInputs] = useState({ team: 5, weeklyOffers: 4, minutes: duration === null ? 45 : 60, rate: 35 });
  const result = estimateHours(inputs.team, inputs.weeklyOffers, inputs.minutes - (duration ?? 0));
  return (
    <div className={s.calculator}>
      <div className={s.ranges}>
        {controls.map(({ key, label, ...bounds }) => (
          <label key={key}>
            <span>{label}<b>{inputs[key]}{key === 'rate' && ' €'}{key === 'minutes' && ' min'}</b></span>
            <input type="range" {...bounds} value={inputs[key]} aria-label={label}
              style={{ '--filled': `${100 * (inputs[key] - bounds.min) / (bounds.max - bounds.min)}%` } as CSSProperties}
              aria-valuetext={key === 'minutes' ? inputs[key] + ' minutes' : key === 'rate' ? inputs[key] + ' euros' : undefined}
              onChange={e => setInputs({ ...inputs, [key]: e.currentTarget.valueAsNumber })} />
          </label>
        ))}
      </div>
      <div className={s.result}>
        <output aria-live="polite">
          <strong>{hours.format(result.monthly)} h</strong> par mois
          <span>{hours.format(result.weekly)} h par semaine · {hours.format(result.yearly)} h par an</span>
          <span>Valeur du temps gagné · {hours.format(result.monthly * inputs.rate)} € par mois</span>
        </output>
        <p>Estimation sur 45 semaines d’activité par an, réparties sur 12 mois. Le temps gagné est valorisé au coût horaire choisi.{duration !== null && <> Avec Proboost, comptez en moyenne {duration} min par offre, jusqu’à la génération du document.</>}</p>
        <DemoButton>Demander une démo</DemoButton>
      </div>
    </div>
  );
}
