import { z } from 'zod';
import { db, log } from './db';
import { bus } from './events';

export const AutomationSettingsSchema = z.object({
  mode: z.enum(['approval', 'auto']),
  dailyLimit: z.number().int().min(0).max(10000),
  sendDelaySec: z.number().min(0).max(300),
  followupDays: z.number().int().min(1).max(60),
  followup2Days: z.number().int().min(2).max(90),
  domainCooldownDays: z.number().int().min(0).max(90),
  minScore: z.number().int().min(0).max(150),
  jobCity: z.string().trim().max(120),
  autoHarvested: z.boolean()
});

export type AutomationSettings = z.infer<typeof AutomationSettingsSchema>;
export const AutomationSettingsPatchSchema = AutomationSettingsSchema.partial();

export function getEnvDefaults(): AutomationSettings {
  return {
    mode: process.env.MODE === 'auto' ? 'auto' : 'approval',
    dailyLimit: process.env.DAILY_LIMIT !== undefined ? Math.max(0, Number(process.env.DAILY_LIMIT) || 0) : 0,
    sendDelaySec: process.env.SEND_DELAY_SEC !== undefined ? Math.max(0, Number(process.env.SEND_DELAY_SEC) || 0) : 15,
    followupDays: Math.min(60, Math.max(1, Number(process.env.FOLLOWUP_DAYS || 7) || 7)),
    followup2Days: Math.min(90, Math.max(2, Number(process.env.FOLLOWUP_2_DAYS || 14) || 14)),
    domainCooldownDays: Math.min(90, Math.max(0, Number(process.env.DOMAIN_COOLDOWN_DAYS || 14) || 14)),
    minScore: Math.min(150, Math.max(0, Number(process.env.MIN_SCORE || 45) || 45)),
    jobCity: (process.env.JOB_CITY || '').trim(),
    autoHarvested: process.env.AUTO_HARVESTED === '1'
  };
}

export function getSettings(): AutomationSettings {
  const defaults = getEnvDefaults();
  try {
    const row = db.prepare("SELECT v FROM kv WHERE k='automation_settings'").get() as { v: string } | undefined;
    if (!row?.v) return defaults;
    const parsed = AutomationSettingsPatchSchema.safeParse(JSON.parse(row.v));
    if (!parsed.success) return defaults;
    return { ...defaults, ...parsed.data };
  } catch {
    return defaults;
  }
}

export function updateSettings(patch: unknown): AutomationSettings {
  const validPatch = AutomationSettingsPatchSchema.parse(patch);
  const merged: AutomationSettings = {
    ...getSettings(),
    ...validPatch
  };
  if (merged.followup2Days <= merged.followupDays) {
    merged.followup2Days = Math.min(90, merged.followupDays + 3);
  }
  const finalSettings = AutomationSettingsSchema.parse(merged);
  db.prepare("INSERT OR REPLACE INTO kv(k, v) VALUES('automation_settings', ?)").run(
    JSON.stringify(finalSettings)
  );
  log('settings_updated', `mode=${finalSettings.mode} limit=${finalSettings.dailyLimit} delay=${finalSettings.sendDelaySec}s`);
  bus.emitEvent('settings:updated', finalSettings);
  return finalSettings;
}
