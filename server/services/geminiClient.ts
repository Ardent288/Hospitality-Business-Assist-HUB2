import { GoogleGenAI } from '@google/genai';
import { instrumentGeminiClient } from './modelUsageTracker.ts';

let cachedClient: GoogleGenAI | null = null;
let cachedLiveClient: GoogleGenAI | null = null;
let cachedStandardKey: string | undefined;
let cachedLiveKey: string | undefined;

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

export function getGeminiClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!cachedClient || cachedStandardKey !== key) {
    cachedClient = instrumentGeminiClient(
      new GoogleGenAI({
        apiKey: key,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      })
    );
    cachedStandardKey = key;
  }
  return cachedClient;
}

/**
 * Gemini Live API (BidiGenerateContent) and streaming TTS use v1beta.
 */
export function getGeminiLiveClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!cachedLiveClient || cachedLiveKey !== key) {
    cachedLiveClient = instrumentGeminiClient(
      new GoogleGenAI({
        apiKey: key,
        apiVersion: 'v1beta',
        httpOptions: {
          apiVersion: 'v1beta',
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      })
    );
    cachedLiveKey = key;
  }
  return cachedLiveClient;
}
