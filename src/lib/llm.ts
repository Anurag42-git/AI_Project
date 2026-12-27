import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createGroq } from '@ai-sdk/groq';
import type { LanguageModel } from 'ai';

/** Provider and model are chosen only by env vars: LLM_PROVIDER, LLM_MODEL, LLM_API_KEY. */
export function getModel(): LanguageModel {
  const provider = (process.env.LLM_PROVIDER || 'google').toLowerCase();
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey) throw new Error('LLM_API_KEY is not set');

  if (provider === 'google') {
    const google = createGoogleGenerativeAI({ apiKey });
    return google(process.env.LLM_MODEL || 'gemini-2.5-flash');
  }
  if (provider === 'groq') {
    const groq = createGroq({ apiKey });
    return groq(process.env.LLM_MODEL || 'llama-3.3-70b-versatile');
  }
  throw new Error(`Unsupported LLM_PROVIDER "${provider}". Use "google" or "groq".`);
}

export function llmInfo() {
  return {
    provider: (process.env.LLM_PROVIDER || 'google').toLowerCase(),
    model: process.env.LLM_MODEL || ((process.env.LLM_PROVIDER || 'google').toLowerCase() === 'groq' ? 'llama-3.3-70b-versatile' : 'gemini-2.5-flash'),
  };
}
