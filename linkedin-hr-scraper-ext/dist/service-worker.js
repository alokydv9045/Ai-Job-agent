// src/shared/guardrails.ts
var FORBIDDEN_DEGREE = /\bM\.?\s?C\.?\s?A\b|\bmaster(?:'s|\s+of\s+computer|\s+degree)\b/i;
var TECH_VOCAB = [
  "React",
  "Next.js",
  "Angular",
  "Vue",
  "Svelte",
  "TypeScript",
  "Node.js",
  "NestJS",
  "Express",
  "Django",
  "Flask",
  "Spring",
  "Laravel",
  "PHP",
  "Java",
  "Python",
  "Go",
  "Rust",
  "C#",
  ".NET",
  "GraphQL",
  "MySQL",
  "PostgreSQL",
  "MongoDB",
  "Redis",
  "Prisma",
  "Docker",
  "Kubernetes",
  "AWS",
  "Azure",
  "GCP",
  "Kafka",
  "Tailwind",
  "Redux",
  "Firebase",
  "Supabase"
];
var norm = (s) => s.toLowerCase().replace(/\.js\b/g, "").trim();
var esc = (s) => s.replace(/[.+#]/g, "\\$&");
function findUnknownSkills(text, allowedSkills) {
  const have = new Set(allowedSkills.map(norm));
  return TECH_VOCAB.filter((v) => new RegExp(`(^|[^\\w])${esc(v)}($|[^\\w])`, "i").test(text) && !have.has(norm(v)));
}
function isDraftSafe(text, allowedSkills) {
  if (!text.trim()) return false;
  if (FORBIDDEN_DEGREE.test(text)) return false;
  return findUnknownSkills(text, allowedSkills).length === 0;
}
var BAD_EMAIL = /no-?reply|donotreply|example\.|@(linkedin|indeed|glassdoor|sentry|google)\.|(\.png|\.jpg|\.jpeg|\.gif|\.svg)$/i;
function extractEmails(rawText) {
  const deobfuscated = rawText.replace(/\s*\[\s*at\s*\]\s*|\s*\(\s*at\s*\)\s*/gi, "@").replace(/\s*\[\s*dot\s*\]\s*|\s*\(\s*dot\s*\)\s*/gi, ".");
  const matches = deobfuscated.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const m of matches) {
    const clean = m.toLowerCase().replace(/\.+$/, "");
    if (BAD_EMAIL.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}
var PUBLIC_DOMAINS = /* @__PURE__ */ new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "yahoo.com",
  "icloud.com",
  "proton.me",
  "protonmail.com",
  "zoho.com"
]);
function corporateDomainOf(email) {
  const parts = String(email || "").trim().toLowerCase().split("@");
  if (parts.length !== 2 || !parts[1] || PUBLIC_DOMAINS.has(parts[1])) return null;
  return parts[1];
}

// src/ai/filter.ts
function hashPost(post) {
  const raw = `${post.urn || post.postUrl}|${post.text.slice(0, 300)}`;
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `p_${(h >>> 0).toString(36)}`;
}
var HIRING_INTENT = /\b(hiring|looking\s+for|opening|openings|vacancy|vacancies|apply|send\s+(?:your\s+)?(?:cv|resume)|share\s+(?:your\s+)?(?:cv|resume)|email\s+(?:your\s+)?(?:cv|resume)|join\s+our\s+team|we\s+are\s+seeking|immediate\s+joiner|walk-?in)\b/i;
function extractMinExperienceYears(text) {
  const matches = [...text.toLowerCase().matchAll(/(\d+(?:\.\d+)?)\s*\+?\s*(?:-\s*\d+(?:\.\d+)?\s*)?years?/g)].map((m) => Number.parseFloat(m[1])).filter((n) => !Number.isNaN(n) && n <= 20);
  if (!matches.length) return null;
  return Math.min(...matches);
}
function passesPreFilter(post, settings) {
  const full = `${post.authorHeadline}
${post.text}`;
  const emails = extractEmails(full);
  const hasApply = post.applyLinks.length > 0;
  if (settings.emailRequired && emails.length === 0) return false;
  const lower = full.toLowerCase();
  if (settings.excludeKeywords.some((k) => k && new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(lower))) {
    return false;
  }
  if (settings.geminiApiKey.trim()) {
    return post.text.trim().length >= 40;
  }
  if (!HIRING_INTENT.test(full) && emails.length === 0 && !hasApply) return false;
  const minYrs = extractMinExperienceYears(full);
  if (minYrs !== null && minYrs > settings.maxExperienceYears) return false;
  const hasInclude = settings.includeKeywords.length === 0 || settings.includeKeywords.some((k) => k && lower.includes(k.toLowerCase()));
  if (!hasInclude && emails.length === 0) return false;
  return true;
}
function heuristicAnalyzePost(post, settings) {
  const full = `${post.authorHeadline}
${post.text}`;
  const emails = extractEmails(full);
  const email = emails[0] || "";
  const applyLink = post.applyLinks[0] || "";
  if (settings.emailRequired && !email) return null;
  if (!email && !applyLink) return null;
  const lower = full.toLowerCase();
  const matchedSkills = settings.profile.skills.filter((sk) => {
    const clean = sk.toLowerCase().replace(/\.js\b/g, "").trim();
    return new RegExp(`(^|[^\\w])${clean.replace(/[.+#]/g, "\\$&")}(?:\\.js)?($|[^\\w])`, "i").test(full);
  });
  const roleMatch = settings.includeKeywords.length === 0 || settings.includeKeywords.some((k) => lower.includes(k.toLowerCase()));
  const locMatch = settings.targetLocations.length === 0 || settings.targetLocations.some((loc) => lower.includes(loc.toLowerCase()));
  let score = Math.min(matchedSkills.length, 6) * 10 + (roleMatch ? 25 : 0) + (email ? 40 : 0) + (applyLink ? 25 : 0);
  if (!locMatch) score -= 15;
  score = Math.max(0, Math.min(100, score));
  if (score < settings.minScore) return null;
  const company = post.companyHint || (email ? email.split("@")[1]?.split(".")[0] || "Hiring Team" : "Hiring Team");
  const roleTitle = matchedSkills.length ? `${matchedSkills.slice(0, 2).join(" / ")} Developer` : settings.profile.title;
  const category = /referral|referring/i.test(lower) ? "REFERRAL_OPEN" : /agency|staffing|consultancy/i.test(lower) ? "AGENCY_RECRUITER" : "DIRECT_HIRING";
  const skList = (matchedSkills.length ? matchedSkills : settings.profile.skills).slice(0, 5).join(", ");
  const aiEmailSubject = `Application for ${roleTitle} - ${settings.profile.name}`;
  const aiEmailBody = `Dear Hiring Team at ${company},

I noticed your LinkedIn post regarding the ${roleTitle} opening and would love to apply. With ${settings.profile.experienceYears} years of experience (${settings.profile.education}) and hands-on expertise in ${skList}, I recently built ${settings.profile.topProject}.

GitHub: ${settings.profile.github}
LinkedIn: ${settings.profile.linkedin}

Best regards,
${settings.profile.name}`;
  const aiDmPitch = `Hi ${post.authorName || "there"}, I saw your post for ${roleTitle} at ${company}. I have ${settings.profile.experienceYears} yrs experience with ${skList} and would love to share my resume!`;
  return {
    id: `${hashPost(post)}_${Date.now()}`,
    postHash: hashPost(post),
    email,
    postUrl: post.postUrl,
    applyLink,
    company,
    roleTitle,
    location: settings.targetLocations.find((l) => lower.includes(l.toLowerCase())) || "Remote / India",
    workMode: /remote/i.test(lower) ? "Remote" : /hybrid/i.test(lower) ? "Hybrid" : "Onsite",
    experienceRequired: `${extractMinExperienceYears(full) ?? 0}+ yrs`,
    matchedSkills,
    aiFitScore: score,
    aiCategory: category,
    aiReason: `Matched ${matchedSkills.length} profile skills (${skList})`,
    aiEmailSubject,
    aiEmailBody,
    aiDmPitch,
    snippet: post.text.slice(0, 280),
    authorName: post.authorName,
    capturedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}

// src/ai/gemini.ts
var MODELS = ["gemini-2.0-flash", "gemini-2.0-flash-lite", "gemini-1.5-flash", "gemini-2.5-flash"];
async function callGeminiJson(apiKey, prompt) {
  let lastError = "";
  for (const model of MODELS) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(25e3),
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.15,
              responseMimeType: "application/json"
            }
          })
        }
      );
      if (!res.ok) {
        lastError = `${model} HTTP ${res.status}`;
        continue;
      }
      const json = await res.json();
      const raw = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!raw) {
        lastError = `${model} empty response`;
        continue;
      }
      const cleaned = raw.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/i, "").trim();
      const parsed = JSON.parse(cleaned);
      if (Array.isArray(parsed)) return { results: parsed, error: "" };
    } catch (e) {
      lastError = e.message;
      continue;
    }
  }
  return { results: null, error: lastError || "Gemini request failed" };
}
async function testGeminiKey(apiKey) {
  const key = apiKey.trim();
  if (!key) return { ok: false, error: "Missing Gemini API key" };
  const { results, error } = await callGeminiJson(
    key,
    'Return STRICT JSON array: [{"index": 0, "isHiring": false}]'
  );
  return results ? { ok: true } : { ok: false, error };
}
async function analyzePostsWithAI(posts, settings) {
  if (!posts.length) return { leads: [], usedAI: false, error: "" };
  const apiKey = settings.geminiApiKey.trim();
  if (!apiKey) {
    return {
      leads: posts.map((p) => heuristicAnalyzePost(p, settings)).filter((x) => Boolean(x)),
      usedAI: false,
      error: ""
    };
  }
  const postsBlock = posts.map(
    (p, idx) => `[${idx}] Author: ${p.authorName} (${p.authorHeadline}) | CompanyHint: ${p.companyHint}
Links: ${p.applyLinks.join(", ") || "None"}
Text: ${p.text.slice(0, 1200)}`
  ).join("\n\n---\n\n");
  const prompt = `You are an expert recruiting AI assistant. Analyze these LinkedIn posts and extract ALL genuine hiring/job posts from ANY field or industry (IT, Software, Marketing, Sales, HR, Finance, Design, Operations, Management, Healthcare, Education, Internships, Freshers, etc.).
Candidate Profile (for fitScore & outreach):
- Name: ${settings.profile.name}
- Title: ${settings.profile.title} (${settings.profile.experienceYears} yrs exp)
- Education: ${settings.profile.education} (NEVER mention MCA or Master's degree)
- Verified Skills ONLY: ${settings.profile.skills.join(", ")}
- Top Project: ${settings.profile.topProject}
- Role Filter Prompt: ${settings.aiFilterPrompt}

Return a STRICT JSON array with one object per post index:
[
  {
    "index": 0,
    "isHiring": true,
    "category": "DIRECT_HIRING|REFERRAL_OPEN|AGENCY_RECRUITER|NOT_HIRING",
    "email": "extracted or de-obfuscated HR email, or empty string",
    "applyLink": "best external apply link, or empty string",
    "company": "company name",
    "roleTitle": "job title",
    "location": "city or Remote",
    "workMode": "Remote|Hybrid|Onsite",
    "experienceRequired": "e.g. 1-2 yrs",
    "matchedSkills": ["only skills from Verified Skills"],
    "fitScore": 0-100,
    "reason": "1-sentence explanation",
    "emailSubject": "tailored subject",
    "emailBody": "concise tailored email using ONLY Verified Skills and ${settings.profile.education}",
    "dmPitch": "2-sentence LinkedIn DM/comment pitch"
  }
]

Posts:
${postsBlock}`;
  const { results: aiResults, error } = await callGeminiJson(apiKey, prompt);
  if (!aiResults) {
    return {
      leads: posts.map((p) => heuristicAnalyzePost(p, settings)).filter((x) => Boolean(x)),
      usedAI: false,
      error
    };
  }
  const out = [];
  for (const r of aiResults) {
    const post = posts[r.index];
    if (!post || !r.isHiring || r.category === "NOT_HIRING") continue;
    const regexEmails = extractEmails(post.text);
    const email = r.email && extractEmails(r.email)[0] || regexEmails[0] || "";
    const applyLink = r.applyLink || post.applyLinks[0] || "";
    if (settings.emailRequired && !email) continue;
    const fitScore = Math.max(0, Math.min(100, Math.round(Number(r.fitScore || 0))));
    if (fitScore < settings.minScore) continue;
    const fallback = heuristicAnalyzePost(post, settings);
    const subject = r.emailSubject?.trim() || fallback?.aiEmailSubject || `Application for ${r.roleTitle || settings.profile.title}`;
    const body = r.emailBody && isDraftSafe(r.emailBody, settings.profile.skills) ? r.emailBody.trim() : fallback?.aiEmailBody || "";
    const dmPitch = r.dmPitch && isDraftSafe(r.dmPitch, settings.profile.skills) ? r.dmPitch.trim() : fallback?.aiDmPitch || "";
    out.push({
      id: `${hashPost(post)}_${Date.now()}`,
      postHash: hashPost(post),
      email,
      postUrl: post.postUrl,
      applyLink,
      company: (r.company || post.companyHint || "Hiring Team").trim(),
      roleTitle: (r.roleTitle || settings.profile.title).trim(),
      location: (r.location || "Remote / India").trim(),
      workMode: (r.workMode || "Remote").trim(),
      experienceRequired: (r.experienceRequired || "0-2 yrs").trim(),
      matchedSkills: Array.isArray(r.matchedSkills) ? r.matchedSkills : [],
      aiFitScore: fitScore,
      aiCategory: r.category || "DIRECT_HIRING",
      aiReason: (r.reason || "Matched role filter").trim(),
      aiEmailSubject: subject,
      aiEmailBody: body,
      aiDmPitch: dmPitch,
      snippet: post.text.slice(0, 280),
      authorName: post.authorName,
      capturedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
  }
  return { leads: out, usedAI: true, error: "" };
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
async function getLeads() {
  const res = await chrome.storage.local.get(KEYS.leads);
  return Array.isArray(res[KEYS.leads]) ? res[KEYS.leads] : [];
}
async function saveLeads(leads) {
  await chrome.storage.local.set({ [KEYS.leads]: leads.slice(0, 2e3) });
}
async function getPostCache() {
  const res = await chrome.storage.local.get(KEYS.postCache);
  return res[KEYS.postCache] || {};
}
async function markPostsCached(hashes) {
  if (!hashes.length) return;
  const cache = await getPostCache();
  for (const h of hashes) cache[h] = true;
  const keys = Object.keys(cache);
  if (keys.length > 1500) {
    for (const k of keys.slice(0, keys.length - 1500)) delete cache[k];
  }
  await chrome.storage.local.set({ [KEYS.postCache]: cache });
}
async function setAiTelemetry(t) {
  await chrome.storage.local.set({ [KEYS.telemetry]: t });
}

// src/background/service-worker.ts
async function updateBadge(count) {
  await chrome.action.setBadgeBackgroundColor({ color: "#059669" });
  await chrome.action.setBadgeText({ text: count > 0 ? String(count) : "" });
}
chrome.runtime.onStartup.addListener(() => {
  void getLeads().then((leads) => updateBadge(leads.length));
});
async function syncLeadsToAgent(leadsToSync) {
  const settings = await getSettings();
  if (!settings.agentUrl || !settings.agentAdminToken) {
    return { ok: false, synced: 0, error: "Set AI Job Agent URL & ADMIN_TOKEN in Settings first." };
  }
  const all = await getLeads();
  const target = (leadsToSync || all).filter((l) => l.email && !l.syncedAt);
  if (!target.length) return { ok: true, synced: 0 };
  const lines = target.map((l) => `${l.email}, ${l.company}, ${l.roleTitle}`).join("\n");
  try {
    const res = await fetch(`${settings.agentUrl.replace(/\/$/, "")}/api/recipients`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${settings.agentAdminToken}`
      },
      body: JSON.stringify({ text: lines })
    });
    if (!res.ok) return { ok: false, synced: 0, error: `HTTP ${res.status}` };
    const syncedIds = new Set(target.map((x) => x.id));
    const now = (/* @__PURE__ */ new Date()).toISOString();
    await saveLeads(all.map((x) => syncedIds.has(x.id) ? { ...x, syncedAt: now } : x));
    return { ok: true, synced: target.length };
  } catch (e) {
    return { ok: false, synced: 0, error: e.message };
  }
}
async function handleBatch(posts) {
  const settings = await getSettings();
  if (!settings.enabled || !posts.length) return;
  const cache = await getPostCache();
  const unseen = posts.filter((p) => !cache[hashPost(p)]);
  if (!unseen.length) return;
  const candidates = unseen.filter((p) => passesPreFilter(p, settings));
  if (!candidates.length) {
    await markPostsCached(unseen.map(hashPost));
    return;
  }
  const { leads: analyzed, usedAI, error } = await analyzePostsWithAI(candidates, settings);
  await setAiTelemetry({
    status: error ? "error" : usedAI ? "ok" : "heuristic",
    lastError: error,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  });
  if (usedAI || !settings.geminiApiKey.trim()) {
    await markPostsCached(unseen.map(hashPost));
  }
  if (!analyzed.length) return;
  const existing = await getLeads();
  const seenEmails = new Set(existing.map((l) => l.email).filter(Boolean));
  const seenUrls = new Set(existing.map((l) => l.postUrl).filter(Boolean));
  const recentDomains = new Set(
    existing.filter((l) => Date.now() - Date.parse(l.capturedAt) <= settings.domainCooldownDays * 864e5).map((l) => corporateDomainOf(l.email)).filter((d) => Boolean(d))
  );
  const added = [];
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
  const tabs = await chrome.tabs.query({ url: "https://www.linkedin.com/*" });
  for (const t of tabs) {
    if (t.id) {
      void chrome.tabs.sendMessage(t.id, {
        type: "LEADS_UPDATED",
        total: merged.length,
        newCount: added.length,
        lastLead: added[0]
      }).catch(() => {
      });
    }
  }
}
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === "PROCESS_POST_BATCH") {
    void handleBatch(msg.posts).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === "GET_STATE") {
    void Promise.all([getLeads(), getSettings()]).then(([leads, settings]) => {
      void updateBadge(leads.length);
      sendResponse({ leads, settings });
    });
    return true;
  }
  if (msg.type === "CLEAR_LEADS") {
    void saveLeads([]).then(() => updateBadge(0)).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === "DELETE_LEAD") {
    void getLeads().then((leads) => leads.filter((l) => l.id !== msg.id)).then(async (next) => {
      await saveLeads(next);
      await updateBadge(next.length);
      sendResponse({ ok: true, total: next.length });
    });
    return true;
  }
  if (msg.type === "SYNC_TO_AGENT") {
    void syncLeadsToAgent().then((res) => sendResponse(res));
    return true;
  }
  if (msg.type === "TEST_GEMINI") {
    void getSettings().then((s) => testGeminiKey(msg.apiKey ?? s.geminiApiKey)).then((res) => sendResponse(res));
    return true;
  }
  return false;
});
