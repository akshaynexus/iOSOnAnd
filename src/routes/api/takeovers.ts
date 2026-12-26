import { createFileRoute } from '@tanstack/react-router';
import { apiHandlers } from '@/lib/api';
import { listTakeovers, requestTakeover } from '@/lib/takeovers';

export const Route = createFileRoute('/api/takeovers')({
  server: { handlers: apiHandlers({ GET: listTakeovers, POST: requestTakeover }) },
});
