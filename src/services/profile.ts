import fs from 'fs';
import path from 'path';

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
}

export interface Profile {
  name: string;
  title: string;
  email: string;
  phone: string;
  github: string;
  linkedin: string;
  education: string;
  experienceYears: string;
  location: string;
  experience: ExperienceItem[];
  projects: ProjectItem[];
  skills: Record<string, string>;
  roles: Record<string, RoleConfig>;
}

export const profile: Profile = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'config', 'profile.json'), 'utf8')
);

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
  const warnings: string[] = [];
  if (!profile.email || /FILL_ME/i.test(profile.email)) warnings.push('profile.email is not set');
  if (!profile.phone || /FILL_ME/i.test(profile.phone)) warnings.push('profile.phone is not set');
  if ((profile.experience || []).some(e => !e.period || /FILL_ME/i.test(e.period))) {
    warnings.push('profile.experience[].period contains FILL_ME');
  }
  if (!profile.projects?.length) warnings.push('profile.projects is empty');
  return warnings;
}
