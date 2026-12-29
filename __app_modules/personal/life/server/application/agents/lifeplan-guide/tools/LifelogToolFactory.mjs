import moment from 'moment-timezone';
import { ToolFactory } from "../../../../../../../../__capabilities/agent-runtime/server/application/framework/ToolFactory.mjs";
import { createTool } from "../../../../../../../../__capabilities/agent-runtime/server/application/ports/ITool.mjs";

const isDate = (value) => typeof value === 'string' && moment.utc(value, 'YYYY-MM-DD', true).isValid();
// `failure` says which kind of failure this is; `error` is the framework's failure envelope.
const refused = (failure, error) => ({ failure, error });

export class LifelogToolFactory extends ToolFactory {
  static domain = 'lifelog';

  createTools() {
    const { aggregator, metricsStore, driftService } = this.deps;

    return [
      createTool({
        name: 'query_lifelog_range',
        description: 'Get lifelog data for a date range. Returns per-day sources, categories, and summaries. A result with `failure` could not be read: it does not mean the days are empty.',
        parameters: {
          type: 'object',
          properties: {
            userId: { type: 'string' },
            start: { type: 'string', description: 'First date (YYYY-MM-DD)' },
            end: { type: 'string', description: 'Last date, included (YYYY-MM-DD). Not before start.' },
          },
          required: ['userId', 'start', 'end'],
        },
        execute: async ({ userId, start, end }) => {
          if (!userId) return refused('missing_user', 'No person to read the lifelog of');
          if (!isDate(start) || !isDate(end)) return refused('invalid_date', 'start and end must be real dates as YYYY-MM-DD');
          if (start > end) return refused('reversed_range', 'start must be on or before end');
          try {
            return await aggregator.aggregateRange(userId, start, end);
          } catch (err) {
            return refused('query_failed', err.message);
          }
        },
      }),

      createTool({
        name: 'get_available_sources',
        description: 'List all available lifelog data sources (strava, calendar, todoist, etc.)',
        parameters: { type: 'object', properties: {} },
        execute: async () => {
          const sources = aggregator.getAvailableSources?.() || [];
          return { sources };
        },
      }),

      createTool({
        name: 'get_metrics_snapshot',
        description: 'Get the latest metrics snapshot (drift computation, allocation data)',
        parameters: {
          type: 'object',
          properties: { userId: { type: 'string' } },
          required: ['userId'],
        },
        execute: async ({ userId }) => {
          const snapshot = metricsStore?.getLatest?.(userId);
          return snapshot || { error: 'No snapshot available' };
        },
      }),

      createTool({
        name: 'get_value_allocation',
        description: 'Get current value drift and time allocation analysis',
        parameters: {
          type: 'object',
          properties: { userId: { type: 'string' } },
          required: ['userId'],
        },
        execute: async ({ userId }) => {
          const snapshot = driftService?.getLatestSnapshot?.(userId);
          return snapshot || { error: 'No drift data available' };
        },
      }),
    ];
  }
}
