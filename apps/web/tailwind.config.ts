import type { Config } from 'tailwindcss';
import animate from 'tailwindcss-animate';

const config: Config = {
  darkMode: ['class'],
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    screens: {
      sm: '640px',
      md: '768px',
      lg: '1024px',
      xl: '1280px',
      '2xl': '1536px',
    },
    extend: {
      colors: {
        bg: 'var(--vl-bg)',
        surface: 'var(--vl-surface)',
        'surface-subtle': 'var(--vl-surface-subtle)',
        border: 'var(--vl-border)',
        text: 'var(--vl-text)',
        muted: 'var(--vl-muted)',
        primary: {
          DEFAULT: 'var(--vl-primary)',
          hover: 'var(--vl-primary-hover)',
          soft: 'var(--vl-primary-soft)',
          foreground: '#FFFFFF',
        },
        chain: {
          DEFAULT: 'var(--vl-chain)',
          soft: 'var(--vl-chain-soft)',
          foreground: '#FFFFFF',
        },
        success: {
          DEFAULT: 'var(--vl-success)',
          soft: 'var(--vl-success-soft)',
        },
        warning: {
          DEFAULT: 'var(--vl-warning)',
          soft: 'var(--vl-warning-soft)',
        },
        danger: {
          DEFAULT: 'var(--vl-danger)',
          soft: 'var(--vl-danger-soft)',
        },
        info: {
          DEFAULT: 'var(--vl-info)',
          soft: 'var(--vl-info-soft)',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      fontSize: {
        'vl-xs': ['12px', { lineHeight: '1.5' }],
        'vl-sm': ['13px', { lineHeight: '1.5' }],
        'vl-base': ['14px', { lineHeight: '1.5' }],
        'vl-md': ['16px', { lineHeight: '1.5' }],
        'vl-lg': ['20px', { lineHeight: '1.4' }],
        'vl-xl': ['24px', { lineHeight: '1.3' }],
        'vl-2xl': ['32px', { lineHeight: '1.2' }],
      },
      borderRadius: {
        card: '12px',
        control: '8px',
      },
      boxShadow: {
        subtle: '0 1px 2px 0 rgb(15 23 42 / 0.05)',
        card: '0 1px 3px 0 rgb(15 23 42 / 0.06), 0 1px 2px -1px rgb(15 23 42 / 0.04)',
        popover: '0 8px 24px -4px rgb(15 23 42 / 0.12)',
      },
      spacing: {
        sidebar: '240px',
        'sidebar-collapsed': '64px',
        topbar: '56px',
      },
    },
  },
  plugins: [animate],
};

export default config;

