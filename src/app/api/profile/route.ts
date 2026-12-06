import { NextRequest } from 'next/server';
import { z } from 'zod';
import { ok, fail } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { ensureMongoHydrated, syncMongoNow } from '@/lib/mongo-store';
import { checkRateLimit } from '@/lib/rate-limit';
import { getProfile, saveProfile, profileWarnings, getUploadedResume } from '@/services/profile';

export const dynamic = 'force-dynamic';

const ProfileSchema = z.object({
  name: z.string().trim().min(1),
  title: z.string().trim().min(1),
  email: z.string().trim().email(),
  phone: z.string().trim().min(3),
  github: z.string().trim().default(''),
  linkedin: z.string().trim().default(''),
  portfolio: z.string().trim().optional().default(''),
  education: z.string().trim().min(1),
  experienceYears: z.string().trim().min(1),
  location: z.string().trim().min(1),
  experience: z
    .array(
      z.object({
        role: z.string().trim().min(1),
        company: z.string().trim().min(1),
        period: z.string().trim().min(1),
        points: z.array(z.string().trim().min(1))
      })
    )
    .default([]),
  projects: z
    .array(
      z.object({
        name: z.string().trim().min(1),
        desc: z.string().trim().min(1),
        tech: z.array(z.string().trim().min(1)).optional().default([]),
        link: z.string().trim().optional().default(''),
        highlights: z.array(z.string().trim().min(1)).optional().default([])
      })
    )
    .default([]),
  achievements: z.array(z.string().trim().min(1)).optional().default([]),
  certifications: z
    .array(
      z.object({
        name: z.string().trim().min(1),
        issuer: z.string().trim().min(1),
        year: z.string().trim().optional().default('')
      })
    )
    .optional()
    .default([]),
  educationDetails: z
    .array(
      z.object({
        degree: z.string().trim().min(1),
        institution: z.string().trim().min(1),
        period: z.string().trim().min(1),
        score: z.string().trim().optional().default('')
      })
    )
    .optional()
    .default([]),
  languages: z.array(z.string().trim().min(1)).optional().default([]),
  skills: z.record(z.string(), z.string()),
  roles: z.record(
    z.string(),
    z.object({
      match: z.array(z.string()),
      order: z.array(z.string()),
      focus: z.string()
    })
  )
});

export async function GET(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;
  await ensureMongoHydrated();

  return ok({ profile: getProfile(), warnings: profileWarnings(), uploadedResume: getUploadedResume() }, 'Profile fetched');
}

export async function PUT(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;
  await ensureMongoHydrated();

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail(400, 'Invalid JSON payload');
  }
  const parsed = ProfileSchema.safeParse(raw);
  if (!parsed.success) {
    return fail(400, parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; '));
  }

  const saved = saveProfile(parsed.data);
  await syncMongoNow();
  return ok({ profile: saved, warnings: profileWarnings() }, 'Profile saved');
}
