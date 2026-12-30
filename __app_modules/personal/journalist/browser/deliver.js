import { daysideApiResponse } from '@/lib/api.mjs';

/** Writes one entry at the time it was written, `at`. The same id is one entry. Answers why it was refused, or null. */
export async function deliverJournal({ text, at }, id) {
  const response = await daysideApiResponse('/api/v1/journalist/text', { method: 'POST', body: text, contentType: 'text/plain; charset=utf-8',
    headers: { 'X-Dayside-Input-Id': id, ...(at && { 'X-Dayside-Recorded-At': String(at) }) } });
  if (response.ok) return null;
  const { error } = await response.json().catch(() => ({}));
  // Stations with cookie-only sign-in: this route takes a session token or a bound phone.
  if (error === 'device_not_allowed') return 'This station does not accept journal entries from the browser yet.';
  if (error === 'unknown_user') return 'Your account has no journal set up yet.';
  if (error === 'daily_limit') return 'You have reached today’s journal limit. Try again tomorrow.';
  if (error === 'too_large') return 'This is too long for one entry.';
  throw Object.assign(new Error('Journal entry not saved'), { status: response.status });
}
