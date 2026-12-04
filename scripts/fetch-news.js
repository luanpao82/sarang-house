const { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const https = require('https');
const fs = require('fs');
const path = require('path');

const NEWS_FILE = path.join(__dirname, '..', 'public', 'news.json');
const ARCHIVE_FILE = path.join(__dirname, '..', 'public', 'news-archive.json');
const IMMIGRATION_COUNT = 2;
const FLORIDA_COUNT = 3;

// Immigration news queries
const IMMIGRATION_QUERIES = [
  'Korean American immigration policy',
  'Asian American immigrant deportation visa healthcare',
];

// Florida news relevant to residents & immigrants
const FLORIDA_QUERIES = [
  'Florida immigration law policy',
  'Florida public benefit Medicaid SNAP welfare',
  'Florida tax property insurance law',
  'Florida education school policy',
  'Florida traffic driving license law',
];

function getToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function isToday(pubDate) {
  if (!pubDate) return true; // pubDate 없으면 통과 (필터 불가)
  const d = new Date(pubDate);
  if (isNaN(d.getTime())) return true;
  const today = new Date();
  return d.getFullYear() === today.getFullYear() &&
    d.getMonth() === today.getMonth() &&
    d.getDate() === today.getDate();
}

function classifyTag(title, snippet) {
  const text = (title + ' ' + snippet).toLowerCase();
  if (text.includes('visa') || text.includes('비자')) return { tag: 'Visa', tagKr: '비자' };
  if (text.includes('medicaid') || text.includes('health') || text.includes('insurance') || text.includes('coverage'))
    return { tag: 'Healthcare', tagKr: '건강보험' };
  if (text.includes('ice') || text.includes('deport') || text.includes('enforcement') || text.includes('arrest'))
    return { tag: 'Immigration', tagKr: '이민' };
  if (text.includes('welfare') || text.includes('benefit') || text.includes('public charge') || text.includes('snap'))
    return { tag: 'Welfare', tagKr: '복지' };
  if (text.includes('law') || text.includes('bill') || text.includes('policy') || text.includes('regulation'))
    return { tag: 'Policy', tagKr: '정책' };
  if (text.includes('tax') || text.includes('property') || text.includes('insurance'))
    return { tag: 'Tax & Finance', tagKr: '세금/재정' };
  if (text.includes('school') || text.includes('education') || text.includes('student'))
    return { tag: 'Education', tagKr: '교육' };
  if (text.includes('traffic') || text.includes('driver') || text.includes('license') || text.includes('driving'))
    return { tag: 'Transportation', tagKr: '교통' };
  if (text.includes('community') || text.includes('church') || text.includes('organization'))
    return { tag: 'Community', tagKr: '커뮤니티' };
  return { tag: 'News', tagKr: '뉴스' };
}

function extractSource(url) {
  try {
    const hostname = new URL(url).hostname.replace('www.', '');
    const parts = hostname.split('.');
    if (parts.length >= 2) {
      const name = parts[parts.length - 2];
      const map = {
        'nytimes': 'The New York Times',
        'washingtonpost': 'The Washington Post',
        'npr': 'NPR',
        'kff': 'KFF',
        'cnn': 'CNN',
        'bbc': 'BBC',
        'reuters': 'Reuters',
        'apnews': 'AP News',
        'koreaherald': 'The Korea Herald',
        'koreajoongangdaily': 'Korea JoongAng Daily',
        'koreatimes': 'The Korea Times',
        'asamnews': 'AsAmNews',
        'nbcnews': 'NBC News',
        'abcnews': 'ABC News',
        'cbsnews': 'CBS News',
        'politico': 'Politico',
        'thehill': 'The Hill',
        'brookings': 'Brookings',
        'migrationpolicy': 'Migration Policy Institute',
      };
      return map[name] || hostname;
    }
    return hostname;
  } catch {
    return 'Unknown';
  }
}

function isDuplicate(existing, title) {
  const normalize = s => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const t = normalize(title);
  return existing.some(item => {
    const e = normalize(item.titleEn);
    if (e === t) return true;
    if (t.length > 20 && e.length > 20) {
      if (e.includes(t.substring(0, 30)) || t.includes(e.substring(0, 30))) return true;
    }
    return false;
  });
}

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could',
  'should', 'may', 'might', 'can', 'shall', 'to', 'of', 'in', 'for',
  'on', 'with', 'at', 'by', 'from', 'as', 'into', 'about', 'after',
  'before', 'between', 'under', 'over', 'and', 'but', 'or', 'not',
  'no', 'nor', 'so', 'yet', 'both', 'each', 'its', 'it', 'this',
  'that', 'these', 'those', 'here', 'there', 'how', 'why', 'what',
  'when', 'where', 'who', 'whom', 'which', 'new', 'says', 'say',
  'said', 'amid', 'also', 'more', 'than', 'some', 'all', 'any',
  'up', 'out', 'now', 'just', 'get', 'got', 'back',
]);

function extractKeyTerms(title) {
  return title.toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter(w => w.length > 2 && !STOP_WORDS.has(w));
}

// Check if a new title covers the same topic as any existing article
function isSameTopic(existing, title) {
  const newTerms = extractKeyTerms(title);
  if (newTerms.length === 0) return false;

  return existing.some(item => {
    const existingTerms = extractKeyTerms(item.titleEn);
    if (existingTerms.length === 0) return false;
    const overlap = newTerms.filter(t => existingTerms.includes(t));
    const overlapRatio = overlap.length / Math.min(newTerms.length, existingTerms.length);
    return overlapRatio >= 0.5;
  });
}

function fetchUrl(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        fetchUrl(res.headers.location).then(resolve).catch(reject);
        return;
      }
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve(data));
    });
    req.on('error', reject);
    req.setTimeout(15000, () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

// Playwright로 Google News URL → 실제 기사 URL 해소 (일괄 처리)
async function resolveGoogleNewsUrls(articles) {
  const needsResolve = articles.filter(a => a.url.includes('news.google.com'));
  if (needsResolve.length === 0) return;

  console.log(`\n  Resolving ${needsResolve.length} Google News URLs...`);
  const browser = await chromium.launch({
    headless: true,
    channel: 'chrome',
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });

  // 병렬 처리로 속도 향상
  await Promise.all(needsResolve.map(async (article) => {
    try {
      const page = await context.newPage();
      await page.goto(article.url, { waitUntil: 'load', timeout: 20000 });
      for (let i = 0; i < 3; i++) {
        await page.waitForTimeout(2000);
        if (!page.url().includes('news.google.com')) break;
      }
      const finalUrl = page.url();
      await page.close();
      if (!finalUrl.includes('news.google.com')) {
        article.url = finalUrl;
        try { article.source = extractSource(finalUrl); } catch {}
        console.log(`    ✓ ${article.titleEn.substring(0, 45)}... → ${new URL(finalUrl).hostname}`);
      } else {
        console.log(`    ✗ ${article.titleEn.substring(0, 45)}... (해소 실패)`);
      }
    } catch (e) {
      console.log(`    ✗ ${article.titleEn.substring(0, 45)}... (${e.message.substring(0, 30)})`);
    }
  }));

  await browser.close();
}

function parseRssItems(xml) {
  const items = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/g;
  let match;
  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1];
    const get = (tag) => {
      const m = block.match(new RegExp(`<${tag}[^>]*><!\\[CDATA\\[([\\s\\S]*?)\\]\\]><\\/${tag}>|<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`));
      return m ? (m[1] || m[2] || '').trim() : '';
    };
    const title = get('title').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
    // Google News RSS: <link/> followed by URL text
    const linkM = block.match(/<link\s*\/?>\s*(https?:\/\/[^\s<]+)/);
    const link = linkM ? linkM[1].trim() : get('link');
    const rawDesc = get('description');
    const description = rawDesc
      // First decode HTML entities so tags become real tags
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
      .replace(/&#39;/g, "'").replace(/&quot;/g, '"')
      // Then strip all HTML tags
      .replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ').trim();
    const source = get('source');
    const pubDate = get('pubDate');
    if (title && link) {
      items.push({ title, link, description, source, pubDate });
    }
  }
  return items;
}

const CLAUDE_BIN = `${process.env.HOME}/.local/bin/claude`;

// Runs the claude CLI directly (no shell, so "$" and backticks in headlines stay intact)
// and in safe mode, so the user's personal CLAUDE.md, plugins, hooks and MCP servers
// are not loaded into a job that only needs a translation.
const TRANSLATE_SYSTEM_PROMPT = 'You are a translator for a Korean American community newsletter. Always answer in Korean, and output only the JSON array that was asked for, with no other text.';
const TRANSLATE_ATTEMPTS = 2;

function runClaudeTranslate(prompt) {
  return execFileSync(
    CLAUDE_BIN,
    ['-p', prompt, '--model', 'haiku', '--safe-mode', '--tools', '',
      '--no-session-persistence', '--system-prompt', TRANSLATE_SYSTEM_PROMPT],
    { encoding: 'utf-8', timeout: 90000, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }
  ).trim();
}

function translateWithClaude(articles) {
  // Compact prompt: title only (RSS summary is just "title + source"), short JSON keys.
  const prompt = `한국계 미국인 커뮤니티(플로리다) 뉴스레터. 영어 헤드라인을 한국어로. JSON 배열만 출력(코드블록 X). 키: t=자연스러운 한국어 제목, s=2-3문장 한국어 요약(이민자에 미치는 영향 포함).
${articles.map((a, i) => `${i + 1}. ${a.titleEn}`).join('\n')}`;

  for (let attempt = 1; attempt <= TRANSLATE_ATTEMPTS; attempt++) {
    try {
      const result = runClaudeTranslate(prompt);
      const jsonMatch = result.match(/\[[\s\S]*\]/);
      if (!jsonMatch) {
        console.error(`  Translation error (attempt ${attempt}): no JSON array in response (got: ${result.slice(0, 200)})`);
        continue;
      }
      const arr = JSON.parse(jsonMatch[0]);
      if (!Array.isArray(arr) || arr.length !== articles.length) {
        console.error(`  Translation error (attempt ${attempt}): expected ${articles.length} items, got ${Array.isArray(arr) ? arr.length : typeof arr}`);
        continue;
      }
      return arr.map(o => ({
        titleKr: o.t || o.titleKr,
        summaryKr: o.s || o.summaryKr,
      }));
    } catch (e) {
      // The CLI reports most failures on stdout, so log both streams, not just the command line.
      const reason = e.code === 'ETIMEDOUT' ? 'timed out' : `exit ${e.status}`;
      const out = String(e.stdout || '').trim().slice(0, 300);
      const err = String(e.stderr || '').trim().slice(0, 300);
      console.error(`  Translation error (attempt ${attempt}): ${reason}; ${(e.message || '').split('\n')[0].slice(0, 80)}`);
      if (out) console.error(`    stdout: ${out}`);
      if (err) console.error(`    stderr: ${err}`);
    }
  }
  return null;
}

async function fetchArticles(queries, maxCount, label, allCollected, maxPerQuery = maxCount) {
  const articles = [];
  for (const query of queries) {
    if (articles.length >= maxCount) break;
    const perQueryLimit = Math.min(maxPerQuery, maxCount - articles.length);
    let addedThisQuery = 0;
    console.log(`  Searching: "${query}"...`);
    try {
      const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(query + ' when:1d')}&hl=en-US&gl=US&ceid=US:en`;
      const xml = await fetchUrl(rssUrl);
      const items = parseRssItems(xml);
      console.log(`    Found ${items.length} results`);

      for (const item of items) {
        if (articles.length >= maxCount || addedThisQuery >= perQueryLimit) break;
        if (!item.title || !item.link) continue;
        if (!isToday(item.pubDate)) continue;
        if (isDuplicate(allCollected, item.title) || isDuplicate(articles, item.title)) continue;
        if (isSameTopic(allCollected, item.title) || isSameTopic(articles, item.title)) {
          console.log(`    [SKIP] 유사 주제: ${item.title.substring(0, 50)}...`);
          continue;
        }

        const titleLower = item.title.toLowerCase();
        if (titleLower.includes('south korea') && !titleLower.includes('american') && !titleLower.includes('immigrant') && !titleLower.includes('u.s.')) continue;

        const tags = classifyTag(item.title, item.description);
        const source = item.source || extractSource(item.link);
        const titleClean = item.title.replace(/ - [^-]+$/, '');

        articles.push({
          date: getToday(),
          titleEn: titleClean,
          titleKr: titleClean,
          summaryEn: item.description || titleClean,
          summaryKr: item.description || titleClean,
          ...tags,
          url: item.link,
          source: source,
        });
        addedThisQuery++;
        console.log(`    [${label}] ${titleClean.substring(0, 55)}...`);
      }
    } catch (e) {
      console.error(`    Error: ${e.message}`);
    }
  }
  return articles;
}

(async () => {
  const today = getToday();
  console.log(`\n=== Daily News Fetch: ${today} ===`);
  console.log(`  Target: ${IMMIGRATION_COUNT} immigration + ${FLORIDA_COUNT} Florida\n`);

  // Fetch immigration news (2 articles)
  console.log('[Immigration News]');
  const immArticles = await fetchArticles(IMMIGRATION_QUERIES, IMMIGRATION_COUNT, 'IMM', []);

  // Fetch Florida news (3 articles, max 1 per query for diversity)
  console.log('\n[Florida News]');
  const flArticles = await fetchArticles(FLORIDA_QUERIES, FLORIDA_COUNT, 'FL', immArticles, 1);

  const allArticles = [...immArticles, ...flArticles];

  if (allArticles.length === 0) {
    console.log('\nNo new articles found.');
    return;
  }

  // Google News URL → 실제 기사 URL 해소
  await resolveGoogleNewsUrls(allArticles);

  // Translate to Korean using claude CLI
  console.log(`\nTranslating ${allArticles.length} articles to Korean...`);
  const translations = translateWithClaude(allArticles);
  if (translations && translations.length === allArticles.length) {
    for (let i = 0; i < allArticles.length; i++) {
      allArticles[i].titleKr = translations[i].titleKr || allArticles[i].titleKr;
      allArticles[i].summaryKr = translations[i].summaryKr || allArticles[i].summaryKr;
    }
    console.log('  Translation complete.');
  } else {
    console.log('  Translation failed, using English as fallback.');
  }

  fs.writeFileSync(NEWS_FILE, JSON.stringify(allArticles, null, 2));

  // Archive: 과거 기사 누적 저장
  let archive = [];
  try { archive = JSON.parse(fs.readFileSync(ARCHIVE_FILE, 'utf8')); } catch {}
  for (const article of allArticles) {
    if (!isDuplicate(archive, article.titleEn)) {
      archive.unshift(article);
    }
  }
  fs.writeFileSync(ARCHIVE_FILE, JSON.stringify(archive, null, 2));
  console.log(`  Archive: ${archive.length} total articles`);

  console.log(`\n==========================================`);
  console.log(`  Immigration: ${immArticles.length} / Florida: ${flArticles.length}`);
  console.log(`  Total: ${allArticles.length} articles`);
  console.log(`  File: ${NEWS_FILE}`);
  console.log(`==========================================`);
  for (const a of allArticles) {
    console.log(`  [${a.tag}] ${a.titleEn.substring(0, 60)}`);
  }
  console.log('\nDone!');
})();
