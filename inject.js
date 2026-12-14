/**
 * X Velocity Rocket - MAIN world network interceptor (v1.1)
 * Runs at document_start before X's bundle loads.
 * Handles string, URL, and Request inputs in fetch/XHR + passive Response.prototype.json fallback.
 * Zero external requests, zero cookie access, zero mutation of page responses.
 */
(() => {
  if (window.__XVR_MAIN_HOOKED__) return;
  window.__XVR_MAIN_HOOKED__ = true;

  const TWITTER_EPOCH = 1288834974657n;
  const CHANNEL = 'XVR_TWEET_DATA_V1';
  const SYNC_REQ = 'XVR_REQUEST_SYNC_V1';
  const STATS_CHANNEL = 'XVR_STATS_V1';
  const MAX_CACHE = 4000;

  const tweetCache = new Map();
  const seenUrls = [];
  let apiHits = 0;
  let pendingBatch = [];
  let flushTimer = null;

  function snowflakeToMs(idStr) {
    try {
      if (!idStr || !/^\d{15,22}$/.test(String(idStr))) return 0;
      return Number((BigInt(idStr) >> 22n) + TWITTER_EPOCH);
    } catch (_) {
      return 0;
    }
  }

  function toInt(val) {
    if (val === null || val === undefined) return null;
    if (typeof val === 'number' && Number.isFinite(val)) return Math.floor(val);
    if (typeof val === 'string') {
      const cleaned = val.replace(/,/g, '').trim();
      if (/^\d+$/.test(cleaned)) return parseInt(cleaned, 10);
    }
    return null;
  }

  function resolveUrl(input) {
    if (!input) return '';
    if (typeof input === 'string') return input;
    if (typeof URL !== 'undefined' && input instanceof URL) return input.href;
    if (typeof input.url === 'string') return input.url;
    if (typeof input.href === 'string') return input.href;
    try { return String(input); } catch (_) { return ''; }
  }

  function isCandidateUrl(url) {
    if (!url || typeof url !== 'string') return false;
    if (/(?:sentry\.io|google\.com|twimg\.com|\.(?:png|jpg|jpeg|webp|gif|mp4|m3u8|m4s|css|woff2?|svg)(?:\?|$))/i.test(url)) {
      return false;
    }
    return (
      /\/graphql\//i.test(url) ||
      /\/i\/api\//i.test(url) ||
      /api\.(?:x|twitter)\.com\//i.test(url) ||
      /^https?:\/\/(?:x|twitter|pro\.x|mobile\.x)\.com\/(?:i\/|api\/|_data\/)/i.test(url)
    );
  }

  function noteUrl(url) {
    apiHits++;
    const short = url.replace(/\?.*$/, '').replace(/^https?:\/\/[^/]+/, '');
    if (short && !seenUrls.includes(short)) {
      seenUrls.push(short);
      if (seenUrls.length > 8) seenUrls.shift();
    }
  }

  function emitStats() {
    try {
      window.postMessage({
        type: STATS_CHANNEL,
        apiHits,
        cachedCount: tweetCache.size,
        seenUrls: seenUrls.slice(-5)
      }, '*');
    } catch (_) {}
  }

  function emitBatch() {
    flushTimer = null;
    if (!pendingBatch.length) return;
    const batch = pendingBatch;
    pendingBatch = [];
    try {
      window.postMessage({ type: CHANNEL, items: batch }, '*');
      emitStats();
    } catch (_) {}
  }

  function recordTweet(item) {
    if (!item || !item.id) return;
    const prev = tweetCache.get(item.id);
    const merged = {
      id: item.id,
      views: item.views !== null && item.views !== undefined ? item.views : (prev?.views ?? null),
      likes: item.likes !== null && item.likes !== undefined ? item.likes : (prev?.likes ?? null),
      retweets: item.retweets !== null && item.retweets !== undefined ? item.retweets : (prev?.retweets ?? null),
      replies: item.replies !== null && item.replies !== undefined ? item.replies : (prev?.replies ?? null),
      bookmarks: item.bookmarks !== null && item.bookmarks !== undefined ? item.bookmarks : (prev?.bookmarks ?? null),
      quotes: item.quotes !== null && item.quotes !== undefined ? item.quotes : (prev?.quotes ?? null),
      createdMs: item.createdMs || prev?.createdMs || snowflakeToMs(item.id),
      screenName: item.screenName || prev?.screenName || '',
      name: item.name || prev?.name || '',
      text: item.text || prev?.text || '',
      isPromoted: Boolean(item.isPromoted || prev?.isPromoted),
      updatedAt: Date.now()
    };

    if (!prev && tweetCache.size >= MAX_CACHE) {
      const firstKey = tweetCache.keys().next().value;
      if (firstKey) tweetCache.delete(firstKey);
    }
    tweetCache.set(item.id, merged);

    if (merged.views !== null && merged.views > 0) {
      pendingBatch.push(merged);
      if (!flushTimer) {
        flushTimer = setTimeout(emitBatch, 40);
      }
    }
  }

  function extractFromTweetObj(rawObj, inheritedPromoted) {
    if (!rawObj || typeof rawObj !== 'object') return;
    const obj = rawObj.__typename === 'TweetWithVisibilityResults' && rawObj.tweet
      ? rawObj.tweet
      : rawObj;

    const legacy = obj.legacy && typeof obj.legacy === 'object' ? obj.legacy : null;
    const id = String(obj.rest_id || obj.restId || legacy?.id_str || obj.id_str || obj.idStr || obj.tweetId || '');
    if (!/^\d{15,22}$/.test(id)) return;

    const rawViews =
      obj.views?.count ??
      obj.ext_views?.count ??
      obj.extViews?.count ??
      obj.view_count ??
      obj.views_count ??
      obj.viewCount ??
      obj.viewsCount ??
      obj.impressionCount ??
      legacy?.views?.count ??
      legacy?.ext_views?.count ??
      obj.metrics?.views ??
      obj.public_metrics?.impression_count ??
      obj.publicMetrics?.impressionCount ??
      null;

    const views = toInt(rawViews);
    const likes = toInt(
      legacy?.favorite_count ?? obj.favorite_count ?? obj.favoriteCount ??
      obj.likeCount ?? obj.public_metrics?.like_count ?? obj.publicMetrics?.likeCount
    );
    const retweets = toInt(
      legacy?.retweet_count ?? obj.retweet_count ?? obj.retweetCount ??
      obj.repostCount ?? obj.public_metrics?.retweet_count ?? obj.publicMetrics?.retweetCount
    );
    const replies = toInt(
      legacy?.reply_count ?? obj.reply_count ?? obj.replyCount ??
      obj.public_metrics?.reply_count ?? obj.publicMetrics?.replyCount
    );
    const bookmarks = toInt(
      legacy?.bookmark_count ?? obj.bookmark_count ?? obj.bookmarkCount ??
      obj.public_metrics?.bookmark_count ?? obj.publicMetrics?.bookmarkCount
    );
    const quotes = toInt(
      legacy?.quote_count ?? obj.quote_count ?? obj.quoteCount ??
      obj.public_metrics?.quote_count ?? obj.publicMetrics?.quoteCount
    );

    if (views === null && likes === null && retweets === null && !legacy?.full_text) return;

    let createdMs = snowflakeToMs(id);
    if (!createdMs && (legacy?.created_at || obj.createdAt)) {
      const parsed = Date.parse(legacy?.created_at || obj.createdAt);
      if (!Number.isNaN(parsed)) createdMs = parsed;
    }

    const userRes = obj.core?.user_results?.result || obj.core?.userResults?.result || obj.author_results?.result || obj.author || null;
    const screenName =
      userRes?.core?.screen_name ||
      userRes?.core?.screenName ||
      userRes?.legacy?.screen_name ||
      userRes?.screen_name ||
      userRes?.screenName ||
      obj.user?.screen_name ||
      '';
    const name =
      userRes?.core?.name ||
      userRes?.legacy?.name ||
      userRes?.name ||
      obj.user?.name ||
      '';
    const text =
      obj.article?.article_results?.result?.title ||
      obj.article?.articleResults?.result?.title ||
      obj.note_tweet?.note_tweet_results?.result?.text ||
      obj.noteTweet?.noteTweetResults?.result?.text ||
      legacy?.full_text ||
      obj.full_text ||
      obj.fullText ||
      obj.text ||
      '';

    const isPromoted = Boolean(
      inheritedPromoted ||
      obj.promotedMetadata ||
      obj.promoted_metadata ||
      legacy?.promotedMetadata ||
      obj.adMetadata
    );

    recordTweet({
      id,
      views,
      likes,
      retweets,
      replies,
      bookmarks,
      quotes,
      createdMs,
      screenName,
      name,
      text: typeof text === 'string' ? text.slice(0, 140) : '',
      isPromoted
    });
  }

  function walkJson(node, depth = 0, inheritedPromoted = false, seen = new WeakSet()) {
    if (!node || typeof node !== 'object' || depth > 28) return;
    if (seen.has(node)) return;
    seen.add(node);

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        walkJson(node[i], depth + 1, inheritedPromoted, seen);
      }
      return;
    }

    const isPromoHere = Boolean(
      inheritedPromoted ||
      node.promotedMetadata ||
      node.promoted_metadata ||
      node.adMetadata ||
      (typeof node.entryId === 'string' && /^promoted-/i.test(node.entryId))
    );

    if (
      node.__typename === 'Tweet' ||
      node.__typename === 'TweetWithVisibilityResults' ||
      ((node.rest_id || node.restId) && (node.views || node.legacy || node.ext_views || node.viewCount !== undefined)) ||
      ((node.id_str || node.idStr) && (node.views || node.ext_views || node.favorite_count !== undefined || node.favoriteCount !== undefined))
    ) {
      extractFromTweetObj(node, isPromoHere);
    }

    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k === 'entities' || k === 'extended_entities' || k === 'card' || k === 'unified_card' || k === 'birdwatch_pivot') {
        continue;
      }
      const child = node[k];
      if (child && typeof child === 'object') {
        walkJson(child, depth + 1, isPromoHere, seen);
      }
    }
  }

  function processTextPayload(text) {
    if (!text || text.length < 40) return;
    if (
      text.indexOf('"views"') === -1 &&
      text.indexOf('"view_count"') === -1 &&
      text.indexOf('"viewCount"') === -1 &&
      text.indexOf('"ext_views"') === -1 &&
      text.indexOf('"impression_count"') === -1 &&
      text.indexOf('"impressionCount"') === -1 &&
      text.indexOf('"bookmark_count"') === -1 &&
      text.indexOf('"bookmarkCount"') === -1
    ) {
      return;
    }
    try {
      const data = JSON.parse(text);
      walkJson(data);
    } catch (_) {}
  }

  // 1. Hook window.fetch
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (...args) {
      const url = resolveUrl(args[0]);
      const promise = origFetch.apply(this, args);
      if (isCandidateUrl(url)) {
        noteUrl(url);
        promise
          .then((res) => {
            if (!res || !res.ok) return;
            const ct = (res.headers && res.headers.get && res.headers.get('content-type')) || '';
            if (ct && !/json|text/i.test(ct)) return;
            try {
              const cloned = res.clone();
              cloned.text().then(processTextPayload).catch(() => {});
            } catch (_) {}
          })
          .catch(() => {});
      }
      return promise;
    };
  }

  // 2. Hook XMLHttpRequest
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__xvrUrl = resolveUrl(url);
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    if (this.__xvrUrl && isCandidateUrl(this.__xvrUrl)) {
      noteUrl(this.__xvrUrl);
      this.addEventListener('load', function () {
        try {
          if (this.status >= 200 && this.status < 300) {
            if (!this.responseType || this.responseType === 'text') {
              processTextPayload(this.responseText);
            } else if (this.responseType === 'json' && this.response) {
              walkJson(this.response);
            }
          }
        } catch (_) {}
      });
    }
    return origSend.apply(this, args);
  };

  // 3. Passive Response.prototype.json fallback (catches any cached fetch reference)
  const origRespJson = Response.prototype.json;
  if (typeof origRespJson === 'function') {
    Response.prototype.json = function (...args) {
      const url = this.url || '';
      const p = origRespJson.apply(this, args);
      if (url && isCandidateUrl(url)) {
        p.then((data) => {
          try { if (data && typeof data === 'object') walkJson(data); } catch (_) {}
        }).catch(() => {});
      }
      return p;
    };
  }

  // 4. One-shot SSR JSON script scan
  function scanSsrScripts() {
    try {
      const scripts = document.querySelectorAll('script[type="application/json"], script[id*="__NEXT_DATA__"], script[id*="INITIAL"]');
      for (let i = 0; i < scripts.length; i++) {
        processTextPayload(scripts[i].textContent || '');
      }
    } catch (_) {}
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scanSsrScripts, { once: true });
  } else {
    scanSsrScripts();
  }

  // 5. Respond to content script handshake
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.type !== SYNC_REQ) return;
    emitStats();
    const all = [];
    for (const v of tweetCache.values()) {
      if (v.views !== null && v.views > 0) all.push(v);
    }
    if (all.length) {
      try {
        window.postMessage({ type: CHANNEL, items: all }, '*');
      } catch (_) {}
    }
  });
})();
