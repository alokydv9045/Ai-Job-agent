// src/shared/export.ts
function csvEscape(val) {
  const s = String(val ?? "").replace(/\r?\n/g, " ").trim();
  if (/[",]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}
var CSV_HEADERS = [
  "email",
  "company",
  "roleTitle",
  "location",
  "workMode",
  "experienceRequired",
  "aiFitScore",
  "aiCategory",
  "matchedSkills",
  "postUrl",
  "applyLink",
  "aiReason",
  "aiEmailSubject",
  "aiEmailBody",
  "aiDmPitch",
  "capturedAt"
];
function leadsToCsv(leads) {
  const rows = [CSV_HEADERS.join(",")];
  for (const l of leads) {
    rows.push(
      [
        l.email,
        l.company,
        l.roleTitle,
        l.location,
        l.workMode,
        l.experienceRequired,
        l.aiFitScore,
        l.aiCategory,
        l.matchedSkills.join("; "),
        l.postUrl,
        l.applyLink,
        l.aiReason,
        l.aiEmailSubject,
        l.aiEmailBody,
        l.aiDmPitch,
        l.capturedAt
      ].map(csvEscape).join(",")
    );
  }
  return rows.join("\r\n");
}
function leadsToJson(leads) {
  return JSON.stringify(leads, null, 2);
}

// src/shared/sanitize.ts
function escapeHtml(input) {
  return String(input ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function safeUrl(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "#";
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : "#";
  } catch {
    return "#";
  }
}

// src/shared/types.ts
var DEFAULT_SETTINGS = {
  enabled: true,
  showFloatingPill: true,
  geminiApiKey: "",
  aiFilterPrompt: "Extract genuine hiring posts from ANY field or industry (IT/Software, Marketing, Sales, HR, Finance, Design, Operations, Support, Teaching, Management, Internships, Freshers, etc.).",
  includeKeywords: [],
  excludeKeywords: ["unpaid"],
  targetLocations: [],
  maxExperienceYears: 10,
  minScore: 15,
  emailRequired: false,
  domainCooldownDays: 14,
  agentUrl: "https://aijobagent-seven.vercel.app",
  agentAdminToken: "",
  autoSyncToAgent: false,
  profile: {
    name: "Alok Yadav",
    title: "Full Stack Developer",
    education: "Bachelor of Computer Applications (BCA)",
    experienceYears: "1.5",
    github: "https://github.com/alokydv9045",
    linkedin: "https://www.linkedin.com/in/alok-yadav-906920292/",
    skills: ["React.js", "Next.js", "TypeScript", "JavaScript", "Node.js", "NestJS", "Express.js", "PostgreSQL", "MongoDB", "Docker"],
    topProject: "AI Job Agent \u2014 Automated job discovery & Gemini outreach platform"
  }
};

// src/shared/storage.ts
var KEYS = {
  settings: "ext_settings",
  leads: "ext_leads",
  postCache: "ext_post_cache",
  telemetry: "ext_ai_telemetry"
};
async function getSettings() {
  const res = await chrome.storage.local.get(KEYS.settings);
  const raw = res[KEYS.settings] || {};
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    profile: { ...DEFAULT_SETTINGS.profile, ...raw.profile || {} }
  };
}
async function saveSettings(patch) {
  const next = { ...await getSettings(), ...patch };
  await chrome.storage.local.set({ [KEYS.settings]: next });
  return next;
}
async function getLeads() {
  const res = await chrome.storage.local.get(KEYS.leads);
  return Array.isArray(res[KEYS.leads]) ? res[KEYS.leads] : [];
}
async function getAiTelemetry() {
  const res = await chrome.storage.local.get(KEYS.telemetry);
  return res[KEYS.telemetry] || { status: "heuristic", lastError: "", updatedAt: "" };
}

// src/popup/popup.ts
var toggleBtn = document.getElementById("toggleBtn");
var aiStatus = document.getElementById("aiStatus");
var leadCount = document.getElementById("leadCount");
var recentLeads = document.getElementById("recentLeads");
var toast = document.getElementById("toast");
function downloadText(filename, content, mime) {
  const url = `data:${mime};charset=utf-8,${encodeURIComponent(content)}`;
  void chrome.downloads.download({ url, filename, saveAs: true });
}
async function render() {
  const [leads, settings, telemetry] = await Promise.all([getLeads(), getSettings(), getAiTelemetry()]);
  toggleBtn.textContent = settings.enabled ? "Active" : "Paused";
  toggleBtn.className = settings.enabled ? "btn-primary" : "btn-danger";
  aiStatus.textContent = telemetry.status === "error" && telemetry.lastError ? `AI Error (${telemetry.lastError}) \u2014 Heuristic fallback` : settings.geminiApiKey ? "Gemini AI + Profile Guardrails" : "Heuristic Mode (add Gemini key in Settings)";
  leadCount.textContent = `${leads.length} leads`;
  if (!leads.length) {
    recentLeads.innerHTML = '<div class="muted">Scroll LinkedIn feed/jobs to capture HR emails &amp; links automatically.</div>';
    return;
  }
  recentLeads.innerHTML = leads.slice(0, 5).map(
    (l) => `
      <div class="lead-item">
        <div class="row">
          <strong>${escapeHtml(l.company || "Company")}</strong>
          <div class="row">
            ${l.syncedAt ? '<span class="badge">Synced \u2713</span>' : ""}
            <span class="badge">Fit ${Number(l.aiFitScore) || 0}%</span>
          </div>
        </div>
        <div class="muted">${escapeHtml(l.roleTitle)} \xB7 ${escapeHtml(l.email || "Apply link only")}</div>
        <div class="row" style="margin-top:6px;">
          <a href="${escapeHtml(safeUrl(l.postUrl))}" target="_blank">Open Post</a>
          <div class="row">
            ${l.email ? `<button class="btn-sm" data-copy="${escapeHtml(l.email)}">Copy Email</button>` : ""}
            <button class="btn-sm" data-copy="${encodeURIComponent(l.aiDmPitch)}" data-decode="1">Copy Pitch</button>
          </div>
        </div>
      </div>`
  ).join("");
  for (const btn of recentLeads.querySelectorAll("button[data-copy]")) {
    btn.addEventListener("click", () => {
      const raw = btn.getAttribute("data-copy") || "";
      const val = btn.getAttribute("data-decode") ? decodeURIComponent(raw) : raw;
      void navigator.clipboard.writeText(val);
      const orig = btn.textContent;
      btn.textContent = "Copied \u2713";
      setTimeout(() => {
        btn.textContent = orig;
      }, 1200);
      toast.textContent = "Copied to clipboard!";
    });
  }
}
toggleBtn.addEventListener("click", async () => {
  const s = await getSettings();
  await saveSettings({ enabled: !s.enabled });
  await render();
});
document.getElementById("scanNowBtn")?.addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id && tab.url?.includes("linkedin.com")) {
    void chrome.tabs.sendMessage(tab.id, { type: "SCAN_NOW" }).catch(() => {
    });
    toast.textContent = "Scanning visible LinkedIn posts\u2026";
    setTimeout(() => void render(), 1500);
  } else {
    toast.textContent = "Open a LinkedIn tab first.";
  }
});
document.getElementById("exportCsvBtn")?.addEventListener("click", async () => {
  const leads = await getLeads();
  downloadText(`linkedin_ai_leads_${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.csv`, leadsToCsv(leads), "text/csv");
});
document.getElementById("exportJsonBtn")?.addEventListener("click", async () => {
  const leads = await getLeads();
  downloadText(`linkedin_ai_leads_${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.json`, leadsToJson(leads), "application/json");
});
document.getElementById("openOptionsBtn")?.addEventListener("click", () => {
  void chrome.runtime.openOptionsPage();
});
document.getElementById("syncAgentBtn")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = "Syncing\u2026";
  try {
    const res = await chrome.runtime.sendMessage({ type: "SYNC_TO_AGENT" });
    toast.textContent = res.ok ? `Synced ${res.synced} lead(s) to AI Job Agent!` : `Sync failed: ${res.error || "Unknown error"}`;
    await render();
  } catch (err) {
    toast.textContent = `Sync failed: ${err.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Push to AI Job Agent";
  }
});
chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === "local") void render();
});
void render();
