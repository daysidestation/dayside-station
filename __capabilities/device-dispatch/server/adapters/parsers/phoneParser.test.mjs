import { describe, it, expect } from 'vitest';
import { parsePhone } from './phoneParser.mjs';

const reader = (fields = {}) => ({ readers: { hall: { target: 'spk', ...fields } } });
const parse = (fields) => parsePhone(reader(fields)).locations.hall;
const rejects = (fields, message) => expect(() => parsePhone(reader(fields))).toThrow(message);

describe('phoneParser — reader fields', () => {
  it('fills defaults for a bare reader', () => {
    expect(parse()).toEqual({
      target: 'spk', action: 'play', auth_token: null, direct_dial: null, media_policy: null, listen: null,
      overrides: {}, parameters: [], command_base: null, commands: {}, volume_presets: {}, feedback: {},
      catalog: null, defaults: {},
    });
  });

  it('requires a target, and an empty or missing root parses to nothing', () => {
    expect(() => parsePhone({ readers: { hall: { action: 'play' } } })).toThrow(/must declare a target/);
    expect(parsePhone(null)).toEqual({ locations: {}, codes: {} });
    expect(() => parsePhone([])).toThrow(/root must be an object/);
  });

  it('keeps unreserved keys as playback defaults and never reserved ones', () => {
    const parsed = parse({ volume: 30, shuffle: true, media_policy: { libraries: [1] } });
    expect(parsed.defaults).toEqual({ volume: 30, shuffle: true });
    expect(parsed.media_policy).toEqual({ libraries: [1] });
  });

  it('parses listen: port, digit prefix (empty allowed) and optional host', () => {
    expect(parse({ listen: { port: '5514', prefix: 99 } }).listen).toEqual({ port: 5514, prefix: '99', host: null });
    expect(parse({ listen: { port: 1, host: 'ata.local' } }).listen).toEqual({ port: 1, prefix: '', host: 'ata.local' });
    rejects({ listen: { port: 70000 } }, /listen.port/);
    rejects({ listen: { port: 1, prefix: '9a' } }, /listen.prefix/);
    rejects({ listen: 'udp' }, /listen must be a map/);
  });

  it('direct_dial accepts plex or false, honours the older dial_plex, and rejects anything else', () => {
    expect(parse({ direct_dial: 'plex' }).direct_dial).toBe('plex');
    expect(parse({ direct_dial: false, dial_plex: true }).direct_dial).toBeNull();
    expect(parse({ dial_plex: true }).direct_dial).toBe('plex');
    rejects({ direct_dial: 'youtube' }, /direct_dial must name a supported source/);
  });

  it('parses one destination parameter of digit selectors to target IDs', () => {
    expect(parse({ parameters: [{ name: 'destination', values: { 2: ' tv ', '02': 'den' } }] }).parameters)
      .toEqual([{ name: 'destination', values: { 2: 'tv', '02': 'den' } }]);
    rejects({ parameters: [{ name: 'destination', values: { 2: 'a' } }, { name: 'destination', values: {} }] }, /one destination parameter/);
    rejects({ parameters: [{ name: 'room', values: { 2: 'a' } }] }, /must declare a destination/);
    rejects({ parameters: [{ name: 'destination', values: { x: 'a' } }] }, /require digits and a target/);
  });

  it('parses reader overrides like shared codes, with when and variants', () => {
    const parsed = parse({ overrides: { 7: { plex: 5, when: { days: ['saturday'] }, variants: [{ when: { days: ['sunday'] }, plex: 6 }] } } });
    expect(parsed.overrides[7].plex).toBe(5);
    expect(parsed.overrides[7].when).toBeTruthy();
    expect(parsed.overrides[7].variants).toEqual([{ when: expect.anything(), fields: { plex: 6 } }]);
    rejects({ overrides: { 7: { plex: 5, variants: [{ plex: 6 }] } } }, /must be a map with when/);
    rejects({ overrides: { '7a': { plex: 5 } } }, /must be digits/);
  });
});

describe('phoneParser — commands and volume presets', () => {
  const presets = { low: 20, medium: 45, high: 70 };

  it('parses the three volume presets and the navigation commands under the default base 0', () => {
    const parsed = parse({
      volume_presets: presets,
      commands: {
        '0*001': { action: 'volume', preset: 'low' },
        '0*002': { action: 'volume', preset: 'medium' },
        '0*003': { action: 'volume', preset: 'high' },
        '0*1': { action: 'next' }, '0*2': { action: 'previous' },
        '0*3': { action: 'seek-forward', seconds: 30 }, '0*4': { action: 'seek-back', seconds: 10 },
      },
    });
    expect(parsed.command_base).toBe('0');
    expect(parsed.volume_presets).toEqual(presets);
    expect(parsed.commands).toEqual({
      '0*001': { action: 'volume', preset: 'low' },
      '0*002': { action: 'volume', preset: 'medium' },
      '0*003': { action: 'volume', preset: 'high' },
      '0*1': { action: 'next' }, '0*2': { action: 'previous' },
      '0*3': { action: 'seek-forward', seconds: 30 }, '0*4': { action: 'seek-back', seconds: 10 },
    });
  });

  it('rejects a preset other than low, medium or high, or a level outside 0 to 100', () => {
    rejects({ volume_presets: { max: 100 } }, /low, medium, and high/);
    rejects({ volume_presets: { low: 101 } }, /low, medium, and high/);
    rejects({ volume_presets: { low: 2.5 } }, /low, medium, and high/);
  });

  it('rejects a volume command whose preset is not configured, and any arbitrary level', () => {
    rejects({ volume_presets: { low: 20 }, commands: { '0*1': { action: 'volume', preset: 'high' } } }, /unsupported command/);
    rejects({ volume_presets: presets, commands: { '0*1': { action: 'volume', level: 50 } } }, /unsupported command/);
  });

  it('rejects power and other unknown commands, extra options, and bad seek seconds', () => {
    rejects({ commands: { '0*1': { action: 'power' } } }, /unsupported command/);
    rejects({ commands: { '0*1': { action: 'next', seconds: 3 } } }, /unsupported command/);
    rejects({ commands: { '0*1': { action: 'seek-back', seconds: 0 } } }, /unsupported command/);
    rejects({ commands: { '0*1': { action: 'seek-back', seconds: 1.5 } } }, /unsupported command/);
  });

  it('requires every command to use the reserved base', () => {
    expect(parse({ command_base: '9', commands: { '9*1': { action: 'next' } } }).command_base).toBe('9');
    rejects({ commands: { '5*1': { action: 'next' } } }, /must use the reserved base 0/);
    rejects({ command_base: 9, commands: {} }, /command_base must be a nonempty string of digits/);
  });
});

describe('phoneParser — feedback', () => {
  it('accepts the supported hooks as script entities and the two timings in range', () => {
    const feedback = { loading: 'script.phone_loading', success: 'script.phone_ok', confirmation_timeout_ms: 1000, cue_duration_ms: 0 };
    expect(parse({ feedback }).feedback).toEqual(feedback);
  });

  it.each([
    [{ blink: 'script.x' }],
    [{ success: 'light.lamp' }],
    [{ success: 'script.Bad-Name' }],
    [{ confirmation_timeout_ms: 999 }],
    [{ confirmation_timeout_ms: 600001 }],
    [{ cue_duration_ms: 60001 }],
    [{ cue_duration_ms: 1.5 }],
  ])('rejects %j', (feedback) => {
    rejects({ feedback }, /feedback/);
  });
});

describe('phoneParser — catalog', () => {
  it('defaults to one dense library section and keeps labels', () => {
    const catalog = parse({ catalog: { enabled: true, sheet_id: 'book-1', speaker_label: 'the speaker', destination_labels: { tv: 'the TV' } } }).catalog;
    expect(catalog.sections).toEqual([{ id: 'library', title: 'Listening library', style: 'dense', show: {} }]);
    expect(catalog.destination_labels).toEqual({ tv: 'the TV' });
    expect(catalog.speaker_label).toBe('the speaker');
  });

  it('requires a valid sheet_id when enabled', () => {
    rejects({ catalog: { enabled: true } }, /sheet_id/);
    rejects({ catalog: { enabled: true, sheet_id: 'bad id' } }, /sheet_id/);
    rejects({ catalog: { enabled: 'yes', sheet_id: 'b' } }, /enabled must be a boolean/);
    expect(parse({ catalog: { enabled: false } }).catalog.enabled).toBe(false);
  });

  it('parses section options', () => {
    const [section] = parse({ catalog: { sheet_id: 'b', sections: [{
      id: 'songs', style: 'grouped', title: 'Songs', group_by: 'album', columns: 2, rows: 10, album_gap_pt: 4,
      include_ids: [1, '2'], expand_album_tracks: true, alias_codes: ['12'], print_labels: ['Kids'],
      item_types: ['track'], start_new_page: true, show: { artwork: true, artist: false },
    }] } }).catalog.sections;
    expect(section).toMatchObject({ id: 'songs', style: 'grouped', group_by: 'album', columns: 2, rows: 10, show: { artwork: true, artist: false } });
  });

  it.each([
    ['an unknown style', { id: 's', style: 'poster' }],
    ['the reserved id guide', { id: 'guide', style: 'dense' }],
    ['a group other than artist or album', { id: 's', style: 'dense', group_by: 'year' }],
    ['expand_album_tracks without include_ids', { id: 's', style: 'dense', expand_album_tracks: true }],
    ['a gap above 24pt', { id: 's', style: 'dense', album_gap_pt: 25 }],
    ['zero columns', { id: 's', style: 'dense', columns: 0 }],
    ['a non-numeric include id', { id: 's', style: 'dense', include_ids: ['abc'] }],
    ['a blank print label', { id: 's', style: 'dense', print_labels: [' '] }],
    ['an unknown show field', { id: 's', style: 'dense', show: { year: true } }],
    ['an empty item_types list', { id: 's', style: 'dense', item_types: [] }],
  ])('rejects a section with %s', (_name, section) => {
    rejects({ catalog: { sheet_id: 'b', sections: [section] } }, /catalog/);
  });

  it('rejects duplicate section ids and an empty section list', () => {
    rejects({ catalog: { sheet_id: 'b', sections: [{ id: 's', style: 'dense' }, { id: 's', style: 'featured' }] } }, /unique id/);
    rejects({ catalog: { sheet_id: 'b', sections: [] } }, /nonempty list/);
  });
});

describe('phoneParser — isolation', () => {
  it('with onSkip, drops one bad reader or code and keeps the rest', () => {
    const skipped = [];
    const parsed = parsePhone({
      readers: { good: { target: 'a' }, bad: { target: 'b', feedback: { blink: 'script.x' } } },
      codes: { 1: { plex: 1 }, x: { plex: 2 } },
    }, { onSkip: (s) => skipped.push(s.id) });
    expect(Object.keys(parsed.locations)).toEqual(['good']);
    expect(Object.keys(parsed.codes)).toEqual(['1']);
    expect(skipped.sort()).toEqual(['bad', 'x']);
  });
});
