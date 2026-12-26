import { createFileRoute } from '@tanstack/react-router';
import { apiHandlers } from '@/lib/api';
import { decideTakeover } from '@/lib/takeovers';

export const Route = createFileRoute('/api/takeovers/$id')({
  server: { handlers: apiHandlers({ DELETE: (ctx) => decideTakeover(ctx, 'withdrawn') }) },
});
