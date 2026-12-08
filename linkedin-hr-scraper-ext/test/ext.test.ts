import test from 'node:test';
import assert from 'node:assert/strict';
import { corporateDomainOf, extractEmails, isDraftSafe } from '../src/shared/guardrails';
import { buildMailtoUrl, escapeHtml, safeUrl } from '../src/shared/sanitize';
import { leadsToCsv } from '../src/shared/export';
import { heuristicAnalyzePost, passesPreFilter } from '../src/ai/filter';
import { DEFAULT_SETTINGS, type RawPostPayload } from '../src/shared/types';

test('guardrails: extracts standard & obfuscated emails and skips noise', () => {
  const text = 'Send CV to hr [at] acmetech [dot] io or careers@beta.com. Ignore noreply@linkedin.com and logo.png';
  const emails = extractEmails(text);
  assert.deepEqual(emails, ['hr@acmetech.io', 'careers@beta.com']);
  assert.equal(corporateDomainOf('hr@acmetech.io'), 'acmetech.io');
  assert.equal(corporateDomainOf('recruiter@gmail.com'), null);
});

test('guardrails: blocks MCA and unverified skills', () => {
  const skills = DEFAULT_SETTINGS.profile.skills;
  assert.equal(isDraftSafe('I hold a BCA and build with React.js and Node.js.', skills), true);
  assert.equal(isDraftSafe('I completed MCA and know React.js.', skills), false);
  assert.equal(isDraftSafe('I build systems in Rust and Go.', skills), false);
});

test('filter & heuristic analyzer: accepts matching MERN post and rejects Senior 7+ yrs', () => {
  const goodPost: RawPostPayload = {
    urn: 'urn:li:activity:1',
    postUrl: 'https://www.linkedin.com/feed/update/urn:li:activity:1/',
    authorName: 'Priya Sharma',
    authorHeadline: 'HR at AcmeTech',
    companyHint: 'AcmeTech',
    text: 'We are hiring a Full Stack Developer (1-2 years) in Noida/Remote with React.js, Node.js, TypeScript, and MongoDB. Share CV at talent@acmetech.io',
    applyLinks: [],
    sourcePage: 'feed'
  };
  assert.equal(passesPreFilter(goodPost, DEFAULT_SETTINGS), true);
  const lead = heuristicAnalyzePost(goodPost, DEFAULT_SETTINGS);
  assert.ok(lead);
  assert.equal(lead.email, 'talent@acmetech.io');
  assert.ok(lead.aiFitScore >= DEFAULT_SETTINGS.minScore);
  assert.ok(lead.matchedSkills.includes('React.js'));

  const seniorPost: RawPostPayload = {
    ...goodPost,
    urn: 'urn:li:activity:2',
    text: 'Hiring Director of Engineering (12+ years) in React.js. Email hr@bigco.io'
  };
  assert.equal(passesPreFilter(seniorPost, DEFAULT_SETTINGS), false);
});

test('export: leadsToCsv escapes commas and quotes properly', () => {
  const csv = leadsToCsv([
    {
      id: '1',
      postHash: 'h1',
      email: 'hr@acme.io',
      postUrl: 'https://linkedin.com/feed/update/1',
      applyLink: '',
      company: 'Acme, Inc.',
      roleTitle: 'Full Stack "MERN" Dev',
      location: 'Remote',
      workMode: 'Remote',
      experienceRequired: '1-2 yrs',
      matchedSkills: ['React.js', 'Node.js'],
      aiFitScore: 85,
      aiCategory: 'DIRECT_HIRING',
      aiReason: 'Strong match',
      aiEmailSubject: 'Application',
      aiEmailBody: 'Hello',
      aiDmPitch: 'Hi',
      snippet: 'Hiring',
      authorName: 'HR',
      capturedAt: '2026-12-06T00:00:00Z'
    }
  ]);
  assert.ok(csv.includes('"Acme, Inc."'));
  assert.ok(csv.includes('"Full Stack ""MERN"" Dev"'));
});

test('sanitize: escapeHtml, safeUrl, and buildMailtoUrl prevent XSS and bad protocols', () => {
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  assert.equal(safeUrl('https://linkedin.com/feed/update/1'), 'https://linkedin.com/feed/update/1');
  assert.equal(safeUrl('javascript:alert(1)'), '#');
  const mailto = buildMailtoUrl('hr@acme.io', 'Hello', 'Body');
  assert.ok(mailto.startsWith('mailto:hr%40acme.io?'));
  assert.ok(mailto.includes('subject=Hello'));
});
