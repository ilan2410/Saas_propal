'use client';

import { useEffect, useId, useState } from 'react';
import { Copy, ExternalLink, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { DOCUSIGN_AUTH_HOSTS, UUID_PATTERN, type DocusignEnvironment } from '@/lib/signature-providers';
import { DocusignFieldGuide } from './DocusignFieldGuide';

const INPUT = 'w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100';
const PRIVATE_KEY_LABEL = 'Clé privée RSA (PEM)';
const REDIRECT_LABEL = 'URL de redirection';
const SETTINGS_FIELDS = [
  { name: 'integration_key', label: 'Clé d’intégration (Integration Key)' },
  { name: 'user_id', label: 'Identifiant utilisateur (User ID)' },
  { name: 'account_id', label: 'Identifiant du compte API (API Account ID)' },
] as const;

type Credentials = Record<(typeof SETTINGS_FIELDS)[number]['name'], string>;
interface Settings extends Credentials {
  configured: boolean;
  enabled: boolean;
  environment: DocusignEnvironment;
  verified_at: string | null;
  consent_redirect_uri: string;
}

async function settingsRequest(adminOrgId?: string, method = 'GET', body?: object): Promise<Settings> {
  const headers = new Headers();
  if (adminOrgId) headers.set('x-admin-org-id', adminOrgId);
  if (body) headers.set('Content-Type', 'application/json');
  const response = await fetch('/api/settings/docusign', { method, headers, cache: 'no-store', body: body ? JSON.stringify(body) : undefined });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error(payload?.error || 'Paramètres DocuSign indisponibles.');
  return payload as Settings;
}

export function DocusignSettingsPanel({ adminOrgId }: { adminOrgId?: string }) {
  const fieldId = useId();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [form, setForm] = useState<Credentials>({ integration_key: '', user_id: '', account_id: '' });
  const [environment, setEnvironment] = useState<DocusignEnvironment>('demo');
  const [privateKey, setPrivateKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function apply(data: Settings) {
    setSettings(data);
    setForm({ integration_key: data.integration_key, user_id: data.user_id, account_id: data.account_id });
    setEnvironment(data.environment);
    setPrivateKey('');
  }

  useEffect(() => {
    let active = true;
    void settingsRequest(adminOrgId).then((data) => {
      if (active) apply(data);
    }).catch((failure: Error) => {
      if (active) setError(failure.message);
    });
    return () => { active = false; };
  }, [adminOrgId]);

  async function update(method: 'PUT' | 'PATCH' | 'DELETE', success: string, body?: object) {
    setBusy(true);
    setError('');
    try {
      apply(await settingsRequest(adminOrgId, method, body));
      toast.success(success);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Opération impossible.');
    } finally {
      setBusy(false);
    }
  }

  function remove() {
    if (window.confirm('Supprimer la connexion DocuSign ? Les nouveaux envois et le suivi des demandes en cours seront désactivés.')) {
      void update('DELETE', 'Connexion DocuSign supprimée');
    }
  }

  if (!settings) {
    return error
      ? <p role="alert" className="px-6 py-4 text-sm text-rose-700">{error}</p>
      : <p role="status" className="flex items-center justify-center gap-2 py-14 text-sm text-gray-600"><Loader2 className="h-4 w-4 animate-spin" /> Chargement…</p>;
  }

  const keyValid = UUID_PATTERN.test(form.integration_key.trim());
  const consentUrl = `https://${DOCUSIGN_AUTH_HOSTS[environment]}/oauth/auth?${new URLSearchParams({
    response_type: 'code', scope: 'signature impersonation', client_id: form.integration_key.trim(), redirect_uri: settings.consent_redirect_uri,
  })}`;
  const appSettingsUrl = environment === 'demo' ? 'https://admindemo.docusign.com/apps-and-keys' : 'https://admin.docusign.com/apps-and-keys';
  const dirty = privateKey.trim() !== '' || environment !== settings.environment || SETTINGS_FIELDS.some(({ name }) => form[name].trim() !== settings[name]);

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Compte DocuSign</h2>
          <p className="mt-1 text-sm text-gray-600">Envoyez vos propositions en signature depuis votre compte DocuSign.</p>
        </div>
        {settings.configured && (
          <Button type="button" variant={settings.enabled ? 'outline' : 'default'} disabled={busy || dirty}
            onClick={() => void update('PATCH', settings.enabled ? 'DocuSign désactivé' : 'DocuSign activé', { enabled: !settings.enabled })}>
            {settings.enabled ? 'Désactiver DocuSign' : 'Activer DocuSign'}
          </Button>
        )}
      </div>

      <form className="max-w-2xl space-y-4" onSubmit={(event) => {
        event.preventDefault();
        void update('PUT', 'Connexion DocuSign vérifiée et enregistrée', { ...form, environment, private_key: privateKey });
      }}>
        <div className="space-y-1.5">
          <label htmlFor={`${fieldId}-environment`} className="text-sm font-medium text-gray-700">Environnement</label>
          <select id={`${fieldId}-environment`} aria-describedby={`${fieldId}-environment-help`} value={environment} onChange={(e) => setEnvironment(e.target.value as DocusignEnvironment)} className={INPUT} disabled={busy}>
            <option value="demo">Démo (sandbox)</option>
            <option value="production">Production</option>
          </select>
          <p id={`${fieldId}-environment-help`} className="text-sm text-gray-600">Choisissez Démo pour faire un essai avec un compte de test, ou Production pour envoyer des propositions à signer depuis votre compte réel.</p>
        </div>
        <p className="text-sm text-gray-600">Ouvrez{' '}
          <a href={appSettingsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline">
            Apps and Keys <ExternalLink aria-hidden="true" className="h-3 w-3" />
          </a> dans DocuSign, puis utilisez le bouton Aide à côté de chaque champ.
        </p>
        {environment === 'production' && <p className="text-sm text-gray-600">La clé d’intégration doit être active en production. <a href="https://developers.docusign.com/platform/go-live" target="_blank" rel="noreferrer" className="font-medium text-blue-700 hover:underline">Procédure Go-Live</a></p>}
        {SETTINGS_FIELDS.map(({ name, label }) => (
          <div key={name} className="space-y-1.5">
            <div className="flex min-h-7 items-center justify-between gap-2">
              <label htmlFor={`${fieldId}-${name}`} className="text-sm font-medium text-gray-700">{label}</label>
              <DocusignFieldGuide field={name} label={label} appSettingsUrl={appSettingsUrl} />
            </div>
            <input id={`${fieldId}-${name}`} required value={form[name]} onChange={(e) => setForm({ ...form, [name]: e.target.value })}
              maxLength={80} autoComplete="off" spellCheck={false} className={INPUT} disabled={busy} />
          </div>
        ))}
        <div className="space-y-1.5">
          <div className="flex min-h-7 items-center justify-between gap-2">
            <label htmlFor={`${fieldId}-private-key`} className="text-sm font-medium text-gray-700">{PRIVATE_KEY_LABEL}</label>
            <DocusignFieldGuide field="private_key" label={PRIVATE_KEY_LABEL} appSettingsUrl={appSettingsUrl} />
          </div>
          <textarea id={`${fieldId}-private-key`} required={!settings.configured} value={privateKey} onChange={(e) => setPrivateKey(e.target.value)}
            maxLength={16_384} rows={3} autoComplete="off" spellCheck={false} disabled={busy} className={`${INPUT} font-mono`}
            placeholder={settings.configured ? 'Laissez vide pour conserver la clé enregistrée' : '-----BEGIN RSA PRIVATE KEY-----'} />
        </div>

        <div className="space-y-2 rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-700">
          <div className="flex min-h-7 items-center justify-between gap-2">
            <label htmlFor={`${fieldId}-redirect`} className="font-medium text-gray-700">{REDIRECT_LABEL}</label>
            <DocusignFieldGuide field="redirect_uri" label={REDIRECT_LABEL} appSettingsUrl={appSettingsUrl} />
          </div>
          <p>Ajoutez cette URL dans DocuSign, puis autorisez PropoBoost avec l’utilisateur indiqué dans le formulaire.</p>
          <div className="flex flex-wrap items-center gap-2">
            <input id={`${fieldId}-redirect`} readOnly value={settings.consent_redirect_uri} onFocus={(e) => e.currentTarget.select()} className={`${INPUT} min-w-0 flex-1 font-mono`} />
            <Button type="button" size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(settings.consent_redirect_uri).then(() => toast.success('URL copiée'), () => toast.error('Copie impossible'))}>
              <Copy className="h-4 w-4" /> Copier
            </Button>
          </div>
          {keyValid
            ? <a href={consentUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline">Autoriser PropoBoost dans DocuSign <ExternalLink className="h-3 w-3" /></a>
            : <p>Saisissez la clé d’intégration pour ouvrir la page d’autorisation.</p>}
        </div>

        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        {settings.verified_at && <p className="text-sm text-emerald-700">Connexion vérifiée le {new Date(settings.verified_at).toLocaleString('fr-FR')}{settings.enabled ? ' · Activée' : ' · Désactivée'}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Tester et enregistrer</Button>
          {settings.configured && (
            <Button type="button" variant="outline" disabled={busy} onClick={remove} className="text-rose-700 hover:bg-rose-50 hover:text-rose-800">
              <Trash2 className="h-4 w-4" /> Supprimer la connexion
            </Button>
          )}
        </div>
      </form>
      <p className="rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-700">
        Placez <code>{'{{signature_client}}'}</code> dans le modèle Word pour choisir la zone de signature. En son absence, un bloc « Bon pour accord » est ajouté à la fin de la proposition.
        Placez <code>{'{{paraphe_client}}'}</code> dans le pied de page pour ajouter les paraphes.
      </p>
    </div>
  );
}
