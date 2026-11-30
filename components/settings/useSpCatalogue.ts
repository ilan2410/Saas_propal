'use client';

import { useEffect, useState } from 'react';
import type { CatalogueProduit } from '@/types';

const emptyCatalogue: CatalogueProduit[] = [];

export function useSpCatalogue(templateId: string, adminOrgId?: string) {
  const key = `${adminOrgId ?? ''}/${templateId}`;
  const [loaded, setLoaded] = useState<{ key: string; products: CatalogueProduit[] }>();

  useEffect(() => {
    if (!templateId) return;
    const controller = new AbortController();
    const headers = adminOrgId ? { 'x-admin-org-id': adminOrgId } : undefined;
    fetch(`/api/catalogue?template_id=${encodeURIComponent(templateId)}`, { headers, signal: controller.signal })
      .then(async (response) => response.ok ? (await response.json()).produits : [])
      .catch(() => [])
      .then((products) => {
        if (!controller.signal.aborted) {
          setLoaded({ key, products: Array.isArray(products) ? products : [] });
        }
      });
    return () => controller.abort();
  }, [adminOrgId, key, templateId]);

  return {
    products: loaded?.key === key ? loaded.products : emptyCatalogue,
    isLoading: Boolean(templateId) && loaded?.key !== key,
  };
}
