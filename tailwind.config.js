/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          'Pretendard',
          '-apple-system',
          'BlinkMacSystemFont',
          'Apple SD Gothic Neo',
          'Noto Sans KR',
          'system-ui',
          'sans-serif',
        ],
      },
      colors: {
        pet: {
          cream: '#FFF8F0',
          peach: '#FFD9C2',
          pink: '#FFB7C9',
          coral: '#FF8E7A',
          lavender: '#CDB8F2',
          mint: '#BFE8D6',
          ink: '#3B2F35',
        },
      },
      boxShadow: {
        soft: '0 10px 30px -10px rgba(59, 47, 53, 0.25)',
        glow: '0 8px 24px -6px rgba(255, 142, 122, 0.55)',
      },
      keyframes: {
        floaty: {
          '0%, 100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-8px)' },
        },
        'fade-up': {
          '0%': { opacity: '0', transform: 'translateY(12px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'fade-out': {
          '0%': { opacity: '1' },
          '100%': { opacity: '0' },
        },
        flash: {
          '0%': { opacity: '0.95' },
          '100%': { opacity: '0', visibility: 'hidden' },
        },
      },
      animation: {
        floaty: 'floaty 3.2s ease-in-out infinite',
        'fade-up': 'fade-up 0.5s ease-out both',
        'fade-out': 'fade-out 0.6s ease-in forwards',
        flash: 'flash 0.45s ease-out forwards',
      },
    },
  },
  plugins: [],
};
