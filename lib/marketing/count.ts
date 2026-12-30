import { createServiceClient } from '@/lib/supabase/server';
import { landing } from './landing';
import type { AudienceEvent } from './audience';

export async function countAudience(event: AudienceEvent) {
  if (!landing.MESURE) return;
  try {
    const { error } = await createServiceClient().rpc('count_landing_event', { event_name: event });
    if (error) console.error('Compteur d’audience indisponible', error.code);
  } catch {
    console.error('Compteur d’audience inaccessible');
  }
}
