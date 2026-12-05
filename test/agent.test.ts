process.env.DB_FILE = ':memory:';
process.env.NODE_ENV = 'test';
process.env.DAILY_LIMIT = '2';
process.env.ADMIN_TOKEN = 'test-secret-token';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { NextRequest } from 'next/server';

const { validate, unknownSkills } = await import('../src/services/guard');
const P = await import('../src/services/pipeline');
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

test('pipeline: draftAll respects role summary, BCA only, no MCA, dedupe, daily cap', async () => {
  P.importRecipients('a@x.com, Acme, Backend Developer\nb@x.com, Beta, React Developer\nc@x.com, Gamma, MERN Developer');
  const r = await P.draftAll();
  assert.equal(r.made, 2);
  assert.equal(r.blocked, 0);
  const rows = db.prepare('SELECT * FROM applications').all() as Array<{ body: string; resume_path: string }>;
  assert.ok(rows.every(x => /BCA Graduate/.test(x.body) && !/MCA|Master/i.test(x.body) && fs.existsSync(x.resume_path)));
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
  assert.deepEqual(healthJson.data, { ok: true });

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
