'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Play, X } from 'lucide-react';
import { ContactForm } from './ContactForm';
import s from './LandingPage.module.css';

export type Sector = 'telephonie' | 'bureautique';
export const SectorChoice = createContext<(sector: Sector) => void>(() => {});

type Action = 'demo' | 'video';
const OpenDialog = createContext<(action: Action) => void>(() => {});

export function LandingActions({ children }: { children: ReactNode }) {
  const [sector, setSector] = useState<Sector>('telephonie');
  const [ended, setEnded] = useState(false);
  const demo = useRef<HTMLDialogElement>(null);
  const movie = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);

  function open(action: Action) {
    if (action === 'video') {
      movie.current?.showModal();
      // Native controls remain available if the browser blocks playback.
      void video.current?.play().catch(() => {});
    } else {
      demo.current?.showModal();
    }
  }

  useEffect(() => {
    function handleContactLink() {
      if (window.location.hash === '#contact') open('demo');
    }
    handleContactLink();
    window.addEventListener('hashchange', handleContactLink);
    return () => window.removeEventListener('hashchange', handleContactLink);
  }, []);

  return (
    <OpenDialog.Provider value={open}>
      <SectorChoice.Provider value={setSector}>{children}</SectorChoice.Provider>
      <dialog ref={demo} aria-labelledby="demo-title" className={s.dialog}
        onClick={e => { if (e.target === e.currentTarget) demo.current?.close(); }}>
        <div>
          <button className={s.close} aria-label="Fermer" onClick={() => demo.current?.close()}><X /></button>
          <ContactForm sector={sector} />
        </div>
      </dialog>
      <dialog ref={movie} className={s.film} aria-label="Présentation de Proboost"
        onClose={() => video.current?.pause()}
        onClick={e => { if (e.target === e.currentTarget) movie.current?.close(); }}>
        <div>
          <button className={s.close} aria-label="Fermer" onClick={() => movie.current?.close()}><X /></button>
          <video ref={video} onEnded={() => setEnded(true)} onPlay={() => setEnded(false)} playsInline controls preload="none" src="/videos/proboost-presentation-v3.mp4" aria-label="Exemples télécom et bureautique en 1 min 22">
            <a href="/videos/proboost-presentation-v3.mp4">Télécharger la vidéo</a>
          </video>
          {ended && <button className={s.primary} onClick={() => { movie.current?.close(); open('demo'); }}>
            Demander une démo <ArrowRight />
          </button>}
        </div>
      </dialog>
    </OpenDialog.Provider>
  );
}

export function DemoButton({ children = 'Demander une démo' }: { children?: ReactNode }) {
  const open = useContext(OpenDialog);
  return (
    <button className={s.primary} onClick={() => open('demo')} aria-haspopup="dialog">
      {children} <ArrowRight aria-hidden="true" />
    </button>
  );
}

export function VideoButton({ children }: { children?: ReactNode }) {
  const open = useContext(OpenDialog);
  return (
    <button className={children ? s.poster : s.watch} onClick={() => open('video')}
      aria-label="Voir la vidéo de présentation, 1 minute 22" aria-haspopup="dialog">
      {children}
      <span><Play fill="currentColor" aria-hidden="true" /></span>
      {children ? <small>1 min 22</small> : <>Voir la vidéo <small>1 min 22</small></>}
    </button>
  );
}
