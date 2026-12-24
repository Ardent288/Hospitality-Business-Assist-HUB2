import { AudioState, ConnectionStatus, KnowledgeApprovalStatus } from '../types/hba';

export const HBA_BRAND = {
  shortName: 'HBA',
  productName: 'HBA Hub',
  fullName: 'Hospitality Business Assist',
  subtitle: 'Hospitality Business Assist · Studio Family',
  tagline: 'Resort & Park Professionals',
  hubName: 'HBA Hub',
  logoSrc: '/assets/aistudio/HBA_Logo_ef846827.png',
} as const;

export const HBA_COLORS = {
  canvas: '#0B1220',
  surface: '#131D31',
  surfaceMuted: '#18243B',
  border: '#23324D',
  borderStrong: '#314568',
  inkPrimary: '#F1F5F9',
  inkSecondary: '#CBD5E1',
  inkMuted: '#94A3B8',
  brandPrimary: '#2563EB',
  brandPrimaryHover: '#1D4ED8',
  brandTint: '#1E2F52',
  approvedText: '#15803D',
  approvedBg: '#ECFDF5',
  approvedBorder: '#BBF7D0',
  warningText: '#B45309',
  warningBg: '#FFFBEB',
  warningBorder: '#FDE68A',
  dangerText: '#B91C1C',
  dangerBg: '#FEF2F2',
  dangerBorder: '#FECACA',
} as const;

export const HBA_STARTER_PROMPTS = [
  'Summarise today’s Daily Report Briefing and key priorities.',
  'Highlight urgent attention items, outstanding balances, or tasks from today’s reports.',
  'Review arrivals and departures from today’s saved reports.',
  'Check Bridport Tasmania local weather against today’s arrivals.',
  'What approved Knowledge Library documents relate to our current operations?',
  'Suggest operational follow-ups based on our latest daily reports.',
] as const;

export function getConnectionStatusTone(status: ConnectionStatus): {
  textClass: string;
  bgClass: string;
  borderClass: string;
  label: string;
} {
  switch (status) {
    case 'Connected':
    case 'Live (Daily Reports)':
      return {
        textClass: 'text-emerald-700 dark:text-emerald-400',
        bgClass: 'bg-emerald-50 dark:bg-emerald-950/50',
        borderClass: 'border-emerald-200 dark:border-emerald-800/70',
        label: status,
      };
    case 'Connecting':
      return {
        textClass: 'text-blue-700 dark:text-blue-400',
        bgClass: 'bg-blue-50 dark:bg-blue-950/50',
        borderClass: 'border-blue-200 dark:border-blue-800/70',
        label: 'Connecting',
      };
    case 'Demonstration':
      return {
        textClass: 'text-amber-700 dark:text-amber-400',
        bgClass: 'bg-amber-50 dark:bg-amber-950/50',
        borderClass: 'border-amber-200 dark:border-amber-800/70',
        label: 'Demonstration',
      };
    case 'Not configured':
    case 'Not connected':
      return {
        textClass: 'text-slate-600 dark:text-slate-400',
        bgClass: 'bg-slate-100 dark:bg-slate-800/70',
        borderClass: 'border-slate-200 dark:border-slate-700',
        label: status,
      };
    case 'Unavailable':
    default:
      return {
        textClass: 'text-rose-700 dark:text-rose-400',
        bgClass: 'bg-rose-50 dark:bg-rose-950/50',
        borderClass: 'border-rose-200 dark:border-rose-800/70',
        label: 'Unavailable',
      };
  }
}

export function getApprovalTone(
  status: KnowledgeApprovalStatus,
  groundingEligible: boolean
): {
  textClass: string;
  bgClass: string;
  borderClass: string;
  summary: string;
} {
  if (status === 'Approved' && groundingEligible) {
    return {
      textClass: 'text-emerald-700 dark:text-emerald-400',
      bgClass: 'bg-emerald-50 dark:bg-emerald-950/50',
      borderClass: 'border-emerald-200 dark:border-emerald-800/70',
      summary: 'Approved · Grounding eligible',
    };
  }
  if (status === 'Approved' && !groundingEligible) {
    return {
      textClass: 'text-amber-700 dark:text-amber-400',
      bgClass: 'bg-amber-50 dark:bg-amber-950/50',
      borderClass: 'border-amber-200 dark:border-amber-800/70',
      summary: 'Approved · Grounding disabled',
    };
  }
  if (status === 'Review due' || status === 'Reference only') {
    return {
      textClass: 'text-amber-700 dark:text-amber-400',
      bgClass: 'bg-amber-50 dark:bg-amber-950/50',
      borderClass: 'border-amber-200 dark:border-amber-800/70',
      summary: `${status} · Not grounding-eligible`,
    };
  }
  return {
    textClass: 'text-slate-600 dark:text-slate-400',
    bgClass: 'bg-slate-100 dark:bg-slate-800/70',
    borderClass: 'border-slate-200 dark:border-slate-700',
    summary: `${status} · Not grounding-eligible`,
  };
}

export function getAudioStateMeta(state: AudioState): {
  label: string;
  textClass: string;
  bgClass: string;
  borderClass: string;
} {
  switch (state) {
    case 'listening':
      return {
        label: 'Listening',
        textClass: 'text-blue-700 dark:text-blue-400',
        bgClass: 'bg-blue-50 dark:bg-blue-950/50',
        borderClass: 'border-blue-200 dark:border-blue-800/70',
      };
    case 'processing':
      return {
        label: 'Processing',
        textClass: 'text-amber-700 dark:text-amber-400',
        bgClass: 'bg-amber-50 dark:bg-amber-950/50',
        borderClass: 'border-amber-200 dark:border-amber-800/70',
      };
    case 'speaking':
      return {
        label: 'Speaking',
        textClass: 'text-emerald-700 dark:text-emerald-400',
        bgClass: 'bg-emerald-50 dark:bg-emerald-950/50',
        borderClass: 'border-emerald-200 dark:border-emerald-800/70',
      };
    case 'paused':
      return {
        label: 'Paused',
        textClass: 'text-amber-700 dark:text-amber-400',
        bgClass: 'bg-amber-50 dark:bg-amber-950/50',
        borderClass: 'border-amber-200 dark:border-amber-800/70',
      };
    case 'stopped':
      return {
        label: 'Stopped',
        textClass: 'text-slate-600 dark:text-slate-400',
        bgClass: 'bg-slate-100 dark:bg-slate-800/70',
        borderClass: 'border-slate-200 dark:border-slate-700',
      };
    case 'muted':
      return {
        label: 'Muted',
        textClass: 'text-slate-600 dark:text-slate-400',
        bgClass: 'bg-slate-100 dark:bg-slate-800/70',
        borderClass: 'border-slate-200 dark:border-slate-700',
      };
    case 'error':
      return {
        label: 'Voice error',
        textClass: 'text-rose-700 dark:text-rose-400',
        bgClass: 'bg-rose-50 dark:bg-rose-950/50',
        borderClass: 'border-rose-200 dark:border-rose-800/70',
      };
    case 'idle':
    default:
      return {
        label: 'Idle',
        textClass: 'text-slate-600 dark:text-slate-400',
        bgClass: 'bg-slate-100 dark:bg-slate-800/60',
        borderClass: 'border-slate-200 dark:border-slate-700',
      };
  }
}
