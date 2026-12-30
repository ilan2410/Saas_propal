'use client';

import { SectorChoice } from './LandingActions';
import { useContext, useEffect, useRef, useState } from 'react';
import {
  Check, FileSignature, FileText, Files, Palette, Pause, PhoneCall,
  Play, Printer, ScanText, Signal, Smartphone,
} from 'lucide-react';
import s from './ProposalPreview.module.css';

const dossiers = {
  telephonie: {
    label: 'Télécom',
    icon: PhoneCall,
    documents: ['Facture opérateur', 'Contrat télécom'],
    fields: [
      { icon: Smartphone, name: 'Forfait mobile', detail: '300 Go', quantity: '24', price: '19,90 €', unit: 'mois' },
      { icon: PhoneCall, name: 'Licence Centrex', detail: 'Téléphonie fixe', quantity: '12', price: '9,90 €', unit: 'mois' },
      { icon: Signal, name: 'Fibre dédiée', detail: '1 000 Mbps', quantity: '1', price: '399 €', unit: 'mois' },
    ],
  },
  bureautique: {
    label: 'Bureautique',
    icon: Printer,
    documents: ['Contrat de location', 'Relevé de compteurs'],
    fields: [
      { icon: Printer, name: 'Copieur A3 couleur', detail: 'Location', quantity: '3', price: '249 €', unit: 'trimestre' },
      { icon: Palette, name: 'Copies couleur', detail: 'Moyenne trimestrielle', quantity: '4 500', price: '0,045 €', unit: 'copie' },
      { icon: Files, name: 'Copies N&B', detail: 'Moyenne trimestrielle', quantity: '12 000', price: '0,005 €', unit: 'copie' },
    ],
  },
} as const;

export function ProposalPreview() {
  const choose = useContext(SectorChoice);
  const [activity, setActivity] = useState<keyof typeof dossiers>('telephonie');
  const [cycle, setCycle] = useState(0);
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(false);
  const preview = useRef<HTMLElement>(null);
  const dossier = dossiers[activity];
  const action = paused ? 'Reprendre l’animation' : 'Mettre l’animation en pause';

  function selectActivity(key: keyof typeof dossiers) {
    choose(key);
    if (key === activity) return;
    setActivity(key);
    if (!paused) setCycle(value => value + 1);
  }

  // The final status loops once per cycle and shares the animation's pause state.
  function advanceActivity() {
    setActivity(current => current === 'telephonie' ? 'bureautique' : 'telephonie');
  }

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.intersectionRatio >= 0.25);
    }, { threshold: 0.25 });
    observer.observe(preview.current!);
    return () => observer.disconnect();
  }, []);

  return (
    <figure ref={preview} className={s.preview} id="exemple" data-paused={paused || !visible}>
      <div className={s.controls}>
        <div role="group" aria-label="Choisir une activité" className={s.switcher}>
          {(['telephonie', 'bureautique'] as const).map(key => {
            const { icon: Icon, label } = dossiers[key];
            return (
              <button key={key} aria-pressed={key === activity} onClick={() => selectActivity(key)}>
                <Icon aria-hidden="true" />{label}
              </button>
            );
          })}
        </div>
        <button className={s.playback} aria-label={action} title={action} onClick={() => setPaused(!paused)}>
          {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
        </button>
      </div>
      <div className={s.flow} aria-live={paused ? 'polite' : 'off'} aria-atomic="true">
        <div key={cycle}>
          <div className={s.sources}>
            <span><FileText aria-hidden="true" />{dossier.documents[0]}</span>
            <span><FileSignature aria-hidden="true" />{dossier.documents[1]}</span>
          </div>
          <svg className={s.connector} viewBox="0 0 480 50" preserveAspectRatio="none" fill="none" aria-hidden="true">
            {[1, -1].map(direction => (
              <g key={direction} transform={direction === 1 ? undefined : 'translate(480 0) scale(-1 1)'}>
                <path d="M116 0V10Q116 25 131 25H240V50" stroke="#85c4c5" strokeWidth="1.5" />
                <path d="M116 0V10Q116 25 131 25H240V50" pathLength="100" className={s.packet} />
              </g>
            ))}
            <circle cx="240" cy="25" r="5" fill="currentColor" stroke="white" strokeWidth="2" />
          </svg>
          <div className={s.extraction}>
            <div className={s.heading}>
              <ScanText aria-hidden="true" />Données extraites
              <span className={s.status} aria-hidden="true">
                <span className={s.reading}>Analyse</span>
                <span className={s.review}>À vérifier</span>
                <span className={s.checked}><Check /> Validées</span>
              </span>
            </div>
            <div className={s.lines}>
              <table aria-label={`Données extraites en ${dossier.label.toLowerCase()}`}>
                <thead>
                  <tr>
                    <th scope="col">Désignation</th>
                    <th scope="col" aria-label="Quantité">Qté</th>
                    <th scope="col">Tarif unitaire HT</th>
                  </tr>
                </thead>
                <tbody>
                  {dossier.fields.map(({ icon: Icon, name, detail, quantity, price, unit }, position) => (
                    <tr key={position}>
                      <th scope="row">
                        <div className={s.item}>
                          <Icon aria-hidden="true" />
                          <span>{name}<small>{detail}</small></span>
                        </div>
                      </th>
                      <td><span>{quantity}</span></td>
                      <td><span>{price}<small>par {unit}</small></span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className={s.transfer} aria-hidden="true" />
          <div className={s.destination}>
            <div>
              <div className={s.stage}>
                <span className={s.waiting}>Après vérification et chiffrage</span>
                <span className={s.generating} aria-hidden="true">Génération de l’offre…</span>
                <span className={s.ready} onAnimationIteration={advanceActivity}>Proposition générée</span>
              </div>
              <strong>Votre modèle Word ou Excel</strong>
            </div>
            <div className={s.pageIcon} aria-hidden="true">
              <svg viewBox="0 0 52 60" fill="none">
                <rect x="6" y="6" width="40" height="52" rx="4" fill="#88c6d1" transform="rotate(9 26 32)" />
                <rect x="2" y="1" width="40" height="52" rx="4" fill="white" />
                <rect x="8" y="8" width="12" height="5" rx="1" fill="#00a599" />
                <path d="M8 20H36M8 27H36M8 34H36M8 41H22" stroke="#d9e6ec" strokeWidth="3" />
                <path className={s.ink} d="M8 20H36M8 27H30M8 34H34M8 41H22" pathLength="100" stroke="#366684" strokeWidth="3" />
              </svg>
              <span><Check /></span>
            </div>
          </div>
        </div>
      </div>
      <figcaption>Illustration du parcours · Données et tarifs fictifs</figcaption>
    </figure>
  );
}
