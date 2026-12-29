//
// Per-app theme packs. A pack owns art direction (accent, primary, optional
// color overrides) and carries a direction statement so drift is a visible
// decision (spec: anti-slop Tier 3). The base contract owns everything else.

import { DAYSIDE as brand, DS_TOKENS, mixHex } from './tokens.mjs';

// The unbranded provider historically used Health's original dark blue accent.
export const DEFAULT_PACK = Object.freeze({ primaryColor: 'blue', accent: '#4dabf7' });

const dangerFill = mixHex(brand.sun, brand.ink, .36);
const healthFills = Object.freeze({ 'danger-fill': dangerFill, 'success-fill': brand.deep });
const skyText = '#126491';
const healthBlue = Object.freeze(['#EAF6FD', '#CDEBFC', '#ACDDF9', brand.sky, '#59B3EA',
  '#3787B7', '#20648C', skyText, '#124561', '#10344A']);

export const PACKS = Object.freeze({
  admin: Object.freeze({
    name: 'admin',
    character: 'Compact technical workspace with blue selection and elevated, bordered editors.',
    primaryColor: 'blue',
    accent: '#4A7BF7',
    fontFamilyMonospace: '"JetBrains Mono", "Fira Code", monospace',
    headings: Object.freeze({
      sizes: Object.freeze({
        h1: Object.freeze({ fontSize: '24px', lineHeight: '1.3' }),
        h2: Object.freeze({ fontSize: '20px', lineHeight: '1.35' }),
        h3: Object.freeze({ fontSize: '16px', lineHeight: '1.4' }),
      }),
    }),
    colors: Object.freeze({
      background: '#0C0E14', surface: '#12141C', surfaceAlt: '#1A1D28', border: '#2A2E3D',
      textHigh: '#E8EAF0', textMid: '#9BA1B0', textLow: '#7F879B',
    }),
    // Offers light mode, in the house light colours but for the two greys: Admin is mostly small text, and the
    // house greys are close enough to look like one. These are 8.7:1 and 5.8:1 on a panel.
    light: Object.freeze({ colors: Object.freeze({ textMid: '#3E4658', textLow: '#566074' }) }),
    status: Object.freeze({ success: '#34D399', warning: '#FBBF24', danger: '#F87171', info: '#60A5FA' }),
  }),
  // Sign-in and setup. The brand guide allows the lockup on two backgrounds only:
  // Ink (#1D1F1C) and Paper (#FAF8F3). public/restarting.html uses the same values.
  front: Object.freeze({
    name: 'front',
    character: 'The front door: the lockup on Ink or Paper, one plain column of type, and the '
      + 'curve of the day side along the foot of the page. The main action is the ink itself.',
    primaryColor: 'blue',
    accent: '#FFAE1A',
    colors: Object.freeze({
      background: '#1D1F1C', surface: '#1D1F1C', surfaceAlt: '#161815', border: '#7C7F74',
      textHigh: '#FAF8F3', textMid: '#C4C0B3', textLow: '#A39D8E',
    }),
    status: Object.freeze({ danger: '#FF9C80' }),
    light: Object.freeze({
      accent: '#1E6B3A',
      colors: Object.freeze({
        background: '#FAF8F3', surface: '#FAF8F3', surfaceAlt: '#FFFFFF', border: '#8B8472',
        textHigh: '#1D1F1C', textMid: '#5D5748', textLow: '#6F6857',
      }),
      status: Object.freeze({ danger: '#B32D0B' }),
    }),
  }),
  launcher: Object.freeze({
    name: 'launcher',
    character: 'The house directory uses slate tiles with Sky for app icons and active destinations.',
    primaryColor: 'blue',
    accent: brand.sky,
    status: Object.freeze({ info: brand.sky }),
    light: Object.freeze({ accent: skyText, status: Object.freeze({ info: skyText }) }),
  }),
  health: Object.freeze({
    name: 'health',
    character: 'Slate and Paper frame the diary. Sky identifies information and Field Green marks the goal.',
    primaryColor: 'blue',
    accent: brand.sky,
    localPortals: true,
    colorRamps: Object.freeze({ blue: healthBlue }),
    colors: Object.freeze({
      ...DS_TOKENS.colors,
      border: '#647689', textLow: '#8A9AAF', textMid: '#A1B2C6',
    }),
    status: Object.freeze({
      ...healthFills, success: mixHex(brand.field, brand.paper, .38), info: brand.sky, warning: brand.amber,
      danger: mixHex(brand.sun, brand.paper, .41), live: '#FFAF99', rose: '#F2A0B5',
    }),
    light: Object.freeze({
      accent: skyText,
      colors: Object.freeze({
        background: '#F7FAFD', surface: '#FFFFFF', surfaceAlt: '#EAF2F9', border: '#74899C',
        chartSuccess: brand.field, chartWarning: brand.amber, chartDanger: brand.sun,
        chartInfo: brand.sky, chartLine: healthBlue[5],
        textHigh: '#172939', textMid: '#41576A', textLow: '#52687C',
      }),
      status: Object.freeze({
        ...healthFills, success: brand.deep, info: skyText, warning: '#934900',
        danger: dangerFill, live: '#9E2F16', rose: '#853451',
      }),
    }),
  }),
  life: Object.freeze({
    name: 'life',
    character: 'Reflective planning space: violet accent for commitments and '
      + 'goals; generous whitespace; reads like a journal, not a dashboard.',
    primaryColor: 'violet',
    accent: '#9775fa',
  }),
  auto: Object.freeze({
    name: 'auto',
    character: 'Garage utility: condensed, dense, glanceable numbers; one '
      + 'amber-green accent for OK states; built for a phone held in one hand.',
    primaryColor: 'teal',
    accent: '#2dd4bf',
  }),
  home: Object.freeze({
    name: 'home',
    character: 'Ambient household glance: camera tiles and status, minimal '
      + 'chrome, nothing demands interaction.',
    primaryColor: 'gray',
    accent: '#94a3b8',
  }),
  feed: Object.freeze({
    name: 'feed',
    character: 'A quiet dark frame for reading. Article surfaces follow the reader’s chosen theme.',
    primaryColor: 'blue',
    accent: '#4dabf7',
    colors: Object.freeze({
      background: '#0f1113', surface: '#17191c', surfaceAlt: '#1e2125',
      textHigh: '#f1f3f5', textMid: '#a9b1b9', textLow: '#838b93',
    }),
  }),
  media: Object.freeze({
    name: 'media',
    character: 'The house look with the art in front: midnight panels, blue for the one main action, '
      + 'focus and what is selected. Control sizes are its own (__app_modules/media/media-library/browser/theme/mediaTheme.js).',
    primaryColor: 'blue',
    accent: DS_TOKENS.accent,
    // Media writes sentences in the dimmest tone, on panels: this one is 4.8:1 there, the house's 3.5:1.
    colors: Object.freeze({ ...DS_TOKENS.colors, textLow: mixHex(DS_TOKENS.colors.textLow, DS_TOKENS.colors.textMid, .5) }),
  }),
  finance: Object.freeze({
    name: 'finance',
    defaultColorScheme: 'light',
    character: 'A budget wall board: light grey panels under one charcoal header '
      + 'bar, dense tabular numbers, and blue for money spent, green for money '
      + 'gained, red for overspend.',
    primaryColor: 'blue',
    accent: '#0077b6',
    fontFamily: '"Roboto Condensed", sans-serif',
    // The light panels read as `surface`; `background` is the charcoal header
    // bar; `textHigh` is the ink on a panel, `textLow` the muted memo grey.
    colors: Object.freeze({
      background: '#444444', surface: '#eeeeee', surfaceAlt: '#f5f5f5', border: '#cccccc',
      textHigh: '#000000', textMid: '#666666', textLow: '#888888',
    }),
    status: Object.freeze({ success: '#759c82', warning: '#d29922', danger: '#cc0000', info: '#0077b6' }),
    // Finance never carried the base contract's Button/Modal/Drawer defaults;
    // an empty set keeps Mantine's own sizes.
    themeExtras: Object.freeze({ components: Object.freeze({}) }),
  }),
  school: Object.freeze({
    name: 'school',
    character: 'A child\'s study desk on a kiosk: big centred type, one calm '
      + 'green accent for progress and primary actions, no chrome to hunt through.',
    primaryColor: 'green',
    accent: '#51cf66',
  }),
});

export default PACKS;
