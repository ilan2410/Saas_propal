-- Compteur séquentiel atomique par template pour la partie variable "compteur"
-- de la référence de proposition (file_config.sp_config_resume_ref.prochain_numero).
BEGIN;

CREATE OR REPLACE FUNCTION public.next_template_sp_reference_seq(
  p_template_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_file_config jsonb;
  v_cfg jsonb;
  v_raw text;
  v_current integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(file_config, '{}'::jsonb)
    INTO v_file_config
    FROM public.proposition_templates
   WHERE id = p_template_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Template not found';
  END IF;

  v_cfg := CASE
    WHEN jsonb_typeof(v_file_config -> 'sp_config_resume_ref') = 'object' THEN v_file_config -> 'sp_config_resume_ref'
    ELSE '{}'::jsonb
  END;

  v_raw := v_cfg ->> 'prochain_numero';
  IF v_raw IS NOT NULL AND v_raw ~ '^\d+$' THEN
    v_current := GREATEST(v_raw::integer, 1);
  ELSE
    v_current := 1;
  END IF;

  UPDATE public.proposition_templates
     SET file_config = jsonb_set(
           v_file_config,
           '{sp_config_resume_ref}',
           v_cfg || jsonb_build_object('prochain_numero', v_current + 1),
           true
         )
   WHERE id = p_template_id;

  RETURN v_current;
END;
$$;

REVOKE ALL ON FUNCTION public.next_template_sp_reference_seq(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_template_sp_reference_seq(uuid) TO service_role;

COMMIT;
