/**
 * Domain → household mapping for subdomain routing.
 *
 * Configure explicit mappings and fallback patterns for
 * multi-household deployments with different subdomains.
 */

export default {
  // Explicit mappings (checked first)
  domain_mapping: {
    'dayside.example.com': 'default',
    'localhost:3111': 'default',
    'localhost:3112': 'default',
    // Add more explicit mappings as needed:
    // 'dayside-jones.example.com': 'jones',
    // 'smithfamily.example.com': 'smith',
  },

  // Fallback patterns (checked if no explicit match)
  // Uses named capture group (?<household>...) to extract household ID
  patterns: [
    { regex: '^dayside-(?<household>\\w+)\\.' },
    // Matches: dayside-jones.example.com → jones

    { regex: '^(?<household>\\w+)\\.dayside\\.' },
    // Matches: jones.dayside.example.com → jones
  ],
};
