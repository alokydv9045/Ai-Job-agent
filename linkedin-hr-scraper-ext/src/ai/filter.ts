import { extractEmails } from '../shared/guardrails';
import type { AiHiringCategory, AiScrapedLead, ExtensionSettings, RawPostPayload } from '../shared/types';

export function hashPost(post: RawPostPayload): string {
  const raw = `${post.urn || post.postUrl}|${post.text.slice(0, 300)}`;
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `p_${(h >>> 0).toString(36)}`;
}

const HIRING_INTENT =
  /\b(hiring|looking\s+for|opening|openings|vacancy|vacancies|apply|send\s+(?:your\s+)?(?:cv|resume)|share\s+(?:your\s+)?(?:cv|resume)|email\s+(?:your\s+)?(?:cv|resume)|join\s+our\s+team|we\s+are\s+seeking|immediate\s+joiner|walk-?in)\b/i;

export function extractMinExperienceYears(text: string): number | null {
  const matches = [...text.toLowerCase().matchAll(/(\d+(?:\.\d+)?)\s*\+?\s*(?:-\s*\d+(?:\.\d+)?\s*)?years?/g)]
    .map(m => Number.parseFloat(m[1]))
    .filter(n => !Number.isNaN(n) && n <= 20);
  if (!matches.length) return null;
  return Math.min(...matches);
}

export function passesPreFilter(post: RawPostPayload, settings: ExtensionSettings): boolean {
  const full = `${post.authorHeadline}\n${post.text}`;
  const emails = extractEmails(full);
  const hasApply = post.applyLinks.length > 0;
  if (settings.emailRequired && emails.length === 0) return false;

  const lower = full.toLowerCase();
  if (settings.excludeKeywords.some(k => k && new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower))) {
    return false;
  }

  // When Gemini API key is configured, send EVERY post to Gemini AI for deep analysis
  if (settings.geminiApiKey.trim()) {
    return post.text.trim().length >= 40;
  }

  if (!HIRING_INTENT.test(full) && emails.length === 0 && !hasApply) return false;

  const minYrs = extractMinExperienceYears(full);
  if (minYrs !== null && minYrs > settings.maxExperienceYears) return false;

  const hasInclude =
    settings.includeKeywords.length === 0 ||
    settings.includeKeywords.some(k => k && lower.includes(k.toLowerCase()));
  if (!hasInclude && emails.length === 0) return false;

  return true;
}

export function heuristicAnalyzePost(post: RawPostPayload, settings: ExtensionSettings): AiScrapedLead | null {
  const full = `${post.authorHeadline}\n${post.text}`;
  const emails = extractEmails(full);
  const email = emails[0] || '';
  const applyLink = post.applyLinks[0] || '';
  if (settings.emailRequired && !email) return null;
  if (!email && !applyLink) return null;

  const lower = full.toLowerCase();
  const matchedSkills = settings.profile.skills.filter(sk => {
    const clean = sk.toLowerCase().replace(/\.js\b/g, '').trim();
    return new RegExp(`(^|[^\\w])${clean.replace(/[.+#]/g, '\\$&')}(?:\\.js)?($|[^\\w])`, 'i').test(full);
  });

  const roleMatch =
    settings.includeKeywords.length === 0 ||
    settings.includeKeywords.some(k => lower.includes(k.toLowerCase()));
  const locMatch =
    settings.targetLocations.length === 0 ||
    settings.targetLocations.some(loc => lower.includes(loc.toLowerCase()));

  let score = Math.min(matchedSkills.length, 6) * 10 + (roleMatch ? 25 : 0) + (email ? 40 : 0) + (applyLink ? 25 : 0);
  if (!locMatch) score -= 15;
  score = Math.max(0, Math.min(100, score));
  if (score < settings.minScore) return null;

  const company = post.companyHint || (email ? email.split('@')[1]?.split('.')[0] || 'Hiring Team' : 'Hiring Team');
  const roleTitle = matchedSkills.length ? `${matchedSkills.slice(0, 2).join(' / ')} Developer` : settings.profile.title;
  const category: AiHiringCategory = /referral|referring/i.test(lower)
    ? 'REFERRAL_OPEN'
    : /agency|staffing|consultancy/i.test(lower)
      ? 'AGENCY_RECRUITER'
      : 'DIRECT_HIRING';

  const skList = (matchedSkills.length ? matchedSkills : settings.profile.skills).slice(0, 5).join(', ');
  const aiEmailSubject = `Application for ${roleTitle} - ${settings.profile.name}`;
  const aiEmailBody = `Dear Hiring Team at ${company},\n\nI noticed your LinkedIn post regarding the ${roleTitle} opening and would love to apply. With ${settings.profile.experienceYears} years of experience (${settings.profile.education}) and hands-on expertise in ${skList}, I recently built ${settings.profile.topProject}.\n\nGitHub: ${settings.profile.github}\nLinkedIn: ${settings.profile.linkedin}\n\nBest regards,\n${settings.profile.name}`;
  const aiDmPitch = `Hi ${post.authorName || 'there'}, I saw your post for ${roleTitle} at ${company}. I have ${settings.profile.experienceYears} yrs experience with ${skList} and would love to share my resume!`;

  return {
    id: `${hashPost(post)}_${Date.now()}`,
    postHash: hashPost(post),
    email,
    postUrl: post.postUrl,
    applyLink,
    company,
    roleTitle,
    location: settings.targetLocations.find(l => lower.includes(l.toLowerCase())) || 'Remote / India',
    workMode: /remote/i.test(lower) ? 'Remote' : /hybrid/i.test(lower) ? 'Hybrid' : 'Onsite',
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
    capturedAt: new Date().toISOString()
  };
}
