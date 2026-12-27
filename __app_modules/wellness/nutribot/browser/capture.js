import { IconApple } from '@tabler/icons-react';
import { daysideApiResponse } from '@/lib/api.mjs';

/** A meal in words, logged to the signed-in person's day. The same id is one meal. */
export default {
  label: 'Food',
  icon: IconApple,
  title: 'Food log',
  placeholder: 'What did you eat or drink?',
  saved: 'Added to today’s food log.',
  // A page's address says nothing about a meal.
  takesLinks: false,
  async save(text, id) {
    // The food route logs to the household's default person when a sign-in has
    // ended, so confirm there is one before sending.
    const session = await daysideApiResponse('/api/v1/auth/sessions');
    if (!session.ok) throw Object.assign(new Error('Sign-in not confirmed'), { status: session.status });
    const response = await daysideApiResponse('/api/v1/health/nutrition/input', {
      method: 'POST', data: { type: 'text', content: text, operationId: id },
    });
    if (!response.ok) throw Object.assign(new Error('Food not logged'), { status: response.status });
    const { committed, noFood } = await response.json();
    if (noFood || committed === false) return 'No food or drink found in that. Try describing it differently.';
    if (committed !== true) throw new Error('Food log answer not understood');
    return null;
  },
};
