export type AiHiringCategory = 'DIRECT_HIRING' | 'REFERRAL_OPEN' | 'AGENCY_RECRUITER' | 'NOT_HIRING';

export interface RawPostPayload {
  urn: string;
  postUrl: string;
  authorName: string;
  authorHeadline: string;
  companyHint: string;
  text: string;
  applyLinks: string[];
  sourcePage: 'feed' | 'search' | 'jobs' | 'activity';
}

export interface AiScrapedLead {
  id: string;
  postHash: string;
  email: string;
  postUrl: string;
  applyLink: string;
  company: string;
  roleTitle: string;
  location: string;
  workMode: string;
  experienceRequired: string;
  matchedSkills: string[];
  aiFitScore: number;
  aiCategory: AiHiringCategory;
  aiReason: string;
  aiEmailSubject: string;
  aiEmailBody: string;
  aiDmPitch: string;
  snippet: string;
  authorName: string;
  capturedAt: string;
  syncedAt?: string;
}

export interface ExtensionProfile {
  name: string;
  title: string;
  education: string;
  experienceYears: string;
  github: string;
  linkedin: string;
  skills: string[];
  topProject: string;
}

export interface ExtensionSettings {
  enabled: boolean;
  showFloatingPill: boolean;
  geminiApiKey: string;
  aiFilterPrompt: string;
  includeKeywords: string[];
  excludeKeywords: string[];
  targetLocations: string[];
  maxExperienceYears: number;
  minScore: number;
  emailRequired: boolean;
  domainCooldownDays: number;
  agentUrl: string;
  agentAdminToken: string;
  autoSyncToAgent: boolean;
  profile: ExtensionProfile;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  enabled: true,
  showFloatingPill: true,
  geminiApiKey: '',
  aiFilterPrompt:
    'Extract genuine hiring posts from ANY field or industry (IT/Software, Marketing, Sales, HR, Finance, Design, Operations, Support, Teaching, Management, Internships, Freshers, etc.).',
  includeKeywords: [],
  excludeKeywords: ['unpaid'],
  targetLocations: [],
  maxExperienceYears: 10,
  minScore: 15,
  emailRequired: false,
  domainCooldownDays: 14,
  agentUrl: 'https://aijobagent-seven.vercel.app',
  agentAdminToken: '',
  autoSyncToAgent: false,
  profile: {
    name: 'Alok Yadav',
    title: 'Full Stack Developer',
    education: 'Bachelor of Computer Applications (BCA)',
    experienceYears: '1.5',
    github: 'https://github.com/alokydv9045',
    linkedin: 'https://www.linkedin.com/in/alok-yadav-906920292/',
    skills: ['React.js', 'Next.js', 'TypeScript', 'JavaScript', 'Node.js', 'NestJS', 'Express.js', 'PostgreSQL', 'MongoDB', 'Docker'],
    topProject: 'AI Job Agent — Automated job discovery & Gemini outreach platform'
  }
};

export type ExtMessage =
  | { type: 'PROCESS_POST_BATCH'; posts: RawPostPayload[] }
  | { type: 'GET_STATE' }
  | { type: 'SET_ENABLED'; enabled: boolean }
  | { type: 'CLEAR_LEADS' }
  | { type: 'DELETE_LEAD'; id: string }
  | { type: 'MARK_SYNCED'; ids: string[] }
  | { type: 'SYNC_TO_AGENT' }
  | { type: 'TEST_GEMINI'; apiKey?: string }
  | { type: 'SCAN_NOW' }
  | { type: 'LEADS_UPDATED'; total: number; newCount: number; lastLead?: AiScrapedLead };

export interface AiTelemetry {
  status: 'ok' | 'heuristic' | 'error';
  lastError: string;
  updatedAt: string;
}
