import { createHash } from 'crypto';
import { Client } from 'pg';
import { ServiceUnavailableException } from '@nestjs/common';
const MAX_ACTIVE_LOCKS = 4;
let activeLocks = 0;
export async function withLeadAnalysisLock<T>(scope: string[], work: (assertLock: () => void) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new ServiceUnavailableException('AI cache lock unavailable');
  const ssl = process.env.NODE_ENV === 'production' || /render\.com|herokuapp\.com|amazonaws\.com|rds\.amazonaws\.com/.test(url) || process.env.DATABASE_SSL === 'true';
  const key = createHash('sha256').update(JSON.stringify(['workspace-lead-ai-cache-v55', ...scope])).digest().readBigInt64BE(0).toString();
  const deadline = Date.now() + 30000;
  const client = new Client({ connectionString: url, ssl: ssl ? { rejectUnauthorized: false } : false, connectionTimeoutMillis: 5000, query_timeout: 5000 });
  if (activeLocks >= MAX_ACTIVE_LOCKS) throw new ServiceUnavailableException('AI analysis capacity reached; retry shortly');
  activeLocks++;
  let lost = false;
  const assertLock = () => { if (lost) throw new ServiceUnavailableException('AI cache lock connection lost'); };
  client.on('error', () => { lost = true; });
  client.on('end', () => { lost = true; });
  try {
    await client.connect();
    while (!lost && Date.now() < deadline) {
      const result = await client.query('SELECT pg_try_advisory_lock($1::bigint) AS acquired', [key]);
      if (result.rows[0]?.acquired === true) {
        assertLock();
        const value = await work(assertLock);
        if (lost) throw new ServiceUnavailableException('AI cache lock connection lost');
        return value;
      }
      await new Promise<void>(resolve => setTimeout(resolve, 250));
    }
    throw new ServiceUnavailableException('AI analysis busy; retry shortly');
  } finally {
    // Dedicated session: closing it releases the advisory lock even on failure.
    try { await client.end(); } catch { /* connection already closed */ } finally { activeLocks--; }
  }
}
