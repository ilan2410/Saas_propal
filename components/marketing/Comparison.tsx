'use client';

import { useContext, useState } from 'react';
import { SectorChoice, type Sector } from './LandingActions';
import s from './LandingPage.module.css';

const examples = {
  telephonie: {
    label: 'Télécom', period: 'mois', periods: 12,
    rows: [
      ['Forfait mobile 300 Go', 24, 19.9, 16.9],
      ['Licence Centrex', 12, 9.9, 8.9],
      ['Fibre dédiée', 1, 399, 349],
      ['Location matériel (contrat en cours)', 1, 189, 189],
    ],
  },
  bureautique: {
    label: 'Bureautique', period: 'trimestre', periods: 4,
    rows: [
      ['Copieur A3 couleur', 3, 249, 239],
      ['Module de finition', 3, 18, 18],
      ['Bac additionnel', 3, 12, 12],
      ['Copies couleur', 4500, 0.045, 0.040],
      ['Copies N&B', 12000, 0.005, 0.004],
    ],
  },
} as const;

function euros(value: number, digits = Number.isInteger(value) ? 0 : 2) {
  return value.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits }) + ' €';
}

export function Comparison() {
  const choose = useContext(SectorChoice);
  const [sector, setSector] = useState<Sector>('telephonie');
  const { rows, period, periods } = examples[sector];
  // Les prix à la copie ont trois décimales. Additionner en millièmes d’euro.
  function total(column: 2 | 3) {
    return rows.reduce((sum, row) => sum + row[1] * Math.round(row[column] * 1000), 0);
  }
  const current = total(2);
  const offer = total(3);
  const saving = (current - offer) / 1000;

  return (
    <section className={s.comparison} aria-labelledby="comparison-title">
      <div className={s.split}>
        <div>
          <h2 id="comparison-title">Voyez tout de suite <em>les économies</em> que vous apportez à votre client.</h2>
          <p className={s.lead}>Proboost compare la situation actuelle de votre client et votre offre. Votre commercial sait quoi mettre en avant, et l’économie est prête à être présentée.</p>
        </div>
        <div>
          <div className={s.choices} role="group" aria-label="Activité à comparer">
            {(['telephonie', 'bureautique'] as const).map(key => (
              <button key={key} data-comparison={key} aria-pressed={sector === key} onClick={() => {
                setSector(key);
                choose(key);
              }}>{examples[key].label}</button>
            ))}
          </div>
          <table>
            <caption>Exemple avec des données fictives · Prix unitaires HT par {period}</caption>
            <thead><tr><th>Ligne</th><th>Qté</th><th>Aujourd’hui</th><th>Votre offre</th></tr></thead>
            <tbody>
              {rows.map(([name, quantity, before, after]) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  <td>{quantity.toLocaleString('fr-FR')}</td>
                  <td>{euros(before, before < 1 ? 3 : undefined)}</td>
                  <td>{euros(after, after < 1 ? 3 : undefined)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><th colSpan={2} scope="row">Total HT</th><td>{euros(current / 1000, 2)}</td><td>{euros(offer / 1000, 2)}</td></tr></tfoot>
          </table>
          <p className={s.saving} aria-live="polite">Économie pour votre client<br />
            <strong>{euros(saving)} par {period}, soit {euros(saving * periods)} par an.</strong>
          </p>
        </div>
      </div>
    </section>
  );
}
