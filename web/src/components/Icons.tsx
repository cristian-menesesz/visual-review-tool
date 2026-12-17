// Hand-drawn-feeling, consistent 24px icons (stroke based)
const base = { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

export const IconHand = () => (
  <svg {...base}><path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11m0-5.5V4.5a1.5 1.5 0 0 1 3 0V11m0-5a1.5 1.5 0 0 1 3 0v6m0-3.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1.2a6 6 0 0 1-4.6-2.2L4.3 15a1.6 1.6 0 0 1 2.4-2l1.3 1.2" /></svg>
);
export const IconPen = () => (
  <svg {...base}><path d="M4 20c2.5-.3 4-1.2 5.5-2.7L19 7.8a2.1 2.1 0 0 0-3-3L6.6 14.3C5 15.8 4.3 17.4 4 20Z" /><path d="m14.5 6.3 3 3" /></svg>
);
export const IconBox = () => (
  <svg {...base}><rect x="4" y="5" width="16" height="14" rx="2.5" /></svg>
);
export const IconArrow = () => (
  <svg {...base}><path d="M5 19 19 5M10 5h9v9" /></svg>
);
export const IconHighlight = () => (
  <svg {...base}><path d="m9 15 7.5-7.5a2 2 0 0 0-2.8-2.8L6.2 12.2 5 16l4-1Z" /><path d="M4 20h16" strokeWidth={3} opacity={0.5} /></svg>
);
export const IconUndo = () => (
  <svg {...base}><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>
);
export const IconRedo = () => (
  <svg {...base}><path d="m15 14 5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></svg>
);
export const IconLock = ({ open }: { open?: boolean }) => (
  <svg {...base}><rect x="5" y="11" width="14" height="10" rx="2" /><path d={open ? 'M8 11V7a4 4 0 0 1 7.5-2' : 'M8 11V7a4 4 0 0 1 8 0v4'} /></svg>
);
export const IconPin = ({ on }: { on?: boolean }) => (
  <svg {...base}><path d="M9 4h6l-1 5 3 3v2H7v-2l3-3-1-5Z" fill={on ? 'currentColor' : 'none'} /><path d="M12 14v6" /></svg>
);
export const IconMic = () => (
  <svg {...base}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
);
export const IconPlay = () => (
  <svg {...base}><path d="M8 5.5v13l10.5-6.5L8 5.5Z" fill="currentColor" /></svg>
);
export const IconPause = () => (
  <svg {...base}><path d="M8 5v14M16 5v14" strokeWidth={3} /></svg>
);
export const IconX = () => (
  <svg {...base}><path d="M6 6l12 12M18 6 6 18" /></svg>
);
export const IconBack = () => (
  <svg {...base}><path d="M15 5l-7 7 7 7" /></svg>
);
export const IconPlus = () => (
  <svg {...base}><path d="M12 5v14M5 12h14" /></svg>
);
export const IconMinus = () => (
  <svg {...base}><path d="M5 12h14" /></svg>
);
export const IconFit = () => (
  <svg {...base}><path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4" /></svg>
);
export const IconPeople = () => (
  <svg {...base}><circle cx="9" cy="8" r="3.2" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0" /><circle cx="17" cy="9" r="2.5" /><path d="M15.5 14.2A4.5 4.5 0 0 1 21 18.5" /></svg>
);
export const IconEye = ({ off }: { off?: boolean }) => (
  <svg {...base}>{off ? <path d="M3 3l18 18M10.6 6.2A9.8 9.8 0 0 1 12 6c5 0 8.5 4.5 9.5 6a17 17 0 0 1-3 3.6M6.4 7.6A16 16 0 0 0 2.5 12c1 1.5 4.5 6 9.5 6a9.5 9.5 0 0 0 4.2-1" /> : <><path d="M2.5 12c1-1.5 4.5-6 9.5-6s8.5 4.5 9.5 6c-1 1.5-4.5 6-9.5 6s-8.5-4.5-9.5-6Z" /><circle cx="12" cy="12" r="2.8" /></>}</svg>
);
export const IconComment = () => (
  <svg {...base}><path d="M5 18.5V6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7a2.5 2.5 0 0 1-2.5 2.5H9L5 18.5Z" /></svg>
);
export const IconCheck = () => (
  <svg {...base}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
);
export const IconWhole = () => (
  <svg {...base}><rect x="4" y="4" width="16" height="16" rx="2.5" /><path d="M8 9h8M8 13h5" /></svg>
);
export const IconBell = () => (
  <svg {...base}><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2H4.5l1.5-2Z" /><path d="M10 21h4" /></svg>
);
export const IconCaret = ({ open }: { open?: boolean }) => (
  <svg {...base} width={14} height={14}>{open ? <path d="m6 9 6 6 6-6" /> : <path d="m9 6 6 6-6 6" />}</svg>
);
