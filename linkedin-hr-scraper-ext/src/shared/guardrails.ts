const FORBIDDEN_DEGREE = /\bM\.?\s?C\.?\s?A\b|\bmaster(?:'s|\s+of\s+computer|\s+degree)\b/i;

const TECH_VOCAB = [
  'React', 'Next.js', 'Angular', 'Vue', 'Svelte', 'TypeScript', 'Node.js', 'NestJS', 'Express',
  'Django', 'Flask', 'Spring', 'Laravel', 'PHP', 'Java', 'Python', 'Go', 'Rust', 'C#', '.NET',
  'GraphQL', 'MySQL', 'PostgreSQL', 'MongoDB', 'Redis', 'Prisma', 'Docker', 'Kubernetes',
  'AWS', 'Azure', 'GCP', 'Kafka', 'Tailwind', 'Redux', 'Firebase', 'Supabase'
];

const norm = (s: string) => s.toLowerCase().replace(/\.js\b/g, '').trim();
const esc = (s: string) => s.replace(/[.+#]/g, '\\$&');

export function findUnknownSkills(text: string, allowedSkills: string[]): string[] {
  const have = new Set(allowedSkills.map(norm));
  return TECH_VOCAB.filter(v => new RegExp(`(^|[^\\w])${esc(v)}($|[^\\w])`, 'i').test(text) && !have.has(norm(v)));
}

export function isDraftSafe(text: string, allowedSkills: string[]): boolean {
  if (!text.trim()) return false;
  if (FORBIDDEN_DEGREE.test(text)) return false;
  return findUnknownSkills(text, allowedSkills).length === 0;
}

const BAD_EMAIL = /no-?reply|donotreply|example\.|@(linkedin|indeed|glassdoor|sentry|google)\.|(\.png|\.jpg|\.jpeg|\.gif|\.svg)$/i;

export function extractEmails(rawText: string): string[] {
  const deobfuscated = rawText
    .replace(/\s*\[\s*at\s*\]\s*|\s*\(\s*at\s*\)\s*/gi, '@')
    .replace(/\s*\[\s*dot\s*\]\s*|\s*\(\s*dot\s*\)\s*/gi, '.');

  const matches = deobfuscated.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of matches) {
    const clean = m.toLowerCase().replace(/\.+$/, '');
    if (BAD_EMAIL.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

const PUBLIC_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com',
  'yahoo.com', 'icloud.com', 'proton.me', 'protonmail.com', 'zoho.com'
]);

export function corporateDomainOf(email: string): string | null {
  const parts = String(email || '').trim().toLowerCase().split('@');
  if (parts.length !== 2 || !parts[1] || PUBLIC_DOMAINS.has(parts[1])) return null;
  return parts[1];
}
