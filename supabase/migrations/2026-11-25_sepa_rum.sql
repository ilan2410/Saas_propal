-- Référence Unique de Mandat SEPA (RUM) figée par proposition et compteur séquentiel atomique par organisation.
BEGIN;

ALTER TABLE public.propositions
  ADD COLUMN IF NOT EXISTS sepa_rum text;

ALTER TABLE public.propositions
  DROP CONSTRAINT IF EXISTS propositions_sepa_rum_format_check;

ALTER TABLE public.propositions
  ADD CONSTRAINT propositions_sepa_rum_format_check
  CHECK (
    sepa_rum IS NULL
    OR (
      char_length(sepa_rum) BETWEEN 1 AND 35
      AND sepa_rum ~ '^[A-Za-z0-9/?:().,''+-]+$'
    )
  );

CREATE UNIQUE INDEX IF NOT EXISTS propositions_org_sepa_rum_uidx
  ON public.propositions (organization_id, sepa_rum)
  WHERE sepa_rum IS NOT NULL;

CREATE OR REPLACE FUNCTION public.next_organization_sepa_rum_seq(
  p_organization_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prefs jsonb;
  v_cfg jsonb;
  v_raw text;
  v_current integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(preferences, '{}'::jsonb)
    INTO v_prefs
    FROM public.organizations
   WHERE id = p_organization_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Organization not found';
  END IF;

  v_cfg := CASE
    WHEN jsonb_typeof(v_prefs -> 'sepa_rum_config') = 'object' THEN v_prefs -> 'sepa_rum_config'
    ELSE '{}'::jsonb
  END;

  v_raw := v_cfg ->> 'prochain_numero';
  IF v_raw IS NOT NULL AND v_raw ~ '^\d+$' THEN
    v_current := GREATEST(v_raw::integer, 1);
  ELSE
    v_current := 1;
  END IF;

  UPDATE public.organizations
     SET preferences = jsonb_set(
           v_prefs,
           '{sepa_rum_config}',
           v_cfg || jsonb_build_object('prochain_numero', v_current + 1),
           true
         ),
         updated_at = now()
   WHERE id = p_organization_id;

  RETURN v_current;
END;
$$;

REVOKE ALL ON FUNCTION public.next_organization_sepa_rum_seq(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_organization_sepa_rum_seq(uuid) TO service_role;

COMMIT;
