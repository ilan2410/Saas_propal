-- Préférence de contact : ajout de WhatsApp (le numéro est stocké dans la colonne phone).
BEGIN;

ALTER TABLE public.contact_requests
  DROP CONSTRAINT IF EXISTS contact_requests_contact_preference_check;

ALTER TABLE public.contact_requests
  ADD CONSTRAINT contact_requests_contact_preference_check
    CHECK (contact_preference IN ('email', 'phone', 'whatsapp'));

COMMIT;
