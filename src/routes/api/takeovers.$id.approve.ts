import { createFileRoute } from '@tanstack/react-router';
import { apiHandlers } from '@/lib/api';
import { decideTakeover } from '@/lib/takeovers';

export const Route = createFileRoute('/api/takeovers/$id/approve')({
  server: { handlers: apiHandlers({ POST: (ctx) => decideTakeover(ctx, 'approved') }) },
});
