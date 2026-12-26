import { InfrastructureError } from '#system/utils/errors/index.mjs';

const day = 24 * 60 * 60_000;
const limit = 50_000;
const groups = {
  'iam.warning.would_refuse': 'rows', 'iam.warning.repeated': 'rows',
  'iam.warning.summary': 'summaries', 'iam.warning.unchecked': 'unchecked',
};

/**
 * The warning events of a period, read back from the log store the server
 * ships them to. Each comes back with its `data` fields and `at`, the time in
 * milliseconds. A store that cannot be asked is an error with the code
 * `access_warning_log_unavailable`.
 */
export class LogStoreAccessWarningSource {
  constructor({ baseUrl, fetchImpl = fetch, timeoutMs = 15_000 }) {
    this.endpoint = new URL('/select/logsql/query', baseUrl);
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async read({ since, until }) {
    const result = { rows: [], summaries: [], unchecked: [], truncated: false };
    const messages = Object.keys(groups).map(event => `"${event}"`).join(' OR ');
    try {
      for (let from = since; from < until; from += day) {
        const to = Math.min(until, from + day);
        // Only what the server itself logged: a page or a device may log an event of any name.
        const query = `_time:[${new Date(from).toISOString()},${new Date(to).toISOString()}) AND context.source:"backend" AND (${messages})`;
        const response = await this.fetchImpl(this.endpoint, {
          method: 'POST',
          body: new URLSearchParams({ query, limit: String(limit) }),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (!response.ok) throw new Error(`Log query failed (${response.status})`);
        const lines = (await response.text()).split('\n').filter(line => line.trim());
        if (lines.length >= limit) result.truncated = true;
        for (const line of lines) {
          const record = JSON.parse(line);
          const group = Object.hasOwn(groups, record._msg) ? groups[record._msg] : null;
          const at = Date.parse(record._time);
          // The phrase search may match another event that quotes one of these names.
          if (!group || !Number.isFinite(at) || record['context.source'] !== 'backend') continue;
          const row = { at };
          for (const [name, value] of Object.entries(record)) if (name.startsWith('data.')) row[name.slice(5)] = value;
          result[group].push(row);
        }
      }
      return result;
    } catch (cause) {
      throw new InfrastructureError('Access warning log source unavailable', { code: 'access_warning_log_unavailable', cause });
    }
  }
}
