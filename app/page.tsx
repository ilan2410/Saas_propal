import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';

import { createClient } from '@/lib/supabase/server';
import { LandingPage } from '@/components/marketing/LandingPage';
import { PUBLIC_SITE_URL } from '@/lib/marketing/site';
import type { Metadata } from 'next';

const title = 'Logiciel de propositions commerciales télécom et bureautique | Proboost';
const description = 'Préparez vos offres télécom et bureautique à partir de factures et de contrats. Vérifiez les données et générez vos propositions dans vos modèles Word ou Excel.';
const image = new URL('marketing/presentation.jpg', PUBLIC_SITE_URL).href;

export const metadata: Metadata = {
  title,
  description,
  openGraph: {
    title, description, url: PUBLIC_SITE_URL, locale: 'fr_FR', type: 'website',
    images: [{ url: image, width: 1200, height: 630, alt: 'Présentation de Proboost' }],
  },
  twitter: { card: 'summary_large_image', title, description, images: [image] },
  alternates: { canonical: PUBLIC_SITE_URL },
  verification: {
    other: { 'msvalidate.01': '95829C8A4B48A3D397ADB55EAEBE3198' },
  },
};

export default async function Home() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return <LandingPage />;
  }

  const role = user.app_metadata?.role;
  if (role === 'admin') {
    redirect('/admin/dashboard');
  }

  const cookieStore = await cookies();
  const home = cookieStore.get('appearance_home')?.value;
  const allowedHomePages = new Set(['/dashboard', '/templates', '/propositions']);

  if (home && allowedHomePages.has(home)) {
    redirect(home);
  }

  redirect('/dashboard');
}
