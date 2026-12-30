'use client';

import { useEffect } from 'react';
import { landing } from '@/lib/marketing/landing';
import type { PublicEvent } from '@/lib/marketing/audience';

export function Audience() {
  useEffect(() => {
    if (!landing.MESURE) return;
    const counted = new Set<PublicEvent>();
    function count(event: PublicEvent) {
      if (counted.has(event)) return;
      counted.add(event);
      void fetch('/api/audience', {
        method: 'POST', body: event, credentials: 'omit',
        referrerPolicy: 'no-referrer', keepalive: true,
      }).catch(() => {});
    }

    function onClick(event: MouseEvent) {
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest('a');
      if (link?.protocol === 'mailto:') count('email');
      if (link?.hostname === 'wa.me') count('whatsapp');
      const button = event.target.closest('button');
      if (button?.dataset.comparison === 'telephonie') count('telephonie');
      if (button?.dataset.comparison === 'bureautique') count('bureautique');
    }

    const controller = new AbortController();
    const options = { signal: controller.signal };
    const form = document.querySelector('dialog[aria-labelledby="demo-title"]');
    const video = document.querySelector('dialog video');
    const price = document.querySelector<HTMLDetailsElement>('#tarif');
    const observer = new MutationObserver(() => {
      if (form?.hasAttribute('open')) count('demo');
    });
    if (form) observer.observe(form, { attributes: true, attributeFilter: ['open'] });
    document.addEventListener('click', onClick, options);
    video?.addEventListener('playing', () => count('video'), options);
    video?.addEventListener('ended', () => count('ended'), options);
    price?.addEventListener('toggle', () => { if (price.open) count('price'); }, options);
    document.querySelector('#simulateur')?.addEventListener('input', () => count('simulator'), options);
    // Le montage de vérification de React en développement est annulé avant cet envoi.
    const timer = window.setTimeout(() => {
      count('page');
      if (form?.hasAttribute('open')) count('demo');
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
      observer.disconnect();
    };
  }, []);
  return null;
}
