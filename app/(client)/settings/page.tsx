import { clientOrganization, resolveClientConfigPermissions } from '@/lib/security/client-data';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import SettingsPage from '@/components/client/SettingsPage';
import { Organization, Proposition, PropositionTemplate, StripeTransaction } from '@/types';
import { resolveOrgContext } from '@/lib/auth/org-context';
import { scopePropositionsQuery } from '@/lib/propositions/visibility';

export default async function Settings() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const ctx = await resolveOrgContext(supabase, user);
  if (!ctx) {
    redirect('/login');
  }

  // Fetch Organization
  const { data: organization, error: orgError } = await createServiceClient().from('organizations')
    .select('*')
    .eq('id', ctx.organizationId)
    .single();

  if (orgError || !organization) {
    // Si pas d'organisation, rediriger vers onboarding ou afficher une erreur
    // Pour l'instant on redirige vers l'accueil
    redirect('/');
  }

  // Fetch Transactions for billing stats
  const { data: transactions, error: transError } = await supabase
    .from('stripe_transactions')
    .select('*')
    .eq('organization_id', ctx.organizationId)
    .order('created_at', { ascending: false });

  const { data: propositions } = await scopePropositionsQuery(
    supabase
      .from('propositions')
      .select(
        'id, nom_client, template_id, statut, created_at, exported_at, duplicated_template_url, generated_file_name, source_documents'
      ),
    ctx
  ).order('created_at', { ascending: false });

  const { data: templates } = await supabase
    .from('proposition_templates')
    .select('id, nom, file_type, statut, file_config, secteur')
    .eq('organization_id', ctx.organizationId)
    .order('created_at', { ascending: false });

  const validTransactions = (transactions || []) as StripeTransaction[];
  const validPropositions = (propositions || []) as Proposition[];
  const validTemplates = (templates || []) as PropositionTemplate[];

  // Calculate stats
  const successfulTransactions = validTransactions.filter(t => t.statut === 'succeeded');

  const totalSpent = successfulTransactions.reduce((acc, curr) => acc + (curr.montant || 0), 0);
  const transactionCount = successfulTransactions.length;

  const lastRechargeTransaction = successfulTransactions.length > 0 ? successfulTransactions[0] : null;
  const lastRecharge = lastRechargeTransaction ? {
    date: lastRechargeTransaction.created_at,
    amount: lastRechargeTransaction.montant
  } : undefined;

  const billingStats = {
    totalSpent,
    transactionCount,
    lastRecharge
  };

  const propositionsCount = validPropositions.length;
  const oldestProposition =
    propositionsCount > 0
      ? validPropositions.reduce((oldest, current) =>
          new Date(current.created_at).getTime() < new Date(oldest.created_at).getTime()
            ? current
            : oldest
        )
      : null;

  const clientConfigPermissions = resolveClientConfigPermissions(organization?.preferences);
  const anyConfigAllowed = Object.values(clientConfigPermissions).some(Boolean);
  const effectivePermissions = {
    ...ctx.permissions,
    manage_templates: anyConfigAllowed && (ctx.role === 'owner' || ctx.permissions.manage_templates),
  };

  return (
    <div className="container mx-auto py-8 px-4">
      <SettingsPage
        organization={clientOrganization(organization, ctx) as unknown as Organization}
        userEmail={user.email || ''}
        transactions={validTransactions}
        propositions={validPropositions}
        templates={validTemplates}
        propositionsCount={propositionsCount}
        storageUsage={null}
        oldestProposition={oldestProposition ? oldestProposition.created_at : null}
        billingStats={billingStats}
        role={ctx.role}
        permissions={effectivePermissions}
        clientConfigPermissions={clientConfigPermissions}
        displayName={ctx.displayName}
      />
    </div>
  );
}
