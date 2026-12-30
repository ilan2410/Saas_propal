import { audienceLabels } from '@/lib/marketing/audience';
import { countAudience } from '@/lib/marketing/count';
import { rateLimit } from '@/lib/security/rate-limit';

export async function POST(request: Request) {
  if (request.headers.get('sec-fetch-site') !== 'same-origin') {
    return new Response(null, { status: 403 });
  }
  const size = Number(request.headers.get('content-length'));
  if (!size || size > 32) return new Response(null, { status: 400 });
  const event = await request.text();
  if (event === 'submitted' || !Object.hasOwn(audienceLabels, event)) {
    return new Response(null, { status: 400 });
  }
  if (!rateLimit('landing:events', 600, 60_000).allowed) {
    return new Response(null, { status: 429 });
  }
  await countAudience(event as keyof typeof audienceLabels);
  return new Response(null, { status: 204 });
}
