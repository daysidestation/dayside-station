// tests/unit/suite/api/middleware/householdResolver.test.mjs
import { vi } from 'vitest';
import { HouseholdContextService } from '#backend/src/3_applications/common/context/HouseholdContextService.mjs';
import { householdResolver, matchPatterns } from '#backend/src/4_api/middleware/householdResolver.mjs';
import { resolveHousehold } from '#domains/access/services/HouseholdResolution.mjs';

describe('householdResolver middleware', () => {
  test('annotates mapped requests and rejects unmatched configured origins', () => {
    const observe = vi.fn();
    const resolver = householdResolver({
      domainConfig: { domain_mapping: { 'mapped.example': 'a' }, patterns: [] },
      householdContext: { resolve: () => 'default', exists: () => true, household: id => ({ id }) },
      observe,
    });
    const mapped = { headers: { host: 'mapped.example' } };
    const fallback = { headers: { host: 'legacy.example' } };
    resolver(mapped, {}, vi.fn());
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    resolver(fallback, res, vi.fn());
    expect(mapped.accessObservation).toEqual({ resolution: 'exact', householdId: 'a' });
    expect(res.status).toHaveBeenCalledWith(404);
    expect(observe).toHaveBeenCalledTimes(1);
  });

  test('strict resolution skips the fallback and ignores caller-declared ingress', () => {
    const fallback = vi.fn(() => 'a');
    const resolver = householdResolver({
      domainConfig: {
        domain_mapping: { 'a.example': 'a' },
        household_resolution: { mode: 'strict' },
      },
      householdContext: { resolve: fallback, exists: id => id === 'a', household: id => ({ id }) },
      configuredHouseholds: ['a'],
      resolveHousehold,
    });
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const next = vi.fn();
    resolver({ headers: { host: 'unknown.example', 'x-dayside-household': 'a' } }, res, next);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(next).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
  });

  let householdContext;
  let mockReq;
  let mockRes;
  let mockNext;

  beforeEach(() => {
    householdContext = {
      exists: vi.fn().mockReturnValue(true),
      household: vi.fn().mockReturnValue({ name: 'Test Household' }),
      // The middleware's no-match fallback. Part of HouseholdContextService's
      // contract; the mock had simply never grown it, so the one test that
      // reaches the fallback threw instead of asserting.
      resolve: vi.fn().mockReturnValue('default'),
    };
    mockReq = { headers: {} };
    mockRes = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };
    mockNext = vi.fn();
  });

  describe('explicit domain mapping', () => {
    test('resolves household from explicit mapping', () => {
      const domainConfig = {
        domain_mapping: {
          'dayside.example.com': 'default',
          'dayside-jones.example.com': 'jones',
          'localhost:3112': 'default',
        },
        patterns: [],
      };

      const middleware = householdResolver({ domainConfig, householdContext });
      mockReq.headers.host = 'dayside-jones.example.com';

      middleware(mockReq, mockRes, mockNext);

      expect(mockReq.householdId).toBe('jones');
      expect(mockNext).toHaveBeenCalled();
    });

    test('resolves localhost with port', () => {
      const domainConfig = {
        domain_mapping: { 'localhost:3112': 'default' },
        patterns: [],
      };

      const middleware = householdResolver({ domainConfig, householdContext });
      mockReq.headers.host = 'localhost:3112';

      middleware(mockReq, mockRes, mockNext);

      expect(mockReq.householdId).toBe('default');
    });
  });

  describe('pattern matching', () => {
    test('matches dayside-{household}.example.com pattern', () => {
      const domainConfig = {
        domain_mapping: {},
        patterns: [
          { regex: '^dayside-(?<household>\\w+)\\.' },
        ],
      };

      const middleware = householdResolver({ domainConfig, householdContext });
      mockReq.headers.host = 'dayside-smith.example.com';

      middleware(mockReq, mockRes, mockNext);

      expect(mockReq.householdId).toBe('smith');
    });

    test('matches {household}.dayside.example.com pattern', () => {
      const domainConfig = {
        domain_mapping: {},
        patterns: [
          { regex: '^(?<household>\\w+)\\.dayside\\.' },
        ],
      };

      const middleware = householdResolver({ domainConfig, householdContext });
      mockReq.headers.host = 'jones.dayside.example.com';

      middleware(mockReq, mockRes, mockNext);

      expect(mockReq.householdId).toBe('jones');
    });
  });

  describe('fallback behavior', () => {
    test('falls back to default when no match', () => {
      const domainConfig = {
        domain_mapping: {},
        patterns: [],
      };

      const middleware = householdResolver({ domainConfig, householdContext });
      mockReq.headers.host = 'unknown.domain.com';

      middleware(mockReq, mockRes, mockNext);

      expect(mockReq.householdId).toBe('default');
    });
  });

  describe('single household', () => {
    const resolve = (domainConfig, host, context = {}) => {
      const middleware = householdResolver({
        domainConfig,
        householdContext: { ...householdContext, isOnly: id => id === 'default', ...context },
        observe: vi.fn(),
      });
      const req = { headers: { host } };
      middleware(req, mockRes, mockNext);
      return req.accessObservation.resolution;
    };

    test('an install with one household and no host mapping does not fall back', () => {
      expect(resolve({}, 'anything.example')).toBe('only');
    });

    test('a second household makes an unmapped host a fallback', () => {
      expect(resolve({}, 'b.example', { isOnly: () => false })).toBe('fallback');
    });
  });

  describe('household validation', () => {
    test('returns 404 for non-existent household', () => {
      householdContext.exists.mockReturnValue(false);

      const domainConfig = {
        domain_mapping: { 'fake.example.com': 'nonexistent' },
        patterns: [],
      };

      const middleware = householdResolver({ domainConfig, householdContext });
      mockReq.headers.host = 'fake.example.com';

      middleware(mockReq, mockRes, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(404);
      expect(mockRes.json).toHaveBeenCalledWith({
        error: 'Household not found',
        household: 'nonexistent',
      });
      expect(mockNext).not.toHaveBeenCalled();
    });
  });
});

describe('HouseholdContextService.isOnly', () => {
  const context = ids => new HouseholdContextService({ listHouseholdIds: () => ids });

  test('is true only for the sole household', () => {
    expect(context(['default']).isOnly('default')).toBe(true);
    expect(context(['default']).isOnly('other')).toBe(false);
    expect(context(['default', 'second']).isOnly('default')).toBe(false);
    expect(new HouseholdContextService({}).isOnly('default')).toBe(false);
  });
});

describe('matchPatterns', () => {
  test('returns first matching household from patterns', () => {
    const patterns = [
      { regex: '^dayside-(?<household>\\w+)\\.' },
      { regex: '^(?<household>\\w+)\\.dayside\\.' },
    ];

    expect(matchPatterns('dayside-jones.example.com', patterns)).toBe('jones');
    expect(matchPatterns('smith.dayside.example.com', patterns)).toBe('smith');
    expect(matchPatterns('unknown.com', patterns)).toBeNull();
  });
});
