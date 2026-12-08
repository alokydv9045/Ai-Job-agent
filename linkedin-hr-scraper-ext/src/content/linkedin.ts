import type { ExtMessage, RawPostPayload } from '../shared/types';

const seenElements = new WeakSet<Element>();
const queue: RawPostPayload[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let pillEl: HTMLDivElement | null = null;

function detectSourcePage(): RawPostPayload['sourcePage'] {
  const p = location.pathname;
  if (p.includes('/jobs')) return 'jobs';
  if (p.includes('/search')) return 'search';
  if (p.includes('/feed/update') || p.includes('/posts')) return 'activity';
  return 'feed';
}

function cleanLink(raw: string): string {
  try {
    const u = new URL(raw, location.origin);
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'trk', 'refId']) {
      u.searchParams.delete(k);
    }
    return u.toString();
  } catch {
    return raw;
  }
}

function extractPost(el: Element): RawPostPayload | null {
  const textEl =
    el.querySelector('.feed-shared-update-v2__description, .update-components-text, .jobs-description-content__text') ||
    el;
  const commentTexts = [...el.querySelectorAll('.comments-comment-item__main-content, .comments-comment-texteditor')]
    .slice(0, 3)
    .map(c => (c.textContent || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' ');
  const text = `${(textEl.textContent || '').replace(/\s+/g, ' ').trim()} ${commentTexts}`.trim();
  if (text.length < 40) return null;

  const urn = el.getAttribute('data-urn') || el.getAttribute('data-id') || '';
  const timeAnchor = el.querySelector('a[href*="/feed/update/"], a[href*="/jobs/view/"]') as HTMLAnchorElement | null;
  const postUrl = urn
    ? `https://www.linkedin.com/feed/update/${urn}/`
    : timeAnchor?.href
      ? cleanLink(timeAnchor.href)
      : location.href;

  const authorEl = el.querySelector('.update-components-actor__name span[aria-hidden="true"], .update-components-actor__title');
  const headlineEl = el.querySelector('.update-components-actor__description, .update-components-actor__sub-description');
  const companyEl = el.querySelector('.job-card-container__primary-description, .artdeco-entity-lockup__subtitle');
  const authorName = (authorEl?.textContent || '').replace(/\s+/g, ' ').trim();
  const authorHeadline = (headlineEl?.textContent || '').replace(/\s+/g, ' ').trim();
  const companyHint = (companyEl?.textContent || '').replace(/\s+/g, ' ').trim();

  const links: string[] = [];
  for (const a of el.querySelectorAll('a[href]')) {
    const href = (a as HTMLAnchorElement).href;
    if (!href || href.startsWith('mailto:') || href.includes('linkedin.com/in/') || href.includes('linkedin.com/company/')) {
      continue;
    }
    if (/greenhouse\.io|lever\.co|ashbyhq\.com|workday|forms\.gle|careers|jobs|apply|linkedin\.com\/jobs\/view/i.test(href)) {
      links.push(cleanLink(href));
    }
  }

  return {
    urn,
    postUrl,
    authorName,
    authorHeadline,
    companyHint,
    text: text.slice(0, 3000),
    applyLinks: [...new Set(links)].slice(0, 3),
    sourcePage: detectSourcePage()
  };
}

function flushBatch() {
  flushTimer = null;
  if (!queue.length) return;
  const batch = queue.splice(0, 4);
  void chrome.runtime.sendMessage({ type: 'PROCESS_POST_BATCH', posts: batch } satisfies ExtMessage).catch(() => {});
  if (queue.length) {
    flushTimer = setTimeout(flushBatch, 500);
  }
}

function enqueuePost(el: Element) {
  if (seenElements.has(el)) return;
  seenElements.add(el);
  const payload = extractPost(el);
  if (!payload) return;
  queue.push(payload);
  if (!flushTimer) {
    flushTimer = setTimeout(flushBatch, 450);
  }
}

function ensurePill(total = 0) {
  if (!pillEl) {
    pillEl = document.createElement('div');
    pillEl.id = 'ai-hr-scraper-pill';
    Object.assign(pillEl.style, {
      position: 'fixed',
      bottom: '16px',
      right: '16px',
      zIndex: '99999',
      background: '#064e3b',
      color: '#ecfdf5',
      border: '1px solid #10b981',
      borderRadius: '999px',
      padding: '6px 12px',
      fontSize: '12px',
      fontWeight: '600',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      boxShadow: '0 4px 14px rgba(0,0,0,0.35)',
      pointerEvents: 'none'
    });
    document.body.appendChild(pillEl);
  }
  pillEl.textContent = `AI HR Scraper: ${total} leads`;
}

const io = new IntersectionObserver(
  entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        enqueuePost(entry.target);
        io.unobserve(entry.target);
      }
    }
  },
  { rootMargin: '300px', threshold: 0.01 }
);

function scanCards(root: ParentNode = document) {
  const cards = root.querySelectorAll(
    'div.feed-shared-update-v2, div.occludable-update, [data-urn^="urn:li:activity"], li.reusable-search__result-container, div.job-card-container, div.jobs-search__results-list li, [role="article"], article'
  );
  for (const card of cards) {
    if (!seenElements.has(card)) io.observe(card);
  }
}

const mo = new MutationObserver(mutations => {
  for (const m of mutations) {
    for (const node of m.addedNodes) {
      if (node instanceof Element) scanCards(node);
    }
  }
});

chrome.runtime.onMessage.addListener((msg: ExtMessage) => {
  if (msg.type === 'LEADS_UPDATED') {
    ensurePill(msg.total);
  } else if (msg.type === 'SCAN_NOW') {
    const cards = document.querySelectorAll(
      'div.feed-shared-update-v2, div.occludable-update, [data-urn^="urn:li:activity"], li.reusable-search__result-container, div.job-card-container, div.jobs-search__results-list li, [role="article"], article'
    );
    for (const card of cards) {
      const payload = extractPost(card);
      if (payload) queue.push(payload);
    }
    flushBatch();
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.ext_settings?.newValue) {
    const show = (changes.ext_settings.newValue as { showFloatingPill?: boolean }).showFloatingPill !== false;
    if (!show && pillEl) {
      pillEl.remove();
      pillEl = null;
    } else if (show && !pillEl) {
      void chrome.runtime.sendMessage({ type: 'GET_STATE' } satisfies ExtMessage).then((res: { leads?: unknown[] }) => {
        ensurePill(res?.leads?.length || 0);
      }).catch(() => {});
    }
  }
});

window.addEventListener('pagehide', () => {
  io.disconnect();
  mo.disconnect();
});

scanCards();
mo.observe(document.body, { childList: true, subtree: true });
void chrome.runtime.sendMessage({ type: 'GET_STATE' } satisfies ExtMessage).then((res: { leads?: unknown[]; settings?: { showFloatingPill?: boolean } }) => {
  if (res?.settings?.showFloatingPill !== false) {
    ensurePill(res?.leads?.length || 0);
  }
}).catch(() => {});
