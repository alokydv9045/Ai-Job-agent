import { profile, templateSummary } from './profile';
import { unknownSkills } from './guard';

const FORBIDDEN_AI = /\bM\.?\s?C\.?\s?A\b|\bmaster(?:'s|\s+of\s+computer|\s+degree)\b/i;

export async function summaryFor(roleKey: string, jd = ''): Promise<string> {
  const base = templateSummary(roleKey);
  if (!process.env.GEMINI_API_KEY || !jd) return base;
  try {
    const prompt = `Rewrite this resume summary in 2 sentences (max 55 words), tailored to the job description. Use ONLY facts and skills present in the summary and skills list. Keep the exact phrase "${profile.education}". Return only the text.\nSummary: ${base}\nSkills: ${Object.keys(profile.skills).join(', ')}\nJob description: ${jd.slice(0, 3000)}`;
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${process.env.GEMINI_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.3 }
        })
      }
    );
    if (!r.ok) return base;
    const data = (await r.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const t = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!t || FORBIDDEN_AI.test(t) || unknownSkills(t).length || !t.includes(profile.education)) {
      return base;
    }
    return t;
  } catch {
    return base;
  }
}
