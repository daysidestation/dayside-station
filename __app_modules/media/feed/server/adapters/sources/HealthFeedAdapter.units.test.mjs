import { describe, expect, it } from 'vitest';
import { HealthFeedAdapter } from './HealthFeedAdapter.mjs';

const day = { weight: { lbs: 170, trend: -1.2 }, nutrition: { calories: 1800 } };
const make = (massUnit) => new HealthFeedAdapter({ loadLifelog: () => ({ '2026-09-08': day }), massUnit, logger: {} });

describe('the Health feed card follows the household unit', () => {
  it('reads pounds by default, as stored', async () => {
    const [item] = await make().fetchItems({}, 'alice');
    expect(item.body).toBe('170 lbs · -1.2 trend · 1800 cal');
    expect(item.meta.weightText).toBe('170 lbs');
  });

  it('reads kilograms for a household set to kilograms, and keeps the stored value', async () => {
    const adapter = make(() => 'kg');
    const [item] = await adapter.fetchItems({}, 'alice');
    expect(item.body).toBe('77.1 kg · -0.5 trend · 1800 cal');
    expect(item.meta.weightText).toBe('77.1 kg');
    expect(item.meta.weight.lbs).toBe(170);
    const detail = await adapter.getDetail('health:2026-09-08', item.meta, 'alice');
    expect(detail.sections[0].data.items.slice(0, 2)).toEqual([{ label: 'Weight', value: '77.1 kg' }, { label: 'Trend', value: '-0.5' }]);
  });
});
