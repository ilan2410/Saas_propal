'use client';

import { useState, useEffect, useCallback, useMemo, type ComponentType } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Organization, Proposition, PropositionTemplate, StripeTransaction, SpCustomization, SpOutputFormat, SpLogoSize, SpLogoPosition, SpTextAlignment, CatalogueProduit, SpQuestion, ClientConfigPermissions } from '@/types';
import { DEFAULT_CLIENT_CONFIG_PERMISSIONS } from '@/lib/security/client-data';
import type { OrgRole, OrgPermissions } from '@/lib/auth/org-context';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { maskPhoneInput, normalizePhoneNumber } from '@/lib/utils/formatting';
import {
  Building,
  Shield,
  Bell,
  CreditCard,
  Database,
  Monitor,
  Upload,
  Download,
  Table,
  Trash2,
  Moon,
  Sun,
  FileText,
  ExternalLink,
  AlertTriangle,
  Loader2,
  CheckCircle,
  CreditCard as CreditCardIcon,
  FileDown,
  Bot,
  Calculator,
  Percent,
  EyeOff,
  Package,
  ListOrdered,
  Type,
  Users,
  Plug,
  Zap
} from 'lucide-react';
import { EquipeTab } from '@/components/client/settings/EquipeTab';
import { IntegrationsTab } from '@/components/client/settings/IntegrationsTab';
import { SpQuestionsManager } from '@/components/settings/SpQuestionsManager';
import { SpProduitPreferencesManager } from '@/components/settings/SpProduitPreferencesManager';
import { SpDiscountRulesManager } from '@/components/settings/SpDiscountRulesManager';
import { SpLoyerManager } from '@/components/settings/SpLoyerManager';
import { SpResiliationManager } from '@/components/settings/SpResiliationManager';
import { SpCodesPromoManager } from '@/components/settings/SpCodesPromoManager';
import { SpObjectifsManager } from '@/components/settings/SpObjectifsManager';
import { SpCategoriesOrderManager } from '@/components/settings/SpCategoriesOrderManager';
import { SpReferenceManager } from '@/components/settings/SpReferenceManager';
import { SepaRumManager } from '@/components/settings/SepaRumManager';
import { SpModeClientManager } from '@/components/settings/SpModeClientManager';
import { SpLibellesManager } from '@/components/settings/SpLibellesManager';
import { SpModeDirectManager } from '@/components/settings/SpModeDirectManager';

const DEFAULT_SP_PRIMARY_HEX = '#0D4073';

interface SettingsPageProps {
  organization: Organization;
  userEmail: string;
  transactions: StripeTransaction[];
  propositions: Proposition[];
  templates: PropositionTemplate[];
  propositionsCount: number;
  storageUsage: number | null;
  oldestProposition: string | null;
  billingStats: {
    totalSpent: number;
    transactionCount: number;
    lastRecharge?: {
      date: string;
      amount: number;
    };
  };
  // Rôle de l'utilisateur courant (propriétaire ou commercial) ; contrôle la visibilité de l'onglet Équipe
  // ainsi que le verrouillage des champs société dans l'onglet Profil.
  role?: OrgRole;
  permissions?: OrgPermissions;
  /** Permissions granulaires activées par l'admin pour ce client. */
  clientConfigPermissions?: ClientConfigPermissions;
  displayName?: {
    prenom: string;
    nom: string;
    telephone_fixe: string;
    telephone_mobile: string;
  };
}

type TabId = 'profil' | 'securite' | 'notifications' | 'integrations' | 'facturation' | 'donnees' | 'apparence' | 'sp' | 'sp-questions' | 'sp-calculs' | 'sp-remises' | 'equipe';

const SP_QUESTIONS_SUBTAB_MAP: Array<{ id: QuestionsSpSubTabId; perm: keyof ClientConfigPermissions }> = [
  { id: 'questions', perm: 'sp_questions' },
  { id: 'mode_direct', perm: 'sp_mode_direct' },
  { id: 'objectifs', perm: 'sp_objectifs' },
  { id: 'reference', perm: 'sp_reference' },
  { id: 'mode_client', perm: 'sp_mode_client' },
  { id: 'apparence', perm: 'sp_apparence' },
  { id: 'preferences_produits', perm: 'sp_preferences_produits' },
  { id: 'ordre_categories', perm: 'sp_ordre_categories' },
  { id: 'libelles', perm: 'sp_libelles' },
];

/** `?tab=calendriers` (anciens liens) ouvre désormais l'onglet Intégrations. */
function normalizeTabParam(value: string | null): TabId {
  if (!value) return 'profil';
  return (value === 'calendriers' ? 'integrations' : value) as TabId;
}

function getVisibleTabs(
  role?: OrgRole,
  permissions?: OrgPermissions,
  configPerms: ClientConfigPermissions = DEFAULT_CLIENT_CONFIG_PERMISSIONS,
): TabId[] {
  const isOwner = role === 'owner';
  const base: TabId[] = ['profil', 'securite', 'integrations'];
  if (isOwner || permissions?.view_credits_billing) {
    base.push('facturation', 'donnees');
  }
  const memberAllowed = isOwner || Boolean(permissions?.manage_templates);
  if (memberAllowed) {
    if (SP_QUESTIONS_SUBTAB_MAP.some((item) => configPerms[item.perm])) {
      base.push('sp-questions');
    }
    if (configPerms.sp_calcul_loyer || configPerms.sp_calcul_resiliation) {
      base.push('sp-calculs');
    }
    if (configPerms.sp_remises_operateurs || configPerms.sp_codes_promo) {
      base.push('sp-remises');
    }
  }
  return isOwner ? [...base, 'equipe'] : base;
}
type CalculsSubTabId = 'loyer' | 'resiliation';
type RemisesSubTabId = 'regles_remise' | 'codes_promo';
type QuestionsSpSubTabId = 'questions' | 'mode_direct' | 'objectifs' | 'reference' | 'mode_client' | 'apparence' | 'preferences_produits' | 'ordre_categories' | 'libelles';
type NotificationKey =
  | 'email_proposition_generee'
  | 'email_recharge'
  | 'resume_hebdomadaire'
  | 'rappel_engagement';

type NotificationsPreferences = {
  alerte_credits_faibles: boolean;
  seuil_credits: number;
} & Record<NotificationKey, boolean>;

type ThemePreference = 'light' | 'dark' | 'system';
type DensityPreference = 'compact' | 'confortable';
type HomePagePreference = '/dashboard' | '/templates' | '/propositions';
type HistoryReportPeriod =
  | 'current_month'
  | 'last_month'
  | 'last_3_months'
  | 'last_6_months'
  | 'current_year'
  | 'last_year'
  | 'custom';

function buildLocalDate(yyyyMmDd: string): Date | null {
  const parts = yyyyMmDd.split('-');
  if (parts.length !== 3) return null;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > 31) return null;
  const d = new Date(year, month - 1, day, 0, 0, 0, 0);
  return Number.isFinite(d.getTime()) ? d : null;
}

function addDays(d: Date, days: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 0, 0, 0, 0);
}

function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0);
}

function startOfYear(d: Date): Date {
  return new Date(d.getFullYear(), 0, 1, 0, 0, 0, 0);
}

// Aperçu du bandeau SP (réplique simplifiée du PDF)
function SpPreviewBanner({
  primaryColor,
  logoUrl,
  logoPosition,
  logoSize,
  titleText,
  titleColor,
  titleAlignment,
  subtitleText,
  subtitleColor,
  subtitleAlignment,
}: {
  primaryColor: string;
  logoUrl?: string;
  logoPosition: SpLogoPosition;
  logoSize: SpLogoSize;
  titleText: string;
  titleColor: string;
  titleAlignment: SpTextAlignment;
  subtitleText: string;
  subtitleColor: string;
  subtitleAlignment: SpTextAlignment;
}) {
  const alignToTextClass = (a: SpTextAlignment) =>
    a === 'center' ? 'text-center' : a === 'right' ? 'text-right' : 'text-left';
  const logoHeight =
    logoSize === 'small' ? 24 : logoSize === 'large' ? 52 : 36;
  // eslint-disable-next-line @next/next/no-img-element
  const logo = logoUrl ? (
    <img
      src={logoUrl}
      alt="logo"
      style={{ height: `${logoHeight}px` }}
      className="object-contain bg-white/10 rounded px-1"
    />
  ) : null;

  const titleNode = (
    <div className="leading-tight w-full" style={{ color: titleColor }}>
      <div className={`font-bold text-lg truncate ${alignToTextClass(titleAlignment)}`}>{titleText}</div>
      {subtitleText && (
        <div
          className={`text-xs mt-0.5 truncate ${alignToTextClass(subtitleAlignment)}`}
          style={{ color: subtitleColor }}
        >
          {subtitleText}
        </div>
      )}
    </div>
  );

  let layout;
  if (!logo) {
    layout = <div className="p-4" style={{ backgroundColor: primaryColor }}>{titleNode}</div>;
  } else if (logoPosition === 'left') {
    layout = (
      <div className="p-4 flex items-center gap-3" style={{ backgroundColor: primaryColor }}>
        {logo}
        <div className="flex-1 min-w-0">{titleNode}</div>
      </div>
    );
  } else if (logoPosition === 'center') {
    layout = (
      <div className="p-4 flex flex-col items-center gap-2" style={{ backgroundColor: primaryColor }}>
        {logo}
        <div className="text-center">{titleNode}</div>
      </div>
    );
  } else if (logoPosition === 'above') {
    layout = (
      <div className="p-4 flex flex-col gap-2" style={{ backgroundColor: primaryColor }}>
        {logo}
        {titleNode}
      </div>
    );
  } else if (logoPosition === 'below') {
    layout = (
      <div className="p-4 flex flex-col gap-2" style={{ backgroundColor: primaryColor }}>
        {titleNode}
        {logo}
      </div>
    );
  } else {
    // right (default)
    layout = (
      <div className="p-4 flex items-center justify-between gap-3" style={{ backgroundColor: primaryColor }}>
        <div className="flex-1 min-w-0">{titleNode}</div>
        {logo}
      </div>
    );
  }

  return layout;
}

export default function SettingsPage({
  organization,
  userEmail,
  transactions,
  propositions,
  templates,
  propositionsCount,
  oldestProposition,
  billingStats,
  role,
  permissions,
  clientConfigPermissions = DEFAULT_CLIENT_CONFIG_PERMISSIONS,
  displayName
}: SettingsPageProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const visibleTabs = useMemo(
    () => getVisibleTabs(role, permissions, clientConfigPermissions),
    [role, permissions, clientConfigPermissions],
  );
  const canViewBilling = role === 'owner' || !!permissions?.view_credits_billing;
  const canShowSpQuestionsTab = visibleTabs.includes('sp-questions');
  const canShowSpCalculsTab = visibleTabs.includes('sp-calculs');
  const canShowSpRemisesTab = visibleTabs.includes('sp-remises');
  const requestedTab = normalizeTabParam(searchParams.get('tab'));
  const currentTab = visibleTabs.includes(requestedTab) ? requestedTab : 'profil';
  // Un commercial n'a pas la main sur les champs société (nom, logo, siret, adresse, code postal,
  // ville, email) : ils sont gérés par le compte principal (propriétaire) et affichés en lecture seule.
  const isOwner = role !== 'commercial';

  const firstSpQuestionsSubTab =
    SP_QUESTIONS_SUBTAB_MAP.find((item) => clientConfigPermissions[item.perm])?.id ?? 'questions';
  const firstCalculsSubTab: CalculsSubTabId = clientConfigPermissions.sp_calcul_loyer
    ? 'loyer'
    : 'resiliation';
  const firstRemisesSubTab: RemisesSubTabId = clientConfigPermissions.sp_remises_operateurs
    ? 'regles_remise'
    : 'codes_promo';

  const [isLoading, setIsLoading] = useState(false);
  const [isStripePortalLoading, setIsStripePortalLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>(currentTab);
  const [calculsSubTab, setCalculsSubTab] = useState<CalculsSubTabId>(firstCalculsSubTab);
  const [remisesSubTab, setRemisesSubTab] = useState<RemisesSubTabId>(firstRemisesSubTab);
  const [questionsSpSubTab, setQuestionsSpSubTab] = useState<QuestionsSpSubTabId>(firstSpQuestionsSubTab);

  // Profile State
  // Champs société : toujours initialisés depuis `organization` (affichage seul pour un commercial).
  // Champs contact personnel : pour un propriétaire, `organization.contact_*` ; pour un commercial,
  // `displayName` (issu de organization_members via ctx.displayName), pas de organization.contact_*.
  const [profileData, setProfileData] = useState({
    nom: organization.nom || '',
    email: isOwner ? (organization.email || userEmail) : userEmail,
    siret: organization.siret || '',
    adresse: organization.adresse || '',
    code_postal: organization.code_postal || '',
    ville: organization.ville || '',
    logo_url: organization.logo_url || '',
    contact_prenom: isOwner ? (organization.contact_prenom || '') : (displayName?.prenom || ''),
    contact_nom: isOwner ? (organization.contact_nom || '') : (displayName?.nom || ''),
    telephone_fixe: isOwner ? (organization.telephone_fixe || '') : (displayName?.telephone_fixe || ''),
    telephone_mobile: isOwner ? (organization.telephone_mobile || '') : (displayName?.telephone_mobile || ''),
  });

  // Password State
  const [passwordData, setPasswordData] = useState({
    password: '',
    confirmPassword: '',
  });

  // Notifications State
  const [notifications, setNotifications] = useState<NotificationsPreferences>({
    alerte_credits_faibles: organization.preferences?.notifications?.alerte_credits_faibles ?? true,
    seuil_credits: organization.preferences?.notifications?.seuil_credits ?? 10,
    email_proposition_generee: organization.preferences?.notifications?.email_proposition_generee ?? false,
    email_recharge: organization.preferences?.notifications?.email_recharge ?? true,
    resume_hebdomadaire: organization.preferences?.notifications?.resume_hebdomadaire ?? false,
    rappel_engagement: organization.preferences?.notifications?.rappel_engagement ?? false,
  });

  // Billing State
  const [billingData, setBillingData] = useState({
    nom_facturation: organization.nom_facturation || '',
    email_facturation: organization.email_facturation || '',
    adresse_ligne1_facturation: organization.adresse_ligne1_facturation || organization.adresse_facturation || '',
    adresse_ligne2_facturation: organization.adresse_ligne2_facturation || '',
    ville_facturation: organization.ville_facturation || '',
    code_postal_facturation: organization.code_postal_facturation || '',
    pays_facturation: organization.pays_facturation || 'FR',
    telephone_facturation: organization.telephone_facturation || '',
    recharge_auto: organization.preferences?.recharge_auto || {
      actif: false,
      seuil: 5,
      montant: 50
    }
  });

  // SP Customization State
  const defaultCompanyName = organization.nom || '';
  const defaultFooterText =
    organization.pdf_footer_text || `Généré par PropoBoost pour ${defaultCompanyName || 'Organisation'}`;
  const defaultLogoUrl = organization.pdf_header_logo_url || organization.logo_url || '';
  const DEFAULT_SP_TITLE_TEXT = 'ANALYSE COMPARATIVE';
  const DEFAULT_SP_SUBTITLE_TEXT = 'Optimisation des services télécoms';
  const DEFAULT_SP_TITLE_COLOR = '#FFFFFF';
  const DEFAULT_SP_SUBTITLE_COLOR = '#CCE5FF';
  const DEFAULT_SP_TITLE_SIZE = 32;
  const DEFAULT_SP_SUBTITLE_SIZE = 16;
  const initialSp: SpCustomization = organization.preferences?.sp_customization || {};
  const [spCustom, setSpCustom] = useState<{
    logo_url: string;
    primary_color: string;
    footer_text: string;
    output_format: SpOutputFormat;
    logo_size: SpLogoSize;
    logo_position: SpLogoPosition;
    title_text: string;
    title_size: number;
    title_color: string;
    title_alignment: SpTextAlignment;
    subtitle_text: string;
    subtitle_size: number;
    subtitle_color: string;
    subtitle_alignment: SpTextAlignment;
  }>({
    logo_url: initialSp.logo_url ?? defaultLogoUrl,
    primary_color: initialSp.primary_color ?? DEFAULT_SP_PRIMARY_HEX,
    footer_text: initialSp.footer_text ?? defaultFooterText,
    output_format: initialSp.output_format ?? 'pdf',
    logo_size: initialSp.logo_size ?? 'medium',
    logo_position: initialSp.logo_position ?? 'right',
    title_text: initialSp.title_text ?? DEFAULT_SP_TITLE_TEXT,
    title_size: initialSp.title_size ?? DEFAULT_SP_TITLE_SIZE,
    title_color: initialSp.title_color ?? DEFAULT_SP_TITLE_COLOR,
    title_alignment: initialSp.title_alignment ?? 'left',
    subtitle_text: initialSp.subtitle_text ?? DEFAULT_SP_SUBTITLE_TEXT,
    subtitle_size: initialSp.subtitle_size ?? DEFAULT_SP_SUBTITLE_SIZE,
    subtitle_color: initialSp.subtitle_color ?? DEFAULT_SP_SUBTITLE_COLOR,
    subtitle_alignment: initialSp.subtitle_alignment ?? 'left',
  });
  const [isSpSaving, setIsSpSaving] = useState(false);

  const [spBg, setSpBg] = useState<{
    type: 'none' | 'color' | 'gradient' | 'image';
    url: string;
    color: string;
    gradientFrom: string;
    gradientTo: string;
    gradientDirection: string;
    opacity: number;
    blur: number;
    overlay: number;
    position: string;
    size: 'cover' | 'contain' | 'auto' | '100% 100%';
    repeat: 'no-repeat' | 'repeat' | 'repeat-x' | 'repeat-y';
  }>({
    type: initialSp.questionnaire_bg_type ?? 'none',
    url: initialSp.questionnaire_bg_url ?? '',
    color: initialSp.questionnaire_bg_color ?? '#1e3a5f',
    gradientFrom: initialSp.questionnaire_bg_gradient?.from ?? '#1e3a5f',
    gradientTo: initialSp.questionnaire_bg_gradient?.to ?? '#0d4073',
    gradientDirection: initialSp.questionnaire_bg_gradient?.direction ?? '135deg',
    opacity: initialSp.questionnaire_bg_opacity ?? 100,
    blur: initialSp.questionnaire_bg_blur ?? 0,
    overlay: initialSp.questionnaire_bg_overlay ?? 0,
    position: initialSp.questionnaire_bg_position ?? 'center',
    size: initialSp.questionnaire_bg_size ?? 'cover',
    repeat: initialSp.questionnaire_bg_repeat ?? 'no-repeat',
  });
  const [spDesign, setSpDesign] = useState<'wizard' | 'chat'>(initialSp.questionnaire_design ?? 'wizard');
  const [isSpBgSaving, setIsSpBgSaving] = useState(false);
  const [isSpBgUploading, setIsSpBgUploading] = useState(false);

  const [discountProducts, setDiscountProducts] = useState<CatalogueProduit[]>([]);
  const [discountQuestions, setDiscountQuestions] = useState<SpQuestion[]>([]);
  // Appearance State
  const [appearance, setAppearance] = useState<{
    theme: ThemePreference;
    densite: DensityPreference;
    page_accueil: HomePagePreference;
  }>({
    theme: (organization.preferences?.theme as ThemePreference) || 'light',
    densite: (organization.preferences?.densite as DensityPreference) || 'confortable',
    page_accueil: (organization.preferences?.page_accueil as HomePagePreference) || '/dashboard',
  });

  // Modals state
  const [showDeleteAccountModal, setShowDeleteAccountModal] = useState(false);
  const [showDeletePropositionsModal, setShowDeletePropositionsModal] = useState(false);
  const [isDeletingPropositions, setIsDeletingPropositions] = useState(false);
  const [deleteMode, setDeleteMode] = useState<'all' | 'older_than_30_days' | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  const [isHistoryExportLoading, setIsHistoryExportLoading] = useState(false);
  const [historyReportPeriod, setHistoryReportPeriod] = useState<HistoryReportPeriod>('current_month');
  const [historyReportCustomStart, setHistoryReportCustomStart] = useState('');
  const [historyReportCustomEnd, setHistoryReportCustomEnd] = useState('');
  const [historyReportCounts, setHistoryReportCounts] = useState<{
    propositionsCount: number | null;
    transactionsCount: number | null;
    isLoading: boolean;
  }>({ propositionsCount: null, transactionsCount: null, isLoading: false });

  useEffect(() => {
    const tab = normalizeTabParam(searchParams.get('tab'));
    const nextTab = tab && visibleTabs.includes(tab) ? tab : 'profil';
    if (nextTab !== activeTab) {
      setActiveTab(nextTab);
    }
  }, [searchParams, activeTab, visibleTabs]);

  useEffect(() => {
    document.documentElement.dataset.theme = appearance.theme;
    document.documentElement.dataset.density = appearance.densite;
  }, [appearance.theme, appearance.densite]);

  useEffect(() => {
    if (activeTab !== 'sp-remises') return;
    let cancelled = false;
    const loadProducts = async () => {
      try {
        const res = await fetch('/api/catalogue');
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok && Array.isArray(data?.produits)) setDiscountProducts(data.produits as CatalogueProduit[]);
        const questionResults = await Promise.all(
          templates.map((template) =>
            fetch(`/api/templates/${template.id}/sp-questions`).then((r) => r.json()).catch(() => ({ questions: [] }))
          )
        );
        if (!cancelled) {
          setDiscountQuestions(questionResults.flatMap((result) => result.questions ?? []) as SpQuestion[]);
        }
      } catch {
        if (!cancelled) setDiscountProducts([]);
      }
    };
    loadProducts();
    return () => { cancelled = true; };
  }, [activeTab, templates]);

  const handleTabChange = (tab: TabId) => {
    setActiveTab(tab);
    router.push(`/settings?tab=${tab}`);
  };

  const notificationItems: Array<{ id: NotificationKey; label: string; desc: string }> = [
    {
      id: 'email_proposition_generee',
      label: 'Email à chaque proposition',
      desc: 'Recevez un email de confirmation à chaque proposition créée',
    },
    { id: 'email_recharge', label: 'Email à chaque recharge', desc: 'Confirmation de paiement par email' },
    {
      id: 'resume_hebdomadaire',
      label: 'Résumé hebdomadaire',
      desc: 'Récapitulatif de votre activité envoyé chaque lundi',
    },
    {
      id: 'rappel_engagement',
      label: "Rappel de fin d'engagement",
      desc: "Alerte quand les dates de fin d'engagement approchent",
    },
  ];

  const themeOptions: Array<{
    id: ThemePreference;
    label: string;
    icon: ComponentType<{ className?: string }>;
  }> = [
    { id: 'light', label: 'Clair', icon: Sun },
    { id: 'dark', label: 'Sombre', icon: Moon },
    { id: 'system', label: 'Système', icon: Monitor },
  ];

  const densityOptions: Array<{ id: DensityPreference; label: string }> = [
    { id: 'compact', label: 'Compact' },
    { id: 'confortable', label: 'Confortable' },
  ];

  const setNotificationValue = (key: NotificationKey, value: boolean) => {
    setNotifications((prev) => ({ ...prev, [key]: value }));
  };

  // --- ACTIONS ---

  const handleUpdateProfile = async () => {
    setIsLoading(true);
    try {
      // Un commercial ne peut modifier que ses coordonnées personnelles ; on n'envoie donc jamais les
      // champs société, même si `profileData` les contient (ils y restent pour l'affichage lecture seule).
      const body = isOwner
        ? profileData
        : {
            prenom: profileData.contact_prenom,
            nom: profileData.contact_nom,
            telephone_fixe: profileData.telephone_fixe,
            telephone_mobile: profileData.telephone_mobile,
          };
      const res = await fetch('/api/settings/update-profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (!res.ok) throw new Error('Erreur lors de la mise à jour');

      await res.json().catch(() => null);
      toast.success('Profil mis à jour avec succès');
      router.refresh();
    } catch (error) {
      toast.error('Erreur lors de la mise à jour du profil');
    } finally {
      setIsLoading(false);
    }
  };

  const handleUploadLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    
    const file = e.target.files[0];
    if (file.size > 2 * 1024 * 1024) {
      toast.error('Le fichier est trop volumineux (max 2MB)');
      return;
    }

    const formData = new FormData();
    formData.append('file', file);

    const toastId = toast.loading('Téléchargement du logo...');

    try {
      const res = await fetch('/api/settings/upload-logo', {
        method: 'POST',
        body: formData,
      });

      if (!res.ok) throw new Error('Erreur upload');

      const data = await res.json();
      setProfileData(prev => ({ ...prev, logo_url: data.logo_url }));
      toast.success('Logo mis à jour', { id: toastId });
      router.refresh();
    } catch (error) {
      toast.error('Erreur lors du téléchargement du logo', { id: toastId });
    }
  };

  const handleUpdatePassword = async () => {
    if (passwordData.password !== passwordData.confirmPassword) {
      toast.error('Les mots de passe ne correspondent pas');
      return;
    }
    if (passwordData.password.length < 8) {
      toast.error('Le mot de passe doit faire au moins 8 caractères');
      return;
    }

    setIsLoading(true);
    try {
      const res = await fetch('/api/settings/update-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: passwordData.password }),
      });

      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || 'Erreur inconnue');
      }
      
      toast.success('Mot de passe mis à jour');
      setPasswordData({ password: '', confirmPassword: '' });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Erreur lors de la mise à jour du mot de passe';
      toast.error(message);
    } finally {
      setIsLoading(false);
    }
  };

  const handleDeleteAccount = () => {
    setShowDeleteAccountModal(false);
    toast.success('Demande de suppression envoyée à l\'administrateur');
  };

  const handleUpdateNotifications = async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/settings/update-preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notifications }),
      });

      if (!res.ok) throw new Error('Erreur');
      
      toast.success('Préférences de notifications enregistrées');
      router.refresh();
    } catch (error) {
      toast.error('Erreur lors de la sauvegarde');
    } finally {
      setIsLoading(false);
    }
  };

  const handleUpdateBilling = async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/settings/update-billing', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nom_facturation: billingData.nom_facturation,
          email_facturation: billingData.email_facturation,
          telephone_facturation: billingData.telephone_facturation,
          adresse_ligne1_facturation: billingData.adresse_ligne1_facturation,
          adresse_ligne2_facturation: billingData.adresse_ligne2_facturation,
          ville_facturation: billingData.ville_facturation,
          code_postal_facturation: billingData.code_postal_facturation,
          pays_facturation: billingData.pays_facturation
        }),
      });

      // Update recharge auto preferences separately
      await fetch('/api/settings/update-preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recharge_auto: billingData.recharge_auto }),
      });

      if (!res.ok) throw new Error('Erreur');
      
      toast.success('Informations de facturation enregistrées');
      router.refresh();
    } catch (error) {
      toast.error('Erreur lors de la sauvegarde');
    } finally {
      setIsLoading(false);
    }
  };

  const handleStripePortal = async () => {
    if (isStripePortalLoading) return;
    setIsStripePortalLoading(true);
    const toastId = toast.loading('Ouverture du portail Stripe...');

    // Ouvrir une fenêtre vide immédiatement pour éviter le blocage des pop-ups
    const newWindow = window.open('', '_blank');

    try {
      if (!newWindow) {
        throw new Error('Pop-up bloqué');
      }
      
      // Message d'attente dans la nouvelle fenêtre
      newWindow.document.write(`
        <html>
          <head>
            <title>Redirection Stripe...</title>
            <style>
              body { font-family: system-ui, -apple-system, sans-serif; display: flex; justify-content: center; align-items: center; height: 100vh; margin: 0; background: #f9fafb; color: #111827; }
              .container { text-align: center; }
              .spinner { border: 3px solid #f3f3f3; border-top: 3px solid #3b82f6; border-radius: 50%; width: 24px; height: 24px; animation: spin 1s linear infinite; margin: 0 auto 16px; }
              @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
            </style>
          </head>
          <body>
            <div class="container">
              <div class="spinner"></div>
              <p>Chargement de votre espace client Stripe...</p>
            </div>
          </body>
        </html>
      `);

      const res = await fetch('/api/stripe/customer-portal', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      
      if (!res.ok || data.error) {
        newWindow.close();
        toast.error(data?.error || 'Impossible d’ouvrir le portail Stripe', { id: toastId });
        return;
      }

      if (data.url) {
        newWindow.location.href = data.url;
        toast.success('Portail Stripe ouvert dans un nouvel onglet', { id: toastId });
        return;
      }
      
      newWindow.close();
      toast.error('URL Stripe manquante', { id: toastId });
    } catch (error) {
      if (newWindow) newWindow.close();
      toast.error('Veuillez autoriser les pop-ups pour accéder à Stripe', { id: toastId });
    } finally {
      setIsStripePortalLoading(false);
    }
  };

  const downloadResponseAsFile = async (res: Response, fallbackFileName: string) => {
    const contentDisposition = res.headers.get('content-disposition') || '';
    const match = /filename\*?=(?:UTF-8''|")?([^\";]+)\"?/i.exec(contentDisposition);
    const headerFileName = match?.[1] ? decodeURIComponent(match[1]) : null;
    const fileName = headerFileName || fallbackFileName;

    const blob = await res.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);
  };

  const getHistoryReportRange = useCallback((): { start: Date; endExclusive: Date } | null => {
    const now = new Date();
    const tomorrowStart = addDays(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0), 1);

    if (historyReportPeriod === 'current_month') {
      return { start: startOfMonth(now), endExclusive: tomorrowStart };
    }
    if (historyReportPeriod === 'last_month') {
      const start = startOfMonth(new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0));
      const endExclusive = startOfMonth(now);
      return { start, endExclusive };
    }
    if (historyReportPeriod === 'last_3_months') {
      const start = new Date(now.getFullYear(), now.getMonth() - 3, now.getDate(), 0, 0, 0, 0);
      return { start, endExclusive: tomorrowStart };
    }
    if (historyReportPeriod === 'last_6_months') {
      const start = new Date(now.getFullYear(), now.getMonth() - 6, now.getDate(), 0, 0, 0, 0);
      return { start, endExclusive: tomorrowStart };
    }
    if (historyReportPeriod === 'current_year') {
      return { start: startOfYear(now), endExclusive: tomorrowStart };
    }
    if (historyReportPeriod === 'last_year') {
      const start = startOfYear(new Date(now.getFullYear() - 1, 0, 1, 0, 0, 0, 0));
      const endExclusive = startOfYear(now);
      return { start, endExclusive };
    }
    if (historyReportPeriod === 'custom') {
      const start = buildLocalDate(historyReportCustomStart);
      const end = buildLocalDate(historyReportCustomEnd);
      if (!start || !end) return null;
      const endExclusive = addDays(end, 1);
      if (start.getTime() >= endExclusive.getTime()) return null;
      return { start, endExclusive };
    }
    return null;
  }, [historyReportPeriod, historyReportCustomStart, historyReportCustomEnd]);

  useEffect(() => {
    const range = getHistoryReportRange();
    if (!range) {
      setHistoryReportCounts((prev) => ({ ...prev, propositionsCount: null, transactionsCount: null, isLoading: false }));
      return;
    }

    const controller = new AbortController();
    setHistoryReportCounts((prev) => ({ ...prev, isLoading: true }));

    const run = async () => {
      try {
        const params = new URLSearchParams({
          start: range.start.toISOString(),
          end: range.endExclusive.toISOString(),
        });
        const res = await fetch(`/api/settings/export-history-stats?${params.toString()}`, {
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setHistoryReportCounts((prev) => ({ ...prev, propositionsCount: null, transactionsCount: null, isLoading: false }));
          return;
        }
        setHistoryReportCounts({
          propositionsCount: typeof data?.propositionsCount === 'number' ? data.propositionsCount : null,
          transactionsCount: typeof data?.transactionsCount === 'number' ? data.transactionsCount : null,
          isLoading: false,
        });
      } catch {
        if (controller.signal.aborted) return;
        setHistoryReportCounts((prev) => ({ ...prev, propositionsCount: null, transactionsCount: null, isLoading: false }));
      }
    };

    run();
    return () => controller.abort();
  }, [getHistoryReportRange]);

  const handleExportHistoryXlsx = async () => {
    if (isHistoryExportLoading) return;
    const range = getHistoryReportRange();
    if (!range) {
      toast.error(
        historyReportPeriod === 'custom'
          ? 'Veuillez renseigner une période valide'
          : 'Période invalide'
      );
      return;
    }
    setIsHistoryExportLoading(true);
    const toastId = toast.loading('Génération du fichier Excel...');
    try {
      const params = new URLSearchParams({
        start: range.start.toISOString(),
        end: range.endExclusive.toISOString(),
      });
      const res = await fetch(`/api/settings/export-history-xlsx?${params.toString()}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data?.error || 'Export Excel impossible', { id: toastId });
        return;
      }
      await downloadResponseAsFile(
        res,
        `historique-propoboost-${new Date().toISOString().split('T')[0]}.xlsx`
      );
      toast.success('Excel téléchargé', { id: toastId });
    } catch {
      toast.error('Erreur lors de la génération Excel', { id: toastId });
    } finally {
      setIsHistoryExportLoading(false);
    }
  };

  const handleDeletePropositions = async (mode: 'all' | 'older_than_30_days') => {
    setIsDeletingPropositions(true);
    try {
      const res = await fetch('/api/settings/delete-propositions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });
      const data = await res.json();
      
      if (!res.ok) throw new Error(data.error);
      
      toast.success(`${data.deleted_count} propositions supprimées`);
      setShowDeletePropositionsModal(false);
      setDeleteConfirmText('');
      setDeleteMode(null);
      router.refresh();
    } catch (error) {
      toast.error('Erreur lors de la suppression');
    } finally {
      setIsDeletingPropositions(false);
    }
  };

  const handleUploadSpLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    const file = e.target.files[0];
    if (file.size > 2 * 1024 * 1024) {
      toast.error('Le fichier est trop volumineux (max 2MB)');
      return;
    }
    const formData = new FormData();
    formData.append('file', file);
    const toastId = toast.loading('Téléchargement du logo SP...');
    try {
      const res = await fetch('/api/settings/upload-sp-logo', {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || 'Erreur upload');
      }
      const data = await res.json();
      setSpCustom((prev) => ({ ...prev, logo_url: data.logo_url }));
      toast.success('Logo SP mis à jour', { id: toastId });
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Erreur upload logo SP', { id: toastId });
    }
  };

  const handleUploadSpBackground = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    const file = e.target.files[0];
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Le fichier est trop volumineux (max 5MB)');
      return;
    }
    const formData = new FormData();
    formData.append('file', file);
    const toastId = toast.loading('Téléchargement du fond d\'écran...');
    setIsSpBgUploading(true);
    try {
      const res = await fetch('/api/settings/upload-sp-background', {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || 'Erreur upload');
      }
      const data = await res.json();
      setSpBg((prev) => ({ ...prev, url: data.bg_url, type: 'image' }));
      toast.success('Fond d\'écran mis à jour', { id: toastId });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Erreur upload fond SP', { id: toastId });
    } finally {
      setIsSpBgUploading(false);
    }
  };

  const handleSaveSpBackground = async () => {
    if (isSpBgSaving) return;
    setIsSpBgSaving(true);
    try {
      const currentSp = organization.preferences?.sp_customization || {};
      const payload: SpCustomization = {
        ...currentSp,
        questionnaire_design: spDesign,
        questionnaire_bg_type: spBg.type,
        questionnaire_bg_url: spBg.url || undefined,
        questionnaire_bg_color: spBg.type === 'color' ? spBg.color : undefined,
        questionnaire_bg_gradient: spBg.type === 'gradient'
          ? { from: spBg.gradientFrom, to: spBg.gradientTo, direction: spBg.gradientDirection }
          : undefined,
        questionnaire_bg_opacity: spBg.opacity,
        questionnaire_bg_blur: spBg.blur,
        questionnaire_bg_overlay: spBg.overlay,
        questionnaire_bg_position: spBg.position,
        questionnaire_bg_size: spBg.size,
        questionnaire_bg_repeat: spBg.repeat,
      };
      const res = await fetch('/api/settings/update-preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sp_customization: payload }),
      });
      if (!res.ok) throw new Error('Erreur');
      toast.success('Apparence du questionnaire enregistrée');
      router.refresh();
    } catch {
      toast.error('Erreur lors de la sauvegarde');
    } finally {
      setIsSpBgSaving(false);
    }
  };

  const handleSaveSpCustomization = async () => {
    if (isSpSaving) return;
    // Validation couleur hex
    if (!/^#[0-9a-fA-F]{6}$/.test(spCustom.primary_color)) {
      toast.error('La couleur doit être au format hexadécimal (#RRGGBB)');
      return;
    }
    // Validation couleurs titre/sous-titre
    if (!/^#[0-9a-fA-F]{6}$/.test(spCustom.title_color)) {
      toast.error('La couleur du titre doit être au format hexadécimal (#RRGGBB)');
      return;
    }
    if (!/^#[0-9a-fA-F]{6}$/.test(spCustom.subtitle_color)) {
      toast.error('La couleur du sous-titre doit être au format hexadécimal (#RRGGBB)');
      return;
    }
    setIsSpSaving(true);
    try {
      const payload: SpCustomization = {
        logo_url: spCustom.logo_url || undefined,
        primary_color: spCustom.primary_color,
        footer_text: spCustom.footer_text || undefined,
        output_format: spCustom.output_format,
        logo_size: spCustom.logo_size,
        logo_position: spCustom.logo_position,
        title_text: spCustom.title_text || undefined,
        title_size: spCustom.title_size,
        title_color: spCustom.title_color,
        title_alignment: spCustom.title_alignment,
        subtitle_text: spCustom.subtitle_text,
        subtitle_size: spCustom.subtitle_size,
        subtitle_color: spCustom.subtitle_color,
        subtitle_alignment: spCustom.subtitle_alignment,
      };
      const res = await fetch('/api/settings/update-preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sp_customization: payload }),
      });
      if (!res.ok) throw new Error('Erreur');
      toast.success('Personnalisation SP enregistrée');
      router.refresh();
    } catch (error) {
      toast.error('Erreur lors de la sauvegarde');
    } finally {
      setIsSpSaving(false);
    }
  };

  const handleResetSpCustomization = () => {
    setSpCustom({
      logo_url: defaultLogoUrl,
      primary_color: DEFAULT_SP_PRIMARY_HEX,
      footer_text: defaultFooterText,
      output_format: 'pdf',
      logo_size: 'medium',
      logo_position: 'right',
      title_text: DEFAULT_SP_TITLE_TEXT,
      title_size: DEFAULT_SP_TITLE_SIZE,
      title_color: DEFAULT_SP_TITLE_COLOR,
      title_alignment: 'left',
      subtitle_text: DEFAULT_SP_SUBTITLE_TEXT,
      subtitle_size: DEFAULT_SP_SUBTITLE_SIZE,
      subtitle_color: DEFAULT_SP_SUBTITLE_COLOR,
      subtitle_alignment: 'left',
    });
    toast.info('Valeurs par défaut restaurées (pensez à enregistrer)');
  };

  const handleUpdateAppearance = async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/settings/update-preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(appearance),
      });

      if (!res.ok) throw new Error('Erreur');
      
      toast.success('Préférences d\'apparence enregistrées');
      router.refresh();
    } catch (error) {
      toast.error('Erreur lors de la sauvegarde');
    } finally {
      setIsLoading(false);
    }
  };

  // --- RENDER HELPERS ---

  const TabButton = ({
    id,
    label,
    icon: Icon,
  }: {
    id: TabId;
    label: string;
    icon: ComponentType<{ className?: string }>;
  }) => (
    <button
      onClick={() => handleTabChange(id)}
      className={`flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md transition-colors ${
        activeTab === id 
          ? 'bg-blue-50 text-blue-700 border-blue-200 border' 
          : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
      }`}
    >
      <Icon className="w-4 h-4" />
      {label}
    </button>
  );

  const maxPropositions = 15;
  const clampedPropositionsCount = Math.min(Math.max(propositionsCount, 0), maxPropositions);
  const propositionsProgress = Math.round((clampedPropositionsCount / maxPropositions) * 100);
  const propositionsProgressColor =
    clampedPropositionsCount < 10 ? 'bg-blue-600' : clampedPropositionsCount < 14 ? 'bg-orange-500' : 'bg-red-600';

  const activeTemplatesCount = templates.filter((t) => t.statut === 'actif').length;
  const totalExportablesCount = propositions.length + transactions.length;

  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - 30);
  const olderThan30DaysCount = propositions.filter((p) => new Date(p.created_at).getTime() < cutoffDate.getTime()).length;

  const pendingDeleteCount =
    deleteMode === 'all' ? propositionsCount : deleteMode === 'older_than_30_days' ? olderThan30DaysCount : 0;

  const formatShortDate = (value: string) =>
    new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(value));

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold text-gray-900">Paramètres</h1>
        <p className="text-gray-500">Gérez vos préférences et les informations de votre entreprise.</p>
      </div>

      {/* Mobile Select */}
      <div className="md:hidden">
        <select 
          value={activeTab} 
          onChange={(e) => handleTabChange(e.target.value as TabId)}
          className="w-full p-2 border border-gray-300 rounded-md"
        >
          <option value="profil">Profil & Entreprise</option>
          <option value="securite">Sécurité</option>
          <option value="integrations">Intégrations</option>
          {canViewBilling && <option value="facturation">Facturation</option>}
          {canViewBilling && <option value="donnees">Données</option>}
          {canShowSpQuestionsTab && <option value="sp-questions">SP situation proposée</option>}
          {canShowSpCalculsTab && <option value="sp-calculs">Calculs SP</option>}
          {canShowSpRemisesTab && <option value="sp-remises">Remises SP</option>}
          {role === 'owner' && <option value="equipe">Équipe</option>}
        </select>
      </div>

      {/* Desktop Tabs */}
      <div className="hidden md:flex flex-wrap gap-2 border-b border-gray-200 pb-2">
        <TabButton id="profil" label="Profil & Entreprise" icon={Building} />
        <TabButton id="securite" label="Sécurité" icon={Shield} />
        <TabButton id="integrations" label="Intégrations" icon={Plug} />
        {canViewBilling && <TabButton id="facturation" label="Facturation" icon={CreditCard} />}
        {canViewBilling && <TabButton id="donnees" label="Données" icon={Database} />}
        {canShowSpQuestionsTab && <TabButton id="sp-questions" label="SP situation proposée" icon={Bot} />}
        {canShowSpCalculsTab && <TabButton id="sp-calculs" label="Calculs" icon={Calculator} />}
        {canShowSpRemisesTab && <TabButton id="sp-remises" label="Remises" icon={Percent} />}
        {role === 'owner' && <TabButton id="equipe" label="Équipe" icon={Users} />}
      </div>

      {/* Content Area */}
      <div className="bg-white rounded-lg border border-gray-200 shadow-sm min-h-[400px]">
        {activeTab === 'integrations' && <IntegrationsTab isOwner={role === 'owner'} />}
        
        {/* SECTION 1: PROFIL */}
        {activeTab === 'profil' && (
          <div className="p-6 space-y-8">
            <div className="border-b border-gray-100 pb-4">
              <h2 className="text-lg font-semibold text-gray-900">Profil & Entreprise</h2>
              <p className="text-sm text-gray-500">Informations générales sur votre compte et votre société.</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Nom de l&apos;entreprise</label>
                  <input
                    type="text"
                    value={profileData.nom}
                    onChange={(e) => setProfileData({...profileData, nom: e.target.value})}
                    disabled={!isOwner}
                    className="w-full p-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-50 disabled:text-gray-500 disabled:cursor-not-allowed"
                  />
                  {!isOwner && (
                    <p className="text-xs text-gray-400 mt-1">Géré par le compte principal</p>
                  )}
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={profileData.email}
                    onChange={(e) => setProfileData({...profileData, email: e.target.value})}
                    disabled={!isOwner}
                    className="w-full p-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-50 disabled:text-gray-500 disabled:cursor-not-allowed"
                  />
                  {isOwner ? (
                    <p className="text-xs text-yellow-600 mt-1 flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" />
                      Modifier l&apos;email changera aussi vos identifiants de connexion.
                    </p>
                  ) : (
                    <p className="text-xs text-gray-400 mt-1">Géré par le compte principal</p>
                  )}
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Secteur d&apos;activité</label>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800 capitalize">
                      {organization.secteur}
                    </span>
                    <span className="text-xs text-gray-400">Contactez l&apos;administrateur pour modifier</span>
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Logo</label>
                  <div className="flex items-center gap-4">
                    <div className="w-16 h-16 rounded-full bg-gray-100 border border-gray-200 flex items-center justify-center overflow-hidden relative group">
                      {profileData.logo_url ? (
                        <img src={profileData.logo_url} alt="Logo" className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-gray-400 font-bold text-xl">{profileData.nom.substring(0, 2).toUpperCase()}</span>
                      )}
                      {isOwner && (
                        <div className="absolute inset-0 bg-black/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer">
                          <label htmlFor="logo-upload" className="cursor-pointer">
                            <Upload className="w-5 h-5 text-white" />
                          </label>
                        </div>
                      )}
                    </div>
                    <div className="flex-1">
                      {isOwner ? (
                        <>
                          <input
                            id="logo-upload"
                            type="file"
                            accept=".png,.jpg,.jpeg,.svg"
                            className="hidden"
                            onChange={handleUploadLogo}
                          />
                          <label
                            htmlFor="logo-upload"
                            className="inline-block px-3 py-1.5 border border-gray-300 rounded-md text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 cursor-pointer"
                          >
                            Changer le logo
                          </label>
                          {profileData.logo_url && (
                            <button
                              type="button"
                              onClick={() => {
                                setProfileData(prev => ({ ...prev, logo_url: '' }));
                              }}
                              className="ml-2 text-xs text-red-600 hover:underline"
                            >
                              Supprimer le logo
                            </button>
                          )}
                          <p className="text-xs text-gray-500 mt-1">PNG, JPG ou SVG. Max 2MB.</p>
                        </>
                      ) : (
                        <p className="text-xs text-gray-400">Géré par le compte principal</p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="border-t border-gray-100 pt-6">
              <h3 className="text-sm font-medium text-gray-900 mb-4">Contact</h3>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Prénom</label>
                  <input
                    type="text"
                    value={profileData.contact_prenom}
                    onChange={(e) => setProfileData({...profileData, contact_prenom: e.target.value})}
                    className="w-full p-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Nom</label>
                  <input
                    type="text"
                    value={profileData.contact_nom}
                    onChange={(e) => setProfileData({...profileData, contact_nom: e.target.value})}
                    className="w-full p-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Téléphone fixe</label>
                  <input
                    type="tel"
                    value={profileData.telephone_fixe}
                    onChange={(e) => setProfileData({...profileData, telephone_fixe: maskPhoneInput(e.target.value)})}
                    onBlur={(e) => setProfileData((prev) => ({...prev, telephone_fixe: normalizePhoneNumber(e.target.value)}))}
                    className="w-full p-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Téléphone mobile</label>
                  <input
                    type="tel"
                    value={profileData.telephone_mobile}
                    onChange={(e) => setProfileData({...profileData, telephone_mobile: maskPhoneInput(e.target.value)})}
                    onBlur={(e) => setProfileData((prev) => ({...prev, telephone_mobile: normalizePhoneNumber(e.target.value)}))}
                    className="w-full p-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  />
                </div>
              </div>
            </div>

            <div className="border-t border-gray-100 pt-6">
              <h3 className="text-sm font-medium text-gray-900 mb-4">Informations légales (optionnel)</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">SIRET</label>
                  <input
                    type="text"
                    value={profileData.siret}
                    onChange={(e) => setProfileData({...profileData, siret: e.target.value})}
                    disabled={!isOwner}
                    className="w-full p-2 border border-gray-300 rounded-md disabled:bg-gray-50 disabled:text-gray-500 disabled:cursor-not-allowed"
                    placeholder="123 456 789 00012"
                  />
                  {!isOwner && (
                    <p className="text-xs text-gray-400 mt-1">Géré par le compte principal</p>
                  )}
                </div>
                <div className="md:col-span-2">
                  <label className="block text-sm font-medium text-gray-700 mb-1">Adresse</label>
                  <input
                    type="text"
                    value={profileData.adresse}
                    onChange={(e) => setProfileData({...profileData, adresse: e.target.value})}
                    disabled={!isOwner}
                    className="w-full p-2 border border-gray-300 rounded-md disabled:bg-gray-50 disabled:text-gray-500 disabled:cursor-not-allowed"
                  />
                  {!isOwner && (
                    <p className="text-xs text-gray-400 mt-1">Géré par le compte principal</p>
                  )}
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Code Postal</label>
                  <input
                    type="text"
                    value={profileData.code_postal}
                    onChange={(e) => setProfileData({...profileData, code_postal: e.target.value})}
                    disabled={!isOwner}
                    className="w-full p-2 border border-gray-300 rounded-md disabled:bg-gray-50 disabled:text-gray-500 disabled:cursor-not-allowed"
                  />
                  {!isOwner && (
                    <p className="text-xs text-gray-400 mt-1">Géré par le compte principal</p>
                  )}
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Ville</label>
                  <input
                    type="text"
                    value={profileData.ville}
                    onChange={(e) => setProfileData({...profileData, ville: e.target.value})}
                    disabled={!isOwner}
                    className="w-full p-2 border border-gray-300 rounded-md disabled:bg-gray-50 disabled:text-gray-500 disabled:cursor-not-allowed"
                  />
                  {!isOwner && (
                    <p className="text-xs text-gray-400 mt-1">Géré par le compte principal</p>
                  )}
                </div>
              </div>
            </div>

            <div className="border-t border-gray-100 pt-6">
              <SepaRumManager
                initialConfig={organization.preferences?.sepa_rum_config}
                readOnly={!isOwner}
              />
            </div>

            {!isOwner && (
              <div className="border-t border-gray-100 pt-6">
                <h3 className="text-sm font-medium text-gray-900 mb-1">Changer mon mot de passe</h3>
                <p className="text-sm text-gray-500 mb-4">
                  Ce mot de passe concerne uniquement votre compte personnel.
                </p>
                <div className="max-w-md space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Nouveau mot de passe</label>
                    <input
                      type="password"
                      value={passwordData.password}
                      onChange={(e) => setPasswordData({...passwordData, password: e.target.value})}
                      className="w-full p-2 border border-gray-300 rounded-md"
                      placeholder="Minimum 8 caractères"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Confirmer le mot de passe</label>
                    <input
                      type="password"
                      value={passwordData.confirmPassword}
                      onChange={(e) => setPasswordData({...passwordData, confirmPassword: e.target.value})}
                      className="w-full p-2 border border-gray-300 rounded-md"
                      placeholder="Confirmer le nouveau mot de passe"
                    />
                  </div>
                  <Button variant="outline" onClick={handleUpdatePassword} disabled={isLoading}>
                    {isLoading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                    Mettre à jour le mot de passe
                  </Button>
                </div>
              </div>
            )}

            <div className="flex justify-end pt-4 border-t border-gray-100">
              <Button onClick={handleUpdateProfile} disabled={isLoading}>
                {isLoading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                Enregistrer les modifications
              </Button>
            </div>
          </div>
        )}

        {/* SECTION 2: SECURITE */}
        {activeTab === 'securite' && (
          <div className="p-6 space-y-8">
            <div className="border-b border-gray-100 pb-4">
              <h2 className="text-lg font-semibold text-gray-900">Sécurité</h2>
              <p className="text-sm text-gray-500">Gérez votre mot de passe et la sécurité de votre compte.</p>
            </div>

            <div className="max-w-md space-y-4">
              <h3 className="text-sm font-medium text-gray-900">Changer le mot de passe</h3>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Nouveau mot de passe</label>
                <input
                  type="password"
                  value={passwordData.password}
                  onChange={(e) => setPasswordData({...passwordData, password: e.target.value})}
                  className="w-full p-2 border border-gray-300 rounded-md"
                  placeholder="Minimum 8 caractères"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Confirmer le mot de passe</label>
                <input
                  type="password"
                  value={passwordData.confirmPassword}
                  onChange={(e) => setPasswordData({...passwordData, confirmPassword: e.target.value})}
                  className="w-full p-2 border border-gray-300 rounded-md"
                  placeholder="Confirmer le nouveau mot de passe"
                />
              </div>
              <Button onClick={handleUpdatePassword} disabled={isLoading}>
                {isLoading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                Mettre à jour le mot de passe
              </Button>
            </div>

            <div className="border-t border-gray-100 pt-8">
              <div className="bg-red-50 border border-red-100 rounded-md p-4">
                <h3 className="text-sm font-medium text-red-800 mb-2">Zone de danger</h3>
                <p className="text-sm text-red-600 mb-4">
                  La suppression de votre compte est irréversible. Toutes vos données seront perdues.
                </p>
                <Button variant="destructive" size="sm" onClick={() => setShowDeleteAccountModal(true)}>
                  Supprimer mon compte
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* SECTION 3: NOTIFICATIONS */}
        {activeTab === 'notifications' && (
          <div className="p-6 space-y-8">
            <div className="border-b border-gray-100 pb-4 flex justify-between items-start">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">Notifications & Alertes</h2>
                <p className="text-sm text-gray-500">Choisissez quand et comment vous souhaitez être notifié.</p>
              </div>
              <div className="bg-blue-50 text-blue-700 text-xs px-2 py-1 rounded-md flex items-center gap-1">
                <CheckCircle className="w-3 h-3" />
                Les notifications par email seront bientôt disponibles
              </div>
            </div>

            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-medium text-gray-900">Alerte crédits faibles</h3>
                  <p className="text-sm text-gray-500">Recevoir une alerte quand vos crédits sont bas</p>
                </div>
                <div className="flex items-center gap-4">
                  {notifications.alerte_credits_faibles && (
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-gray-600">Seuil (€)</span>
                      <input 
                        type="number" 
                        value={notifications.seuil_credits}
                        onChange={(e) => setNotifications({...notifications, seuil_credits: parseInt(e.target.value)})}
                        className="w-20 p-1 border border-gray-300 rounded-md text-sm"
                      />
                    </div>
                  )}
                  <div className="relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2">
                    <input
                      type="checkbox"
                      className="peer sr-only"
                      checked={notifications.alerte_credits_faibles}
                      onChange={(e) => setNotifications({...notifications, alerte_credits_faibles: e.target.checked})}
                      id="toggle-credits"
                    />
                    <label
                      htmlFor="toggle-credits"
                      className={`absolute inset-0 cursor-pointer rounded-full transition-colors ${notifications.alerte_credits_faibles ? 'bg-blue-600' : 'bg-gray-200'}`}
                    />
                    <span className={`absolute left-1 h-4 w-4 rounded-full bg-white transition-transform ${notifications.alerte_credits_faibles ? 'translate-x-5' : 'translate-x-0'}`} />
                  </div>
                </div>
              </div>

              {notificationItems.map((item) => (
                <div key={item.id} className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-medium text-gray-900">{item.label}</h3>
                    <p className="text-sm text-gray-500">{item.desc}</p>
                  </div>
                  <div className="relative inline-flex h-6 w-11 items-center rounded-full transition-colors">
                    <input
                      type="checkbox"
                      className="peer sr-only"
                      checked={notifications[item.id]}
                      onChange={(e) => setNotificationValue(item.id, e.target.checked)}
                      id={`toggle-${item.id}`}
                    />
                    <label
                      htmlFor={`toggle-${item.id}`}
                      className={`absolute inset-0 cursor-pointer rounded-full transition-colors ${notifications[item.id] ? 'bg-blue-600' : 'bg-gray-200'}`}
                    />
                    <span className={`absolute left-1 h-4 w-4 rounded-full bg-white transition-transform ${notifications[item.id] ? 'translate-x-5' : 'translate-x-0'}`} />
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end pt-4 border-t border-gray-100">
              <Button onClick={handleUpdateNotifications} disabled={isLoading}>
                {isLoading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                Enregistrer les préférences
              </Button>
            </div>
          </div>
        )}

        {/* SECTION 4: FACTURATION */}
        {activeTab === 'facturation' && (
          <div className="p-6 space-y-8">
            <div className="border-b border-gray-100 pb-4">
              <h2 className="text-lg font-semibold text-gray-900">Facturation & Abonnement</h2>
              <p className="text-sm text-gray-500">Gérez vos informations de paiement et consultez vos factures.</p>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-gray-50 p-4 rounded-lg border border-gray-200">
                <p className="text-sm text-gray-500 mb-1">Total dépensé</p>
                <p className="text-2xl font-bold text-gray-900">{billingStats.totalSpent.toFixed(2)} €</p>
              </div>
              <div className="bg-gray-50 p-4 rounded-lg border border-gray-200">
                <p className="text-sm text-gray-500 mb-1">Nombre de recharges</p>
                <p className="text-2xl font-bold text-gray-900">{billingStats.transactionCount}</p>
              </div>
              <div className="bg-gray-50 p-4 rounded-lg border border-gray-200">
                <p className="text-sm text-gray-500 mb-1">Dernière recharge</p>
                {billingStats.lastRecharge ? (
                  <>
                    <p className="text-2xl font-bold text-gray-900">{billingStats.lastRecharge.amount.toFixed(2)} €</p>
                    <p className="text-xs text-gray-400">{new Date(billingStats.lastRecharge.date).toLocaleDateString()}</p>
                  </>
                ) : (
                  <p className="text-lg font-medium text-gray-400">Aucune</p>
                )}
              </div>
            </div>

            {/* Infos Facturation */}
            <div className="space-y-4">
              <h3 className="text-sm font-medium text-gray-900">Informations de facturation</h3>
              
              <div className="grid grid-cols-1 gap-4">
                {/* Nom */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Nom</label>
                  <input
                    type="text"
                    value={billingData.nom_facturation}
                    onChange={(e) => setBillingData({...billingData, nom_facturation: e.target.value})}
                    className="w-full p-2 border border-gray-300 rounded-md"
                    placeholder="Nom complet ou entreprise"
                  />
                </div>

                {/* E-mail */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">E-mail</label>
                  <input
                    type="email"
                    value={billingData.email_facturation}
                    onChange={(e) => setBillingData({...billingData, email_facturation: e.target.value})}
                    className="w-full p-2 border border-gray-300 rounded-md"
                    placeholder="email@exemple.com"
                  />
                </div>

                {/* Adresse */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Adresse</label>
                  <div className="space-y-2">
                    {/* Pays */}
                    <select
                      value={billingData.pays_facturation}
                      onChange={(e) => setBillingData({...billingData, pays_facturation: e.target.value})}
                      className="w-full p-2 border border-gray-300 rounded-md bg-white"
                    >
                      <option value="FR">France</option>
                      <option value="BE">Belgique</option>
                      <option value="CH">Suisse</option>
                      <option value="CA">Canada</option>
                      <option value="US">États-Unis</option>
                      <option value="GB">Royaume-Uni</option>
                      <option value="DE">Allemagne</option>
                      <option value="ES">Espagne</option>
                      <option value="IT">Italie</option>
                      <option value="LU">Luxembourg</option>
                    </select>

                    {/* Ligne 1 */}
                    <input
                      type="text"
                      value={billingData.adresse_ligne1_facturation}
                      onChange={(e) => setBillingData({...billingData, adresse_ligne1_facturation: e.target.value})}
                      className="w-full p-2 border border-gray-300 rounded-md"
                      placeholder="Adresse - Ligne 1"
                    />

                    {/* Ligne 2 */}
                    <input
                      type="text"
                      value={billingData.adresse_ligne2_facturation}
                      onChange={(e) => setBillingData({...billingData, adresse_ligne2_facturation: e.target.value})}
                      className="w-full p-2 border border-gray-300 rounded-md"
                      placeholder="Adresse - Ligne 2"
                    />

                    {/* Ville & CP */}
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={billingData.ville_facturation}
                        onChange={(e) => setBillingData({...billingData, ville_facturation: e.target.value})}
                        className="w-full p-2 border border-gray-300 rounded-md"
                        placeholder="Ville"
                      />
                      <input
                        type="text"
                        value={billingData.code_postal_facturation}
                        onChange={(e) => setBillingData({...billingData, code_postal_facturation: e.target.value})}
                        className="w-full p-2 border border-gray-300 rounded-md"
                        placeholder="Code Postal / ZIP"
                      />
                    </div>
                  </div>
                </div>

                {/* Numéro de téléphone */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Numéro de téléphone</label>
                  <input
                    type="tel"
                    value={billingData.telephone_facturation}
                    onChange={(e) => setBillingData({...billingData, telephone_facturation: maskPhoneInput(e.target.value)})}
                    onBlur={(e) => setBillingData((prev) => ({...prev, telephone_facturation: normalizePhoneNumber(e.target.value)}))}
                    className="w-full p-2 border border-gray-300 rounded-md"
                    placeholder="+33 1 23 45 67 89"
                  />
                </div>
              </div>

              {/* Recharge Auto */}
              <div className="border border-gray-200 rounded-lg p-4 mt-4 bg-gray-50">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h4 className="text-sm font-medium text-gray-900 flex items-center gap-2">
                Recharge automatique
              </h4>
                    <p className="text-xs text-gray-500">Rechargez automatiquement quand vos crédits sont bas.</p>
                  </div>
                  <div className="relative inline-flex h-6 w-11 items-center rounded-full transition-colors">
                    <input
                      type="checkbox"
                      className="peer sr-only"
                      checked={billingData.recharge_auto?.actif ?? false}
                      onChange={(e) => setBillingData({
                        ...billingData, 
                        recharge_auto: { 
                          seuil: 10,
                          montant: 20,
                          ...(billingData.recharge_auto || {}),
                          actif: e.target.checked 
                        }
                      })}
                      id="toggle-recharge"
                    />
                    <label
                      htmlFor="toggle-recharge"
                      className={`absolute inset-0 cursor-pointer rounded-full transition-colors ${billingData.recharge_auto?.actif ? 'bg-blue-600' : 'bg-gray-200'}`}
                    />
                    <span className={`absolute left-1 h-4 w-4 rounded-full bg-white transition-transform ${billingData.recharge_auto?.actif ? 'translate-x-5' : 'translate-x-0'}`} />
                  </div>
                </div>

                {billingData.recharge_auto?.actif && (
                  <div className="grid grid-cols-2 gap-4 pt-2">
                    <div>
                      <label className="block text-xs font-medium text-gray-700 mb-1">Seuil (€)</label>
                      <input 
                        type="number" 
                        value={billingData.recharge_auto?.seuil ?? ''}
                        onChange={(e) => setBillingData({
                          ...billingData, 
                          recharge_auto: { ...billingData.recharge_auto!, seuil: parseInt(e.target.value) || 0 }
                        })}
                        className="w-full p-2 border border-gray-300 rounded-md text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-700 mb-1">Montant à recharger (€)</label>
                      <input 
                        type="number" 
                        value={billingData.recharge_auto?.montant ?? ''}
                        onChange={(e) => setBillingData({
                          ...billingData, 
                          recharge_auto: { ...billingData.recharge_auto!, montant: parseInt(e.target.value) || 0 }
                        })}
                        className="w-full p-2 border border-gray-300 rounded-md text-sm"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end pt-2">
                <Button onClick={handleUpdateBilling} disabled={isLoading}>
                  {isLoading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                  Enregistrer
                </Button>
              </div>
            </div>

            <div className="border-t border-gray-100 pt-6">
              <h3 className="text-sm font-medium text-gray-900 mb-4">Gestion Stripe</h3>
              <div className="flex flex-col sm:flex-row gap-4">
                <Button variant="outline" onClick={handleStripePortal} disabled={isStripePortalLoading}>
                  {isStripePortalLoading ? (
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  ) : (
                    <CreditCardIcon className="w-4 h-4 mr-2" />
                  )}
                  Gérer mon moyen de paiement
                </Button>
                <Button variant="outline" onClick={handleStripePortal} disabled={isStripePortalLoading}>
                  {isStripePortalLoading ? (
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  ) : (
                    <FileText className="w-4 h-4 mr-2" />
                  )}
                  Consulter mes factures
                </Button>
              </div>
              <p className="text-xs text-gray-400 mt-2">Vous serez redirigé vers notre partenaire de paiement sécurisé Stripe</p>
            </div>
          </div>
        )}

        {/* SECTION 5: DONNEES */}
        {activeTab === 'donnees' && (
          <div className="p-6 space-y-8">
            <div className="border-b border-gray-100 pb-4">
              <h2 className="text-lg font-semibold text-gray-900">Gestion des données</h2>
              <p className="text-sm text-gray-500">Consultez, exportez et gérez vos données.</p>
            </div>

            <div className="space-y-4">
              <h3 className="text-sm font-medium text-gray-900">Tableau de bord de mes données</h3>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="bg-white border border-gray-200 rounded-lg p-4">
                  <p className="text-sm font-medium text-gray-700 mb-2">Propositions</p>
                  <p className="text-2xl font-bold text-gray-900">{clampedPropositionsCount} / {maxPropositions}</p>
                  <div className="mt-3 h-2 w-full bg-gray-200 rounded-full overflow-hidden">
                    <div className={`h-full ${propositionsProgressColor}`} style={{ width: `${propositionsProgress}%` }} />
                  </div>
                  <p className="text-xs text-gray-500 mt-2">propositions utilisées</p>
                </div>

                <div className="bg-white border border-gray-200 rounded-lg p-4">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-sm font-medium text-gray-700">Templates actifs</p>
                    <FileText className="w-4 h-4 text-gray-500" />
                  </div>
                  <p className="text-2xl font-bold text-gray-900">{activeTemplatesCount}</p>
                  <p className="text-xs text-gray-500 mt-2">templates configurés</p>
                </div>

                <div className="bg-white border border-gray-200 rounded-lg p-4">
                  <p className="text-sm font-medium text-gray-700 mb-2">Plus ancienne proposition</p>
                  <p className="text-2xl font-bold text-gray-900">
                    {oldestProposition ? formatShortDate(oldestProposition) : '—'}
                  </p>
                  <p className="text-xs text-gray-500 mt-2">
                    {oldestProposition ? 'sera supprimée en premier' : 'aucune proposition'}
                  </p>
                </div>

                <div className="bg-white border border-gray-200 rounded-lg p-4">
                  <p className="text-sm font-medium text-gray-700 mb-2">Données exportables</p>
                  <p className="text-2xl font-bold text-gray-900">{totalExportablesCount}</p>
                  <p className="text-xs text-gray-500 mt-2">éléments au total</p>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <h3 className="text-sm font-medium text-gray-900">Exporter mes données</h3>
                <p className="text-sm text-gray-500">Téléchargez vos données dans le format de votre choix</p>
              </div>

              <div className="grid grid-cols-1 gap-4">
                <div className="bg-white border border-gray-200 rounded-lg p-5 flex flex-col gap-4">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-lg bg-emerald-50 flex items-center justify-center">
                      <Table className="w-5 h-5 text-emerald-600" />
                    </div>
                    <div className="flex-1">
                      <p className="text-sm font-semibold text-gray-900">Historique d&apos;activité (Excel)</p>
                      <p className="text-sm text-gray-500 mt-1">
                        Tableau récapitulatif de vos propositions et transactions, idéal pour votre comptabilité
                      </p>
                      <p className="text-xs text-gray-500 mt-2">
                        {historyReportCounts.isLoading
                          ? 'Chargement...'
                          : `${historyReportCounts.propositionsCount ?? '—'} propositions · ${historyReportCounts.transactionsCount ?? '—'} transactions`}
                      </p>
                    </div>
                  </div>
                  <div className="space-y-3">
                    <div className="space-y-2">
                      <label className="text-xs font-medium text-gray-700">Période du rapport</label>
                      <select
                        value={historyReportPeriod}
                        onChange={(e) => setHistoryReportPeriod(e.target.value as HistoryReportPeriod)}
                        className="w-full p-2 border border-gray-300 rounded-md text-sm bg-white"
                      >
                        <option value="current_month">Mois en cours</option>
                        <option value="last_month">Mois dernier</option>
                        <option value="last_3_months">3 derniers mois</option>
                        <option value="last_6_months">6 derniers mois</option>
                        <option value="current_year">Année en cours</option>
                        <option value="last_year">Année dernière</option>
                        <option value="custom">Personnaliser</option>
                      </select>
                    </div>

                    {historyReportPeriod === 'custom' && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="text-xs text-gray-600">Du</label>
                          <input
                            type="date"
                            value={historyReportCustomStart}
                            onChange={(e) => setHistoryReportCustomStart(e.target.value)}
                            className="w-full p-2 border border-gray-300 rounded-md text-sm"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs text-gray-600">Au</label>
                          <input
                            type="date"
                            value={historyReportCustomEnd}
                            onChange={(e) => setHistoryReportCustomEnd(e.target.value)}
                            className="w-full p-2 border border-gray-300 rounded-md text-sm"
                          />
                        </div>
                      </div>
                    )}

                    <Button onClick={handleExportHistoryXlsx} disabled={isHistoryExportLoading} className="w-full">
                      {isHistoryExportLoading ? (
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      ) : (
                        <Download className="w-4 h-4 mr-2" />
                      )}
                      Télécharger le Excel
                    </Button>
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <h3 className="text-sm font-medium text-gray-900">Gestion des propositions</h3>

              <div className="bg-amber-50 border border-amber-100 rounded-lg p-4 flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm text-amber-900">
                    Vos propositions sont limitées à 15. Quand cette limite est atteinte, la plus ancienne proposition
                    est automatiquement supprimée pour faire place à la nouvelle.
                  </p>
                  {propositionsCount >= 12 && (
                    <p className="text-sm text-amber-900 font-semibold mt-1">
                      Vous approchez de la limite ({clampedPropositionsCount}/{maxPropositions})
                    </p>
                  )}
                </div>
              </div>

              <div className="bg-white border border-red-200 rounded-lg p-5 space-y-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-red-900">Supprimer des propositions</p>
                    <p className="text-sm text-red-700 mt-1">
                      Cette action est irréversible. Les fichiers associés seront également supprimés.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setDeleteMode('all')}
                    className={`text-left p-4 rounded-lg border transition-colors ${
                      deleteMode === 'all'
                        ? 'border-red-500 bg-red-50'
                        : 'border-gray-200 hover:border-gray-300'
                    }`}
                  >
                    <p className="text-sm font-medium text-gray-900">Supprimer toutes mes propositions</p>
                    <p className="text-xs text-gray-500 mt-1">{propositionsCount} propositions</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDeleteMode('older_than_30_days')}
                    className={`text-left p-4 rounded-lg border transition-colors ${
                      deleteMode === 'older_than_30_days'
                        ? 'border-red-500 bg-red-50'
                        : 'border-gray-200 hover:border-gray-300'
                    }`}
                  >
                    <p className="text-sm font-medium text-gray-900">Supprimer les propositions de plus de 30 jours</p>
                    <p className="text-xs text-gray-500 mt-1">{olderThan30DaysCount} propositions concernées</p>
                  </button>
                </div>

                <div className="flex justify-end">
                  <Button
                    variant="destructive"
                    onClick={() => setShowDeletePropositionsModal(true)}
                    disabled={!deleteMode || pendingDeleteCount === 0}
                  >
                    <Trash2 className="w-4 h-4 mr-2" />
                    Supprimer
                  </Button>
                </div>
              </div>

              <div className="pt-2">
                <a href="#" className="text-sm text-blue-600 hover:underline flex items-center gap-1">
                  Politique de confidentialité <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          </div>
        )}

        {/* SECTION 6: APPARENCE */}
        {activeTab === 'apparence' && (
          <div className="p-6 space-y-8">
            <div className="border-b border-gray-100 pb-4">
              <h2 className="text-lg font-semibold text-gray-900">Apparence & Interface</h2>
              <p className="text-sm text-gray-500">Personnalisez votre expérience PropoBoost.</p>
            </div>

            <div className="space-y-6">
              <div>
                <h3 className="text-sm font-medium text-gray-900 mb-3">Thème</h3>
                <div className="grid grid-cols-3 gap-4">
                  {themeOptions.map((item) => (
                    <button
                      key={item.id}
                      onClick={() => setAppearance({ ...appearance, theme: item.id })}
                      className={`flex flex-col items-center justify-center p-4 rounded-lg border-2 transition-all ${
                        appearance.theme === item.id 
                          ? 'border-blue-500 bg-blue-50 text-blue-700' 
                          : 'border-gray-200 hover:border-gray-300 text-gray-600'
                      }`}
                    >
                      <item.icon className="w-6 h-6 mb-2" />
                      <span className="text-sm font-medium">{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="text-sm font-medium text-gray-900 mb-3">Densité</h3>
                <div className="grid grid-cols-2 gap-4">
                  {densityOptions.map((item) => (
                    <button
                      key={item.id}
                      onClick={() => setAppearance({ ...appearance, densite: item.id })}
                      className={`flex items-center justify-between p-4 rounded-lg border-2 transition-all ${
                        appearance.densite === item.id 
                          ? 'border-blue-500 bg-blue-50 text-blue-700' 
                          : 'border-gray-200 hover:border-gray-300 text-gray-600'
                      }`}
                    >
                      <span className="text-sm font-medium">{item.label}</span>
                      {/* Visual preview placeholder */}
                      <div className={`space-y-1 w-12 ${item.id === 'compact' ? 'gap-0.5' : 'gap-1.5'}`}>
                        <div className="h-1 bg-current rounded opacity-40"></div>
                        <div className="h-1 bg-current rounded opacity-40"></div>
                        <div className="h-1 bg-current rounded opacity-40"></div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="text-sm font-medium text-gray-900 mb-3">Page d&apos;accueil</h3>
                <select
                  value={appearance.page_accueil}
                  onChange={(e) =>
                    setAppearance({ ...appearance, page_accueil: e.target.value as HomePagePreference })
                  }
                  className="w-full max-w-xs p-2 border border-gray-300 rounded-md"
                >
                  <option value="/dashboard">Dashboard</option>
                  <option value="/templates">Templates</option>
                  <option value="/propositions">Propositions</option>
                </select>
                <p className="text-xs text-gray-500 mt-1">La page affichée après connexion.</p>
              </div>
            </div>

            <div className="flex justify-end pt-4 border-t border-gray-100">
              <Button onClick={handleUpdateAppearance} disabled={isLoading}>
                {isLoading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                Enregistrer
              </Button>
            </div>
          </div>
        )}

        {/* SECTION 7: PERSONNALISATION SP */}
        {activeTab === 'sp' && (
          <div className="p-6 space-y-8">
            <div className="border-b border-gray-100 pb-4 flex justify-between items-start gap-4">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">Personnalisation de la Situation Proposée</h2>
                <p className="text-sm text-gray-500">
                  Personnalisez le document généré par l&apos;IA (logo, couleur, mentions, format de sortie).
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={handleResetSpCustomization}>
                Réinitialiser
              </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              {/* Colonne gauche */}
              <div className="space-y-5">
                {/* Logo */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Logo du document</label>
                  <div className="flex items-center gap-4">
                    <div className="w-20 h-20 rounded-md bg-gray-50 border border-gray-200 flex items-center justify-center overflow-hidden">
                      {spCustom.logo_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={spCustom.logo_url} alt="Logo SP" className="w-full h-full object-contain" />
                      ) : (
                        <span className="text-gray-400 text-xs text-center px-2">Aucun logo</span>
                      )}
                    </div>
                    <div className="flex-1">
                      <input
                        id="sp-logo-upload"
                        type="file"
                        accept=".png,.jpg,.jpeg"
                        className="hidden"
                        onChange={handleUploadSpLogo}
                      />
                      <label
                        htmlFor="sp-logo-upload"
                        className="inline-block px-3 py-1.5 border border-gray-300 rounded-md text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 cursor-pointer"
                      >
                        <Upload className="w-4 h-4 inline mr-1" />
                        Choisir un logo
                      </label>
                      <p className="text-xs text-gray-500 mt-1">PNG ou JPG. Max 2MB.</p>
                      {spCustom.logo_url && (
                        <button
                          type="button"
                          onClick={() => setSpCustom((p) => ({ ...p, logo_url: '' }))}
                          className="text-xs text-red-600 hover:underline mt-1"
                        >
                          Retirer le logo
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Taille du logo */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Taille du logo</label>
                  <div className="grid grid-cols-3 gap-2">
                    {(['small', 'medium', 'large'] as SpLogoSize[]).map((size) => (
                      <button
                        key={size}
                        type="button"
                        onClick={() => setSpCustom({ ...spCustom, logo_size: size })}
                        className={`p-2 rounded-md border-2 text-sm font-medium transition-all ${
                          spCustom.logo_size === size
                            ? 'border-blue-500 bg-blue-50 text-blue-700'
                            : 'border-gray-200 hover:border-gray-300 text-gray-600'
                        }`}
                      >
                        {size === 'small' ? 'Petit' : size === 'medium' ? 'Moyen' : 'Grand'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Position du logo */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Position du logo (par rapport au titre)</label>
                  <div className="grid grid-cols-5 gap-2">
                    {([
                      { id: 'left', label: 'Gauche' },
                      { id: 'right', label: 'Droite' },
                      { id: 'above', label: 'Dessus' },
                      { id: 'below', label: 'Dessous' },
                      { id: 'center', label: 'Centré' },
                    ] as Array<{ id: SpLogoPosition; label: string }>).map((pos) => (
                      <button
                        key={pos.id}
                        type="button"
                        onClick={() => setSpCustom({ ...spCustom, logo_position: pos.id })}
                        className={`p-2 rounded-md border-2 text-xs font-medium transition-all ${
                          spCustom.logo_position === pos.id
                            ? 'border-blue-500 bg-blue-50 text-blue-700'
                            : 'border-gray-200 hover:border-gray-300 text-gray-600'
                        }`}
                      >
                        {pos.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Couleur primaire */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Couleur principale (backgrounds)</label>
                  <div className="flex items-center gap-3">
                    <input
                      type="color"
                      value={/^#[0-9a-fA-F]{6}$/.test(spCustom.primary_color) ? spCustom.primary_color : DEFAULT_SP_PRIMARY_HEX}
                      onChange={(e) => setSpCustom({ ...spCustom, primary_color: e.target.value })}
                      className="w-12 h-10 border border-gray-300 rounded-md cursor-pointer p-0"
                    />
                    <input
                      type="text"
                      value={spCustom.primary_color}
                      onChange={(e) => setSpCustom({ ...spCustom, primary_color: e.target.value })}
                      className="flex-1 p-2 border border-gray-300 rounded-md font-mono text-sm"
                      placeholder="#0D4073"
                    />
                  </div>
                  <p className="text-xs text-gray-500 mt-1">Format hexadécimal, ex. <code className="font-mono">#0D4073</code></p>
                </div>
              </div>

              {/* Colonne droite */}
              <div className="space-y-5">
                {/* Titre principal */}
                <div className="space-y-3 border border-gray-200 rounded-lg p-3 bg-gray-50">
                  <label className="block text-sm font-semibold text-gray-800">Titre principal</label>
                  <input
                    type="text"
                    value={spCustom.title_text}
                    onChange={(e) => setSpCustom({ ...spCustom, title_text: e.target.value })}
                    className="w-full p-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
                    placeholder={DEFAULT_SP_TITLE_TEXT}
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-gray-600 mb-1">Taille (pt)</label>
                      <input
                        type="number"
                        min={10}
                        max={60}
                        value={spCustom.title_size}
                        onChange={(e) => setSpCustom({ ...spCustom, title_size: parseInt(e.target.value) || DEFAULT_SP_TITLE_SIZE })}
                        className="w-full p-2 border border-gray-300 rounded-md text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-600 mb-1">Couleur</label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={/^#[0-9a-fA-F]{6}$/.test(spCustom.title_color) ? spCustom.title_color : DEFAULT_SP_TITLE_COLOR}
                          onChange={(e) => setSpCustom({ ...spCustom, title_color: e.target.value })}
                          className="w-10 h-9 border border-gray-300 rounded cursor-pointer p-0"
                        />
                        <input
                          type="text"
                          value={spCustom.title_color}
                          onChange={(e) => setSpCustom({ ...spCustom, title_color: e.target.value })}
                          className="flex-1 p-2 border border-gray-300 rounded-md text-xs font-mono"
                          placeholder="#FFFFFF"
                        />
                      </div>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Alignement</label>
                    <div className="grid grid-cols-3 gap-2">
                      {([
                        { id: 'left', label: 'Gauche' },
                        { id: 'center', label: 'Centré' },
                        { id: 'right', label: 'Droite' },
                      ] as Array<{ id: SpTextAlignment; label: string }>).map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => setSpCustom({ ...spCustom, title_alignment: a.id })}
                          className={`p-2 rounded-md border-2 text-xs font-medium transition-all ${
                            spCustom.title_alignment === a.id
                              ? 'border-blue-500 bg-blue-50 text-blue-700'
                              : 'border-gray-200 hover:border-gray-300 text-gray-600'
                          }`}
                        >
                          {a.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Sous-titre */}
                <div className="space-y-3 border border-gray-200 rounded-lg p-3 bg-gray-50">
                  <label className="block text-sm font-semibold text-gray-800">Sous-titre</label>
                  <input
                    type="text"
                    value={spCustom.subtitle_text}
                    onChange={(e) => setSpCustom({ ...spCustom, subtitle_text: e.target.value })}
                    className="w-full p-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
                    placeholder={DEFAULT_SP_SUBTITLE_TEXT}
                  />
                  <p className="text-xs text-gray-500">Laissez vide pour masquer le sous-titre.</p>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-gray-600 mb-1">Taille (pt)</label>
                      <input
                        type="number"
                        min={8}
                        max={40}
                        value={spCustom.subtitle_size}
                        onChange={(e) => setSpCustom({ ...spCustom, subtitle_size: parseInt(e.target.value) || DEFAULT_SP_SUBTITLE_SIZE })}
                        className="w-full p-2 border border-gray-300 rounded-md text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-600 mb-1">Couleur</label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={/^#[0-9a-fA-F]{6}$/.test(spCustom.subtitle_color) ? spCustom.subtitle_color : DEFAULT_SP_SUBTITLE_COLOR}
                          onChange={(e) => setSpCustom({ ...spCustom, subtitle_color: e.target.value })}
                          className="w-10 h-9 border border-gray-300 rounded cursor-pointer p-0"
                        />
                        <input
                          type="text"
                          value={spCustom.subtitle_color}
                          onChange={(e) => setSpCustom({ ...spCustom, subtitle_color: e.target.value })}
                          className="flex-1 p-2 border border-gray-300 rounded-md text-xs font-mono"
                          placeholder="#CCE5FF"
                        />
                      </div>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Alignement</label>
                    <div className="grid grid-cols-3 gap-2">
                      {([
                        { id: 'left', label: 'Gauche' },
                        { id: 'center', label: 'Centré' },
                        { id: 'right', label: 'Droite' },
                      ] as Array<{ id: SpTextAlignment; label: string }>).map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => setSpCustom({ ...spCustom, subtitle_alignment: a.id })}
                          className={`p-2 rounded-md border-2 text-xs font-medium transition-all ${
                            spCustom.subtitle_alignment === a.id
                              ? 'border-blue-500 bg-blue-50 text-blue-700'
                              : 'border-gray-200 hover:border-gray-300 text-gray-600'
                          }`}
                        >
                          {a.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Mention pied de page */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Mention en pied de page</label>
                  <textarea
                    value={spCustom.footer_text}
                    onChange={(e) => setSpCustom({ ...spCustom, footer_text: e.target.value })}
                    rows={3}
                    className="w-full p-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    placeholder="Ex: Document confidentiel - Société XYZ - SIRET 123 456 789"
                  />
                  <p className="text-xs text-gray-500 mt-1">Texte affiché en pied de chaque page de la SP (identique sur toutes les pages).</p>
                </div>

                {/* Format de sortie */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Format de sortie</label>
                  <div className="grid grid-cols-2 gap-3">
                    {(['pdf', 'word'] as SpOutputFormat[]).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => setSpCustom({ ...spCustom, output_format: fmt })}
                        className={`flex items-center gap-3 p-3 rounded-lg border-2 transition-all ${
                          spCustom.output_format === fmt
                            ? 'border-blue-500 bg-blue-50 text-blue-700'
                            : 'border-gray-200 hover:border-gray-300 text-gray-600'
                        }`}
                      >
                        {fmt === 'pdf' ? <FileText className="w-5 h-5" /> : <FileDown className="w-5 h-5" />}
                        <div className="text-left">
                          <div className="text-sm font-semibold uppercase">{fmt}</div>
                          <div className="text-xs text-gray-500">
                            {fmt === 'pdf' ? 'Format par défaut' : 'Document modifiable'}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Aperçu couleur */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Aperçu</label>
                  <div className="rounded-lg border border-gray-200 overflow-hidden">
                    <SpPreviewBanner
                      primaryColor={spCustom.primary_color}
                      logoUrl={spCustom.logo_url}
                      logoPosition={spCustom.logo_position}
                      logoSize={spCustom.logo_size}
                      titleText={spCustom.title_text || DEFAULT_SP_TITLE_TEXT}
                      titleColor={spCustom.title_color}
                      titleAlignment={spCustom.title_alignment}
                      subtitleText={spCustom.subtitle_text}
                      subtitleColor={spCustom.subtitle_color}
                      subtitleAlignment={spCustom.subtitle_alignment}
                    />
                    <div className="px-3 py-2 text-xs text-gray-500 bg-gray-50 border-t border-gray-100 truncate">
                      {spCustom.footer_text || 'Pied de page'}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-4 border-t border-gray-100">
              <Button onClick={handleSaveSpCustomization} disabled={isSpSaving}>
                {isSpSaving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                Enregistrer la personnalisation
              </Button>
            </div>
          </div>
        )}

        {/* SECTION 8: SP SITUATION PROPOSÉE */}
        {activeTab === 'sp-questions' && (
          <div className="p-6 space-y-6">
            <div className="border-b border-gray-100 pb-4">
              <h2 className="text-lg font-semibold text-gray-900">SP situation proposée</h2>
              <p className="text-sm text-gray-500 mt-1">
                Configurez le mode de construction (Questions SP ou Mode direct), les objectifs et l&apos;affichage de la Situation Proposée.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {clientConfigPermissions.sp_questions && (
                <button
                  type="button"
                  onClick={() => setQuestionsSpSubTab('questions')}
                  className={`px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${
                    questionsSpSubTab === 'questions'
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  Questions
                </button>
              )}
              {clientConfigPermissions.sp_mode_direct && (
                <button
                  type="button"
                  onClick={() => setQuestionsSpSubTab('mode_direct')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${
                    questionsSpSubTab === 'mode_direct'
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <Zap className="w-3.5 h-3.5" />
                  Mode direct
                </button>
              )}
              {clientConfigPermissions.sp_objectifs && (
                <button
                  type="button"
                  onClick={() => setQuestionsSpSubTab('objectifs')}
                  className={`px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${
                    questionsSpSubTab === 'objectifs'
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  Objectifs
                </button>
              )}
              {clientConfigPermissions.sp_reference && (
                <button
                  type="button"
                  onClick={() => setQuestionsSpSubTab('reference')}
                  className={`px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${
                    questionsSpSubTab === 'reference'
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  Référence
                </button>
              )}
              {clientConfigPermissions.sp_mode_client && (
                <button
                  type="button"
                  onClick={() => setQuestionsSpSubTab('mode_client')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${
                    questionsSpSubTab === 'mode_client'
                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                      : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  Mode Client
                </button>
              )}
              {clientConfigPermissions.sp_apparence && (
                <button
                  type="button"
                  onClick={() => setQuestionsSpSubTab('apparence')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${
                    questionsSpSubTab === 'apparence'
                      ? 'bg-purple-50 text-purple-700 border-purple-200'
                      : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <Monitor className="w-3.5 h-3.5" />
                  Apparence
                </button>
              )}
              {clientConfigPermissions.sp_preferences_produits && (
                <button
                  type="button"
                  onClick={() => setQuestionsSpSubTab('preferences_produits')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${
                    questionsSpSubTab === 'preferences_produits'
                      ? 'bg-green-50 text-green-700 border-green-200'
                      : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <Package className="w-3.5 h-3.5" />
                  Préférences produits
                </button>
              )}
              {clientConfigPermissions.sp_ordre_categories && (
                <button
                  type="button"
                  onClick={() => setQuestionsSpSubTab('ordre_categories')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${
                    questionsSpSubTab === 'ordre_categories'
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <ListOrdered className="w-3.5 h-3.5" />
                  Ordre d&apos;affichage
                </button>
              )}
              {clientConfigPermissions.sp_libelles && (
                <button
                  type="button"
                  onClick={() => setQuestionsSpSubTab('libelles')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${
                    questionsSpSubTab === 'libelles'
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <Type className="w-3.5 h-3.5" />
                  Libellés
                </button>
              )}
            </div>

            {questionsSpSubTab === 'questions' && clientConfigPermissions.sp_questions && <SpQuestionsManager templates={templates} />}
            {questionsSpSubTab === 'mode_direct' && clientConfigPermissions.sp_mode_direct && <SpModeDirectManager templates={templates} />}
            {questionsSpSubTab === 'objectifs' && clientConfigPermissions.sp_objectifs && <SpObjectifsManager templates={templates} />}
            {questionsSpSubTab === 'reference' && clientConfigPermissions.sp_reference && (
              <SpReferenceManager
                templates={templates}
                initialRumConfig={organization.preferences?.sepa_rum_config}
              />
            )}
            {questionsSpSubTab === 'mode_client' && clientConfigPermissions.sp_mode_client && <SpModeClientManager templates={templates} />}
            {questionsSpSubTab === 'preferences_produits' && clientConfigPermissions.sp_preferences_produits && <SpProduitPreferencesManager templates={templates} />}
            {questionsSpSubTab === 'ordre_categories' && clientConfigPermissions.sp_ordre_categories && <SpCategoriesOrderManager templates={templates} />}
            {questionsSpSubTab === 'libelles' && clientConfigPermissions.sp_libelles && <SpLibellesManager templates={templates} />}
            {questionsSpSubTab === 'apparence' && clientConfigPermissions.sp_apparence && (
              <div className="space-y-6">
                <div className="border border-gray-100 rounded-xl p-5 space-y-4">
                  <div>
                    <h3 className="text-sm font-semibold text-gray-800">Design du questionnaire</h3>
                    <p className="text-xs text-gray-500 mt-0.5">Choisissez l&apos;apparence du questionnaire SP en réel lors de la création d&apos;une proposition.</p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {([
                      {
                        value: 'wizard' as const,
                        title: 'Assistant guidé',
                        desc: 'Une question à la fois, barre de progression et récapitulatif. Épuré et professionnel.',
                      },
                      {
                        value: 'chat' as const,
                        title: 'Conversation',
                        desc: 'Fil de discussion type messagerie, avec questions et réponses en bulles.',
                      },
                    ]).map(({ value, title, desc }) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setSpDesign(value)}
                        className={`text-left rounded-lg border p-3 transition-colors ${
                          spDesign === value
                            ? 'bg-purple-50 border-purple-300 ring-1 ring-purple-200'
                            : 'bg-white border-gray-200 hover:border-gray-300'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <span className={`inline-flex h-4 w-4 items-center justify-center rounded-full border ${
                            spDesign === value ? 'border-purple-500' : 'border-gray-300'
                          }`}>
                            {spDesign === value && <span className="h-2 w-2 rounded-full bg-purple-500" />}
                          </span>
                          <span className="text-sm font-medium text-gray-800">{title}</span>
                        </div>
                        <p className="text-xs text-gray-500 mt-1.5 ml-6">{desc}</p>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="border border-gray-100 rounded-xl p-5 space-y-5">
                  <div>
                    <h3 className="text-sm font-semibold text-gray-800">Fond d&apos;écran du questionnaire</h3>
                    <p className="text-xs text-gray-500 mt-0.5">S&apos;affiche en plein écran derrière la fenêtre du questionnaire quand il est lancé.</p>
                  </div>

                  {/* Type de fond */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-gray-700">Type de fond</label>
                    <div className="flex flex-wrap gap-2">
                      {([
                        { value: 'none', label: 'Aucun' },
                        { value: 'color', label: 'Couleur unie' },
                        { value: 'gradient', label: 'Dégradé' },
                        { value: 'image', label: 'Image' },
                      ] as const).map(({ value, label }) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => setSpBg((p) => ({ ...p, type: value }))}
                          className={`px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${
                            spBg.type === value
                              ? 'bg-purple-50 text-purple-700 border-purple-300'
                              : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Couleur unie */}
                  {spBg.type === 'color' && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-gray-700">Couleur</label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={spBg.color}
                          onChange={(e) => setSpBg((p) => ({ ...p, color: e.target.value }))}
                          className="w-10 h-10 rounded-lg border border-gray-200 cursor-pointer p-0.5"
                        />
                        <input
                          type="text"
                          value={spBg.color}
                          onChange={(e) => setSpBg((p) => ({ ...p, color: e.target.value }))}
                          className="w-28 px-2 py-1.5 text-sm border border-gray-200 rounded-lg font-mono"
                          placeholder="#1e3a5f"
                        />
                      </div>
                    </div>
                  )}

                  {/* Dégradé */}
                  {spBg.type === 'gradient' && (
                    <div className="space-y-3">
                      <div className="flex gap-4">
                        <div className="space-y-1.5">
                          <label className="text-xs font-medium text-gray-700">Couleur de départ</label>
                          <div className="flex items-center gap-2">
                            <input
                              type="color"
                              value={spBg.gradientFrom}
                              onChange={(e) => setSpBg((p) => ({ ...p, gradientFrom: e.target.value }))}
                              className="w-9 h-9 rounded-lg border border-gray-200 cursor-pointer p-0.5"
                            />
                            <input
                              type="text"
                              value={spBg.gradientFrom}
                              onChange={(e) => setSpBg((p) => ({ ...p, gradientFrom: e.target.value }))}
                              className="w-24 px-2 py-1.5 text-sm border border-gray-200 rounded-lg font-mono"
                            />
                          </div>
                        </div>
                        <div className="space-y-1.5">
                          <label className="text-xs font-medium text-gray-700">Couleur d&apos;arrivée</label>
                          <div className="flex items-center gap-2">
                            <input
                              type="color"
                              value={spBg.gradientTo}
                              onChange={(e) => setSpBg((p) => ({ ...p, gradientTo: e.target.value }))}
                              className="w-9 h-9 rounded-lg border border-gray-200 cursor-pointer p-0.5"
                            />
                            <input
                              type="text"
                              value={spBg.gradientTo}
                              onChange={(e) => setSpBg((p) => ({ ...p, gradientTo: e.target.value }))}
                              className="w-24 px-2 py-1.5 text-sm border border-gray-200 rounded-lg font-mono"
                            />
                          </div>
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-gray-700">Direction</label>
                        <div className="flex flex-wrap gap-2">
                          {([
                            { value: '0deg', label: 'Haut → Bas' },
                            { value: '90deg', label: 'Gauche → Droite' },
                            { value: '135deg', label: 'Diagonale ↘' },
                            { value: '45deg', label: 'Diagonale ↗' },
                          ] as const).map(({ value, label }) => (
                            <button
                              key={value}
                              type="button"
                              onClick={() => setSpBg((p) => ({ ...p, gradientDirection: value }))}
                              className={`px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
                                spBg.gradientDirection === value
                                  ? 'bg-purple-50 text-purple-700 border-purple-300'
                                  : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Image */}
                  {spBg.type === 'image' && (
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-gray-700">Image de fond</label>
                        <div className="flex items-center gap-3">
                          <input
                            id="sp-bg-upload"
                            type="file"
                            accept=".png,.jpg,.jpeg,.webp"
                            className="hidden"
                            onChange={handleUploadSpBackground}
                          />
                          <label
                            htmlFor="sp-bg-upload"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-gray-300 rounded-md text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 cursor-pointer"
                          >
                            {isSpBgUploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                            {isSpBgUploading ? 'Envoi...' : 'Choisir une image'}
                          </label>
                          {spBg.url && (
                            <button
                              type="button"
                              onClick={() => setSpBg((p) => ({ ...p, url: '', type: 'none' }))}
                              className="text-xs text-red-500 hover:text-red-700"
                            >
                              Supprimer
                            </button>
                          )}
                        </div>
                        <p className="text-xs text-gray-400">PNG, JPG, WEBP — max 5 MB</p>
                      </div>

                      {/* Position */}
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-gray-700">Position</label>
                        <div className="grid grid-cols-3 gap-1 w-24">
                          {[
                            { value: 'top left', label: '↖' },
                            { value: 'top center', label: '↑' },
                            { value: 'top right', label: '↗' },
                            { value: 'center left', label: '←' },
                            { value: 'center', label: '⊙' },
                            { value: 'center right', label: '→' },
                            { value: 'bottom left', label: '↙' },
                            { value: 'bottom center', label: '↓' },
                            { value: 'bottom right', label: '↘' },
                          ].map(({ value, label }) => (
                            <button
                              key={value}
                              type="button"
                              title={value}
                              onClick={() => setSpBg((p) => ({ ...p, position: value }))}
                              className={`w-8 h-8 flex items-center justify-center rounded text-sm border transition-colors ${
                                spBg.position === value
                                  ? 'bg-purple-100 text-purple-700 border-purple-300'
                                  : 'bg-white text-gray-500 border-gray-200 hover:border-gray-300'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Taille */}
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-gray-700">Taille</label>
                        <select
                          value={spBg.size}
                          onChange={(e) => setSpBg((p) => ({ ...p, size: e.target.value as typeof p.size }))}
                          className="px-2.5 py-1.5 text-sm border border-gray-200 rounded-lg bg-white"
                        >
                          <option value="cover">Remplir l&apos;écran (peut rogner)</option>
                          <option value="contain">Adapter à l&apos;écran (image entière visible)</option>
                          <option value="auto">Taille originale</option>
                          <option value="100% 100%">Étirer</option>
                        </select>
                      </div>

                      {/* Répétition */}
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-gray-700">Répétition</label>
                        <select
                          value={spBg.repeat}
                          onChange={(e) => setSpBg((p) => ({ ...p, repeat: e.target.value as typeof p.repeat }))}
                          className="px-2.5 py-1.5 text-sm border border-gray-200 rounded-lg bg-white"
                        >
                          <option value="no-repeat">Ne pas répéter</option>
                          <option value="repeat">Répéter dans tous les sens</option>
                          <option value="repeat-x">Répéter à l&apos;horizontal seulement</option>
                          <option value="repeat-y">Répéter à la verticale seulement</option>
                        </select>
                      </div>

                      {/* Flou */}
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-gray-700">Flou — {spBg.blur} px</label>
                        <input
                          type="range"
                          min={0}
                          max={20}
                          value={spBg.blur}
                          onChange={(e) => setSpBg((p) => ({ ...p, blur: Number(e.target.value) }))}
                          className="w-full"
                        />
                        <p className="text-xs text-gray-400">Flou gaussien pour améliorer la lisibilité du questionnaire</p>
                      </div>
                    </div>
                  )}

                  {/* Opacité (tous types sauf aucun) */}
                  {spBg.type !== 'none' && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-gray-700">Opacité — {spBg.opacity} %</label>
                      <input
                        type="range"
                        min={10}
                        max={100}
                        value={spBg.opacity}
                        onChange={(e) => setSpBg((p) => ({ ...p, opacity: Number(e.target.value) }))}
                        className="w-full"
                      />
                    </div>
                  )}

                  {/* Overlay sombre (tous types sauf aucun) */}
                  {spBg.type !== 'none' && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-gray-700">Assombrissement — {spBg.overlay} %</label>
                      <input
                        type="range"
                        min={0}
                        max={70}
                        value={spBg.overlay}
                        onChange={(e) => setSpBg((p) => ({ ...p, overlay: Number(e.target.value) }))}
                        className="w-full"
                      />
                      <p className="text-xs text-gray-400">Couche sombre par-dessus le fond pour améliorer la lisibilité du texte</p>
                    </div>
                  )}

                  {/* Aperçu live */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-gray-700">Aperçu</label>
                    <div
                      className="relative w-full h-32 rounded-xl overflow-hidden border border-gray-200"
                      style={{
                        ...(spBg.type === 'color' && { backgroundColor: spBg.color }),
                        ...(spBg.type === 'gradient' && {
                          background: `linear-gradient(${spBg.gradientDirection}, ${spBg.gradientFrom}, ${spBg.gradientTo})`,
                        }),
                        ...(spBg.type === 'image' && spBg.url && {
                          backgroundImage: `url(${spBg.url})`,
                          backgroundPosition: spBg.position,
                          backgroundSize: spBg.size,
                          backgroundRepeat: spBg.repeat,
                          filter: spBg.blur > 0 ? `blur(${spBg.blur}px)` : undefined,
                        }),
                        opacity: spBg.type !== 'none' ? spBg.opacity / 100 : 1,
                      }}
                    >
                      {spBg.type === 'none' && (
                        <div className="absolute inset-0 flex items-center justify-center bg-gray-50">
                          <span className="text-xs text-gray-400">Aucun fond (page normale)</span>
                        </div>
                      )}
                      {spBg.type !== 'none' && spBg.overlay > 0 && (
                        <div
                          className="absolute inset-0"
                          style={{ backgroundColor: `rgba(0,0,0,${spBg.overlay / 100})` }}
                        />
                      )}
                      {spBg.type === 'image' && !spBg.url && (
                        <div className="absolute inset-0 flex items-center justify-center bg-gray-50">
                          <span className="text-xs text-gray-400">Aucune image sélectionnée</span>
                        </div>
                      )}
                      <div className="absolute bottom-2 right-2 bg-white/80 rounded-md px-2 py-0.5 text-xs text-gray-600">
                        Aperçu
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end">
                  <Button onClick={handleSaveSpBackground} disabled={isSpBgSaving}>
                    {isSpBgSaving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                    Enregistrer l&apos;apparence
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* SECTION 9: CONFIG CALCULS */}
        {activeTab === 'sp-calculs' && (
          <div className="p-6 space-y-6">
            <div className="border-b border-gray-100 pb-4">
              <h2 className="text-lg font-semibold text-gray-900">Calculs SP</h2>
              <p className="text-sm text-gray-500 mt-1">
                Centralisez les règles utilisées pour les calculs affichés pendant le questionnaire SP.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {clientConfigPermissions.sp_calcul_loyer && (
                <button
                  type="button"
                  onClick={() => setCalculsSubTab('loyer')}
                  className={`px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${
                    calculsSubTab === 'loyer'
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  Calcul loyer
                </button>
              )}
              {clientConfigPermissions.sp_calcul_resiliation && (
                <button
                  type="button"
                  onClick={() => setCalculsSubTab('resiliation')}
                  className={`px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${
                    calculsSubTab === 'resiliation'
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  Calcul indemnité de résiliation
                </button>
              )}
            </div>

            {calculsSubTab === 'loyer' && clientConfigPermissions.sp_calcul_loyer && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-base font-semibold text-gray-900">Barèmes de calcul de loyer</h3>
                  <p className="text-sm text-gray-500 mt-1">
                    Définissez un ou plusieurs barèmes de taux par durée, avec des conditions de déclenchement optionnelles. Le premier barème dont les conditions correspondent est appliqué.
                  </p>
                </div>
                <SpLoyerManager templates={templates} />
              </div>
            )}
            {calculsSubTab === 'resiliation' && clientConfigPermissions.sp_calcul_resiliation && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-base font-semibold text-gray-900">Calcul indemnité de résiliation</h3>
                  <p className="text-sm text-gray-500 mt-1">
                    Choisissez les éléments pris en compte dans l&apos;estimation affichée depuis la SA. La question vendeur reste créée manuellement dans le builder SP.
                  </p>
                </div>
                <SpResiliationManager templates={templates} />
              </div>
            )}
          </div>
        )}

        {activeTab === 'sp-remises' && (
          <div className="p-6 space-y-6">
            <div className="border-b border-gray-100 pb-4">
              <h2 className="text-lg font-semibold text-gray-900">Remises SP</h2>
              <p className="text-sm text-gray-500 mt-1">
                Configurez les remises appliquées pendant le questionnaire SP et dans les documents générés.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {clientConfigPermissions.sp_remises_operateurs && (
                <button
                  type="button"
                  onClick={() => setRemisesSubTab('regles_remise')}
                  className={`px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${
                    remisesSubTab === 'regles_remise'
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  Remises opérateurs
                </button>
              )}
              {clientConfigPermissions.sp_codes_promo && (
                <button
                  type="button"
                  onClick={() => setRemisesSubTab('codes_promo')}
                  className={`px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${
                    remisesSubTab === 'codes_promo'
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  Codes promo
                </button>
              )}
            </div>

            {remisesSubTab === 'regles_remise' && clientConfigPermissions.sp_remises_operateurs && (
              <SpDiscountRulesManager
                templates={templates}
                fallbackRules={organization.preferences?.sp_regles_remise ?? []}
                products={discountProducts}
                questions={discountQuestions}
              />
            )}
            {remisesSubTab === 'codes_promo' && clientConfigPermissions.sp_codes_promo && (
              <SpCodesPromoManager
                templates={templates}
                fallbackConfig={{
                  codes: organization.preferences?.sp_codes_promo ?? [],
                  mode: organization.preferences?.sp_codes_promo_mode ?? 'addition',
                  masquer_saisie: organization.preferences?.sp_codes_promo_masquer_saisie ?? false,
                }}
              />
            )}

          </div>
        )}

        {/* SECTION 10: ÉQUIPE (propriétaire uniquement) */}
        {activeTab === 'equipe' && role === 'owner' && (
          <EquipeTab
            isMixte={organization.secteur === 'mixte'}
            hideManageTemplatesPermission={!clientConfigPermissions.templates}
            initialDefaultPermissions={{
              view_all_propositions: organization.commercial_default_permissions?.view_all_propositions ?? false,
              manage_catalogue: organization.commercial_default_permissions?.manage_catalogue ?? false,
              manage_templates: organization.commercial_default_permissions?.manage_templates ?? false,
              view_credits_billing: organization.commercial_default_permissions?.view_credits_billing ?? false,
              download_proposition: organization.commercial_default_permissions?.download_proposition ?? true,
              download_comparatif_sa_sp: organization.commercial_default_permissions?.download_comparatif_sa_sp ?? true,
              send_signature: organization.commercial_default_permissions?.send_signature ?? true,
            }}
          />
        )}
      </div>

      {/* MODALS */}
      
      {/* Delete Account Modal */}
      {showDeleteAccountModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg max-w-md w-full p-6 space-y-4">
            <h3 className="text-lg font-bold text-gray-900">Supprimer votre compte ?</h3>
            <p className="text-gray-600">
              Cette action est irréversible. Toutes vos données, templates et propositions seront supprimés définitivement.
            </p>
            <div className="flex justify-end gap-3 pt-4">
              <Button variant="outline" onClick={() => setShowDeleteAccountModal(false)}>Annuler</Button>
              <Button variant="destructive" onClick={handleDeleteAccount}>Confirmer la suppression</Button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Propositions Modal */}
      {showDeletePropositionsModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg max-w-md w-full p-6 space-y-4">
            <h3 className="text-lg font-bold text-gray-900">Supprimer des propositions ?</h3>
            <p className="text-gray-600">
              Vous êtes sur le point de supprimer {pendingDeleteCount} proposition{pendingDeleteCount > 1 ? 's' : ''}. Cette action est irréversible. Les fichiers associés seront également supprimés.
            </p>
            <div className="space-y-2">
              <p className="text-sm text-gray-700">
                Tapez <span className="font-semibold">SUPPRIMER</span> pour confirmer.
              </p>
              <input
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-md"
                placeholder="SUPPRIMER"
              />
            </div>
            <div className="flex justify-end gap-3 pt-4">
              <Button
                variant="outline"
                onClick={() => {
                  setShowDeletePropositionsModal(false);
                  setDeleteConfirmText('');
                }}
              >
                Annuler
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  if (!deleteMode) return;
                  handleDeletePropositions(deleteMode);
                }}
                disabled={isDeletingPropositions || deleteConfirmText !== 'SUPPRIMER'}
              >
                {isDeletingPropositions ? 'Suppression...' : 'Confirmer la suppression'}
              </Button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
