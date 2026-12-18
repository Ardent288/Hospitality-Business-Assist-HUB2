export const ASSISTANT_SUGGESTIONS = [
  'What needs my attention today?',
  'Which arrivals have outstanding balances?',
  'Which arrivals are not ready?',
  'Who is departing today?',
  'Which guests require attention?',
  'Which enquiries need manager review?',
  'Show high urgency tasks.',
  'Give me an operational summary.',
];

const hasAll = (text, ...terms) => terms.every((term) => text.includes(term));
const hasAny = (text, ...terms) => terms.some((term) => text.includes(term));
const ACTION_REQUEST = /^(?:please\s+|can you\s+|could you\s+)?(?:complete|mark|assign|reassign|delete|edit|update|change|cancel|move|send|refund|take a payment|email|connect|search the internet|ask copilot)\b/;

/**
 * Bounded, explainable V0.8 operational intent matching.
 * This is keyword routing over a supported question set, not semantic AI.
 */
export function matchAssistantIntent(question) {
  const text = question.toLowerCase().replace(/[?!.,]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return 'empty';
  if (ACTION_REQUEST.test(text)) return 'unsupported';

  if (
    hasAny(
      text,
      'what property',
      'which property',
      'property am i',
      'property status',
      'status of this property',
      'status of the property',
      'show the current property',
      'show current property',
      'pms am i',
      'what pms'
    ) ||
    hasAll(text, 'pms', 'property', 'using')
  ) return 'property_status';
  if (hasAll(text, 'arrival', 'balance') || hasAll(text, 'arrivals', 'outstanding')) return 'arrival_balances';
  if (hasAny(text, 'arrival', 'arrivals') && hasAny(text, 'not ready', 'readiness')) return 'arrivals_not_ready';
  if (hasAny(text, 'sites not ready', 'site not ready')) return 'arrivals_not_ready';
  if (hasAny(text, 'departing today', 'departure today', 'who is departing', 'which departures', 'departures today')) return 'departures';
  if (hasAll(text, 'guest', 'open', 'enquir')) return 'guests_open_enquiries';
  if (hasAll(text, 'guest', 'attention') || hasAll(text, 'guests', 'require')) return 'guests_attention';
  if (hasAny(text, 'manager review', 'escalated enquiries', 'escalated enquiry')) return 'manager_review';
  if (hasAll(text, 'enquir', 'attention') || hasAny(text, 'open enquiries', 'enquiries need action', 'which enquiries', 'enquiry workload')) return 'open_enquiries';
  if (hasAny(text, 'high urgency', 'urgent tasks', 'urgent work')) return 'high_urgency_tasks';
  if (hasAny(text, 'task workload', 'outstanding tasks', 'how many tasks', 'tasks outstanding', 'actionable tasks')) return 'task_workload';
  if (hasAny(text, 'operational summary', 'operational snapshot', 'property overview', 'give me a summary', 'current position')) return 'operational_snapshot';
  if (hasAny(text, 'needs my attention', 'need my attention', 'requires attention', 'what needs attention')) return 'attention_today';

  return 'unsupported';
}
