import { expect, test } from 'vitest';
import { HealthMentionSuggestions } from './HealthMentionSuggestions.mjs';

test.each([null, 'weight'])('recent days surface source failure with filter %s', async has => {
  const service = new HealthMentionSuggestions({
    healthData: { async loadWeightData() { throw new Error('offline'); }, async loadNutritionData() { return {}; } },
  });
  await expect(service.recentDays({ userId: 'reader', days: 1, has })).rejects.toThrow('offline');
});
