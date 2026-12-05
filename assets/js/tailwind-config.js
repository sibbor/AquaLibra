/* ==========================================================================
   AIPool — Gemensam Tailwind CSS-konfiguration
   ========================================================================== */
window.tailwind = window.tailwind || {};
window.tailwind.config = {
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Public Sans"', 'system-ui', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace']
      },
      colors: {
        navy: '#162e51',
        brand: '#0f62fe',
        surface: '#ffffff',
        canvas: '#f6f7f9',
        ink: '#0b0c0c',
        muted: '#505a5f'
      }
    }
  }
};
