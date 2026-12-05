import fs from 'fs';
import { profile } from './profile';

const FORBIDDEN = /\bM\.?\s?C\.?\s?A\b|master\s+of\s+computer/i;
const VOCAB = [
  'React', 'Next.js', 'Angular', 'Vue', 'Svelte', 'TypeScript', 'Node.js', 'NestJS', 'Express',
  'Django', 'Flask', 'Spring', 'Laravel', 'PHP', 'Java', 'Python', 'Go', 'Rust', 'C#', '.NET',
  'GraphQL', 'MySQL', 'PostgreSQL', 'MongoDB', 'Redis', 'Prisma', 'Docker', 'Kubernetes',
  'AWS', 'Azure', 'GCP', 'Jenkins', 'Kafka', 'RabbitMQ', 'Tailwind', 'Redux', 'Firebase',
  'Supabase', 'Terraform'
];

const norm = (s: string) => s.toLowerCase().replace(/\.js\b/g, '').trim();
const esc = (s: string) => s.replace(/[.+#]/g, '\\$&');

export function unknownSkills(text = ''): string[] {
  const have = new Set(Object.keys(profile.skills || {}).map(norm));
  return VOCAB.filter(v => new RegExp(`(^|[^\\w])${esc(v)}($|[^\\w])`, 'i').test(text) && !have.has(norm(v)));
}

export interface ValidateInput {
  recipient?: { email?: string; status?: string } | null;
  subject?: string | null;
  body?: string | null;
  resumePath?: string | null;
}

export function validate({ recipient, subject, body, resumePath }: ValidateInput): string[] {
  const p: string[] = [];
  const fullText = `${subject || ''}\n${body || ''}`;
  if (FORBIDDEN.test(fullText)) p.push('mentions MCA / master degree');
  const u = unknownSkills(fullText);
  if (u.length) p.push('skills not in profile: ' + u.join(', '));
  if (!recipient || recipient.status !== 'approved') p.push('recipient not approved');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(recipient?.email || '')) p.push('invalid email');
  if (!resumePath || !fs.existsSync(resumePath)) p.push('resume missing');
  if (!subject?.trim() || (body || '').trim().length < 200) p.push('email too short or no subject');
  return p;
}
