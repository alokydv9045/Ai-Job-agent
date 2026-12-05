import PDFDocument from 'pdfkit';
import fs from 'fs';
import path from 'path';
import { profile, skillsFor } from './profile';

export function buildResume(roleKey: string, summary: string, outPath: string): Promise<string> {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  return new Promise((res, rej) => {
    const d = new PDFDocument({ margin: 48 });
    const s = fs.createWriteStream(outPath);
    d.pipe(s);
    s.on('finish', () => res(outPath));
    s.on('error', rej);
    d.on('error', rej);

    const h = (t: string) => {
      d.moveDown(0.8).font('Helvetica-Bold').fontSize(11).fillColor('#1a3a5c').text(t);
      d.moveTo(d.page.margins.left, d.y)
        .lineTo(d.page.width - d.page.margins.right, d.y)
        .strokeColor('#bbb')
        .stroke()
        .moveDown(0.3);
      d.fillColor('#222').font('Helvetica').fontSize(10);
    };

    d.font('Helvetica-Bold').fontSize(20).text(profile.name);
    d.font('Helvetica').fontSize(11).fillColor('#444').text(profile.title);
    d.fontSize(9)
      .text([profile.email, profile.phone, profile.location].filter(Boolean).join('  |  '))
      .text([profile.github, profile.linkedin].filter(Boolean).join('  |  '));

    h('Professional summary');
    d.text(summary);

    h('Skills');
    d.text(skillsFor(roleKey).join(', '));

    if (profile.experience?.length) {
      h('Experience');
      for (const e of profile.experience) {
        d.font('Helvetica-Bold').text(`${e.role}, ${e.company}  (${e.period})`).font('Helvetica');
        (e.points || []).forEach(p => d.text('• ' + p));
      }
    }

    if (profile.projects?.length) {
      h('Projects');
      profile.projects.forEach(p => d.font('Helvetica-Bold').text(p.name).font('Helvetica').text(p.desc));
    }

    h('Education');
    d.text(profile.education);
    d.end();
  });
}
