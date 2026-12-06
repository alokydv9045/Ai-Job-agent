import {
  profile,
  templateSummary,
  type CertificationItem,
  type EducationItem,
  type ExperienceItem,
  type ProjectItem
} from './profile';
import { unknownSkills } from './guard';

import { log } from '../lib/db';

const FORBIDDEN_AI = /\bM\.?\s?C\.?\s?A\b|\bmaster(?:'s|\s+of\s+computer|\s+degree)\b/i;
const DEFAULT_GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];

async function callGemini(prompt: string, { temperature = 0.3, jsonMode = false } = {}): Promise<string | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const models = process.env.GEMINI_MODEL
    ? [process.env.GEMINI_MODEL, ...DEFAULT_GEMINI_MODELS.filter(m => m !== process.env.GEMINI_MODEL)]
    : DEFAULT_GEMINI_MODELS;

  for (const model of models) {
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(25000),
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature,
              ...(jsonMode ? { responseMimeType: 'application/json' } : {})
            }
          })
        }
      );
      if (r.status === 404) continue;
      if (!r.ok) {
        const errBody = await r.text().catch(() => '');
        log('gemini_err', `${model} HTTP ${r.status}: ${errBody.slice(0, 200)}`);
        continue;
      }
      const data = (await r.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    } catch (e) {
      log('gemini_err', `${model}: ${(e as Error).message}`);
      continue;
    }
  }
  return null;
}

function parseJsonBlock<T>(raw: string | null): T | null {
  if (!raw) return null;
  const cleaned = raw.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    return null;
  }
}

export async function summaryFor(roleKey: string, jd = ''): Promise<string> {
  const base = templateSummary(roleKey);
  if (!process.env.GEMINI_API_KEY || !jd) return base;
  const prompt = `Rewrite this resume summary in 2 sentences (max 55 words), tailored to the job description. Use ONLY facts and skills present in the summary and skills list. Keep the exact phrase "${profile.education}". Return only the text.\nSummary: ${base}\nSkills: ${Object.keys(profile.skills).join(', ')}\nJob description: ${jd.slice(0, 3000)}`;
  const t = await callGemini(prompt, { temperature: 0.3 });
  if (!t || FORBIDDEN_AI.test(t) || unknownSkills(t).length || !t.includes(profile.education)) {
    return base;
  }
  return t;
}

export function composeTemplateEmail(rec: { company?: string; role: string }, roleKey: string, summary: string) {
  const sk = (profile.roles[roleKey]?.order || []).slice(0, 5).join(', ');
  const topProject = profile.projects?.[0];
  const projectLine = topProject ? `\n\nRecently, I built ${topProject.name} — ${topProject.desc}` : '';
  return {
    subject: `Application for ${rec.role} - ${profile.name}`,
    body: `Dear Hiring Team${rec.company ? ' at ' + rec.company : ''},\n\nI hope you are doing well.\n\nI am writing to express my interest in the ${rec.role} opportunity${rec.company ? ' at ' + rec.company : ''}.\n\n${summary}${projectLine}\n\nMy relevant skills include ${sk}.\n\nPlease find my resume attached for your consideration. I would appreciate the opportunity to discuss how my skills could contribute to your team.\n\nBest regards,\n${profile.name}\n${profile.title}\nGitHub: ${profile.github}\nLinkedIn: ${profile.linkedin}\n\n(If you prefer not to receive further emails from me, just reply and I will not contact you again.)`
  };
}

export async function generateEmailWithAI({
  rec,
  roleKey,
  summary
}: {
  rec: { company?: string; role: string; jd?: string };
  roleKey: string;
  summary: string;
}): Promise<{ subject: string; body: string; aiGenerated: boolean }> {
  const fallback = composeTemplateEmail(rec, roleKey, summary);
  if (!process.env.GEMINI_API_KEY) {
    return { ...fallback, aiGenerated: false };
  }

  const allowedSkills = Object.keys(profile.skills || {});
  const projectsText = (profile.projects || [])
    .slice(0, 3)
    .map(p => `- ${p.name}: ${p.desc}`)
    .join('\n');
  const achievementsText = (profile.achievements || []).slice(0, 3).map(a => `- ${a}`).join('\n');

  const prompt = `Write a concise, professional job-application email tailored to this role.
Return STRICT JSON: {"subject": "...", "body": "..."}.
Rules:
1. Use ONLY these verified skills (never mention any other framework/language/tool): ${allowedSkills.join(', ')}.
2. Education is "${profile.education}" (${profile.experienceYears} years experience). NEVER mention MCA or Master's degree.
3. Body must be at least 220 characters and include GitHub (${profile.github}), LinkedIn (${profile.linkedin}), and an opt-out note at the bottom.
4. Highlight 1 relevant project or achievement from the facts below if present.
5. Sign off as ${profile.name} (${profile.title}).
Target role: ${rec.role}
Company: ${rec.company || 'Hiring Team'}
Summary: ${summary}
Projects:\n${projectsText || 'None'}
Achievements:\n${achievementsText || 'None'}
Job description: ${(rec.jd || '').slice(0, 2500)}`;

  const raw = await callGemini(prompt, { temperature: 0.4, jsonMode: true });
  const parsed = parseJsonBlock<{ subject?: string; body?: string }>(raw);
  const subject = parsed?.subject?.trim();
  const body = parsed?.body?.trim();

  if (
    !subject ||
    !body ||
    subject.length < 5 ||
    body.length < 200 ||
    FORBIDDEN_AI.test(`${subject}\n${body}`) ||
    unknownSkills(`${subject}\n${body}`).length > 0
  ) {
    return { ...fallback, aiGenerated: false };
  }

  return { subject, body, aiGenerated: true };
}

const KNOWN_SKILLS_CAT: Record<string, string> = {
  'React.js': 'frontend',
  'Next.js': 'frontend',
  JavaScript: 'frontend',
  TypeScript: 'frontend',
  Tailwind: 'frontend',
  Redux: 'frontend',
  'Node.js': 'backend',
  NestJS: 'backend',
  'Express.js': 'backend',
  'REST APIs': 'backend',
  GraphQL: 'backend',
  Python: 'backend',
  PostgreSQL: 'db',
  MongoDB: 'db',
  MySQL: 'db',
  Prisma: 'db',
  Redis: 'db',
  Docker: 'tools',
  Git: 'tools',
  AWS: 'tools'
};

export interface ExtractedProfile {
  name?: string;
  title?: string;
  email?: string;
  phone?: string;
  location?: string;
  github?: string;
  linkedin?: string;
  portfolio?: string;
  education?: string;
  experienceYears?: string;
  skills?: Record<string, string>;
  experience?: ExperienceItem[];
  projects?: ProjectItem[];
  achievements?: string[];
  certifications?: CertificationItem[];
  educationDetails?: EducationItem[];
  languages?: string[];
  usedAI: boolean;
}

function extractSectionBullets(text: string, headingPattern: RegExp): string[] {
  const lines = text.split(/\r?\n/).map(l => l.trim());
  const start = lines.findIndex(l => headingPattern.test(l));
  if (start === -1) return [];
  const items: string[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    if (
      /^(professional\s+)?summary|technical\s+skills|skills|work\s+experience|experience|projects|education|achievements|awards|certifications|languages\b/i.test(
        line
      ) &&
      line.length < 40
    ) {
      break;
    }
    items.push(line.replace(/^[•●▪➢◦\-*]\s*/, ''));
  }
  return items;
}

function heuristicExtract(text: string): ExtractedProfile {
  const email = text.match(/[\w.+-]+@[\w-]+\.[\w.-]{2,}/)?.[0];
  const phone = text.match(/(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{3,5}\)?[\s-]?)?\d{3,5}[\s-]?\d{4}/)?.[0]?.trim();
  const github = text.match(/https?:\/\/(?:www\.)?github\.com\/[A-Za-z0-9_.-]+/i)?.[0];
  const linkedin = text.match(/https?:\/\/(?:[a-z]+\.)?linkedin\.com\/in\/[A-Za-z0-9_.-]+\/?/i)?.[0];

  const skills: Record<string, string> = {};
  for (const [skill, cat] of Object.entries(KNOWN_SKILLS_CAT)) {
    const clean = skill.replace(/\.js$/i, '').replace(/[.+#]/g, '\\$&');
    if (new RegExp(`(^|[^\\w])${clean}(?:\\.js)?($|[^\\w])`, 'i').test(text)) {
      skills[skill] = cat;
    }
  }

  const lines = text
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);
  const firstLine = lines[0];
  const name =
    firstLine && firstLine.length <= 50 && /^[A-Za-z][A-Za-z .'-]+$/.test(firstLine) ? firstLine : undefined;

  const achievements = extractSectionBullets(text, /^(achievements|awards|honors|accomplishments)\b/i);
  const certLines = extractSectionBullets(text, /^(certifications|certificates|licenses)\b/i);
  const certifications: CertificationItem[] = certLines.map(line => {
    const [n, issuer] = line.split(/\s+[—–-]\s+|\s+by\s+/i);
    return { name: (n || line).trim(), issuer: (issuer || 'Verified').trim(), year: '' };
  });

  const projLines = extractSectionBullets(text, /^projects\b/i);
  const projects: ProjectItem[] = [];
  for (const line of projLines) {
    const sep = line.match(/^([^:–—-]{2,60})\s*[:–—-]\s*(.+)$/);
    if (sep) {
      projects.push({ name: sep[1].trim(), desc: sep[2].trim(), tech: [], highlights: [] });
    }
  }

  return {
    name,
    email,
    phone,
    github,
    linkedin,
    skills: Object.keys(skills).length ? skills : undefined,
    achievements: achievements.length ? achievements : undefined,
    certifications: certifications.length ? certifications : undefined,
    projects: projects.length ? projects : undefined,
    usedAI: false
  };
}

export async function extractProfileFromText(rawText: string): Promise<ExtractedProfile> {
  const base = heuristicExtract(rawText);
  if (!process.env.GEMINI_API_KEY) return base;

  const prompt = `Extract ALL resume details deeply from the resume text below.
Return STRICT JSON with every field found:
{
  "name": string,
  "title": string,
  "email": string,
  "phone": string,
  "location": string,
  "github": string,
  "linkedin": string,
  "portfolio": string,
  "education": string,
  "experienceYears": string,
  "skills": { "<SkillName>": "frontend" | "backend" | "db" | "tools" },
  "experience": [{ "role": string, "company": string, "period": string, "points": string[] }],
  "projects": [{ "name": string, "desc": string, "tech": string[], "link": string, "highlights": string[] }],
  "achievements": string[],
  "certifications": [{ "name": string, "issuer": string, "year": string }],
  "educationDetails": [{ "degree": string, "institution": string, "period": string, "score": string }],
  "languages": string[]
}
Resume text:
${rawText.slice(0, 10000)}`;

  const aiRaw = await callGemini(prompt, { temperature: 0.1, jsonMode: true });
  const parsed = parseJsonBlock<Partial<ExtractedProfile>>(aiRaw);
  if (!parsed) return base;

  return {
    name: parsed.name || base.name,
    title: parsed.title || base.title,
    email: parsed.email || base.email,
    phone: parsed.phone || base.phone,
    location: parsed.location || base.location,
    github: parsed.github || base.github,
    linkedin: parsed.linkedin || base.linkedin,
    portfolio: parsed.portfolio || base.portfolio,
    education: parsed.education || base.education,
    experienceYears: parsed.experienceYears || base.experienceYears,
    skills: parsed.skills && Object.keys(parsed.skills).length ? parsed.skills : base.skills,
    experience: Array.isArray(parsed.experience) && parsed.experience.length ? parsed.experience : undefined,
    projects: Array.isArray(parsed.projects) && parsed.projects.length ? parsed.projects : base.projects,
    achievements:
      Array.isArray(parsed.achievements) && parsed.achievements.length ? parsed.achievements : base.achievements,
    certifications:
      Array.isArray(parsed.certifications) && parsed.certifications.length
        ? parsed.certifications
        : base.certifications,
    educationDetails:
      Array.isArray(parsed.educationDetails) && parsed.educationDetails.length
        ? parsed.educationDetails
        : undefined,
    languages: Array.isArray(parsed.languages) && parsed.languages.length ? parsed.languages : undefined,
    usedAI: true
  };
}

export interface ExtractedJobLead {
  email: string;
  company: string;
  role: string;
  jd: string;
  usedAI: boolean;
}

const BAD_LEAD_MAIL = /no-?reply|donotreply|example\.|@(linkedin|indeed|glassdoor|sentry|google)\./i;

function heuristicExtractLeads(rawText: string): ExtractedJobLead[] {
  const emails = [...new Set(rawText.match(/[\w.+-]+@[\w-]+\.[\w.-]{2,}/g) || [])].filter(
    e => !BAD_LEAD_MAIL.test(e)
  );
  if (!emails.length) return [];

  const roleMatch = rawText.match(
    /(?:hiring|looking\s+for|role|position|opening\s+for|title)\s*[:\-]?\s*([A-Za-z0-9 .+#/-]{3,60})/i
  );
  const compMatch = rawText.match(/(?:company|at|organization|org)\s*[:\-]?\s*([A-Za-z0-9 &.,'-]{2,50})/i);
  const role = roleMatch?.[1]?.split(/\r?\n/)[0]?.trim() || 'Full Stack Developer';
  const company = compMatch?.[1]?.split(/\r?\n/)[0]?.trim() || '';

  return emails.map(email => ({
    email: email.toLowerCase(),
    company,
    role,
    jd: rawText.slice(0, 3000),
    usedAI: false
  }));
}

export async function extractJobLeadsFromContent(rawText: string): Promise<ExtractedJobLead[]> {
  const fallback = heuristicExtractLeads(rawText);
  if (!process.env.GEMINI_API_KEY) return fallback;

  const prompt = `Extract all job application leads from the unstructured text below (could be a WhatsApp message, LinkedIn post, email, or notes).
Return STRICT JSON array of objects:
[
  {
    "email": "recruiter@company.com",
    "company": "Company Name (or empty string if unknown)",
    "role": "Job Role Title (default Full Stack Developer if unclear)",
    "jd": "Clean summary of the job requirements, tech stack, and context from the text"
  }
]
Rules:
- Only include valid recruiter/HR/company contact emails (skip noreply/example emails).
- If multiple emails appear for different roles/companies, return multiple objects.
Text:
${rawText.slice(0, 8000)}`;

  const aiRaw = await callGemini(prompt, { temperature: 0.1, jsonMode: true });
  const parsed = parseJsonBlock<Array<{ email?: string; company?: string; role?: string; jd?: string }>>(aiRaw);
  if (!Array.isArray(parsed) || !parsed.length) return fallback;

  const valid: ExtractedJobLead[] = [];
  const seen = new Set<string>();
  for (const item of parsed) {
    const email = String(item.email || '').trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || BAD_LEAD_MAIL.test(email) || seen.has(email)) {
      continue;
    }
    seen.add(email);
    valid.push({
      email,
      company: String(item.company || '').trim().slice(0, 120),
      role: String(item.role || 'Full Stack Developer').trim().slice(0, 120),
      jd: String(item.jd || rawText).trim().slice(0, 3000),
      usedAI: true
    });
  }
  return valid.length ? valid : fallback;
}

export type ReplyCategory = 'INTERVIEW' | 'ASSESSMENT' | 'INFO_REQUESTED' | 'REJECTED' | 'OPT_OUT';

export interface ReplyClassification {
  category: ReplyCategory;
  summary: string;
  usedAI: boolean;
}

const VALID_REPLY_CATEGORIES: ReplyCategory[] = [
  'INTERVIEW',
  'ASSESSMENT',
  'INFO_REQUESTED',
  'REJECTED',
  'OPT_OUT'
];

export function heuristicClassifyReply(text: string): ReplyCategory {
  const t = text.toLowerCase();
  if (/unsubscribe|stop emailing|opt.?out|remove me|do not contact|never contact/i.test(t)) return 'OPT_OUT';
  if (/interview|schedule a call|availability|calendly|google meet|zoom call|speak with you|shortlist|chat about the role/i.test(t)) {
    return 'INTERVIEW';
  }
  if (/assessment|coding test|hackerrank|codility|take.?home|assignment|technical test/i.test(t)) {
    return 'ASSESSMENT';
  }
  if (/unfortunately|not moving forward|other candidates|regret to inform|not a fit|position has been filled|rejected/i.test(t)) {
    return 'REJECTED';
  }
  return 'INFO_REQUESTED';
}

export async function classifyReply({
  from = '',
  subject = '',
  snippet = ''
}: {
  from?: string;
  subject?: string;
  snippet?: string;
}): Promise<ReplyClassification> {
  const combined = `From: ${from}\nSubject: ${subject}\nSnippet: ${snippet}`.trim();
  const fallbackCategory = heuristicClassifyReply(combined);
  if (!process.env.GEMINI_API_KEY || !combined) {
    return {
      category: fallbackCategory,
      summary: snippet.slice(0, 220),
      usedAI: false
    };
  }

  const prompt = `Classify this recruiter/company email reply into exactly ONE category:
- INTERVIEW: inviting to interview, call, phone screen, or requesting availability
- ASSESSMENT: sending a coding test, take-home assignment, or technical assessment
- INFO_REQUESTED: asking for CTC, notice period, resume details, portfolio, or general follow-up
- REJECTED: polite rejection, role filled, not moving forward
- OPT_OUT: asking not to be emailed again / unsubscribe

Return STRICT JSON: {"category": "INTERVIEW|ASSESSMENT|INFO_REQUESTED|REJECTED|OPT_OUT", "summary": "1-sentence concise summary <= 160 chars"}.
Email:
${combined.slice(0, 2000)}`;

  const raw = await callGemini(prompt, { temperature: 0.1, jsonMode: true });
  const parsed = parseJsonBlock<{ category?: string; summary?: string }>(raw);
  const cat = String(parsed?.category || '').toUpperCase() as ReplyCategory;
  if (!VALID_REPLY_CATEGORIES.includes(cat)) {
    return {
      category: fallbackCategory,
      summary: snippet.slice(0, 220),
      usedAI: false
    };
  }
  return {
    category: cat,
    summary: String(parsed?.summary || snippet).trim().slice(0, 220),
    usedAI: true
  };
}

export function computeSkillMatch(title = '', jd = ''): { matchedSkills: string[]; fitScore: number } {
  const hay = `${title} ${jd}`;
  const skills = Object.keys(profile.skills || {});
  const matchedSkills: string[] = [];
  for (const sk of skills) {
    const clean = sk.toLowerCase().replace(/\.js\b/g, '').trim();
    if (!clean) continue;
    const re = new RegExp(`(^|[^\\w])${clean.replace(/[.+#]/g, '\\$&')}(?:\\.js)?($|[^\\w])`, 'i');
    if (re.test(hay)) matchedSkills.push(sk);
  }
  const titleLower = title.toLowerCase();
  const roleKeywords = Object.values(profile.roles || {}).flatMap(r => r.match || []);
  const roleMatch =
    roleKeywords.some(m => titleLower.includes(m.toLowerCase())) ||
    /mern|full.?stack|react|node|nest|next\.?js|javascript|backend|software\s+dev/i.test(title);
  const rawScore = Math.min(matchedSkills.length, 7) * 10 + (roleMatch ? 30 : 0);
  return {
    matchedSkills,
    fitScore: Math.max(0, Math.min(100, rawScore))
  };
}
