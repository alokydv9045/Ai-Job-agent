export function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeUrl(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '#';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '#';
  } catch {
    return '#';
  }
}

export function buildMailtoUrl(email: string, subject: string, body: string): string {
  if (!email) return '#';
  const params = new URLSearchParams({
    subject: subject.slice(0, 200),
    body: body.slice(0, 1800)
  });
  return `mailto:${encodeURIComponent(email)}?${params.toString()}`;
}
