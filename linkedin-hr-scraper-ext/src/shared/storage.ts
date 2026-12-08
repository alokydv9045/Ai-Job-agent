import { DEFAULT_SETTINGS, type AiScrapedLead, type AiTelemetry, type ExtensionSettings } from './types';

const KEYS = {
  settings: 'ext_settings',
  leads: 'ext_leads',
  postCache: 'ext_post_cache',
  telemetry: 'ext_ai_telemetry'
};

export async function getSettings(): Promise<ExtensionSettings> {
  const res = await chrome.storage.local.get(KEYS.settings);
  const raw = (res[KEYS.settings] || {}) as Partial<ExtensionSettings>;
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    profile: { ...DEFAULT_SETTINGS.profile, ...(raw.profile || {}) }
  };
}

export async function saveSettings(patch: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ [KEYS.settings]: next });
  return next;
}

export async function getLeads(): Promise<AiScrapedLead[]> {
  const res = await chrome.storage.local.get(KEYS.leads);
  return Array.isArray(res[KEYS.leads]) ? (res[KEYS.leads] as AiScrapedLead[]) : [];
}

export async function saveLeads(leads: AiScrapedLead[]): Promise<void> {
  await chrome.storage.local.set({ [KEYS.leads]: leads.slice(0, 2000) });
}

export async function getPostCache(): Promise<Record<string, boolean>> {
  const res = await chrome.storage.local.get(KEYS.postCache);
  return (res[KEYS.postCache] as Record<string, boolean>) || {};
}

export async function markPostsCached(hashes: string[]): Promise<void> {
  if (!hashes.length) return;
  const cache = await getPostCache();
  for (const h of hashes) cache[h] = true;
  const keys = Object.keys(cache);
  if (keys.length > 1500) {
    for (const k of keys.slice(0, keys.length - 1500)) delete cache[k];
  }
  await chrome.storage.local.set({ [KEYS.postCache]: cache });
}

export async function clearPostCache(): Promise<void> {
  await chrome.storage.local.remove(KEYS.postCache);
}

export async function getAiTelemetry(): Promise<AiTelemetry> {
  const res = await chrome.storage.local.get(KEYS.telemetry);
  return (res[KEYS.telemetry] as AiTelemetry) || { status: 'heuristic', lastError: '', updatedAt: '' };
}

export async function setAiTelemetry(t: AiTelemetry): Promise<void> {
  await chrome.storage.local.set({ [KEYS.telemetry]: t });
}
