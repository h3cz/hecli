export type FrontendDesignStyleId =
  | 'brutalist'
  | 'minimalist'
  | 'glassmorphism'
  | 'neobrutalism'
  | 'playful'
  | 'corporate'
  | 'retro';

export interface FrontendDesignStyle {
  id: FrontendDesignStyleId;
  label: string;
  description: string;
  designPrinciples: string[];
  palette: {
    background: string;
    foreground: string;
    accent: string;
    muted: string;
  };
  typography: {
    headline: string;
    body: string;
    notes: string[];
  };
  motion: {
    intent: string;
    examples: string[];
  };
}

export const FRONTEND_DESIGN_STYLES: Record<FrontendDesignStyleId, FrontendDesignStyle> = {
  brutalist: {
    id: 'brutalist',
    label: 'Brutalist',
    description: 'Raw, bold, unconventional. Intentionally rough edges, stark contrast, and loud hierarchy.',
    designPrinciples: [
      'Prefer stark contrasts and oversized type over polish',
      'Use simple geometry and honest layout (no fluff)',
      'Make interaction states obvious and slightly abrasive (but accessible)',
    ],
    palette: {
      background: '#0B0B0B',
      foreground: '#F4F4F4',
      accent: '#FF4D00',
      muted: '#6B6B6B',
    },
    typography: {
      headline: 'System UI / grotesk, heavy weights, tight tracking',
      body: 'System UI, readable sizes, high contrast',
      notes: ['Huge headlines, compact body, visible underlines', 'Use monospace for metadata and labels'],
    },
    motion: {
      intent: 'Snappy, deliberate, almost mechanical. Emphasize state changes.',
      examples: ['80–140ms hover snaps', 'Hard easing (cubic-bezier(0.2,0,0,1))', 'No floaty parallax'],
    },
  },

  minimalist: {
    id: 'minimalist',
    label: 'Minimalist',
    description: 'Clean, whitespace-forward, typography-led. Quiet confidence and strong content hierarchy.',
    designPrinciples: [
      'Whitespace is structure, not emptiness',
      'Use typography and spacing to create hierarchy',
      'Restrained color; one accent used sparingly',
    ],
    palette: {
      background: '#FAFAF7',
      foreground: '#111111',
      accent: '#1F6FEB',
      muted: '#6C6C6C',
    },
    typography: {
      headline: 'Elegant serif or modern sans with optical sizing',
      body: 'Readable sans with generous line-height',
      notes: ['Use weight contrast (400/600/800) instead of lots of colors', 'Use subtle letter spacing for labels'],
    },
    motion: {
      intent: 'Soft but fast; micro-interactions only where they clarify meaning.',
      examples: ['120–180ms fades', 'Subtle focus rings', 'Small translation (2–4px) for affordance'],
    },
  },

  glassmorphism: {
    id: 'glassmorphism',
    label: 'Glassmorphism',
    description: 'Frosted glass surfaces with blur, transparency, layered depth, and strong lighting cues.',
    designPrinciples: [
      'Layer content on translucent surfaces; keep contrast accessible',
      'Use depth cues: blur + subtle border + shadow',
      'Avoid stacking too many glass panels (performance + readability)',
    ],
    palette: {
      background: '#0B1220',
      foreground: '#EAF2FF',
      accent: '#22D3EE',
      muted: '#94A3B8',
    },
    typography: {
      headline: 'Modern sans with crisp weights',
      body: 'Neutral sans with high legibility',
      notes: ['Increase font-weight on translucent surfaces', 'Prefer text-shadow sparingly for contrast'],
    },
    motion: {
      intent: 'Fluid and layered. Use opacity/blur transitions for depth changes.',
      examples: ['Panel blur ramps on open/close', '200ms opacity', 'Avoid heavy backdrop-filter on large areas'],
    },
  },

  neobrutalism: {
    id: 'neobrutalism',
    label: 'Neobrutalism',
    description: 'Thick borders, bold colors, playful shadows. Crisp, graphic, high personality.',
    designPrinciples: [
      'Use thick strokes and simple shapes',
      'Color blocks + strong contrast',
      'Shadow as a graphic element, not realism',
    ],
    palette: {
      background: '#FFF7ED',
      foreground: '#111827',
      accent: '#A855F7',
      muted: '#64748B',
    },
    typography: {
      headline: 'Chunky sans with strong weights',
      body: 'Clean sans; readable and slightly compact',
      notes: ['Prefer all-caps labels sparingly', 'Strong typographic hierarchy'],
    },
    motion: {
      intent: 'Playful but disciplined. Use squash/stretch metaphor via scale, subtly.',
      examples: ['Scale 0.98 on press', 'Shadow shifts on hover', '120–160ms easing'],
    },
  },

  playful: {
    id: 'playful',
    label: 'Playful',
    description: 'Rounded, colorful, animated. Friendly and expressive without losing usability.',
    designPrinciples: [
      'Use rounded geometry and cheerful colors',
      'Use motion to guide and reward, not distract',
      'Keep accessibility: contrast + reduced motion',
    ],
    palette: {
      background: '#081018',
      foreground: '#F8FAFC',
      accent: '#F97316',
      muted: '#94A3B8',
    },
    typography: {
      headline: 'Rounded sans, mixed weights',
      body: 'Neutral sans for long text',
      notes: ['Use big numbers + friendly labels', 'Use icons sparingly and consistently'],
    },
    motion: {
      intent: 'Expressive and responsive. Micro-interactions with clear intent cues.',
      examples: ['Button hover glow', 'Spring-like scale with reduced-motion fallback', 'Animated toasts'],
    },
  },

  corporate: {
    id: 'corporate',
    label: 'Corporate',
    description: 'Professional, grid-based, subtle. Clear information architecture and predictable UX.',
    designPrinciples: [
      'Strong grid and spacing system',
      'Subtle color; emphasis through hierarchy',
      'High accessibility and consistency',
    ],
    palette: {
      background: '#0B1320',
      foreground: '#E5E7EB',
      accent: '#38BDF8',
      muted: '#9CA3AF',
    },
    typography: {
      headline: 'Modern sans with conservative weights',
      body: 'Neutral sans; high readability',
      notes: ['Use consistent sizes across pages', 'Clear headings and breadcrumb patterns'],
    },
    motion: {
      intent: 'Subtle transitions only. Prefer clarity over flourish.',
      examples: ['100–150ms fades', 'No bouncy easing', 'Focus-visible rings always present'],
    },
  },

  retro: {
    id: 'retro',
    label: 'Retro',
    description: 'Vintage palettes, pixel or bitmap-inspired typography, nostalgic UI cues.',
    designPrinciples: [
      'Use a constrained palette and deliberate texture',
      'Pixel fonts for headings; readable body fallback',
      'Nostalgia without compromising accessibility',
    ],
    palette: {
      background: '#0F1020',
      foreground: '#FDE68A',
      accent: '#34D399',
      muted: '#A78BFA',
    },
    typography: {
      headline: 'Pixel/bitmap headline (fallback to monospace)',
      body: 'Monospace or clean sans; high line-height',
      notes: ['Use scanline/CRT hints sparingly', 'Avoid tiny pixel fonts for body copy'],
    },
    motion: {
      intent: 'Crisp, stepped motion. Occasional glitch accents, but respect reduced-motion.',
      examples: ['Step-based keyframes', 'Tiny flicker on hover', 'Avoid constant animations'],
    },
  },
};

export const FRONTEND_DESIGN_STYLE_LIST: FrontendDesignStyle[] = Object.values(FRONTEND_DESIGN_STYLES);
