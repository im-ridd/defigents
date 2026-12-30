import { baseConfig } from '@defigents/config/eslint';
import nextPlugin from '@next/eslint-plugin-next';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

/** Tailwind's own colours, a colour or a text size written by hand: the look lives in `src/app/theme.css` (ADR 0067). */
const PALETTE =
  'zinc|slate|gray|neutral|stone|red|rose|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink';
const BY_HAND = String.raw`-(${PALETTE})-[0-9]{2,3}\b|-white[/][0-9]|#([0-9a-fA-F]{3,4}){1,2}\b|\brgba?[(]|\btext-\[[0-9.]+(px|rem)\]`;
const message = 'Use a name of src/app/theme.css (ADR 0067), not a colour or a size written by hand.';

export default [
  ...baseConfig(import.meta.dirname),
  { ignores: ['next-env.d.ts'] },
  nextPlugin.configs['core-web-vitals'],
  reactHooks.configs.flat['recommended-latest'],
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: [
      '**/*.test.ts',
      // Its value is checked against the style sheet by a test.
      'src/lib/theme.ts',
      // Still with the old names, painted by src/app/swap-colors.css until Swap is converted.
      'src/components/swap/**',
      'src/app/(app)/swap/**',
      'src/lib/deposit-swap.ts',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: `Literal[value=/${BY_HAND}/]`, message },
        { selector: `TemplateElement[value.raw=/${BY_HAND}/]`, message },
        {
          selector: 'JSXOpeningElement[name.name="select"]',
          message: 'Use Picker or FilterPicker (components/picker.tsx), not the list of the browser.',
        },
      ],
    },
  },
];
