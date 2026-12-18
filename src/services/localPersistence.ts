import type { AssistantAgentId, ChatMessage, PropertyId, ReasoningMode } from '../types/hba';

const PREFS_KEY = 'hba.prefs.v1';
const CHAT_KEY_PREFIX = 'hba.chat.v1.';
const MAX_PERSISTED_MESSAGES = 60;

export interface HbaUserPreferences {
  activeUserId?: string;
  activePropertyId?: PropertyId;
  reasoningMode?: ReasoningMode;
  assistantAgentId?: AssistantAgentId;
  webSearchEnabled?: boolean;
  voiceResponseEnabled?: boolean;
  volume?: number;
  isMuted?: boolean;
  autoUpdateEnabled?: boolean;
  newbookPortalUrls?: Record<string, string>;
}

function getStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export const localPersistence = {
  loadPrefs(): HbaUserPreferences {
    const storage = getStorage();
    if (!storage) return {};
    try {
      const raw = storage.getItem(PREFS_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object') return {};
      return parsed as HbaUserPreferences;
    } catch {
      return {};
    }
  },

  savePrefs(partial: HbaUserPreferences): void {
    const storage = getStorage();
    if (!storage) return;
    try {
      const current = this.loadPrefs();
      const merged: HbaUserPreferences = { ...current, ...partial };
      storage.setItem(PREFS_KEY, JSON.stringify(merged));
    } catch {
      // Ignore storage quota or private-mode errors
    }
  },

  loadConversation(userId: string, propertyId: string): ChatMessage[] {
    const storage = getStorage();
    if (!storage || !userId || !propertyId) return [];
    try {
      const key = `${CHAT_KEY_PREFIX}${userId}::${propertyId}`;
      const raw = storage.getItem(key);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter(
          (m): m is ChatMessage =>
            Boolean(m && typeof m === 'object' && typeof (m as ChatMessage).id === 'string')
        )
        .map((m) => ({
          ...m,
          isStreaming: false,
        }));
    } catch {
      return [];
    }
  },

  saveConversation(userId: string, propertyId: string, messages: ChatMessage[]): void {
    const storage = getStorage();
    if (!storage || !userId || !propertyId) return;
    try {
      const key = `${CHAT_KEY_PREFIX}${userId}::${propertyId}`;
      if (messages.length === 0) {
        storage.removeItem(key);
        return;
      }
      const sanitized = messages.slice(-MAX_PERSISTED_MESSAGES).map((m) => ({
        ...m,
        isStreaming: false,
      }));
      storage.setItem(key, JSON.stringify(sanitized));
    } catch {
      // Ignore storage quota errors gracefully
    }
  },

  clearConversation(userId: string, propertyId: string): void {
    const storage = getStorage();
    if (!storage || !userId || !propertyId) return;
    try {
      storage.removeItem(`${CHAT_KEY_PREFIX}${userId}::${propertyId}`);
    } catch {
      // ignore
    }
  },
};
