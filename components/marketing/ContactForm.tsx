'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { ArrowRight, CheckCircle2, Loader2 } from 'lucide-react';
import { CONTACT_SECTORS, CONTACT_TEAM_SIZES, type ContactPreference } from '@/lib/contact/schema';
import { landing } from '@/lib/marketing/landing';
import type { Sector } from './LandingActions';
import styles from './LandingPage.module.css';

const CONTACT_METHODS = {
  email: {
    choice: 'Email', label: 'Email professionnel', field: 'email',
    thanks: 'Notre équipe vous recontactera par email pour convenir d’un créneau.',
  },
  phone: {
    choice: 'Téléphone', label: 'Téléphone', field: 'phone',
    thanks: 'Notre équipe vous appellera pour convenir d’un créneau.',
  },
  whatsapp: {
    choice: 'WhatsApp', label: 'Numéro WhatsApp', field: 'phone',
    thanks: 'Notre équipe vous écrira sur WhatsApp pour convenir d’un créneau.',
  },
} as const;

export function ContactForm({ sector }: { sector: Sector }) {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [preference, setPreference] = useState<ContactPreference>('email');
  const method = CONTACT_METHODS[preference];

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isLoading) return;
    setError(null);
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? '').trim();
    const data = {
      full_name: text('full_name'),
      company: text('company'),
      sector: text('sector'),
      contact_preference: preference,
      [method.field]: text(method.field),
      team_size: text('team_size') || undefined,
      message: text('message') || undefined,
      send_confirmation: preference === 'email' && form.has('send_confirmation'),
      consent: form.has('consent'),
      website: text('website'),
    };
    setIsLoading(true);
    try {
      const response = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.error ?? 'Envoi impossible. Réessayez dans un instant.');
      }
      setDone(true);
    } catch (err) {
      setError(err instanceof TypeError ? 'Vérifiez votre connexion et réessayez.' :
        err instanceof Error ? err.message : 'Envoi impossible. Réessayez dans un instant.');
    } finally {
      setIsLoading(false);
    }
  }

  if (done) {
    return (
      <div role="status" className={styles.success}>
        <CheckCircle2 size={42} aria-hidden="true" />
        <h2 id="demo-title">Demande envoyée</h2>
        <p>Merci ! {method.thanks}</p>
      </div>
    );
  }

  return (
    <form className={styles.form} onSubmit={onSubmit}>
      <div>
        <h2 id="demo-title">Demander une démo</h2>
        <p>{landing.DELAI_REPONSE ? 'Réponse sous 24 h ouvrées, sans engagement' : 'Sans engagement'}</p>
      </div>
      <div className={styles.fields}>
        <label>Nom et prénom
          <input name="full_name" required minLength={2} maxLength={120} autoComplete="name" placeholder="Camille Martin" />
        </label>
        <label>Entreprise
          <input name="company" required minLength={2} maxLength={160} autoComplete="organization" placeholder="Mon entreprise" />
        </label>
      </div>
      <fieldset key={sector}>
        <legend>Votre activité</legend>
        <div className={styles.options}>
          {CONTACT_SECTORS.map(({ value, label }) => (
            <label key={value}>
              <input className="sr-only" type="radio" name="sector" defaultChecked={value === sector} required value={value} />
              {value === 'telephonie' ? 'Télécom' : label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Comment préférez-vous être recontacté ?</legend>
        <div className={styles.options}>
          {Object.entries(CONTACT_METHODS).map(([value, { choice }]) => (
            <label key={value}>
              <input className="sr-only" type="radio" name="contact_preference" value={value} checked={preference === value}
                onChange={() => { setPreference(value as ContactPreference); setError(null); }} />
              {choice}
            </label>
          ))}
        </div>
      </fieldset>
      <label>{method.label}
        {method.field === 'email' ? (
          <input key="email" name="email" type="email" required maxLength={254} autoComplete="email" placeholder="camille@entreprise.fr" />
        ) : (
          <input key="phone" name="phone" type="tel" required minLength={6} maxLength={30} autoComplete="tel" placeholder="06 12 34 56 78" />
        )}
      </label>
      <details>
        <summary>Préciser ma demande (facultatif)</summary>
        <label>Équipe commerciale
          <select name="team_size" defaultValue="">
            <option value="">Non précisé</option>
            {CONTACT_TEAM_SIZES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>Message<textarea name="message" rows={2} maxLength={500} placeholder="Vos modèles, vos besoins…" /></label>
        {preference === 'email' && <label className={styles.check}><input name="send_confirmation" type="checkbox" /> Recevoir un email de confirmation</label>}
      </details>
      <div aria-hidden="true" className="sr-only">
        <label>Ne pas remplir<input name="website" tabIndex={-1} autoComplete="off" /></label>
      </div>
      <label className={styles.check}>
        <input name="consent" type="checkbox" required />
        <span>J’accepte d’être recontacté et que mes données soient traitées conformément à la{' '}
          <Link href="/confidentialite" target="_blank" rel="noopener">politique de confidentialité</Link>.
        </span>
      </label>
      {error && <div role="alert" className={styles.error}>{error}</div>}
      <button className={styles.primary} type="submit" disabled={isLoading}>
        {isLoading ? <>Envoi en cours… <Loader2 className="animate-spin" /></> : <>Demander ma démo <ArrowRight /></>}
      </button>
    </form>
  );
}
