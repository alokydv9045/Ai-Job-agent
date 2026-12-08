import { extractEmails, isDraftSafe } from '../shared/guardrails';
import type { AiHiringCategory, AiScrapedLead, ExtensionSettings, RawPostPayload } from '../shared/types';
import { hashPost, heuristicAnalyzePost } from './filter';

interface GeminiPostResult {
  index: number;
  isHiring: boolean;
  category?: AiHiringCategory;
  email?: string;
  applyLink?: string;
  company?: string;
  roleTitle?: string;
  location?: string;
  workMode?: string;
  experienceRequired?: string;
  matchedSkills?: string[];
  fitScore?: number;
  reason?: string;
  emailSubject?: string;
  emailBody?: string;
  dmPitch?: string;
}

const MODELS = ['gemini-2.0-flash', 'gemini-2.0-flash-lite', 'gemini-1.5-flash', 'gemini-2.5-flash'];

async function callGeminiJson(apiKey: string, prompt: string): Promise<{ results: GeminiPostResult[] | null; error: string }> {
  let lastError = '';
  for (const model of MODELS) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(25000),
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.15,
              responseMimeType: 'application/json'
            }
          })
        }
      );
      if (!res.ok) {
        lastError = `${model} HTTP ${res.status}`;
        continue;
      }
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const raw = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!raw) {
        lastError = `${model} empty response`;
        continue;
      }
      const cleaned = raw.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();
      const parsed = JSON.parse(cleaned) as GeminiPostResult[];
      if (Array.isArray(parsed)) return { results: parsed, error: '' };
    } catch (e) {
      lastError = (e as Error).message;
      continue;
    }
  }
  return { results: null, error: lastError || 'Gemini request failed' };
}

export async function testGeminiKey(apiKey: string): Promise<{ ok: boolean; error?: string }> {
  const key = apiKey.trim();
  if (!key) return { ok: false, error: 'Missing Gemini API key' };
  const { results, error } = await callGeminiJson(
    key,
    'Return STRICT JSON array: [{"index": 0, "isHiring": false}]'
  );
  return results ? { ok: true } : { ok: false, error };
}

export async function analyzePostsWithAI(
  posts: RawPostPayload[],
  settings: ExtensionSettings
): Promise<{ leads: AiScrapedLead[]; usedAI: boolean; error: string }> {
  if (!posts.length) return { leads: [], usedAI: false, error: '' };
  const apiKey = settings.geminiApiKey.trim();

  if (!apiKey) {
    return {
      leads: posts.map(p => heuristicAnalyzePost(p, settings)).filter((x): x is AiScrapedLead => Boolean(x)),
      usedAI: false,
      error: ''
    };
  }

  const postsBlock = posts
    .map(
      (p, idx) =>
        `[${idx}] Author: ${p.authorName} (${p.authorHeadline}) | CompanyHint: ${p.companyHint}\nLinks: ${p.applyLinks.join(', ') || 'None'}\nText: ${p.text.slice(0, 1200)}`
    )
    .join('\n\n---\n\n');

  const prompt = `You are an expert recruiting AI assistant. Analyze these LinkedIn posts and extract ALL genuine hiring/job posts from ANY field or industry (IT, Software, Marketing, Sales, HR, Finance, Design, Operations, Management, Healthcare, Education, Internships, Freshers, etc.).
Candidate Profile (for fitScore & outreach):
- Name: ${settings.profile.name}
- Title: ${settings.profile.title} (${settings.profile.experienceYears} yrs exp)
- Education: ${settings.profile.education} (NEVER mention MCA or Master's degree)
- Verified Skills ONLY: ${settings.profile.skills.join(', ')}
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
      leads: posts.map(p => heuristicAnalyzePost(p, settings)).filter((x): x is AiScrapedLead => Boolean(x)),
      usedAI: false,
      error
    };
  }

  const out: AiScrapedLead[] = [];
  for (const r of aiResults) {
    const post = posts[r.index];
    if (!post || !r.isHiring || r.category === 'NOT_HIRING') continue;

    const regexEmails = extractEmails(post.text);
    const email = (r.email && extractEmails(r.email)[0]) || regexEmails[0] || '';
    const applyLink = r.applyLink || post.applyLinks[0] || '';
    if (settings.emailRequired && !email) continue;

    const fitScore = Math.max(0, Math.min(100, Math.round(Number(r.fitScore || 0))));
    if (fitScore < settings.minScore) continue;

    const fallback = heuristicAnalyzePost(post, settings);
    const subject = r.emailSubject?.trim() || fallback?.aiEmailSubject || `Application for ${r.roleTitle || settings.profile.title}`;
    const body =
      r.emailBody && isDraftSafe(r.emailBody, settings.profile.skills)
        ? r.emailBody.trim()
        : fallback?.aiEmailBody || '';
    const dmPitch =
      r.dmPitch && isDraftSafe(r.dmPitch, settings.profile.skills)
        ? r.dmPitch.trim()
        : fallback?.aiDmPitch || '';

    out.push({
      id: `${hashPost(post)}_${Date.now()}`,
      postHash: hashPost(post),
      email,
      postUrl: post.postUrl,
      applyLink,
      company: (r.company || post.companyHint || 'Hiring Team').trim(),
      roleTitle: (r.roleTitle || settings.profile.title).trim(),
      location: (r.location || 'Remote / India').trim(),
      workMode: (r.workMode || 'Remote').trim(),
      experienceRequired: (r.experienceRequired || '0-2 yrs').trim(),
      matchedSkills: Array.isArray(r.matchedSkills) ? r.matchedSkills : [],
      aiFitScore: fitScore,
      aiCategory: r.category || 'DIRECT_HIRING',
      aiReason: (r.reason || 'Matched role filter').trim(),
      aiEmailSubject: subject,
      aiEmailBody: body,
      aiDmPitch: dmPitch,
      snippet: post.text.slice(0, 280),
      authorName: post.authorName,
      capturedAt: new Date().toISOString()
    });
  }
  return { leads: out, usedAI: true, error: '' };
}
