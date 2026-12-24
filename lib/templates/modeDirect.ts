import type { ClientConfigPermissions, PropositionTemplate, SpConfigModeDirect, WordConfig } from '@/types';
import { supportsSp } from '@/lib/templates/supportsSp';

/** En Mode direct, le questionnaire SP est désactivé pour le template. */
export function estEnModeDirect(template: { file_config?: unknown } | undefined): boolean {
  return (template?.file_config as WordConfig | undefined)?.sp_config_mode_direct?.actif === true;
}

/** Vrai quand aucun template SP n'utilise plus le questionnaire. */
export function tousLesTemplatesSpEnModeDirect(templates: PropositionTemplate[]): boolean {
  const templatesSp = templates.filter((t) => supportsSp(t.file_type));
  return templatesSp.length > 0 && templatesSp.every(estEnModeDirect);
}

/** Retire les réglages qui ne servent qu'aux questions SP quand plus aucun template ne les utilise. */
export function permissionsSelonTemplates(
  permissions: ClientConfigPermissions,
  templates: PropositionTemplate[],
): ClientConfigPermissions {
  if (!tousLesTemplatesSpEnModeDirect(templates)) return permissions;
  return {
    ...permissions,
    sp_questions: false,
    sp_objectifs: false,
    sp_mode_client: false,
    sp_apparence: false,
    sp_codes_promo: false,
  };
}

const MODE_DIRECT_PAR_DEFAUT: SpConfigModeDirect = { actif: true, mode_remises_operateur: 'manuel' };

/** Configuration d'un nouveau template : Mode direct actif, sauf choix explicite. */
export function avecModeDirectParDefaut(fileConfig: Record<string, unknown>): Record<string, unknown> {
  return { sp_config_mode_direct: MODE_DIRECT_PAR_DEFAUT, ...fileConfig };
}

/**
 * Une modification de template remplace toute la configuration (un changement de
 * fichier la vide, par exemple) : le réglage du Mode direct doit y survivre.
 */
export function conserverModeDirect(
  nouvelle: Record<string, unknown>,
  actuelle: unknown,
): Record<string, unknown> {
  const reglage = (actuelle as Record<string, unknown> | null | undefined)?.sp_config_mode_direct;
  return reglage === undefined ? nouvelle : { sp_config_mode_direct: reglage, ...nouvelle };
}
