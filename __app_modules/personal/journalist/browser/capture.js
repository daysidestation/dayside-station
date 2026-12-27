import { IconNotebook } from '@tabler/icons-react';
import { daysideApiResponse } from '@/lib/api.mjs';

/** A typed journal entry, written as the signed-in person. The same id is one entry. */
export default {
  label: 'Journal',
  icon: IconNotebook,
  title: 'Journal entry',
  placeholder: 'What would you like to remember?',
  saved: 'Added to your journal.',
  async save(text, id) {
    const response = await daysideApiResponse('/api/v1/journalist/text', {
      method: 'POST', body: text, contentType: 'text/plain; charset=utf-8', headers: { 'X-Dayside-Input-Id': id },
    });
    if (response.ok) return null;
    const { error } = await response.json().catch(() => ({}));
    // Stations with cookie-only sign-in: this route takes a session token or a bound phone.
    if (error === 'device_not_allowed') return 'This station does not accept journal entries from the browser yet.';
    if (error === 'unknown_user') return 'Your account has no journal set up yet.';
    if (error === 'daily_limit') return 'You have reached today’s journal limit. Try again tomorrow.';
    if (error === 'too_large') return 'This is too long for one entry.';
    throw Object.assign(new Error('Journal entry not saved'), { status: response.status });
  },
};
