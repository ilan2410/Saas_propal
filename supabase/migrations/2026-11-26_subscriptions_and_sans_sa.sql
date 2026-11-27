-- Migration : Système d'abonnement mensuel (Starter / Pro / Business) & Mode proposition sans SA
-- Tarif par défaut d'une proposition en mode recharge de crédits : 3,40 € TTC

BEGIN;

ALTER TABLE public.organizations
  ALTER COLUMN tarif_par_proposition SET DEFAULT 3.40;

INSERT INTO public.platform_settings (key, value, updated_at)
VALUES ('tarif_par_proposition_defaut', '3.4'::jsonb, now())
ON CONFLICT (key) DO UPDATE
SET value = '3.4'::jsonb,
    updated_at = now();

COMMIT;
