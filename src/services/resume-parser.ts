import { extractText } from 'unpdf';

export async function extractResumeText(buffer: Uint8Array, filename: string): Promise<string> {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.txt') || lower.endsWith('.md')) {
    return Buffer.from(buffer).toString('utf8');
  }
  if (lower.endsWith('.pdf')) {
    const { text } = await extractText(new Uint8Array(buffer), { mergePages: false });
    return Array.isArray(text) ? text.join('\n\n') : String(text || '');
  }
  throw new Error('Unsupported resume format. Upload a .pdf, .txt, or .md file.');
}
