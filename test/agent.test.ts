process.env.DB_FILE = ':memory:';
process.env.RESUMES_DIR = 'data/test-resumes';
(process.env as Record<string, string | undefined>).NODE_ENV = 'test';
process.env.DAILY_LIMIT = '2';
process.env.ADMIN_TOKEN = 'test-secret-token';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { NextRequest } from 'next/server';
import ExcelJS from 'exceljs';

const { validate, unknownSkills } = await import('../src/services/guard');
const P = await import('../src/services/pipeline');
const { saveUploadedResume, clearUploadedResume } = await import('../src/services/profile');
const { db, withTx } = await import('../src/lib/db');
const D = await import('../src/services/discover');
const { buildResume } = await import('../src/services/resume');
const { resetRateLimiter } = await import('../src/lib/rate-limit');

const healthRoute = await import('../src/app/api/health/route');
const statsRoute = await import('../src/app/api/stats/route');
const recipientsRoute = await import('../src/app/api/recipients/route');
const applicationsRoute = await import('../src/app/api/applications/route');
const resumeRoute = await import('../src/app/api/applications/[id]/resume/route');
const approveRoute = await import('../src/app/api/applications/[id]/approve/route');
const eventsRoute = await import('../src/app/api/events/route');
const recentEventsRoute = await import('../src/app/api/events/recent/route');
const auditRoute = await import('../src/app/api/audit/route');
const authGoogleRoute = await import('../src/app/auth/google/route');
const authCallbackRoute = await import('../src/app/auth/callback/route');
const importExcelRoute = await import('../src/app/api/recipients/import-excel/route');
const appsBulkDeleteRoute = await import('../src/app/api/applications/bulk-delete/route');
const appsDiscardAllRoute = await import('../src/app/api/applications/discard-all/route');
const draftRoute = await import('../src/app/api/draft/route');
const sendRoute = await import('../src/app/api/send/route');
const sendQueueRoute = await import('../src/app/api/send/queue/route');
const recsBulkDeleteRoute = await import('../src/app/api/recipients/bulk-delete/route');
const jobsRoute = await import('../src/app/api/jobs/route');
const smartApplyRoute = await import('../src/app/api/ai/smart-apply/route');
const automationRunRoute = await import('../src/app/api/automation/run/route');
const aiDraftRoute = await import('../src/app/api/applications/[id]/ai-draft/route');
const profileRoute = await import('../src/app/api/profile/route');
const profileResumeRoute = await import('../src/app/api/profile/resume/route');
const extractResumeRoute = await import('../src/app/api/profile/extract-resume/route');
const extractTextRoute = await import('../src/app/api/profile/extract-text/route');
const settingsRoute = await import('../src/app/api/settings/route');
const { parseRecipientsFile } = await import('../src/services/excel');
const {
  extractProfileFromText,
  generateEmailWithAI,
  extractJobLeadsFromContent,
  classifyReply,
  computeSkillMatch
} = await import('../src/services/ai');

const rec = { email: 'hr@acme.com', status: 'approved' };
const pdf = 'package.json';
const okBody = 'x'.repeat(250);
const authHeaders = { authorization: `Bearer ${process.env.ADMIN_TOKEN}`, 'content-type': 'application/json' };

test('guard: blocks MCA', () => {
  const problems = validate({ recipient: rec, subject: 's', body: 'I am pursuing MCA. ' + okBody, resumePath: pdf });
  assert.ok(problems.some(p => /MCA/.test(p)));
});

test('guard: blocks unknown skill including Java/Go substring edge cases', () => {
  assert.deepEqual(unknownSkills('I know Kubernetes and React.js'), ['Kubernetes']);
  assert.deepEqual(unknownSkills('I know Java and Go and MongoDB'), ['Java', 'Go']);
});

test('guard: allows own skills', () => {
  assert.deepEqual(unknownSkills('React.js, Node.js, PostgreSQL, Docker, Prisma, Express.js'), []);
});

test('guard: blocks unknown skill in subject', () => {
  const p = validate({ recipient: rec, subject: 'Kubernetes Engineer', body: okBody, resumePath: pdf });
  assert.ok(p.some(x => /Kubernetes/.test(x)));
});

test('guard: blocks unapproved/missing resume', () => {
  const p = validate({ recipient: { email: 'a@b.co', status: 'blocked' }, subject: 's', body: okBody, resumePath: 'nope.pdf' });
  assert.equal(p.length, 2);
});

test('resume: buildResume creates valid PDF', async () => {
  const out = 'data/resumes/test_resume_check.pdf';
  await buildResume('fullstack', 'Full Stack Developer summary. BCA Graduate.', out);
  const buf = fs.readFileSync(out);
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  fs.unlinkSync(out);
});

test('db: withTx rolls back on error', () => {
  const before = (db.prepare('SELECT COUNT(*) c FROM recipients').get() as { c: number }).c;
  assert.throws(() => {
    withTx(() => {
      db.prepare('INSERT INTO recipients(email,company,role) VALUES(?,?,?)').run('tx@test.com', 'TxCo', 'Dev');
      throw new Error('force rollback');
    });
  }, /force rollback/);
  const after = (db.prepare('SELECT COUNT(*) c FROM recipients').get() as { c: number }).c;
  assert.equal(after, before);
});

test('pipeline: blocks draft/send/smart-apply when no PDF resume is uploaded', async () => {
  clearUploadedResume();
  const d = await P.draftAll();
  assert.equal('missingResume' in d && d.missingResume, true);
  assert.equal(d.made, 0);

  const dRes = await draftRoute.POST(new NextRequest('http://localhost/api/draft', { method: 'POST', headers: authHeaders }));
  assert.equal(dRes.status, 400);

  const sRes = await sendRoute.POST(new NextRequest('http://localhost/api/send', { method: 'POST', headers: authHeaders }));
  assert.equal(sRes.status, 400);

  const smartRes = await smartApplyRoute.POST(
    new NextRequest('http://localhost/api/ai/smart-apply', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ content: 'Hiring React dev at Acme, email hr@acme.io' })
    })
  );
  assert.equal(smartRes.status, 400);
});

test('pipeline: draftAll respects role summary, BCA only, no MCA, dedupe, daily cap', async () => {
  const tmpPdf = 'data/resumes/test_seed_resume.pdf';
  await buildResume('fullstack', 'Full Stack Developer. BCA Graduate.', tmpPdf);
  saveUploadedResume(fs.readFileSync(tmpPdf), 'Alok_Yadav_CV.pdf');
  fs.unlinkSync(tmpPdf);

  P.importRecipients('a@acme.com, Acme, Backend Developer\nb@beta.com, Beta, React Developer\nc@gamma.com, Gamma, MERN Developer');
  const r = await P.draftAll();
  assert.equal(r.made, 2);
  assert.equal(r.blocked, 0);
  const rows = db.prepare('SELECT * FROM applications').all() as Array<{ body: string; resume_path: string }>;
  assert.ok(rows.every(x => /\bBCA\b/.test(x.body) && !/MCA|Master/i.test(x.body) && fs.existsSync(x.resume_path)));
  assert.ok(/PostgreSQL/.test(rows[0].body) && /React.js/.test(rows[1].body));
  assert.equal((await P.draftAll()).made, 0);
});

test('pipeline: revalidateAndSave blocks forbidden edits and restores valid edits', () => {
  const row = db.prepare("SELECT id, subject, body FROM applications WHERE status='DRAFT' LIMIT 1").get() as {
    id: number;
    subject: string;
    body: string;
  };
  const bad = P.revalidateAndSave(row.id, row.subject, 'I know Rust. ' + row.body);
  assert.equal(bad.status, 'BLOCKED');
  assert.ok(/Rust/.test(bad.error || ''));

  const fixed = P.revalidateAndSave(row.id, row.subject, row.body);
  assert.equal(fixed.status, 'DRAFT');
  assert.equal(fixed.error, null);
});

test('pipeline: draftFollowups creates followup only after FOLLOWUP_DAYS', () => {
  const row = db.prepare("SELECT id, recipient_id FROM applications WHERE status='DRAFT' LIMIT 1").get() as {
    id: number;
    recipient_id: number;
  };
  db.prepare("UPDATE applications SET status='SENT', sent_at=datetime('now','localtime','-10 days') WHERE id=?").run(row.id);
  const n = P.draftFollowups();
  assert.equal(n, 1);
  const fu = db.prepare("SELECT * FROM applications WHERE recipient_id=? AND kind='followup'").get(row.recipient_id) as {
    status: string;
    subject: string;
  };
  assert.ok(fu && fu.status === 'DRAFT' && /^Follow-up:/.test(fu.subject));
  assert.equal(P.draftFollowups(), 0);
});

test('discover: alert parser extracts LinkedIn/Indeed links only', () => {
  const html =
    '<a href="https://www.linkedin.com/comm/jobs/view/123?trk=x&amp;a=1">React Developer</a>' +
    '<a href="https://x.com/unsub">Unsubscribe me please</a>' +
    '<a href="https://in.indeed.com/viewjob?jk=9">Node.js Developer</a>';
  const r = D.parseAlert(html);
  assert.equal(r.length, 2);
  assert.equal(r[0].source, 'linkedin-alert');
  assert.ok(r[0].url.includes('a=1'));
});

test('discover: scoring fit up, senior/experience down, no substring skill false match', () => {
  assert.ok(D.score({ title: 'MERN Stack Developer', jd: 'React Node MongoDB Express' }) >= 45);
  assert.ok(D.score({ title: 'Senior Backend Engineer', jd: '7+ years Node.js' }) < 45);
  assert.ok(D.score({ title: 'Node Developer', jd: 'requires 5 years experience Node.js' }) < 45);
  assert.equal(D.score({ title: 'Go Engineer', jd: 'digital platform' }), 0);
});

test('discover: email harvest skips noreply/platform mails', () => {
  assert.equal(D.findEmail('mail noreply@x.com or jobs@indeed.com or hr@acme.io'), 'hr@acme.io');
});

test('Next.js route handlers: envelope, auth, OAuth guards, pagination, PDF preview, and audit', async () => {
  resetRateLimiter();

  const health = await healthRoute.GET();
  assert.equal(health.status, 200);
  const healthJson = await health.json();
  assert.equal(healthJson.success, true);
  assert.equal(healthJson.data.ok, true);
  assert.equal(healthJson.data.adminConfigured, true);

  const unauth = await statsRoute.GET(new NextRequest('http://localhost/api/stats'));
  assert.equal(unauth.status, 401);
  assert.equal((await unauth.json()).success, false);

  const oauthNoTok = await authGoogleRoute.GET(new NextRequest('http://localhost/auth/google'));
  assert.equal(oauthNoTok.status, 401);

  const oauthErr = await authCallbackRoute.GET(new NextRequest('http://localhost/auth/callback?error=access_denied'));
  assert.equal(oauthErr.status, 400);

  const badId = await approveRoute.POST(
    new NextRequest('http://localhost/api/applications/abc/approve', { method: 'POST', headers: authHeaders }),
    { params: Promise.resolve({ id: 'abc' }) }
  );
  assert.equal(badId.status, 400);

  const badBody = await recipientsRoute.POST(
    new NextRequest('http://localhost/api/recipients', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({})
    })
  );
  assert.equal(badBody.status, 400);

  const statsRes = await statsRoute.GET(new NextRequest('http://localhost/api/stats', { headers: authHeaders }));
  assert.equal(statsRes.status, 200);
  const statsJson = await statsRes.json();
  assert.equal(statsJson.success, true);
  assert.equal(statsJson.data.limit, 2);

  const appsRes = await applicationsRoute.GET(
    new NextRequest('http://localhost/api/applications?page=1&limit=1&status=DRAFT', { headers: authHeaders })
  );
  const appsJson = await appsRes.json();
  assert.equal(appsJson.success, true);
  assert.equal(appsJson.data.length, 1);
  assert.equal(appsJson.meta.page, 1);
  assert.equal(appsJson.meta.limit, 1);

  const withPdf = appsJson.data.find((a: { hasResume: boolean }) => a.hasResume);
  assert.ok(withPdf);
  const pdfRes = await resumeRoute.GET(
    new NextRequest(`http://localhost/api/applications/${withPdf.id}/resume`, { headers: authHeaders }),
    { params: Promise.resolve({ id: String(withPdf.id) }) }
  );
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');

  const auditRes = await auditRoute.GET(
    new NextRequest('http://localhost/api/audit?page=1&limit=5', { headers: authHeaders })
  );
  const auditJson = await auditRes.json();
  assert.equal(auditJson.success, true);
  assert.ok(auditJson.data.length >= 1);
});

test('Next.js SSE /api/events streams live domain events and requires auth', async () => {
  resetRateLimiter();

  const unauth = await eventsRoute.GET(new NextRequest('http://localhost/api/events'));
  assert.equal(unauth.status, 401);

  const ctrl = new AbortController();
  const sseRes = await eventsRoute.GET(
    new NextRequest('http://localhost/api/events', {
      headers: { authorization: `Bearer ${process.env.ADMIN_TOKEN}` },
      signal: ctrl.signal
    })
  );
  assert.equal(sseRes.status, 200);
  assert.ok((sseRes.headers.get('content-type') || '').includes('text/event-stream'));

  const reader = sseRes.body!.getReader();
  const decoder = new TextDecoder();
  let collected = '';

  while (!collected.includes('event: connected')) {
    const { value } = await reader.read();
    collected += decoder.decode(value, { stream: true });
  }

  const postRes = await recipientsRoute.POST(
    new NextRequest('http://localhost/api/recipients', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ text: 'realtime-next@acme.com, RealtimeNext, Full Stack Developer' })
    })
  );
  assert.equal(postRes.status, 201);

  while (!collected.includes('event: recipient:updated')) {
    const { value } = await reader.read();
    collected += decoder.decode(value, { stream: true });
  }
  assert.ok(collected.includes('event: recipient:updated'));

  ctrl.abort();

  const recentRes = await recentEventsRoute.GET(
    new NextRequest('http://localhost/api/events/recent', { headers: authHeaders })
  );
  const recentJson = await recentRes.json();
  assert.equal(recentJson.success, true);
  assert.ok(recentJson.data.some((e: { type: string }) => e.type === 'recipient:updated'));
});

test('excel: parses CSV and XLSX files and imports via route', async () => {
  resetRateLimiter();

  const csv = 'Email,Company,Role,Auto\nhr1@excel.io,ExcelCo,MERN Developer,1\ninvalid-email,Bad,Dev,0\n';
  const csvParsed = await parseRecipientsFile(Buffer.from(csv), 'leads.csv');
  assert.equal(csvParsed.rows.length, 1);
  assert.equal(csvParsed.skipped, 1);
  assert.equal(csvParsed.rows[0].email, 'hr1@excel.io');
  assert.equal(csvParsed.rows[0].auto, true);

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Leads');
  ws.addRow(['Email', 'Company', 'Role', 'JD', 'Auto']);
  ws.addRow(['hr2@xlsx.io', 'XlsxCorp', 'Backend Developer', 'Node.js PostgreSQL', '0']);
  const xlsxBuf = new Uint8Array(await wb.xlsx.writeBuffer());

  const form = new FormData();
  form.append('file', new File([xlsxBuf], 'leads.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));

  const req = new NextRequest('http://localhost/api/recipients/import-excel', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.ADMIN_TOKEN}` },
    body: form
  });
  const res = await importExcelRoute.POST(req);
  assert.equal(res.status, 201);
  const json = await res.json();
  assert.equal(json.success, true);
  assert.equal(json.data.added, 1);
});

test('ai: generateEmailWithAI falls back safely and ai-draft route works', async () => {
  const emailOut = await generateEmailWithAI({
    rec: { company: 'Acme', role: 'Full Stack Developer', jd: 'React Node' },
    roleKey: 'fullstack',
    summary: 'Full Stack Developer. BCA Graduate.'
  });
  assert.ok(emailOut.subject.includes('Full Stack Developer'));
  assert.ok(emailOut.body.length >= 200);

  const draftRow = db.prepare("SELECT id FROM applications WHERE status='DRAFT' LIMIT 1").get() as { id: number };
  const res = await aiDraftRoute.POST(
    new NextRequest(`http://localhost/api/applications/${draftRow.id}/ai-draft`, {
      method: 'POST',
      headers: authHeaders
    }),
    { params: Promise.resolve({ id: String(draftRow.id) }) }
  );
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.success, true);
});

test('profile: GET/PUT validation and resume PDF/TXT extraction', async () => {
  resetRateLimiter();

  const getRes = await profileRoute.GET(new NextRequest('http://localhost/api/profile', { headers: authHeaders }));
  assert.equal(getRes.status, 200);
  const getJson = await getRes.json();
  assert.equal(getJson.success, true);
  assert.ok(getJson.data.profile.name);

  const badPut = await profileRoute.PUT(
    new NextRequest('http://localhost/api/profile', {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ name: '' })
    })
  );
  assert.equal(badPut.status, 400);

  const sampleText =
    'Aalok Yadav\nFull Stack Developer\naalok@example.com | +91 9876543210\nhttps://github.com/alokydv9045\nhttps://www.linkedin.com/in/alok-yadav-906920292/\nSkills: React.js, Node.js, PostgreSQL, Docker\nProjects\n• AI Job Agent: Automated job application platform with Next.js\nAchievements\n• Winner of Hackathon 2024\nCertifications\n• AWS Cloud Practitioner — Amazon';
  const extracted = await extractProfileFromText(sampleText);
  assert.equal(extracted.email, 'aalok@example.com');
  assert.ok(extracted.github?.includes('github.com/alokydv9045'));
  assert.ok(extracted.skills?.['React.js']);
  assert.ok(extracted.projects?.some(p => p.name === 'AI Job Agent'));
  assert.ok(extracted.achievements?.some(a => /Hackathon 2024/.test(a)));
  assert.ok(extracted.certifications?.some(c => /AWS Cloud Practitioner/.test(c.name)));

  // Test full enriched profile save & PDF build, then restore original profile
  const originalProfile = getJson.data.profile;
  try {
    const enriched = {
      ...originalProfile,
      email: 'alok@example.com',
      phone: '+91 9876543210',
      portfolio: 'https://alok.dev',
      experience: [{ role: 'Tech Associate', company: 'Invertis', period: '2024 - Present', points: ['Built APIs'] }],
      projects: [
        {
          name: 'AI Job Agent',
          desc: 'Automated job pipeline',
          tech: ['Next.js', 'TypeScript'],
          link: 'https://github.com/alokydv9045',
          highlights: ['Reduced manual effort by 80%']
        }
      ],
      achievements: ['Winner of Smart India Hackathon 2024'],
      certifications: [{ name: 'Full Stack Web Dev', issuer: 'Meta', year: '2024' }],
      educationDetails: [{ degree: 'BCA', institution: 'Invertis University', period: '2021 - 2024', score: '8.5 CGPA' }],
      languages: ['English', 'Hindi']
    };
    const putRes = await profileRoute.PUT(
      new NextRequest('http://localhost/api/profile', {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify(enriched)
      })
    );
    assert.equal(putRes.status, 200);
    const putJson = await putRes.json();
    assert.equal(putJson.data.warnings.length, 0);
    assert.equal(putJson.data.profile.achievements.length, 1);

    const richPdf = 'data/resumes/test_rich_resume.pdf';
    await buildResume('fullstack', 'Full Stack Developer with React.js and Node.js. BCA Graduate.', richPdf);
    assert.equal(fs.readFileSync(richPdf).subarray(0, 5).toString(), '%PDF-');
    fs.unlinkSync(richPdf);
  } finally {
    await profileRoute.PUT(
      new NextRequest('http://localhost/api/profile', {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ ...originalProfile, email: 'test@example.com', phone: '123456' })
      })
    );
    fs.writeFileSync('config/profile.json', JSON.stringify(originalProfile, null, 2) + '\n', 'utf8');
  }

  // Also test PDF extraction through /api/profile/extract-resume
  const pdfPath = 'data/resumes/test_extract.pdf';
  await buildResume('fullstack', 'Full Stack Developer with React.js and Node.js. BCA Graduate.', pdfPath);
  const pdfBytes = fs.readFileSync(pdfPath);
  fs.unlinkSync(pdfPath);

  const form = new FormData();
  form.append('file', new File([pdfBytes], 'My_Real_Resume.pdf', { type: 'application/pdf' }));
  const exRes = await extractResumeRoute.POST(
    new NextRequest('http://localhost/api/profile/extract-resume', {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.ADMIN_TOKEN}` },
      body: form
    })
  );
  assert.equal(exRes.status, 200);
  const exJson = await exRes.json();
  assert.equal(exJson.success, true);
  assert.ok(exJson.data.extracted.skills?.['React.js']);
  assert.equal(exJson.data.uploadedResume.filename, 'My_Real_Resume.pdf');

  // Verify GET /api/profile/resume returns the uploaded PDF
  const getPdf = await profileResumeRoute.GET(
    new NextRequest('http://localhost/api/profile/resume', { headers: authHeaders })
  );
  assert.equal(getPdf.status, 200);
  assert.equal(getPdf.headers.get('content-type'), 'application/pdf');

  // Verify new draft attaches the uploaded PDF resume
  process.env.DAILY_LIMIT = '10';
  P.importRecipients('attached-check@acme.com, AttachCo, Full Stack Developer');
  await P.draftAll();
  const draftedApp = db
    .prepare("SELECT a.resume_path FROM applications a JOIN recipients r ON r.id=a.recipient_id WHERE r.email='attached-check@acme.com'")
    .get() as { resume_path: string };
  assert.ok(draftedApp.resume_path.endsWith('uploaded_resume.pdf'));

  // Clean up uploaded resume via DELETE /api/profile/resume, then re-seed for remaining draft tests
  const delPdf = await profileResumeRoute.DELETE(
    new NextRequest('http://localhost/api/profile/resume', { method: 'DELETE', headers: authHeaders })
  );
  assert.equal(delPdf.status, 200);

  saveUploadedResume(pdfBytes, 'My_Real_Resume.pdf');
});

test('filtering, bulk-delete, and discard-all endpoints', async () => {
  resetRateLimiter();

  P.importRecipients('f1@filter.io, FilterOne, React Developer, 1\nf2@filter.io, FilterTwo, Node Developer, 0');
  const recsRes = await recipientsRoute.GET(
    new NextRequest('http://localhost/api/recipients?status=approved&auto=1&q=FilterOne', { headers: authHeaders })
  );
  const recsJson = await recsRes.json();
  assert.equal(recsJson.success, true);
  assert.equal(recsJson.data.length, 1);
  assert.equal(recsJson.data[0].email, 'f1@filter.io');

  await P.draftAll();
  const appsRes = await applicationsRoute.GET(
    new NextRequest('http://localhost/api/applications?kind=apply&q=FilterOne', { headers: authHeaders })
  );
  const appsJson = await appsRes.json();
  assert.ok(appsJson.data.length >= 1);

  const bulkDelApps = await appsBulkDeleteRoute.POST(
    new NextRequest('http://localhost/api/applications/bulk-delete', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ ids: [appsJson.data[0].id] })
    })
  );
  assert.equal(bulkDelApps.status, 200);
  assert.equal((await bulkDelApps.json()).data.deleted, 1);

  const discardRes = await appsDiscardAllRoute.POST(
    new NextRequest('http://localhost/api/applications/discard-all', { method: 'POST', headers: authHeaders })
  );
  assert.equal(discardRes.status, 200);

  const bulkDelRecs = await recsBulkDeleteRoute.POST(
    new NextRequest('http://localhost/api/recipients/bulk-delete', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ ids: [recsJson.data[0].id] })
    })
  );
  assert.equal(bulkDelRecs.status, 200);
  assert.equal((await bulkDelRecs.json()).data.deleted, 1);

  const jobsRes = await jobsRoute.GET(
    new NextRequest('http://localhost/api/jobs?status=all&source=remotive&q=React', { headers: authHeaders })
  );
  assert.equal(jobsRes.status, 200);
  assert.equal((await jobsRes.json()).success, true);

  // Verify hideApplied=1 hides recipients that have a SENT application
  P.importRecipients('sent-hide@filter.io, SentHideCo, Full Stack Developer');
  const sentRec = db.prepare("SELECT id FROM recipients WHERE email='sent-hide@filter.io'").get() as { id: number };
  db.prepare("INSERT INTO applications(recipient_id,kind,role_type,subject,body,resume_path,status) VALUES(?,?,?,?,?,?,?)").run(
    sentRec.id,
    'apply',
    'fullstack',
    'App',
    'Body',
    'package.json',
    'SENT'
  );
  const hiddenRes = await recipientsRoute.GET(
    new NextRequest('http://localhost/api/recipients?hideApplied=1&q=sent-hide@filter.io', { headers: authHeaders })
  );
  assert.equal((await hiddenRes.json()).data.length, 0);

  const shownRes = await recipientsRoute.GET(
    new NextRequest('http://localhost/api/recipients?hideApplied=0&q=sent-hide@filter.io', { headers: authHeaders })
  );
  assert.equal((await shownRes.json()).data.length, 1);
});

test('smart AI intake extracts unstructured content and drafts application', async () => {
  resetRateLimiter();

  const rawText =
    'Company: NovaStack Labs\nRole: MERN Stack Developer\nLooking for React.js, Node.js, MongoDB dev. Email resume to careers@novastack.io';
  const leads = await extractJobLeadsFromContent(rawText);
  assert.equal(leads.length, 1);
  assert.equal(leads[0].email, 'careers@novastack.io');

  const badRes = await smartApplyRoute.POST(
    new NextRequest('http://localhost/api/ai/smart-apply', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ content: 'Hiring React developer, no email provided here at all.' })
    })
  );
  assert.equal(badRes.status, 400);

  const okRes = await smartApplyRoute.POST(
    new NextRequest('http://localhost/api/ai/smart-apply', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ content: rawText, autoApprove: false, sendNow: false })
    })
  );
  assert.equal(okRes.status, 201);
  const json = await okRes.json();
  assert.equal(json.success, true);
  assert.equal(json.data.extracted, 1);
  assert.equal(json.data.made, 1);
  assert.equal(json.data.items[0].email, 'careers@novastack.io');

  // Test file upload in smart-apply
  const fileForm = new FormData();
  fileForm.append(
    'file',
    new File(['Hiring Next.js Engineer at FileCorp. Send CV to jobs@filecorp.io'], 'job-post.txt', {
      type: 'text/plain'
    })
  );
  const fileRes = await smartApplyRoute.POST(
    new NextRequest('http://localhost/api/ai/smart-apply', {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.ADMIN_TOKEN}` },
      body: fileForm
    })
  );
  assert.equal(fileRes.status, 201);
  assert.equal((await fileRes.json()).data.items[0].email, 'jobs@filecorp.io');
  clearUploadedResume();
});

test.after(() => {
  fs.rmSync('data/test-resumes', { recursive: true, force: true });
});

test('profile: extract-text extracts structured profile from pasted AI smart content', async () => {
  resetRateLimiter();

  const badRes = await extractTextRoute.POST(
    new NextRequest('http://localhost/api/profile/extract-text', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ content: 'too short' })
    })
  );
  assert.equal(badRes.status, 400);

  const okRes = await extractTextRoute.POST(
    new NextRequest('http://localhost/api/profile/extract-text', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        content:
          'Alok Yadav\nFull Stack Developer\nalok@devmail.io | +91 9998887776\nSkills: React.js, Next.js, Node.js, PostgreSQL\nProjects\n• Job Agent: Built AI job automation\nAchievements\n• Hackathon Finalist 2024'
      })
    })
  );
  assert.equal(okRes.status, 200);
  const json = await okRes.json();
  assert.equal(json.success, true);
  assert.equal(json.data.extracted.email, 'alok@devmail.io');
  assert.ok(json.data.extracted.skills?.['React.js']);
  assert.ok(json.data.extracted.achievements?.some((a: string) => /Hackathon Finalist/.test(a)));
});

test('discover 24h filter, LinkedIn post parsers, and automation/run pre-flight', async () => {
  resetRateLimiter();

  const now = Date.now();
  assert.equal(D.isWithinLast24h(new Date(now - 2 * 3600 * 1000).toISOString(), now), true);
  assert.equal(D.isWithinLast24h(new Date(now - 48 * 3600 * 1000).toISOString(), now), false);

  const serper = D.parseSerperResults({
    organic: [
      {
        title: 'Hiring React & Node.js Developer',
        link: 'https://www.linkedin.com/posts/hr-acme_hiring-react-activity-123',
        snippet: 'Send CV to talent@acme.dev'
      },
      { title: 'Irrelevant blog', link: 'https://example.com/blog', snippet: 'text' }
    ]
  });
  assert.equal(serper.length, 1);
  assert.equal(serper[0].source, 'linkedin-post-24h');
  assert.equal(D.findEmail(serper[0].jd), 'talent@acme.dev');

  const cse = D.parseGoogleCseResults({
    items: [
      {
        title: 'MERN Stack Opening',
        link: 'https://www.linkedin.com/feed/update/urn:li:activity:999',
        snippet: 'Apply at hr@mern.io'
      }
    ]
  });
  assert.equal(cse.length, 1);
  assert.equal(cse[0].source, 'linkedin-post-24h');

  clearUploadedResume();
  const blockedRun = await automationRunRoute.POST(
    new NextRequest('http://localhost/api/automation/run', { method: 'POST', headers: authHeaders })
  );
  assert.equal(blockedRun.status, 400);

  const qUnauth = await sendQueueRoute.GET(new NextRequest('http://localhost/api/send/queue'));
  assert.equal(qUnauth.status, 401);

  const qRes = await sendQueueRoute.GET(
    new NextRequest('http://localhost/api/send/queue', { headers: authHeaders })
  );
  assert.equal(qRes.status, 200);
  const qJson = await qRes.json();
  assert.equal(qJson.success, true);
  assert.equal(qJson.data.sending, false);
  assert.ok(Array.isArray(qJson.data.pending));
});

test('settings API: GET and PUT live runtime overrides without restart', async () => {
  resetRateLimiter();

  const getRes = await settingsRoute.GET(new NextRequest('http://localhost/api/settings', { headers: authHeaders }));
  assert.equal(getRes.status, 200);
  const getJson = await getRes.json();
  assert.equal(getJson.success, true);
  assert.equal(getJson.data.mode, 'approval');

  const putRes = await settingsRoute.PUT(
    new NextRequest('http://localhost/api/settings', {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ mode: 'auto', dailyLimit: 35, sendDelaySec: 5, jobCity: 'Bengaluru' })
    })
  );
  assert.equal(putRes.status, 200);
  const putJson = await putRes.json();
  assert.equal(putJson.data.mode, 'auto');
  assert.equal(putJson.data.dailyLimit, 35);
  assert.equal(putJson.data.sendDelaySec, 5);
  assert.equal(putJson.data.jobCity, 'Bengaluru');

  // Restore defaults for subsequent tests
  await settingsRoute.PUT(
    new NextRequest('http://localhost/api/settings', {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ mode: 'approval', dailyLimit: 2, sendDelaySec: 0, jobCity: '' })
    })
  );
});

test('ai: classifyReply and computeSkillMatch handle interview, rejection, opt-out, and skill match', async () => {
  const interview = await classifyReply({
    from: 'talent@acme.io',
    subject: 'Interview invitation',
    snippet: 'We would love to schedule a call with you this week. Please share your availability.'
  });
  assert.equal(interview.category, 'INTERVIEW');

  const assessment = await classifyReply({
    from: 'hr@tech.io',
    subject: 'Coding Test',
    snippet: 'Please complete the HackerRank coding test within 48 hours.'
  });
  assert.equal(assessment.category, 'ASSESSMENT');

  const rejected = await classifyReply({
    from: 'jobs@corp.io',
    subject: 'Update on your application',
    snippet: 'Unfortunately we are not moving forward with your candidacy at this time.'
  });
  assert.equal(rejected.category, 'REJECTED');

  const optOut = await classifyReply({
    from: 'hr@spam.io',
    subject: 'Re: Application',
    snippet: 'Please remove me and do not contact this address again.'
  });
  assert.equal(optOut.category, 'OPT_OUT');

  const match = computeSkillMatch('Full Stack React & Node.js Developer', 'Looking for TypeScript and PostgreSQL skills.');
  assert.ok(match.fitScore >= 30);
  assert.ok(Array.isArray(match.matchedSkills));
  assert.ok(match.matchedSkills.length > 0);
});

test('pipeline: company-domain cooldown blocks same corporate domain but allows gmail.com', () => {
  assert.equal(P.extractCorporateDomain('hr@acme.io'), 'acme.io');
  assert.equal(P.extractCorporateDomain('recruiter@gmail.com'), null);

  P.importRecipientRows([
    { email: 'hr1@cooldowntech.io', company: 'CooldownTech', role: 'Full Stack Developer' },
    { email: 'hr2@cooldowntech.io', company: 'CooldownTech', role: 'Full Stack Developer' },
    { email: 'person1@gmail.com', company: 'Indie', role: 'Full Stack Developer' },
    { email: 'person2@gmail.com', company: 'Indie2', role: 'Full Stack Developer' }
  ]);
  const rec1 = db.prepare("SELECT id FROM recipients WHERE email='hr1@cooldowntech.io'").get() as { id: number };
  const rec2 = db.prepare("SELECT id FROM recipients WHERE email='hr2@cooldowntech.io'").get() as { id: number };
  const g1 = db.prepare("SELECT id FROM recipients WHERE email='person1@gmail.com'").get() as { id: number };
  const g2 = db.prepare("SELECT id FROM recipients WHERE email='person2@gmail.com'").get() as { id: number };

  db.prepare(
    "INSERT INTO applications(recipient_id,kind,role_type,subject,body,resume_path,status) VALUES(?,?,?,?,?,?,?)"
  ).run(rec1.id, 'apply', 'fullstack', 'Sub', 'Body', 'missing.pdf', 'SENT');
  db.prepare(
    "INSERT INTO applications(recipient_id,kind,role_type,subject,body,resume_path,status) VALUES(?,?,?,?,?,?,?)"
  ).run(g1.id, 'apply', 'fullstack', 'Sub', 'Body', 'missing.pdf', 'SENT');

  const blockedReason = P.isDomainOnCooldown('hr2@cooldowntech.io', rec2.id);
  assert.ok(blockedReason && blockedReason.includes('cooldowntech.io'));
  assert.equal(P.isDomainOnCooldown('person2@gmail.com', g2.id), null);
});

test('discover: RemoteOK and Himalayas 24h feed parsers filter by role and recency', () => {
  const now = Date.now();
  const recentIso = new Date(now - 3 * 3600 * 1000).toISOString();
  const staleIso = new Date(now - 72 * 3600 * 1000).toISOString();

  const rok = D.parseRemoteOkResults(
    [
      { legal: 'notice' } as unknown as Record<string, unknown>,
      {
        position: 'Senior Full Stack React Developer',
        company: 'RemoteCo',
        location: 'Remote',
        url: 'https://remoteok.com/l/1',
        description: 'React Node.js',
        date: recentIso,
        tags: ['react', 'node']
      },
      {
        position: 'Old Developer',
        company: 'OldCo',
        url: 'https://remoteok.com/l/2',
        date: staleIso
      }
    ],
    now
  );
  assert.equal(rok.length, 1);
  assert.equal(rok[0].source, 'remoteok');

  const him = D.parseHimalayasResults(
    {
      jobs: [
        {
          title: 'Full Stack Node.js Engineer',
          companyName: 'CloudNine',
          locationRestrictions: ['Worldwide'],
          applicationLink: 'https://himalayas.app/jobs/1',
          excerpt: 'TypeScript and React',
          pubDate: Math.floor((now - 2 * 3600 * 1000) / 1000)
        },
        {
          title: 'Account Executive',
          companyName: 'SalesCo',
          applicationLink: 'https://himalayas.app/jobs/2',
          pubDate: Math.floor((now - 2 * 3600 * 1000) / 1000)
        }
      ]
    },
    now
  );
  assert.equal(him.length, 1);
  assert.equal(him[0].source, 'himalayas');
});
