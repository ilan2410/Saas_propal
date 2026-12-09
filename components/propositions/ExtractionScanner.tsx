'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, FileSearch, Loader2 } from 'lucide-react';

interface Props {
  /** Nombre de documents envoyés : sert à estimer la durée. */
  documentCount?: number;
}

const STAGES = [
  { until: 30, title: 'Lecture des documents', hint: 'Balayage des pages…' },
  { until: 75, title: 'Extraction des données', hint: 'Identification des informations…' },
  { until: 101, title: 'Structuration', hint: 'Mise en forme de la situation actuelle…' },
];

// La requête d'extraction est un appel unique sans retour d'avancement : la
// progression est donc une ESTIMATION (courbe qui ralentit, plafonnée à 97 %).
function estimateSeconds(documentCount: number) {
  return Math.min(90, 20 + 12 * Math.max(1, documentCount));
}

export function ExtractionScanner({ documentCount = 1 }: Props) {
  const [elapsed, setElapsed] = useState(0);
  const total = estimateSeconds(documentCount);

  useEffect(() => {
    const start = Date.now();
    const id = window.setInterval(() => setElapsed((Date.now() - start) / 1000), 200);
    return () => window.clearInterval(id);
  }, []);

  const progress = Math.min(97, 100 * (1 - Math.exp((-3 * elapsed) / total)));
  const remaining = Math.max(0, Math.ceil(total - elapsed));
  const stageIndex = STAGES.findIndex(s => progress < s.until);
  const stage = STAGES[stageIndex];

  return (
    <div className="mx-auto max-w-md" role="status" aria-live="polite">
      <style>{`
        @keyframes extr-scan { 0% { top: 0%; } 50% { top: calc(100% - 3px); } 100% { top: 0%; } }
        @keyframes extr-line { 0%,100% { opacity: .25; } 50% { opacity: .9; } }
        .extr-laser { animation: extr-scan 2.6s ease-in-out infinite; }
        .extr-row { animation: extr-line 2.6s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) {
          .extr-laser, .extr-row { animation: none; }
        }
      `}</style>

      {/* Facture scannée */}
      <div className="relative mx-auto mb-8 h-56 w-44 overflow-hidden rounded-lg border border-indigo-200 bg-white shadow-lg shadow-indigo-500/10">
        <div className="space-y-2.5 p-4">
          <div className="h-3 w-1/2 rounded bg-indigo-200" />
          <div className="h-2 w-1/3 rounded bg-gray-200" />
          <div className="pt-2" />
          {[90, 75, 85, 60, 80, 70, 55].map((w, i) => (
            <div key={i} className="flex items-center justify-between gap-2">
              <div
                className="extr-row h-2 rounded bg-gray-200"
                style={{ width: `${w - 25}%`, animationDelay: `${i * 0.18}s` }}
              />
              <div className="h-2 w-1/5 rounded bg-indigo-100" />
            </div>
          ))}
          <div className="ml-auto mt-3 h-3 w-2/5 rounded bg-indigo-300" />
        </div>
        <div className="extr-laser pointer-events-none absolute inset-x-0 h-[3px] bg-indigo-500 shadow-[0_0_14px_6px_rgba(99,102,241,0.45)]" />
      </div>

      <div className="mb-6 text-center">
        <h3 className="mb-1 text-2xl font-bold text-gray-900">Extraction en cours…</h3>
        <p className="text-gray-600">{stage.title} · {stage.hint}</p>
      </div>

      {/* Barre de progression (estimée) */}
      <div>
        <div
          className="h-2.5 w-full overflow-hidden rounded-full bg-indigo-100"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress)}
        >
          <div
            className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-indigo-600 transition-[width] duration-200 ease-linear"
            style={{ width: `${progress}%` }}
          />
        </div>
        <div className="mt-2 flex justify-between text-xs tabular-nums text-gray-500">
          <span>{Math.round(progress)} %</span>
          <span>{remaining > 0 ? `Environ ${remaining} s restantes` : 'Finalisation en cours…'}</span>
        </div>
      </div>

      <ul className="mt-6 space-y-2">
        {STAGES.map((s, i) => {
          const done = i < stageIndex;
          const active = i === stageIndex;
          return (
            <li
              key={s.title}
              className={`flex items-center gap-3 text-sm ${done || active ? 'text-gray-900' : 'text-gray-400'}`}
            >
              {done ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              ) : active ? (
                <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
              ) : (
                <FileSearch className="h-4 w-4" />
              )}
              {s.title}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
