import type { MetadataRoute } from 'next';
import { PUBLIC_SITE_URL } from '@/lib/marketing/site';

export default function sitemap(): MetadataRoute.Sitemap {
  return ['', 'mentions-legales', 'cgu', 'confidentialite'].map(path => ({ url: new URL(path, PUBLIC_SITE_URL).href }));
}
