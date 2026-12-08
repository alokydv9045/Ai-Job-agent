import { leadsToCsv, leadsToJson } from '../shared/export';
import { escapeHtml, safeUrl } from '../shared/sanitize';
import { getAiTelemetry, getLeads, getSettings, saveSettings } from '../shared/storage';
import type { AiScrapedLead } from '../shared/types';

const toggleBtn = document.getElementById('toggleBtn') as HTMLButtonElement;
const aiStatus = document.getElementById('aiStatus') as HTMLDivElement;
const leadCount = document.getElementById('leadCount') as HTMLSpanElement;
const recentLeads = document.getElementById('recentLeads') as HTMLDivElement;
const toast = document.getElementById('toast') as HTMLDivElement;

function downloadText(filename: string, content: string, mime: string) {
  const url = `data:${mime};charset=utf-8,${encodeURIComponent(content)}`;
  void chrome.downloads.download({ url, filename, saveAs: true });
}

async function render() {
  const [leads, settings, telemetry] = await Promise.all([getLeads(), getSettings(), getAiTelemetry()]);
  toggleBtn.textContent = settings.enabled ? 'Active' : 'Paused';
  toggleBtn.className = settings.enabled ? 'btn-primary' : 'btn-danger';
  aiStatus.textContent =
    telemetry.status === 'error' && telemetry.lastError
      ? `AI Error (${telemetry.lastError}) — Heuristic fallback`
      : settings.geminiApiKey
        ? 'Gemini AI + Profile Guardrails'
        : 'Heuristic Mode (add Gemini key in Settings)';
  leadCount.textContent = `${leads.length} leads`;

  if (!leads.length) {
    recentLeads.innerHTML = '<div class="muted">Scroll LinkedIn feed/jobs to capture HR emails &amp; links automatically.</div>';
    return;
  }

  recentLeads.innerHTML = leads
    .slice(0, 5)
    .map(
      (l: AiScrapedLead) => `
      <div class="lead-item">
        <div class="row">
          <strong>${escapeHtml(l.company || 'Company')}</strong>
          <div class="row">
            ${l.syncedAt ? '<span class="badge">Synced ✓</span>' : ''}
            <span class="badge">Fit ${Number(l.aiFitScore) || 0}%</span>
          </div>
        </div>
        <div class="muted">${escapeHtml(l.roleTitle)} · ${escapeHtml(l.email || 'Apply link only')}</div>
        <div class="row" style="margin-top:6px;">
          <a href="${escapeHtml(safeUrl(l.postUrl))}" target="_blank">Open Post</a>
          <div class="row">
            ${l.email ? `<button class="btn-sm" data-copy="${escapeHtml(l.email)}">Copy Email</button>` : ''}
            <button class="btn-sm" data-copy="${encodeURIComponent(l.aiDmPitch)}" data-decode="1">Copy Pitch</button>
          </div>
        </div>
      </div>`
    )
    .join('');

  for (const btn of recentLeads.querySelectorAll('button[data-copy]')) {
    btn.addEventListener('click', () => {
      const raw = btn.getAttribute('data-copy') || '';
      const val = btn.getAttribute('data-decode') ? decodeURIComponent(raw) : raw;
      void navigator.clipboard.writeText(val);
      const orig = btn.textContent;
      btn.textContent = 'Copied ✓';
      setTimeout(() => {
        btn.textContent = orig;
      }, 1200);
      toast.textContent = 'Copied to clipboard!';
    });
  }
}

toggleBtn.addEventListener('click', async () => {
  const s = await getSettings();
  await saveSettings({ enabled: !s.enabled });
  await render();
});

document.getElementById('scanNowBtn')?.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id && tab.url?.includes('linkedin.com')) {
    void chrome.tabs.sendMessage(tab.id, { type: 'SCAN_NOW' }).catch(() => {});
    toast.textContent = 'Scanning visible LinkedIn posts…';
    setTimeout(() => void render(), 1500);
  } else {
    toast.textContent = 'Open a LinkedIn tab first.';
  }
});

document.getElementById('exportCsvBtn')?.addEventListener('click', async () => {
  const leads = await getLeads();
  downloadText(`linkedin_ai_leads_${new Date().toISOString().slice(0, 10)}.csv`, leadsToCsv(leads), 'text/csv');
});

document.getElementById('exportJsonBtn')?.addEventListener('click', async () => {
  const leads = await getLeads();
  downloadText(`linkedin_ai_leads_${new Date().toISOString().slice(0, 10)}.json`, leadsToJson(leads), 'application/json');
});

document.getElementById('openOptionsBtn')?.addEventListener('click', () => {
  void chrome.runtime.openOptionsPage();
});

document.getElementById('syncAgentBtn')?.addEventListener('click', async e => {
  const btn = e.currentTarget as HTMLButtonElement;
  btn.disabled = true;
  btn.textContent = 'Syncing…';
  try {
    const res = (await chrome.runtime.sendMessage({ type: 'SYNC_TO_AGENT' })) as {
      ok: boolean;
      synced: number;
      error?: string;
    };
    toast.textContent = res.ok
      ? `Synced ${res.synced} lead(s) to AI Job Agent!`
      : `Sync failed: ${res.error || 'Unknown error'}`;
    await render();
  } catch (err) {
    toast.textContent = `Sync failed: ${(err as Error).message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Push to AI Job Agent';
  }
});

chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === 'local') void render();
});

void render();
