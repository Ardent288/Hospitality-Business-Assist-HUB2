import { AudioState, ConnectionStatus, KnowledgeApprovalStatus } from '../types/hba';

export const HBA_BRAND = {
  shortName: 'HBA',
  productName: 'HBA Admin Hub',
  fullName: 'Hospitality Business Assist',
  subtitle: 'Hospitality Business Assist · HBA AI',
  tagline: 'Resort & Park Professionals',
  hubName: 'HBA Admin Hub',
  logoSrc: '/assets/aistudio/HBA_Logo_ef846827.png',
} as const;

export const HBA_COLORS = {
  canvas: '#F4F5FA',
  surface: '#FFFFFF',
  surfaceMuted: '#EEF0F7',
  border: '#D9DDEC',
  borderStrong: '#C2C8DF',
  inkPrimary: '#1B2340',
  inkSecondary: '#434E72',
  inkMuted: '#5E698E',
  brandPrimary: '#2F3B69',
  brandPrimaryHover: '#232D54',
  brandTint: '#ECEDF7',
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
        textClass: 'text-[#15803D]',
        bgClass: 'bg-[#ECFDF5]',
        borderClass: 'border-[#BBF7D0]',
        label: status,
      };
    case 'Connecting':
      return {
        textClass: 'text-[#2F3B69]',
        bgClass: 'bg-[#ECEDF7]',
        borderClass: 'border-[#BFC6E3]',
        label: 'Connecting',
      };
    case 'Demonstration':
      return {
        textClass: 'text-[#B45309]',
        bgClass: 'bg-[#FFFBEB]',
        borderClass: 'border-[#FDE68A]',
        label: 'Demonstration',
      };
    case 'Not configured':
    case 'Not connected':
      return {
        textClass: 'text-[#434E72]',
        bgClass: 'bg-[#EEF0F7]',
        borderClass: 'border-[#D9DDEC]',
        label: status,
      };
    case 'Unavailable':
    default:
      return {
        textClass: 'text-[#B91C1C]',
        bgClass: 'bg-[#FEF2F2]',
        borderClass: 'border-[#FECACA]',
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
      textClass: 'text-[#15803D]',
      bgClass: 'bg-[#ECFDF5]',
      borderClass: 'border-[#BBF7D0]',
      summary: 'Approved · Grounding eligible',
    };
  }
  if (status === 'Approved' && !groundingEligible) {
    return {
      textClass: 'text-[#B45309]',
      bgClass: 'bg-[#FFFBEB]',
      borderClass: 'border-[#FDE68A]',
      summary: 'Approved · Grounding disabled',
    };
  }
  if (status === 'Review due' || status === 'Reference only') {
    return {
      textClass: 'text-[#B45309]',
      bgClass: 'bg-[#FFFBEB]',
      borderClass: 'border-[#FDE68A]',
      summary: `${status} · Not grounding-eligible`,
    };
  }
  return {
    textClass: 'text-[#434E72]',
    bgClass: 'bg-[#EEF0F7]',
    borderClass: 'border-[#D9DDEC]',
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
        textClass: 'text-[#2F3B69]',
        bgClass: 'bg-[#ECEDF7]',
        borderClass: 'border-[#BFC6E3]',
      };
    case 'processing':
      return {
        label: 'Processing',
        textClass: 'text-[#B45309]',
        bgClass: 'bg-[#FFFBEB]',
        borderClass: 'border-[#FDE68A]',
      };
    case 'speaking':
      return {
        label: 'Speaking',
        textClass: 'text-[#15803D]',
        bgClass: 'bg-[#ECFDF5]',
        borderClass: 'border-[#BBF7D0]',
      };
    case 'paused':
      return {
        label: 'Paused',
        textClass: 'text-[#B45309]',
        bgClass: 'bg-[#FFFBEB]',
        borderClass: 'border-[#FDE68A]',
      };
    case 'stopped':
      return {
        label: 'Stopped',
        textClass: 'text-[#434E72]',
        bgClass: 'bg-[#EEF0F7]',
        borderClass: 'border-[#D9DDEC]',
      };
    case 'muted':
      return {
        label: 'Muted',
        textClass: 'text-[#434E72]',
        bgClass: 'bg-[#EEF0F7]',
        borderClass: 'border-[#D9DDEC]',
      };
    case 'error':
      return {
        label: 'Voice error',
        textClass: 'text-[#B91C1C]',
        bgClass: 'bg-[#FEF2F2]',
        borderClass: 'border-[#FECACA]',
      };
    case 'idle':
    default:
      return {
        label: 'Idle',
        textClass: 'text-[#434E72]',
        bgClass: 'bg-[#F8F9FC]',
        borderClass: 'border-[#D9DDEC]',
      };
  }
}
