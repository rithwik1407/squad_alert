import type { Config } from 'tailwindcss';
import animate from 'tailwindcss-animate';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { 950: '#07070a', 900: '#0c0c11', 850: '#111118', 800: '#16161f', 700: '#1f1f2b', 600: '#2a2a3a' },
        // Accent colour: CSS variables so each player can pick their own (Settings → Accent colour). See index.css.
        ember: { 300: 'rgb(var(--ember-300) / <alpha-value>)', 400: 'rgb(var(--ember-400) / <alpha-value>)', 500: 'rgb(var(--ember-500) / <alpha-value>)', 600: 'rgb(var(--ember-600) / <alpha-value>)', 700: 'rgb(var(--ember-700) / <alpha-value>)' },
        amber: { 400: '#fbbf24' },
        mint: { 400: '#4ade80' },
        danger: { 400: '#f87171' },
        // shadcn/ui tokens, mapped onto the RARE palette (RGB triplets in index.css, so /opacity works).
        border: 'rgb(var(--border) / <alpha-value>)',
        input: 'rgb(var(--input) / <alpha-value>)',
        ring: 'rgb(var(--ember-400) / <alpha-value>)',
        background: 'rgb(var(--background) / <alpha-value>)',
        foreground: 'rgb(var(--foreground) / <alpha-value>)',
        primary: { DEFAULT: 'rgb(var(--ember-500) / <alpha-value>)', foreground: 'rgb(var(--background) / <alpha-value>)' },
        secondary: { DEFAULT: 'rgb(var(--secondary) / <alpha-value>)', foreground: 'rgb(var(--foreground) / <alpha-value>)' },
        destructive: { DEFAULT: 'rgb(248 113 113 / <alpha-value>)', foreground: 'rgb(254 226 226 / <alpha-value>)' },
        muted: { DEFAULT: 'rgb(var(--secondary) / <alpha-value>)', foreground: 'rgb(var(--muted-foreground) / <alpha-value>)' },
        accent: { DEFAULT: 'rgb(var(--accent) / <alpha-value>)', foreground: 'rgb(var(--foreground) / <alpha-value>)' },
        popover: { DEFAULT: 'rgb(var(--popover) / <alpha-value>)', foreground: 'rgb(var(--foreground) / <alpha-value>)' },
        card: { DEFAULT: 'rgb(var(--card) / <alpha-value>)', foreground: 'rgb(var(--foreground) / <alpha-value>)' },
      },
      borderRadius: { lg: 'var(--radius)', md: 'calc(var(--radius) - 2px)', sm: 'calc(var(--radius) - 4px)' },
      fontFamily: {
        display: ['"Rajdhani"', 'system-ui', 'sans-serif'],
        sans: ['"Inter"', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        glow: '0 0 0 1px rgb(var(--ember-500) / .35), 0 10px 40px -10px rgb(var(--ember-500) / .45)',
        'glow-lg': '0 0 60px -10px rgb(var(--ember-500) / .7)',
      },
      keyframes: {
        // Opacity-only so it runs on the compositor.
        pulseGlow: { '0%,100%': { opacity: '0.35' }, '50%': { opacity: '1' } },
        shimmer: { '100%': { transform: 'translateX(100%)' } },
        livePing: { '0%': { transform: 'scale(1)', opacity: '.7' }, '80%,100%': { transform: 'scale(2.4)', opacity: '0' } },
      },
      animation: {
        'pulse-glow': 'pulseGlow 1.6s ease-in-out infinite',
        shimmer: 'shimmer 1.4s infinite',
        'live-ping': 'livePing 1.8s cubic-bezier(0,0,.2,1) infinite',
      },
    },
  },
  plugins: [animate],
} satisfies Config;
