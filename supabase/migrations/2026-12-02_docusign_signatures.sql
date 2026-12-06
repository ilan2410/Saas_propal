BEGIN;

CREATE TABLE public.organization_docusign_settings (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  environment text NOT NULL CHECK (environment IN ('demo', 'production')),
  integration_key uuid NOT NULL,
  user_id uuid NOT NULL,
  account_id uuid NOT NULL,
  private_key_encrypted text NOT NULL,
  webhook_token_encrypted text NOT NULL,
  webhook_token_hash text NOT NULL UNIQUE CHECK (webhook_token_hash ~ '^[0-9a-f]{64}$'),
  verified_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.organization_docusign_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organization_docusign_settings FROM anon, authenticated;
GRANT ALL ON public.organization_docusign_settings TO service_role;

ALTER TABLE public.proposition_signatures
  ADD COLUMN provider text NOT NULL DEFAULT 'docuseal' CHECK (provider IN ('docuseal', 'docusign')),
  ADD COLUMN docusign_envelope_id uuid,
  ADD COLUMN docusign_account_id uuid,
  ADD COLUMN docusign_environment text CHECK (docusign_environment IN ('demo', 'production')),
  ADD COLUMN docusign_polled_at timestamptz,
  ADD CONSTRAINT proposition_signatures_provider_data_check CHECK (
    (provider = 'docuseal' AND docusign_envelope_id IS NULL AND docusign_account_id IS NULL AND docusign_environment IS NULL)
    OR (provider = 'docusign' AND submission_id IS NULL AND submitter_id IS NULL AND docusign_account_id IS NOT NULL AND docusign_environment IS NOT NULL)
  );

CREATE UNIQUE INDEX proposition_signatures_docusign_envelope_idx
  ON public.proposition_signatures (organization_id, docusign_envelope_id)
  WHERE docusign_envelope_id IS NOT NULL;

COMMIT;
