import server from '@tanstack/react-start/server-entry';
import { syncReportIssues } from './lib/reports';

export default {
  fetch: server.fetch,
  async scheduled() {
    await syncReportIssues();
  },
};
