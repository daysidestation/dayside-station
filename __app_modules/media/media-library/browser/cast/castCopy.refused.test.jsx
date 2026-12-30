import { expect, it } from 'vitest';
import { setSessionUser } from '@/lib/auth.js';
import { wordsOfReason } from './castCopy.js';

it('says who may not, without advice that cannot help', () => {
  try {
    const refused = 'HTTP 403: Forbidden - {"error":"x"}';
    expect(wordsOfReason(refused)).toBe('This browser can’t use this device.');
    for (const reason of ['HTTP 401: Unauthorized', 'UNAUTHORIZED']) expect(wordsOfReason(reason)).toBe('Sign in to use this device.');
    setSessionUser({ sub: 'pat' });
    expect(wordsOfReason(refused)).toBe('This account can’t use this device.');
    window.dayside = { deviceId: 'phone' };
    expect(wordsOfReason('HTTP 401')).toBe('Couldn’t use this device.');
  } finally { setSessionUser(null); delete window.dayside; }
});
