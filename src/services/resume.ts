import PDFDocument from 'pdfkit';
import fs from 'fs';
import path from 'path';
import { getProfile, skillsFor } from './profile';

export function buildResume(roleKey: string, summary: string, outPath: string): Promise<string> {
  const p = getProfile();
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  return new Promise((res, rej) => {
    const d = new PDFDocument({ margin: 44 });
    const s = fs.createWriteStream(outPath);
    d.pipe(s);
    s.on('finish', () => res(outPath));
    s.on('error', rej);
    d.on('error', rej);

    const h = (t: string) => {
      d.moveDown(0.7).font('Helvetica-Bold').fontSize(11).fillColor('#1a3a5c').text(t.toUpperCase());
      d.moveTo(d.page.margins.left, d.y)
        .lineTo(d.page.width - d.page.margins.right, d.y)
        .strokeColor('#bbb')
        .stroke()
        .moveDown(0.3);
      d.fillColor('#222').font('Helvetica').fontSize(9.5);
    };

    d.font('Helvetica-Bold').fontSize(19).fillColor('#111').text(p.name);
    d.font('Helvetica').fontSize(10.5).fillColor('#444').text(p.title);
    d.fontSize(9)
      .text([p.email, p.phone, p.location].filter(Boolean).join('  |  '))
      .text([p.github, p.linkedin, p.portfolio].filter(Boolean).join('  |  '));

    h('Professional Summary');
    d.text(summary);

    h('Technical Skills');
    const ordered = skillsFor(roleKey);
    const byCat: Record<string, string[]> = {};
    for (const sk of ordered) {
      const cat = p.skills[sk] || 'other';
      (byCat[cat] ??= []).push(sk);
    }
    const labels: Record<string, string> = {
      frontend: 'Frontend',
      backend: 'Backend',
      db: 'Databases',
      tools: 'Tools & DevOps'
    };
    for (const [cat, items] of Object.entries(byCat)) {
      d.font('Helvetica-Bold').text(`${labels[cat] || cat}: `, { continued: true }).font('Helvetica').text(items.join(', '));
    }

    if (p.experience?.length) {
      h('Experience');
      for (const e of p.experience) {
        d.font('Helvetica-Bold').text(`${e.role} — ${e.company}  (${e.period})`).font('Helvetica');
        (e.points || []).forEach(pt => d.text(`• ${pt}`));
        d.moveDown(0.2);
      }
    }

    if (p.projects?.length) {
      h('Projects');
      for (const pr of p.projects) {
        const meta = [pr.tech?.length ? pr.tech.join(', ') : '', pr.link || ''].filter(Boolean).join(' | ');
        d.font('Helvetica-Bold').text(pr.name + (meta ? `  (${meta})` : '')).font('Helvetica');
        if (pr.desc) d.text(pr.desc);
        (pr.highlights || []).forEach(hl => d.text(`• ${hl}`));
        d.moveDown(0.2);
      }
    }

    if (p.achievements?.length) {
      h('Achievements & Awards');
      p.achievements.forEach(a => d.text(`• ${a}`));
    }

    if (p.certifications?.length) {
      h('Certifications');
      p.certifications.forEach(c =>
        d.text(`• ${c.name} — ${c.issuer}${c.year ? ` (${c.year})` : ''}`)
      );
    }

    h('Education');
    if (p.educationDetails?.length) {
      p.educationDetails.forEach(ed => {
        const extra = [ed.period, ed.score].filter(Boolean).join(' | ');
        d.font('Helvetica-Bold').text(`${ed.degree} — ${ed.institution}`).font('Helvetica');
        if (extra) d.text(extra);
      });
    } else {
      d.text(p.education);
    }

    if (p.languages?.length) {
      h('Languages');
      d.text(p.languages.join(', '));
    }

    d.end();
  });
}
