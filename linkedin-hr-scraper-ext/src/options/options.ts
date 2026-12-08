import { leadsToCsv } from '../shared/export';
import { getFileHandle, saveFileHandle } from '../shared/idb';
import { buildMailtoUrl, escapeHtml, safeUrl } from '../shared/sanitize';
import { clearPostCache, getLeads, getSettings, saveLeads, saveSettings } from '../shared/storage';
import type { AiScrapedLead } from '../shared/types';

const statusMsg = document.getElementById('statusMsg') as HTMLDivElement;
const totalLeads = document.getElementById('totalLeads') as HTMLSpanElement;
const leadsList = document.getElementById('leadsList') as HTMLDivElement;
const searchInput = document.getElementById('searchLeads') as HTMLInputElement;

async function loadForm() {
  const s = await getSettings();
  (document.getElementById('geminiApiKey') as HTMLInputElement).value = s.geminiApiKey;
  (document.getElementById('minScore') as HTMLInputElement).value = String(s.minScore);
  (document.getElementById('maxExperienceYears') as HTMLInputElement).value = String(s.maxExperienceYears);
  (document.getElementById('domainCooldownDays') as HTMLInputElement).value = String(s.domainCooldownDays);
  (document.getElementById('agentUrl') as HTMLInputElement).value = s.agentUrl;
  (document.getElementById('agentAdminToken') as HTMLInputElement).value = s.agentAdminToken;
  (document.getElementById('aiFilterPrompt') as HTMLTextAreaElement).value = s.aiFilterPrompt;
  (document.getElementById('includeKeywords') as HTMLInputElement).value = s.includeKeywords.join(', ');
  (document.getElementById('excludeKeywords') as HTMLInputElement).value = s.excludeKeywords.join(', ');
  (document.getElementById('emailRequired') as HTMLInputElement).checked = s.emailRequired;
  (document.getElementById('showFloatingPill') as HTMLInputElement).checked = s.showFloatingPill;
  (document.getElementById('autoSyncToAgent') as HTMLInputElement).checked = s.autoSyncToAgent;
}

async function renderLeads() {
  const leads = await getLeads();
  const q = searchInput.value.trim().toLowerCase();
  const filtered = q
    ? leads.filter(l => `${l.email} ${l.company} ${l.roleTitle} ${l.aiReason}`.toLowerCase().includes(q))
    : leads;
  totalLeads.textContent = String(filtered.length);

  if (!filtered.length) {
    leadsList.innerHTML = '<div class="muted">No captured leads yet. Scroll LinkedIn to start capturing.</div>';
    return;
  }

  leadsList.innerHTML = filtered
    .map(
      (l: AiScrapedLead) => `
      <div class="lead-item">
        <div class="row">
          <div>
            <strong>${escapeHtml(l.company || 'Company')}</strong> — ${escapeHtml(l.roleTitle)}
            <span class="badge">Fit ${Number(l.aiFitScore) || 0}%</span>
            <span class="badge">${escapeHtml(l.aiCategory)}</span>
            ${l.syncedAt ? '<span class="badge">Synced ✓</span>' : ''}
          </div>
          <div class="row">
            <a href="${escapeHtml(safeUrl(l.postUrl))}" target="_blank">Post</a>
            ${l.applyLink ? `<a href="${escapeHtml(safeUrl(l.applyLink))}" target="_blank">Apply Link</a>` : ''}
            ${l.email ? `<a href="${escapeHtml(buildMailtoUrl(l.email, l.aiEmailSubject, l.aiEmailBody))}">Email</a>` : ''}
            <button data-del="${escapeHtml(l.id)}" class="btn-danger btn-sm">Delete</button>
          </div>
        </div>
        <div class="muted" style="margin-top:4px;">${escapeHtml(l.email || 'No email')} · ${escapeHtml(l.location)} · ${escapeHtml(l.aiReason)}</div>
        <div class="row" style="margin-top:6px;">
          ${l.email ? `<button class="btn-sm" data-copy="${escapeHtml(l.email)}">Copy Email</button>` : ''}
          <button class="btn-sm" data-copy="${encodeURIComponent(l.aiDmPitch)}" data-decode="1">Copy AI DM Pitch</button>
          <button class="btn-sm" data-copy="${encodeURIComponent(`Subject: ${l.aiEmailSubject}\n\n${l.aiEmailBody}`)}" data-decode="1">Copy AI Email</button>
        </div>
      </div>`
    )
    .join('');

  for (const btn of leadsList.querySelectorAll('button[data-copy]')) {
    btn.addEventListener('click', () => {
      const raw = btn.getAttribute('data-copy') || '';
      const text = btn.getAttribute('data-decode') ? decodeURIComponent(raw) : raw;
      void navigator.clipboard.writeText(text);
      statusMsg.textContent = 'Copied to clipboard.';
    });
  }
  for (const btn of leadsList.querySelectorAll('button[data-del]')) {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-del');
      const next = (await getLeads()).filter(x => x.id !== id);
      await saveLeads(next);
      await renderLeads();
    });
  }
}

document.getElementById('settingsForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  await saveSettings({
    geminiApiKey: (document.getElementById('geminiApiKey') as HTMLInputElement).value.trim(),
    minScore: Number((document.getElementById('minScore') as HTMLInputElement).value) || 45,
    maxExperienceYears: Number((document.getElementById('maxExperienceYears') as HTMLInputElement).value) || 3,
    domainCooldownDays: Number((document.getElementById('domainCooldownDays') as HTMLInputElement).value) || 14,
    agentUrl: (document.getElementById('agentUrl') as HTMLInputElement).value.trim(),
    agentAdminToken: (document.getElementById('agentAdminToken') as HTMLInputElement).value.trim(),
    aiFilterPrompt: (document.getElementById('aiFilterPrompt') as HTMLTextAreaElement).value.trim(),
    includeKeywords: (document.getElementById('includeKeywords') as HTMLInputElement).value
      .split(',')
      .map(s => s.trim())
      .filter(Boolean),
    excludeKeywords: (document.getElementById('excludeKeywords') as HTMLInputElement).value
      .split(',')
      .map(s => s.trim())
      .filter(Boolean),
    emailRequired: (document.getElementById('emailRequired') as HTMLInputElement).checked,
    showFloatingPill: (document.getElementById('showFloatingPill') as HTMLInputElement).checked,
    autoSyncToAgent: (document.getElementById('autoSyncToAgent') as HTMLInputElement).checked
  });
  statusMsg.textContent = 'Settings saved!';
});

document.getElementById('saveCsvFileBtn')?.addEventListener('click', async () => {
  const leads = await getLeads();
  const csv = leadsToCsv(leads);
  const existingHandle = await getFileHandle();
  if (existingHandle) {
    try {
      const writable = await existingHandle.createWritable();
      await writable.write(csv);
      await writable.close();
      statusMsg.textContent = `Updated linked CSV file with ${leads.length} lead(s)!`;
      return;
    } catch {
      // fallback to picker
    }
  }
  const w = window as unknown as { showSaveFilePicker?: (opts: unknown) => Promise<FileSystemFileHandle> };
  if (w.showSaveFilePicker) {
    try {
      const handle = await w.showSaveFilePicker({
        suggestedName: 'linkedin_ai_leads.csv',
        types: [{ description: 'CSV file', accept: { 'text/csv': ['.csv'] } }]
      });
      await saveFileHandle(handle);
      const writable = await handle.createWritable();
      await writable.write(csv);
      await writable.close();
      statusMsg.textContent = `Linked & saved ${leads.length} lead(s) to local CSV file!`;
      return;
    } catch {
      // user cancelled or fallback
    }
  }
  const url = `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`;
  void chrome.downloads.download({ url, filename: 'linkedin_ai_leads.csv', saveAs: true });
});

document.getElementById('syncAgentBtn')?.addEventListener('click', async () => {
  statusMsg.textContent = 'Syncing leads to AI Job Agent…';
  const res = (await chrome.runtime.sendMessage({ type: 'SYNC_TO_AGENT' })) as { ok: boolean; synced: number; error?: string };
  statusMsg.textContent = res.ok ? `Synced ${res.synced} lead(s) to AI Job Agent!` : `Sync failed: ${res.error}`;
});

document.getElementById('testGeminiBtn')?.addEventListener('click', async () => {
  const key = (document.getElementById('geminiApiKey') as HTMLInputElement).value.trim();
  statusMsg.textContent = 'Testing Gemini API key…';
  const res = (await chrome.runtime.sendMessage({ type: 'TEST_GEMINI', apiKey: key })) as { ok: boolean; error?: string };
  statusMsg.textContent = res.ok ? 'Gemini API key is valid and ready!' : `Gemini key error: ${res.error}`;
});

document.getElementById('syncProfileBtn')?.addEventListener('click', async () => {
  const url = (document.getElementById('agentUrl') as HTMLInputElement).value.trim().replace(/\/$/, '');
  const token = (document.getElementById('agentAdminToken') as HTMLInputElement).value.trim();
  if (!url || !token) {
    statusMsg.textContent = 'Enter AI Job Agent URL & ADMIN_TOKEN first.';
    return;
  }
  statusMsg.textContent = 'Syncing profile from AI Job Agent…';
  try {
    const res = await fetch(`${url}/api/profile`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as {
      data?: {
        profile?: {
          name?: string;
          title?: string;
          education?: string;
          experienceYears?: string;
          github?: string;
          linkedin?: string;
          skills?: Record<string, string>;
          projects?: Array<{ name: string; desc: string }>;
        };
      };
    };
    const p = json.data?.profile;
    if (!p) throw new Error('Profile payload empty');
    const cur = await getSettings();
    await saveSettings({
      profile: {
        ...cur.profile,
        name: p.name || cur.profile.name,
        title: p.title || cur.profile.title,
        education: p.education || cur.profile.education,
        experienceYears: p.experienceYears || cur.profile.experienceYears,
        github: p.github || cur.profile.github,
        linkedin: p.linkedin || cur.profile.linkedin,
        skills: p.skills ? Object.keys(p.skills) : cur.profile.skills,
        topProject: p.projects?.[0] ? `${p.projects[0].name} — ${p.projects[0].desc}` : cur.profile.topProject
      }
    });
    statusMsg.textContent = `Synced profile (${Object.keys(p.skills || {}).length} skills) from AI Job Agent!`;
  } catch (e) {
    statusMsg.textContent = `Profile sync failed: ${(e as Error).message}`;
  }
});

document.getElementById('resetCacheBtn')?.addEventListener('click', async () => {
  await clearPostCache();
  statusMsg.textContent = 'Seen-posts cache cleared. You can re-scan LinkedIn posts now.';
});

chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === 'local') void renderLeads();
});

document.getElementById('clearLeadsBtn')?.addEventListener('click', async () => {
  await saveLeads([]);
  await renderLeads();
  statusMsg.textContent = 'Cleared all captured leads.';
});

searchInput.addEventListener('input', () => void renderLeads());

void loadForm();
void renderLeads();
