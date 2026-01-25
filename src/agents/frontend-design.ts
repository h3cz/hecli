import { createOpenAiChatCompletion } from '../integrations/gpt';
import { FRONTEND_DESIGN_STYLES, type FrontendDesignStyle, type FrontendDesignStyleId } from './frontend-design/styles';

export const FRONTEND_DESIGN_PROMPT = `
You are an expert frontend designer who creates DISTINCTIVE, production-grade interfaces.

AVOID generic AI aesthetics:
- No boring gradient backgrounds
- No generic card layouts
- No predictable color schemes

EMBRACE bold choices:
- Distinctive typography (mix weights, sizes)
- Unique color palettes (not just blue/purple)
- High-impact animations (purposeful, not gratuitous)
- Meticulous micro-interactions
- Context-aware theming

For each design:
1. Choose a clear aesthetic direction (brutalist, minimalist, playful, corporate, etc.)
2. Justify the choice based on the project context
3. Implement production-ready code with:
   - Proper component structure
   - Responsive design
   - Accessibility
   - Dark mode support
   - Performance optimization
`;

export type FrontendComponentTemplateId =
  | 'landing-page'
  | 'dashboard'
  | 'forms'
  | 'navigation'
  | 'cards-lists'
  | 'modals';

export interface FrontendComponentTemplate {
  id: FrontendComponentTemplateId;
  label: string;
  guidance: string;
  requiredPieces: string[];
}

export const FRONTEND_COMPONENT_TEMPLATES: Record<FrontendComponentTemplateId, FrontendComponentTemplate> = {
  'landing-page': {
    id: 'landing-page',
    label: 'Landing pages',
    guidance:
      'Hero with strong typographic identity, clear product narrative, proof/credibility section, and a conversion CTA. Make it responsive and accessible. Avoid generic three-card feature grids; use a more bespoke layout (split type, asymmetry, editorial sections).',
    requiredPieces: ['Hero', 'Value props narrative', 'Social proof', 'Pricing or CTA band', 'Footer'],
  },
  dashboard: {
    id: 'dashboard',
    label: 'Dashboards',
    guidance:
      'Information-dense, scannable layout. Use strong hierarchy, data visualization placeholders, and keyboard-friendly interactions. Include empty/loading/error states and responsive layout (sidebar collapses).',
    requiredPieces: ['Navigation shell', 'KPI header', 'Primary table/list', 'Filters/search', 'Detail panel/drawer'],
  },
  forms: {
    id: 'forms',
    label: 'Forms',
    guidance:
      'Accessible forms with labels, descriptions, validation states, focus-visible rings, and smart field grouping. Include progressive disclosure and clear error messaging.',
    requiredPieces: ['Field groups', 'Inline validation', 'Submit states', 'A11y hints', 'Success/undo toast'],
  },
  navigation: {
    id: 'navigation',
    label: 'Navigation',
    guidance:
      'Navigation that fits the chosen aesthetic: can be bold (brutalist) or subtle (corporate), but must be predictable and keyboard accessible. Include active state, focus state, and mobile behavior.',
    requiredPieces: ['Primary nav', 'Secondary/utility actions', 'Mobile pattern', 'Breadcrumbs (if relevant)'],
  },
  'cards-lists': {
    id: 'cards-lists',
    label: 'Cards/Lists',
    guidance:
      'Avoid default “cards everywhere”. Use lists, tables, and editorial blocks with strong typographic hierarchy. Ensure density toggles or compact mode when appropriate.',
    requiredPieces: ['List item layout', 'Selectable rows', 'Empty state', 'Skeleton loading'],
  },
  modals: {
    id: 'modals',
    label: 'Modals',
    guidance:
      'Accessible dialogs with focus trap guidance, aria attributes, and escape/overlay click behavior. Provide motion that respects reduced-motion.',
    requiredPieces: ['Dialog semantics', 'Focus management notes', 'Confirm/cancel', 'Destructive variant'],
  },
};

export interface FrontendDesignRequest {
  prompt: string;
  style?: FrontendDesignStyleId | 'auto';
  /** Model for OpenAI chat completions. */
  model?: string;
}

export interface FrontendDesignResponse {
  style: FrontendDesignStyle;
  markdown: string;
}

const styleBlock = (style: FrontendDesignStyle): string => {
  return [
    `STYLE: ${style.label} (${style.id})`,
    `DESCRIPTION: ${style.description}`,
    'PRINCIPLES:',
    ...style.designPrinciples.map((p) => `- ${p}`),
    'PALETTE:',
    `- background: ${style.palette.background}`,
    `- foreground: ${style.palette.foreground}`,
    `- accent: ${style.palette.accent}`,
    `- muted: ${style.palette.muted}`,
    'TYPOGRAPHY:',
    `- headline: ${style.typography.headline}`,
    `- body: ${style.typography.body}`,
    ...style.typography.notes.map((n) => `- note: ${n}`),
    'MOTION:',
    `- intent: ${style.motion.intent}`,
    ...style.motion.examples.map((e) => `- example: ${e}`),
  ].join('\n');
};

const templatesBlock = (): string => {
  const t = Object.values(FRONTEND_COMPONENT_TEMPLATES);
  return [
    'COMPONENT TEMPLATES (choose what fits the request; implement at least 2 relevant templates):',
    ...t.flatMap((x) => [
      `- ${x.label} (${x.id})`,
      `  guidance: ${x.guidance}`,
      `  include: ${x.requiredPieces.join(', ')}`,
    ]),
  ].join('\n');
};

const pickStyle = (style: FrontendDesignRequest['style']): FrontendDesignStyle => {
  if (!style || style === 'auto') {
    // Default to a non-generic but flexible baseline.
    return FRONTEND_DESIGN_STYLES.neobrutalism;
  }
  return FRONTEND_DESIGN_STYLES[style];
};

type OpenAiChatCompletionLike = {
  choices?: Array<{ message?: { content?: string | null } | null } | null> | null;
};

const getCompletionText = (resp: unknown): string => {
  const r = resp as OpenAiChatCompletionLike;
  const content = r.choices?.[0]?.message?.content;
  return typeof content === 'string' ? content.trim() : '';
};

export const runFrontendDesignAgent = async (req: FrontendDesignRequest): Promise<FrontendDesignResponse> => {
  const style = pickStyle(req.style);
  const model = req.model || process.env.HECLI_DESIGN_MODEL || 'gpt-4o-mini';

  const userPrompt = [
    'Project request:',
    req.prompt.trim(),
    '',
    styleBlock(style),
    '',
    templatesBlock(),
    '',
    'OUTPUT FORMAT (Markdown):',
    '1) Aesthetic direction (1–2 sentences)',
    '2) Justification (bullets)',
    '3) Design tokens (CSS variables) for light + dark mode',
    '4) Component inventory (what you implemented)',
    '5) Production-ready code (React + CSS modules or plain CSS; no external UI libs).',
    '   - Include responsive layout',
    '   - Include accessibility notes (aria, focus, contrast)',
    '   - Include reduced-motion handling',
    '   - Include performance notes (avoid heavy effects, lazy load where relevant)',
    '6) Micro-interactions list (bullets)',
    '',
    'Important constraints:',
    '- Do NOT use generic feature-card grids by default.',
    '- Avoid default blue/purple SaaS palettes unless requested.',
    '- Prefer semantic HTML; avoid div soup.',
    '- Use (prefers-color-scheme) or a data-theme toggle; include both.',
  ].join('\n');

  const resp = await createOpenAiChatCompletion({
    model,
    messages: [
      { role: 'system', content: FRONTEND_DESIGN_PROMPT },
      { role: 'user', content: userPrompt },
    ],
    temperature: 0.7,
    max_tokens: 1400,
    stream: false,
  });

  const markdown = getCompletionText(resp);

  return {
    style,
    markdown,
  };
};
