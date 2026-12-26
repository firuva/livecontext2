(() => {
  // Версионный флаг: после обновления расширения старый скрипт во вкладке
  // заменяется новым при реинжекте (иначе старый живёт до перезагрузки вкладки).
  let LC_CS_VERSION = "unknown";
  try { LC_CS_VERSION = chrome.runtime.getManifest().version; } catch {}
  if (window.__LC_CONTENT_LOADED__ === LC_CS_VERSION) return;
  window.__LC_CONTENT_LOADED__ = LC_CS_VERSION;

  const AUDIO_HOST_RE = /(music\.youtube\.com|open\.spotify\.com|music\.yandex\.|soundcloud\.com|music\.apple\.com|zvuk\.com|bandcamp\.com)/i;
  const VIDEO_HOST_RE = /(youtube\.com|youtu\.be|twitch\.tv|vkvideo\.ru|rutube\.ru|vimeo\.com|kick\.com|kinopoisk\.ru)/i;
  const NON_MEDIA_APP_HOST_RE = /(^|\.)(discord\.com|discordapp\.com|discord\.gg|web\.telegram\.org|whatsapp\.com|slack\.com|notion\.so|figma\.com|docs\.google\.com|mail\.google\.com|github\.com)$/i;

  function extractYtId(rawUrl) {
    try {
      const u = new URL(rawUrl || location.href);
      if (/youtu\.be$/i.test(u.hostname)) {
        const seg = u.pathname.split("/").filter(Boolean)[0] || "";
        return /^[A-Za-z0-9_-]{6,15}$/.test(seg) ? seg : "";
      }
      if (!/youtube\.com$/i.test(u.hostname)) return "";
      const v = u.searchParams.get("v");
      if (v && /^[A-Za-z0-9_-]{6,15}$/.test(v)) return v;
      const m = u.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{6,15})/);
      return m ? m[1] : "";
    } catch {
      return "";
    }
  }

  function pickArtwork() {
    try {
      const arts = navigator.mediaSession?.metadata?.artwork;
      if (arts && arts.length) {
        let best = arts[0]?.src || "";
        let bestArea = 0;
        for (const a of arts) {
          if (!a?.src) continue;
          const m = String(a.sizes || "").match(/(\d+)\s*x\s*(\d+)/i);
          const area = m ? Number(m[1]) * Number(m[2]) : 0;
          if (area >= bestArea) {
            bestArea = area;
            best = a.src;
          }
        }
        if (best && /^https?:\/\//i.test(best)) return best;
      }
    } catch {}
    const og = document.querySelector('meta[property="og:image"]')?.content || "";
    return /^https?:\/\//i.test(og) ? og : "";
  }

  function textOf(sel) {
    const el = document.querySelector(sel);
    return el ? (el.textContent || "").trim() : "";
  }

  function pickMediaElement(isKnownHost) {
    const els = Array.from(document.querySelectorAll("video, audio"));
    if (!els.length) return null;
    // Prefer actively playing non-muted media, or longest finite media
    let best = null;
    let bestScore = -1;
    for (const el of els) {
      if (el.readyState === 0 && el.paused && !el.currentSrc) continue;
      const dur = Number.isFinite(el.duration) ? el.duration : 0;
      const isShortMutedPreview = el.muted && dur > 0 && dur < 20 && el.tagName === "VIDEO";
      if (isShortMutedPreview) continue;
      if (!isKnownHost && el.tagName === "VIDEO") {
        // Ignore short UI animations, loops, or tiny embeds on non-video sites
        if (dur > 0 && dur < 15) continue;
        if (el.loop && el.muted) continue;
        if (el.videoWidth > 0 && el.videoWidth < 160) continue;
      }
      let score = 0;
      if (!el.paused) score += 100;
      if (!el.muted && el.volume > 0) score += 20;
      if (dur > 10 || el.duration === Infinity) score += 10;
      if (el.tagName === "VIDEO" && el.videoWidth > 100) score += 5;
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best;
  }

  function pickAuthorArt(isYtWatch, host) {
    try {
      if (isYtWatch) {
        const el = document.querySelector("ytd-watch-metadata #owner #author-thumbnail img")
          || document.querySelector("ytd-watch-metadata #upload-info ytd-channel-avatar img")
          || document.querySelector("#owner #author-thumbnail img")
          || document.querySelector("#upload-info ytd-channel-avatar img");
        let src = el?.src || "";
        if (/^https?:\/\//i.test(src)) {
          // Просим у YouTube аватар покрупнее (=s88 → =s256)
          return src.replace(/=s\d+/, "=s256");
        }
      }
      if (/twitch\.tv$/i.test(host)) {
        const el = document.querySelector("img.tw-image-avatar");
        const src = el?.src || "";
        if (/^https?:\/\//i.test(src)) return src;
      }
    } catch {}
    return "";
  }

  function cleanTitle(raw) {
    return String(raw || "")
      .replace(/^\(\d+\)\s*/, "")
      .replace(/\s*[-–|]\s*(YouTube|YouTube Music|Twitch|VK Видео|RUTUBE|SoundCloud|Spotify)\s*$/i, "")
      .trim();
  }

  function collectMedia() {
    try {
      return collectMediaInner();
    } catch (e) {
      // Сбой сбора не должен ронять обработчики событий/пингов — отдаём «нет медиа».
      try { console.warn("[LiveContext] collectMedia:", e?.message || e); } catch {}
      return null;
    }
  }

  function collectMediaInner() {
    const host = location.hostname.toLowerCase();
    if (NON_MEDIA_APP_HOST_RE.test(host)) {
      return null;
    }
    const href = location.href;
    const ytId = extractYtId(href);
    const msMeta = navigator.mediaSession?.metadata;
    const msState = navigator.mediaSession?.playbackState || "none";
    const isKnownHost = AUDIO_HOST_RE.test(host) || VIDEO_HOST_RE.test(host);
    const el = pickMediaElement(isKnownHost);

    const isYtMusic = host.includes("music.youtube.com");
    const isYtWatch = Boolean(ytId) && !isYtMusic;

    // On YouTube homepage/search without an active watch/shorts video, don't report video media
    if (host.includes("youtube.com") && !isYtMusic && !ytId) {
      return null;
    }

    const hasPlayingEl = el && !el.paused;
    const hasPausedWatch = isYtWatch && el && el.readyState >= 1;
    const hasMs = Boolean(msMeta?.title) && (msState === "playing" || msState === "paused" || Boolean(el));

    if (!hasPlayingEl && !hasPausedWatch && !hasMs) {
      return null;
    }

    let kind = "audio";
    if (isYtMusic || AUDIO_HOST_RE.test(host) || href.includes("vk.com/audio")) {
      kind = "audio";
    } else if (isYtWatch || VIDEO_HOST_RE.test(host) || href.includes("vk.com/video") || el?.tagName === "VIDEO") {
      kind = "video";
    }

    let title = (msMeta?.title || "").trim();
    let artist = (msMeta?.artist || "").trim();
    let album = (msMeta?.album || "").trim();

    if (isYtWatch) {
      title = title || textOf("ytd-watch-metadata h1 yt-formatted-string") || textOf("#title h1") || cleanTitle(document.title);
      artist = artist || textOf("ytd-watch-metadata #channel-name a") || textOf("#owner #channel-name a") || textOf("#upload-info #channel-name a");
    } else if (host.includes("twitch.tv")) {
      title = title || textOf('[data-a-target="stream-title"]') || cleanTitle(document.title);
      artist = artist || textOf("h1.tw-title") || location.pathname.split("/").filter(Boolean)[0] || "";
    } else {
      title = title || cleanTitle(document.title);
    }

    if (!title) return null;

    let isLive = false;
    let duration = 0;
    let currentTime = 0;
    let paused = true;

    if (el) {
      paused = Boolean(el.paused);
      currentTime = Number.isFinite(el.currentTime) && el.currentTime >= 0 ? el.currentTime : 0;
      if (el.duration === Infinity) {
        isLive = true;
      } else if (Number.isFinite(el.duration) && el.duration > 0) {
        duration = el.duration;
      }
    } else {
      paused = msState !== "playing";
    }

    if (isYtWatch) {
      const liveBadge = document.querySelector(".ytp-live-badge");
      if (liveBadge && !liveBadge.hasAttribute("disabled") && liveBadge.offsetParent !== null) {
        isLive = true;
        duration = 0;
      }
    }

    const art = isYtWatch ? "" : pickArtwork();
    // Аватар автора/канала для смол-иконки (только видео: YouTube/Twitch)
    const authorArt = kind === "video" ? pickAuthorArt(isYtWatch, host) : "";

    return {
      kind,
      title,
      artist,
      album,
      art,
      authorArt,
      url: href,
      ytId,
      duration,
      currentTime,
      paused,
      isLive,
      updatedAt: Date.now(),
    };
  }

  function buildPayload() {
    return {
      type: "TAB_STATE",
      url: location.href,
      hostname: location.hostname,
      title: document.title || "",
      media: collectMedia(),
    };
  }

  let lastSig = "";
  let sendTimer = null;

  function sendState(force = false) {
    try {
      if (!chrome?.runtime?.id) return;
      const payload = buildPayload();
      const m = payload.media;
      const sig = JSON.stringify([
        payload.url,
        payload.title,
        m?.kind,
        m?.title,
        m?.artist,
        m?.ytId,
        m?.paused,
        m?.isLive,
        Math.round(m?.duration || 0),
        m ? Math.round(m.currentTime || 0) : 0,
      ]);
      if (!force && sig === lastSig) return;
      lastSig = sig;
      chrome.runtime.sendMessage(payload, () => {
        void chrome.runtime.lastError;
      });
    } catch {}
  }

  function scheduleSend(delay = 150, force = false) {
    clearTimeout(sendTimer);
    sendTimer = setTimeout(() => sendState(force), delay);
  }

  for (const ev of ["play", "pause", "seeked", "ended", "loadedmetadata", "durationchange"]) {
    document.addEventListener(ev, () => scheduleSend(80, true), true);
  }
  window.addEventListener("yt-navigate-finish", () => scheduleSend(350, true));
  window.addEventListener("popstate", () => scheduleSend(250, true));

  const titleEl = document.querySelector("title");
  if (titleEl) {
    new MutationObserver(() => scheduleSend(250, false)).observe(titleEl, { childList: true });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "PING_STATE") {
      sendResponse(buildPayload());
      return true;
    }
    // БЕТА: управление медиа из попапа
    if (msg?.type === "MEDIA_TOGGLE_PLAY") {
      const isKnownHost = AUDIO_HOST_RE.test(location.hostname) || VIDEO_HOST_RE.test(location.hostname);
      const el = pickMediaElement(isKnownHost);
      if (el) {
        if (el.paused) { el.play().catch(() => {}); } else { el.pause(); }
        sendResponse({ ok: true, paused: el.paused });
        scheduleSend(80, true);
      } else {
        sendResponse({ ok: false, error: "Медиа не найдено" });
      }
      return true;
    }
    return false;
  });

  // При реинжекте (обновление расширения) гасим интервал прошлой версии,
  // чтобы во вкладке не копились дублирующиеся таймеры.
  if (window.__LC_INTERVAL__) clearInterval(window.__LC_INTERVAL__);
  window.__LC_INTERVAL__ = setInterval(() => {
    const m = collectMedia();
    sendState(Boolean(m && !m.paused));
  }, 2000);

  scheduleSend(300, true);
})();
