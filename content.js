/**
 * X Velocity Rocket - ISOLATED world content script
 * Supports BOTH 2026 X new Tailwind UI (x-web, zero data-testid) AND legacy X / pro.x.com.
 * Uses 3-layer extraction:
 *   1. GraphQL / API cache from inject.js (exact views/bookmarks even when hidden in UI)
 *   2. Multi-language DOM [role="group"] & button aria-label parser (works on SSR & translated pages)
 *   3. 64-bit Twitter Snowflake ID exact millisecond timestamp math
 */
(() => {
  if (window.__XVR_CONTENT_LOADED__) return;
  window.__XVR_CONTENT_LOADED__ = true;

  const TWITTER_EPOCH = 1288834974657n;
  const CHANNEL = 'XVR_TWEET_DATA_V1';
  const SYNC_REQ = 'XVR_REQUEST_SYNC_V1';
  const STATS_CHANNEL = 'XVR_STATS_V1';

  let mainStats = { apiHits: 0, cachedCount: 0, seenUrls: [] };

  const DEFAULT_SETTINGS = {
    enabled: true,
    rocketThreshold: 1000,   // 🚀 >= 1,000 / h
    fireThreshold: 10000,    // 🔥 >= 10,000 / h
    showBookmarks: true,
    showLeaderboard: true,
    leaderboardOpen: false,
    hideAds: true
  };

  let settings = { ...DEFAULT_SETTINGS };

  // Map<tweetId, Metrics> from GraphQL/API hook
  const apiStore = new Map();
  // Map<tweetId, MergedMetrics> for leaderboard & tooltip lookup
  const mergedStore = new Map();
  // WeakMap<HTMLElement, string> tracking last rendered signature per badge
  let scanScheduled = false;
  let tooltipEl = null;
  let tooltipHideTimer = null;
  let dockEl = null;
  let leaderboardTimer = null;

  // ---------------------------------------------------------------------------
  // 1. Settings sync
  // ---------------------------------------------------------------------------
  function loadSettings() {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        chrome.storage.local.get(DEFAULT_SETTINGS, (res) => {
          settings = { ...DEFAULT_SETTINGS, ...res };
          applyVisibility();
          scheduleScan(true);
        });
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area !== 'local') return;
          for (const [k, v] of Object.entries(changes)) {
            if (k in DEFAULT_SETTINGS) settings[k] = v.newValue;
          }
          applyVisibility();
          scheduleScan(true);
        });
      }
    } catch (_) {}
  }

  function saveSetting(patch) {
    Object.assign(settings, patch);
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set(patch);
      }
    } catch (_) {}
  }

  // ---------------------------------------------------------------------------
  // 2. Receive API data from MAIN world inject.js
  // ---------------------------------------------------------------------------
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data) return;
    if (e.data.type === STATS_CHANNEL) {
      mainStats = {
        apiHits: e.data.apiHits || 0,
        cachedCount: e.data.cachedCount || 0,
        seenUrls: Array.isArray(e.data.seenUrls) ? e.data.seenUrls : []
      };
      return;
    }
    if (e.data.type !== CHANNEL) return;
    const items = e.data.items;
    if (!Array.isArray(items) || !items.length) return;
    let changed = false;
    for (const item of items) {
      if (!item || !item.id) continue;
      const prev = apiStore.get(item.id);
      if (!prev || item.views !== prev.views || item.bookmarks !== prev.bookmarks) {
        apiStore.set(item.id, item);
        changed = true;
      }
    }
    if (changed) scheduleScan(false);
  });

  // Expose live diagnostics to extension popup
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (!msg || msg.type !== 'XVR_GET_STATUS') return;
        requestInitialSync();
        const articles = [...document.querySelectorAll('article')];
        const badges = document.querySelectorAll('.xvr-badge');
        const firstArt = articles[0];
        const sampleGroups = firstArt
          ? getOwnElements(firstArt, '[role="group"]').map(g => g.getAttribute('aria-label') || '').filter(Boolean)
          : [];
        const sampleLinks = firstArt
          ? getOwnElements(firstArt, 'a[href*="/status/"]').slice(0, 2).map(a => a.getAttribute('href'))
          : [];
        sendResponse({
          ok: true,
          url: location.pathname,
          articles: articles.length,
          badges: badges.length,
          apiCached: apiStore.size,
          apiHits: mainStats.apiHits,
          seenUrls: mainStats.seenUrls,
          sampleGroups,
          sampleLinks
        });
        return true;
      });
    }
  } catch (_) {}

  // Request replay of any API payloads captured before content.js booted
  function requestInitialSync() {
    try {
      window.postMessage({ type: SYNC_REQ }, '*');
    } catch (_) {}
  }

  // ---------------------------------------------------------------------------
  // 3. Utilities: Snowflake math, number formatting, multi-lang DOM parsing
  // ---------------------------------------------------------------------------
  function snowflakeToMs(idStr) {
    try {
      if (!idStr || !/^\d{15,22}$/.test(String(idStr))) return 0;
      return Number((BigInt(idStr) >> 22n) + TWITTER_EPOCH);
    } catch (_) {
      return 0;
    }
  }

  function parseHumanNumber(raw) {
    if (raw === null || raw === undefined) return null;
    const s = String(raw).trim().replace(/,/g, '').replace(/\s+/g, '');
    if (!s) return null;
    const m = s.match(/^(\d+(?:\.\d+)?)(万|萬|亿|億|千|k|m|b|만|억)?$/i);
    if (!m) return null;
    let num = parseFloat(m[1]);
    const unit = (m[2] || '').toLowerCase();
    if (unit === 'k' || unit === '千') num *= 1e3;
    else if (unit === '万' || unit === '萬' || unit === '만') num *= 1e4;
    else if (unit === 'm') num *= 1e6;
    else if (unit === '亿' || unit === '億' || unit === '억') num *= 1e8;
    else if (unit === 'b') num *= 1e9;
    return Math.round(num);
  }

  function formatCompact(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return '0';
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
    if (n >= 10_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
    return String(Math.round(n));
  }

  function formatVelocity(vph) {
    if (!Number.isFinite(vph) || vph < 0) return '0/h';
    if (vph >= 1_000_000) return `${(vph / 1_000_000).toFixed(1)}M/h`;
    if (vph >= 10_000) return `${(vph / 1_000).toFixed(1).replace(/\.0$/, '')}k/h`;
    if (vph >= 1_000) return `${(vph / 1_000).toFixed(1)}k/h`;
    return `${Math.round(vph)}/h`;
  }

  function formatAge(ageMs) {
    const mins = Math.max(1, Math.floor(ageMs / 60000));
    if (mins < 60) return `${mins} 分钟前`;
    const hrs = Math.floor(mins / 60);
    const remM = mins % 60;
    if (hrs < 24) return remM > 0 ? `${hrs} 小时 ${remM} 分前` : `${hrs} 小时前`;
    const days = Math.floor(hrs / 24);
    const remH = hrs % 24;
    return remH > 0 ? `${days} 天 ${remH} 小时前` : `${days} 天前`;
  }

  function getTier(vph) {
    const fire = Number(settings.fireThreshold) || 10000;
    const rocket = Number(settings.rocketThreshold) || 1000;
    if (vph >= fire) return { key: 'fire', emoji: '🔥', label: '爆款起飞' };
    if (vph >= rocket) return { key: 'rocket', emoji: '🚀', label: '热度飙升' };
    return { key: 'seed', emoji: '🌱', label: '常规流速' };
  }

  // Parse multi-language aria-label from [role="group"] or individual action buttons
  // e.g. "48 回复、59 转帖、399 点赞、702 书签、51123 次观看"
  // e.g. "48 replies, 59 reposts, 399 likes, 702 bookmarks, 51123 views"
  function parseMetricsFromAria(str) {
    if (!str) return {};
    const out = {};
    const numPat = '(\\d[\\d,\\.]*(?:[万萬亿億千kKmMbB만억])?)';

    const matchFirst = (re) => {
      const m = str.match(re);
      return m ? parseHumanNumber(m[1]) : null;
    };

    const views = matchFirst(
      new RegExp(`${numPat}\\s*(?:次观看|次觀看|次浏览|次瀏覽|浏览|瀏覽|views?|impressions?|件の表示|回表示|조회)`, 'i')
    );
    const bookmarks = matchFirst(
      new RegExp(`${numPat}\\s*(?:次加入书签|次加入書籤|书签|書籤|bookmarks?|ブックマーク|북마크)`, 'i')
    );
    const likes = matchFirst(
      new RegExp(`${numPat}\\s*(?:次点赞|次點讚|点赞|點讚|喜欢|喜歡|likes?|いいね|마음에\\s*듦)`, 'i')
    );
    const retweets = matchFirst(
      new RegExp(`${numPat}\\s*(?:次转帖|次轉貼|次转发|次轉發|转帖|轉貼|转推|轉推|转发|轉發|reposts?|retweets?|リポスト|재게시)`, 'i')
    );
    const replies = matchFirst(
      new RegExp(`${numPat}\\s*(?:条回复|條回覆|回复|回覆|replies|reply|件の返信|답글)`, 'i')
    );

    if (views !== null) out.views = views;
    if (bookmarks !== null) out.bookmarks = bookmarks;
    if (likes !== null) out.likes = likes;
    if (retweets !== null) out.retweets = retweets;
    if (replies !== null) out.replies = replies;
    return out;
  }

  // ---------------------------------------------------------------------------
  // 4. Extract tweet identity & metrics from DOM + API cache
  // ---------------------------------------------------------------------------
  function getOwnElements(article, selector) {
    const list = article.querySelectorAll(selector);
    const own = [];
    for (let i = 0; i < list.length; i++) {
      if (list[i].closest('article') === article) own.push(list[i]);
    }
    return own;
  }

  function isPromotedArticle(article) {
    // Check explicit ad marker inside top header only (never match tweet body text)
    const ownSpans = getOwnElements(article, 'span');
    const aRect = article.getBoundingClientRect();
    for (let i = 0; i < ownSpans.length && i < 24; i++) {
      const sp = ownSpans[i];
      const txt = (sp.textContent || '').trim();
      if (txt === '广告' || txt === '廣告' || txt === 'Ad' || txt === 'Promoted' || txt === 'プロモーション' || txt === '광고') {
        const r = sp.getBoundingClientRect();
        if (r.height > 0 && (r.top - aRect.top) < 80) return true;
      }
    }
    return false;
  }

  function extractTweetInfo(article) {
    const isNested = Boolean(article.parentElement && article.parentElement.closest('article'));

    // Find tweet ID from own /status/<id> links
    const ownLinks = getOwnElements(article, 'a[href*="/status/"]');
    let tweetId = null;
    let screenNameFromUrl = '';
    let statusLinkEl = null;

    for (const a of ownLinks) {
      const href = a.getAttribute('href') || '';
      // Skip analytics/photo/video/likes sub-links if we can find the main status link first
      const m = href.match(/^\/([^/]+)\/status\/(\d+)(?:\/|$)/);
      if (m) {
        if (!tweetId) {
          tweetId = m[2];
          screenNameFromUrl = m[1];
          statusLinkEl = a;
        }
        if (/^\/[^/]+\/status\/\d+$/.test(href) && (a.querySelector('time') || a.innerText.trim().length <= 28)) {
          tweetId = m[2];
          screenNameFromUrl = m[1];
          statusLinkEl = a;
          break;
        }
      }
    }

    // Fallback for focal tweet on status detail page
    if (!tweetId && !isNested) {
      const urlMatch = location.pathname.match(/^\/([^/]+)\/status\/(\d+)/);
      if (urlMatch) {
        // Only apply if this is the first article on status page
        const firstArt = document.querySelector('article');
        if (firstArt === article) {
          screenNameFromUrl = urlMatch[1];
          tweetId = urlMatch[2];
        }
      }
    }

    if (!tweetId) return null;

    const apiData = apiStore.get(tweetId) || null;
    if (settings.hideAds && (apiData?.isPromoted || (!isNested && isPromotedArticle(article)))) {
      return null;
    }

    // Parse DOM metrics (works on SSR / initial render / new x-web / legacy X)
    const domMetrics = {};

    // A) Inspect ALL own [role="group"] elements (skips video player group="视频" cleanly!)
    const groups = getOwnElements(article, '[role="group"]');
    for (const g of groups) {
      const aria = g.getAttribute('aria-label');
      if (aria) {
        const parsed = parseMetricsFromAria(aria);
        Object.assign(domMetrics, parsed);
      }
    }

    // B) Fallback: inspect own buttons / analytics links
    if (domMetrics.views === undefined) {
      const analyticsLink = getOwnElements(article, 'a[href*="/analytics"]')[0];
      if (analyticsLink) {
        const ariaParsed = parseMetricsFromAria(analyticsLink.getAttribute('aria-label') || '');
        if (ariaParsed.views !== undefined) domMetrics.views = ariaParsed.views;
        else {
          const txtNum = parseHumanNumber(analyticsLink.innerText);
          if (txtNum !== null) domMetrics.views = txtNum;
        }
      }
    }

    if (domMetrics.views === undefined) {
      const ownButtons = getOwnElements(article, 'button[aria-label], a[aria-label]');
      for (const b of ownButtons) {
        const aria = b.getAttribute('aria-label') || '';
        const parsed = parseMetricsFromAria(aria);
        if (parsed.views !== undefined && domMetrics.views === undefined) domMetrics.views = parsed.views;
        if (parsed.bookmarks !== undefined && domMetrics.bookmarks === undefined) domMetrics.bookmarks = parsed.bookmarks;
        if (parsed.likes !== undefined && domMetrics.likes === undefined) domMetrics.likes = parsed.likes;
        if (parsed.retweets !== undefined && domMetrics.retweets === undefined) domMetrics.retweets = parsed.retweets;
        if (parsed.replies !== undefined && domMetrics.replies === undefined) domMetrics.replies = parsed.replies;
      }
    }

    // C) Fallback: status detail primary tweet views link ("5.1万 浏览" / "51.1K Views")
    if (domMetrics.views === undefined) {
      for (const a of ownLinks) {
        const txt = (a.innerText || '').replace(/\s+/g, ' ').trim();
        const parsed = parseMetricsFromAria(txt);
        if (parsed.views !== undefined) {
          domMetrics.views = parsed.views;
          break;
        }
      }
    }

    // Choose best views (prefer larger / API exact value)
    const views = (apiData?.views && apiData.views > 0)
      ? Math.max(apiData.views, domMetrics.views || 0)
      : (domMetrics.views ?? null);

    if (!views || views <= 0) return null;

    // Exact creation timestamp: API > <time datetime> > 64-bit Snowflake ID math
    let createdMs = apiData?.createdMs || 0;
    if (!createdMs) {
      const timeEl = getOwnElements(article, 'time[datetime]')[0];
      if (timeEl) {
        const parsed = Date.parse(timeEl.getAttribute('datetime') || '');
        if (!Number.isNaN(parsed)) createdMs = parsed;
      }
    }
    if (!createdMs) {
      createdMs = snowflakeToMs(tweetId);
    }
    if (!createdMs) return null;

    const ageMs = Math.max(60_000, Date.now() - createdMs); // floor at 1 min to prevent infinity
    const hours = ageMs / 3_600_000;
    const velocity = views / hours;

    const likes = apiData?.likes ?? domMetrics.likes ?? null;
    const retweets = apiData?.retweets ?? domMetrics.retweets ?? null;
    const replies = apiData?.replies ?? domMetrics.replies ?? null;
    const bookmarks = apiData?.bookmarks ?? domMetrics.bookmarks ?? null;

    // Author & snippet for leaderboard
    const screenName = apiData?.screenName || screenNameFromUrl || '';
    let name = apiData?.name || '';
    if (!name) {
      const firstText = (article.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
      name = firstText.find(t => !t.startsWith('@') && t !== '已置顶' && t !== 'Pinned' && t.length <= 40) || screenName;
    }
    let text = apiData?.text || '';
    if (!text) {
      const textEl = getOwnElements(article, '[data-testid="tweetText"], div[dir="auto"][lang]')[0];
      text = (textEl?.innerText || article.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    }

    const merged = {
      id: tweetId,
      isNested,
      views,
      likes,
      retweets,
      replies,
      bookmarks,
      createdMs,
      ageMs,
      velocity,
      screenName,
      name,
      text,
      source: apiData?.views ? 'API' : 'DOM',
      statusLinkEl
    };

    mergedStore.set(tweetId, merged);
    return merged;
  }

  // ---------------------------------------------------------------------------
  // 5. Find safe mount point (zero conflict with XHunt left-avatar badge!)
  // ---------------------------------------------------------------------------
  function findMountTarget(article, info) {
    // A) Outer tweet: mount in the top-right action container right before `...` (or Grok button)
    if (!info.isNested) {
      // 1. Legacy caret or new x-web "更多" / "More" button
      const ownButtons = getOwnElements(article, 'button, [role="button"]');
      const aRect = article.getBoundingClientRect();
      let moreBtn = null;

      for (const b of ownButtons) {
        const tid = b.getAttribute('data-testid');
        const aria = (b.getAttribute('aria-label') || '').trim();
        if (
          tid === 'caret' ||
          /^(more|更多|更多的|もっと見る|더 보기|更多操作|more options)$/i.test(aria)
        ) {
          const r = b.getBoundingClientRect();
          if (r.width > 0 && (r.top - aRect.top) < 120) {
            moreBtn = b;
            break;
          }
        }
      }

      // Geometric fallback (100% immune to any language / Google Translate rewrite)
      if (!moreBtn && aRect.width > 200) {
        for (const b of ownButtons) {
          const r = b.getBoundingClientRect();
          if (
            r.width >= 20 && r.width <= 48 &&
            r.height >= 20 && r.height <= 48 &&
            (r.top - aRect.top) >= -16 && (r.top - aRect.top) <= 84 &&
            (aRect.right - r.right) <= 40
          ) {
            moreBtn = b;
            break;
          }
        }
      }

      if (moreBtn && moreBtn.parentElement) {
        // Walk up 1 level if wrapped tightly around single button inside a flex-row right cluster
        let container = moreBtn.parentElement;
        if (
          container.parentElement &&
          container.parentElement !== article &&
          getComputedStyle(container.parentElement).display.includes('flex') &&
          getComputedStyle(container.parentElement).flexDirection === 'row' &&
          container.children.length === 1 &&
          container.parentElement.children.length <= 3 &&
          !getComputedStyle(container.parentElement).justifyContent.includes('between')
        ) {
          container = container.parentElement;
        }
        return { container, beforeNode: container.firstElementChild, mode: 'outer-caret' };
      }
    }

    // B) Nested quoted tweet (or outer fallback): mount on right edge of header flex row
    if (info.statusLinkEl) {
      let cur = info.statusLinkEl.parentElement;
      for (let depth = 0; depth < 6 && cur && cur !== article; depth++) {
        const cs = getComputedStyle(cur);
        if (cs.display.includes('flex') && cs.flexDirection === 'row') {
          const r = cur.getBoundingClientRect();
          const ar = article.getBoundingClientRect();
          if (r.width >= ar.width * 0.55) {
            return { container: cur, beforeNode: null, mode: 'header-end' };
          }
        }
        cur = cur.parentElement;
      }
    }

    // C) Final fallback: first horizontal flex row inside article
    const flexDivs = getOwnElements(article, 'div');
    for (let i = 0; i < Math.min(flexDivs.length, 20); i++) {
      const d = flexDivs[i];
      const cs = getComputedStyle(d);
      if (cs.display.includes('flex') && cs.flexDirection === 'row' && cs.justifyContent.includes('between')) {
        return { container: d, beforeNode: null, mode: 'header-end' };
      }
    }

    return null;
  }

  // ---------------------------------------------------------------------------
  // 6. Render badge + optional bookmark count
  // ---------------------------------------------------------------------------
  function renderBadge(article, info) {
    const tier = getTier(info.velocity);
    const labelText = `${tier.emoji} ${formatVelocity(info.velocity)}`;
    const sig = `${info.id}|${tier.key}|${labelText}|${info.views}|${info.bookmarks ?? ''}`;

    let badge = getOwnElements(article, '.xvr-badge')[0];
    if (badge) {
      if (badge.dataset.xvrSig === sig) return;
      badge.dataset.xvrSig = sig;
      badge.dataset.xvrId = info.id;
      badge.className = `xvr-badge xvr-tier-${tier.key}${info.isNested ? ' xvr-badge-quote' : ''}`;
      badge.textContent = labelText;
      return;
    }

    const mount = findMountTarget(article, info);
    if (!mount || !mount.container) return;

    badge = document.createElement('span');
    badge.className = `xvr-badge xvr-tier-${tier.key}${info.isNested ? ' xvr-badge-quote' : ''}`;
    badge.dataset.xvrId = info.id;
    badge.dataset.xvrSig = sig;
    badge.textContent = labelText;

    // Prevent clicking badge from navigating into tweet
    badge.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      showTooltip(badge, info.id);
    });
    badge.addEventListener('mouseenter', () => showTooltip(badge, info.id));
    badge.addEventListener('mouseleave', scheduleHideTooltip);

    if (mount.mode === 'header-end') {
      badge.classList.add('xvr-push-right');
      mount.container.appendChild(badge);
    } else if (mount.beforeNode && mount.beforeNode.parentElement === mount.container) {
      mount.container.insertBefore(badge, mount.beforeNode);
    } else {
      mount.container.prepend(badge);
    }
  }

  function renderBookmarkCount(article, info) {
    if (!settings.showBookmarks || info.isNested || !info.bookmarks || info.bookmarks <= 0) return;
    // Find own bookmark button
    const ownButtons = getOwnElements(article, 'button');
    let bmBtn = null;
    for (const b of ownButtons) {
      const tid = b.getAttribute('data-testid');
      const aria = (b.getAttribute('aria-label') || '').toLowerCase();
      if (
        tid === 'bookmark' ||
        tid === 'removeBookmark' ||
        aria === '书签' ||
        aria === '書籤' ||
        aria === 'bookmark' ||
        aria.includes('加入书签') ||
        aria.includes('bookmark')
      ) {
        bmBtn = b;
        break;
      }
    }
    if (!bmBtn) return;

    // Only inject if X didn't already show a visible number inside the bookmark button
    const existing = bmBtn.querySelector('.xvr-bm-count');
    if (existing) {
      const next = formatCompact(info.bookmarks);
      if (existing.textContent !== next) existing.textContent = next;
      return;
    }

    const rawText = (bmBtn.innerText || '').trim();
    if (rawText.length > 0) return;

    const span = document.createElement('span');
    span.className = 'xvr-bm-count';
    span.textContent = formatCompact(info.bookmarks);
    bmBtn.appendChild(span);
  }

  // ---------------------------------------------------------------------------
  // 7. Rich Hover Tooltip (Velocity + Bookmark Rate + Engagement Rate)
  // ---------------------------------------------------------------------------
  function ensureTooltip() {
    if (tooltipEl && document.body.contains(tooltipEl)) return tooltipEl;
    tooltipEl = document.createElement('div');
    tooltipEl.className = 'xvr-tooltip';
    tooltipEl.style.display = 'none';
    tooltipEl.addEventListener('mouseenter', () => {
      if (tooltipHideTimer) {
        clearTimeout(tooltipHideTimer);
        tooltipHideTimer = null;
      }
    });
    tooltipEl.addEventListener('mouseleave', scheduleHideTooltip);
    document.body.appendChild(tooltipEl);
    return tooltipEl;
  }

  function scheduleHideTooltip() {
    if (tooltipHideTimer) clearTimeout(tooltipHideTimer);
    tooltipHideTimer = setTimeout(() => {
      if (tooltipEl) tooltipEl.style.display = 'none';
    }, 160);
  }

  function showTooltip(anchorEl, tweetId) {
    const info = mergedStore.get(tweetId);
    if (!info) return;
    if (tooltipHideTimer) {
      clearTimeout(tooltipHideTimer);
      tooltipHideTimer = null;
    }

    const tip = ensureTooltip();
    const tier = getTier(info.velocity);
    const bmRate = (info.bookmarks !== null && info.views > 0)
      ? ((info.bookmarks / info.views) * 100)
      : null;
    const totalEng = (info.likes || 0) + (info.retweets || 0) + (info.replies || 0) + (info.bookmarks || 0);
    const engRate = info.views > 0 && totalEng > 0 ? ((totalEng / info.views) * 100) : null;
    const isHighBm = bmRate !== null && bmRate >= 1.0;

    tip.innerHTML = `
      <div class="xvr-tip-head">
        <span class="xvr-tip-tier xvr-tier-${tier.key}">${tier.emoji} ${tier.label}</span>
        <span class="xvr-tip-age">${formatAge(Date.now() - info.createdMs)}</span>
      </div>
      <div class="xvr-tip-hero">
        <span class="xvr-tip-vph">${Math.round(info.velocity).toLocaleString()}</span>
        <span class="xvr-tip-unit">次曝光 / 小时</span>
      </div>
      <div class="xvr-tip-grid">
        <div class="xvr-tip-cell">
          <span class="xvr-tip-k">总曝光</span>
          <span class="xvr-tip-v">${info.views.toLocaleString()}</span>
        </div>
        <div class="xvr-tip-cell">
          <span class="xvr-tip-k">书签收藏</span>
          <span class="xvr-tip-v">${info.bookmarks !== null ? info.bookmarks.toLocaleString() : '—'}</span>
        </div>
        <div class="xvr-tip-cell">
          <span class="xvr-tip-k">收藏率</span>
          <span class="xvr-tip-v ${isHighBm ? 'xvr-gold' : ''}">${bmRate !== null ? bmRate.toFixed(2) + '%' : '—'}${isHighBm ? ' ★' : ''}</span>
        </div>
        <div class="xvr-tip-cell">
          <span class="xvr-tip-k">总互动率</span>
          <span class="xvr-tip-v">${engRate !== null ? engRate.toFixed(2) + '%' : '—'}</span>
        </div>
      </div>
      <div class="xvr-tip-foot">
        <span>❤️ ${info.likes !== null ? formatCompact(info.likes) : '—'}</span>
        <span>🔁 ${info.retweets !== null ? formatCompact(info.retweets) : '—'}</span>
        <span>💬 ${info.replies !== null ? formatCompact(info.replies) : '—'}</span>
        <span class="xvr-tip-src">${info.source}</span>
      </div>
    `;

    tip.style.display = 'block';
    const r = anchorEl.getBoundingClientRect();
    const tw = tip.offsetWidth || 246;
    const th = tip.offsetHeight || 168;
    let left = r.right - tw;
    if (left < 12) left = Math.max(12, r.left);
    if (left + tw > window.innerWidth - 12) left = window.innerWidth - tw - 12;
    let top = r.bottom + 8;
    if (top + th > window.innerHeight - 12) top = Math.max(12, r.top - th - 8);

    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
  }

  // ---------------------------------------------------------------------------
  // 8. Collapsible Floating Mini-Leaderboard on Right Edge
  // ---------------------------------------------------------------------------
  function ensureDock() {
    if (!settings.enabled || !settings.showLeaderboard) {
      if (dockEl) dockEl.style.display = 'none';
      return null;
    }
    if (!dockEl || !document.body.contains(dockEl)) {
      dockEl = document.createElement('div');
      dockEl.className = 'xvr-dock';
      dockEl.innerHTML = `
        <button class="xvr-dock-tab" title="展开/收起 X 流速榜">
          <span class="xvr-dock-icon">🚀</span>
          <span class="xvr-dock-count">0</span>
        </button>
        <div class="xvr-dock-panel">
          <div class="xvr-dock-header">
            <span class="xvr-dock-title">🚀 本页流速榜</span>
            <button class="xvr-dock-close" title="收起">✕</button>
          </div>
          <div class="xvr-dock-list"></div>
        </div>
      `;
      dockEl.querySelector('.xvr-dock-tab').addEventListener('click', () => {
        saveSetting({ leaderboardOpen: !settings.leaderboardOpen });
        updateDockState();
        updateLeaderboard();
      });
      dockEl.querySelector('.xvr-dock-close').addEventListener('click', () => {
        saveSetting({ leaderboardOpen: false });
        updateDockState();
      });
      document.body.appendChild(dockEl);
    }
    dockEl.style.display = 'flex';
    updateDockState();
    return dockEl;
  }

  function updateDockState() {
    if (!dockEl) return;
    dockEl.classList.toggle('xvr-dock-open', Boolean(settings.leaderboardOpen));
  }

  function updateLeaderboard() {
    const dock = ensureDock();
    if (!dock) return;

    // Collect currently visible / mounted tweets in DOM
    const visibleMap = new Map();
    const badges = document.querySelectorAll('.xvr-badge[data-xvr-id]');
    for (const b of badges) {
      const id = b.dataset.xvrId;
      const info = mergedStore.get(id);
      if (info && !visibleMap.has(id)) {
        visibleMap.set(id, { info, article: b.closest('article') });
      }
    }

    const sorted = [...visibleMap.values()]
      .sort((a, b) => b.info.velocity - a.info.velocity)
      .slice(0, 10);

    const countEl = dock.querySelector('.xvr-dock-count');
    if (countEl) countEl.textContent = String(sorted.length);

    if (!settings.leaderboardOpen) return;

    const listEl = dock.querySelector('.xvr-dock-list');
    if (!listEl) return;

    if (!sorted.length) {
      listEl.innerHTML = `<div class="xvr-dock-empty">往下滑两屏加载推文，流速榜自动排序…</div>`;
      return;
    }

    listEl.innerHTML = '';
    sorted.forEach(({ info, article }, idx) => {
      const tier = getTier(info.velocity);
      const bmRate = (info.bookmarks !== null && info.views > 0)
        ? `${((info.bookmarks / info.views) * 100).toFixed(1)}%`
        : '';

      const row = document.createElement('div');
      row.className = 'xvr-dock-row';
      row.innerHTML = `
        <span class="xvr-dock-rank">${idx + 1}</span>
        <div class="xvr-dock-meta">
          <div class="xvr-dock-author">
            <span class="xvr-dock-name">${escapeHtml(info.name || info.screenName || 'X 用户')}</span>
            ${bmRate ? `<span class="xvr-dock-bm">🔖 ${bmRate}</span>` : ''}
          </div>
          <div class="xvr-dock-text">${escapeHtml(info.text || '(点击定位推文)')}</div>
        </div>
        <span class="xvr-dock-vel xvr-tier-${tier.key}">${tier.emoji} ${formatVelocity(info.velocity)}</span>
      `;
      row.addEventListener('click', () => {
        if (article && document.contains(article)) {
          article.scrollIntoView({ behavior: 'smooth', block: 'center' });
          article.classList.remove('xvr-flash');
          void article.offsetWidth;
          article.classList.add('xvr-flash');
          setTimeout(() => article.classList.remove('xvr-flash'), 1600);
        }
      });
      listEl.appendChild(row);
    });
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ---------------------------------------------------------------------------
  // 9. Main DOM Scanner & Lifecycle
  // ---------------------------------------------------------------------------
  function applyVisibility() {
    if (!settings.enabled) {
      document.querySelectorAll('.xvr-badge, .xvr-bm-count').forEach(el => el.remove());
      if (dockEl) dockEl.style.display = 'none';
      if (tooltipEl) tooltipEl.style.display = 'none';
    } else {
      ensureDock();
    }
  }

  function scanArticles() {
    scanScheduled = false;
    if (!settings.enabled) return;

    const articles = document.querySelectorAll('article');
    for (let i = 0; i < articles.length; i++) {
      const article = articles[i];
      try {
        const info = extractTweetInfo(article);
        if (!info) continue;
        renderBadge(article, info);
        renderBookmarkCount(article, info);
      } catch (_) {}
    }

    if (leaderboardTimer) clearTimeout(leaderboardTimer);
    leaderboardTimer = setTimeout(updateLeaderboard, 250);
  }

  function scheduleScan(immediate) {
    if (!settings.enabled) return;
    if (immediate) {
      scanArticles();
      return;
    }
    if (scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(scanArticles);
  }

  // Observe dynamic feed additions, ignoring our own injected DOM nodes
  const observer = new MutationObserver((mutations) => {
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      const t = m.target;
      if (t instanceof Element && (t.classList.contains('xvr-badge') || t.closest('.xvr-dock, .xvr-tooltip'))) {
        continue;
      }
      if (m.addedNodes && m.addedNodes.length > 0) {
        let onlyOurs = true;
        for (let j = 0; j < m.addedNodes.length; j++) {
          const n = m.addedNodes[j];
          if (!(n instanceof Element) || (!n.classList.contains('xvr-badge') && !n.classList.contains('xvr-bm-count') && !n.classList.contains('xvr-dock') && !n.classList.contains('xvr-tooltip'))) {
            onlyOurs = false;
            break;
          }
        }
        if (onlyOurs) continue;
        scheduleScan(false);
        return;
      }
    }
  });

  function boot() {
    loadSettings();
    requestInitialSync();
    ensureDock();
    scheduleScan(true);

    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }

    // Re-sync & refresh velocities smoothly on scroll and timer
    let scrollTimer = null;
    window.addEventListener('scroll', () => {
      if (scrollTimer) return;
      scrollTimer = setTimeout(() => {
        scrollTimer = null;
        scheduleScan(false);
      }, 220);
    }, { passive: true });

    // Catch SPA URL transitions (/home -> /profile -> /status)
    let lastHref = location.href;
    setInterval(() => {
      if (location.href !== lastHref) {
        lastHref = location.href;
        setTimeout(() => scheduleScan(true), 350);
        setTimeout(() => scheduleScan(true), 1200);
      } else {
        scheduleScan(false);
      }
    }, 15000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
