import fs from 'fs';
import path from 'path';
import { bus } from '../lib/events';
import { db, log, RESUMES_DIR } from '../lib/db';

export interface RoleConfig {
  match: string[];
  order: string[];
  focus: string;
}

export interface ExperienceItem {
  role: string;
  company: string;
  period: string;
  points: string[];
}

export interface ProjectItem {
  name: string;
  desc: string;
  tech?: string[];
  link?: string;
  highlights?: string[];
}

export interface CertificationItem {
  name: string;
  issuer: string;
  year?: string;
}

export interface EducationItem {
  degree: string;
  institution: string;
  period: string;
  score?: string;
}

export interface Profile {
  name: string;
  title: string;
  email: string;
  phone: string;
  github: string;
  linkedin: string;
  portfolio?: string;
  education: string;
  experienceYears: string;
  location: string;
  experience: ExperienceItem[];
  projects: ProjectItem[];
  achievements?: string[];
  certifications?: CertificationItem[];
  educationDetails?: EducationItem[];
  languages?: string[];
  skills: Record<string, string>;
  roles: Record<string, RoleConfig>;
}

const PROFILE_PATH = () => path.join(process.cwd(), 'config', 'profile.json');

function loadProfileFromDisk(): Profile {
  const raw = JSON.parse(fs.readFileSync(PROFILE_PATH(), 'utf8')) as Profile;
  return {
    portfolio: '',
    achievements: [],
    certifications: [],
    educationDetails: [],
    languages: [],
    ...raw
  };
}

export const profile: Profile = loadProfileFromDisk();

export function getProfile(): Profile {
  const fresh = loadProfileFromDisk();
  Object.assign(profile, fresh);
  return profile;
}

export function saveProfile(next: Profile): Profile {
  const normalized: Profile = {
    portfolio: '',
    achievements: [],
    certifications: [],
    educationDetails: [],
    languages: [],
    ...next
  };
  fs.mkdirSync(path.dirname(PROFILE_PATH()), { recursive: true });
  fs.writeFileSync(PROFILE_PATH(), JSON.stringify(normalized, null, 2) + '\n', 'utf8');
  Object.assign(profile, normalized);
  log('profile_updated', normalized.email);
  bus.emitEvent('profile:updated', { name: normalized.name, email: normalized.email });
  return profile;
}

export function pickRole(title = ''): string {
  const t = String(title).toLowerCase();
  for (const [k, r] of Object.entries(profile.roles || {})) {
    if (r.match.some(m => t.includes(m))) return k;
  }
  return profile.roles?.fullstack ? 'fullstack' : Object.keys(profile.roles || {})[0];
}

export function skillsFor(roleKey: string): string[] {
  const o = profile.roles[roleKey]?.order || [];
  const rest = Object.keys(profile.skills || {}).filter(s => !o.includes(s));
  return [...o, ...rest];
}

export function templateSummary(roleKey: string): string {
  const r = profile.roles[roleKey];
  return `Full Stack Developer with ${profile.experienceYears} years of professional experience ${r.focus}. Experienced as a Tech Associate delivering real-world software solutions. ${profile.education}.`;
}

export function profileWarnings(): string[] {
  const p = getProfile();
  const warnings: string[] = [];
  if (!p.email || /FILL_ME/i.test(p.email)) warnings.push('profile.email is not set');
  if (!p.phone || /FILL_ME/i.test(p.phone)) warnings.push('profile.phone is not set');
  if ((p.experience || []).some(e => !e.period || /FILL_ME/i.test(e.period))) {
    warnings.push('profile.experience[].period contains FILL_ME');
  }
  if (!p.projects?.length) warnings.push('profile.projects is empty');
  return warnings;
}

export interface UploadedResumeMeta {
  filename: string;
  path: string;
  size: number;
  uploadedAt: string;
}

export function getUploadedResume(): UploadedResumeMeta | null {
  const row = db.prepare("SELECT v FROM kv WHERE k='uploaded_resume'").get() as { v: string } | undefined;
  if (!row) return null;
  try {
    const meta = JSON.parse(row.v) as UploadedResumeMeta;
    const fallbackPath = path.join(RESUMES_DIR, 'uploaded_resume.pdf');
    const resolvedPath =
      meta?.path && fs.existsSync(meta.path) ? meta.path : fs.existsSync(fallbackPath) ? fallbackPath : null;
    if (!resolvedPath) return null;
    return { ...meta, path: resolvedPath };
  } catch {
    return null;
  }
}

export function saveUploadedResume(buffer: Uint8Array, originalFilename: string): UploadedResumeMeta {
  fs.mkdirSync(RESUMES_DIR, { recursive: true });
  const targetPath = path.join(RESUMES_DIR, 'uploaded_resume.pdf');
  fs.writeFileSync(targetPath, Buffer.from(buffer));
  const safeName = path.basename(originalFilename).replace(/[^a-zA-Z0-9._-]+/g, '_') || 'Resume.pdf';
  const meta: UploadedResumeMeta = {
    filename: safeName.toLowerCase().endsWith('.pdf') ? safeName : `${safeName}.pdf`,
    path: targetPath,
    size: buffer.byteLength,
    uploadedAt: new Date().toISOString()
  };
  db.prepare('INSERT OR REPLACE INTO kv VALUES(?,?)').run('uploaded_resume', JSON.stringify(meta));
  log('resume_uploaded', `${meta.filename} (${meta.size} bytes)`);
  bus.emitEvent('profile:updated', { uploadedResume: meta.filename });
  return meta;
}

export function clearUploadedResume(): void {
  const existing = getUploadedResume();
  db.prepare("DELETE FROM kv WHERE k='uploaded_resume'").run();
  if (existing?.path && fs.existsSync(existing.path)) {
    try {
      fs.unlinkSync(existing.path);
    } catch {
      // ignore unlink error
    }
  }
  log('resume_cleared');
  bus.emitEvent('profile:updated', { uploadedResume: null });
}
