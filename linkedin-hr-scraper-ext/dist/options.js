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

// src/shared/idb.ts
var DB_NAME = "ai_hr_scraper_idb";
var STORE_NAME = "handles";
var KEY = "linked_csv_handle";
function openIdb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function saveFileHandle(handle) {
  const db = await openIdb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(handle, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
async function getFileHandle() {
  try {
    const db = await openIdb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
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
function buildMailtoUrl(email, subject, body) {
  if (!email) return "#";
  const params = new URLSearchParams({
    subject: subject.slice(0, 200),
    body: body.slice(0, 1800)
  });
  return `mailto:${encodeURIComponent(email)}?${params.toString()}`;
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
async function saveLeads(leads) {
  await chrome.storage.local.set({ [KEYS.leads]: leads.slice(0, 2e3) });
}
async function clearPostCache() {
  await chrome.storage.local.remove(KEYS.postCache);
}

// src/options/options.ts
var statusMsg = document.getElementById("statusMsg");
var totalLeads = document.getElementById("totalLeads");
var leadsList = document.getElementById("leadsList");
var searchInput = document.getElementById("searchLeads");
async function loadForm() {
  const s = await getSettings();
  document.getElementById("geminiApiKey").value = s.geminiApiKey;
  document.getElementById("minScore").value = String(s.minScore);
  document.getElementById("maxExperienceYears").value = String(s.maxExperienceYears);
  document.getElementById("domainCooldownDays").value = String(s.domainCooldownDays);
  document.getElementById("agentUrl").value = s.agentUrl;
  document.getElementById("agentAdminToken").value = s.agentAdminToken;
  document.getElementById("aiFilterPrompt").value = s.aiFilterPrompt;
  document.getElementById("includeKeywords").value = s.includeKeywords.join(", ");
  document.getElementById("excludeKeywords").value = s.excludeKeywords.join(", ");
  document.getElementById("emailRequired").checked = s.emailRequired;
  document.getElementById("showFloatingPill").checked = s.showFloatingPill;
  document.getElementById("autoSyncToAgent").checked = s.autoSyncToAgent;
}
async function renderLeads() {
  const leads = await getLeads();
  const q = searchInput.value.trim().toLowerCase();
  const filtered = q ? leads.filter((l) => `${l.email} ${l.company} ${l.roleTitle} ${l.aiReason}`.toLowerCase().includes(q)) : leads;
  totalLeads.textContent = String(filtered.length);
  if (!filtered.length) {
    leadsList.innerHTML = '<div class="muted">No captured leads yet. Scroll LinkedIn to start capturing.</div>';
    return;
  }
  leadsList.innerHTML = filtered.map(
    (l) => `
      <div class="lead-item">
        <div class="row">
          <div>
            <strong>${escapeHtml(l.company || "Company")}</strong> \u2014 ${escapeHtml(l.roleTitle)}
            <span class="badge">Fit ${Number(l.aiFitScore) || 0}%</span>
            <span class="badge">${escapeHtml(l.aiCategory)}</span>
            ${l.syncedAt ? '<span class="badge">Synced \u2713</span>' : ""}
          </div>
          <div class="row">
            <a href="${escapeHtml(safeUrl(l.postUrl))}" target="_blank">Post</a>
            ${l.applyLink ? `<a href="${escapeHtml(safeUrl(l.applyLink))}" target="_blank">Apply Link</a>` : ""}
            ${l.email ? `<a href="${escapeHtml(buildMailtoUrl(l.email, l.aiEmailSubject, l.aiEmailBody))}">Email</a>` : ""}
            <button data-del="${escapeHtml(l.id)}" class="btn-danger btn-sm">Delete</button>
          </div>
        </div>
        <div class="muted" style="margin-top:4px;">${escapeHtml(l.email || "No email")} \xB7 ${escapeHtml(l.location)} \xB7 ${escapeHtml(l.aiReason)}</div>
        <div class="row" style="margin-top:6px;">
          ${l.email ? `<button class="btn-sm" data-copy="${escapeHtml(l.email)}">Copy Email</button>` : ""}
          <button class="btn-sm" data-copy="${encodeURIComponent(l.aiDmPitch)}" data-decode="1">Copy AI DM Pitch</button>
          <button class="btn-sm" data-copy="${encodeURIComponent(`Subject: ${l.aiEmailSubject}

${l.aiEmailBody}`)}" data-decode="1">Copy AI Email</button>
        </div>
      </div>`
  ).join("");
  for (const btn of leadsList.querySelectorAll("button[data-copy]")) {
    btn.addEventListener("click", () => {
      const raw = btn.getAttribute("data-copy") || "";
      const text = btn.getAttribute("data-decode") ? decodeURIComponent(raw) : raw;
      void navigator.clipboard.writeText(text);
      statusMsg.textContent = "Copied to clipboard.";
    });
  }
  for (const btn of leadsList.querySelectorAll("button[data-del]")) {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-del");
      const next = (await getLeads()).filter((x) => x.id !== id);
      await saveLeads(next);
      await renderLeads();
    });
  }
}
document.getElementById("settingsForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  await saveSettings({
    geminiApiKey: document.getElementById("geminiApiKey").value.trim(),
    minScore: Number(document.getElementById("minScore").value) || 45,
    maxExperienceYears: Number(document.getElementById("maxExperienceYears").value) || 3,
    domainCooldownDays: Number(document.getElementById("domainCooldownDays").value) || 14,
    agentUrl: document.getElementById("agentUrl").value.trim(),
    agentAdminToken: document.getElementById("agentAdminToken").value.trim(),
    aiFilterPrompt: document.getElementById("aiFilterPrompt").value.trim(),
    includeKeywords: document.getElementById("includeKeywords").value.split(",").map((s) => s.trim()).filter(Boolean),
    excludeKeywords: document.getElementById("excludeKeywords").value.split(",").map((s) => s.trim()).filter(Boolean),
    emailRequired: document.getElementById("emailRequired").checked,
    showFloatingPill: document.getElementById("showFloatingPill").checked,
    autoSyncToAgent: document.getElementById("autoSyncToAgent").checked
  });
  statusMsg.textContent = "Settings saved!";
});
document.getElementById("saveCsvFileBtn")?.addEventListener("click", async () => {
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
    }
  }
  const w = window;
  if (w.showSaveFilePicker) {
    try {
      const handle = await w.showSaveFilePicker({
        suggestedName: "linkedin_ai_leads.csv",
        types: [{ description: "CSV file", accept: { "text/csv": [".csv"] } }]
      });
      await saveFileHandle(handle);
      const writable = await handle.createWritable();
      await writable.write(csv);
      await writable.close();
      statusMsg.textContent = `Linked & saved ${leads.length} lead(s) to local CSV file!`;
      return;
    } catch {
    }
  }
  const url = `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`;
  void chrome.downloads.download({ url, filename: "linkedin_ai_leads.csv", saveAs: true });
});
document.getElementById("syncAgentBtn")?.addEventListener("click", async () => {
  statusMsg.textContent = "Syncing leads to AI Job Agent\u2026";
  const res = await chrome.runtime.sendMessage({ type: "SYNC_TO_AGENT" });
  statusMsg.textContent = res.ok ? `Synced ${res.synced} lead(s) to AI Job Agent!` : `Sync failed: ${res.error}`;
});
document.getElementById("testGeminiBtn")?.addEventListener("click", async () => {
  const key = document.getElementById("geminiApiKey").value.trim();
  statusMsg.textContent = "Testing Gemini API key\u2026";
  const res = await chrome.runtime.sendMessage({ type: "TEST_GEMINI", apiKey: key });
  statusMsg.textContent = res.ok ? "Gemini API key is valid and ready!" : `Gemini key error: ${res.error}`;
});
document.getElementById("syncProfileBtn")?.addEventListener("click", async () => {
  const url = document.getElementById("agentUrl").value.trim().replace(/\/$/, "");
  const token = document.getElementById("agentAdminToken").value.trim();
  if (!url || !token) {
    statusMsg.textContent = "Enter AI Job Agent URL & ADMIN_TOKEN first.";
    return;
  }
  statusMsg.textContent = "Syncing profile from AI Job Agent\u2026";
  try {
    const res = await fetch(`${url}/api/profile`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const p = json.data?.profile;
    if (!p) throw new Error("Profile payload empty");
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
        topProject: p.projects?.[0] ? `${p.projects[0].name} \u2014 ${p.projects[0].desc}` : cur.profile.topProject
      }
    });
    statusMsg.textContent = `Synced profile (${Object.keys(p.skills || {}).length} skills) from AI Job Agent!`;
  } catch (e) {
    statusMsg.textContent = `Profile sync failed: ${e.message}`;
  }
});
document.getElementById("resetCacheBtn")?.addEventListener("click", async () => {
  await clearPostCache();
  statusMsg.textContent = "Seen-posts cache cleared. You can re-scan LinkedIn posts now.";
});
chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === "local") void renderLeads();
});
document.getElementById("clearLeadsBtn")?.addEventListener("click", async () => {
  await saveLeads([]);
  await renderLeads();
  statusMsg.textContent = "Cleared all captured leads.";
});
searchInput.addEventListener("input", () => void renderLeads());
void loadForm();
void renderLeads();
