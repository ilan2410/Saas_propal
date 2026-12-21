'use client';

import { ArrowDown, ArrowRight, CircleHelp, Copy, ExternalLink, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

const EXAMPLE_ID = 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx';
const EXAMPLE_KEY = '-----BEGIN RSA PRIVATE KEY-----\n… contenu de la clé …\n-----END RSA PRIVATE KEY-----';
const EXAMPLE_URL = 'https://exemple.invalid/api/settings/docusign/consent';

const GUIDES = {
  integration_key: {
    section: 'General Info',
    field: 'Integration Key',
    example: EXAMPLE_ID,
    instructions: 'Dans Apps and Keys, ouvrez votre application via Actions, puis Edit. Si vous configurez une première connexion en mode Démo, vous pouvez créer une application avec Add App and Integration Key. Dans General Info, cliquez sur l’icône de copie à côté de Integration Key.',
  },
  user_id: {
    section: 'My Account Information',
    field: 'User ID',
    nearby: 'API Account ID',
    example: EXAMPLE_ID,
    instructions: 'En haut de la page Apps and Keys, ouvrez My Account Information. Cliquez sur l’icône de copie à côté de User ID. Connectez-vous avec ce même utilisateur lorsque DocuSign vous demandera d’autoriser PropoBoost.',
  },
  account_id: {
    section: 'My Account Information',
    field: 'API Account ID',
    nearby: 'User ID',
    example: EXAMPLE_ID,
    instructions: 'En haut de la page Apps and Keys, ouvrez My Account Information. Cliquez sur l’icône de copie à côté de API Account ID. Cette valeur identifie le compte DocuSign depuis lequel vous enverrez vos propositions.',
  },
  private_key: {
    section: 'Service Integration',
    field: 'Private Key',
    example: EXAMPLE_KEY,
    instructions: 'Dans les réglages de votre application, ouvrez Service Integration et cliquez sur Generate RSA. Dans la fenêtre qui s’ouvre, copiez le bloc Private Key en entier, avec les lignes BEGIN et END. Copiez-le avant de fermer la fenêtre, puis enregistrez dans DocuSign avec Save.',
  },
  redirect_uri: {
    section: 'Additional settings',
    field: 'Redirect URIs',
    example: EXAMPLE_URL,
    instructions: 'Dans PropoBoost, cliquez sur Copier à côté de l’URL de redirection. Dans DocuSign, ouvrez les réglages de la même application, allez dans Additional settings, puis cliquez sur Add URI. Collez l’URL dans Redirect URIs et cliquez sur Save.',
  },
};

const HIGHLIGHT = 'rounded-lg border-2 border-blue-600 bg-blue-50 px-3 py-2';

function IllustratedField({ label, value, highlighted = true, copy = false }: {
  label: string;
  value: string;
  highlighted?: boolean;
  copy?: boolean;
}) {
  return (
    <div className={cn('min-w-0 space-y-1', highlighted ? HIGHLIGHT : 'px-3 py-1 text-slate-500')}>
      <div className="text-xs font-semibold">{label}</div>
      <div className="flex items-start gap-2">
        <code className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere] text-xs leading-relaxed">{value}</code>
        {copy && <Copy className="mt-0.5 size-4 shrink-0 text-blue-700" />}
      </div>
    </div>
  );
}

export function DocusignFieldGuide({ field, label, appSettingsUrl }: {
  field: keyof typeof GUIDES;
  label: string;
  appSettingsUrl: string;
}) {
  const guide = GUIDES[field];
  const redirect = field === 'redirect_uri';
  const rsa = field === 'private_key';
  const docusign = (
    <div className="min-w-0 rounded-xl border border-violet-200 bg-violet-50/60 p-3">
      <div className="mb-3 space-y-1">
        <div className="text-xs font-semibold text-violet-800">DocuSign · Apps and Keys</div>
        <div className="text-sm font-semibold">{guide.section}</div>
      </div>
      <div className="space-y-2">
        {(rsa || redirect) && (
          <div className={cn(HIGHLIGHT, 'inline-flex items-center gap-1.5 text-xs font-semibold text-blue-900')}>
            <Plus className="size-3.5" />{rsa ? 'Generate RSA' : 'Add URI'}
          </div>
        )}
        {field === 'account_id' && <IllustratedField label={GUIDES.account_id.nearby} value={EXAMPLE_ID} highlighted={false} />}
        <IllustratedField label={guide.field} value={guide.example} copy={!redirect} />
        {field === 'user_id' && <IllustratedField label={GUIDES.user_id.nearby} value={EXAMPLE_ID} highlighted={false} />}
      </div>
    </div>
  );
  const propoboost = (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="mb-3 space-y-1">
        <div className="text-xs font-semibold text-slate-600">PropoBoost · Signature électronique</div>
        <div className="text-sm font-semibold">Compte DocuSign</div>
      </div>
      <IllustratedField label={label} value={guide.example} copy={redirect} />
    </div>
  );

  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" aria-label={`Aide pour le champ « ${label} »`}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600">
          <CircleHelp aria-hidden="true" className="size-3.5" /> Aide
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-1.5rem)] w-[calc(100%_-_1.5rem)] max-w-3xl overflow-y-auto rounded-xl bg-white p-4 text-slate-900 sm:p-6">
        <DialogHeader className="pr-6 text-left">
          <DialogTitle className="leading-snug">{label}</DialogTitle>
          <DialogDescription className="leading-relaxed">{guide.instructions}</DialogDescription>
        </DialogHeader>
        <figure>
          <div aria-hidden="true" className="grid grid-cols-1 items-start gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:gap-3">
            {redirect ? propoboost : docusign}
            <div className="flex justify-center self-center text-blue-700">
              <ArrowDown className="size-5 sm:hidden" />
              <ArrowRight className="hidden size-5 sm:block" />
            </div>
            {redirect ? docusign : propoboost}
          </div>
          <figcaption className="mt-2 text-xs text-slate-600">Les cadres bleus indiquent les zones à utiliser. Les valeurs affichées sont fictives.</figcaption>
        </figure>
        <p className="text-sm leading-relaxed text-slate-700">
          {redirect
            ? <>De retour dans PropoBoost, cliquez sur <strong>Autoriser PropoBoost dans DocuSign</strong>. Acceptez l’autorisation avec l’utilisateur indiqué dans le formulaire, puis cliquez sur <strong>Tester et enregistrer</strong> dans PropoBoost.</>
            : <>Collez la valeur copiée dans le champ <strong>{label}</strong> de PropoBoost.</>}
        </p>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button asChild variant="outline" size="sm">
            <a href={appSettingsUrl} target="_blank" rel="noreferrer">Ouvrir Apps and Keys <ExternalLink aria-hidden="true" /></a>
          </Button>
          <DialogClose asChild>
            <Button type="button" size="sm">Revenir au formulaire</Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
