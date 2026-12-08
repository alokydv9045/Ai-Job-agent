import { analyzePostsWithAI, testGeminiKey } from '../ai/gemini';
import { hashPost, passesPreFilter } from '../ai/filter';
import { corporateDomainOf } from '../shared/guardrails';
import { getLeads, getPostCache, getSettings, markPostsCached, saveLeads, setAiTelemetry } from '../shared/storage';
import type { AiScrapedLead, ExtMessage, RawPostPayload } from '../shared/types';

async function updateBadge(count: number) {
  await chrome.action.setBadgeBackgroundColor({ color: '#059669' });
  await chrome.action.setBadgeText({ text: count > 0 ? String(count) : '' });
}

chrome.runtime.onStartup.addListener(() => {
  void getLeads().then(leads => updateBadge(leads.length));
});

async function syncLeadsToAgent(leadsToSync?: AiScrapedLead[]): Promise<{ ok: boolean; synced: number; error?: string }> {
  const settings = await getSettings();
  if (!settings.agentUrl || !settings.agentAdminToken) {
    return { ok: false, synced: 0, error: 'Set AI Job Agent URL & ADMIN_TOKEN in Settings first.' };
  }
  const all = await getLeads();
  const target = (leadsToSync || all).filter(l => l.email && !l.syncedAt);
  if (!target.length) return { ok: true, synced: 0 };

  const lines = target.map(l => `${l.email}, ${l.company}, ${l.roleTitle}`).join('\n');
  try {
    const res = await fetch(`${settings.agentUrl.replace(/\/$/, '')}/api/recipients`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.agentAdminToken}`
      },
      body: JSON.stringify({ text: lines })
    });
    if (!res.ok) return { ok: false, synced: 0, error: `HTTP ${res.status}` };
    const syncedIds = new Set(target.map(x => x.id));
    const now = new Date().toISOString();
    await saveLeads(all.map(x => (syncedIds.has(x.id) ? { ...x, syncedAt: now } : x)));
    return { ok: true, synced: target.length };
  } catch (e) {
    return { ok: false, synced: 0, error: (e as Error).message };
  }
}

async function handleBatch(posts: RawPostPayload[]) {
  const settings = await getSettings();
  if (!settings.enabled || !posts.length) return;

  const cache = await getPostCache();
  const unseen = posts.filter(p => !cache[hashPost(p)]);
  if (!unseen.length) return;

  const candidates = unseen.filter(p => passesPreFilter(p, settings));
  if (!candidates.length) {
    await markPostsCached(unseen.map(hashPost));
    return;
  }

  const { leads: analyzed, usedAI, error } = await analyzePostsWithAI(candidates, settings);
  await setAiTelemetry({
    status: error ? 'error' : usedAI ? 'ok' : 'heuristic',
    lastError: error,
    updatedAt: new Date().toISOString()
  });

  if (usedAI || !settings.geminiApiKey.trim()) {
    await markPostsCached(unseen.map(hashPost));
  }
  if (!analyzed.length) return;

  const existing = await getLeads();
  const seenEmails = new Set(existing.map(l => l.email).filter(Boolean));
  const seenUrls = new Set(existing.map(l => l.postUrl).filter(Boolean));
  const recentDomains = new Set(
    existing
      .filter(l => Date.now() - Date.parse(l.capturedAt) <= settings.domainCooldownDays * 86400000)
      .map(l => corporateDomainOf(l.email))
      .filter((d): d is string => Boolean(d))
  );

  const added: AiScrapedLead[] = [];
  for (const lead of analyzed) {
    if (lead.email && seenEmails.has(lead.email)) continue;
    if (!lead.email && seenUrls.has(lead.postUrl)) continue;
    const dom = corporateDomainOf(lead.email);
    if (dom && recentDomains.has(dom)) continue;

    if (lead.email) seenEmails.add(lead.email);
    if (dom) recentDomains.add(dom);
    seenUrls.add(lead.postUrl);
    added.push(lead);
  }

  if (!added.length) return;
  const merged = [...added, ...existing];
  await saveLeads(merged);
  await updateBadge(merged.length);

  if (settings.autoSyncToAgent) {
    await syncLeadsToAgent(added);
  }

  const tabs = await chrome.tabs.query({ url: 'https://www.linkedin.com/*' });
  for (const t of tabs) {
    if (t.id) {
      void chrome.tabs
        .sendMessage(t.id, {
          type: 'LEADS_UPDATED',
          total: merged.length,
          newCount: added.length,
          lastLead: added[0]
        } satisfies ExtMessage)
        .catch(() => {});
    }
  }
}

chrome.runtime.onMessage.addListener((msg: ExtMessage, _sender, sendResponse) => {
  if (msg.type === 'PROCESS_POST_BATCH') {
    void handleBatch(msg.posts).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === 'GET_STATE') {
    void Promise.all([getLeads(), getSettings()]).then(([leads, settings]) => {
      void updateBadge(leads.length);
      sendResponse({ leads, settings });
    });
    return true;
  }
  if (msg.type === 'CLEAR_LEADS') {
    void saveLeads([]).then(() => updateBadge(0)).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === 'DELETE_LEAD') {
    void getLeads()
      .then(leads => leads.filter(l => l.id !== msg.id))
      .then(async next => {
        await saveLeads(next);
        await updateBadge(next.length);
        sendResponse({ ok: true, total: next.length });
      });
    return true;
  }
  if (msg.type === 'SYNC_TO_AGENT') {
    void syncLeadsToAgent().then(res => sendResponse(res));
    return true;
  }
  if (msg.type === 'TEST_GEMINI') {
    void getSettings()
      .then(s => testGeminiKey(msg.apiKey ?? s.geminiApiKey))
      .then(res => sendResponse(res));
    return true;
  }
  return false;
});
