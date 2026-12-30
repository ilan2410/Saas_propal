'use client';

import { useState, type CSSProperties } from 'react';
import { estimateHours } from '@/lib/marketing/examples';
import { DemoButton } from './LandingActions';
import s from './LandingPage.module.css';

const controls = [
  { key: 'team', label: 'Commerciaux', min: 1, max: 50, step: 1 },
  { key: 'weeklyOffers', label: 'Offres par commercial et par semaine', min: 1, max: 20, step: 1 },
  { key: 'minutes', label: 'Gain estimé par offre', min: 0, max: 120, step: 5 },
] as const;

const hours = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });

export function TimeCalculator() {
  const [inputs, setInputs] = useState({ team: 5, weeklyOffers: 4, minutes: 45 });
  const result = estimateHours(inputs.team, inputs.weeklyOffers, inputs.minutes);
  return (
    <div className={s.calculator}>
      <div className={s.ranges}>
        {controls.map(({ key, label, ...bounds }) => (
          <label key={key}>
            <span>{label}<b>{inputs[key]}{key === 'minutes' && ' min'}</b></span>
            <input type="range" {...bounds} value={inputs[key]} aria-label={label}
              style={{ '--filled': `${100 * (inputs[key] - bounds.min) / (bounds.max - bounds.min)}%` } as CSSProperties}
              aria-valuetext={key === 'minutes' ? inputs[key] + ' minutes' : undefined}
              onChange={e => setInputs({ ...inputs, [key]: e.currentTarget.valueAsNumber })} />
          </label>
        ))}
      </div>
      <div className={s.result}>
        <output aria-live="polite">
          <strong>{hours.format(result.monthly)} h</strong> par mois
          <span>{hours.format(result.weekly)} h par semaine · {hours.format(result.yearly)} h par an</span>
        </output>
        <p>Estimation basée sur vos hypothèses et 52 semaines d’activité par an.</p>
        <DemoButton>Demander une démo</DemoButton>
      </div>
    </div>
  );
}
