document.addEventListener("DOMContentLoaded", async function() {
    const DEFAULT_SOCIAL_CARD_ORDER = ['snapchat', 'instagram', 'kofi', 'solana', 'telegram', 'email', 'x', 'tiktok', 'twitch', 'discord', 'onlyfans', 'spotify', 'throne_link'];
    const SOCIAL_CARD_KEYS = [...DEFAULT_SOCIAL_CARD_ORDER];
    // One shared switch is loaded by both the public site and Admin. Fail
    // closed to GitHub mode if that tiny config script is ever unavailable;
    // an absent config must not unexpectedly resume Supabase media egress.
    const SOCIAL_CARD_MEDIA_CONFIG = window.DOLL_SOCIAL_CARD_MEDIA || Object.freeze({
        mode: 'github',
        localVideos: Object.freeze({}),
        localPosters: Object.freeze({})
    });
    const SOCIAL_CARD_VIDEO_SOURCE_MODE = SOCIAL_CARD_MEDIA_CONFIG.mode === 'supabase'
        ? 'supabase'
        : 'github';
    const MAIN_SUPABASE_URL = 'https://zvqdodzkhmcptwkjlfeu.supabase.co';
    const MAIN_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inp2cWRvZHpraG1jcHR3a2psZmV1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDg3NjM1NjAsImV4cCI6MjA2NDMzOTU2MH0.i1xbRIhPHVkDIrnDlQFP0ebNklrx8WVQcQo8Iuo9zG8';
    const LOCAL_SOCIAL_CARD_VIDEOS = SOCIAL_CARD_MEDIA_CONFIG.localVideos || {};
    const LOCAL_SOCIAL_CARD_POSTERS = SOCIAL_CARD_MEDIA_CONFIG.localPosters || {};
    const LOCAL_SOCIAL_FRAME_PREPARE_TIMEOUT_MS = 6500;
    const socialPreviewSourceLoads = new WeakMap();
    const localSafariSocialBlobCache = new Map();
    let socialPreviewSourceLoadId = 0;

    function shouldUseLocalSafariSocialBlobTransport() {
        const hostname = window.location.hostname.toLowerCase();
        const isLocalHttp = (window.location.protocol === 'http:'
                || window.location.protocol === 'https:')
            && (hostname === 'localhost'
                || hostname === '127.0.0.1'
                || hostname === '::1'
                || hostname.endsWith('.localhost'));
        const userAgent = navigator.userAgent || '';
        const isSafari = navigator.vendor === 'Apple Computer, Inc.'
            && /Safari/i.test(userAgent)
            && !/(?:CriOS|FxiOS|EdgiOS|OPiOS|Chrome|Chromium|Android)/i.test(userAgent);
        return SOCIAL_CARD_VIDEO_SOURCE_MODE === 'github' && isLocalHttp && isSafari;
    }

    function invalidateSocialPreviewSourceLoad(video) {
        if (!(video instanceof HTMLVideoElement)) return;
        video.dataset.socialSourceLoadId = String(++socialPreviewSourceLoadId);
        delete video.dataset.socialPendingSource;
        socialPreviewSourceLoads.delete(video);
    }

    function revokeSocialPreviewBlobUrl(video) {
        if (!(video instanceof HTMLVideoElement)) return;
        const blobUrl = String(video.dataset.socialBlobUrl || '');
        if (blobUrl) URL.revokeObjectURL(blobUrl);
        delete video.dataset.socialBlobUrl;
    }

    function getLocalSafariSocialVideoBlob(source) {
        let absoluteSource;
        try {
            absoluteSource = new URL(source, window.location.href).href;
        } catch (error) {
            return Promise.reject(error);
        }
        const cached = localSafariSocialBlobCache.get(absoluteSource);
        if (cached) return cached;

        const request = fetch(absoluteSource, {
            cache: 'force-cache',
            credentials: 'same-origin',
        }).then(async response => {
            if (!response.ok) {
                throw new Error(`Social preview request failed with HTTP ${response.status}`);
            }
            const blob = await response.blob();
            if (!blob.size) throw new Error('Social preview response was empty');
            return blob.type ? blob : blob.slice(0, blob.size, 'video/mp4');
        }).catch(error => {
            if (localSafariSocialBlobCache.get(absoluteSource) === request) {
                localSafariSocialBlobCache.delete(absoluteSource);
            }
            throw error;
        });
        localSafariSocialBlobCache.set(absoluteSource, request);
        return request;
    }

    function assignSocialPreviewVideoSource(key, video, canonicalSource, requestedSource) {
        if (!(video instanceof HTMLVideoElement)) return null;
        const source = String(requestedSource || canonicalSource || '').trim();
        if (!source) return null;

        const loadId = String(++socialPreviewSourceLoadId);
        video.dataset.socialSourceLoadId = loadId;
        video.dataset.configuredSource = canonicalSource;
        delete video.dataset.socialFrameReady;

        if (!shouldUseLocalSafariSocialBlobTransport()) {
            delete video.dataset.socialPendingSource;
            socialPreviewSourceLoads.delete(video);
            revokeSocialPreviewBlobUrl(video);
            video.dataset.source = source;
            video.src = source;
            video.load();
            return null;
        }

        video.dataset.socialPendingSource = source;
        recordSocialPreviewReliability(key, 'loading', 'safari-localhost-blob-transport');
        const sourceLoad = getLocalSafariSocialVideoBlob(source)
            .then(blob => {
                if (!video.isConnected
                    || video.dataset.socialSourceLoadId !== loadId
                    || video.dataset.configuredSource !== canonicalSource) return false;
                const blobUrl = URL.createObjectURL(blob);
                revokeSocialPreviewBlobUrl(video);
                video.dataset.socialBlobUrl = blobUrl;
                video.dataset.source = blobUrl;
                video.src = blobUrl;
                video.load();
                return true;
            })
            .catch(() => {
                if (!video.isConnected
                    || video.dataset.socialSourceLoadId !== loadId
                    || video.dataset.configuredSource !== canonicalSource) return false;
                // If an ordinary fetch is unavailable for an unrelated local
                // setup, preserve the browser's standard media request path.
                revokeSocialPreviewBlobUrl(video);
                video.dataset.source = source;
                video.src = source;
                video.load();
                return false;
            })
            .finally(() => {
                if (video.dataset.socialSourceLoadId !== loadId) return;
                delete video.dataset.socialPendingSource;
                if (socialPreviewSourceLoads.get(video) === sourceLoad) {
                    socialPreviewSourceLoads.delete(video);
                }
            });
        socialPreviewSourceLoads.set(video, sourceLoad);
        return sourceLoad;
    }

    function hasRenderedSocialVideoFrame(video) {
        return video instanceof HTMLVideoElement
            && video.readyState >= 2
            && video.isConnected
            && video.getAttribute('src') === video.dataset.source
            && video.dataset.socialFrameReady === 'true';
    }

    function waitForRenderedSocialVideoFrame(video, {
        timeoutMs = LOCAL_SOCIAL_FRAME_PREPARE_TIMEOUT_MS,
        pauseAfterFrame = false,
    } = {}) {
        if (!(video instanceof HTMLVideoElement)) return Promise.resolve(false);
        const expectedConfiguredSource = String(video.dataset.configuredSource || '');
        const sourceIsReady = () => (
            video.isConnected
            && video.readyState >= 2
            && String(video.dataset.configuredSource || '') === expectedConfiguredSource
            && Boolean(video.dataset.source)
            && video.getAttribute('src') === video.dataset.source
        );
        const finishPlaybackState = ready => {
            if (ready) {
                const wasReady = video.dataset.socialFrameReady === 'true';
                video.dataset.socialFrameReady = 'true';
                if (!wasReady) video.dispatchEvent(new Event('doll-social-frame-ready'));
            }
            // A loader request must never pause a video after the visitor has
            // opened Socials. Playback state belongs to the current UI state,
            // not to whichever asynchronous readiness request started first.
            const socialsAreOpen = document.getElementById('socials-button')
                ?.classList.contains('open');
            if (ready && pauseAfterFrame && !socialsAreOpen) video.pause();
            return ready;
        };

        if (sourceIsReady()) return Promise.resolve(finishPlaybackState(true));

        return new Promise(resolve => {
            let settled = false;
            let timeoutId = 0;
            let observedSourceLoadId = String(video.dataset.socialSourceLoadId || '');
            const cleanup = () => {
                window.clearTimeout(timeoutId);
                video.removeEventListener('loadeddata', onReady);
                video.removeEventListener('canplay', onReady);
                video.removeEventListener('error', onError);
            };
            const finish = ready => {
                if (settled) return;
                settled = true;
                cleanup();
                resolve(finishPlaybackState(Boolean(ready && sourceIsReady())));
            };
            const onReady = () => finish(true);
            const onError = () => {
                // The permanent media-error listener can start a fresh source
                // assignment before this readiness listener runs. Keep this
                // wait attached to that recovery instead of settling early
                // against the failed first request.
                const currentSourceLoadId = String(video.dataset.socialSourceLoadId || '');
                if (currentSourceLoadId && currentSourceLoadId !== observedSourceLoadId) {
                    observedSourceLoadId = currentSourceLoadId;
                    return;
                }
                if (socialPreviewSourceLoads.has(video)) return;
                finish(false);
            };

            video.addEventListener('loadeddata', onReady);
            video.addEventListener('canplay', onReady);
            video.addEventListener('error', onError);
            timeoutId = window.setTimeout(() => finish(sourceIsReady()), Math.max(0, timeoutMs));
            if (sourceIsReady()) finish(true);
        });
    }
    // Social videos are created on demand directly inside their final cards.
    // Moving a decoded, detached <video> into the live DOM made Safari
    // occasionally discard its painted frame, so each loaded element remains
    // mounted for the rest of its card lifecycle.
    function getMountedSocialCardForKey(key) {
        const id = key === 'kofi' ? 'donate-option'
            : key === 'throne_link' ? 'throne-option' : `${key}-option`;
        return document.getElementById(id);
    }

    function ensureSocialCardPoster(key, card = getMountedSocialCardForKey(key)) {
        const source = String(LOCAL_SOCIAL_CARD_POSTERS[key] || '').trim();
        if (!card || !source) return null;
        let poster = card.querySelector('.social-link-poster');
        if (!poster) {
            poster = document.createElement('img');
            poster.className = 'social-link-poster';
            poster.alt = '';
            poster.setAttribute('aria-hidden', 'true');
            poster.decoding = 'async';
            poster.addEventListener('error', () => poster.remove(), { once: true });
            card.prepend(poster);
        }
        if (poster.getAttribute('src') !== source) poster.src = source;
        return poster;
    }

    function recordSocialPreviewReliability(key, state, reason = '') {
        const diagnostics = window.dollReliabilityDiagnostics ||= {};
        const social = diagnostics.social ||= {};
        social[key] = { state, reason, recordedAt: new Date().toISOString() };
        const card = getMountedSocialCardForKey(key);
        card?.setAttribute('data-social-preview-state', state);
        if (reason) card?.setAttribute('data-social-preview-reason', reason);
        else card?.removeAttribute('data-social-preview-reason');
    }

    function buildSocialPreviewRetryUrl(source) {
        try {
            const url = new URL(source, window.location.href);
            url.searchParams.set('_doll_media_retry', DOLL_BUILD_ID);
            return url.href;
        } catch (error) {
            return source;
        }
    }

    function retryMountedSocialVideo(key, video, canonicalSource, reason) {
        if (!(video instanceof HTMLVideoElement)
            || video.dataset.socialRetryUsed === 'true') return false;
        if (window.dollIsPanelScrolling?.()) {
            video.dataset.socialPreviewFailed = 'true';
            return true;
        }
        video.dataset.socialRetryUsed = 'true';
        video.dataset.configuredSource = canonicalSource;
        delete video.dataset.socialFrameReady;
        delete video.dataset.socialPreviewFailed;
        video.pause();
        video.removeAttribute('src');
        video.load();
        invalidateSocialPreviewSourceLoad(video);
        revokeSocialPreviewBlobUrl(video);
        assignSocialPreviewVideoSource(
            key,
            video,
            canonicalSource,
            buildSocialPreviewRetryUrl(canonicalSource)
        );
        recordSocialPreviewReliability(key, 'retrying', reason);
        return true;
    }

    const DEFAULT_LINK_SETTINGS = {
        ...window.DollSocialTitles.defaults,
        snapchat_url: 'https://www.snapchat.com/add/dumidoll',
        snapchat_username: 'dumidoll',
        snapchat_enabled: true,
        snapchat_card_video_url: '',
        snapchat_card_video_path: '',
        instagram_url: 'https://www.instagram.com/pawswirl',
        instagram_username: 'pawswirl',
        instagram_enabled: true,
        instagram_card_video_url: '',
        instagram_card_video_path: '',
        kofi_url: 'https://ko-fi.com/edoll',
        kofi_username: 'edoll',
        kofi_enabled: true,
        kofi_card_video_url: '',
        kofi_card_video_path: '',
        solana_enabled: false,
        solana_wallet_address: '',
        solana_heading: 'a little SOL for me ♡',
        solana_caption: 'send a little SOL',
        email_url: '',
        email_username: '',
        email_display_name: 'doll.gg',
        email_enabled: false,
        email_card_video_url: '',
        email_card_video_path: '',
        telegram_url: 'https://t.me/wuufles',
        telegram_username: 'wuufles',
        telegram_enabled: true,
        telegram_card_video_url: '',
        telegram_card_video_path: '',
        x_url: 'https://x.com/pawswirl',
        x_username: 'pawswirl',
        x_enabled: false,
        x_card_video_url: '',
        x_card_video_path: '',
        tiktok_url: 'https://www.tiktok.com/@pawswirl',
        tiktok_username: 'pawswirl',
        tiktok_enabled: false,
        tiktok_card_video_url: '',
        tiktok_card_video_path: '',
        twitch_url: 'https://www.twitch.tv/pawswirl',
        twitch_username: 'pawswirl',
        twitch_enabled: false,
        twitch_card_video_url: '',
        twitch_card_video_path: '',
        discord_url: 'https://discord.com/',
        discord_username: 'pawswirl',
        discord_enabled: false,
        discord_card_video_url: '',
        discord_card_video_path: '',
        onlyfans_url: 'https://onlyfans.com/pawswirl',
        onlyfans_username: 'pawswirl',
        onlyfans_enabled: false,
        onlyfans_card_video_url: '',
        onlyfans_card_video_path: '',
        spotify_url: 'https://open.spotify.com/user/pawswirl',
        spotify_username: 'pawswirl',
        spotify_enabled: false,
        spotify_card_video_url: '',
        spotify_card_video_path: '',
        throne_link_url: 'https://throne.com/edoll',
        throne_link_username: 'edoll',
        throne_link_enabled: true,
        throne_link_card_video_url: '',
        throne_link_card_video_path: '',
        social_card_order: [...DEFAULT_SOCIAL_CARD_ORDER],
        throne_url: 'https://throne.com/edoll',
        throne_enabled: true,
        throne_checkout_mode: 'mockup',
        wishlist_view_mode: 'masonry',
        homepage_note_text: '\n\n\nhiii\nuhhh umm yea\nThese are my only socials\n',
        homepage_note_font_size: 15.75,
        maintenance_enabled: false,
        maintenance_title: '',
        maintenance_message: '',
        maintenance_eta: '',
        entrance_mode: 'bubbles',
        first_visit_tour_enabled: true,
        drawings_enabled: true,
        questions_enabled: true,
        rooms_enabled: false,
        seo_title: 'Lia ⋆౨ৎ˚⟡',
        seo_description: "The official doll.gg, Lia's little space.",
        site_tagline: "Lia's little space."
    };
    const DOLL_BUILD_ID = document.querySelector('meta[name="doll-build"]')?.content || 'dev';
    const SITE_SETTINGS_CACHE_KEY = 'doll_public_site_settings_v2';
    const LEGACY_SITE_SETTINGS_CACHE_KEY = 'doll_public_site_settings_v1';
    const SITE_SETTINGS_CACHE_SCHEMA = 2;
    const SITE_SETTINGS_CACHE_MAX_AGE_MS = 6 * 60 * 60 * 1000;

    function readCachedSiteLinkSettings() {
        try {
            // v1 stored an unversioned settings object forever. In particular,
            // a historical `widget` value could keep routing a returning
            // visitor differently long after the live setting changed.
            localStorage.removeItem(LEGACY_SITE_SETTINGS_CACHE_KEY);
            const cached = JSON.parse(localStorage.getItem(SITE_SETTINGS_CACHE_KEY) || 'null');
            const savedAt = Number(cached?.savedAt || 0);
            const isCurrent = cached?.schema === SITE_SETTINGS_CACHE_SCHEMA
                && cached.value && typeof cached.value === 'object'
                && savedAt > 0
                && Date.now() - savedAt <= SITE_SETTINGS_CACHE_MAX_AGE_MS;
            if (!isCurrent) {
                localStorage.removeItem(SITE_SETTINGS_CACHE_KEY);
                return null;
            }
            return normalizeSiteLinkSettings(cached.value);
        } catch (error) {
            return null;
        }
    }

    function cacheSiteLinkSettings(settings) {
        try {
            localStorage.setItem(SITE_SETTINGS_CACHE_KEY, JSON.stringify({
                schema: SITE_SETTINGS_CACHE_SCHEMA,
                buildId: DOLL_BUILD_ID,
                savedAt: Date.now(),
                value: settings
            }));
        } catch (error) {
            // Private browsing and locked-down storage still use static defaults.
        }
    }

    let siteLinkSettings = readCachedSiteLinkSettings() || { ...DEFAULT_LINK_SETTINGS };
    let applySiteLinkSettingsToDom = null;
    let resolveSiteClientReady;
    const siteClientReady = new Promise(resolve => {
        resolveSiteClientReady = resolve;
    });

    // ===== ENHANCED AUDIO HANDLING =====
    const audio = new Audio('hehe.mp3');
    audio.preload = 'auto';
    audio.loop = true;
    audio.playsInline = true;
    audio.setAttribute('playsinline', '');
    const PROJECT_AUDIO_SCALE = 0.70;
    const backgroundMusicVolume = 0.4;
    let backgroundAudioGain = null;
    const BACKGROUND_FADE_IN_MS = 900;
    let backgroundMusicRequestedVolume = backgroundMusicVolume;
    let backgroundFadeLevel = 0;
    let backgroundFadeStartedAt = 0;
    let backgroundFadeFrame = null;
    let audioPlayed = false;
    let backgroundMusicRequested = false;
    let backgroundMusicUnlocked = false;
    let backgroundMusicRetryArmed = false;
    let backgroundMusicPlayPromise = null;
    const UI_SOUND_VERSION = '6';
    const uiSounds = {
        tap: `CUT1.mp3?v=${UI_SOUND_VERSION}`,
        link: `CUT2.mp3?v=${UI_SOUND_VERSION}`,
        submit: `CUT3.mp3?v=${UI_SOUND_VERSION}`,
        submitOkiedokie: `okiedokielokie.mp3?v=${UI_SOUND_VERSION}`,
        submitBooorin: `booorin.mp3?v=${UI_SOUND_VERSION}`,
        bubble: 'bubble.mp3?v=1'
    };
    const anonymousSubmitSoundTypes = Object.freeze([
        'submit',
        'submitOkiedokie',
        'submitBooorin'
    ]);
    let anonymousSubmitSoundQueue = [];
    let lastAnonymousSubmitSoundType = '';
    function setBackgroundMusicVolume(volume) {
        backgroundMusicRequestedVolume = volume;
        applyBackgroundMusicVolume();
    }

    function applyBackgroundMusicVolume() {
        const volume = backgroundMusicRequestedVolume * backgroundFadeLevel * PROJECT_AUDIO_SCALE;
        if (backgroundAudioGain) {
            backgroundAudioGain.gain.value = volume;
        } else {
            audio.volume = volume;
        }
    }

    function updateBackgroundFade() {
        if (!backgroundMusicRequested || audio.paused) {
            backgroundFadeFrame = null;
            return;
        }

        const elapsed = Math.max(0, performance.now() - backgroundFadeStartedAt);
        backgroundFadeLevel = Math.min(1, elapsed / BACKGROUND_FADE_IN_MS);
        applyBackgroundMusicVolume();

        if (backgroundFadeLevel < 1) {
            backgroundFadeFrame = requestAnimationFrame(updateBackgroundFade);
        } else {
            backgroundFadeFrame = null;
        }
    }

    function startBackgroundFadeLoop({ restart = false } = {}) {
        if (backgroundFadeFrame !== null) cancelAnimationFrame(backgroundFadeFrame);
        if (restart || !backgroundFadeStartedAt) {
            backgroundFadeStartedAt = performance.now();
            backgroundFadeLevel = 0;
            applyBackgroundMusicVolume();
        }
        updateBackgroundFade();
    }

    function stopBackgroundFadeLoop() {
        if (backgroundFadeFrame === null) return;
        cancelAnimationFrame(backgroundFadeFrame);
        backgroundFadeFrame = null;
    }

    // Start the plain media element inside the visitor's actual entry gesture.
    // Safari may pause media that was started muted and then unmuted later, so
    // this is intentionally an audible start (with our short volume fade), not
    // a delayed-unmute autoplay workaround.
    function primeBackgroundMusic() {
        if (!audio.paused) {
            backgroundMusicUnlocked = true;
            return;
        }
        audio.muted = false;
        startBackgroundMusic();
    }

    function armBackgroundMusicRetry() {
        if (backgroundMusicRetryArmed) return;
        backgroundMusicRetryArmed = true;
        const retry = () => {
            backgroundMusicRetryArmed = false;
            document.removeEventListener('pointerdown', retry, true);
            document.removeEventListener('pointerup', retry, true);
            document.removeEventListener('click', retry, true);
            document.removeEventListener('keydown', retry, true);
            // Keep play() inside this trusted event so Safari accepts it.
            startBackgroundMusic();
        };
        document.addEventListener('pointerdown', retry, { once: true, capture: true });
        document.addEventListener('pointerup', retry, { once: true, capture: true });
        document.addEventListener('click', retry, { once: true, capture: true });
        document.addEventListener('keydown', retry, { once: true, capture: true });
    }

    function startBackgroundMusic() {
        backgroundMusicRequested = true;
        if (audioPlayed && !audio.paused) {
            audio.muted = false;
            backgroundFadeLevel = 1;
            applyBackgroundMusicVolume();
            return;
        }
        // The final bubble and the shared entry-dismiss path can both reach
        // this function. Reuse the in-flight play request instead of issuing
        // two competing media starts while Safari is still resolving the
        // first trusted gesture.
        if (backgroundMusicPlayPromise) return;

        const firstAudibleStart = !audioPlayed;
        audioPlayed = true;
        audio.muted = false;
        if (firstAudibleStart) {
            try {
                audio.currentTime = 0;
            } catch (error) {
                // Metadata may still be settling; play() below remains safe.
            }
        }
        let playAttempt;
        try {
            playAttempt = audio.play();
        } catch (error) {
            audioPlayed = false;
            backgroundMusicUnlocked = false;
            armBackgroundMusicRetry();
            return;
        }
        // Modern browsers return a Promise; older iOS WebViews may return
        // undefined even when playback starts successfully.
        const currentPlayPromise = Promise.resolve(playAttempt)
            .then(() => {
                if (audio.paused) throw new Error('background music remained paused');
                backgroundMusicUnlocked = true;
                if (firstAudibleStart) {
                    startBackgroundFadeLoop({ restart: true });
                } else {
                    backgroundFadeLevel = 1;
                    applyBackgroundMusicVolume();
                }
            })
            .catch(() => {
                audioPlayed = false;
                backgroundMusicUnlocked = false;
                armBackgroundMusicRetry();
            })
            .finally(() => {
                if (backgroundMusicPlayPromise === currentPlayPromise) {
                    backgroundMusicPlayPromise = null;
                }
            });
        backgroundMusicPlayPromise = currentPlayPromise;
    }

    audio.addEventListener('pause', () => {
        stopBackgroundFadeLoop();
        if (backgroundMusicRequested && !document.hidden) {
            armBackgroundMusicRetry();
        }
    });
    setBackgroundMusicVolume(backgroundMusicVolume);
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    let uiAudioContext = null;
    if (AudioContextClass) {
        try {
            uiAudioContext = new AudioContextClass();
        } catch (error) {
            // Older or constrained webviews keep the HTML fallback path.
        }
    }
    const uiAudioBuffers = {};
    const activeUiVoices = new Set();
    const MAX_UI_AUDIO_VOICES = 12;
    const UI_SOUND_MIN_INTERVAL_MS = 28;
    const lastUiSoundAt = new Map();
    let uiAudioOutput = null;
    if (uiAudioContext) {
        const compressor = uiAudioContext.createDynamicsCompressor();
        const masterGain = uiAudioContext.createGain();
        compressor.threshold.value = -12;
        compressor.knee.value = 12;
        compressor.ratio.value = 6;
        compressor.attack.value = 0.003;
        compressor.release.value = 0.14;
        masterGain.gain.value = 0.82 * PROJECT_AUDIO_SCALE;
        compressor.connect(masterGain);
        masterGain.connect(uiAudioContext.destination);
        uiAudioOutput = compressor;

        void Promise.all(Object.entries(uiSounds).map(async ([type, src]) => {
            try {
                const response = await fetch(src, { cache: 'force-cache' });
                if (!response.ok) throw new Error(`${type} sound ${response.status}`);
                const encoded = await response.arrayBuffer();
                uiAudioBuffers[type] = await uiAudioContext.decodeAudioData(encoded);
            } catch (error) {
                // The single-player fallback below remains available.
            }
        }));
    }

    const uiSoundFallbacks = Object.fromEntries(Object.entries(uiSounds).map(([type, src]) => {
        const sound = new Audio(src);
        sound.preload = 'auto';
        sound.volume = PROJECT_AUDIO_SCALE;
        sound.playsInline = true;
        sound.setAttribute('playsinline', '');
        sound.load();
        return [type, sound];
    }));

    const fallbackAudioGains = new WeakMap();

    function connectBackgroundAudioMixer() {
        if (!uiAudioContext || backgroundAudioGain) return;
        try {
            const source = uiAudioContext.createMediaElementSource(audio);
            backgroundAudioGain = uiAudioContext.createGain();
            source.connect(backgroundAudioGain);
            backgroundAudioGain.connect(uiAudioContext.destination);
            // iOS media-element volume may be read-only. Apply the complete
            // existing fade and volume through Web Audio, exactly once.
            audio.volume = 1;
            applyBackgroundMusicVolume();
        } catch (error) {}
    }

    function resumeUiAudioMixer() {
        connectBackgroundAudioMixer();
        if (!uiAudioContext || uiAudioContext.state === 'running') return;
        try {
            const resumeAttempt = uiAudioContext.resume();
            resumeAttempt?.catch?.(() => {});
        } catch (error) {}
    }

    // iOS requires Web Audio to be unlocked by an explicit gesture. Pointerup
    // runs before the following click, so ordinary buttons reach their click
    // handler with the shared mixer already awake. The first-ever sound still
    // has the safe HTML fallback if resume() has not settled yet.
    document.addEventListener('pointerup', resumeUiAudioMixer, { capture: true, passive: true });
    document.addEventListener('click', resumeUiAudioMixer, { capture: true, passive: true });
    document.addEventListener('keydown', resumeUiAudioMixer, { capture: true });

    function playMixedUiSound(type) {
        const buffer = uiAudioBuffers[type];
        if (!uiAudioContext || uiAudioContext.state !== 'running' || !uiAudioOutput || !buffer) {
            return false;
        }
        if (activeUiVoices.size >= MAX_UI_AUDIO_VOICES) return true;

        const source = uiAudioContext.createBufferSource();
        const voiceGain = uiAudioContext.createGain();
        const startAt = uiAudioContext.currentTime;
        const endAt = startAt + buffer.duration;
        const attackEnd = Math.min(endAt, startAt + 0.003);
        const releaseStart = Math.max(attackEnd, endAt - 0.008);
        source.buffer = buffer;
        voiceGain.gain.setValueAtTime(0, startAt);
        voiceGain.gain.linearRampToValueAtTime(1, attackEnd);
        voiceGain.gain.setValueAtTime(1, releaseStart);
        voiceGain.gain.linearRampToValueAtTime(0, endAt);
        source.connect(voiceGain);
        voiceGain.connect(uiAudioOutput);

        const voice = { source, voiceGain };
        activeUiVoices.add(voice);
        source.onended = () => {
            activeUiVoices.delete(voice);
            try { source.disconnect(); } catch (error) {}
            try { voiceGain.disconnect(); } catch (error) {}
        };
        source.start(startAt);
        return true;
    }

    function playFallbackUiSound(type) {
        const sound = uiSoundFallbacks[type];
        // Never restart an active fallback: cutting a waveform is the glitch
        // we are avoiding. Once Web Audio unlocks, all later taps can overlap.
        if (!sound || !sound.paused) return;
        try {
            if (uiAudioContext && !fallbackAudioGains.has(sound)) {
                const source = uiAudioContext.createMediaElementSource(sound);
                const gain = uiAudioContext.createGain();
                gain.gain.value = PROJECT_AUDIO_SCALE;
                source.connect(gain);
                gain.connect(uiAudioContext.destination);
                fallbackAudioGains.set(sound, gain);
                sound.volume = 1;
            }
            sound.currentTime = 0;
            const playAttempt = sound.play();
            playAttempt?.catch?.(() => {});
        } catch (error) {}
    }

    const VISITOR_ID_TIMEOUT_MS = 1800;
    let visitorIdentityPromise = null;
    let inMemoryFallbackVisitorId = '';

    function getFallbackVisitorId() {
        if (inMemoryFallbackVisitorId) return inMemoryFallbackVisitorId;
        const storageKey = 'doll-fallback-visitor-id';
        try {
            const stored = window.localStorage.getItem(storageKey);
            if (stored) {
                inMemoryFallbackVisitorId = stored;
                return stored;
            }
        } catch (error) {}

        const randomPart = window.crypto?.randomUUID?.()
            || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
        inMemoryFallbackVisitorId = `anon:${randomPart}`;
        try {
            window.localStorage.setItem(storageKey, inMemoryFallbackVisitorId);
        } catch (error) {}
        return inMemoryFallbackVisitorId;
    }

    function getVisitorIdentity() {
        if (visitorIdentityPromise) return visitorIdentityPromise;
        const fallbackId = getFallbackVisitorId();
        const controller = typeof window.AbortController === 'function'
            ? new AbortController()
            : null;
        let timeoutId = 0;
        const ipRequest = fetch('https://api.ipify.org?format=json', {
            signal: controller?.signal,
            cache: 'no-store',
        }).then(async response => {
            if (!response.ok) throw new Error(`ip lookup ${response.status}`);
            const payload = await response.json();
            const ip = String(payload?.ip || '').trim();
            return ip || fallbackId;
        }).catch(() => fallbackId);
        const timeout = new Promise(resolve => {
            timeoutId = window.setTimeout(() => {
                controller?.abort();
                resolve(fallbackId);
            }, VISITOR_ID_TIMEOUT_MS);
        });
        visitorIdentityPromise = Promise.race([ipRequest, timeout])
            .finally(() => window.clearTimeout(timeoutId));
        return visitorIdentityPromise;
    }
    function playUiSound(type) {
        if (!uiSounds[type]) return;

        // If iOS interrupted the looping media element, an ordinary site tap
        // is the next trusted gesture and should restore it immediately.
        if (backgroundMusicRequested && audio.paused && !document.hidden) {
            startBackgroundMusic();
        }
        const now = performance.now();
        if (now - (lastUiSoundAt.get(type) || 0) < UI_SOUND_MIN_INTERVAL_MS) return;
        lastUiSoundAt.set(type, now);
        resumeUiAudioMixer();
        if (!playMixedUiSound(type)) playFallbackUiSound(type);
    }

    function refillAnonymousSubmitSoundQueue() {
        anonymousSubmitSoundQueue = [...anonymousSubmitSoundTypes];
        for (let index = anonymousSubmitSoundQueue.length - 1; index > 0; index -= 1) {
            const swapIndex = Math.floor(Math.random() * (index + 1));
            [anonymousSubmitSoundQueue[index], anonymousSubmitSoundQueue[swapIndex]] = [
                anonymousSubmitSoundQueue[swapIndex],
                anonymousSubmitSoundQueue[index]
            ];
        }

        // Each shuffled cycle contains every sound exactly once. Also guard
        // the cycle boundary so the last sound from one shuffle can never be
        // the first sound from the next shuffle.
        if (anonymousSubmitSoundQueue[0] === lastAnonymousSubmitSoundType) {
            const swapIndex = 1 + Math.floor(Math.random() * (anonymousSubmitSoundQueue.length - 1));
            [anonymousSubmitSoundQueue[0], anonymousSubmitSoundQueue[swapIndex]] = [
                anonymousSubmitSoundQueue[swapIndex],
                anonymousSubmitSoundQueue[0]
            ];
        }
    }

    function playAnonymousSubmitSound() {
        if (!anonymousSubmitSoundQueue.length) refillAnonymousSubmitSoundQueue();
        const type = anonymousSubmitSoundQueue.shift();
        if (!type) return;
        lastAnonymousSubmitSoundType = type;
        playUiSound(type);
    }

    window.dollPlayUiSound = playUiSound;

    function wait(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    function loadDeferredImage(image, dataKey) {
        if (!(image instanceof HTMLImageElement)
            || image.getAttribute('src')
            || image.dataset.deferredLoadStarted === 'true') return;
        const src = String(image.dataset[dataKey] || '').trim();
        if (!src) return;
        image.dataset.deferredLoadStarted = 'true';
        const handleLoad = () => {
            image.removeEventListener('error', handleError);
            delete image.dataset.deferredLoadStarted;
            delete image.dataset[dataKey];
            image.style.removeProperty('display');
        };
        const handleError = () => {
            image.removeEventListener('load', handleLoad);
            delete image.dataset.deferredLoadStarted;
            image.removeAttribute('src');
        };
        image.addEventListener('load', handleLoad, { once: true });
        image.addEventListener('error', handleError, { once: true });
        image.src = src;
    }

    function createUnavailableSupabaseClient() {
        const unavailableError = {
            message: 'Connection is unavailable right now. Please try again.'
        };

        function createSelectQuery(single = false) {
            let abortSignal = null;

            const getResult = () => {
                if (abortSignal?.aborted) {
                    const abortError = new Error('The request was aborted.');
                    abortError.name = 'AbortError';
                    return Promise.reject(abortError);
                }

                return Promise.resolve({
                    data: single ? null : [],
                    error: single ? { code: 'PGRST116', message: 'No rows found' } : null
                });
            };

            const query = {
                eq: () => query,
                not: () => query,
                order: () => query,
                limit: () => query,
                abortSignal: signal => {
                    abortSignal = signal;
                    return query;
                },
                single: () => createSelectQuery(true),
                then: (resolve, reject) => getResult().then(resolve, reject),
                catch: callback => getResult().catch(callback)
            };

            return query;
        }

        return {
            // Public panels must distinguish a missing Supabase SDK/client
            // from a real, successful query that simply returned no rows.
            // Without this marker the :3 panel could silently present an
            // empty state forever after a CDN/network failure.
            __dollUnavailable: true,
            from: () => ({
                select: () => createSelectQuery(),
                insert: () => Promise.resolve({ data: null, error: unavailableError }),
                update: () => ({
                    eq: () => ({
                        eq: () => Promise.resolve({ data: null, error: unavailableError })
                    })
                }),
                delete: () => ({
                    eq: () => ({
                        eq: () => Promise.resolve({ data: null, error: unavailableError })
                    })
                })
            })
        };
    }

    function createMainSupabaseClient(createClient) {
        return createClient(MAIN_SUPABASE_URL, MAIN_SUPABASE_ANON_KEY, {
            db: {
                schema: 'public'
            },
            auth: {
                persistSession: true,
                autoRefreshToken: true
            }
        });
    }

    let submitPopupTimer = null;

    // A stalled connection used to leave "Send" spinning forever; past the
    // deadline the send fails like any other error and can be retried.
    function withSubmitDeadline(query, ms) {
        const controller = typeof window.AbortController === 'function'
            ? new AbortController()
            : null;
        const request = controller && typeof query?.abortSignal === 'function'
            ? query.abortSignal(controller.signal)
            : query;
        let timer;
        const deadline = new Promise((_, reject) => {
            timer = window.setTimeout(() => {
                reject(new Error('The connection timed out. Please try again.'));
                controller?.abort();
            }, ms);
        });
        return Promise.race([Promise.resolve(request), deadline])
            .finally(() => window.clearTimeout(timer));
    }

    function showSubmitPopup(message) {
        let popup = document.getElementById('submit-popup');
        let popupMessage = document.getElementById('submit-popup-message');
        if (!popup || !popupMessage) {
            popup = document.createElement('div');
            popup.className = 'submit-popup';
            popup.id = 'submit-popup';
            popup.setAttribute('aria-hidden', 'true');
            popup.setAttribute('data-nosnippet', '');
            popup.innerHTML = '<div class="submit-popup-card"><p id="submit-popup-message"></p></div>';
            document.body.appendChild(popup);
            popupMessage = document.getElementById('submit-popup-message');
        }

        popupMessage.textContent = message;
        // The popup itself is decorative (aria-hidden); screen readers get
        // the same words through a hidden polite status line.
        let srStatus = document.getElementById('submit-sr-status');
        if (!srStatus) {
            srStatus = document.createElement('p');
            srStatus.id = 'submit-sr-status';
            srStatus.className = 'visually-hidden';
            srStatus.setAttribute('role', 'status');
            document.body.appendChild(srStatus);
        }
        srStatus.textContent = '';
        window.setTimeout(() => { srStatus.textContent = message; }, 60);
        popup.classList.add('show');
        popup.setAttribute('aria-hidden', 'false');
        clearTimeout(submitPopupTimer);
        submitPopupTimer = setTimeout(() => {
            popup.classList.remove('show');
            popup.setAttribute('aria-hidden', 'true');
        }, 1500);
    }

    function showSubmitPopupAndWait(message) {
        showSubmitPopup(message);
        return wait(1500);
    }

    function resolveSiteRoute(route) {
        if (window.location.protocol === 'file:') {
            return route.replace(/\/$/, '/index.html');
        }

        const cleanRoute = route.replace(/^\/+/, '');
        const currentPath = window.location.pathname;
        const lastSegment = currentPath.split('/').pop() || '';
        const currentDir = currentPath.endsWith('/')
            ? currentPath
            : lastSegment.includes('.')
                ? currentPath.replace(/\/[^/]*$/, '/')
                : `${currentPath}/`;

        return new URL(cleanRoute, `${window.location.origin}${currentDir}`).href;
    }

    function setSendButtonLoading(button, isLoading) {
        if (!button) return;

        if (!button.dataset.defaultText) {
            button.dataset.defaultText = button.textContent;
        }

        button.disabled = isLoading;
        button.classList.toggle('is-loading', isLoading);
        button.innerHTML = isLoading
            ? '<span class="send-loading-dot" aria-hidden="true"></span><span>Sending</span>'
            : button.dataset.defaultText;
    }

    function getFocusableElements(container) {
        if (!container) return [];
        return Array.from(container.querySelectorAll([
            'a[href]',
            'button:not([disabled])',
            'input:not([disabled])',
            'textarea:not([disabled])',
            'select:not([disabled])',
            '[role="button"]',
            '[tabindex]:not([tabindex="-1"])'
        ].join(','))).filter(element => {
            const style = window.getComputedStyle(element);
            return style.display !== 'none'
                && style.visibility !== 'hidden'
                && element.getClientRects().length > 0;
        });
    }

    function trapFocusWithin(container, event) {
        if (event.key !== 'Tab') return;
        const focusable = getFocusableElements(container);
        if (!focusable.length) {
            event.preventDefault();
            container.focus?.({ preventScroll: true });
            return;
        }

        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus({ preventScroll: true });
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus({ preventScroll: true });
        }
    }

    function initAdminGate() {
        const trigger = document.getElementById('admin-gate-trigger');
        const gate = document.getElementById('admin-gate');
        const form = document.getElementById('admin-gate-form');
        const input = document.getElementById('admin-gate-code');
        const error = document.getElementById('admin-gate-error');
        const closeButton = document.getElementById('admin-gate-close');
        if (!trigger || !gate || !form || !input) return;

        const adminCode = '7769';
        let tapCount = 0;
        let tapResetTimer = null;
        let activeTouch = null;
        let lastTouch = null;
        let gateReturnFocus = null;
        const mainScreen = document.getElementById('main-screen');
        let mainScreenWasInert = false;

        function resetTaps() {
            tapCount = 0;
            clearTimeout(tapResetTimer);
        }

        function playGateSound(type) {
            // Audio can be interrupted by iOS; access must still work.
            try { playUiSound(type); } catch (audioError) {}
        }

        function showGate() {
            if (gate.classList.contains('show')) return;
            resetTaps();
            gateReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            mainScreenWasInert = mainScreen?.inert || false;
            if (mainScreen) mainScreen.inert = true;
            gate.classList.add('show');
            gate.setAttribute('aria-hidden', 'false');
            // Inert while closed, so Tab can't wander into the invisible gate.
            gate.inert = false;
            input.value = '';
            if (error) error.textContent = '';
            // iOS opens its keyboard only while focus belongs to this gesture.
            input.focus({ preventScroll: true });
        }

        function hideGate() {
            gate.classList.remove('show');
            gate.setAttribute('aria-hidden', 'true');
            gate.inert = true;
            if (mainScreen) mainScreen.inert = mainScreenWasInert;
            gateReturnFocus?.focus?.({ preventScroll: true });
            gateReturnFocus = null;
        }

        function countTap() {
            tapCount++;
            clearTimeout(tapResetTimer);
            tapResetTimer = setTimeout(resetTaps, 2600);

            if (tapCount >= 5) {
                showGate();
                playGateSound('tap');
            }
        }

        function isTouchClick(event) {
            return lastTouch && performance.now() - lastTouch.at < 800
                && Math.hypot(event.clientX - lastTouch.x, event.clientY - lastTouch.y) < 24;
        }

        // Count the completed touch itself. Safari can omit or delay its
        // compatibility click during repeated taps on moving artwork.
        trigger.addEventListener('touchstart', event => {
            if (event.touches.length !== 1) {
                activeTouch = null;
                resetTaps();
                return;
            }
            const touch = event.touches[0];
            activeTouch = { id: touch.identifier, x: touch.clientX, y: touch.clientY, at: performance.now() };
        }, { passive: true });
        trigger.addEventListener('touchmove', event => {
            const touch = Array.from(event.touches).find(touch => touch.identifier === activeTouch?.id);
            if (!touch || Math.hypot(touch.clientX - activeTouch.x, touch.clientY - activeTouch.y) > 14) {
                activeTouch = null;
                resetTaps();
            }
        }, { passive: true });
        trigger.addEventListener('touchcancel', () => {
            activeTouch = null;
            resetTaps();
        }, { passive: true });
        trigger.addEventListener('touchend', event => {
            const start = activeTouch;
            activeTouch = null;
            const touch = Array.from(event.changedTouches).find(touch => touch.identifier === start?.id);
            if (!start || !touch || event.touches.length) return;
            if (performance.now() - start.at > 1000
                || Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 14) {
                resetTaps();
                return;
            }
            lastTouch = { x: touch.clientX, y: touch.clientY, at: performance.now() };
            // Suppress the generated click, including the fifth tap's click
            // landing on the newly opened dialog backdrop and closing it.
            if (event.cancelable) event.preventDefault();
            countTap();
        }, { passive: false });

        trigger.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                showGate();
            }
        });
        trigger.addEventListener('click', function(event) {
            if (isTouchClick(event)) return;
            // Assistive activation can supply a click without a keyboard event.
            if (event.detail === 0) {
                showGate();
                return;
            }
            countTap();
        });

        form.addEventListener('submit', function(e) {
            e.preventDefault();
            if (input.value.trim() !== adminCode) {
                if (error) error.textContent = 'nope';
                playGateSound('tap');
                input.select();
                return;
            }

            // Private browsing can refuse storage; the admin login still works.
            try { sessionStorage.setItem('doll_admin_gate', 'open'); } catch (storageError) {}
            playGateSound('link');
            window.location.href = resolveSiteRoute('admin/');
        });

        closeButton?.addEventListener('click', hideGate);
        gate.addEventListener('click', function(e) {
            if (e.target === gate && !isTouchClick(e)) hideGate();
        });
        gate.addEventListener('keydown', function(e) {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                hideGate();
                return;
            }
            trapFocusWithin(gate, e);
        });
    }

    initAdminGate();

    // The page itself never scrolls (body overflow is hidden), but focus or
    // scrollIntoView could still nudge it, and iOS can leave it pushed up
    // after its keyboard closes; either left a blank band under the footer
    // until reload. Snap back, except while someone is typing, when iOS
    // moves the page to keep the text field in view.
    (function keepPageUnscrolled() {
        const isTyping = () => {
            const active = document.activeElement;
            return Boolean(active?.matches?.('input, textarea, [contenteditable]:not([contenteditable="false"])'));
        };
        // A finger moving the page is a person, not a stray nudge: leave it.
        let lastTouchMoveAt = 0;
        document.addEventListener('touchmove', () => { lastTouchMoveAt = Date.now(); }, { passive: true });
        const snapBack = () => {
            if (!window.scrollX && !window.scrollY) return;
            if (isTyping() || Date.now() - lastTouchMoveAt < 1500) return;
            window.scrollTo(0, 0);
        };
        window.addEventListener('scroll', snapBack, { passive: true });
        document.addEventListener('focusout', () => window.setTimeout(snapBack, 350));
    }());

    function initNotePeel() {
        const noteTarget = document.getElementById('note-peel-target');
        const note = document.querySelector('.note-image');
        const peelHandle = noteTarget?.querySelector('.note-peel-handle');
        const frontFace = noteTarget?.querySelector('.note-front-face');
        const foldLayer = noteTarget?.querySelector('.note-fold-layer');
        const foldBack = foldLayer?.querySelector('.note-fold-back');
        const foldShadow = foldLayer?.querySelector('.note-fold-shadow');
        const creaseShadow = foldLayer?.querySelector('.note-fold-crease-shadow');
        const creaseHighlight = foldLayer?.querySelector('.note-fold-crease-highlight');
        const underSign = document.querySelector('.note-under-sign');
        if (!noteTarget || !note || !peelHandle || !frontFace || !foldLayer
            || !foldBack || !foldShadow || !creaseShadow || !creaseHighlight) return;

        let startX = 0;
        let startY = 0;
        let currentProgress = 0;
        let dragging = false;
        let detaching = false;
        let foldFrame = 0;
        let motionFrame = 0;
        let queuedPoint = null;
        let noteWidth = 254;
        let noteHeight = 107;
        let pointerScaleX = 1;
        let pointerScaleY = 1;
        let detachDistance = 280;
        let corner = { x: 246, y: 93 };
        let paperOutline = [];
        let renderedPoint = { ...corner };

        // Normalized from the note PNG's real alpha contour. The visible
        // lower-right tip is inset from its transparent rectangular bounds,
        // so the fold must originate from this contour rather than 100%/100%.
        // Measured on note-paper-v4-half-height.png (599x252); its contour is
        // the tall note-paper-v4.png's with the lower edge moved up 252px.
        const NOTE_TIP = { x: 579 / 599, y: 219 / 252 };
        const NOTE_OUTLINE = [
            { x: 6 / 599, y: 1 / 252 },
            { x: 596 / 599, y: 1 / 252 },
            { x: 598 / 599, y: 168 / 252 },
            { x: 594 / 599, y: 188 / 252 },
            { x: 587 / 599, y: 208 / 252 },
            { ...NOTE_TIP },
            { x: 574 / 599, y: 223 / 252 },
            { x: 555 / 599, y: 233 / 252 },
            { x: 520 / 599, y: 240 / 252 },
            { x: 480 / 599, y: 244 / 252 },
            { x: 400 / 599, y: 247 / 252 },
            { x: 300 / 599, y: 248 / 252 },
            { x: 200 / 599, y: 249 / 252 },
            { x: 100 / 599, y: 249 / 252 },
            { x: 25 / 599, y: 250 / 252 },
            { x: 3 / 599, y: 248 / 252 }
        ];

        const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
        const dot = (a, b) => a.x * b.x + a.y * b.y;

        function showUnderSign() {
            if (!underSign) return;
            loadDeferredImage(underSign, 'noteUnderSrc');
            underSign.hidden = false;
            underSign.setAttribute('aria-hidden', 'false');
        }

        function hideUnderSign() {
            if (!underSign) return;
            underSign.hidden = true;
            underSign.setAttribute('aria-hidden', 'true');
        }

        hideUnderSign();

        function setSvgLine(line, points) {
            if (points.length < 2) {
                line.removeAttribute('x1');
                line.removeAttribute('y1');
                line.removeAttribute('x2');
                line.removeAttribute('y2');
                return;
            }
            line.setAttribute('x1', points[0].x.toFixed(2));
            line.setAttribute('y1', points[0].y.toFixed(2));
            line.setAttribute('x2', points[1].x.toFixed(2));
            line.setAttribute('y2', points[1].y.toFixed(2));
        }

        function polygonPoints(points) {
            return points.map(point => `${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(' ');
        }

        function clipPolygon(points, normal, boundary, keepFront) {
            const clipped = [];
            const isInside = point => {
                const side = dot(normal, point) - boundary;
                return keepFront ? side <= 0.01 : side >= -0.01;
            };

            for (let index = 0; index < points.length; index += 1) {
                const start = points[index];
                const end = points[(index + 1) % points.length];
                const startInside = isInside(start);
                const endInside = isInside(end);

                if (startInside) clipped.push(start);
                if (startInside === endInside) continue;

                const startDistance = dot(normal, start) - boundary;
                const endDistance = dot(normal, end) - boundary;
                const denominator = startDistance - endDistance;
                if (Math.abs(denominator) < 0.0001) continue;
                const amount = clamp(startDistance / denominator, 0, 1);
                clipped.push({
                    x: start.x + (end.x - start.x) * amount,
                    y: start.y + (end.y - start.y) * amount
                });
            }
            return clipped;
        }

        function getCreasePoints(rectangle, normal, boundary) {
            const points = [];
            const addPoint = point => {
                if (!points.some(existing => Math.hypot(existing.x - point.x, existing.y - point.y) < 0.2)) {
                    points.push(point);
                }
            };

            for (let index = 0; index < rectangle.length; index += 1) {
                const start = rectangle[index];
                const end = rectangle[(index + 1) % rectangle.length];
                const startDistance = dot(normal, start) - boundary;
                const endDistance = dot(normal, end) - boundary;
                if (Math.abs(startDistance) < 0.01) addPoint(start);
                if (startDistance * endDistance >= 0) continue;
                const amount = startDistance / (startDistance - endDistance);
                addPoint({
                    x: start.x + (end.x - start.x) * amount,
                    y: start.y + (end.y - start.y) * amount
                });
            }
            return points.slice(0, 2);
        }

        function updatePeelMetrics() {
            noteWidth = frontFace.offsetWidth;
            noteHeight = frontFace.offsetHeight;
            corner = { x: NOTE_TIP.x * noteWidth, y: NOTE_TIP.y * noteHeight };
            paperOutline = NOTE_OUTLINE.map(point => ({
                x: point.x * noteWidth,
                y: point.y * noteHeight
            }));
            detachDistance = Math.hypot(corner.x - paperOutline[0].x, corner.y - paperOutline[0].y) * 0.84;
            foldLayer.setAttribute('viewBox', `0 0 ${noteWidth} ${noteHeight}`);
        }

        function clearFoldGeometry() {
            frontFace.style.removeProperty('clip-path');
            foldBack.removeAttribute('points');
            foldShadow.removeAttribute('points');
            setSvgLine(creaseShadow, []);
            setSvgLine(creaseHighlight, []);
            noteTarget.classList.remove('fold-active');
            noteTarget.style.removeProperty('--note-shadow-strength');
            currentProgress = 0;
            renderedPoint = { ...corner };
        }

        function renderFold(point) {
            const distance = Math.hypot(corner.x - point.x, corner.y - point.y);
            renderedPoint = { ...point };
            currentProgress = clamp(distance / detachDistance, 0, 1);
            const shadowStrength = Math.pow(1 - currentProgress, 1.55);
            noteTarget.style.setProperty('--note-shadow-strength', shadowStrength.toFixed(4));
            if (distance < 0.75) {
                clearFoldGeometry();
                return;
            }

            const normal = { x: corner.x - point.x, y: corner.y - point.y };
            const normalLengthSquared = dot(normal, normal);
            const boundary = (dot(corner, corner) - dot(point, point)) / 2;
            const front = clipPolygon(paperOutline, normal, boundary, true);
            const folded = clipPolygon(paperOutline, normal, boundary, false).map(original => {
                const distanceFromCrease = (dot(normal, original) - boundary) / normalLengthSquared;
                return {
                    x: original.x - 2 * distanceFromCrease * normal.x,
                    y: original.y - 2 * distanceFromCrease * normal.y
                };
            });
            const crease = getCreasePoints(paperOutline, normal, boundary);

            if (front.length >= 3) {
                frontFace.style.clipPath = `polygon(${front.map(vertex => `${vertex.x.toFixed(2)}px ${vertex.y.toFixed(2)}px`).join(', ')})`;
            } else {
                frontFace.style.clipPath = 'polygon(0 0, 0 0, 0 0)';
            }
            const foldedPoints = polygonPoints(folded);
            foldBack.setAttribute('points', foldedPoints);
            foldShadow.setAttribute('points', foldedPoints);
            setSvgLine(creaseShadow, crease);
            setSvgLine(creaseHighlight, crease);
            noteTarget.classList.add('fold-active');
        }

        function queueFold(point) {
            queuedPoint = point;
            if (foldFrame) return;
            foldFrame = window.requestAnimationFrame(() => {
                foldFrame = 0;
                const nextPoint = queuedPoint;
                queuedPoint = null;
                if (nextPoint) renderFold(nextPoint);
            });
        }

        function flushQueuedFold() {
            if (foldFrame) window.cancelAnimationFrame(foldFrame);
            foldFrame = 0;
            if (!queuedPoint) return;
            const nextPoint = queuedPoint;
            queuedPoint = null;
            renderFold(nextPoint);
        }

        function animateFold(from, to, duration, onComplete) {
            if (motionFrame) window.cancelAnimationFrame(motionFrame);
            const startedAt = performance.now();
            const tick = now => {
                const elapsed = clamp((now - startedAt) / duration, 0, 1);
                const eased = 1 - Math.pow(1 - elapsed, 3);
                renderFold({
                    x: from.x + (to.x - from.x) * eased,
                    y: from.y + (to.y - from.y) * eased
                });
                if (elapsed < 1) {
                    motionFrame = window.requestAnimationFrame(tick);
                    return;
                }
                motionFrame = 0;
                onComplete?.();
            };
            motionFrame = window.requestAnimationFrame(tick);
        }

        // The note ends the scrolling Links panel. While peeled, it rides
        // in a fixed layer over its current visible spot so the flap and
        // fall-away aren't clipped; afterwards it goes back in place.
        const noteStage = noteTarget.closest('.links-note-stage');
        const noteScroller = noteTarget.closest('.social-links-panel');
        let noteLiftLayer = null;

        function liftNote() {
            if (!noteStage || !noteScroller || noteLiftLayer) return;
            const scrollTop = noteScroller.scrollTop;
            const rect = noteStage.getBoundingClientRect();
            noteLiftLayer = document.createElement('div');
            noteLiftLayer.className = 'links-note-stage note-lift-layer';
            noteLiftLayer.style.left = `${rect.left}px`;
            noteLiftLayer.style.top = `${rect.top}px`;
            noteLiftLayer.style.width = `${rect.width}px`;
            noteLiftLayer.style.height = `${rect.height}px`;
            (noteStage.closest('.main-screen') || document.body).appendChild(noteLiftLayer);
            noteLiftLayer.appendChild(noteTarget);
            // Reparenting must not move the list through browser scroll anchoring.
            noteScroller.scrollTop = scrollTop;
        }

        function lowerNote() {
            if (!noteLiftLayer) return;
            const scrollTop = noteScroller.scrollTop;
            // Back in front of the sticker, which its sibling rules expect.
            noteStage.insertBefore(noteTarget, noteStage.firstChild);
            noteLiftLayer.remove();
            noteLiftLayer = null;
            noteScroller.scrollTop = scrollTop;
        }

        function resetPeel() {
            if (detaching) return;
            dragging = false;
            flushQueuedFold();
            noteTarget.classList.remove('peeling', 'completing', 'detached');
            noteTarget.classList.add('resetting');
            const from = { ...renderedPoint };
            animateFold(from, corner, 260, () => {
                if (dragging || detaching) return;
                clearFoldGeometry();
                noteTarget.classList.remove('resetting');
                noteTarget.style.removeProperty('transform');
                hideUnderSign();
                lowerNote();
            });
        }

        function detachNote() {
            if (detaching) return;
            detaching = true;
            flushQueuedFold();
            playUiSound('link');
            noteTarget.classList.remove('peeling');
            noteTarget.classList.add('completing');
            const from = { ...renderedPoint };
            const pullX = corner.x - from.x;
            const pullY = corner.y - from.y;
            const pullLength = Math.max(1, Math.hypot(pullX, pullY));
            const completionDistance = Math.max(pullLength, detachDistance * 1.12);
            const to = {
                x: corner.x - (pullX / pullLength) * completionDistance,
                y: corner.y - (pullY / pullLength) * completionDistance
            };
            animateFold(from, to, 170, () => {
                if (!detaching) return;
                window.requestAnimationFrame(() => {
                    noteTarget.classList.add('detached');
                    window.requestAnimationFrame(() => {
                        noteTarget.style.transform = 'translateX(-50%) translate3d(-52px, calc(100vh + 140px), 0) rotate(-18deg) scale(0.985)';
                    });
                    window.setTimeout(() => {
                        noteTarget.classList.add('peeled-away');
                        noteTarget.setAttribute('aria-hidden', 'true');
                        // A hidden transformed element still enlarges scrollable
                        // overflow. Retire the fall-away before returning it.
                        noteTarget.style.removeProperty('transform');
                        clearFoldGeometry();
                        lowerNote();
                    }, 860);
                });
            });
        }

        updatePeelMetrics();
        window.addEventListener('resize', function() {
            updatePeelMetrics();
            if (!dragging && !detaching && currentProgress > 0.001) resetPeel();
        });

        peelHandle.addEventListener('pointerdown', function(e) {
            if (detaching || !e.isPrimary || note.classList.contains('hidden')) return;
            if (noteTarget.classList.contains('editing')) return;
            dragging = true;
            startX = e.clientX;
            startY = e.clientY;
            updatePeelMetrics();
            const noteRect = frontFace.getBoundingClientRect();
            pointerScaleX = noteWidth / Math.max(1, noteRect.width);
            pointerScaleY = noteHeight / Math.max(1, noteRect.height);
            if (motionFrame) window.cancelAnimationFrame(motionFrame);
            motionFrame = 0;
            clearFoldGeometry();
            noteTarget.classList.remove('resetting');
            liftNote();
            noteTarget.classList.add('peeling');
            showUnderSign();
            peelHandle.setPointerCapture?.(e.pointerId);
            e.preventDefault();
        });

        peelHandle.addEventListener('pointermove', function(e) {
            if (!dragging || detaching) return;
            const point = {
                x: clamp(corner.x + (e.clientX - startX) * pointerScaleX, -noteWidth * 0.35, corner.x),
                y: clamp(corner.y + (e.clientY - startY) * pointerScaleY, -noteHeight * 0.35, corner.y)
            };
            if (Math.hypot(corner.x - point.x, corner.y - point.y) > 3) e.preventDefault();
            queueFold(point);
        });

        function finishPeel(e) {
            if (!dragging || detaching) return;
            dragging = false;
            flushQueuedFold();
            if (peelHandle.hasPointerCapture?.(e.pointerId)) peelHandle.releasePointerCapture(e.pointerId);

            if (currentProgress >= 1) {
                detachNote();
                return;
            }

            resetPeel();
        }

        peelHandle.addEventListener('pointerup', finishPeel);
        peelHandle.addEventListener('pointercancel', resetPeel);
        peelHandle.addEventListener('lostpointercapture', function() {
            if (dragging && !detaching) resetPeel();
        });
    }

    initNotePeel();
    
    // ===== LOADING SCREEN =====
    const loadingScreen = document.getElementById("loading-screen");
    const mainLoadingStartedAt = performance.now();
    const MAIN_LINKS_LOADING_BUDGET_MS = 8000;
    const MAIN_LOADING_EXIT_MS = 500;
    const mainLoadingPreparationDeadline = mainLoadingStartedAt
        + MAIN_LINKS_LOADING_BUDGET_MS - MAIN_LOADING_EXIT_MS;
    const startupTimeRemaining = () => Math.max(0, mainLoadingPreparationDeadline - performance.now());
    let mainLoadingCompletionStarted = false;
    const loadingBarContainer = document.getElementById("loading-bar-container");
    const loadingBarFill = document.getElementById("loading-bar-fill");
    const loadingSlowMessage = document.getElementById("loading-slow-message");
    const loadingProgressElement = loadingBarFill?.closest('[role="progressbar"]');
    const loadingPawPrints = Array.from(loadingScreen.querySelectorAll('.loading-paw-print'));
    const prefersReducedLoadingMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const minLoadingTime = 2000;
    const PUBLIC_DRAWINGS_PAGE_SIZE = 12;
    const PUBLIC_QUESTIONS_PAGE_SIZE = 20;
    const PUBLIC_SUBMISSIONS_TIMEOUT_MS = 10000;
    const PUBLIC_SUBMISSIONS_EXIT_DURATION_MS = 450;
    const PUBLIC_SUBMISSIONS_RELEASE_DELAY_MS = 1000;
    const STATIC_RESOURCE_PROGRESS_END = 58;
    const CLIENT_SETUP_PROGRESS_START = 82;
    let loadingBarShown = false;
    let loadingProgress = 0;
    let displayedLoadingProgress = 0;
    let loadingVisualFrame = null;
    let loadingVisualFrameTime = null;
    const slowLoadingMessageTimer = window.setTimeout(() => {
        if (loadingSlowMessage && loadingScreen?.style.display !== 'none') {
            loadingSlowMessage.hidden = false;
        }
    }, 4000);
    const preloadedSubmissions = {
        drawings: [],
        questions: []
    };
    let submissionsRevision = 0;
    let submissionsLoadPromise = null;
    let submissionsCacheReleaseTimer = 0;
    let clearRenderedSubmissionsCache = null;
    let closeActiveReactionPicker = null;
    let postsMediaPreparationController = null;
    let postsMediaStagingRoot = null;
    const submissionsLoadControllers = new Set();
    const submissionFeeds = {
        drawings: {
            key: 'drawings',
            pageSize: PUBLIC_DRAWINGS_PAGE_SIZE,
            items: preloadedSubmissions.drawings,
            ids: new Set(),
            byId: new Map(),
            phase: 'dated',
            cursor: null,
            done: false,
            loading: false,
            error: null,
            controller: null,
            promise: null
        },
        questions: {
            key: 'questions',
            pageSize: PUBLIC_QUESTIONS_PAGE_SIZE,
            items: preloadedSubmissions.questions,
            ids: new Set(),
            phase: 'dated',
            cursor: null,
            done: false,
            loading: false,
            error: null,
            controller: null,
            promise: null
        }
    };

    function abortSubmissionLoads() {
        submissionsLoadControllers.forEach(controller => controller.abort());
        submissionsLoadControllers.clear();
        Object.values(submissionFeeds).forEach(state => {
            state.controller = null;
            state.promise = null;
            state.loading = false;
        });
    }

    function resetSubmissionFeed(state) {
        state.items = [];
        state.ids.clear();
        state.byId?.clear();
        state.phase = 'dated';
        state.cursor = null;
        state.done = false;
        state.loading = false;
        state.error = null;
        state.controller = null;
        state.promise = null;
        preloadedSubmissions[state.key] = state.items;
    }

    function markSubmissionsDirty() {
        // Public questions remain hidden until answered and doodles remain
        // hidden until approved. Do not invalidate a wall that is currently
        // open: doing so would make its next near-bottom page restart from
        // the newest records and replace the reader's current position.
        if (document.getElementById('posts-popup')?.classList.contains('active')) return;
        submissionsRevision += 1;
        abortSubmissionLoads();
        submissionsLoadPromise = null;
        Object.values(submissionFeeds).forEach(resetSubmissionFeed);
    }

    function clearSlowLoadingMessage() {
        window.clearTimeout(slowLoadingMessageTimer);
        if (loadingSlowMessage) loadingSlowMessage.hidden = true;
    }

    let releaseVerificationPromise = null;
    let lastReleaseVerificationAt = 0;

    function verifyCurrentSiteRelease({ force = false } = {}) {
        const now = Date.now();
        if (!force && now - lastReleaseVerificationAt < 5 * 60 * 1000) {
            return releaseVerificationPromise || Promise.resolve();
        }
        if (releaseVerificationPromise) return releaseVerificationPromise;

        releaseVerificationPromise = (async () => {
            const currentBuild = document.querySelector('meta[name="doll-build"]')?.content || '';
            if (!currentBuild) return;

            const controller = typeof AbortController === 'function' ? new AbortController() : null;
            let timeoutId = 0;
            try {
                const checkUrl = new URL(window.location.href);
                checkUrl.searchParams.delete('_doll_release');
                checkUrl.searchParams.delete('_doll_release_check');
                checkUrl.searchParams.set('_doll_release_check', String(Date.now()));
                const response = await Promise.race([
                    fetch(checkUrl, {
                        cache: 'no-store',
                        signal: controller?.signal,
                        headers: { Accept: 'text/html' }
                    }),
                    new Promise(resolve => {
                        timeoutId = window.setTimeout(() => {
                            controller?.abort();
                            resolve(null);
                        }, 3000);
                    })
                ]);
                if (!response?.ok) return;
                const latestHtml = await response.text();
                const latestDocument = new DOMParser().parseFromString(latestHtml, 'text/html');
                const latestBuild = latestDocument.querySelector('meta[name="doll-build"]')?.content || '';
                if (!latestBuild || latestBuild === currentBuild) {
                    const cleanUrl = new URL(window.location.href);
                    if (cleanUrl.searchParams.has('_doll_release')) {
                        cleanUrl.searchParams.delete('_doll_release');
                        window.history.replaceState(window.history.state, '', cleanUrl);
                    }
                    try { sessionStorage.removeItem('doll-release-recovery-v2'); } catch (error) {}
                    return;
                }

                const recoveryKey = 'doll-release-recovery-v2';
                let recovery = null;
                try {
                    recovery = JSON.parse(sessionStorage.getItem(recoveryKey) || 'null');
                } catch (error) {}
                const releaseQueryParts = String(
                    new URL(window.location.href).searchParams.get('_doll_release') || ''
                ).split('.');
                const queryAttempt = Number(releaseQueryParts[releaseQueryParts.length - 1]) || 0;
                const storedAttempts = recovery?.from === currentBuild && recovery?.to === latestBuild
                    ? Number(recovery.attempts || 0)
                    : 0;
                const attempts = Math.max(queryAttempt, storedAttempts);
                if (attempts >= 2) return;
                try {
                    sessionStorage.setItem(recoveryKey, JSON.stringify({
                        from: currentBuild,
                        to: latestBuild,
                        attempts: attempts + 1,
                        checkedAt: Date.now()
                    }));
                } catch (error) {}
                const recoveryUrl = new URL(window.location.href);
                recoveryUrl.searchParams.delete('_doll_release_check');
                recoveryUrl.searchParams.set('_doll_release', `${latestBuild}.${attempts + 1}`);
                window.location.replace(recoveryUrl);
            } catch (error) {
                // Offline or constrained visitors continue through the bounded
                // local loader rather than being blocked by the release check.
            } finally {
                window.clearTimeout(timeoutId);
                lastReleaseVerificationAt = Date.now();
            }
        })().finally(() => {
            releaseVerificationPromise = null;
        });
        return releaseVerificationPromise;
    }

    async function finishMainLoadingScreen() {
        if (mainLoadingCompletionStarted) return;
        mainLoadingCompletionStarted = true;
        setLoadingProgress(100);
        // Cosmetic paw/exit motion shares the startup budget; slow videos
        // must not add another animation wait after their deadline.
        const remaining = Math.max(0, mainLoadingStartedAt + MAIN_LINKS_LOADING_BUDGET_MS
            - MAIN_LOADING_EXIT_MS - performance.now());
        await Promise.race([
            waitForLoadingPawTrail().then(() => wait(prefersReducedLoadingMotion ? 80 : 360)),
            wait(remaining),
        ]);
        clearSlowLoadingMessage();
        loadingScreen.style.opacity = 0;
        window.setTimeout(() => {
            retireLoadingScreen();
            initApp();
        }, MAIN_LOADING_EXIT_MS);
    }

    function retireLoadingScreen() {
        if (!loadingScreen) return;
        if (loadingVisualFrame !== null) {
            window.cancelAnimationFrame(loadingVisualFrame);
            loadingVisualFrame = null;
        }
        loadingScreen.style.display = 'none';
        const loadingGif = loadingScreen.querySelector('.loading-gif');
        loadingGif?.removeAttribute('src');
        loadingScreen.replaceChildren();
        // Entry bubbles are created early so they are already painted when
        // the loader leaves. Their idle-help countdown, however, must begin
        // only now; otherwise the hand performs entirely behind the loading
        // overlay and is gone before the visitor can see it.
        if (siteLinkSettings.entrance_mode === 'bubbles') {
            scheduleEntryBubbleHint();
        }
    }
    
    // Mobile detection
    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

    function renderLoadingPaws(progress) {
        loadingPawPrints.forEach((pawPrint, index) => {
            const stampAt = loadingPawPrints.length === 1
                ? 100
                : 8 + (index / (loadingPawPrints.length - 1)) * 92;
            pawPrint.classList.toggle('is-stamped', progress >= stampAt);
        });
    }

    function animateLoadingPaws(timestamp) {
        if (loadingVisualFrameTime === null) loadingVisualFrameTime = timestamp;
        const elapsed = Math.min(64, timestamp - loadingVisualFrameTime);
        loadingVisualFrameTime = timestamp;

        // Pace the trail independently so cached resources cannot stamp every paw at once.
        displayedLoadingProgress = Math.min(
            loadingProgress,
            displayedLoadingProgress + elapsed * 0.05
        );
        renderLoadingPaws(displayedLoadingProgress);

        if (displayedLoadingProgress + 0.01 < loadingProgress) {
            loadingVisualFrame = window.requestAnimationFrame(animateLoadingPaws);
            return;
        }

        loadingVisualFrame = null;
        loadingVisualFrameTime = null;
    }

    function scheduleLoadingPaws() {
        if (prefersReducedLoadingMotion) {
            displayedLoadingProgress = loadingProgress;
            renderLoadingPaws(displayedLoadingProgress);
            return;
        }

        if (loadingVisualFrame === null) {
            loadingVisualFrame = window.requestAnimationFrame(animateLoadingPaws);
        }
    }

    function waitForLoadingPawTrail() {
        if (!loadingPawPrints.length || displayedLoadingProgress >= 100) {
            return Promise.resolve();
        }

        return new Promise(resolve => {
            const startedAt = Date.now();
            const checkProgress = () => {
                if (displayedLoadingProgress >= 100) {
                    resolve();
                    return;
                }
                // Safety net: by this point the real load is already done —
                // this is purely waiting on the cosmetic paw trail to catch
                // up visually. requestAnimationFrame can stall for a long
                // time (a backgrounded/minimized tab) with nothing else to
                // rescue it, so never let the site stay hidden behind the
                // loading screen just because the last paw hasn't visually
                // stamped yet.
                if (Date.now() - startedAt >= 2500) {
                    displayedLoadingProgress = 100;
                    renderLoadingPaws(displayedLoadingProgress);
                    resolve();
                    return;
                }
                window.requestAnimationFrame(checkProgress);
            };
            window.requestAnimationFrame(checkProgress);
        });
    }

    function setLoadingProgress(progress) {
        if (!loadingBarFill) return;
        loadingProgress = Math.max(loadingProgress, Math.max(0, Math.min(100, progress)));
        loadingBarFill.style.width = `${loadingProgress}%`;
        loadingProgressElement?.setAttribute('aria-valuenow', String(Math.round(loadingProgress)));
        scheduleLoadingPaws();

        if (loadingBarContainer && !loadingBarShown) {
            loadingBarShown = true;
            loadingBarContainer.style.display = 'flex';
        }

        // Force repaint on mobile
        if (isMobile) {
            loadingBarFill.offsetHeight;
        }
    }
    
    // Critical static images own the first part of the entrance trail.
    // Client setup and final app data own the remaining progress.
    function updateLoadingBar(loadedCount, totalResources) {
        if (!totalResources) return;
        const resourceProgress = (loadedCount / totalResources) * STATIC_RESOURCE_PROGRESS_END;
        setLoadingProgress(resourceProgress);
    }

    setLoadingProgress(4);

    function createSubmissionsAbortError() {
        const error = new Error('Public submissions request was aborted.');
        error.name = 'AbortError';
        return error;
    }

    async function fetchPublicSubmissionPageFromRest(state, signal) {
        const url = new URL(`${MAIN_SUPABASE_URL}/rest/v1/${state.key}`);
        if (state.key === 'drawings') {
            url.searchParams.set('select', 'id,imageData,created_at');
            url.searchParams.set('approved', 'eq.true');
        } else {
            url.searchParams.set('select', 'id,question,answer,created_at');
            url.searchParams.set('answer', 'not.is.null');
        }
        if (state.phase === 'undated') {
            url.searchParams.set('created_at', 'is.null');
            url.searchParams.set('order', 'id.desc');
        } else {
            url.searchParams.set('created_at', 'not.is.null');
            url.searchParams.set('order', 'created_at.desc.nullslast,id.desc');
        }
        const cursor = state?.cursor;
        if (cursor?.id) {
            if (state.phase === 'undated') {
                url.searchParams.set('id', `lt.${cursor.id}`);
            } else if (cursor.createdAt) {
                url.searchParams.set(
                    'or',
                    `(created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id}))`
                );
            }
        }
        url.searchParams.set('limit', String(state.pageSize));

        const response = await fetch(url, {
            cache: 'no-store',
            signal,
            headers: {
                apikey: MAIN_SUPABASE_ANON_KEY,
                Authorization: `Bearer ${MAIN_SUPABASE_ANON_KEY}`,
                Accept: 'application/json'
            }
        });
        if (signal.aborted) throw createSubmissionsAbortError();
        const payload = await response.json().catch(() => null);
        if (!response.ok) {
            const error = new Error(
                payload?.message || `Public submissions request failed (${response.status}).`
            );
            error.status = response.status;
            error.code = payload?.code || '';
            throw error;
        }
        if (!Array.isArray(payload)) {
            throw new Error('Public submissions returned an unreadable response.');
        }
        return payload;
    }

    async function fetchPublicSubmissionPage(state, signal) {
        let lastError = null;
        for (let attempt = 0; attempt < 2; attempt += 1) {
            try {
                // The public wall deliberately bypasses the authenticated SDK
                // client. Its result can therefore never differ because an
                // older browser has an admin, expired, or malformed auth token
                // in localStorage, and it remains available if the esm.sh
                // module itself failed to initialize.
                return await fetchPublicSubmissionPageFromRest(state, signal);
            } catch (error) {
                if (signal.aborted || error?.name === 'AbortError') {
                    throw createSubmissionsAbortError();
                }
                lastError = error;
                if (attempt === 0) await wait(180);
            }
        }
        throw lastError || new Error('Public submissions request failed.');
    }

    function loadSubmissionFeedPage(feedKey) {
        const state = submissionFeeds[feedKey];
        if (!state || state.done) return Promise.resolve({ feedKey, items: [] });
        if (state.promise) return state.promise;
        const requestRevision = submissionsRevision;
        const controller = new AbortController();
        let timedOut = false;
        let pagePromise;
        const timeoutId = window.setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, PUBLIC_SUBMISSIONS_TIMEOUT_MS);
        state.loading = true;
        state.error = null;
        state.controller = controller;
        submissionsLoadControllers.add(controller);

        pagePromise = fetchPublicSubmissionPage(state, controller.signal)
            .then(rawItems => {
                if (controller.signal.aborted || requestRevision !== submissionsRevision) {
                    throw createSubmissionsAbortError();
                }
                const lastRawItem = rawItems[rawItems.length - 1];
                if (lastRawItem?.id) {
                    state.cursor = {
                        createdAt: state.phase === 'dated' ? lastRawItem.created_at : null,
                        id: lastRawItem.id
                    };
                }
                if (rawItems.length < state.pageSize) {
                    if (state.phase === 'dated') {
                        // Old rows can predate the timestamp migration. They
                        // belong at the end, but must never disappear merely
                        // because keyset pagination needs a non-null cursor.
                        state.phase = 'undated';
                        state.cursor = null;
                        state.done = false;
                    } else {
                        state.done = true;
                    }
                } else {
                    state.done = false;
                }

                const usableItems = state.key === 'questions'
                    ? rawItems.filter(item => String(item.answer || '').trim())
                    : rawItems;
                const newItems = usableItems.filter(item => {
                    const id = String(item?.id || '');
                    if (!id || state.ids.has(id)) return false;
                    state.ids.add(id);
                    return true;
                });
                state.items.push(...newItems);
                if (state.byId) {
                    newItems.forEach(item => state.byId.set(String(item.id), item));
                }
                preloadedSubmissions[state.key] = state.items;
                return { feedKey, items: newItems };
            })
            .catch(error => {
                if (timedOut
                    && requestRevision === submissionsRevision
                    && state.controller === controller) {
                    state.error = new Error('Public submissions request timed out.');
                    throw state.error;
                }
                if (controller.signal.aborted) throw createSubmissionsAbortError();
                if (requestRevision === submissionsRevision && state.controller === controller) {
                    state.error = error;
                }
                throw error;
            })
            .finally(() => {
                window.clearTimeout(timeoutId);
                submissionsLoadControllers.delete(controller);
                if (state.controller === controller) {
                    state.controller = null;
                    state.loading = false;
                }
                if (state.promise === pagePromise) state.promise = null;
            });
        state.promise = pagePromise;
        return pagePromise;
    }

    function loadNextSubmissionBatch() {
        if (submissionsLoadPromise) return submissionsLoadPromise;
        const requestRevision = submissionsRevision;
        const feedsToLoad = Object.values(submissionFeeds)
            .filter(state => !state.done)
            .map(state => state.key);
        if (!feedsToLoad.length) {
            return Promise.resolve({
                drawings: preloadedSubmissions.drawings,
                questions: preloadedSubmissions.questions
            });
        }

        let requestPromise;
        requestPromise = Promise.all(feedsToLoad.map(loadSubmissionFeedPage))
            .then(() => {
                return {
                    drawings: preloadedSubmissions.drawings,
                    questions: preloadedSubmissions.questions
                };
            })
            .catch(error => {
                // Doods and Mi are one atomic surface. If either feed fails,
                // stop its sibling instead of allowing a partial result set
                // to continue downloading behind the error state. An older
                // aborted generation must never cancel a newer quick reopen.
                if (requestRevision === submissionsRevision) {
                    abortSubmissionLoads();
                }
                throw error;
            })
            .finally(() => {
                if (submissionsLoadPromise === requestPromise) submissionsLoadPromise = null;
            });
        submissionsLoadPromise = requestPromise;
        return requestPromise;
    }

    function normalizeSocialCardOrder(value) {
        const requested = Array.isArray(value) ? value : [];
        const valid = requested.filter((key, index) =>
            SOCIAL_CARD_KEYS.includes(key) && requested.indexOf(key) === index
        );
        return [...valid, ...SOCIAL_CARD_KEYS.filter(key => !valid.includes(key))];
    }

    function normalizeSocialUsername(value) {
        return String(value ?? '').trim().replace(/^@+/, '').slice(0, 80);
    }

    function readSocialUsernameSetting(settings, key) {
        const settingKey = `${key}_username`;
        return Object.prototype.hasOwnProperty.call(settings, settingKey)
            ? normalizeSocialUsername(settings[settingKey])
            : DEFAULT_LINK_SETTINGS[settingKey];
    }

    function readBooleanSetting(settings, key) {
        return Object.prototype.hasOwnProperty.call(settings, key)
            && typeof settings[key] === 'boolean'
            ? settings[key]
            : DEFAULT_LINK_SETTINGS[key];
    }

    function normalizeSeoDescription(value) {
        const description = String(value || '').trim()
            .replace(/(?:&#39;|&#x27;|&apos;)/gi, "'");
        return !description
            || description === "Lia's little space"
            || description === "Lia's little space."
            || description === "The official doll.gg, Lia's little space"
            ? DEFAULT_LINK_SETTINGS.seo_description
            : description;
    }

    function normalizeSiteLinkSettings(value) {
        const settings = value && typeof value === 'object' ? value : {};
        return {
            ...window.DollSocialTitles.normalize(settings),
            snapchat_url: String(settings.snapchat_url || DEFAULT_LINK_SETTINGS.snapchat_url),
            snapchat_username: readSocialUsernameSetting(settings, 'snapchat'),
            snapchat_enabled: readBooleanSetting(settings, 'snapchat_enabled'),
            snapchat_card_video_url: String(settings.snapchat_card_video_url || ''),
            snapchat_card_video_path: String(settings.snapchat_card_video_path || ''),
            instagram_url: String(settings.instagram_url || DEFAULT_LINK_SETTINGS.instagram_url),
            instagram_username: readSocialUsernameSetting(settings, 'instagram'),
            instagram_enabled: readBooleanSetting(settings, 'instagram_enabled'),
            instagram_card_video_url: String(settings.instagram_card_video_url || ''),
            instagram_card_video_path: String(settings.instagram_card_video_path || ''),
            kofi_url: String(settings.kofi_url || DEFAULT_LINK_SETTINGS.kofi_url),
            kofi_username: readSocialUsernameSetting(settings, 'kofi'),
            kofi_enabled: readBooleanSetting(settings, 'kofi_enabled'),
            kofi_card_video_url: String(settings.kofi_card_video_url || ''),
            kofi_card_video_path: String(settings.kofi_card_video_path || ''),
            ...(window.DollSolana?.normalize?.(settings) || {
                solana_enabled: settings.solana_enabled === true,
                solana_wallet_address: typeof settings.solana_wallet_address === 'string'
                    ? settings.solana_wallet_address.trim().slice(0, 128) : '',
                solana_heading: String(settings.solana_heading || DEFAULT_LINK_SETTINGS.solana_heading).trim().slice(0, 32)
                    || DEFAULT_LINK_SETTINGS.solana_heading,
                solana_caption: String(settings.solana_caption || DEFAULT_LINK_SETTINGS.solana_caption).trim().slice(0, 60)
                    || DEFAULT_LINK_SETTINGS.solana_caption,
            }),
            email_url: String(settings.email_url || ''),
            email_username: readSocialUsernameSetting(settings, 'email'),
            email_display_name: Object.prototype.hasOwnProperty.call(settings, 'email_display_name') ? String(settings.email_display_name ?? '').trim().slice(0, 80) : DEFAULT_LINK_SETTINGS.email_display_name,
            email_enabled: readBooleanSetting(settings, 'email_enabled'),
            email_card_video_url: String(settings.email_card_video_url || ''),
            email_card_video_path: String(settings.email_card_video_path || ''),
            telegram_url: String(settings.telegram_url || DEFAULT_LINK_SETTINGS.telegram_url),
            telegram_username: readSocialUsernameSetting(settings, 'telegram'),
            telegram_enabled: readBooleanSetting(settings, 'telegram_enabled'),
            telegram_card_video_url: String(settings.telegram_card_video_url || ''),
            telegram_card_video_path: String(settings.telegram_card_video_path || ''),
            x_url: String(settings.x_url || DEFAULT_LINK_SETTINGS.x_url),
            x_username: readSocialUsernameSetting(settings, 'x'),
            x_enabled: readBooleanSetting(settings, 'x_enabled'),
            x_card_video_url: String(settings.x_card_video_url || ''),
            x_card_video_path: String(settings.x_card_video_path || ''),
            tiktok_url: String(settings.tiktok_url || DEFAULT_LINK_SETTINGS.tiktok_url),
            tiktok_username: readSocialUsernameSetting(settings, 'tiktok'),
            tiktok_enabled: readBooleanSetting(settings, 'tiktok_enabled'),
            tiktok_card_video_url: String(settings.tiktok_card_video_url || ''),
            tiktok_card_video_path: String(settings.tiktok_card_video_path || ''),
            twitch_url: String(settings.twitch_url || DEFAULT_LINK_SETTINGS.twitch_url),
            twitch_username: readSocialUsernameSetting(settings, 'twitch'),
            twitch_enabled: readBooleanSetting(settings, 'twitch_enabled'),
            twitch_card_video_url: String(settings.twitch_card_video_url || ''),
            twitch_card_video_path: String(settings.twitch_card_video_path || ''),
            discord_url: String(settings.discord_url || DEFAULT_LINK_SETTINGS.discord_url),
            discord_username: readSocialUsernameSetting(settings, 'discord'),
            discord_enabled: readBooleanSetting(settings, 'discord_enabled'),
            discord_card_video_url: String(settings.discord_card_video_url || ''),
            discord_card_video_path: String(settings.discord_card_video_path || ''),
            onlyfans_url: String(settings.onlyfans_url || DEFAULT_LINK_SETTINGS.onlyfans_url),
            onlyfans_username: readSocialUsernameSetting(settings, 'onlyfans'),
            onlyfans_enabled: readBooleanSetting(settings, 'onlyfans_enabled'),
            onlyfans_card_video_url: String(settings.onlyfans_card_video_url || ''),
            onlyfans_card_video_path: String(settings.onlyfans_card_video_path || ''),
            spotify_url: String(settings.spotify_url || DEFAULT_LINK_SETTINGS.spotify_url),
            spotify_username: readSocialUsernameSetting(settings, 'spotify'),
            spotify_enabled: readBooleanSetting(settings, 'spotify_enabled'),
            spotify_card_video_url: String(settings.spotify_card_video_url || ''),
            spotify_card_video_path: String(settings.spotify_card_video_path || ''),
            throne_link_url: String(settings.throne_link_url || DEFAULT_LINK_SETTINGS.throne_link_url),
            throne_link_username: readSocialUsernameSetting(settings, 'throne_link'),
            throne_link_enabled: readBooleanSetting(settings, 'throne_link_enabled'),
            throne_link_card_video_url: String(settings.throne_link_card_video_url || ''),
            throne_link_card_video_path: String(settings.throne_link_card_video_path || ''),
            social_card_order: normalizeSocialCardOrder(settings.social_card_order),
            throne_url: String(settings.throne_url || DEFAULT_LINK_SETTINGS.throne_url),
            throne_enabled: readBooleanSetting(settings, 'throne_enabled'),
            throne_checkout_mode: 'mockup',
            wishlist_view_mode: ['grid', 'list', 'masonry'].includes(settings.wishlist_view_mode) ? settings.wishlist_view_mode : 'masonry',
            homepage_note_text: String(settings.homepage_note_text || '').slice(0, 220),
            homepage_note_font_size: Math.min(17, Math.max(9, Number(settings.homepage_note_font_size) || DEFAULT_LINK_SETTINGS.homepage_note_font_size)),
            maintenance_enabled: readBooleanSetting(settings, 'maintenance_enabled'),
            maintenance_title: String(settings.maintenance_title || DEFAULT_LINK_SETTINGS.maintenance_title),
            maintenance_message: String(settings.maintenance_message || DEFAULT_LINK_SETTINGS.maintenance_message),
            maintenance_eta: String(settings.maintenance_eta || ''),
            entrance_mode: ['paw', 'bubbles'].includes(settings.entrance_mode)
                ? settings.entrance_mode
                : DEFAULT_LINK_SETTINGS.entrance_mode,
            first_visit_tour_enabled: readBooleanSetting(settings, 'first_visit_tour_enabled'),
            drawings_enabled: readBooleanSetting(settings, 'drawings_enabled'),
            questions_enabled: readBooleanSetting(settings, 'questions_enabled'),
            rooms_enabled: readBooleanSetting(settings, 'rooms_enabled'),
            seo_title: String(settings.seo_title || DEFAULT_LINK_SETTINGS.seo_title),
            seo_description: normalizeSeoDescription(settings.seo_description),
            site_tagline: String(settings.site_tagline || DEFAULT_LINK_SETTINGS.site_tagline)
        };
    }

    async function loadSiteLinkSettings() {
        try {
            const { data, error } = await window.supabase
                .from('site_settings')
                .select('value')
                .eq('id', 'links');
            if (error || !Array.isArray(data) || !data[0]) return;
            const nextSettings = normalizeSiteLinkSettings(data[0].value);
            siteLinkSettings = nextSettings;
            cacheSiteLinkSettings(nextSettings);
        } catch (error) {
            // Keep the last known settings (or the nonblank static fallback).
            // A transient connection failure must never erase the note or
            // replace the configured bubble entrance with the paw fallback.
        } finally {
            if (typeof applySiteLinkSettingsToDom === 'function') {
                applySiteLinkSettingsToDom();
            }
        }
    }

    async function loadSiteLinkSettingsWithTimeout() {
        let timeoutId = 0;
        await Promise.race([
            loadSiteLinkSettings(),
            new Promise(resolve => {
                timeoutId = window.setTimeout(() => {
                    resolve();
                }, Math.min(3000, startupTimeRemaining()));
            })
        ]);
        if (timeoutId) window.clearTimeout(timeoutId);
    }

    // The Supabase module starts downloading now, alongside the critical
    // images, instead of after them and the 2s minimum. Every preparation
    // step consumes the same startup deadline, reserving the exit fade.
    const earlySupabaseModulePromise = import('https://esm.sh/@supabase/supabase-js@2');
    earlySupabaseModulePromise.catch(() => {});

    // Prepare critical resources and window load within the shared deadline.
    Promise.race([Promise.all([
        new Promise(resolve => setTimeout(resolve, minLoadingTime)),
        verifyCurrentSiteRelease(),
        new Promise(resolve => {
            if (document.readyState === 'complete') {
                resolve();
                return;
            }
            // Async analytics or a non-critical DOM resource must never hold
            // the entrance forever. Explicit critical images are tracked by
            // the bounded resource promise below.
            let settled = false;
            const finish = () => {
                if (settled) return;
                settled = true;
                window.clearTimeout(timeoutId);
                window.removeEventListener('load', finish);
                resolve();
            };
            const timeoutId = window.setTimeout(finish, startupTimeRemaining());
            window.addEventListener('load', finish, { once: true });
        }),
        // Wait for DOM to be fully ready
        new Promise(resolve => {
            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', resolve);
            } else {
                resolve();
            }
        }),
        // Wait for critical resources to load
        new Promise(resolve => {
            const CORE_ASSET_VERSION = '13';
            const criticalResources = [
                `site-images/background.png?v=${CORE_ASSET_VERSION}`,
                `site-images/header.png?v=${CORE_ASSET_VERSION}`,
                `note-paper-v4-half-height.png?v=14`,
                `loading.gif?v=${CORE_ASSET_VERSION}`,
                `site-images/wishlist.png?v=${CORE_ASSET_VERSION}`
            ];
            
            let loadedCount = 0;
            const totalResources = criticalResources.length;
            
            if (totalResources === 0) {
                resolve();
                return;
            }
            
            // Load each resource and track completion
            criticalResources.forEach(src => {
                let counted = false;
                let attempts = 0;

                const markResourceLoaded = () => {
                    if (counted) return;
                    counted = true;
                    loadedCount++;
                    updateLoadingBar(loadedCount, totalResources);

                    if (loadedCount === totalResources) {
                        resolve();
                    }
                };
                
                const resource = new Image();
                resource.fetchPriority = 'high';
                resource.onload = () => {
                    // onload confirms transfer, while decode confirms Safari
                    // can actually paint the asset before the overlay leaves.
                    const decodeAttempt = typeof resource.decode === 'function'
                        ? resource.decode()
                        : Promise.resolve();
                    Promise.resolve(decodeAttempt).catch(() => {}).then(markResourceLoaded);
                };
                resource.onerror = () => {
                    attempts += 1;
                    if (attempts < 2) {
                        // A stale or interrupted cached response should get one
                        // clean retry instead of immediately counting as ready.
                        window.setTimeout(() => { resource.src = src; }, 250);
                        return;
                    }
                    markResourceLoaded();
                };
                resource.src = src;
            });
            
            updateLoadingBar(loadedCount, totalResources);
            
            // Critical assets share the remaining startup preparation budget.
            setTimeout(() => {
                if (loadedCount < totalResources) {
                    loadedCount = totalResources;
                    updateLoadingBar(loadedCount, totalResources);
                    resolve();
                }
            }, startupTimeRemaining());
        }),
    ]), wait(startupTimeRemaining())]).then(async () => {
        // Set up Supabase once the initial loading is complete
        setLoadingProgress(CLIENT_SETUP_PROGRESS_START);

        const supabaseModulePromise = earlySupabaseModulePromise;
        try {
            // Bounded — unlike fetch(), a dynamic import() has no built-in
            // timeout. A stalled connection to esm.sh (no error, just no
            // response) would hang this await forever with nothing else in
            // the whole loading sequence able to rescue it, since every
            // other network step here already races against a timeout.
            const { createClient } = await Promise.race([
                supabaseModulePromise,
                wait(startupTimeRemaining()).then(() => { throw new Error('Supabase module import timed out'); })
            ]);
            window.supabase = createMainSupabaseClient(createClient);
            setLoadingProgress(89);
        } catch (supabaseError) {
            // Keep entrance bounded, but do not abandon a merely slow import.
            // If it finishes later, replace the temporary client and repair
            // settings/live features in this same visit.
            window.supabase = createUnavailableSupabaseClient();
            void supabaseModulePromise.then(({ createClient }) => {
                if (!window.supabase?.__dollUnavailable) return;
                const recoveredClient = createMainSupabaseClient(createClient);
                window.supabase = recoveredClient;
                recoveredClient.auth?.onAuthStateChange?.(() => {
                    window.setTimeout(() => void refreshHomepageNoteAdminAccess(), 0);
                });
                void loadSiteLinkSettings();
                void refreshHomepageNoteAdminAccess();
            }).catch(() => {});
            setLoadingProgress(89);
        }
        resolveSiteClientReady(window.supabase);

        // Tick the bar forward while data fetches to avoid a long plateau
        const progressTick = setInterval(() => {
            if (loadingProgress < 97) setLoadingProgress(loadingProgress + 0.25);
        }, 350);

        // Public :3 content is intentionally not part of the entrance gate.
        // It is fetched only if the visitor opens that panel, so base64
        // drawings can never contend with the entrance interaction.
        await loadSiteLinkSettingsWithTimeout();
        clearInterval(progressTick);
        // Links is the landing surface: prepare its entire media set before
        // dismissing the main loader, rather than loading it after entry.
        await prepareInitialSocialPreviews();
        await finishMainLoadingScreen();
    }).catch(async e => {
        // Data failures retain the same bounded media preparation before entry.
        if (!window.supabase) window.supabase = createUnavailableSupabaseClient();
        resolveSiteClientReady(window.supabase);
        await prepareInitialSocialPreviews();
        await finishMainLoadingScreen();
    });

    // ===== SITE ENTRANCE =====
    const popup = document.getElementById("popup");
    const closePopupButton = document.getElementById("close-popup");
    const entryBubbleField = document.getElementById("entry-bubble-field");
    let entryDismissalInProgress = false;
    let entryBubbleRemaining = 0;
    let entryBubbleHintTimer = 0;
    let entryBubbleHintCleanupTimer = 0;
    let entryBubbleHintShown = false;
    if (popup) popup.style.display = "flex";

    // Owner pick (2026-12-03): the striped banner keeps its drop, like a shop
    // awning coming down, but it now starts as the blur lifts instead of after
    // a second of empty pink; the icons and the link cards follow softly.
    function dismissEntryGate(trigger = null) {
        if (!popup || entryDismissalInProgress) return;
        entryDismissalInProgress = true;
        primeBackgroundMusic();
        // This hidden sticker is needed only after the visitor enters. Starting
        // it now gives the transition time to load without delaying the loader
        // or briefly exposing it before the note begins to peel.
        loadDeferredImage(document.querySelector('.note-under-sign'), 'noteUnderSrc');

        // The paw gets its press acknowledgement. Bubble mode has already
        // played its final pop before reaching this shared exit path.
        trigger?.classList.add('is-pressed');

        setTimeout(() => {
            const mainScreen = document.getElementById("main-screen");
            if (mainScreen) {
                mainScreen.classList.remove('ui-ready', 'note-ready');
                mainScreen.style.display = "block";
                mainScreen.removeAttribute('aria-hidden');
                mainScreen.inert = false;
                // First arrival only: the icons and the link cards come in
                // one after another, top to bottom, then the class leaves so
                // later opens keep their usual motion.
                mainScreen.classList.add('is-arriving');
                setTimeout(() => mainScreen.classList.remove('is-arriving'), 2600);
                setTimeout(() => mainScreen.classList.add('ui-ready'), 560);
                setTimeout(() => {
                    mainScreen.classList.add('note-ready');
                    window.dollOpenLinksHome?.({ playSound: false });
                    scheduleFirstVisitTour();
                }, 820);
            }
            // Safari tints its top bar from the top fixed layer; a fading
            // popup kept it mauve over the dropping banner (an "empty band"
            // above it). At this moment the blur has only plain pink behind
            // it (banner still above the screen, icons not shown yet), so
            // removing it at once is invisible and frees the bar colour.
            popup.style.opacity = 0;
            popup.style.display = "none";
        }, trigger ? 420 : 0);
    }

    function clearEntryBubbles() {
        if (!entryBubbleField) return;
        clearEntryBubbleHint();
        entryBubbleField.replaceChildren();
        entryBubbleField.inert = false;
        entryBubbleRemaining = 0;
    }

    function clearEntryBubbleHint() {
        window.clearTimeout(entryBubbleHintTimer);
        window.clearTimeout(entryBubbleHintCleanupTimer);
        entryBubbleHintTimer = 0;
        entryBubbleHintCleanupTimer = 0;
        entryBubbleField?.querySelectorAll('.entry-bubble-hint-finger, .entry-bubble-hint-wave').forEach(node => node.remove());
        entryBubbleField?.querySelectorAll('.entry-bubble.is-hint-pressed').forEach(bubble => {
            bubble.classList.remove('is-hint-pressed');
        });
    }

    function cancelEntryBubbleHint() {
        entryBubbleHintShown = true;
        clearEntryBubbleHint();
    }

    function showEntryBubbleHint() {
        entryBubbleHintTimer = 0;
        if (!entryBubbleField || entryDismissalInProgress || entryBubbleHintShown || entryBubbleRemaining < 1) return;
        const target = Array.from(entryBubbleField.querySelectorAll('.entry-bubble:not(.popping)'))[0];
        if (!target) return;

        entryBubbleHintShown = true;
        const rect = target.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        const finger = document.createElement('span');
        const wave = document.createElement('span');
        finger.className = 'entry-bubble-hint-finger';
        wave.className = 'entry-bubble-hint-wave';
        finger.setAttribute('aria-hidden', 'true');
        wave.setAttribute('aria-hidden', 'true');
        finger.style.cssText = `--hint-x:${centerX}px;--hint-y:${centerY}px;`;
        wave.style.cssText = `--hint-x:${centerX}px;--hint-y:${centerY}px;--hint-size:${Math.max(rect.width, rect.height)}px;`;
        finger.innerHTML = `
            <svg viewBox="0 0 42 58" focusable="false" aria-hidden="true">
                <path d="M20.5 4.5c-3.2 0-5.2 2.4-5.2 5.7v20.1l-3.1-4.7c-1.6-2.4-4.4-3-6.4-1.4-2 1.6-2.1 4.4-.5 6.7l8.6 13c2.5 3.7 6.5 6 11 6h2.4c6.3 0 11.4-5.1 11.4-11.4V25.2c0-2.7-1.8-4.8-4.3-4.8-1.4 0-2.6.6-3.4 1.6v-2.7c0-2.8-1.9-4.9-4.4-4.9-1.4 0-2.7.6-3.5 1.7v-5.9c0-3.3-1.9-5.7-5.1-5.7Z" fill="rgba(255,255,255,.88)" stroke="rgba(255,210,230,.72)" stroke-width="1.2" stroke-linejoin="round"/>
            </svg>`;
        target.classList.add('is-hint-pressed');
        entryBubbleField.append(wave, finger);
        entryBubbleHintCleanupTimer = window.setTimeout(clearEntryBubbleHint, 1500);
    }

    function scheduleEntryBubbleHint() {
        clearEntryBubbleHint();
        entryBubbleHintShown = false;
        const loaderIsGone = !loadingScreen || loadingScreen.style.display === 'none';
        const bubblesAreVisible = Boolean(
            entryBubbleField
            && !entryBubbleField.hidden
            && entryBubbleRemaining > 0
            && popup
            && popup.style.display !== 'none'
            && !entryDismissalInProgress
        );
        // startBubbleEntrance() can run beneath the loader while settings and
        // media finish. retireLoadingScreen() will schedule the real visible
        // countdown, so do not consume the one-time hint here.
        if (!loaderIsGone || !bubblesAreVisible) return;
        entryBubbleHintTimer = window.setTimeout(showEntryBubbleHint, 1000);
    }

    function createEntryBubbleBurst(bubble, host = entryBubbleField, extraClass = '') {
        if (!host) return;
        const rect = bubble.getBoundingClientRect();
        const burst = document.createElement('span');
        const fragment = document.createDocumentFragment();
        const particleCount = isMobile ? 12 : 16;
        const fragmentCount = isMobile ? 4 : 5;
        burst.className = `entry-bubble-burst ${extraClass}`.trim();
        burst.setAttribute('aria-hidden', 'true');
        burst.style.cssText = `--burst-size:${Math.max(rect.width, rect.height)}px;left:${rect.left + rect.width / 2}px;top:${rect.top + rect.height / 2}px;`;

        for (let index = 0; index < particleCount; index += 1) {
            const angle = (Math.PI * 2 * index) / particleCount + (Math.random() - 0.5) * 0.34;
            const distance = 42 + Math.random() * 56;
            const particle = document.createElement('i');
            const size = (5 + Math.random() * 7).toFixed(1);
            const spin = Math.round((Math.random() - 0.5) * 300);
            particle.style.cssText = `--burst-x:${(Math.cos(angle) * distance).toFixed(1)}px;--burst-y:${(Math.sin(angle) * distance).toFixed(1)}px;--particle-size:${size}px;--particle-spin:${spin}deg;--particle-delay:${Math.round(Math.random() * 55)}ms;`;
            fragment.appendChild(particle);
        }

        for (let index = 0; index < fragmentCount; index += 1) {
            const angle = (Math.PI * 2 * index) / fragmentCount + (Math.random() - 0.5) * 0.34;
            const distance = 42 * 0.84 + Math.random() * ((98 * 0.9) - (42 * 0.84));
            const filmArc = document.createElement('b');
            filmArc.style.cssText = `--burst-x:${(Math.cos(angle) * distance).toFixed(1)}px;--burst-y:${(Math.sin(angle) * distance).toFixed(1)}px;--fragment-size:${(18 + Math.random() * 22).toFixed(1)}px;--fragment-angle:${(angle * 180 / Math.PI).toFixed(1)}deg;--particle-delay:${Math.round(Math.random() * 45)}ms;`;
            fragment.appendChild(filmArc);
        }

        burst.appendChild(fragment);
        host.appendChild(burst);
        window.setTimeout(() => burst.remove(), 920);
    }

    function primeBackgroundMusicOnPointerRelease(pointerId) {
        const cleanup = () => {
            document.removeEventListener('pointerup', handlePointerUp, true);
            document.removeEventListener('pointercancel', handlePointerCancel, true);
        };
        const handlePointerUp = event => {
            if (event.pointerId !== pointerId) return;
            cleanup();
            primeBackgroundMusic();
        };
        const handlePointerCancel = event => {
            if (event.pointerId !== pointerId) return;
            cleanup();
        };
        document.addEventListener('pointerup', handlePointerUp, true);
        document.addEventListener('pointercancel', handlePointerCancel, true);
    }

    function popEntryBubble(bubble, { backgroundPointerId = null } = {}) {
        if (!bubble || bubble.classList.contains('popping') || entryDismissalInProgress) return;
        cancelEntryBubbleHint();
        createEntryBubbleBurst(bubble);
        bubble.classList.add('popping');
        bubble.disabled = true;
        entryBubbleRemaining -= 1;
        const isFinalEntryBubble = entryBubbleRemaining === 0;
        // Pointer bubbles animate immediately on pointerdown, but stricter
        // mobile browsers authorize persistent media only once that same
        // activation completes. Keyboard/assistive clicks are already a
        // completed trusted activation and can start immediately.
        if (isFinalEntryBubble) {
            if (backgroundPointerId === null) primeBackgroundMusic();
            else primeBackgroundMusicOnPointerRelease(backgroundPointerId);
        }
        playUiSound('bubble');
        entryBubbleField.setAttribute('aria-label', entryBubbleRemaining
            ? `${entryBubbleRemaining} bubble${entryBubbleRemaining === 1 ? '' : 's'} left to pop`
            : 'All bubbles popped. Entering the site.');
        window.setTimeout(() => bubble.remove(), 360);

        if (isFinalEntryBubble) {
            entryBubbleField.inert = true;
            // A short beat lets the last burst read before the banner drops.
            window.setTimeout(() => dismissEntryGate(), 220);
        }
    }

    function clampEntryBubblePositions() {
        if (!entryBubbleField || entryBubbleField.hidden) return;
        const viewport = window.visualViewport;
        const left = viewport?.offsetLeft || 0;
        const top = viewport?.offsetTop || 0;
        const width = viewport?.width || window.innerWidth;
        const height = viewport?.height || window.innerHeight;
        const probe = document.createElement('span');
        probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);';
        document.body.appendChild(probe);
        const style = getComputedStyle(probe);
        const inset = side => parseFloat(style.getPropertyValue(`padding-${side}`)) || 0;
        const safe = { top: inset('top'), right: inset('right'), bottom: inset('bottom'), left: inset('left') };
        probe.remove();
        entryBubbleField.querySelectorAll('.entry-bubble:not(.popping)').forEach(bubble => {
            const availableWidth = Math.max(44, width - safe.left - safe.right);
            const availableHeight = Math.max(44, height - safe.top - safe.bottom);
            const size = Math.max(44, Math.min(Number(bubble.dataset.baseSize),
                (availableWidth - 24) / 1.28, (availableHeight - 52) / 1.1));
            const drift = Math.max(-21, Math.min(21, Number(bubble.dataset.baseDrift)));
            // Include the widest pop (1.28x), floating drift, and upward lift.
            const horizontal = size * 0.64 + Math.abs(drift) + 8;
            const minX = left + safe.left + horizontal;
            const maxX = left + width - safe.right - horizontal;
            const minY = top + safe.top + Math.max(32, size * 0.1 + 14) + 8;
            const maxY = top + height - safe.bottom - size * 1.1 - 8;
            const clamp = (value, min, max) => max < min ? (min + max) / 2 : Math.max(min, Math.min(max, value));
            bubble.style.setProperty('--bubble-size', `${size}px`);
            bubble.style.setProperty('--bubble-x', `${clamp(left + Number(bubble.dataset.zoneX) * width, minX, maxX)}px`);
            bubble.style.setProperty('--bubble-y', `${clamp(top + Number(bubble.dataset.zoneY) * height, minY, maxY)}px`);
            bubble.style.setProperty('--bubble-drift', `${drift}px`);
        });
    }
    window.addEventListener('resize', clampEntryBubblePositions);
    window.visualViewport?.addEventListener('resize', clampEntryBubblePositions);

    function startBubbleEntrance() {
        if (!entryBubbleField || entryDismissalInProgress) return;
        clearEntryBubbles();

        const zones = [
            { x: [18, 36], y: [22, 42] },
            { x: [64, 82], y: [22, 42] },
            { x: [20, 40], y: [58, 76] },
            { x: [60, 80], y: [58, 76] }
        ].sort(() => Math.random() - 0.5);
        const bubbleCount = Math.random() < 0.5 ? 3 : 4;
        entryBubbleRemaining = bubbleCount;
        entryBubbleField.hidden = false;
        entryBubbleField.setAttribute('aria-label', `Pop all ${bubbleCount} bubbles to enter the site`);

        zones.slice(0, bubbleCount).forEach((zone, index) => {
            const bubble = document.createElement('button');
            const size = Math.round(66 + Math.random() * 38);
            const x = Math.round(zone.x[0] + Math.random() * (zone.x[1] - zone.x[0]));
            const y = Math.round(zone.y[0] + Math.random() * (zone.y[1] - zone.y[0]));
            const drift = Math.round((Math.random() - 0.5) * 42);
            const duration = (4.2 + Math.random() * 1.8).toFixed(2);
            bubble.type = 'button';
            bubble.className = 'footer-play-bubble entry-bubble';
            bubble.setAttribute('aria-label', `Pop bubble ${index + 1} of ${bubbleCount}`);
            bubble.dataset.baseSize = String(size);
            bubble.dataset.baseDrift = String(drift);
            bubble.dataset.zoneX = String(x / 100);
            bubble.dataset.zoneY = String(y / 100);
            bubble.style.cssText = `--bubble-size:${size}px;--bubble-x:${x}vw;--bubble-y:${y}vh;--bubble-drift:${drift}px;--bubble-duration:${duration}s;`;

            bubble.addEventListener('pointerdown', event => {
                if (!event.isPrimary || event.button > 0) return;
                event.preventDefault();
                popEntryBubble(bubble, { backgroundPointerId: event.pointerId });
            });
            bubble.addEventListener('click', event => {
                // Pointer input is handled on pointerdown for immediate iOS
                // feedback. A zero-detail click is keyboard/assistive input.
                if (event.detail !== 0) return;
                popEntryBubble(bubble);
            });

            entryBubbleField.appendChild(bubble);
        });

        clampEntryBubblePositions();
        scheduleEntryBubbleHint();
    }

    function renderEntryGateMode() {
        if (!popup || entryDismissalInProgress || popup.style.display === 'none') return;
        const useBubbles = siteLinkSettings.entrance_mode === 'bubbles';
        popup.classList.toggle('entry-mode-bubbles', useBubbles);
        if (closePopupButton) closePopupButton.hidden = useBubbles;

        if (useBubbles) {
            if (entryBubbleField && !entryBubbleField.children.length) startBubbleEntrance();
            return;
        }

        clearEntryBubbles();
        if (entryBubbleField) entryBubbleField.hidden = true;
    }

    closePopupButton?.addEventListener("click", function() {
        dismissEntryGate(this);
    });

    renderEntryGateMode();

    // ===== TOP ICON ROW COLLAPSE (shared by wishlist + socials + :3) =====
    // Each panel gets a fixed final viewport and a leading spacer equal to
    // the header reclaim. Content then uses ordinary native scrolling, even
    // on Safari without scroll timelines. Only the small header/icon layers
    // need scroll-linked transforms; the content never needs counter-motion.
    const ICON_PILL_INTERACTION_PROGRESS = 0.92;
    const ICON_PILL_PANEL_GAP = 6;
    let iconCollapseTweenRaf = 0;
    let iconCollapseDisplayed = 0;
    const panelScrollExtents = new WeakMap();
    const hasNativeScrollCollapse = Boolean(
        window.CSS?.supports?.('animation-timeline: scroll()')
        && window.CSS?.supports?.('timeline-scope: --dwl-test')
    );

    function getActiveMotionShell() {
        if (document.body.classList.contains('has-social-panel-open')) {
            return document.querySelector('.social-links-shell');
        }
        if (document.body.classList.contains('has-wishlist-panel-open')) {
            return document.querySelector('.doll-wishlist-scroll-shell');
        }
        if (document.body.classList.contains('has-posts-panel-open')) {
            const communityHub = document.getElementById('community-hub');
            return communityHub?.classList.contains('active')
                ? communityHub
                : document.getElementById('posts-popup');
        }
        return null;
    }

    function getOpenPanelScroller() {
        return document.body.classList.contains('has-social-panel-open')
            ? document.querySelector('.social-links-panel')
            : document.body.classList.contains('has-wishlist-panel-open')
                ? document.querySelector('.doll-wishlist-body')
                : document.body.classList.contains('has-posts-panel-open')
                    ? document.querySelector('#community-hub.active .community-scroll-body')
                        || document.querySelector('.posts-content')
                    : null;
    }

    function getIconCollapseRange() {
        const configuredRange = parseFloat(
            getActiveMotionShell()?.style.getPropertyValue('--dwl-motion-range') || ''
        );
        if (configuredRange > 0) return configuredRange;
        return 53;
    }

    function refreshMotionBodyState() {
        document.body.classList.toggle(
            'has-dwl-scroll-motion',
            Boolean(document.querySelector('.dwl-motion-shell.dwl-motion-ready'))
        );
    }

    function refreshPanelScrollExtent(scroller) {
        if (!scroller) return 0;
        const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        panelScrollExtents.set(scroller, maxScroll);
        return maxScroll;
    }
    window.dollRefreshPanelScrollExtent = refreshPanelScrollExtent;

    function stageRangeFor(scroller) {
        return scroller?.classList.contains('staged-scroller')
            ? Number.parseFloat(scroller.style.getPropertyValue('--stage-range')) || 0
            : 0;
    }
    let paintedCollapseProgress = NaN;
    let paintedCollapseShell = null;
    function clearScrollMotion(shell) {
        if (!shell) return;
        paintedCollapseProgress = NaN;
        const scroller = shell.querySelector(
            '.social-links-panel, .doll-wishlist-body, .community-scroll-body, .posts-content'
        );
        const host = shell.closest('.toggle-container');
        let stageRestore = null;
        const oldStageRange = stageRangeFor(scroller);
        if (oldStageRange) {
            stageRestore = {
                progress: Math.min(1, Math.max(0, scroller.scrollTop) / oldStageRange),
                contentTop: Math.max(0, scroller.scrollTop - oldStageRange),
            };
            scroller.classList.remove('staged-scroller');
            scroller.style.removeProperty('--stage-range');
            scroller.scrollTop = stageRestore.contentTop;
        }
        if (scroller) panelScrollExtents.delete(scroller);
        shell.classList.remove('dwl-motion-ready');
        shell.style.removeProperty('--dwl-motion-base-height');
        shell.style.removeProperty('--dwl-motion-range');
        shell.style.removeProperty('--dwl-collapse-distance');
        shell.style.removeProperty('--composer-collapse');
        // The row and pill are siblings of the motion shell, so their native
        // animations inherit the measured range from this common host. Keep a
        // range owned by another ready shell; otherwise remove the stale value.
        if (host && !host.querySelector('.dwl-motion-shell.dwl-motion-ready')) {
            host.style.removeProperty('--dwl-motion-range');
        }
        refreshMotionBodyState();
        return stageRestore;
    }

    function getPanelLayoutTop(element) {
        let top = 0;
        for (let current = element; current; current = current.offsetParent) {
            top += current.offsetTop + (current.offsetParent?.clientTop || 0);
        }
        return top;
    }

    // Configure while the panel is stationary. The base measurement is saved
    // once and the real scroller is immediately given its final height. The
    // leading spacer keeps the initial cards in their expanded positions.
    function configureScrollMotion(shell, scroller, baseElement = scroller, { enabled = true } = {}) {
        if (!shell || !scroller || !baseElement) return false;
        if (deferPanelLayout()) return false;
        const stageRestore = clearScrollMotion(shell);
        if (!enabled) return false;

        const baseHeight = baseElement.getBoundingClientRect().height;
        let distance = parseFloat(
            window.getComputedStyle(shell).getPropertyValue('--dwl-collapse-distance')
        ) || 0;
        const baseOverflow = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        // Reserve the entire final viewport before the content starts scrolling.
        // The compact banner keeps ~14px of stripe above the paw lace, so the
        // soft top veil (styles.css) fades into stripe, not into the paws.
        const headerArt = document.querySelector('header .header-image');
        let headerTravel = window.innerWidth <= 600 && window.innerHeight > 500
            ? Math.max(0, Math.round((headerArt?.getBoundingClientRect().height || 0) * 0.81 - 68))
            : 0;
        // The first native scroll segment belongs to the header. Only require
        // genuine content overflow after the final viewport is revealed.
        if (baseOverflow <= distance + headerTravel + 8) headerTravel = 0;
        const main = document.querySelector('.main-screen');
        main?.style.setProperty('--header-travel', `${headerTravel}px`);
        main?.classList.toggle('has-retracting-header', headerTravel > 0);
        // Measure the real compact endpoint, including the larger mobile pill.
        // A fixed per-panel reclaim left different gaps and even overlapped the
        // pill on desktop. Layout offsets exclude both scroll transforms and
        // the panels' entrance animations, including during a mid-scroll resize.
        const group = document.querySelector('.button-group');
        const pill = document.getElementById('dwl-icons-pill');
        if (group && pill) {
            const compactPillBottom = getPanelLayoutTop(group) - headerTravel
                + pill.offsetTop - 19 + pill.offsetHeight / 2;
            distance = Math.floor(getPanelLayoutTop(scroller) - compactPillBottom - ICON_PILL_PANEL_GAP);
        }
        const finalOverflow = Math.max(0, baseOverflow - distance);
        const configuredRange = distance;

        // The staged scroller supplies the header runway independently of
        // content length. Require real overflow in the final viewport too.
        // A near-fitting list should scroll normally, rather than snapping the
        // entire menu into a pill over a one- or two-pixel adaptive reveal.
        // Phone on its side: the icons have their own column beside the
        // panel (styles.css), so there is nothing above the panel to tuck.
        const sideBySide = window.matchMedia('(max-height: 500px) and (orientation: landscape)').matches;
        if (sideBySide || !(baseHeight > 0 && distance >= 24 && finalOverflow > 1)) {
            document.querySelector('.main-screen')?.classList.remove('has-retracting-header');
            document.querySelector('.main-screen')?.style.setProperty('--header-travel', '0px');
            refreshPanelScrollExtent(scroller);
            refreshMotionBodyState();
            return false;
        }

        shell.style.setProperty('--dwl-collapse-distance', `${distance}px`);
        shell.style.setProperty('--dwl-motion-base-height', `${baseHeight.toFixed(2)}px`);
        document.querySelector('.main-screen')?.style.setProperty('--header-range', `${configuredRange}px`);
        shell.style.setProperty('--dwl-motion-range', `${configuredRange}px`);
        shell.closest('.toggle-container')?.style.setProperty('--dwl-motion-range', `${configuredRange}px`);
        shell.classList.add('dwl-motion-ready');
        scroller.style.setProperty('--stage-range', `${configuredRange}px`);
        scroller.classList.add('staged-scroller');
        if (stageRestore) {
            scroller.scrollTop = configuredRange * stageRestore.progress + stageRestore.contentTop;
        }
        refreshPanelScrollExtent(scroller);
        refreshMotionBodyState();
        return true;
    }
    window.dollConfigureScrollMotion = configureScrollMotion;
    window.dollClearScrollMotion = clearScrollMotion;

    function getPanelScrollReserve(panel) {
        const shell = panel?.closest('.dwl-motion-shell');
        if (!shell?.classList.contains('dwl-motion-ready')) return 0;
        return parseFloat(shell.style.getPropertyValue('--dwl-collapse-distance')) || 0;
    }

    // Size the open panel's base scroll window to the real screen height
    // instead of a fixed cap. Add back the native viewport's leading reserve
    // to obtain one stable expanded top for --panel-fill-max. Short screens receive a
    // genuinely shorter internal scroller; tall screens use all useful space.
    //
    // Use the smaller of visualViewport and 100svh. `dvh` resolves toward the
    // toolbar-retracted viewport and can tuck the pill under Safari chrome;
    // raw visualViewport follows the toolbar animation and can visibly resize
    // a bordered card. `svh` provides the stable toolbar-visible cap, while
    // visualViewport still wins for a genuinely smaller keyboard/zoom view.
    // The footer's own padding-bottom already covers the safe-area inset, so
    // footerH (a border-box height) must not add it again.
    //
    // extraReserve is any chrome that renders BELOW the element being grown but
    // still inside the panel (e.g. the wishlist's checkout foot sits under its
    // scroll body), so the grown element must stop short by that much to keep
    // that chrome — and the pill under it — on screen.
    let stableSmallViewportHeight = 0;
    let stableSmallViewportWidth = 0;
    // The taller area an in-app browser hands back once its toolbar retracts,
    // adopted only after a scroll settles. Reset whenever the width changes.
    let settledViewportHeight = 0;

    function getStableSmallViewportHeight() {
        const viewportWidth = window.visualViewport?.width || window.innerWidth;
        if (stableSmallViewportHeight > 0
            && Math.abs(viewportWidth - stableSmallViewportWidth) <= 2) {
            return stableSmallViewportHeight;
        }
        stableSmallViewportWidth = viewportWidth;
        settledViewportHeight = 0;
        if (!window.CSS?.supports?.('height: 100svh')) {
            stableSmallViewportHeight = 0;
            return 0;
        }
        const probe = document.createElement('span');
        probe.setAttribute('aria-hidden', 'true');
        probe.style.cssText = 'position:fixed;inset:0 auto auto 0;width:0;height:100svh;visibility:hidden;pointer-events:none;';
        document.body.appendChild(probe);
        stableSmallViewportHeight = Math.max(0, probe.getBoundingClientRect().height);
        probe.remove();
        return stableSmallViewportHeight;
    }

    function getStableVisibleViewportBottom() {
        const visualViewport = window.visualViewport;
        if (!visualViewport) return window.innerHeight;
        const currentBottom = visualViewport.offsetTop + visualViewport.height;
        const cap = Math.max(getStableSmallViewportHeight(), settledViewportHeight);
        return cap > 0
            ? Math.min(currentBottom, visualViewport.offsetTop + cap)
            : currentBottom;
    }

    // In-app browsers (Snapchat, Instagram) retract their bottom toolbar while
    // you scroll, so the visible area grows by roughly a toolbar's height. The
    // `svh` cap above deliberately ignores that growth so nothing resizes under
    // a finger. Once the scroll has settled we do let the taller area count,
    // otherwise the open panel and the footer stay sized for the
    // toolbar-visible screen and leave a dead band across the bottom.
    //
    // Well above sub-pixel noise, and below the smallest real toolbar: Chrome
    // on iOS only frees about 20px, Safari 44, Snapchat closer to 100.
    const GROWN_VIEWPORT_EPSILON = 12;

    function adoptGrownViewportHeight() {
        const visualViewport = window.visualViewport;
        if (!visualViewport) return false;
        // A pinch-zoomed or panned visual viewport reports a shifted bottom
        // edge that is not extra room. Only a settled, unzoomed view counts.
        if (visualViewport.offsetTop > 1 || (visualViewport.scale || 1) > 1.01) return false;
        const rawHeight = visualViewport.height;
        if (rawHeight > Math.max(getStableSmallViewportHeight(), settledViewportHeight)) {
            settledViewportHeight = rawHeight;
        }
        const nextBottom = getStableVisibleViewportBottom();
        // Measure against what the panel is actually sized for, not against the
        // last thing we observed: a toolbar animates open in many small steps,
        // and comparing step to step would never add up to a growth worth
        // acting on.
        if (nextBottom <= appliedViewportBottom + GROWN_VIEWPORT_EPSILON) return false;
        lastPanelViewportBottom = nextBottom;
        return true;
    }

    function setPanelFillMax(panel, {
        reservedPad = 4,
        openMargin = null,
        bottomGap = 16,
        extraReserve = 0,
        visualShift = 0,
    } = {}) {
        if (!panel || deferPanelLayout()) return;
        const footer = document.querySelector('.site-brand-footer');
        // getBoundingClientRect() is expressed in layout-viewport coordinates.
        // iOS can pan its smaller visual viewport inside that layout viewport,
        // so height alone is not the visible bottom edge. Cap against 100svh
        // as well: Safari toolbar animation can then change visualViewport
        // without resizing a bordered panel after the visitor stops scrolling.
        const viewportBottom = getStableVisibleViewportBottom();
        const renderedPanelTop = panel.getBoundingClientRect().top;
        // The fixed viewport starts at the compact top. Add its leading
        // reserve to recover the expanded top used for sizing the panel.
        const panelTop = renderedPanelTop + getPanelScrollReserve(panel) + Math.max(0, visualShift);
        const footerHeight = footer ? (footer.getBoundingClientRect().height || 0) : 44;
        const computedFooterMargin = footer
            ? Number.parseFloat(window.getComputedStyle(footer).marginTop)
            : 0;
        const footerMargin = Number.isFinite(openMargin)
            ? Math.max(0, openMargin)
            : Math.max(0, Number.isFinite(computedFooterMargin) ? computedFooterMargin : 0);
        const avail = viewportBottom - panelTop
            - (footerHeight + reservedPad + footerMargin + bottomGap + extraReserve);
        panel.style.setProperty('--panel-fill-max', `${Math.max(0, Math.floor(avail))}px`);
    }
    window.dollSetPanelFillMax = setPanelFillMax;

    // Toolbar-only visualViewport changes collapse to the same stable `svh`
    // bottom and therefore do not resize an open card. Width/orientation and a
    // genuinely smaller keyboard viewport still settle through this scheduler.
    let panelFillTimer = 0;
    let panelFillRaf = 0;
    let panelScrollIdleTimer = 0;
    let panelScrollSettleRaf = 0;
    let panelScrolling = false;
    let panelTouchDown = false;
    let panelAwaitingScrollEnd = false;
    let panelActivityScroller = null;
    let panelFillPending = false;
    let panelFillForcePending = false;
    let lastPanelViewportWidth = window.visualViewport?.width || window.innerWidth;
    let lastPanelViewportBottom = getStableVisibleViewportBottom();
    // Only a layout that actually runs advances the applied viewport size.
    let appliedViewportBottom = lastPanelViewportBottom;

    function hasOpenScrollPanel() {
        return Boolean(getOpenPanelScroller());
    }

    function cancelPanelFillWork() {
        window.clearTimeout(panelFillTimer);
        window.cancelAnimationFrame(panelFillRaf);
        panelFillTimer = panelFillRaf = 0;
        // Keep the pending flags until a stationary layout actually runs.
    }

    function syncPanelDecoration() {
        const paused = panelScrolling || document.hidden;
        document.body.classList.toggle('is-panel-scroll-busy', paused);
        if (paused) {
            document.querySelectorAll('video.social-link-preview').forEach(video => video.pause());
        } else {
            resumeVisibleSocialPreviews();
        }
    }

    function resetPanelScrollActivity() {
        const scroller = panelActivityScroller || getOpenPanelScroller();
        if (scroller) {
            window.cancelAnimationFrame(panelScrollRafs.get(scroller));
            panelScrollRafs.delete(scroller);
        }
        window.clearTimeout(panelScrollIdleTimer);
        window.cancelAnimationFrame(panelScrollSettleRaf);
        cancelPanelFillWork();
        panelScrollIdleTimer = panelScrollSettleRaf = 0;
        panelScrolling = panelTouchDown = panelAwaitingScrollEnd = false;
        panelActivityScroller = null;
        panelFillPending = panelFillForcePending = false;
        syncPanelDecoration();
    }

    function settlePanelScroll(scroller = panelActivityScroller) {
        if (!panelScrolling || panelTouchDown || document.hidden
            || scroller !== panelActivityScroller || scroller !== getOpenPanelScroller()) return;
        window.clearTimeout(panelScrollIdleTimer);
        window.cancelAnimationFrame(panelScrollSettleRaf);
        // A quiet timer alone can fire between momentum updates. Confirm the
        // same position across two frames; this is a finite check, not a loop.
        const top = scroller.scrollTop;
        panelScrollSettleRaf = window.requestAnimationFrame(() => {
            panelScrollSettleRaf = window.requestAnimationFrame(() => {
                panelScrollSettleRaf = 0;
                if (panelTouchDown || document.hidden || scroller !== panelActivityScroller
                    || scroller !== getOpenPanelScroller()) return;
                if (scroller.scrollTop !== top) {
                    armPanelScrollIdle();
                    return;
                }
                panelScrolling = false;
                panelActivityScroller = null;
                reconcilePanelScrollState(scroller);
                const grew = adoptGrownViewportHeight();
                if (panelFillPending || grew) {
                    schedulePanelFillSync({ force: panelFillForcePending || grew });
                }
                syncPanelDecoration();
            });
        });
    }

    function armPanelScrollIdle() {
        window.clearTimeout(panelScrollIdleTimer);
        // Native scrollend owns momentum settlement when supported. The quiet
        // timer covers older Safari and a touch that never actually scrolled.
        if (panelAwaitingScrollEnd) return;
        panelScrollIdleTimer = window.setTimeout(() => settlePanelScroll(), 180);
    }

    function markPanelScrollActivity(scroller = getOpenPanelScroller()) {
        if (!scroller || scroller !== getOpenPanelScroller()) return;
        const wasScrolling = panelScrolling;
        panelActivityScroller = scroller;
        panelScrolling = true;
        cancelPanelFillWork();
        window.cancelAnimationFrame(panelScrollSettleRaf);
        panelScrollSettleRaf = 0;
        armPanelScrollIdle();
        if (!wasScrolling) syncPanelDecoration();
    }
    window.dollMarkPanelScrollActivity = markPanelScrollActivity;
    window.dollIsPanelScrolling = () => panelScrolling || document.hidden;

    document.addEventListener('touchstart', event => {
        const scroller = getOpenPanelScroller();
        if (!scroller) return;
        // Any finger on the page holds layout still, even one that starts
        // on the banner or icons, so nothing re-measures mid-drag.
        panelTouchDown = true;
        if (scroller.contains(event.target)) markPanelScrollActivity(scroller);
    }, { passive: true, capture: true });
    const releasePanelTouch = event => {
        if (!panelTouchDown || event.touches.length) return;
        panelTouchDown = false;
        // Releasing a finger starts momentum; it does not finish scrolling.
        if (panelScrolling) armPanelScrollIdle();
        else if (panelFillPending) schedulePanelFillSync({ force: panelFillForcePending });
    };
    document.addEventListener('touchend', releasePanelTouch, { passive: true, capture: true });
    document.addEventListener('touchcancel', releasePanelTouch, { passive: true, capture: true });
    document.addEventListener('scrollend', event => {
        if (event.target !== panelActivityScroller) return;
        panelAwaitingScrollEnd = false;
        settlePanelScroll(event.target);
    }, { passive: true, capture: true });

    function deferPanelLayout() {
        if (!panelScrolling && !panelTouchDown && !document.hidden) return false;
        schedulePanelFillSync({ force: true });
        return true;
    }

    function schedulePanelFillSync({ force = false } = {}) {
        if (hasOpenScrollPanel() && !force) return;
        panelFillPending = true;
        panelFillForcePending ||= force;
        cancelPanelFillWork();
        if (panelScrolling || panelTouchDown || document.hidden) return;
        const scroller = getOpenPanelScroller();
        panelFillTimer = window.setTimeout(() => {
            panelFillTimer = 0;
            if (panelScrolling || panelTouchDown || document.hidden || scroller !== getOpenPanelScroller()) return;
            panelFillRaf = window.requestAnimationFrame(() => {
                panelFillRaf = 0;
                if (panelScrolling || panelTouchDown || document.hidden || scroller !== getOpenPanelScroller()) return;
                const forceSync = panelFillForcePending;
                panelFillPending = panelFillForcePending = false;
                appliedViewportBottom = getStableVisibleViewportBottom();
                if (document.body.classList.contains('has-social-panel-open')) {
                    window.dollSyncSocialReservedHeight?.(forceSync);
                } else if (document.body.classList.contains('has-wishlist-panel-open')) {
                    window.dollSyncWishlistReservedHeight?.(forceSync);
                } else if (document.body.classList.contains('has-posts-panel-open')) {
                    syncPostsPanelSpace(forceSync);
                }
                reconcilePanelScrollState();
            });
        }, 120);
    }
    // The wishlist uses this same deferred pass for media/masonry updates.
    window.dollSchedulePanelFillSync = schedulePanelFillSync;

    function handlePanelViewportResize() {
        const visualViewport = window.visualViewport;
        const nextWidth = visualViewport?.width || window.innerWidth;
        // A toolbar can also finish retracting after the scroll already stopped
        // (momentum ends first). Claim that space straight away in that case.
        const grew = !panelScrolling && adoptGrownViewportHeight();
        const nextBottom = getStableVisibleViewportBottom();
        const widthChanged = Math.abs(nextWidth - lastPanelViewportWidth) > 2;
        // Growing browser space can remain frozen for scroll stability. If
        // Safari makes the visible area shorter, however, recalculate after
        // momentum settles so the footer cannot stay beneath its toolbar.
        const visibleBottomShrank = nextBottom < lastPanelViewportBottom - 2;
        lastPanelViewportWidth = nextWidth;
        lastPanelViewportBottom = nextBottom;
        schedulePanelFillSync({ force: widthChanged || visibleBottomShrank || grew });
    }
    window.addEventListener('resize', handlePanelViewportResize);
    window.visualViewport?.addEventListener('resize', handlePanelViewportResize);

    function setPillInteraction(progress, group = document.querySelector('.button-group')) {
        if (!group) return;
        const pill = document.getElementById('dwl-icons-pill');
        if (!pill) return;
        const interactive = progress > ICON_PILL_INTERACTION_PROGRESS;
        const expectedPointerEvents = interactive ? 'auto' : 'none';
        const expectedTabIndex = interactive ? 0 : -1;
        const stateIsStale = group.classList.contains('icons-pill-active') !== interactive
            || pill.style.pointerEvents !== expectedPointerEvents
            || pill.tabIndex !== expectedTabIndex;
        if (stateIsStale) {
            group.classList.toggle('icons-pill-active', interactive);
            pill.style.pointerEvents = expectedPointerEvents;
            pill.tabIndex = expectedTabIndex;
        }
        const row = group.querySelector('.dwl-icons-row');
        if (row) {
            // Hidden icons must leave keyboard navigation with their visuals.
            // Preserve focus in a composer or overlay when scrolling collapses it.
            const moveFocus = interactive && row.contains(document.activeElement);
            row.inert = interactive;
            if (moveFocus) pill.focus({ preventScroll: true });
        }
    }

    let headerVeilAnimations;
    function paintHeaderVeils(main, progress) {
        if (!main) return;
        if (hasNativeScrollCollapse) {
            main.style.setProperty('--header-progress', progress.toFixed(4));
            return;
        }
        if (headerVeilAnimations === undefined) {
            const animations = [];
            try {
                for (const pseudo of ['::before', '::after']) {
                    const animation = main.animate(
                        pseudo === '::before' ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }],
                        { duration: 1000, fill: 'both', pseudoElement: pseudo }
                    );
                    animations.push(animation);
                    if (animation.effect?.pseudoElement !== pseudo) throw new Error('Pseudo-element animation unavailable');
                    animation.pause();
                }
                headerVeilAnimations = animations;
            } catch {
                for (const animation of animations) animation.cancel();
                headerVeilAnimations = null;
            }
        }
        if (headerVeilAnimations) {
            for (const animation of headerVeilAnimations) animation.currentTime = progress * 1000;
        } else {
            main.style.setProperty('--header-progress', progress.toFixed(4));
        }
    }

    function setIconCollapseProgress(progress, { writeVisual = true } = {}) {
        const clamped = Math.max(0, Math.min(1, progress));
        iconCollapseDisplayed = clamped;
        if (document.body.classList.contains('has-community-composer-collapse')) {
            const scroller = getOpenPanelScroller();
            const range = stageRangeFor(scroller);
            // Composer opening is time-driven rather than a user scroll.
            // Move the existing spacer out naturally during that one tween;
            // leave a wall already scrolled beyond the header stage alone.
            if (range && scroller.scrollTop <= range) scroller.scrollTop = range * clamped;
        }
        const group = document.querySelector('.button-group');
        if (!group) return;
        const activeShell = getActiveMotionShell();
        if (writeVisual && (clamped !== paintedCollapseProgress || activeShell !== paintedCollapseShell)) {
            paintedCollapseProgress = clamped;
            paintedCollapseShell = activeShell;
            // Write only non-inherited visual properties on moving layers.
            // No progress variable invalidates the icons or panel descendants.
            const row = group.querySelector('.dwl-icons-row');
            if (row) {
                row.style.opacity = Math.max(0, Math.min(1, (.88 - clamped) / .22));
                row.style.transform = `translate(-50%, calc(-50% - ${10 * clamped}px))`;
                [...row.children].forEach((icon, index) => {
                    const x = index === 0 ? 49 : index === 2 ? -49 : 0;
                    icon.style.translate = `${x * clamped}px 0`;
                    icon.style.scale = 1 - .6 * clamped;
                    icon.querySelector('.dwl-icon-name')?.style.setProperty('opacity', Math.max(0, 1 - 4 * clamped));
                });
            }
            const pill = document.getElementById('dwl-icons-pill');
            if (pill) {
                pill.style.opacity = Math.max(0, Math.min(1, (clamped - .66) / .26));
                pill.style.transform = `translate(-50%, calc(-50% - ${19 * clamped}px)) scale(${.84 + .16 * clamped})`;
            }
            const main = document.querySelector('.main-screen');
            // The edge fades also stay on their own layers.
            paintHeaderVeils(main, clamped);
            const mobileHeader = window.matchMedia('(max-width:600px) and (min-height:501px)').matches;
            const travel = mobileHeader ? parseFloat(main?.style.getPropertyValue('--header-travel')) || 0 : 0;
            const headerOffset = `0 ${-travel * clamped}px`;
            document.querySelector('.header-image')?.style.setProperty('translate', headerOffset);
            group.style.translate = headerOffset;
            const shell = activeShell;
            if (shell?.id === 'community-hub' && !shell.classList.contains('dwl-motion-ready')) {
                shell.style.setProperty('--composer-collapse', clamped.toFixed(4));
            }
        }
        setPillInteraction(clamped, group);
    }

    function cancelIconCollapseTween() {
        if (!iconCollapseTweenRaf) return;
        window.cancelAnimationFrame(iconCollapseTweenRaf);
        iconCollapseTweenRaf = 0;
    }

    // The only independent animation is the no-scroll fallback for the pill.
    // Normal panel scrolling writes the transform progress directly.
    function animateIconCollapseTo(target, duration = 280) {
        cancelIconCollapseTween();
        const start = iconCollapseDisplayed;
        // A composer can take over mid-scroll. Commit the currently displayed
        // positions before native timeline animation is disabled for its tween.
        paintedCollapseProgress = NaN;
        if (target === 1) setIconCollapseProgress(start);
        const startTime = performance.now();
        function tick(now) {
            const t = Math.max(0, Math.min(1, (now - startTime) / duration));
            const eased = 1 - Math.pow(1 - t, 3);
            setIconCollapseProgress(start + (target - start) * eased);
            iconCollapseTweenRaf = t < 1 ? window.requestAnimationFrame(tick) : 0;
            if (t === 1 && target === 0
                && document.body.classList.contains('has-community-composer-collapse')) {
                resetIconsCollapse();
            }
        }
        iconCollapseTweenRaf = window.requestAnimationFrame(tick);
    }

    // This is called from an already-rAF-throttled listener in each panel.
    // Keep it one-way and synchronous: an additional easing loop would lag
    // behind Safari momentum and continue repainting after the gesture ends.
    function setIconsScrollProgress(scrollTop) {
        if (document.body.classList.contains('has-community-composer-collapse')) {
            if (iconCollapseTweenRaf) return;
            const scroller = getOpenPanelScroller();
            const range = stageRangeFor(scroller);
            // Owner report (2026-12-02): with ? or the pencil open, scrolling
            // up bounced fast, because holding the header collapsed wrote the
            // scroll position back to the stage edge on every frame. Once the
            // visitor scrolls above that edge, hand the header back to the
            // normal scroll-linked motion from this same spot instead.
            if (!(range && scroller.scrollTop < range - 1)) {
                setIconCollapseProgress(1);
                return;
            }
            document.body.classList.remove('has-community-composer-collapse');
            document.getElementById('community-hub')?.classList.remove('is-composer-collapsed');
            paintedCollapseProgress = NaN;
        }
        cancelIconCollapseTween();
        const shell = getActiveMotionShell();
        if (!shell?.classList.contains('dwl-motion-ready')) {
            setIconCollapseProgress(0);
            return;
        }
        const linearProgress = Math.max(0, Math.min(1, scrollTop / getIconCollapseRange()));
        setIconCollapseProgress(linearProgress, {
            // Native scroll timelines own the visual properties directly and
            // do not need main-thread style writes on every scroll frame.
            writeVisual: !hasNativeScrollCollapse,
        });
    }

    const ICON_TOP_RELEASE_PX = 4;

    // Safari can advance a native scroll timeline ahead of its main-thread
    // scroll event delivery. Release hit-testing immediately near the top, then
    // run this same reconciliation after scrollend/idle so a stale pill class
    // can never leave fully visible icons unclickable.
    function releaseIconHitTestingAtTop(scroller) {
        if (document.body.classList.contains('has-community-composer-collapse')) return false;
        if (!scroller || scroller.scrollTop > ICON_TOP_RELEASE_PX) return false;
        const group = document.querySelector('.button-group');
        const pill = document.getElementById('dwl-icons-pill');
        const stale = group?.classList.contains('icons-pill-active')
            || pill?.style.pointerEvents === 'auto';
        if (stale) {
            cancelIconCollapseTween();
            setIconCollapseProgress(0, {
                writeVisual: !hasNativeScrollCollapse,
            });
        }
        return true;
    }

    function reconcilePanelScrollState(scroller = getOpenPanelScroller()) {
        if (!scroller) return;
        if (releaseIconHitTestingAtTop(scroller)) {
            if (!hasNativeScrollCollapse) {
                setIconCollapseProgress(0);
            }
            return;
        }
        setIconsScrollProgress(scroller.scrollTop);
    }

    function resetIconsCollapse() {
        // A visual reset (for example, finishing the composer tween) must not
        // end a gesture. Closing/replacing its owning panel does cancel it.
        const scroller = getOpenPanelScroller();
        if (!scroller || (panelActivityScroller && panelActivityScroller !== scroller)) {
            resetPanelScrollActivity();
        }
        document.body.classList.remove('has-community-composer-collapse');
        document.getElementById('community-hub')?.classList.remove('is-composer-collapsed');
        cancelIconCollapseTween();
        setIconCollapseProgress(0);
    }
    window.dollSetIconsScrollProgress = setIconsScrollProgress;
    window.dollResetIconsCollapse = resetIconsCollapse;

    // Whichever panel is open owns the scroll position that collapsed the
    // icons in the first place (collapse tracks its scrollTop 1:1 — see
    // setIconsScrollProgress). Tapping the pill used to only tween the icons
    // back open while that panel stayed scrolled down, so the very next
    // scroll tick (or even just momentum settling) immediately fed the same
    // scrollTop back in and re-collapsed them — the icons would pop back
    // open for a moment then snap shut again. Scrolling the actual panel to
    // top instead lets that one native motion drive everything: the existing
    // scroll listener sees scrollTop fall and un-collapses the icons in the
    // same smooth motion as the scroll, so the pill tap and the "back to
    // top" both read as one gesture instead of two fighting ones.
    function scrollOpenPanelToTop() {
        const panel = getOpenPanelScroller();
        if (document.body.classList.contains('has-community-composer-collapse')) {
            panel?.scrollTo({ top: stageRangeFor(panel), behavior: 'auto' });
            animateIconCollapseTo(0, prefersReducedLoadingMotion ? 1 : 280);
            return true;
        }
        if (panel && panel.scrollTop > 0) {
            panel.scrollTo({ top: 0, behavior: 'smooth' });
            return true;
        }
        return false;
    }
    document.getElementById('dwl-icons-pill')?.addEventListener('click', () => {
        if (!scrollOpenPanelToTop()) animateIconCollapseTo(0);
    });

    // The transparency gradient is a stationary mask on the scroller shell.
    // Two state classes cross-fade its edge strengths. Separate enter/exit
    // thresholds stop sub-pixel Safari rubber-banding from flickering them.
    function updateScrollEdgeState(el, shell) {
        if (!el || !shell) return;
        const maxScroll = panelScrollExtents.has(el)
            ? panelScrollExtents.get(el)
            : refreshPanelScrollExtent(el);
        const stageRange = stageRangeFor(el);
        const scrollTop = Math.max(0, Math.min(maxScroll, el.scrollTop) - stageRange);
        const remaining = Math.max(0, maxScroll - stageRange - scrollTop);
        const hadAbove = shell.classList.contains('has-content-above');
        const hadBelow = shell.classList.contains('has-content-below');
        const hasAbove = scrollTop > (hadAbove ? 1.5 : 6);
        const hasBelow = remaining > (hadBelow ? 1.5 : 6);
        if (shell.classList.contains('has-content-above') !== hasAbove) {
            shell.classList.toggle('has-content-above', hasAbove);
        }
        if (shell.classList.contains('has-content-below') !== hasBelow) {
            shell.classList.toggle('has-content-below', hasBelow);
        }
    }
    window.dollUpdateScrollEdgeState = updateScrollEdgeState;

    const panelScrollRafs = new WeakMap();
    function queuePanelScrollUpdate(scroller, shell) {
        if (!scroller || !shell || scroller !== getOpenPanelScroller()) return false;
        releaseIconHitTestingAtTop(scroller);
        panelAwaitingScrollEnd = 'onscrollend' in scroller;
        markPanelScrollActivity(scroller);
        if (panelScrollRafs.has(scroller)) return true;
        const raf = window.requestAnimationFrame(() => {
            panelScrollRafs.delete(scroller);
            if (scroller !== getOpenPanelScroller()) return;
            // Finish scroll reads before changing header/icon styles. Reading
            // scrollTop after those writes forced another style flush per frame
            // in the older-Safari path.
            const scrollTop = scroller.scrollTop;
            updateScrollEdgeState(scroller, shell);
            setIconsScrollProgress(scrollTop);
        });
        panelScrollRafs.set(scroller, raf);
        return true;
    }
    window.dollQueuePanelScrollUpdate = queuePanelScrollUpdate;

    const postsContentEl = document.querySelector('.posts-content');
    postsContentEl?.addEventListener('scroll', (event) => {
        queuePanelScrollUpdate(event.currentTarget, postsPanel);
    }, { passive: true });

    // ===== TOGGLE NOTE & DRAWING WIDGET =====
    const toggleButton = document.getElementById('toggle-button');
    const noteImage = document.querySelector('.note-image');
    const notePeelTarget = document.getElementById('note-peel-target');
    const drawingWidget = document.querySelector('.drawing-widget');
    const postsPanel = document.getElementById('posts-popup');
    const communityHub = document.getElementById('community-hub');
    const communityScrollBody = communityHub?.querySelector('.community-scroll-body');
    const communitySurface = communityHub?.querySelector('.community-surface');
    const communityComposerSlot = communityHub?.querySelector('.community-composer-slot');
    const communityWallList = document.getElementById('community-wall-list');
    let openCommunityPosts = null;
    // Owner rule (2026-12-02): a tap on a wall GIF does nothing. Press and
    // hold keeps the browser's own link menu, which opens where the GIF came
    // from; keyboard Enter (click detail 0) still opens it.
    postsPanel?.addEventListener('click', event => {
        const media = event.target instanceof Element
            && event.target.closest('.answer-gif-link, .answer-media-click-target');
        if (media && event.detail !== 0) event.preventDefault();
    });
    let postsPanelResizeObserver = null;
    let postsPanelSpaceRaf = 0;
    let postsPanelSpaceForcePending = false;
    let postsPanelRenderPending = null;
    let postsOpenGeneration = 0;
    let communityComposerTransitionGeneration = 0;
    let communityComposerTransitionRaf = 0;
    let communityComposerTransitionTimer = 0;
    let communityViewportSettleTimer = 0;
    let communityComposerTargetMode = communityHub?.dataset.composerMode || 'closed';
    let communityComposerFocusAfterTransition = false;
    let communityComposerPreservedScrollTop = 0;
    let communityOpenRaf = 0;
    let communityOpenSettleTimer = 0;

    // 'closed' is the switch-off state the :3 menu opens in: both tabs stay
    // visible and unselected and the wall shows straight away. 'wall' is the
    // fallback when questions and doodles are both disabled (tabs hidden).
    const COMMUNITY_COMPOSER_MIN_HEIGHTS = Object.freeze({
        ask: 148,
        doodle: 282,
        closed: 0,
        wall: 0,
    });

    communityScrollBody?.addEventListener('scroll', event => {
        queuePanelScrollUpdate(event.currentTarget, communityHub);
    }, { passive: true });

    function isCommunityHubOpen() {
        return Boolean(
            communityHub?.classList.contains('active')
            || communityHub?.classList.contains('is-preparing-open')
        );
    }

    function resolveCommunityComposerMode(requestedMode) {
        const questionsEnabled = siteLinkSettings.questions_enabled !== false;
        const drawingsEnabled = siteLinkSettings.drawings_enabled !== false;
        if (requestedMode === 'closed') {
            return questionsEnabled || drawingsEnabled ? 'closed' : 'wall';
        }
        return requestedMode === 'doodle' && drawingsEnabled
            ? 'doodle'
            : questionsEnabled ? 'ask' : drawingsEnabled ? 'doodle' : 'wall';
    }

    function getCommunityComposerPane(mode) {
        if (mode === 'ask') return document.getElementById('ask-form-container');
        if (mode === 'doodle') return drawingWidget;
        return null;
    }

    function measureCommunityComposerHeight(mode) {
        const pane = getCommunityComposerPane(mode);
        // Phone on its side: the doodle note sits beside its tools
        // (styles.css), so the portrait doodle minimum would leave a gap.
        const sideBySide = mode === 'doodle'
            && window.matchMedia('(max-height: 500px) and (orientation: landscape)').matches;
        const minimum = sideBySide ? 120 : COMMUNITY_COMPOSER_MIN_HEIGHTS[mode] || 0;
        return pane ? Math.max(minimum, Math.ceil(pane.offsetHeight)) : minimum;
    }

    function applyCommunityComposerState(mode) {
        if (!['ask', 'doodle'].includes(mode)
            && document.body.classList.contains('has-community-composer-collapse')) resetIconsCollapse();
        const askForm = document.getElementById('ask-form-container');
        const askTab = document.getElementById('ask-button');
        const doodleTab = document.getElementById('toggle-button');
        const askActive = mode === 'ask';
        const doodleActive = mode === 'doodle';

        communityHub.dataset.composerMode = mode;
        // Data attributes own the current layout. Mirror the two former class
        // flags as a compatibility bridge in case a returning visitor briefly
        // receives the new script alongside the previous cached stylesheet.
        communityHub.classList.toggle('is-doodle-mode', doodleActive);
        communityHub.classList.toggle('has-no-composer', mode === 'wall');
        // Legacy standalone helpers may leave an inline display value behind.
        // Inside the unified hub, data-composer-mode is the primary visibility
        // owner, so clear that old inline state before committing the new mode.
        askForm?.style.removeProperty('display');
        drawingWidget?.classList.toggle('active', doodleActive);
        askTab?.classList.toggle('active', askActive);
        doodleTab?.classList.toggle('active', doodleActive);
        askTab?.setAttribute('aria-expanded', String(askActive));
        doodleTab?.setAttribute('aria-expanded', String(doodleActive));
        askForm?.setAttribute('aria-hidden', String(!askActive));
        drawingWidget?.setAttribute('aria-hidden', String(!doodleActive));
        if (askForm) askForm.inert = !askActive;
        if (drawingWidget) drawingWidget.inert = !doodleActive;
        if (askActive) {
            loadDeferredImage(askForm?.querySelector('.ask-corner-mascot'), 'questionSrc');
        }
    }

    function revealCommunityComposerSpace() {
        const generation = communityComposerTransitionGeneration;
        window.setTimeout(() => {
            if (generation !== communityComposerTransitionGeneration || !isCommunityHubOpen()
                || !['ask', 'doodle'].includes(communityHub.dataset.composerMode)) return;
            // Reclaim the row without scrolling drawing controls or the ask
            // field offscreen. This also works when the wall has no posts.
            communityHub.classList.add('is-composer-collapsed');
            document.body.classList.add('has-community-composer-collapse');
            if (prefersReducedLoadingMotion) setIconCollapseProgress(1);
            else animateIconCollapseTo(1, 320);
        }, prefersReducedLoadingMotion ? 0 : 360);
    }

    function focusCommunityAskField() {
        const askTextarea = document.getElementById('ask-textarea');
        if (communityHub?.dataset.composerMode !== 'ask' || !isCommunityHubOpen()) return;
        try {
            askTextarea?.focus({ preventScroll: true });
        } catch (error) {
            askTextarea?.focus();
        }
    }

    function restoreCommunityComposerScrollPosition() {
        if (!communityScrollBody || deferPanelLayout()) return;
        const maxScroll = Math.max(
            0,
            communityScrollBody.scrollHeight - communityScrollBody.clientHeight
        );
        communityScrollBody.scrollTop = Math.min(communityComposerPreservedScrollTop, maxScroll);
    }

    function finishCommunityComposerTransition(generation = communityComposerTransitionGeneration) {
        if (generation !== communityComposerTransitionGeneration || !communityComposerSlot) return;
        window.cancelAnimationFrame(communityComposerTransitionRaf);
        communityComposerTransitionRaf = 0;
        window.clearTimeout(communityComposerTransitionTimer);
        communityComposerTransitionTimer = 0;
        communityComposerSlot.classList.remove('is-switching');
        communityComposerSlot.style.height = `${measureCommunityComposerHeight(communityComposerTargetMode)}px`;
        restoreCommunityComposerScrollPosition();
        refreshPanelScrollExtent(communityScrollBody);
        updateScrollEdgeState(communityScrollBody, communityHub);
        reconcilePanelScrollState(communityScrollBody);
        schedulePostsPanelSpaceSync();
        if (communityComposerFocusAfterTransition) {
            communityComposerFocusAfterTransition = false;
            window.requestAnimationFrame(focusCommunityAskField);
        }
    }

    function syncCommunityComposerHeight({ immediate = true } = {}) {
        if (!communityComposerSlot || !communityHub || deferPanelLayout()) return;
        const mode = resolveCommunityComposerMode(communityHub.dataset.composerMode || 'closed');
        const targetHeight = measureCommunityComposerHeight(mode);
        if (immediate) {
            communityComposerSlot.style.transition = 'none';
            communityComposerSlot.style.height = `${targetHeight}px`;
            void communityComposerSlot.offsetHeight;
            communityComposerSlot.style.removeProperty('transition');
        } else {
            communityComposerSlot.style.height = `${targetHeight}px`;
        }
    }

    function scheduleCommunityViewportSettle(generation) {
        window.clearTimeout(communityViewportSettleTimer);
        communityViewportSettleTimer = window.setTimeout(() => {
            communityViewportSettleTimer = 0;
            if (generation !== communityComposerTransitionGeneration
                || communityComposerTargetMode === 'ask'
                || !isCommunityHubOpen()) return;
            // iOS reports a series of visualViewport sizes while dismissing
            // its keyboard. At this stationary mode-switch boundary, rebuild
            // once from the settled viewport instead of retaining the shorter
            // keyboard-era card until the entire menu is closed.
            if (postsPanel?.classList.contains('active')) syncPostsPanelSpace(true);
            restoreCommunityComposerScrollPosition();
        }, 380);
    }

    function setCommunityComposerMode(requestedMode, { focus = false, immediate = false } = {}) {
        if (!communityHub) return;
        resetPanelScrollActivity();
        immediate ||= prefersReducedLoadingMotion;
        const askForm = document.getElementById('ask-form-container');
        const mode = resolveCommunityComposerMode(requestedMode);
        const previousMode = communityHub.dataset.composerMode || 'closed';
        const askOwnsFocus = Boolean(askForm?.contains(document.activeElement));

        if (mode !== 'ask' && askOwnsFocus) document.activeElement?.blur();
        communityComposerFocusAfterTransition = Boolean(focus && mode === 'ask');
        communityComposerTargetMode = mode;
        communityComposerPreservedScrollTop = communityScrollBody?.scrollTop || 0;

        window.cancelAnimationFrame(communityComposerTransitionRaf);
        communityComposerTransitionRaf = 0;
        window.clearTimeout(communityComposerTransitionTimer);
        communityComposerTransitionTimer = 0;
        window.clearTimeout(communityViewportSettleTimer);
        communityViewportSettleTimer = 0;
        const generation = ++communityComposerTransitionGeneration;
        if (mode !== 'ask' && askOwnsFocus) scheduleCommunityViewportSettle(generation);

        if (!communityComposerSlot || immediate || mode === previousMode || mode === 'wall') {
            applyCommunityComposerState(mode);
            syncCommunityComposerHeight({ immediate: true });
            restoreCommunityComposerScrollPosition();
            if (postsPanel?.classList.contains('active')) schedulePostsPanelSpaceSync();
            if (communityComposerFocusAfterTransition) {
                communityComposerFocusAfterTransition = false;
                window.requestAnimationFrame(focusCommunityAskField);
            }
            return;
        }

        const currentHeight = communityComposerSlot.getBoundingClientRect().height
            || measureCommunityComposerHeight(previousMode);
        const targetHeight = measureCommunityComposerHeight(mode);
        communityComposerSlot.style.height = `${currentHeight}px`;
        communityComposerSlot.classList.add('is-switching');
        applyCommunityComposerState(mode);
        restoreCommunityComposerScrollPosition();
        void communityComposerSlot.offsetHeight;
        communityComposerTransitionRaf = window.requestAnimationFrame(() => {
            communityComposerTransitionRaf = 0;
            if (generation !== communityComposerTransitionGeneration) return;
            communityComposerSlot.style.height = `${targetHeight}px`;
            restoreCommunityComposerScrollPosition();
        });
        communityComposerTransitionTimer = window.setTimeout(
            () => finishCommunityComposerTransition(generation),
            340
        );
    }

    function cancelCommunityOpenReveal() {
        window.cancelAnimationFrame(communityOpenRaf);
        communityOpenRaf = 0;
        window.clearTimeout(communityOpenSettleTimer);
        communityOpenSettleTimer = 0;
    }

    function finishCommunityOpenTransition() {
        if (!communityHub?.classList.contains('is-opening')) return;
        communityHub.classList.remove('is-opening');
        window.clearTimeout(communityOpenSettleTimer);
        communityOpenSettleTimer = 0;
        schedulePostsPanelSpaceSync();
    }

    function revealPreparedCommunityHub() {
        if (!communityHub?.classList.contains('is-preparing-open')) return;
        communityHub.classList.add('measure-open');
        syncCommunityComposerHeight({ immediate: true });
        if (postsPanel?.classList.contains('active')) syncPostsPanelSpace(true);
        communityHub.classList.remove('measure-open');
        // Commit the hidden start transform before revealing, mirroring the
        // Socials/Wishlist preparation flow.
        void communityHub.offsetWidth;
        communityOpenRaf = window.requestAnimationFrame(() => {
            communityOpenRaf = 0;
            if (!communityHub.classList.contains('is-preparing-open')) return;
            hideNoteImage();
            communityHub.classList.remove('is-preparing-open');
            communityHub.classList.add('active', 'is-opening');
            communityHub.setAttribute('aria-hidden', 'false');
            communityOpenSettleTimer = window.setTimeout(
                finishCommunityOpenTransition,
                520
            );
        });
    }

    function setCommunityHubOpen(open, { deferReveal = false } = {}) {
        if (!communityHub) return;
        if (!open) {
            if (document.body.classList.contains('has-community-composer-collapse')) resetIconsCollapse();
            cancelCommunityOpenReveal();
            communityComposerTransitionGeneration += 1;
            window.cancelAnimationFrame(communityComposerTransitionRaf);
            communityComposerTransitionRaf = 0;
            window.clearTimeout(communityComposerTransitionTimer);
            communityComposerTransitionTimer = 0;
            window.clearTimeout(communityViewportSettleTimer);
            communityViewportSettleTimer = 0;
            communityComposerFocusAfterTransition = false;
            communityComposerSlot?.classList.remove('is-switching');
        }
        communityHub.classList.toggle('is-preparing-open', Boolean(open && deferReveal));
        communityHub.classList.toggle('active', Boolean(open && !deferReveal));
        if (!open) communityHub.classList.remove('measure-open', 'is-opening');
        communityHub.setAttribute('aria-hidden', String(!open || deferReveal));
        document.body.classList.toggle('has-community-hub-open', open);
        if (open && communityScrollBody) communityScrollBody.scrollTop = 0;
        if (!open) communityHub.classList.remove('has-no-composer');
    }

    communityHub?.addEventListener('transitionend', event => {
        if (!isCommunityHubOpen()) return;
        if (event.target !== communityHub || event.propertyName !== 'transform') return;
        finishCommunityOpenTransition();
    });

    communityComposerSlot?.addEventListener('transitionend', event => {
        if (event.target !== communityComposerSlot || event.propertyName !== 'height') return;
        finishCommunityComposerTransition();
    });

    function shouldPlayPostsMedia() {
        return Boolean(
            postsPanel?.classList.contains('active')
            && postsPanel.querySelector('#questions-tab')?.classList.contains('active')
            && !document.hidden
        );
    }

    function getPostsMediaFrames(root = postsPanel) {
        if (!root) return [];
        return Array.from(root.querySelectorAll([
            '.answer-gif-link',
            '.answer-video-frame',
            '.answer-media-frame'
        ].join(',')));
    }

    function pausePostsMediaFrame(frame) {
        frame.querySelectorAll('img.answer-gif, video, iframe').forEach(media => {
            // A prepared :3 surface keeps every source attached until the
            // visitor has fully left it. Removing image/GIF/iframe sources
            // here made a later scroll or tab switch reveal empty cards.
            if (media instanceof HTMLVideoElement) media.pause();
        });
    }

    // x.com / twitter.com post links. X serves GIFs as looping MP4s that a
    // browser on doll.gg cannot look up from X itself (X only allows its own
    // embed origin), so ask the public FxTwitter API (open to any site) once
    // per post, then play the clip like any other video reply. No clip, or
    // any failure, falls back to the plain "media link".
    const xPostMediaLookups = new Map();
    function resolveXPostMedia(id) {
        if (!xPostMediaLookups.has(id)) {
            xPostMediaLookups.set(id, fetch(`https://api.fxtwitter.com/status/${encodeURIComponent(id)}`)
                .then(response => (response.ok ? response.json() : null))
                .then(data => {
                    const media = data?.tweet?.media || {};
                    // Only real clips: FxTwitter can also label a still photo "gif".
                    const clip = [...(media.videos || []), ...(media.all || [])].find(item =>
                        /^(?:gif|video|animated_gif)$/i.test(String(item?.type || ''))
                        && (Number.isFinite(item?.duration) || /\.mp4(?:[?#]|$)/i.test(String(item?.url || '')))
                        && /^https:\/\//i.test(String(item?.url || '')));
                    return clip ? clip.url : '';
                })
                .catch(() => ''));
        }
        return xPostMediaLookups.get(id);
    }

    function resumePostsMediaFrame(frame) {
        frame.querySelectorAll('img.answer-gif, video, iframe').forEach(media => {
            if (media instanceof HTMLVideoElement && media.dataset.xPost && !media.dataset.postsSrc) {
                if (media.dataset.xPending === 'true') return;
                media.dataset.xPending = 'true';
                resolveXPostMedia(media.dataset.xPost).then(url => {
                    media.dataset.xPending = '';
                    if (!media.isConnected) return;
                    if (!url) { media.dispatchEvent(new Event('error')); return; }
                    media.dataset.postsSrc = url;
                    if (frame.dataset.postsMediaNear !== 'false' && shouldPlayPostsMedia()) resumePostsMediaFrame(frame);
                });
                return;
            }
            const src = media.dataset.postsSrc;
            if (src && (!media.getAttribute('src') || media.getAttribute('src') === 'about:blank')) {
                media.src = src;
                if (media instanceof HTMLVideoElement) media.load();
            }
            if (media instanceof HTMLVideoElement && media.getAttribute('src')) {
                media.play().catch(() => {});
            }
        });
    }

    const postsMediaObserver = 'IntersectionObserver' in window
        ? new IntersectionObserver(entries => {
            entries.forEach(entry => {
                const frame = entry.target;
                frame.dataset.postsMediaNear = entry.isIntersecting ? 'true' : 'false';
                if (entry.isIntersecting && shouldPlayPostsMedia()) {
                    resumePostsMediaFrame(frame);
                } else {
                    pausePostsMediaFrame(frame);
                }
            });
        }, {
            root: communityScrollBody || postsContentEl,
            rootMargin: '140px 0px'
        })
        : null;

    function observePostsMedia(root = postsPanel) {
        getPostsMediaFrames(root).forEach(frame => {
            if (frame.dataset.postsMediaObserved === 'true') return;
            frame.dataset.postsMediaObserved = 'true';
            frame.dataset.postsMediaNear = postsMediaObserver ? 'false' : 'true';
            postsMediaObserver?.observe(frame);
        });
    }

    function pausePostsMedia() {
        getPostsMediaFrames().forEach(pausePostsMediaFrame);
    }

    function resumePostsMedia() {
        if (!shouldPlayPostsMedia() || !postsPanel) return;
        observePostsMedia();
        getPostsMediaFrames()
            .filter(frame => frame.dataset.postsMediaNear === 'true')
            .forEach(resumePostsMediaFrame);
    }

    function syncPostsMediaPlayback() {
        if (!shouldPlayPostsMedia()) {
            pausePostsMedia();
            return;
        }
        observePostsMedia();
        getPostsMediaFrames()
            .filter(frame => frame.dataset.postsMediaNear !== 'true')
            .forEach(pausePostsMediaFrame);
        resumePostsMedia();
    }

    function primeCommittedPostsMedia(root = communityWallList) {
        if (!root) return;

        // Drawings and the small local reaction asset can begin painting as
        // soon as their cards are committed. Answer GIF/video/iframe sources
        // remain owned by the nearby-frame observer below, so media far down
        // the wall does not compete with the first visible page.
        root.querySelectorAll([
            '.post-item > img[data-posts-src]',
            'img.like-icon[data-posts-src]'
        ].join(',')).forEach(media => {
            const source = media.dataset.postsSrc;
            const currentSource = media.getAttribute('src');
            if (source && (!currentSource || currentSource === 'about:blank')) {
                media.src = source;
                if (media instanceof HTMLVideoElement) media.load();
            }
            if (media instanceof HTMLImageElement
                && media.complete
                && media.naturalWidth > 0
                && typeof media.decode === 'function') {
                media.decode().catch(() => {});
            }
        });

        // IntersectionObserver may take its first snapshot from the old,
        // off-screen staging geometry on iOS and then wait for a scroll before
        // reporting again. Seed the frames that are already near the real
        // scroller so their first paint never depends on visitor movement.
        const scroller = communityScrollBody || postsContentEl;
        const scrollerRect = scroller?.getBoundingClientRect();
        if (scrollerRect) {
            getPostsMediaFrames(root).forEach(frame => {
                const frameRect = frame.getBoundingClientRect();
                const isNear = frameRect.bottom >= scrollerRect.top - 140
                    && frameRect.top <= scrollerRect.bottom + 140;
                if (!isNear) return;
                frame.dataset.postsMediaNear = 'true';
                if (shouldPlayPostsMedia()) resumePostsMediaFrame(frame);
            });
        }

        // Reading the committed wall's extent establishes its masonry layout
        // before the loading cover is removed on the following paint.
        void root.offsetHeight;
    }

    async function settleCommittedPostsPaint(root, openGeneration, signal) {
        const assertCurrentOpen = () => {
            if (signal.aborted || openGeneration !== postsOpenGeneration
                || !postsPanel?.classList.contains('active')) {
                throw createSubmissionsAbortError();
            }
        };

        await new Promise(resolve => window.requestAnimationFrame(resolve));
        assertCurrentOpen();
        syncPostsPanelSpace();
        primeCommittedPostsMedia(root);

        // A second frame gives WebKit one complete layout/paint boundary with
        // the cards in their final columns. Previously the first user scroll
        // supplied this boundary, which is why the feed appeared only then.
        await new Promise(resolve => window.requestAnimationFrame(resolve));
        assertCurrentOpen();
        primeCommittedPostsMedia(root);
    }

    function releasePostsMediaSources(root) {
        if (!root) return;
        root.querySelectorAll('.post-item > img, img.answer-gif, video, iframe').forEach(media => {
            if (media instanceof HTMLVideoElement) media.pause();
            if (media instanceof HTMLIFrameElement) {
                media.src = 'about:blank';
                return;
            }
            media.removeAttribute('src');
            if (media instanceof HTMLVideoElement) media.load();
        });
    }

    function disposePostsMediaStaging(root = postsMediaStagingRoot) {
        if (!root) return;
        releasePostsMediaSources(root);
        root.remove();
        if (postsMediaStagingRoot === root) postsMediaStagingRoot = null;
    }

    function schedulePostsPanelSpaceSync(force = false) {
        if (!postsPanel?.classList.contains('active')) return;
        postsPanelSpaceForcePending ||= force;
        if (postsPanelSpaceRaf) return;
        postsPanelSpaceRaf = window.requestAnimationFrame(() => {
            postsPanelSpaceRaf = 0;
            if (!postsPanel?.classList.contains('active') || deferPanelLayout()) return;
            const forceSync = postsPanelSpaceForcePending;
            postsPanelSpaceForcePending = false;
            syncPostsPanelSpace(forceSync);
        });
    }

    function syncPostsPanelSpace(force = false) {
        if (!postsPanel?.classList.contains('active') || deferPanelLayout()) return;
        const renderPending = postsPanelRenderPending;
        postsPanelRenderPending = null;
        if (renderPending) {
            void renderPending().catch(error => {
                if (error?.name !== 'AbortError') console.error('Error rendering deferred wall:', error);
            });
        }
        postsPanelSpaceForcePending = false;
        const host = postsPanel.closest('.toggle-container');
        const card = postsPanel.querySelector('.popup-content');
        if (!host || !card) return;
        if (isCommunityHubOpen()
            && !force
            && (communityHub.classList.contains('is-preparing-open')
                || communityHub.classList.contains('is-opening'))) {
            refreshPanelScrollExtent(communityScrollBody);
            updateScrollEdgeState(communityScrollBody, communityHub);
            return;
        }
        // Establish the base fill cap, then allocate the final motion viewport
        // once. Its negative margin and added height cancel exactly, so this
        // outer bottom is identical before, during and after the conversion.
        if (isCommunityHubOpen()) {
            if (force) syncCommunityComposerHeight({ immediate: true });
            const motionFrozen = communityHub?.classList.contains('dwl-motion-ready');
            if (!motionFrozen || force) {
                const communityBottomChrome = Math.max(
                    0,
                    communitySurface.getBoundingClientRect().bottom
                        - communityScrollBody.getBoundingClientRect().bottom
                );
                setPanelFillMax(communityScrollBody, {
                    reservedPad: 4,
                    bottomGap: 0,
                    extraReserve: communityBottomChrome,
                });
                configureScrollMotion(
                    communityHub,
                    communityScrollBody,
                    communitySurface
                );
            }
        } else {
            setPanelFillMax(card, { reservedPad: 4, bottomGap: 0 });
            configureScrollMotion(postsPanel, postsContentEl, card);
        }
        const surface = isCommunityHubOpen() ? communityHub : postsPanel;
        const panelRect = surface.getBoundingClientRect();
        const hostRect = host.getBoundingClientRect();
        // Each surface reserves the same small tail before the shared footer.
        const reserveTail = 4;
        const neededHeight = Math.max(60, Math.ceil(panelRect.bottom - hostRect.top + reserveTail));
        host.style.setProperty('--posts-panel-height', `${neededHeight}px`);
        const scroller = isCommunityHubOpen() ? communityScrollBody : postsContentEl;
        refreshPanelScrollExtent(scroller);
        updateScrollEdgeState(scroller, isCommunityHubOpen() ? communityHub : postsPanel);
    }

    function setPostsPanelLayoutOpen(open) {
        document.body.classList.toggle('has-posts-panel-open', open);
        const host = postsPanel?.closest('.toggle-container');
        if (!open) {
            postsPanelRenderPending = null;
            resetPanelScrollActivity();
            clearScrollMotion(communityHub);
            clearScrollMotion(postsPanel);
            host?.style.removeProperty('--posts-panel-height');
            postsPanel?.querySelector('.popup-content')?.style.removeProperty('--panel-fill-max');
            communityScrollBody?.style.removeProperty('--panel-fill-max');
            postsPanelResizeObserver?.disconnect();
            postsPanelResizeObserver = null;
            window.cancelAnimationFrame(postsPanelSpaceRaf);
            postsPanelSpaceRaf = 0;
            postsPanelSpaceForcePending = false;
            return;
        }

        schedulePostsPanelSpaceSync();
        const measuredSurface = isCommunityHubOpen()
            ? communitySurface
            : postsPanel?.querySelector('.popup-content');
        if (measuredSurface && typeof window.ResizeObserver === 'function') {
            postsPanelResizeObserver?.disconnect();
            postsPanelResizeObserver = new ResizeObserver(() => {
                if (deferPanelLayout()) return;
                schedulePostsPanelSpaceSync();
            });
            postsPanelResizeObserver.observe(measuredSurface);
        }
    }

    function closeDrawingWidget() {
        if (!toggleButton || !noteImage || !drawingWidget) return;
        drawingWidget.classList.remove('active');
        toggleButton.classList.remove('drawing-open');
        toggleButton.innerHTML = '<svg class="community-pencil" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m5 15 10-10 4 4L9 19l-5 1 1-5Z" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    }

    function closeQuestionForm() {
        const askButton = document.getElementById('ask-button');
        const askFormContainer = document.getElementById('ask-form-container');
        const askTextarea = document.getElementById('ask-textarea');
        if (!askButton || !askFormContainer) return;
        askFormContainer.style.display = 'none';
        askFormContainer.classList.toggle('has-text', Boolean(askTextarea?.value.trim()));
        askButton.textContent = '?';
    }

    function beginFreshPostsLoad() {
        window.clearTimeout(submissionsCacheReleaseTimer);
        submissionsCacheReleaseTimer = 0;
        postsMediaPreparationController?.abort();
        postsMediaPreparationController = new AbortController();
        submissionsRevision += 1;
        abortSubmissionLoads();
        submissionsLoadPromise = null;
        return {
            generation: ++postsOpenGeneration,
            signal: postsMediaPreparationController.signal
        };
    }

    function discardPostsRetainedResourcesForFreshLoad() {
        disposePostsMediaStaging();
        Object.values(submissionFeeds).forEach(resetSubmissionFeed);
        clearRenderedSubmissionsCache?.({ preserveLoader: true });
    }

    function closePostsPanel() {
        // This closer is shared by :3 itself, Socials, Wishlist, and the note.
        // `postsPopup` is only a local alias inside initPostsSystem(), so using
        // it here throws before any close state can be cleared. Keep the shared
        // routine anchored to the module-level panel reference instead.
        const wasOpen = Boolean(postsPanel?.classList.contains('active'));
        if (!wasOpen) return;

        // Stop stale requests immediately, but retain the successfully
        // displayed DOM and image/GIF/iframe sources through the visual exit.
        // Only videos need an immediate pause; the guarded release below owns
        // the destructive cleanup one second after the destination took over.
        closeActiveReactionPicker?.();
        const closingGeneration = ++postsOpenGeneration;
        submissionsRevision += 1;
        abortSubmissionLoads();
        submissionsLoadPromise = null;
        postsMediaPreparationController?.abort();
        postsMediaPreparationController = null;
        pausePostsMedia();
        setPostsPanelLayoutOpen(false);
        // Match the wishlist's own close behavior exactly: snap the icons back
        // instantly (resetIconsCollapse), not the eased scroll-tracking path
        // (setIconsScrollProgress), and reset the scrolled content itself so
        // reopening doesn't show a scrolled-down list underneath icons that
        // have already reset to their expanded state.
        resetIconsCollapse();
        const postsScroller = isCommunityHubOpen() ? communityScrollBody : postsContentEl;
        if (postsScroller) {
            postsScroller.scrollTop = 0;
            updateScrollEdgeState(
                postsScroller,
                isCommunityHubOpen() ? communityHub : postsPanel
            );
        }
        if (!postsPanel) return;
        postsPanel.classList.remove('active');
        window.clearTimeout(submissionsCacheReleaseTimer);
        submissionsCacheReleaseTimer = window.setTimeout(() => {
            submissionsCacheReleaseTimer = 0;
            if (postsPanel?.classList.contains('active')
                || postsOpenGeneration !== closingGeneration) return;
            abortSubmissionLoads();
            submissionsLoadPromise = null;
            releasePostsMediaSources(postsPanel);
            disposePostsMediaStaging();
            Object.values(submissionFeeds).forEach(resetSubmissionFeed);
            clearRenderedSubmissionsCache?.();
        }, PUBLIC_SUBMISSIONS_EXIT_DURATION_MS + PUBLIC_SUBMISSIONS_RELEASE_DELAY_MS);
    }
    // The wishlist widget is a separate script and can replace :3 directly.
    // Give it the real closer so that path also aborts fetches and pauses
    // GIF/video/iframe media instead of merely hiding the panel visually.
    window.dollClosePostsPanel = closePostsPanel;

    function scheduleLinksHomeRestore() {
        window.requestAnimationFrame(() => {
            const entryGate = document.getElementById('popup');
            const entryGateVisible = entryGate
                && window.getComputedStyle(entryGate).display !== 'none';
            if (entryGateVisible
                || siteLinkSettings.maintenance_enabled === true
                || document.body.classList.contains('has-social-panel-open')
                || document.body.classList.contains('has-wishlist-panel-open')
                || document.body.classList.contains('has-posts-panel-open')
                || isCommunityHubOpen()) return;
            window.dollOpenLinksHome?.({ playSound: false });
        });
    }

    function showNoteImage() {
        closeDrawingWidget();
        closeQuestionForm();
        closePostsPanel();
        closeActionMenu();
        setCommunityHubOpen(false);
        notePeelTarget?.classList.remove('dwl-note-locking');
        notePeelTarget?.classList.remove('hidden');
        noteImage?.classList.remove('hidden');
        scheduleLinksHomeRestore();
    }

    function hideNoteImage() {
        notePeelTarget?.classList.add('hidden');
        noteImage?.classList.add('hidden');
    }

    function closeActionPanels() {
        closeDrawingWidget();
        closeQuestionForm();
        closePostsPanel();
        setCommunityHubOpen(false);
        notePeelTarget?.classList.remove('dwl-note-locking');
        notePeelTarget?.classList.remove('hidden');
        noteImage?.classList.remove('hidden');
        scheduleLinksHomeRestore();
    }

    if (toggleButton && noteImage && drawingWidget) {
        toggleButton.addEventListener('click', function(e) {
            e.preventDefault();
            e.stopPropagation();
            if (siteLinkSettings.drawings_enabled === false) {
                showSubmitPopup("Doodles are paused for a bit.");
                return;
            }
            playUiSound('tap');
            if (isCommunityHubOpen()) {
                // The tabs work as a switch: tapping the open one turns it off.
                const doodleOpen = communityHub?.dataset.composerMode === 'doodle';
                setCommunityComposerMode(doodleOpen ? 'closed' : 'doodle');
                if (!doodleOpen) revealCommunityComposerSpace();
                return;
            }
            const open = drawingWidget.classList.contains('active');
            if (open) {
                showNoteImage();
            } else {
                closeQuestionForm();
                closePostsPanel();
                if (typeof window.closeThroneMockup === 'function') window.closeThroneMockup();
                hideNoteImage();
                drawingWidget.classList.add('active');
                toggleButton.classList.add('drawing-open');
                toggleButton.textContent = '✖';
            }
        });
    }

    // ===== CONTACT FORM REMOVED - Now using Ko-fi widget only =====
    // All contact form code has been removed - using Ko-fi widget instead

    // ===== SOCIALS AND SUPPORT MENUS =====
    const socialsButton = document.getElementById('socials-button');
    const SOCIAL_CARD_POP_ACTION_DELAY = 300;
    const SOCIAL_CARD_POP_RESET_DELAY = 1080;
    let socialCardPopPending = false;
    let socialCardPopGeneration = 0;
    let socialCardPopActionTimer = 0;
    let socialCardPopResetTimer = 0;

    const socialLinksPanel = document.getElementById('social-links-panel');
    const socialLinksShell = socialLinksPanel?.closest('.social-links-shell');
    const socialLinksLoading = document.getElementById('social-links-loading');
    const snapchatOption = document.getElementById('snapchat-option');
    const instagramOption = document.getElementById('instagram-option');
    const telegramOption = document.getElementById('telegram-option');
    const emailOption = document.getElementById('email-option');
    const xOption = document.getElementById('x-option');
    const tiktokOption = document.getElementById('tiktok-option');
    const twitchOption = document.getElementById('twitch-option');
    const discordOption = document.getElementById('discord-option');
    function createOnlyFansOption() {
        if (!socialLinksPanel) return null;
        const option = document.createElement('a');
        option.id = 'onlyfans-option';
        option.className = 'social-link-card site-link-hidden';
        option.target = '_blank';
        option.rel = 'noopener noreferrer';
        option.tabIndex = -1;
        option.setAttribute('aria-label', 'Open OnlyFans');
        option.setAttribute('aria-hidden', 'true');
        option.innerHTML = `
            <span class="social-link-icon" aria-hidden="true">
                <img src="social-icons/onlyfans.png" alt="" width="192" height="192" loading="lazy" decoding="async">
            </span>
            <span class="social-link-copy">
                <strong>onlyfans</strong>
                <small hidden></small>
            </span>
            <span class="social-link-arrow" aria-hidden="true">
                <svg viewBox="0 0 16 16" focusable="false">
                    <path d="M4 12 12 4M7 4h5v5"></path>
                </svg>
            </span>`;
        const tip = document.getElementById('social-links-tip');
        const tipNode = tip?.closest('.social-link-card-frame') || tip;
        socialLinksPanel.insertBefore(option, tipNode || null);
        return option;
    }
    const onlyfansOption = document.getElementById('onlyfans-option') || createOnlyFansOption();
    const spotifyOption = document.getElementById('spotify-option');
    const throneLinkOption = document.getElementById('throne-option');
    const supportMenuButton = document.getElementById('support-menu-button');
    const actionMenuButton = document.getElementById('action-menu-button');
    const actionOptions = actionMenuButton?.querySelector('.action-options');
    const publicAskButton = document.getElementById('ask-button');
    const donateOption = document.getElementById('donate-option');
    const solanaOption = document.getElementById('solana-option');
    const socialLinksTip = document.getElementById('social-links-tip');
    const siteBrandButton = document.getElementById('site-brand-button');
    const footerBubbleField = document.getElementById('footer-bubble-field');
    const homepageNoteText = document.getElementById('homepage-note-text');
    const homepageNoteEditor = document.getElementById('homepage-note-editor');
    const homepageNoteTarget = document.getElementById('note-peel-target');
    const homepageNoteAdminControls = document.getElementById('homepage-note-admin-controls');
    // Keep the original placeholder even while the note is in its lift layer.
    const homepageNoteStage = homepageNoteTarget?.closest('.links-note-stage');
    const homepageNoteSize = document.getElementById('homepage-note-size');
    const homepageNoteSave = document.getElementById('homepage-note-save');
    const HOMEPAGE_NOTE_ADMIN_UID = '1b12f04e-c1a9-42c5-bd3a-04b6186245c3';
    let homepageNoteCanEdit = false;
    let homepageNoteLastValidText = '';
    let homepageNoteSaveQueue = Promise.resolve();
    let homepageNoteSaveRevision = 0;
    let homepageNoteSizeSaveTimer = null;
    let homepageNoteSizeRollback = null;
    let homepageNoteFitFrame = null;
    let homepageNoteLastSaveError = null;
    let homepageNoteSaveLabelTimer = null;
    let homepageNoteExplicitSavePending = false;
    let homepageNoteAdminAccessRevision = 0;
    let homepageNoteSuppressOpen = false;
    let homepageNoteSuppressOpenTimer = null;
    const maintenanceOverlay = document.getElementById('site-maintenance-overlay');
    const maintenanceKicker = document.getElementById('site-maintenance-kicker');
    const maintenanceTitle = document.getElementById('site-maintenance-title');
    const maintenanceMessage = document.getElementById('site-maintenance-message');
    const maintenanceEta = document.getElementById('site-maintenance-eta');
    const FIRST_VISIT_TOUR_KEY = 'doll_first_visit_tour_seen_v1';
    const FIRST_VISIT_TOUR_FORCE = new URLSearchParams(window.location.search).get('previewTour') === '1';
    let kofiWidgetInitialized = false;
    let activeKofiWidgetHandle = '';
    const activeSocialLinksTipBursts = [];
    const SOCIAL_LINKS_TIP_MAX_BURSTS = 7;

    function removeSocialLinksTipBurst(burst) {
        const index = activeSocialLinksTipBursts.indexOf(burst);
        if (index >= 0) activeSocialLinksTipBursts.splice(index, 1);
        burst.remove();
    }

    function spawnSocialLinksTipBurst(event) {
        if (!socialLinksTip) return;
        const rect = socialLinksTip.getBoundingClientRect();
        const hasPointerPosition = Number.isFinite(event?.clientX)
            && Number.isFinite(event?.clientY)
            && (event.clientX !== 0 || event.clientY !== 0);
        const localX = hasPointerPosition ? event.clientX - rect.left : rect.width / 2;
        const localY = hasPointerPosition ? event.clientY - rect.top : rect.height / 2;
        const burst = document.createElement('span');
        burst.className = 'social-links-tip-burst';
        burst.setAttribute('aria-hidden', 'true');
        burst.style.setProperty('--tip-burst-x', `${Math.max(14, Math.min(rect.width - 14, localX))}px`);
        burst.style.setProperty('--tip-burst-y', `${Math.max(12, Math.min(rect.height - 12, localY))}px`);

        for (let index = 0; index < 10; index += 1) {
            const angle = (Math.PI * 2 * index / 10) + (Math.random() - 0.5) * 0.34;
            const distance = 19 + Math.random() * 22;
            const particle = document.createElement('span');
            const isHeart = index % 3 === 0;
            particle.className = `social-links-tip-particle${isHeart ? '' : ' is-dot'}`;
            particle.textContent = isHeart ? '♡' : '•';
            particle.style.setProperty('--tip-particle-x', `${(Math.cos(angle) * distance).toFixed(2)}px`);
            particle.style.setProperty('--tip-particle-y', `${(Math.sin(angle) * distance * 0.72 - 3).toFixed(2)}px`);
            particle.style.setProperty('--tip-particle-spin', `${Math.round((Math.random() - 0.5) * 110)}deg`);
            particle.style.setProperty('--tip-particle-size', `${isHeart ? 10 + Math.random() * 4 : 8 + Math.random() * 3}px`);
            particle.style.setProperty('--tip-particle-delay', `${(index % 4) * 0.012}s`);
            burst.appendChild(particle);
        }

        while (activeSocialLinksTipBursts.length >= SOCIAL_LINKS_TIP_MAX_BURSTS) {
            removeSocialLinksTipBurst(activeSocialLinksTipBursts[0]);
        }
        activeSocialLinksTipBursts.push(burst);
        socialLinksTip.appendChild(burst);
        window.setTimeout(() => removeSocialLinksTipBurst(burst), 760);
    }

    socialLinksTip?.addEventListener('click', spawnSocialLinksTipBurst);

    const socialCardDefinitions = [
        { key: 'snapchat', option: snapchatOption, label: 'Snapchat' },
        { key: 'instagram', option: instagramOption, label: 'Instagram', withAt: true },
        { key: 'kofi', option: donateOption, label: 'Ko-fi' },
        { key: 'solana', option: solanaOption, label: 'Solana' },
        { key: 'telegram', option: telegramOption, label: 'Telegram' },
        { key: 'email', option: emailOption, label: 'Email' },
        { key: 'x', option: xOption, label: 'X', withAt: true },
        { key: 'tiktok', option: tiktokOption, label: 'TikTok', withAt: true },
        { key: 'twitch', option: twitchOption, label: 'Twitch', withAt: true },
        { key: 'discord', option: discordOption, label: 'Discord', withAt: true },
        { key: 'onlyfans', option: onlyfansOption, label: 'OnlyFans', withAt: true },
        { key: 'spotify', option: spotifyOption, label: 'Spotify' },
        { key: 'throne_link', option: throneLinkOption, label: 'Throne', withAt: true }
    ];
    let socialPreviewObserver = null;
    let socialPreviewReleaseTimer = 0;
    let socialOpenGeneration = 0;
    let socialRevealTimer = 0;
    let socialPreviewPreparationCount = 0;
    let socialOpenDeadline = 0;
    const SOCIAL_PREVIEW_ROOT_MARGIN = 120;
    const SOCIAL_PREVIEW_RELEASE_DELAY_MS = 30000;
    const SOCIAL_PREVIEW_CACHE_LIMIT = 6;
    // After startup's budget, the Links loader gives media one final bounded
    // chance. A miss reveals the complete group without any video layers.
    const SOCIAL_PREVIEW_OPEN_WAIT_MS = 8000;
    const SOCIAL_PREVIEW_MIN_LOADER_MS = 900;
    const initialSocialPreviewCards = new Set();
    const socialPreviewRecency = new Map();

    function getSocialCardVideoEntries() {
        return socialCardDefinitions.filter(({ key }) => key !== 'solana')
            .map(({ key, option }) => [key, option]);
    }

    function getSocialCardVideoKey(card) {
        return socialCardDefinitions.find(({ option }) => option === card)?.key || '';
    }

    function applySocialCardOrder() {
        if (!socialLinksPanel) return;
        const byKey = new Map(socialCardDefinitions.map(({ key, option }) => [key, option]));
        normalizeSocialCardOrder(siteLinkSettings.social_card_order).forEach(key => {
            const option = byKey.get(key);
            const cardNode = option?.closest('.social-link-card-frame') || option;
            if (cardNode) socialLinksPanel.append(cardNode);
        });
        const tip = document.getElementById('social-links-tip');
        const tipNode = tip?.closest('.social-link-card-frame') || tip;
        if (tipNode) socialLinksPanel.append(tipNode);
        const noteStage = socialLinksPanel.querySelector('.links-note-stage');
        if (noteStage) socialLinksPanel.append(noteStage);
    }

    function isGifSocialCardMedia(url) {
        return /\.gif(?:$|[?#])/i.test(String(url || ''));
    }

    function getSocialCardVideoUrl(key) {
        if (key === 'solana') return '';
        if (SOCIAL_CARD_VIDEO_SOURCE_MODE === 'github') {
            return String(LOCAL_SOCIAL_CARD_VIDEOS[key] || '').trim();
        }
        return String(siteLinkSettings[`${key}_card_video_url`] || '').trim();
    }

    function removeSocialCardVideo(card) {
        if (!card) return;
        initialSocialPreviewCards.delete(card);
        socialPreviewRecency.delete(card);
        delete card.dataset.socialPreviewNear;
        delete card.dataset.socialPreviewDeferred;
        delete card.dataset.socialPreviewFallback;
        const preview = card.querySelector('.social-link-preview');
        if (preview) {
            if (preview instanceof HTMLVideoElement) {
                preview.pause();
                preview.removeAttribute('src');
                preview.load();
                invalidateSocialPreviewSourceLoad(preview);
                revokeSocialPreviewBlobUrl(preview);
            } else {
                preview.removeAttribute('src');
            }
            preview.remove();
        }
        card.querySelector('.social-link-poster')?.remove();
        card.classList.remove('has-social-preview');
    }

    function touchSocialCardPreview(card) {
        if (card) socialPreviewRecency.set(card, performance.now());
    }

    function trimSocialCardPreviewCache() {
        if (socialPreviewPreparationCount || panelScrolling || document.hidden) return;
        const loadedCards = getVisibleSocialOptions().filter(card => (
            card.querySelector('.social-link-preview[src]')
        ));
        const protectedCards = new Set();
        loadedCards.forEach(card => {
            if (isSocialCardVisibleInPanel(card)) protectedCards.add(card);
        });
        initialSocialPreviewCards.forEach(card => {
            if (protectedCards.size < SOCIAL_PREVIEW_CACHE_LIMIT) protectedCards.add(card);
        });
        const cacheLimit = Math.max(SOCIAL_PREVIEW_CACHE_LIMIT, protectedCards.size);
        if (loadedCards.length <= cacheLimit) return;

        loadedCards
            .filter(card => !protectedCards.has(card))
            .sort((a, b) => (socialPreviewRecency.get(a) || 0) - (socialPreviewRecency.get(b) || 0))
            .slice(0, loadedCards.length - cacheLimit)
            .forEach(card => pauseSocialCardPreview(card));
    }

    function pauseSocialCardPreview(card, { releaseSource = true } = {}) {
        const preview = card?.querySelector('.social-link-preview');
        if (preview instanceof HTMLVideoElement) {
            preview.pause();
            if (!releaseSource) return;
            if (preview.getAttribute('src')) {
                card.classList.remove('has-social-preview');
                preview.removeAttribute('src');
                preview.load();
                invalidateSocialPreviewSourceLoad(preview);
                revokeSocialPreviewBlobUrl(preview);
                preview.remove();
                socialPreviewRecency.delete(card);
            }
            return;
        }
        // GIFs cannot be paused, but keep the small cached opening set during a
        // quick close/reopen. The existing delayed release still removes them
        // after 30 seconds, avoiding the much more noticeable base-card flash
        // on every ordinary reopen.
        if (!releaseSource) return;
        if (!(preview instanceof HTMLImageElement) || !preview.getAttribute('src')) return;
        card.classList.remove('has-social-preview');
        preview.removeAttribute('src');
        preview.remove();
        socialPreviewRecency.delete(card);
    }

    function syncSocialCardVideo(key, card, loadMedia = false) {
        if (!card || panelScrolling || document.hidden) return;
        const url = getSocialCardVideoUrl(key);
        if (!url || !isPublicLinkEnabled(key)) {
            removeSocialCardVideo(card);
            return;
        }
        if (SOCIAL_CARD_VIDEO_SOURCE_MODE === 'github') ensureSocialCardPoster(key, card);

        const useGif = isGifSocialCardMedia(url);
        let preview = card.querySelector('.social-link-preview');
        const hasWrongPreviewType = preview && (useGif
            ? !(preview instanceof HTMLImageElement)
            : !(preview instanceof HTMLVideoElement));
        if (hasWrongPreviewType) {
            removeSocialCardVideo(card);
            if (SOCIAL_CARD_VIDEO_SOURCE_MODE === 'github') ensureSocialCardPoster(key, card);
            preview = null;
        }

        if (preview && (preview.dataset.configuredSource || preview.dataset.source) !== url) {
            removeSocialCardVideo(card);
            if (SOCIAL_CARD_VIDEO_SOURCE_MODE === 'github') ensureSocialCardPoster(key, card);
            preview = null;
        }

        // A preview element is created only when its surface requests media.
        // GitHub mode requests the complete fixed set on the first Socials
        // press; Supabase mode can still restrict work to nearby cards.
        if (!preview && !loadMedia) {
            card.classList.remove('has-social-preview');
            return;
        }

        if (!preview) {
            preview = document.createElement(useGif ? 'img' : 'video');
            preview.className = 'social-link-preview';
            preview.setAttribute('aria-hidden', 'true');
            preview.tabIndex = -1;
            if (preview instanceof HTMLVideoElement) {
                preview.muted = true;
                preview.defaultMuted = true;
                preview.loop = true;
                preview.playsInline = true;
                preview.preload = SOCIAL_CARD_VIDEO_SOURCE_MODE === 'github' ? 'auto' : 'metadata';
                preview.setAttribute('muted', '');
                preview.setAttribute('playsinline', '');
                preview.setAttribute('webkit-playsinline', '');
            } else {
                preview.alt = '';
                preview.decoding = 'async';
            }
            preview.addEventListener(useGif ? 'load' : 'loadeddata', () => {
                const revealReadyPreview = async () => {
                    const expected = String(preview.dataset.source || '');
                    const current = String(preview.currentSrc || '');
                    let expectedAbsolute = expected;
                    try { expectedAbsolute = new URL(expected, window.location.href).href; } catch (error) {}
                    const ready = preview instanceof HTMLVideoElement
                        ? await waitForRenderedSocialVideoFrame(preview, {
                            timeoutMs: SOCIAL_PREVIEW_OPEN_WAIT_MS,
                            pauseAfterFrame: false,
                        })
                        : preview.naturalWidth > 0;
                    if (!preview.isConnected || preview.parentElement !== card
                        || !ready || !expected || preview.getAttribute('src') !== expected
                        || (current && current !== expectedAbsolute)) return;
                    delete preview.dataset.socialPreviewFailed;
                    delete preview.dataset.socialRetryUsed;
                    recordSocialPreviewReliability(key, 'ready');
                    if (card.dataset.socialPreviewDeferred !== 'true') {
                        card.classList.add('has-social-preview');
                    }
                    touchSocialCardPreview(card);
                    trimSocialCardPreviewCache();
                    // Readiness can arrive after a gesture or a playback
                    // request. The same activity/visibility gate owns retries.
                    if (preview instanceof HTMLVideoElement) playSocialPreview(preview);
                };
                void revealReadyPreview();
            });
            preview.addEventListener('error', () => {
                if (!preview.isConnected || preview.parentElement !== card) return;
                if (preview.getAttribute('src') !== preview.dataset.source) return;
                if (preview instanceof HTMLVideoElement) delete preview.dataset.socialFrameReady;
                if (SOCIAL_CARD_VIDEO_SOURCE_MODE === 'github'
                    && retryMountedSocialVideo(key, preview, url, 'media-error')) return;
                preview.dataset.socialPreviewFailed = 'true';
                card.classList.remove('has-social-preview');
                recordSocialPreviewReliability(key, 'fallback', 'media-error-after-retry');
            });
            card.prepend(preview);
        }

        preview.dataset.configuredSource = url;
        if (!preview.dataset.source) preview.dataset.source = url;

        if (!loadMedia || card.dataset.socialPreviewFallback === 'true') return;

        const sourceFailed = preview.dataset.socialPreviewFailed === 'true';
        const sourceAssignmentPending = preview instanceof HTMLVideoElement
            && preview.dataset.configuredSource === url
            && socialPreviewSourceLoads.has(preview);
        const alreadyHasCurrentSource = preview.dataset.configuredSource === url
            && (Boolean(preview.getAttribute('src')) || sourceAssignmentPending);
        if (!alreadyHasCurrentSource || sourceFailed) {
            // Safari can leave a media element permanently poisoned after one
            // interrupted/decode error. Reset that element before assigning
            // the same URL so a later open is a real retry, not another play()
            // call against the old failed resource state.
            if (sourceFailed) {
                if (preview instanceof HTMLVideoElement) preview.pause();
                if (preview instanceof HTMLVideoElement) delete preview.dataset.socialFrameReady;
                preview.removeAttribute('src');
                if (preview instanceof HTMLVideoElement) preview.load();
                if (preview instanceof HTMLVideoElement) {
                    invalidateSocialPreviewSourceLoad(preview);
                    revokeSocialPreviewBlobUrl(preview);
                }
            }
            delete preview.dataset.socialPreviewFailed;
            if (preview instanceof HTMLVideoElement) delete preview.dataset.socialFrameReady;
            const requestedSource = sourceFailed && SOCIAL_CARD_VIDEO_SOURCE_MODE === 'github'
                ? buildSocialPreviewRetryUrl(url)
                : url;
            if (sourceFailed) preview.dataset.socialRetryUsed = 'true';
            delete preview.dataset.socialPausedSrc;
            if (preview instanceof HTMLVideoElement) {
                assignSocialPreviewVideoSource(key, preview, url, requestedSource);
            } else {
                preview.dataset.source = requestedSource;
                preview.src = requestedSource;
            }
        }
        touchSocialCardPreview(card);
        if (alreadyHasCurrentSource
            && isSocialPreviewReady(preview)
            && card.dataset.socialPreviewDeferred !== 'true') {
            card.classList.add('has-social-preview');
        }
        // The load/loadeddata handler trims once when a newly assigned source
        // is ready. Re-scanning card rectangles for an unchanged source on
        // every scroll callback was unnecessary main-thread work.
        if (!alreadyHasCurrentSource || sourceFailed) trimSocialCardPreviewCache();

        if (preview instanceof HTMLVideoElement && socialsButton?.classList.contains('open') && !document.hidden) {
            playSocialPreview(preview);
        }
    }

    function syncSocialCardVideos(loadMedia = false) {
        getSocialCardVideoEntries().forEach(([key, card]) => {
            const shouldLoad = loadMedia && (
                SOCIAL_CARD_VIDEO_SOURCE_MODE === 'github'
                ||
                typeof window.IntersectionObserver !== 'function'
                || card?.dataset.socialPreviewNear === 'true'
            );
            syncSocialCardVideo(key, card, shouldLoad);
        });
    }

    function isSocialCardNearPanel(card) {
        if (!socialLinksPanel || !card?.isConnected) return false;
        const panelRect = socialLinksPanel.getBoundingClientRect();
        const cardRect = card.getBoundingClientRect();
        return cardRect.bottom >= panelRect.top - SOCIAL_PREVIEW_ROOT_MARGIN
            && cardRect.top <= panelRect.bottom + SOCIAL_PREVIEW_ROOT_MARGIN;
    }

    function isSocialCardVisibleInPanel(card) {
        if (!socialLinksPanel || !card?.isConnected) return false;
        const panelRect = socialLinksPanel.getBoundingClientRect();
        const cardRect = card.getBoundingClientRect();
        return cardRect.bottom > panelRect.top && cardRect.top < panelRect.bottom;
    }

    function isSocialPreviewReady(preview) {
        return preview instanceof HTMLVideoElement
            ? hasRenderedSocialVideoFrame(preview)
            : preview instanceof HTMLImageElement && preview.complete && preview.naturalWidth > 0;
    }

    function playSocialPreview(preview) {
        if (panelScrolling
            || !(preview instanceof HTMLVideoElement)
            || document.hidden
            || preview.parentElement?.dataset.socialPreviewFallback === 'true'
            || !socialsButton?.classList.contains('open')
            || !preview.isConnected
            || !isSocialCardVisibleInPanel(preview.parentElement)
            || !preview.getAttribute('src')
            || !preview.paused
            || preview.dataset.socialPlayPending === 'true') return;

        preview.dataset.socialPlayPending = 'true';
        let playAttempt;
        try {
            playAttempt = preview.play();
        } catch (error) {
            delete preview.dataset.socialPlayPending;
            return;
        }
        let shouldRetryWhenReady = false;
        Promise.resolve(playAttempt)
            .then(() => {
                delete preview.dataset.socialPlayRetryUsed;
                if (panelScrolling || document.hidden || !preview.isConnected
                    || !socialsButton?.classList.contains('open')
                    || !isSocialCardVisibleInPanel(preview.parentElement)) preview.pause();
            })
            .catch(() => {
                shouldRetryWhenReady = preview.dataset.socialPlayRetryUsed !== 'true';
            })
            .finally(() => {
                delete preview.dataset.socialPlayPending;
                if (!shouldRetryWhenReady
                    || panelScrolling
                    || document.hidden
                    || !socialsButton?.classList.contains('open')) return;
                preview.dataset.socialPlayRetryUsed = 'true';
                const retry = () => playSocialPreview(preview);
                if (preview.readyState >= 3) {
                    window.requestAnimationFrame(retry);
                } else {
                    preview.addEventListener('canplay', retry, { once: true });
                }
            });
    }

    async function waitForSocialPreviewReady(preview, timeoutMs) {
        if (preview instanceof HTMLVideoElement) {
            const startedAt = performance.now();
            const sourceLoad = socialPreviewSourceLoads.get(preview);
            if (sourceLoad) {
                let timer = 0;
                await Promise.race([
                    Promise.resolve(sourceLoad).catch(() => false),
                    new Promise(resolve => {
                        timer = window.setTimeout(() => resolve(false), timeoutMs);
                    }),
                ]);
                window.clearTimeout(timer);
            }
            const remainingMs = Math.max(0, timeoutMs - (performance.now() - startedAt));
            return waitForRenderedSocialVideoFrame(preview, {
                timeoutMs: remainingMs,
                pauseAfterFrame: false,
            });
        }
        if (isSocialPreviewReady(preview)) return Promise.resolve(true);
        return new Promise(resolve => {
            const readyEvent = 'load';
            let settled = false;
            let timer = 0;
            const finish = ready => {
                if (settled) return;
                settled = true;
                window.clearTimeout(timer);
                preview.removeEventListener(readyEvent, onReady);
                preview.removeEventListener('error', onError);
                resolve(ready);
            };
            const onReady = () => finish(isSocialPreviewReady(preview));
            const onError = () => finish(false);
            preview.addEventListener(readyEvent, onReady);
            preview.addEventListener('error', onError);
            timer = window.setTimeout(() => finish(isSocialPreviewReady(preview)), timeoutMs);
            if (isSocialPreviewReady(preview)) finish(true);
        });
    }

    function socialAssetSignature() {
        return JSON.stringify(getVisibleSocialOptions().map(card => {
            const key = getSocialCardVideoKey(card);
            return [key, getSocialCardVideoUrl(key)];
        }));
    }

    function waitForSocialImage(image, timeoutMs) {
        image.loading = 'eager';
        return new Promise(resolve => {
            let settled = false;
            let timer = 0;
            const finish = ready => {
                if (settled) return;
                settled = true;
                window.clearTimeout(timer);
                image.removeEventListener('load', loaded);
                image.removeEventListener('error', failed);
                resolve(ready);
            };
            const loaded = () => {
                Promise.resolve(typeof image.decode === 'function' ? image.decode() : undefined)
                    .then(() => finish(image.naturalWidth > 0), () => finish(false));
            };
            const failed = () => finish(false);
            timer = window.setTimeout(() => finish(false), timeoutMs);
            if (image.complete) {
                if (image.naturalWidth) loaded();
                else failed();
                return;
            }
            image.addEventListener('load', loaded, { once: true });
            image.addEventListener('error', failed, { once: true });
        });
    }

    async function prepareSocialAssets({ isCurrent, deadline, finalAttempt = false, minimumLoaderMs = 0 }) {
        socialPreviewPreparationCount += 1;
        try {
            while (isCurrent()) {
                const signature = socialAssetSignature();
                const cards = getVisibleSocialOptions();
                cards.forEach(card => {
                    delete card.dataset.socialPreviewFallback;
                    card.dataset.socialPreviewDeferred = 'true';
                    card.classList.remove('has-social-preview');
                    syncSocialCardVideo(getSocialCardVideoKey(card), card, true);
                });
                const candidates = cards.map(card => ({
                    card, preview: card.querySelector('.social-link-preview'),
                })).filter(({ preview }) => preview);
                const images = [...new Set(cards.flatMap(card => [
                    ...card.querySelectorAll('img:not(.social-link-preview):not(.social-link-poster)'),
                    ...(card.closest('.social-link-card-frame')?.querySelectorAll('.social-link-mascot') || []),
                ]))];
                const allReady = () => candidates.every(({ card, preview }) => (
                    preview.isConnected && preview.parentElement === card && isSocialPreviewReady(preview)
                )) && images.every(image => image.complete && image.naturalWidth > 0);
                const alreadyReady = allReady();
                const remainingMs = Math.max(0, deadline - performance.now());
                candidates.forEach(({ card, preview }) => {
                    if (panelScrolling || document.hidden
                        || !(preview instanceof HTMLVideoElement) || isSocialPreviewReady(preview)) return;
                    try {
                        Promise.resolve(preview.play()).then(() => {
                            if (panelScrolling || document.hidden
                                || !socialsButton?.classList.contains('open')
                                || !isSocialCardVisibleInPanel(card)
                                || card.dataset.socialPreviewFallback === 'true') preview.pause();
                        }).catch(() => {});
                    } catch (error) {}
                });
                let stopWatchingChanges = () => {};
                const results = await Promise.race([
                    Promise.all([
                        ...candidates.map(({ preview }) => waitForSocialPreviewReady(preview, remainingMs)),
                        ...images.map(image => waitForSocialImage(image, remainingMs)),
                        ...(alreadyReady || !minimumLoaderMs ? [] : [wait(Math.min(minimumLoaderMs, remainingMs)).then(() => true)]),
                    ]),
                    new Promise(resolve => {
                        const changed = () => {
                            if (!isCurrent() || signature !== socialAssetSignature()) resolve(null);
                        };
                        document.addEventListener('doll-social-assets-change', changed);
                        stopWatchingChanges = () => document.removeEventListener('doll-social-assets-change', changed);
                    }),
                ]);
                stopWatchingChanges();
                if (!isCurrent()) return false;
                if (!results || signature !== socialAssetSignature()) continue;
                const complete = results.every(Boolean) && allReady();
                cards.forEach(card => {
                    const preview = card.querySelector('.social-link-preview');
                    if (complete) delete card.dataset.socialPreviewDeferred;
                    card.classList.toggle('has-social-preview', Boolean(complete && preview));
                    if (finalAttempt && !complete) {
                        // Freeze this opening in its static state. Late media,
                        // scroll callbacks and settings refreshes cannot reveal
                        // a partial video set; a later open gets a fresh chance.
                        card.dataset.socialPreviewFallback = 'true';
                        card.dataset.socialPreviewDeferred = 'true';
                        pauseSocialCardPreview(card, { releaseSource: false });
                    }
                });
                return true;
            }
            return false;
        } finally {
            socialPreviewPreparationCount -= 1;
        }
    }

    async function prepareInitialSocialPreviews() {
        if (siteLinkSettings.maintenance_enabled === true) return;
        await Promise.race([
            prepareSocialAssets({
                isCurrent: () => loadingScreen?.style.display !== 'none' && siteLinkSettings.maintenance_enabled !== true,
                deadline: mainLoadingPreparationDeadline,
            }),
            wait(startupTimeRemaining()),
        ]);
    }

    function prepareOpeningSocialPreviews(openGeneration) {
        return prepareSocialAssets({
            isCurrent: () => openGeneration === socialOpenGeneration && socialsButton?.classList.contains('open'),
            deadline: socialOpenDeadline,
            finalAttempt: true,
            minimumLoaderMs: SOCIAL_PREVIEW_MIN_LOADER_MS,
        });
    }

    function revealSocialPanelAfterPreviews(openGeneration) {
        void prepareOpeningSocialPreviews(openGeneration).then(prepared => {
            if (!prepared) return;
            window.requestAnimationFrame(() => {
                if (openGeneration !== socialOpenGeneration
                    || !socialsButton?.classList.contains('open')) return;
                // Freeze the finished video/poster/tint layers while the
                // viewport fades in once. Independent layer transitions here
                // would expose an untinted frame or partial preview set.
                socialLinksShell?.classList.add('is-revealing');
                socialLinksShell?.classList.remove('is-loading');
                window.clearTimeout(socialRevealTimer);
                socialRevealTimer = window.setTimeout(() => {
                    socialRevealTimer = 0;
                    if (openGeneration === socialOpenGeneration) {
                        socialLinksShell?.classList.remove('is-revealing');
                    }
                }, 250);
                if (socialLinksLoading) socialLinksLoading.setAttribute('aria-hidden', 'true');
                socialLinksPanel?.setAttribute('aria-hidden', 'false');
                getVisibleSocialOptions().forEach(option => {
                    option.setAttribute('tabindex', '0');
                });
            });
        });
    }

    function observeSocialCardPreviews() {
        socialPreviewObserver?.disconnect();
        socialPreviewObserver = null;
        const cards = getVisibleSocialOptions();
        initialSocialPreviewCards.clear();
        cards.forEach(card => delete card.dataset.socialPreviewNear);

        if (!socialLinksPanel || typeof window.IntersectionObserver !== 'function') {
            cards.forEach(card => {
                card.dataset.socialPreviewNear = 'true';
                if (isSocialCardVisibleInPanel(card)) initialSocialPreviewCards.add(card);
            });
            return false;
        }

        socialPreviewObserver = new IntersectionObserver(entries => {
            let cacheNeedsTrim = false;
            entries.forEach(entry => {
                const card = entry.target;
                if (!(card instanceof HTMLElement)) return;
                if (!entry.isIntersecting) {
                    delete card.dataset.socialPreviewNear;
                    // Pause offscreen video work, but keep a small source LRU
                    // (including the opening viewport) so scrolling or a quick
                    // close/reopen never flashes an empty background.
                    pauseSocialCardPreview(card, { releaseSource: false });
                    cacheNeedsTrim = true;
                    return;
                }

                card.dataset.socialPreviewNear = 'true';
                touchSocialCardPreview(card);
                if (!socialsButton?.classList.contains('open') || document.hidden) return;
                const key = getSocialCardVideoKey(card);
                if (key) syncSocialCardVideo(key, card, true);
            });
            if (cacheNeedsTrim) trimSocialCardPreviewCache();
        }, {
            root: socialLinksPanel,
            rootMargin: `${SOCIAL_PREVIEW_ROOT_MARGIN}px 0px`,
            threshold: 0.01
        });

        cards.forEach(card => {
            socialPreviewObserver.observe(card);
            // Hydrate the initially visible cards in the same frame. The
            // observer takes over as soon as the visitor scrolls.
            if (!isSocialCardNearPanel(card)) return;
            card.dataset.socialPreviewNear = 'true';
            if (isSocialCardVisibleInPanel(card)) initialSocialPreviewCards.add(card);
            touchSocialCardPreview(card);
            const key = getSocialCardVideoKey(card);
            if (key) syncSocialCardVideo(key, card, true);
        });
        return true;
    }

    function resumeVisibleSocialPreviews() {
        if (panelScrolling || document.hidden || !socialsButton?.classList.contains('open')) return;
        getSocialCardVideoEntries().forEach(([key, card]) => {
            if (isSocialCardNearPanel(card)) syncSocialCardVideo(key, card, true);
        });
        trimSocialCardPreviewCache();
    }

    function playSocialCardVideos() {
        if (panelScrolling || document.hidden || !socialsButton?.classList.contains('open')) return;
        window.clearTimeout(socialPreviewReleaseTimer);
        socialPreviewReleaseTimer = 0;
        const usingObserver = observeSocialCardPreviews();
        // Same-origin configured files are a small, fixed set. Their first
        // request starts only after Socials is pressed; the observer still
        // decides which decoded videos actively play.
        if (SOCIAL_CARD_VIDEO_SOURCE_MODE === 'github' || !usingObserver) {
            syncSocialCardVideos(true);
        }
        getVisibleSocialOptions().filter(card => (
            !usingObserver || card.dataset.socialPreviewNear === 'true'
        )).forEach(card => {
            playSocialPreview(card.querySelector('video.social-link-preview'));
        });
    }

    function releaseSocialCardPreviewSources() {
        window.clearTimeout(socialPreviewReleaseTimer);
        socialPreviewReleaseTimer = 0;
        getSocialCardVideoEntries().forEach(([, card]) => pauseSocialCardPreview(card));
        initialSocialPreviewCards.clear();
        socialPreviewRecency.clear();
    }

    function pauseSocialCardVideos({ releaseSources = false } = {}) {
        socialPreviewObserver?.disconnect();
        socialPreviewObserver = null;
        getSocialCardVideoEntries().forEach(([, card]) => {
            if (card) delete card.dataset.socialPreviewNear;
            pauseSocialCardPreview(card, { releaseSource: releaseSources });
        });
        window.clearTimeout(socialPreviewReleaseTimer);
        socialPreviewReleaseTimer = 0;
        if (!releaseSources && SOCIAL_CARD_VIDEO_SOURCE_MODE !== 'github') {
            // Preserve the already-painted nearby previews across quick
            // close/reopen cycles. Videos are paused immediately; GIF/video
            // sources are released later if Socials stays closed.
            socialPreviewReleaseTimer = window.setTimeout(() => {
                if (!socialsButton?.classList.contains('open') || document.hidden) {
                    releaseSocialCardPreviewSources();
                }
            }, SOCIAL_PREVIEW_RELEASE_DELAY_MS);
        }
    }

    function getPublicLink(key) {
        if (key === 'solana') return '';
        return siteLinkSettings[`${key}_url`] || DEFAULT_LINK_SETTINGS[`${key}_url`];
    }

    function isPublicLinkEnabled(key) {
        if (key === 'solana') {
            return siteLinkSettings.solana_enabled === true
                && window.DollSolana?.isValidAddress?.(siteLinkSettings.solana_wallet_address) === true;
        }
        return siteLinkSettings[`${key}_enabled`] !== false && (key !== 'email' || /^mailto:[^@\s]+@[^@\s]+\.[^@\s]+$/i.test(getPublicLink(key) || ''));
    }

    function updateSocialCardDisplay(option, key, platformLabel, withAt = false) {
        if (!option) return;
        const handle = key === 'email' ? siteLinkSettings.email_display_name : normalizeSocialUsername(siteLinkSettings[`${key}_username`]);
        const small = option.querySelector('.social-link-copy small');
        if (small) {
            small.textContent = handle ? (withAt ? `@${handle}` : handle) : '';
            small.hidden = !handle;
        }
        option.setAttribute('aria-label', handle
            ? `Open ${platformLabel}: ${handle}`
            : `Open ${platformLabel}`);
    }

    function getVisibleSocialOptions() {
        return Array.from(socialLinksPanel?.querySelectorAll('.social-link-card') || [])
            .filter(option => !option.classList.contains('site-link-hidden'));
    }

    function syncStructuredDataLinks() {
        const structuredData = document.getElementById('site-structured-data');
        if (!structuredData) return;

        try {
            const data = JSON.parse(structuredData.textContent);
            const graph = Array.isArray(data['@graph']) ? data['@graph'] : [];
            const websiteNode = graph.find(node => node['@type'] === 'WebSite');
            const personNodes = graph.filter(node => node['@type'] === 'Person');
            const pageTitle = siteLinkSettings.seo_title || DEFAULT_LINK_SETTINGS.seo_title;
            const pageDescription = siteLinkSettings.seo_description || DEFAULT_LINK_SETTINGS.seo_description;
            const siteTagline = siteLinkSettings.site_tagline || DEFAULT_LINK_SETTINGS.site_tagline;
            const sameAs = [...new Set([...SOCIAL_CARD_KEYS, 'throne']
                .filter(key => key !== 'email' && key !== 'solana' && isPublicLinkEnabled(key))
                .map(getPublicLink)
                .filter(Boolean))];

            if (websiteNode) {
                websiteNode.sameAs = sameAs;
                websiteNode.description = pageDescription;
            }
            personNodes.forEach(node => {
                node.sameAs = sameAs;
                node.description = pageDescription;
            });
            graph
                .filter(node => node['@type'] === 'WebPage' || node['@type'] === 'ProfilePage')
                .forEach(node => {
                    node.name = pageTitle;
                    node.description = pageDescription;
                    if (node['@type'] === 'ProfilePage') node.headline = siteTagline;
                });
            structuredData.textContent = JSON.stringify(data, null, 2);
        } catch (error) {
            // Keep the static structured data if parsing ever fails.
        }
    }

    function fitHomepageNoteElement(element) {
        if (!element || element.hidden || !element.clientWidth || !element.clientHeight) return false;

        const preferredSize = getHomepageNoteFontSize();
        element.style.fontSize = `${preferredSize}px`;
        const fitsPreferredSize = element.scrollHeight <= element.clientHeight + 1
            && element.scrollWidth <= element.clientWidth + 1;
        if (fitsPreferredSize) return true;

        let low = 8.75;
        let high = preferredSize;
        for (let i = 0; i < 8; i += 1) {
            const middle = (low + high) / 2;
            element.style.fontSize = `${middle}px`;
            const fits = element.scrollHeight <= element.clientHeight + 1
                && element.scrollWidth <= element.clientWidth + 1;
            if (fits) low = middle;
            else high = middle;
        }
        element.style.fontSize = `${Math.floor(low * 4) / 4}px`;
        return element.scrollHeight <= element.clientHeight + 1
            && element.scrollWidth <= element.clientWidth + 1;
    }

    function getHomepageNoteDisplayText() {
        // Blank lines at the very start only pushed text down the tall paper;
        // on the short note they would squeeze the text, so they're skipped.
        return String(siteLinkSettings.homepage_note_text || '')
            .replace(/\r\n?/g, '\n')
            .replace(/^(?:[ \t]*\n)+/, '')
            .slice(0, 220);
    }

    function getHomepageNoteFontSize() {
        return Math.min(17, Math.max(9, Number(siteLinkSettings.homepage_note_font_size) || DEFAULT_LINK_SETTINGS.homepage_note_font_size));
    }

    function getHomepageNoteSettingsSnapshot() {
        return {
            homepage_note_text: getHomepageNoteDisplayText(),
            homepage_note_font_size: getHomepageNoteFontSize()
        };
    }

    function syncHomepageNoteSizeControl() {
        if (!homepageNoteSize) return;
        const size = getHomepageNoteFontSize();
        homepageNoteSize.value = String(size);
        homepageNoteSize.setAttribute('aria-valuetext', `${size.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')} pixels`);
    }

    function renderHomepageNoteText() {
        if (!homepageNoteText) return;
        const text = getHomepageNoteDisplayText();
        homepageNoteText.textContent = text;
        homepageNoteText.hidden = !text || homepageNoteTarget?.classList.contains('editing');
        homepageNoteText.style.removeProperty('font-size');
        syncHomepageNoteSizeControl();
        if (homepageNoteFitFrame !== null) cancelAnimationFrame(homepageNoteFitFrame);
        homepageNoteFitFrame = text
            ? requestAnimationFrame(() => {
                homepageNoteFitFrame = null;
                fitHomepageNoteElement(homepageNoteText);
            })
            : null;
    }

    // The note text usually renders while the entry screen still hides it,
    // when it can't be measured, so it's sized again once it has a box.
    if (homepageNoteText && typeof window.ResizeObserver === 'function') {
        new ResizeObserver(() => {
            if (homepageNoteText.textContent) fitHomepageNoteElement(homepageNoteText);
        }).observe(homepageNoteText);
    }

    function getEditorPlainText() {
        if (!homepageNoteEditor) return '';
        return String(homepageNoteEditor.innerText || homepageNoteEditor.textContent || '')
            .replace(/\r\n?/g, '\n')
            .replace(/\u00a0/g, ' ');
    }

    function placeEditorCaretAtEnd() {
        if (!homepageNoteEditor) return;
        const selection = window.getSelection?.();
        if (!selection) return;
        const range = document.createRange();
        range.selectNodeContents(homepageNoteEditor);
        range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
    }

    function closeHomepageNoteEditor() {
        if (!homepageNoteEditor || !homepageNoteTarget) return;
        homepageNoteEditor.hidden = true;
        homepageNoteEditor.textContent = '';
        homepageNoteEditor.style.removeProperty('font-size');
        homepageNoteTarget.classList.remove('editing');
    }

    async function saveHomepageNoteSettings(noteSettings, revision) {
        const initialClient = await siteClientReady;
        const client = window.supabase?.from ? window.supabase : initialClient;
        const { data: userData, error: userError } = await withSubmitDeadline(client.auth.getUser(), 10000);
        if (userError || userData?.user?.id !== HOMEPAGE_NOTE_ADMIN_UID) {
            throw new Error('Your admin session has ended.');
        }

        const { data: currentRow, error: readError } = await withSubmitDeadline(client
            .from('site_settings')
            .select('value')
            .eq('id', 'links')
            .maybeSingle(), 10000);
        if (readError && readError.code !== 'PGRST116') throw readError;

        const storedSettings = currentRow?.value && typeof currentRow.value === 'object'
            ? currentRow.value
            : {};
        const latestSettings = {
            ...storedSettings,
            ...normalizeSiteLinkSettings(storedSettings)
        };
        latestSettings.homepage_note_text = noteSettings.homepage_note_text;
        latestSettings.homepage_note_font_size = noteSettings.homepage_note_font_size;
        const { error: saveError } = await withSubmitDeadline(client
            .from('site_settings')
            .upsert({
                id: 'links',
                value: latestSettings,
                updated_at: new Date().toISOString()
            }), 20000);
        if (saveError) throw saveError;

        if (revision === homepageNoteSaveRevision) {
            siteLinkSettings = latestSettings;
            cacheSiteLinkSettings(latestSettings);
            renderHomepageNoteText();
        }
    }

    function queueHomepageNoteSave(previousSettings) {
        const noteSettings = getHomepageNoteSettingsSnapshot();
        const revision = ++homepageNoteSaveRevision;
        homepageNoteLastSaveError = null;
        homepageNoteSaveQueue = homepageNoteSaveQueue
            .catch(() => {})
            .then(() => saveHomepageNoteSettings(noteSettings, revision))
            .catch(error => {
                if (revision !== homepageNoteSaveRevision) return;
                homepageNoteLastSaveError = error;
                // Keep the unsaved note visible so retry sends the owner's
                // actual draft, rather than reverting and saving older text.
                renderHomepageNoteText();
                if (homepageNoteSave) homepageNoteSave.textContent = 'retry';
                showSubmitPopup(error?.message || 'The note could not be saved.');
                void refreshHomepageNoteAdminAccess();
            });
        return homepageNoteSaveQueue;
    }

    function finishHomepageNoteEditing() {
        if (!homepageNoteEditor || !homepageNoteTarget || homepageNoteEditor.hidden) return;
        const value = getEditorPlainText().slice(0, 220);
        const previousSettings = getHomepageNoteSettingsSnapshot();
        closeHomepageNoteEditor();
        if (!homepageNoteCanEdit) {
            renderHomepageNoteText();
            return;
        }
        siteLinkSettings = { ...siteLinkSettings, homepage_note_text: value };
        renderHomepageNoteText();
        if (value !== previousSettings.homepage_note_text) queueHomepageNoteSave(previousSettings);
    }

    function beginHomepageNoteEditing() {
        if (!homepageNoteCanEdit || !homepageNoteEditor || !homepageNoteTarget || homepageNoteTarget.classList.contains('editing')) return;
        const noteImage = homepageNoteTarget.querySelector('.note-image');
        if (noteImage?.classList.contains('hidden') || homepageNoteTarget.classList.contains('completing')) return;

        homepageNoteLastValidText = getHomepageNoteDisplayText();
        homepageNoteEditor.textContent = homepageNoteLastValidText;
        homepageNoteEditor.hidden = false;
        homepageNoteText.hidden = true;
        homepageNoteTarget.classList.add('editing');
        homepageNoteEditor.style.removeProperty('font-size');
        fitHomepageNoteElement(homepageNoteEditor);
        try {
            homepageNoteEditor.focus({ preventScroll: true });
        } catch (error) {
            homepageNoteEditor.focus();
        }
        placeEditorCaretAtEnd();
    }

    if (homepageNoteEditor && homepageNoteTarget) {
        homepageNoteTarget.addEventListener('click', event => {
            if (!homepageNoteCanEdit) return;
            if (event.target instanceof Element && event.target.closest('.note-admin-controls')) return;
            if (event.target === homepageNoteEditor || homepageNoteEditor.contains(event.target)) return;
            if (homepageNoteSuppressOpen) {
                homepageNoteSuppressOpen = false;
                clearTimeout(homepageNoteSuppressOpenTimer);
                return;
            }
            if (homepageNoteTarget.classList.contains('peeling') || homepageNoteTarget.classList.contains('completing')) return;
            if (event.target instanceof Element && event.target.closest('.note-peel-handle')) return;
            beginHomepageNoteEditing();
        });

        homepageNoteEditor.addEventListener('input', () => {
            let value = getEditorPlainText();
            if (value.length > 220) {
                value = value.slice(0, 220);
                homepageNoteEditor.textContent = value;
                placeEditorCaretAtEnd();
            }
            if (fitHomepageNoteElement(homepageNoteEditor)) {
                homepageNoteLastValidText = value;
                return;
            }

            homepageNoteEditor.textContent = homepageNoteLastValidText;
            placeEditorCaretAtEnd();
            fitHomepageNoteElement(homepageNoteEditor);
        });

        homepageNoteEditor.addEventListener('blur', finishHomepageNoteEditing);
        homepageNoteEditor.addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                event.preventDefault();
                homepageNoteEditor.blur();
            }
        });

        document.addEventListener('pointerdown', event => {
            if (homepageNoteEditor.hidden) return;
            if (event.target instanceof Node && homepageNoteEditor.contains(event.target)) return;
            if (event.target instanceof Element && event.target.closest('#homepage-note-save')) return;
            if (event.target instanceof Node
                && homepageNoteTarget.contains(event.target)
                && !(event.target instanceof Element && event.target.closest('.note-admin-controls'))) {
                homepageNoteSuppressOpen = true;
                clearTimeout(homepageNoteSuppressOpenTimer);
                homepageNoteSuppressOpenTimer = window.setTimeout(() => {
                    homepageNoteSuppressOpen = false;
                }, 500);
            }
            homepageNoteEditor.blur();
        }, true);
    }

    function flushHomepageNoteSizeSave() {
        clearTimeout(homepageNoteSizeSaveTimer);
        homepageNoteSizeSaveTimer = null;
        if (!homepageNoteSizeRollback) return;
        const previousSettings = homepageNoteSizeRollback;
        homepageNoteSizeRollback = null;
        queueHomepageNoteSave(previousSettings);
    }

    if (homepageNoteSize && homepageNoteAdminControls) {
        homepageNoteAdminControls.addEventListener('pointerdown', event => event.stopPropagation());
        homepageNoteAdminControls.addEventListener('click', event => event.stopPropagation());
        homepageNoteSize.addEventListener('input', () => {
            if (!homepageNoteCanEdit) {
                syncHomepageNoteSizeControl();
                return;
            }
            if (!homepageNoteSizeRollback) homepageNoteSizeRollback = getHomepageNoteSettingsSnapshot();
            siteLinkSettings = {
                ...siteLinkSettings,
                homepage_note_font_size: Math.min(17, Math.max(9, Number(homepageNoteSize.value) || DEFAULT_LINK_SETTINGS.homepage_note_font_size))
            };
            renderHomepageNoteText();
            if (!homepageNoteEditor?.hidden) {
                homepageNoteEditor.style.removeProperty('font-size');
                fitHomepageNoteElement(homepageNoteEditor);
            }
            clearTimeout(homepageNoteSizeSaveTimer);
            homepageNoteSizeSaveTimer = window.setTimeout(flushHomepageNoteSizeSave, 500);
        });
        homepageNoteSize.addEventListener('change', flushHomepageNoteSizeSave);
    }

    async function saveHomepageNoteNow() {
        if (!homepageNoteCanEdit || !homepageNoteSave || homepageNoteSave.disabled) return;
        clearTimeout(homepageNoteSaveLabelTimer);
        homepageNoteExplicitSavePending = true;
        homepageNoteSave.disabled = true;
        if (homepageNoteSize) homepageNoteSize.disabled = true;
        homepageNoteSave.textContent = 'saving…';

        try {
            const revisionBeforeSave = homepageNoteSaveRevision;
            const fallbackSettings = getHomepageNoteSettingsSnapshot();
            if (homepageNoteEditor && !homepageNoteEditor.hidden) finishHomepageNoteEditing();
            flushHomepageNoteSizeSave();
            if (revisionBeforeSave === homepageNoteSaveRevision) {
                queueHomepageNoteSave(fallbackSettings);
            }

            await homepageNoteSaveQueue;
        } catch (error) {
            homepageNoteLastSaveError = error;
            showSubmitPopup(error?.message || 'The note could not be saved.');
            void refreshHomepageNoteAdminAccess();
        } finally {
            homepageNoteExplicitSavePending = false;
        }

        if (!homepageNoteCanEdit) return;
        homepageNoteSave.disabled = false;
        if (homepageNoteSize) homepageNoteSize.disabled = false;
        homepageNoteSave.textContent = homepageNoteLastSaveError ? 'retry' : 'saved ✓';
        if (!homepageNoteLastSaveError) {
            homepageNoteSaveLabelTimer = window.setTimeout(() => {
                if (homepageNoteSave) homepageNoteSave.textContent = 'save';
            }, 1400);
        }
    }

    homepageNoteSave?.addEventListener('click', saveHomepageNoteNow);

    function setHomepageNoteAdminAccess(canEdit) {
        homepageNoteCanEdit = canEdit;
        homepageNoteTarget?.classList.toggle('admin-editable', canEdit);
        homepageNoteStage?.classList.toggle('has-admin-controls', canEdit);
        if (homepageNoteAdminControls) homepageNoteAdminControls.hidden = !canEdit;
        if (homepageNoteSize) homepageNoteSize.disabled = !canEdit || homepageNoteExplicitSavePending;
        if (homepageNoteSave) {
            homepageNoteSave.disabled = !canEdit || homepageNoteExplicitSavePending;
            if (!canEdit) homepageNoteSave.textContent = 'save';
        }
        homepageNoteTarget?.setAttribute('aria-label', canEdit
            ? 'Tap the note to edit it, or pull its corner to peel it off'
            : 'Pull the note corner to peel it off');
        if (!canEdit && homepageNoteTarget?.classList.contains('editing')) {
            closeHomepageNoteEditor();
            renderHomepageNoteText();
        }
        if (!canEdit) {
            if (homepageNoteSizeRollback) {
                siteLinkSettings = { ...siteLinkSettings, ...homepageNoteSizeRollback };
                renderHomepageNoteText();
            }
            clearTimeout(homepageNoteSizeSaveTimer);
            clearTimeout(homepageNoteSaveLabelTimer);
            homepageNoteSizeSaveTimer = null;
            homepageNoteSizeRollback = null;
        }
    }

    async function refreshHomepageNoteAdminAccess() {
        const accessRevision = ++homepageNoteAdminAccessRevision;
        const initialClient = await siteClientReady;
        const client = window.supabase?.auth ? window.supabase : initialClient;
        if (accessRevision !== homepageNoteAdminAccessRevision) return;
        if (!client?.auth?.getUser) {
            setHomepageNoteAdminAccess(false);
            return;
        }

        try {
            const { data, error } = await client.auth.getUser();
            if (accessRevision !== homepageNoteAdminAccessRevision) return;
            setHomepageNoteAdminAccess(!error && data?.user?.id === HOMEPAGE_NOTE_ADMIN_UID);
        } catch (error) {
            if (accessRevision !== homepageNoteAdminAccessRevision) return;
            setHomepageNoteAdminAccess(false);
        }
    }

    void siteClientReady.then(client => {
        void refreshHomepageNoteAdminAccess();
        client.auth?.onAuthStateChange?.(() => {
            window.setTimeout(() => void refreshHomepageNoteAdminAccess(), 0);
        });
    });

    function renderMaintenanceMode() {
        const enabled = siteLinkSettings.maintenance_enabled === true;
        if (enabled) {
            closeSocialsMenu();
            closeSupportMenu();
            closeActionMenu();
        }
        const mainScreen = document.getElementById('main-screen');
        if (mainScreen) mainScreen.inert = enabled;
        document.body.classList.toggle('site-maintenance-active', enabled);
        if (!maintenanceOverlay) return;
        maintenanceOverlay.setAttribute('aria-hidden', enabled ? 'false' : 'true');
        maintenanceOverlay.toggleAttribute('data-nosnippet', true);
        if (maintenanceKicker) maintenanceKicker.textContent = enabled ? 'update' : '';
        if (maintenanceTitle) {
            maintenanceTitle.textContent = enabled
                ? (siteLinkSettings.maintenance_title || DEFAULT_LINK_SETTINGS.maintenance_title)
                : '';
        }
        if (maintenanceMessage) {
            maintenanceMessage.textContent = enabled
                ? (siteLinkSettings.maintenance_message || DEFAULT_LINK_SETTINGS.maintenance_message)
                : '';
        }
        if (maintenanceEta) {
            const eta = enabled && siteLinkSettings.maintenance_eta ? siteLinkSettings.maintenance_eta : '';
            maintenanceEta.textContent = eta;
            maintenanceEta.hidden = !eta;
        }
    }

    function syncMetaContent(selector, value) {
        const element = document.head.querySelector(selector);
        if (element) element.setAttribute('content', value);
    }

    function renderSeoSettings() {
        const title = siteLinkSettings.seo_title || DEFAULT_LINK_SETTINGS.seo_title;
        const description = siteLinkSettings.seo_description || DEFAULT_LINK_SETTINGS.seo_description;
        document.title = title;
        syncMetaContent('meta[name="description"]', description);
        syncMetaContent('meta[property="og:title"]', title);
        syncMetaContent('meta[property="og:description"]', description);
        syncMetaContent('meta[name="twitter:title"]', title);
        syncMetaContent('meta[name="twitter:description"]', description);
    }

    function renderSubmissionControls() {
        const drawingsEnabled = siteLinkSettings.drawings_enabled !== false;
        const questionsEnabled = siteLinkSettings.questions_enabled !== false;
        if (toggleButton) {
            toggleButton.classList.toggle('site-link-hidden', !drawingsEnabled);
            toggleButton.setAttribute('aria-hidden', drawingsEnabled ? 'false' : 'true');
            toggleButton.setAttribute('tabindex', drawingsEnabled && isCommunityHubOpen() ? '0' : '-1');
            if (!drawingsEnabled) closeDrawingWidget();
        }
        if (publicAskButton) {
            publicAskButton.classList.toggle('site-link-hidden', !questionsEnabled);
            publicAskButton.setAttribute('aria-hidden', questionsEnabled ? 'false' : 'true');
            publicAskButton.setAttribute('tabindex', questionsEnabled && isCommunityHubOpen() ? '0' : '-1');
            if (!questionsEnabled) closeQuestionForm();
        }
        if (actionMenuButton) {
            // The :3 menu always holds the visitor wall, so it always has something to open.
            const hasActions = true;
            actionMenuButton.classList.toggle('site-link-hidden', !hasActions);
            actionMenuButton.setAttribute('aria-hidden', hasActions ? 'false' : 'true');
            actionMenuButton.setAttribute('tabindex', hasActions ? '0' : '-1');
            if (!hasActions) closeActionMenu();
        }
        if (isCommunityHubOpen()) {
            const currentMode = communityHub?.dataset.composerMode || 'ask';
            const availableMode = resolveCommunityComposerMode(currentMode);
            if (availableMode !== currentMode) {
                setCommunityComposerMode(availableMode);
            }
        }
    }

    function applyPublicLinkSettings() {
        document.body.classList.add('site-links-ready');
        renderEntryGateMode();
        const notePeelTarget = document.getElementById('note-peel-target');
        notePeelTarget?.removeAttribute('aria-disabled');
        notePeelTarget?.setAttribute('aria-label', homepageNoteCanEdit
            ? 'Tap the note to edit it, or pull its corner to peel it off'
            : 'Pull the note corner to peel it off');
        applySocialCardOrder();
        window.DollSolanaReceive?.configure?.(siteLinkSettings);
        socialCardDefinitions.forEach(({ key, option, label, withAt = false }) => {
            if (!option) return;
            const enabled = isPublicLinkEnabled(key);
            const title = window.DollSocialTitles.get(siteLinkSettings, key);
            const heading = option.querySelector('.social-link-copy strong');
            if (heading) heading.textContent = title;
            if (key === 'solana') {
                const frame = option.closest('.social-link-card-frame');
                option.classList.toggle('site-link-hidden', !enabled);
                frame?.classList.toggle('site-link-hidden', !enabled);
                option.setAttribute('aria-hidden', String(!enabled));
                option.setAttribute('tabindex', '-1');
                option.setAttribute('aria-label', `Open ${title} receive: ${siteLinkSettings.solana_caption}`);
                const caption = option.querySelector('.social-link-copy small');
                if (caption) caption.textContent = siteLinkSettings.solana_caption;
                return;
            }
            if (enabled) option.href = getPublicLink(key);
            else option.removeAttribute('href');
            // Keep a safe new-tab fallback on every native link. JavaScript
            // intercepts Ko-fi only to open its prepared on-page iframe.
            option.target = '_blank';
            option.rel = 'noopener noreferrer';
            option.classList.toggle('site-link-hidden', !enabled);
            const cardNode = option.closest('.social-link-card-frame') || option;
            if (cardNode !== option) cardNode.classList.toggle('site-link-hidden', !enabled);
            option.setAttribute('aria-hidden', enabled ? 'false' : 'true');
            option.setAttribute('tabindex', '-1');
            updateSocialCardDisplay(option, key, title === window.DollSocialTitles.defaults[`${key}_title`] ? label : title, withAt);
        });
        if (donateOption) {
            const kofiEnabled = isPublicLinkEnabled('kofi');
            setKofiWidgetVisibility(kofiEnabled);
        }
        if (socialsButton?.classList.contains('open')) {
            const panelAlreadyVisible = socialLinksShell?.classList.contains('active')
                && !socialLinksShell.classList.contains('is-loading')
                && getVisibleSocialOptions().every(card => {
                    const key = getSocialCardVideoKey(card);
                    const source = getSocialCardVideoUrl(key);
                    const preview = card.querySelector('.social-link-preview');
                    return !source || (preview?.dataset.configuredSource === source
                        && (isSocialPreviewReady(preview) || card.dataset.socialPreviewFallback === 'true'));
                });
            const stablePaintedCards = panelAlreadyVisible
                ? new Set(getVisibleSocialOptions().filter(card => {
                    const key = getSocialCardVideoKey(card);
                    const expectedUrl = getSocialCardVideoUrl(key);
                    const preview = card.querySelector('.social-link-preview[src]');
                    return Boolean(expectedUrl
                        && card.classList.contains('has-social-preview')
                        && preview?.dataset.configuredSource === expectedUrl
                        && preview.getAttribute('src') === preview.dataset.source);
                }))
                : new Set();
            // Settings can finish loading while the Socials surface is still
            // in its preview-preparation window. Invalidate that exact wait,
            // rebuild its cohort, and reveal only from the replacement run.
            const replacementGeneration = panelAlreadyVisible
                ? socialOpenGeneration
                : ++socialOpenGeneration;
            if (!panelAlreadyVisible) {
                if (!socialLinksShell?.classList.contains('is-loading')) {
                    socialOpenDeadline = performance.now() + SOCIAL_PREVIEW_OPEN_WAIT_MS;
                }
                socialLinksShell?.classList.add('is-loading');
                socialLinksPanel?.setAttribute('aria-hidden', 'true');
                if (socialLinksLoading) socialLinksLoading.setAttribute('aria-hidden', 'false');
                getVisibleSocialOptions().forEach(card => {
                    const key = getSocialCardVideoKey(card);
                    const hasPreview = Boolean(key && getSocialCardVideoUrl(key));
                    if (hasPreview) {
                        card.dataset.socialPreviewDeferred = 'true';
                        card.classList.remove('has-social-preview');
                    } else {
                        delete card.dataset.socialPreviewDeferred;
                    }
                });
            }
            playSocialCardVideos();
            if (!panelAlreadyVisible) {
                revealSocialPanelAfterPreviews(replacementGeneration);
            } else {
                // Do not let a newly assigned slow source visibly replace one
                // card halfway through an already-painted panel. It remains
                // ready for the next clean open. Only an unchanged source that
                // was already painted before this settings pass can stay.
                getVisibleSocialOptions().forEach(card => {
                    const preview = card.querySelector('.social-link-preview[src]');
                    if (SOCIAL_CARD_VIDEO_SOURCE_MODE === 'github') {
                        if (card.dataset.socialPreviewFallback === 'true') return;
                        delete card.dataset.socialPreviewDeferred;
                        if (preview && isSocialPreviewReady(preview)) {
                            card.classList.add('has-social-preview');
                        }
                    } else if (preview && !stablePaintedCards.has(card)) {
                        card.dataset.socialPreviewDeferred = 'true';
                        card.classList.remove('has-social-preview');
                    }
                });
            }
        } else {
            syncSocialCardVideos();
        }
        if (supportMenuButton) {
            const throneEnabled = isPublicLinkEnabled('throne');
            supportMenuButton.href = getPublicLink('throne');
            supportMenuButton.classList.toggle('site-link-hidden', !throneEnabled);
            supportMenuButton.setAttribute('aria-hidden', throneEnabled ? 'false' : 'true');
            supportMenuButton.setAttribute('tabindex', throneEnabled ? '0' : '-1');
            syncThroneWidgetUrl();
            if (!throneEnabled) closeSupportMenu();
        }
        if (socialsButton) {
            /* Links always contains the homepage note, even if every optional
               social destination is temporarily disabled. */
            socialsButton.classList.remove('site-link-hidden');
            socialsButton.setAttribute('aria-hidden', 'false');
            socialsButton.setAttribute('tabindex', '0');
            getVisibleSocialOptions().forEach(option => {
                option.setAttribute('tabindex', socialsButton.classList.contains('open') ? '0' : '-1');
            });
        }
        syncStructuredDataLinks();
        renderSeoSettings();
        renderSubmissionControls();
        renderHomepageNoteText();
        renderMaintenanceMode();
        document.dispatchEvent(new Event('doll-social-assets-change'));
    }

    function syncThroneWidgetUrl() {
        if (typeof window.setDollThroneUrl === 'function') {
            window.setDollThroneUrl(getPublicLink('throne'));
        } else {
            window.dollThroneUrl = getPublicLink('throne');
        }
    }

    function getKofiWidgetApi() {
        return typeof kofiWidgetOverlay !== 'undefined' ? kofiWidgetOverlay : null;
    }

    function getKofiHandleFromUrl() {
        try {
            const url = new URL(getPublicLink('kofi'));
            const handle = url.hostname.includes('ko-fi.com')
                ? url.pathname.split('/').filter(Boolean)[0]
                : '';
            return handle || 'edoll';
        } catch (error) {
            return 'edoll';
        }
    }

    function setKofiWidgetVisibility(visible) {
        document.body.classList.toggle('kofi-public-hidden', !visible);
        if (!visible && typeof window.closeKofiOverlay === 'function') {
            window.closeKofiOverlay();
        }
        document.querySelectorAll('[id^="kofi-widget-overlay-"], .floatingchat-container, .floatingchat-container-mobi')
            .forEach(element => {
                element.style.display = visible ? '' : 'none';
                element.style.pointerEvents = visible ? '' : 'none';
            });
    }

    function prepareKofiWidget() {
        if (!isPublicLinkEnabled('kofi')) return false;
        const widgetApi = getKofiWidgetApi();
        if (!widgetApi?.draw) return false;
        const nextHandle = getKofiHandleFromUrl();
        if (kofiWidgetInitialized && activeKofiWidgetHandle === nextHandle) return true;
        try {
            if (kofiWidgetInitialized) {
                widgetApi.reset?.();
                kofiWidgetInitialized = false;
            }
            widgetApi.draw(nextHandle, {
                'type': 'floating-chat',
                'floating-chat.donateButton.text': 'Support me',
                'floating-chat.donateButton.background-color': '#323842',
                'floating-chat.donateButton.text-color': '#fff'
            });
            kofiWidgetInitialized = true;
            activeKofiWidgetHandle = nextHandle;
            setKofiWidgetVisibility(true);
            return true;
        } catch (error) {
            return false;
        }
    }

    function openPreparedKofiOverlay() {
        if (prepareKofiWidget()) {
            if (typeof window.openKofiOverlay === 'function') {
                window.openKofiOverlay();
                return;
            }
            // draw() exposes the controls on its next task. This path is only
            // possible if Ko-fi was enabled immediately before the tap; keep
            // the iframe promise instead of unexpectedly changing behavior.
            window.setTimeout(() => {
                if (typeof window.openKofiOverlay === 'function') {
                    window.openKofiOverlay();
                } else {
                    openSocialDestinationInNewTab(getPublicLink('kofi'));
                }
            }, 0);
            return;
        }
        // A broken third-party embed must never replace doll.gg. Preserve a
        // useful Ko-fi destination in a separate tab as the safe fallback.
        openSocialDestinationInNewTab(getPublicLink('kofi'));
    }

    // The social panel is now internally scrollable (see .social-links-panel
    // in styles.css) and its own box can still overlap the doll.gg footer
    // pill below .toggle-container -- same problem, same fix, as the
    // wishlist's syncReservedHeight in throne-mockup-widget.js: measure the
    // panel's real rendered bottom and reserve exactly that much room via a
    // custom property, rather than a hand-picked min-height that would go
    // stale the moment the icon row above it collapses/expands (which
    // shifts the panel's own top without changing the panel's own height).
    function syncSocialReservedHeight(force = false) {
        if (!socialLinksPanel || !socialLinksShell) return;
        if ((!socialLinksShell.classList.contains('active')
            && !socialLinksShell.classList.contains('measure-open')) || deferPanelLayout()) return;
        const host = socialLinksPanel.closest('.toggle-container');
        if (!host) return;
        // Establish the base fill cap, then allocate the final viewport once.
        // The shell's stationary bottom is what the host reserves.
        setPanelFillMax(socialLinksPanel, { reservedPad: 4, bottomGap: 0 });
        configureScrollMotion(socialLinksShell, socialLinksPanel, socialLinksPanel);
        const panelRect = socialLinksShell.getBoundingClientRect();
        const hostRect = host.getBoundingClientRect();
        const neededHeight = Math.max(60, Math.ceil(panelRect.bottom - hostRect.top + 4));
        host.style.setProperty('--dwl-social-height', `${neededHeight}px`);
    }
    window.dollSyncSocialReservedHeight = (force = false) => syncSocialReservedHeight(force);

    function updateSocialEdgeFade(el) {
        updateScrollEdgeState(el, socialLinksShell);
    }
    function onSocialPanelScroll(event) {
        queuePanelScrollUpdate(event.currentTarget, socialLinksShell);
    }
    socialLinksPanel?.addEventListener('scroll', onSocialPanelScroll, { passive: true });

    function closeSocialsMenu() {
        if (!socialsButton) return;
        resetSocialCardPopState();
        window.DollSolanaReceive?.close?.();
        socialOpenGeneration += 1;
        document.dispatchEvent(new Event('doll-social-assets-change'));
        const wasOpen = socialsButton.classList.contains('open');
        if (wasOpen) resetPanelScrollActivity();
        pauseSocialCardVideos();
        socialsButton.classList.remove('open');
        socialsButton.setAttribute('aria-expanded', 'false');
        socialsButton.setAttribute('aria-label', 'Open links');
        socialLinksShell?.classList.remove('active');
        window.clearTimeout(socialRevealTimer);
        socialRevealTimer = 0;
        socialLinksShell?.classList.remove('is-revealing');
        // If closed while preparing, keep its content behind the loader for
        // the exit too; clearing is-loading would flash partial cards.
        if (socialLinksLoading) socialLinksLoading.setAttribute('aria-hidden', 'true');
        socialLinksPanel?.setAttribute('aria-hidden', 'true');
        // Closed, the panel is invisible; keep Tab from landing on its links.
        if (socialLinksPanel) socialLinksPanel.inert = true;
        clearScrollMotion(socialLinksShell);
        document.body.classList.remove('has-social-panel-open');
        resetIconsCollapse();
        if (socialLinksPanel) {
            socialLinksPanel.scrollTop = 0;
            updateSocialEdgeFade(socialLinksPanel);
        }
        socialLinksPanel?.closest('.toggle-container')?.style.removeProperty('--dwl-social-height');
        socialLinksPanel?.style.removeProperty('--panel-fill-max');
        if (wasOpen && typeof window.closeKofiOverlay === 'function') {
            window.closeKofiOverlay();
        }
        getVisibleSocialOptions().forEach(option => {
            option.setAttribute('tabindex', '-1');
        });
    }

    function closeSupportMenu() {
        if (!supportMenuButton) return;
        supportMenuButton.classList.remove('open');
        if (typeof window.closeThroneOverlay === 'function') {
            window.closeThroneOverlay();
        }
        if (typeof window.closeThroneMockup === 'function') {
            window.closeThroneMockup();
        }
    }

    function closeActionMenu() {
        if (!actionMenuButton) return;
        const wasOpen = actionMenuButton.classList.contains('open');
        actionMenuButton.classList.remove('open');
        actionMenuButton.setAttribute('aria-expanded', 'false');
        actionMenuButton.setAttribute('aria-label', 'Open :3');
        actionOptions?.setAttribute('aria-hidden', 'true');
        if (wasOpen) {
            closeActionPanels();
        }
        setCommunityHubOpen(false);
        actionMenuButton.querySelectorAll('.action-option').forEach(option => {
            option.setAttribute('tabindex', '-1');
        });
        publicAskButton?.setAttribute('tabindex', '-1');
        toggleButton?.setAttribute('tabindex', '-1');
    }

    function addMenuActivation(element, handler) {
        if (!element) return;

        element.addEventListener('click', function(e) {
            // Mobile browsers no longer need a touch fast-path here. Opening on
            // pointerdown reshaped the row before the tap/click sequence ended.
            handler(e);
        });
    }

    const topControlActivationTimes = new Map();
    function acceptTopControlActivation(control, minimumGapMs = 300) {
        const now = performance.now();
        const previous = topControlActivationTimes.get(control) || 0;
        if (now - previous < minimumGapMs) return false;
        topControlActivationTimes.set(control, now);
        return true;
    }

    function openSocialsMenu({ playSound = false, force = false } = {}) {
        if (!socialsButton || siteLinkSettings.maintenance_enabled === true) return;
        if (!force && (
            document.body.classList.contains('has-wishlist-panel-open')
            || document.body.classList.contains('has-posts-panel-open')
            || isCommunityHubOpen()
        )) return;
        if (socialsButton.classList.contains('open')) {
            if (socialLinksPanel) {
                socialLinksPanel.scrollTo({ top: 0, behavior: prefersReducedLoadingMotion ? 'auto' : 'smooth' });
            }
            return;
        }

        if (playSound) playUiSound('tap');
        closeSupportMenu();
        closeActionMenu();
        closeDrawingWidget();
        closeQuestionForm();
        closePostsPanel();
        notePeelTarget?.classList.remove('dwl-note-locking', 'hidden');
        noteImage?.classList.remove('hidden');
        resetIconsCollapse();
        const openGeneration = ++socialOpenGeneration;
        socialOpenDeadline = performance.now() + SOCIAL_PREVIEW_OPEN_WAIT_MS;
        document.dispatchEvent(new Event('doll-social-assets-change'));
        window.clearTimeout(socialRevealTimer);
        socialRevealTimer = 0;
        socialLinksShell?.classList.remove('is-revealing');
        getVisibleSocialOptions().forEach(card => {
            delete card.dataset.socialPreviewFallback;
            const key = getSocialCardVideoKey(card);
            const hasPreview = Boolean(key && getSocialCardVideoUrl(key));
            if (hasPreview) {
                card.dataset.socialPreviewDeferred = 'true';
                card.classList.remove('has-social-preview');
            } else {
                delete card.dataset.socialPreviewDeferred;
            }
        });
        socialsButton.classList.remove('show-glitter');
        socialsButton.classList.add('open');
        socialsButton.setAttribute('aria-expanded', 'true');
        socialsButton.setAttribute('aria-label', 'Links, current page');
        // Apply the panel-specific stable icon-row gap before measuring so
        // the reserved height is based on the exact geometry that will stay
        // in force for the whole open session.
        document.body.classList.add('has-social-panel-open');
        socialLinksShell?.classList.add('is-loading');
        if (socialLinksLoading) socialLinksLoading.setAttribute('aria-hidden', 'false');
        if (socialLinksPanel) {
            socialLinksPanel.scrollTop = 0;
            updateSocialEdgeFade(socialLinksPanel);
            // Measure the panel's true open size before starting its
            // transition (see .social-links-shell.measure-open in
            // styles.css) -- measuring mid-transition would reserve a
            // moving, momentarily-too-small target.
            socialLinksShell?.classList.add('measure-open');
            syncSocialReservedHeight(true);
            socialLinksShell?.classList.remove('measure-open');
        }
        // Reveal the reordered Links panel through the existing media-ready
        // transition; the note now follows the cards and tip.
        socialLinksShell?.classList.add('active');
        if (socialLinksPanel) socialLinksPanel.inert = false;
        playSocialCardVideos();
        revealSocialPanelAfterPreviews(openGeneration);
        // Establishes the correct top/bottom fade immediately (e.g. a bottom
        // fade if there are more cards than fit) instead of leaving it fully
        // opaque, undetected, until the user's first scroll event.
        if (socialLinksPanel) {
            window.requestAnimationFrame(() => updateSocialEdgeFade(socialLinksPanel));
        }
        getVisibleSocialOptions().forEach(option => option.setAttribute('tabindex', '-1'));
    }

    window.dollOpenLinksHome = openSocialsMenu;

    function handleSocialsButtonActivate(e) {
        e.preventDefault();
        e.stopPropagation();
        if (!acceptTopControlActivation(socialsButton)) return;
        openSocialsMenu({ playSound: true, force: true });
    }

    applySiteLinkSettingsToDom = applyPublicLinkSettings;
    applyPublicLinkSettings();
    addMenuActivation(socialsButton, handleSocialsButtonActivate);
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            cancelPanelFillWork();
            window.clearTimeout(panelScrollIdleTimer);
            window.cancelAnimationFrame(panelScrollSettleRaf);
            panelTouchDown = false;
            syncPanelDecoration();
        } else {
            panelScrolling = panelAwaitingScrollEnd = false;
            panelActivityScroller = null;
            reconcilePanelScrollState();
            schedulePanelFillSync({ force: true });
            syncPanelDecoration();
        }
        if (!document.hidden) void verifyCurrentSiteRelease();
        if (!document.hidden && backgroundMusicRequested) {
            startBackgroundMusic();
        }
        syncPostsMediaPlayback();
    });
    window.addEventListener('pageshow', event => {
        // Safari can restore an old, fully alive page from BFCache without
        // re-requesting HTML or scripts. Revalidate the release immediately
        // on that path so returning visitors do not stay on a mixed release.
        if (event.persisted) void verifyCurrentSiteRelease({ force: true });
        if (backgroundMusicRequested) {
            startBackgroundMusic();
        }
        if (socialsButton?.classList.contains('open') && !document.hidden) {
            playSocialCardVideos();
        }
    });
    window.addEventListener('pagehide', event => {
        if (SOCIAL_CARD_VIDEO_SOURCE_MODE === 'github' && event.persisted) {
            // A bfcache page is not gone. Keep decoded sources attached so
            // returning with Back/Forward still gets the same instant first
            // Socials open; playback itself is paused immediately.
            pauseSocialCardVideos();
            return;
        }
        releaseSocialCardPreviewSources();
    });

    function hasSeenFirstVisitTour() {
        try {
            return localStorage.getItem(FIRST_VISIT_TOUR_KEY) === '1';
        } catch (error) {
            return true;
        }
    }

    function markFirstVisitTourSeen() {
        try {
            localStorage.setItem(FIRST_VISIT_TOUR_KEY, '1');
        } catch (error) {
            // Storage can be unavailable in private browsing.
        }
    }

    function scheduleFirstVisitTour() {
        // Keep the explicit preview URL available to the admin/developer even
        // when the public first-visit experience is switched off.
        if (!FIRST_VISIT_TOUR_FORCE && siteLinkSettings.first_visit_tour_enabled === false) return;
        if (!FIRST_VISIT_TOUR_FORCE) {
            if (hasSeenFirstVisitTour()) return;
            markFirstVisitTourSeen();
        }
        window.setTimeout(startFirstVisitTour, 1250);
    }

    function startFirstVisitTour() {
        if (!FIRST_VISIT_TOUR_FORCE && siteLinkSettings.first_visit_tour_enabled === false) return;
        if (siteLinkSettings.maintenance_enabled === true) return;
        const steps = [
            { element: socialsButton, label: 'links', placement: 'up' },
            { element: supportMenuButton, label: 'wishes', placement: 'down' },
            { element: actionMenuButton, label: ':3', placement: 'up' }
        ].filter(step => step.element && !step.element.classList.contains('site-link-hidden'));
        if (!steps.length) return;

        const overlay = document.createElement('div');
        overlay.className = 'first-visit-tour';
        overlay.setAttribute('aria-hidden', 'true');
        overlay.setAttribute('data-nosnippet', '');
        overlay.innerHTML = `
            <div class="tour-veil-layer"></div>
            <span class="tour-bubble tour-bubble-one"></span>
            <span class="tour-bubble tour-bubble-two"></span>
            <span class="tour-bubble tour-bubble-three"></span>
            <span class="tour-bubble tour-bubble-four"></span>
            <span class="tour-bubble tour-bubble-five"></span>
            <span class="tour-bubble tour-bubble-six"></span>
            <div class="tour-step-layer"></div>
        `;
        document.body.appendChild(overlay);
        document.body.classList.add('first-visit-tour-active');
        steps.forEach(step => step.element.classList.add('tour-highlight-target'));

        let tourEndTimer = null;
        let tourFinished = false;
        const tourTotalDuration = 2000;
        const tourExitDuration = 425;
        const veilLayer = overlay.querySelector('.tour-veil-layer');
        const stepLayer = overlay.querySelector('.tour-step-layer');

        function makeHandwrittenLabel(label) {
            const letterTurns = [-3, 1, -1, 2, -2, 1, 3];
            const letterLifts = [1, -1, 0, -2, 1, -1, 0];
            return Array.from(label).map((letter, letterIndex) => {
                if (letter === ' ') {
                    return '<span class="tour-label-letter space">&nbsp;</span>';
                }
                const turn = letterTurns[letterIndex % letterTurns.length];
                const lift = letterLifts[letterIndex % letterLifts.length];
                return `<span class="tour-label-letter" style="--tour-letter-turn:${turn}deg;--tour-letter-lift:${lift}px">${letter}</span>`;
            }).join('');
        }

        function updateTourVeil() {
            if (!veilLayer || veilLayer.firstChild) return;
            // Single full-screen element. The button-group sits at z-index 10006,
            // above this tour overlay at 10005, so each button floats through
            // as a crisp punch-hole in the uniformly blurred background.
            veilLayer.innerHTML = '<span class="tour-veil-piece"></span>';
        }

        function finishTour() {
            if (tourFinished) return;
            tourFinished = true;
            window.clearTimeout(tourEndTimer);
            document.removeEventListener('keydown', handleTourKeydown);
            window.removeEventListener('resize', renderTourScene);
            overlay.classList.add('leaving');
            window.setTimeout(() => {
                document.body.classList.remove('first-visit-tour-active');
                steps.forEach(step => step.element.classList.remove('tour-highlight-target'));
                overlay.remove();
            }, tourExitDuration);
        }

        function handleTourKeydown(event) {
            if (event.key === 'Escape') {
                finishTour();
            }
        }

        document.addEventListener('keydown', handleTourKeydown);
        updateTourVeil();

        function renderTourScene() {
            if (!stepLayer || tourFinished) return;
            stepLayer.innerHTML = steps.map((step, index) => {
                const rect = step.element.getBoundingClientRect();
                const targetX = rect.left + rect.width / 2;
                const labelAbove = step.placement !== 'down';
                // Pointing up from below, the arrow starts under the button's
                // own name ("wishes"), not on top of it.
                const nameRect = labelAbove
                    ? null
                    : step.element.closest('.icon-container')?.querySelector('.dwl-icon-name')?.getBoundingClientRect();
                const belowBottom = nameRect?.height ? Math.max(rect.bottom, nameRect.bottom) : rect.bottom;
                const labelX = Math.max(58, Math.min(window.innerWidth - 58, targetX + (index - 1) * 14));
                const labelY = labelAbove
                    ? Math.max(54, rect.top - 72)
                    : Math.min(window.innerHeight - 54, belowBottom + (nameRect?.height ? 60 : 68));
                // Start just beyond each highlighted button's circular ring so
                // all three arrowheads stay crisp when the scene draws together.
                const arrowTargetGap = 14;
                const startY = labelAbove
                    ? rect.top - arrowTargetGap
                    : belowBottom + (nameRect?.height ? 7 : arrowTargetGap);
                const endY = labelAbove ? labelY + 24 : labelY - 24;
                const curveY = labelAbove ? (startY + endY) / 2 - 26 : (startY + endY) / 2 + 26;

                return `
                    <svg class="tour-arrow-svg" viewBox="0 0 ${window.innerWidth} ${window.innerHeight}" aria-hidden="true">
                        <defs>
                            <marker id="tour-arrow-head-${index}" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="4" markerHeight="4" orient="auto-start-reverse">
                                <path d="M0.75 1.25 L4.75 3 L0.75 4.75" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
                            </marker>
                        </defs>
                        <path class="tour-arrow-line" pathLength="1" d="M ${targetX} ${startY} C ${targetX - 32} ${curveY}, ${labelX + 28} ${curveY}, ${labelX} ${endY}" marker-start="url(#tour-arrow-head-${index})"/>
                    </svg>
                    <div class="tour-label tour-label-${index + 1}" style="left:${labelX}px; top:${labelY}px">
                        <span class="tour-label-text">${makeHandwrittenLabel(step.label)}</span>
                    </div>
                `;
            }).join('');
        }

        window.addEventListener('resize', renderTourScene);
        renderTourScene();
        // Begin the gentle 425ms exit soon enough that the overlay is fully
        // gone exactly two seconds after the simultaneous scene begins.
        tourEndTimer = window.setTimeout(finishTour, tourTotalDuration - tourExitDuration);
    }

    const footerBubblePool = [];
    const footerBubbleLimit = 7;
    const footerBubbleDomLimit = footerBubbleLimit * 2;

    function clearFooterBubbles(pop = false) {
        if (!footerBubbleField) return;
        const bubbles = Array.from(footerBubbleField.children);
        footerBubblePool.length = 0;
        if (!bubbles.length) return;
        bubbles.forEach((bubble, index) => {
            if (pop) {
                bubble.style.setProperty('--pop-delay', `${index * 38}ms`);
                bubble.classList.add('popping');
                window.setTimeout(() => bubble.remove(), 520 + index * 38);
            } else {
                bubble.remove();
            }
        });
    }

    function addFooterBubble() {
        if (!footerBubbleField) return;
        if (footerBubblePool.length >= footerBubbleLimit) {
            clearFooterBubbles(true);
            return;
        }

        // A previous group may still be finishing its pop animation while a
        // fast visitor starts the next group. Keep the decorative DOM bounded
        // even under synthetic or multi-finger spam.
        while (footerBubbleField.childElementCount >= footerBubbleDomLimit) {
            const oldest = footerBubbleField.firstElementChild;
            if (!oldest) break;
            const pooledIndex = footerBubblePool.indexOf(oldest);
            if (pooledIndex >= 0) footerBubblePool.splice(pooledIndex, 1);
            oldest.remove();
        }

        const bubble = document.createElement('span');
        const size = Math.round(34 + Math.random() * 86);
        const x = Math.round(8 + Math.random() * 84);
        const y = Math.round(46 + Math.random() * 44);
        const drift = Math.round((Math.random() - 0.5) * 84);
        const duration = (4.8 + Math.random() * 2.6).toFixed(2);
        bubble.className = 'footer-play-bubble';
        bubble.style.cssText = `--bubble-size:${size}px;--bubble-x:${x}vw;--bubble-y:${y}vh;--bubble-drift:${drift}px;--bubble-duration:${duration}s;`;
        footerBubbleField.appendChild(bubble);
        footerBubblePool.push(bubble);
        window.setTimeout(() => bubble.classList.add('settled'), 560);
    }

    siteBrandButton?.addEventListener('click', event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        playUiSound('bubble');
        addFooterBubble();
    });

    // Match the custom menu pills: Space activates this anchor as a button,
    // while Enter keeps its native link activation and modifier-clicks remain
    // available for opening the homepage URL normally.
    siteBrandButton?.addEventListener('keydown', event => {
        if (event.key !== ' ' || event.repeat) return;
        event.preventDefault();
        siteBrandButton.click();
    });

    socialsButton?.addEventListener('keydown', function(e) {
        if ((e.key === 'Enter' || e.key === ' ') && e.target === socialsButton) {
            e.preventDefault();
            socialsButton.click();
        }
    });


    function resetSocialCardPopState() {
        socialCardPopGeneration += 1;
        window.clearTimeout(socialCardPopActionTimer);
        window.clearTimeout(socialCardPopResetTimer);
        socialCardPopActionTimer = socialCardPopResetTimer = 0;
        socialCardPopPending = false;
        document.querySelectorAll('.social-card-source-popping').forEach(card => {
            card.classList.remove('social-card-source-popping');
            card.removeAttribute('aria-busy');
        });
        // Mascots come back with the card they belong to.
        document.querySelectorAll('.social-mascot-popping').forEach(frame => {
            frame.classList.remove('social-mascot-popping');
        });
        document.querySelectorAll('.social-card-pop-clone').forEach(clone => clone.remove());
        document.querySelectorAll('.social-card-bubble-burst').forEach(burst => burst.remove());
    }

    function createSocialCardPopClone(option) {
        const rect = option.getBoundingClientRect();
        const clone = option.cloneNode(true);
        clone.removeAttribute('id');
        clone.removeAttribute('href');
        clone.removeAttribute('target');
        clone.removeAttribute('rel');
        clone.removeAttribute('tabindex');
        clone.setAttribute('aria-hidden', 'true');
        clone.setAttribute('data-nosnippet', '');
        clone.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'));
        // A cloned <video> does not retain the source element's decoded frame
        // reliably on iPhone (it flashes black), so the clone gets a still of
        // the frame on screen right now instead. Dropping the preview class
        // without replacing the video used to unhide the card's poster -- the
        // icon blown up behind the copy -- for the whole pop.
        const hadPreview = option.classList.contains('has-social-preview');
        const sourceVideo = option.querySelector('video.social-link-preview');
        clone.querySelector('.social-link-preview')?.remove();
        let stillShown = false;
        if (hadPreview && sourceVideo && sourceVideo.readyState >= 2 && sourceVideo.videoWidth) {
            const scale = Math.min(1, 640 / Math.max(sourceVideo.videoWidth, sourceVideo.videoHeight));
            const still = document.createElement('canvas');
            still.className = 'social-link-preview';
            still.setAttribute('aria-hidden', 'true');
            still.width = Math.max(1, Math.round(sourceVideo.videoWidth * scale));
            still.height = Math.max(1, Math.round(sourceVideo.videoHeight * scale));
            // Crop the still exactly like the card crops its video.
            still.style.objectPosition = window.getComputedStyle(sourceVideo).objectPosition;
            try {
                // Cross-origin frames taint the canvas, which only blocks
                // reading pixels back -- displaying it is fine.
                still.getContext('2d')?.drawImage(sourceVideo, 0, 0, still.width, still.height);
                clone.prepend(still);
                stillShown = true;
            } catch (error) {
                stillShown = false;
            }
        }
        // With a preview the poster is never meant to show, still or no still.
        if (hadPreview) clone.querySelector('.social-link-poster')?.remove();
        clone.classList.remove('site-link-hidden');
        clone.classList.toggle('has-social-preview', stillShown);
        // Keep the card's slight pinboard tilt so the pop starts in place.
        clone.style.rotate = window.getComputedStyle(option).rotate;
        clone.classList.add('social-card-pop-clone');
        clone.style.setProperty('--social-pop-left', `${rect.left}px`);
        clone.style.setProperty('--social-pop-top', `${rect.top}px`);
        clone.style.setProperty('--social-pop-width', `${rect.width}px`);
        clone.style.setProperty('--social-pop-height', `${rect.height}px`);
        document.body.appendChild(clone);
        return clone;
    }

    function popSocialCardThen(option, action) {
        if (!option || socialCardPopPending) return false;
        socialCardPopPending = true;
        const generation = ++socialCardPopGeneration;
        const clone = createSocialCardPopClone(option);
        option.classList.add('social-card-source-popping');
        option.setAttribute('aria-busy', 'true');
        // The card is hidden for the length of the pop, but its mascot is a
        // sibling in the frame, not a child of the card -- so without this it
        // kept painting over the gap the card left behind for the whole
        // SOCIAL_CARD_POP_RESET_DELAY. It leaves with the card and returns
        // with it in resetSocialCardPopState.
        option.closest('.social-link-card-frame')?.classList.add('social-mascot-popping');
        createEntryBubbleBurst(option, document.body, 'social-card-bubble-burst');
        // Start both parts together so the whole card swells and ruptures with
        // the exact loading-bubble ring, flash, droplets, and film fragments.
        window.requestAnimationFrame(() => clone.classList.add('popping'));
        playUiSound('link');

        socialCardPopActionTimer = window.setTimeout(() => {
            socialCardPopActionTimer = 0;
            if (generation !== socialCardPopGeneration || !socialsButton?.classList.contains('open')) return;
            try {
                action();
            } catch (error) {
                resetSocialCardPopState();
            }
        }, SOCIAL_CARD_POP_ACTION_DELAY);
        socialCardPopResetTimer = window.setTimeout(() => {
            if (generation === socialCardPopGeneration) resetSocialCardPopState();
        }, SOCIAL_CARD_POP_RESET_DELAY);
        return true;
    }

    window.addEventListener('pageshow', resetSocialCardPopState);

    function openSocialDestinationInNewTab(destination, { appHandoff = false } = {}) {
        let href = destination;
        if (appHandoff) {
            const url = new URL(destination, document.baseURI);
            const domains = ['snapchat.com', 't.me', 'telegram.me', 'telegram.org', 'twitch.tv'];
            if (url.protocol === 'https:' && !url.username && !url.password && !url.port
                && domains.some(domain => url.hostname === domain || url.hostname.endsWith('.' + domain))) {
                const handoff = new URL('outbound.html', document.baseURI);
                handoff.searchParams.set('to', url.href);
                href = handoff.href;
            }
        }
        const link = document.createElement('a');
        link.href = href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.hidden = true;
        document.body.appendChild(link);
        link.click();
        link.remove();
    }

    socialCardDefinitions
        .filter(({ key }) => key !== 'kofi' && key !== 'solana')
        .forEach(({ key, option }) => option?.addEventListener('click', function(e) {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            if (siteLinkSettings.maintenance_enabled === true) return;
            if (!isPublicLinkEnabled(key)) return;
            if (socialCardPopPending) return;
            const destination = getPublicLink(key);
            // Preserve the original interaction: the card completes its pop
            // on this page, then a real destination link opens. Reserving an
            // empty tab synchronously made iPhone switch to about:blank for the
            // full animation plus the destination's network startup.
            popSocialCardThen(option, () => key === 'email' ? window.location.assign(destination) : openSocialDestinationInNewTab(destination, {
                appHandoff: ['snapchat', 'telegram', 'twitch'].includes(key),
            }));
        }));

    donateOption?.addEventListener('click', function(e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        if (siteLinkSettings.maintenance_enabled === true) return;
        if (!isPublicLinkEnabled('kofi') || socialCardPopPending) return;
        popSocialCardThen(donateOption, openPreparedKofiOverlay);
    });

    solanaOption?.addEventListener('click', function(e) {
        e.preventDefault();
        e.stopPropagation();
        if (e.button !== 0 || siteLinkSettings.maintenance_enabled === true
            || !isPublicLinkEnabled('solana') || socialCardPopPending) return;
        popSocialCardThen(solanaOption, () => window.DollSolanaReceive?.open?.(solanaOption));
    });

    function handleWishlistButtonActivate(e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        if (!acceptTopControlActivation(supportMenuButton)) return;
        if (siteLinkSettings.maintenance_enabled === true) return;
        if (!isPublicLinkEnabled('throne')) return;
        closeSocialsMenu();
        closeActionMenu();
        // Second press while the mockup panel is open toggles it closed.
        const wishlistPanel = document.getElementById('doll-wishlist-panel');
        if (wishlistPanel?.classList.contains('active')) {
            window.closeThroneMockup();
            return;
        }
        playUiSound('link');
        // The on-site custom panel is the public Wishlist experience. A stale
        // cached setting must never silently replace it with the legacy iframe.
        if (typeof window.openThroneMockup === 'function') {
            window.openThroneMockup();
        } else {
            // If the critical widget script itself was blocked, use the honest
            // full destination rather than trapping the visitor in an iframe.
            window.open(getPublicLink('throne'), '_blank', 'noopener,noreferrer');
        }
    }

    addMenuActivation(supportMenuButton, handleWishlistButtonActivate);

    supportMenuButton?.addEventListener('keydown', function(e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        if ((e.key === 'Enter' || e.key === ' ') && e.target === supportMenuButton) {
            e.preventDefault();
            supportMenuButton.click();
        }
    });

    function handleActionMenuActivate(e) {
        e.preventDefault();
        e.stopPropagation();
        if (!acceptTopControlActivation(actionMenuButton)) return;
        playUiSound('tap');
        if (actionMenuButton.classList.contains('open')) {
            showNoteImage();
            return;
        }

        closeSocialsMenu();
        closeSupportMenu();
        if (typeof window.closeThroneMockup === 'function') window.closeThroneMockup();
        resetIconsCollapse();
        notePeelTarget?.classList.add('dwl-note-locking');
        actionMenuButton.classList.add('open');
        actionMenuButton.setAttribute('aria-expanded', 'true');
        actionMenuButton.setAttribute('aria-label', ':3, current page');
        setCommunityHubOpen(true, { deferReveal: true });
        // Open with the ask/doodle switch off so visitors land on the wall;
        // tapping ? or the pencil opens that composer.
        setCommunityComposerMode('closed', { immediate: true });
        renderSubmissionControls();
        void openCommunityPosts?.();
        revealPreparedCommunityHub();
    }

    addMenuActivation(actionMenuButton, handleActionMenuActivate);

    actionMenuButton?.addEventListener('keydown', function(e) {
        if ((e.key === 'Enter' || e.key === ' ') && e.target === actionMenuButton) {
            e.preventDefault();
            actionMenuButton.click();
        }
    });

    document.addEventListener('keydown', function(event) {
        if (event.key !== 'Escape' || event.defaultPrevented) return;

        // This listener is registered before the lazily-created Ko-fi widget's
        // own key handler. Close only the top overlay here so the same Escape
        // event cannot fall through and close Socials underneath it.
        if (document.querySelector('[data-kofi-open="true"]')) {
            event.preventDefault();
            if (typeof window.closeKofiOverlay === 'function') window.closeKofiOverlay();
            return;
        }

        if (socialsButton?.classList.contains('open')) {
            if ((socialLinksPanel?.scrollTop || 0) > 0) {
                event.preventDefault();
                socialLinksPanel.scrollTo({ top: 0, behavior: prefersReducedLoadingMotion ? 'auto' : 'smooth' });
                socialsButton.focus({ preventScroll: true });
            }
            return;
        }

        if (actionMenuButton?.classList.contains('open')) {
            event.preventDefault();
            // One layer at a time: an open ask/doodle composer closes first.
            const composerMode = communityHub?.dataset.composerMode;
            if (composerMode === 'ask' || composerMode === 'doodle') {
                setCommunityComposerMode('closed');
                document.getElementById(composerMode === 'ask' ? 'ask-button' : 'toggle-button')?.focus({ preventScroll: true });
                return;
            }
            showNoteImage();
            actionMenuButton.focus({ preventScroll: true });
        }
    });

    socialCardDefinitions.map(({ option }) => option).forEach(option => {
        option?.addEventListener('keydown', function(e) {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                option.click();
            }
        });
    });

    // ===== ICON GLITTER ANIMATION =====
    // Pink glitter animation cycle: show 2s after icon appears, stay 2s, then repeat every 10 seconds (2s show + 8s hide)
    function showGlitter(button) {
        if (!button || prefersReducedLoadingMotion) return;
        
        button.classList.add('show-glitter');
        
        // Hide after 2 seconds
        setTimeout(function() {
            button.classList.remove('show-glitter');
            
            // Show again after 8 seconds (total cycle: 10 seconds)
            setTimeout(function() {
                showGlitter(button); // Recursive call to repeat cycle
            }, 8000);
        }, 2000);
    }
    
    // Wait for icon container to be visible (after paw and all initial page elements load), then start animation after 2 seconds
    function startGlitterCycle() {
        const iconContainer = document.querySelector('.icon-container');
        const mailButton = document.getElementById('support-menu-button');
        const mainScreen = document.getElementById('main-screen');
        
        if (iconContainer) {
            // Check if icon is visible and main screen is displayed (paw popup closed)
            const checkVisibility = function() {
                const computedStyle = window.getComputedStyle(iconContainer);
                const mainScreenStyle = mainScreen ? window.getComputedStyle(mainScreen) : null;
                const isVisible = mainScreen?.classList.contains('ui-ready')
                                 && computedStyle.visibility !== 'hidden' &&
                                 computedStyle.opacity !== '0' &&
                                 iconContainer.offsetParent !== null &&
                                 (!mainScreen || mainScreenStyle.display !== 'none');
                
                if (isVisible) {
                    // Icons are visible and page is loaded, start animation after 2 seconds
                    setTimeout(function() {
                        if (mailButton) {
                            showGlitter(mailButton);
                        }
                    }, 2000);
                } else {
                    // Check again in 200ms
                    setTimeout(checkVisibility, 200);
                }
            };
            
            // Start checking after a small delay to ensure page elements are loaded
            setTimeout(checkVisibility, 500);
        }
    }
    
    // Start the cycle
    startGlitterCycle();

    // ===== DRAWING WIDGET =====
    const COMMUNITY_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
    function readCommunityDraft(key) {
        try {
            const draft = JSON.parse(localStorage.getItem(key) || 'null');
            if (draft?.schema === 1 && draft.savedAt > 0
                && Date.now() - draft.savedAt <= COMMUNITY_DRAFT_TTL_MS) return draft;
            localStorage.removeItem(key);
        } catch (error) {}
        return null;
    }
    function writeCommunityDraft(key, value) {
        try {
            if (value === null) localStorage.removeItem(key);
            else localStorage.setItem(key, JSON.stringify({ ...value, schema: 1, savedAt: Date.now() }));
        } catch (error) {}
    }
    const ASK_DRAFT_KEY = 'doll_ask_draft_v1';
    const DRAWING_DRAFT_KEY = 'doll_drawing_draft_v1';
    const MAX_DRAWING_HISTORY_STATES = 40;
    let canvas, ctx, drawingHistory = [], historyIndex = -1, currentColor = "#000000", brushSize = 5;
    let isDrawing = false;
    let drawingRevision = 0;
    let lastX = 0;
    let lastY = 0;

    if (document.getElementById("drawing-canvas")) {
        canvas = document.getElementById("drawing-canvas");
        ctx = canvas.getContext("2d");
        const storedDrawing = readCommunityDraft(DRAWING_DRAFT_KEY);
        let drawingRestorePending = Boolean(storedDrawing
            && /^data:image\/png;base64,/.test(storedDrawing.image || '')
            && storedDrawing.image.length <= 512 * 1024);

        function initCanvas() {
            canvas.width = 330;
            canvas.height = 230;
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            saveState();
        }

        function resetCanvasHistory() {
            drawingHistory = [];
            historyIndex = -1;
            saveState();
        }

        function persistDrawingDraft() {
            // Blank initialization/pagehide must not replace a PNG still decoding.
            // A failed decode also preserves the saved image until an intentional edit.
            if (drawingRestorePending) return;
            const image = canvas.toDataURL('image/png');
            if (image.length <= 512 * 1024) {
                writeCommunityDraft(DRAWING_DRAFT_KEY, { image, color: currentColor, size: brushSize });
            }
        }

        function saveState() {
            drawingRevision += 1;
            if (historyIndex < drawingHistory.length - 1) {
                drawingHistory.splice(historyIndex + 1);
            }
            drawingHistory.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
            if (drawingHistory.length > MAX_DRAWING_HISTORY_STATES) {
                // Keep the first state: undoing far enough always returns to the start.
                drawingHistory.splice(1, drawingHistory.length - MAX_DRAWING_HISTORY_STATES);
            }
            historyIndex = drawingHistory.length - 1;
            persistDrawingDraft();
            updateUndoState();
        }

        function updateUndoState() {
            const undo = document.getElementById("undo-button");
            if (!undo) return;
            const spent = historyIndex <= 0;
            undo.classList.toggle("is-spent", spent);
            undo.setAttribute("aria-disabled", String(spent));
        }

        let activeDrawingTouchId = null;

        function getCursorPos(e) {
            const rect = canvas.getBoundingClientRect();
            const point = e.type.startsWith('touch')
                ? Array.from(e.touches).find(touch => touch.identifier === activeDrawingTouchId)
                : e;
            if (!point) return null;
            return {
                x: (point.clientX - rect.left) * (canvas.width / rect.width),
                y: (point.clientY - rect.top) * (canvas.height / rect.height)
            };
        }

        function startDrawing(e) {
            const touch = e.type.startsWith('touch');
            if (isDrawing || (!touch && (e.button !== 0 || activeDrawingTouchId !== null))) return;
            if (touch) {
                if (e.touches.length !== 1) return;
                activeDrawingTouchId = e.touches[0].identifier;
            }
            const pos = getCursorPos(e);
            if (!pos) return;
            e.preventDefault();
            isDrawing = true;
            drawingRestorePending = false;
            drawingRevision += 1;
            lastX = pos.x;
            lastY = pos.y;
            // A stationary tap is a complete round brush mark, and joins
            // subsequent movement as part of this stroke's single undo state.
            ctx.fillStyle = currentColor;
            ctx.beginPath();
            ctx.arc(lastX, lastY, brushSize / 2, 0, Math.PI * 2);
            ctx.fill();
        }

        function draw(e) {
            if (!isDrawing || (!e.type.startsWith('touch') && activeDrawingTouchId !== null)) return;
            if (!e.type.startsWith('touch') && !(e.buttons & 1)) {
                finishActiveStroke();
                return;
            }
            const pos = getCursorPos(e);
            if (!pos) return;
            e.preventDefault();
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            ctx.strokeStyle = currentColor;
            ctx.lineWidth = brushSize;
            ctx.beginPath();
            ctx.moveTo(lastX, lastY);
            ctx.lineTo(pos.x, pos.y);
            ctx.stroke();
            lastX = pos.x;
            lastY = pos.y;
        }

        function finishActiveStroke() {
            if (!isDrawing) return;
            isDrawing = false;
            activeDrawingTouchId = null;
            saveState();
        }

        function stopDrawing(e) {
            if (!isDrawing) return;
            if (activeDrawingTouchId !== null) {
                if (!e?.type.startsWith('touch')) return;
                const ended = Array.from(e.changedTouches || [])
                    .some(touch => touch.identifier === activeDrawingTouchId);
                const stillActive = Array.from(e.touches || [])
                    .some(touch => touch.identifier === activeDrawingTouchId);
                if (!ended && stillActive) return;
            } else if (e?.type === 'mouseup' && e.button !== 0) return;
            finishActiveStroke();
        }

        function setupEventListeners() {
            canvas.addEventListener("mousedown", startDrawing);
            canvas.addEventListener("mousemove", draw);
            canvas.addEventListener("mouseup", stopDrawing);
            canvas.addEventListener("mouseout", stopDrawing);
            canvas.addEventListener("touchstart", startDrawing, { passive: false });
            canvas.addEventListener("touchmove", draw, { passive: false });
            canvas.addEventListener("touchend", stopDrawing);
            canvas.addEventListener("touchcancel", stopDrawing);
        }

        // ===== Doodle tools: undo (hold to clear), two inks, any colour, pen size =====
        const undoButton = document.getElementById("undo-button");
        const brushControl = document.getElementById("brush-size");
        const doodleTools = document.querySelector(".doodle-tools");
        const presetDots = Array.from(document.querySelectorAll(".doodle-dot"));
        const ownButton = document.getElementById("doodle-own");
        const palette = document.getElementById("doodle-palette");
        const hueStrip = palette?.querySelector('[data-strip="hue"]');
        const shadeStrip = palette?.querySelector('[data-strip="shade"]');
        const HOLD_TO_CLEAR_MS = 650;
        const presetColours = presetDots.map(dot => dot.dataset.colour.toLowerCase());
        currentColor = presetColours[0] || currentColor;
        brushSize = Number(brushControl?.value) || brushSize;
        let ownHue = 330;
        let ownShade = 0.5;
        let ownColour = "";
        let undoHoldTimer = 0;
        let undoHoldCleared = false;

        const clamp01 = value => Math.min(1, Math.max(0, value));
        const shadeLightness = shade => 10 + shade * 78;

        function hslToHex(h, s, l) {
            s /= 100;
            l /= 100;
            const k = n => (n + h / 30) % 12;
            const a = s * Math.min(l, 1 - l);
            const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
            return "#" + [f(0), f(8), f(4)]
                .map(x => Math.round(x * 255).toString(16).padStart(2, "0")).join("");
        }

        function hexToHueShade(hex) {
            const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
            const max = Math.max(r, g, b);
            const min = Math.min(r, g, b);
            const l = (max + min) / 2;
            let h = 0;
            if (max !== min) {
                const d = max - min;
                if (max === r) h = ((g - b) / d) % 6;
                else if (max === g) h = (b - r) / d + 2;
                else h = (r - g) / d + 4;
                h = (h * 60 + 360) % 360;
            }
            return { hue: Math.round(h), shade: clamp01((l * 100 - 10) / 78) };
        }

        function syncDoodleTools() {
            const colour = currentColor.toLowerCase();
            const ownOn = !presetColours.includes(colour);
            doodleTools?.style.setProperty("--ink", currentColor);
            presetDots.forEach(dot => {
                const on = dot.dataset.colour.toLowerCase() === colour;
                dot.classList.toggle("is-on", on);
                dot.setAttribute("aria-pressed", String(on));
            });
            if (ownButton) {
                ownButton.classList.toggle("is-set", Boolean(ownColour));
                ownButton.classList.toggle("is-on", ownOn);
                if (ownColour) ownButton.style.setProperty("--own", ownColour);
            }
            if (palette) {
                palette.style.setProperty("--own-hue", String(ownHue));
                hueStrip?.style.setProperty("--at", String(ownHue / 360));
                hueStrip?.style.setProperty("--knob", `hsl(${ownHue}, 85%, 55%)`);
                hueStrip?.setAttribute("aria-valuenow", String(ownHue));
                shadeStrip?.style.setProperty("--at", String(ownShade));
                shadeStrip?.style.setProperty("--knob", hslToHex(ownHue, 85, shadeLightness(ownShade)));
                shadeStrip?.setAttribute("aria-valuenow", String(Math.round(ownShade * 100)));
            }
            if (brushControl) brushControl.value = String(brushSize);
            updateUndoState();
        }

        function isPaletteOpen() {
            return Boolean(palette?.classList.contains("is-open"));
        }

        function setPaletteOpen(open) {
            if (!palette || !ownButton) return;
            palette.classList.toggle("is-open", open);
            ownButton.setAttribute("aria-expanded", String(open));
        }

        function useOwnColour() {
            ownColour = hslToHex(ownHue, 85, shadeLightness(ownShade));
            currentColor = ownColour;
            persistDrawingDraft();
            syncDoodleTools();
        }

        function adoptColour(colour) {
            currentColor = colour.toLowerCase();
            if (!presetColours.includes(currentColor)) {
                ownColour = currentColor;
                ({ hue: ownHue, shade: ownShade } = hexToHueShade(currentColor));
            }
        }

        presetDots.forEach(dot => dot.addEventListener("click", () => {
            setPaletteOpen(false);
            currentColor = dot.dataset.colour.toLowerCase();
            persistDrawingDraft();
            syncDoodleTools();
        }));

        // + opens the colour strips; pressing it again hides them.
        ownButton?.addEventListener("click", () => {
            if (isPaletteOpen()) {
                setPaletteOpen(false);
                return;
            }
            setPaletteOpen(true);
            if (ownColour) {
                currentColor = ownColour;
                persistDrawingDraft();
                syncDoodleTools();
            }
        });

        function bindColourStrip(strip, apply, step) {
            if (!strip) return;
            const pick = e => {
                const rect = strip.getBoundingClientRect();
                if (!rect.width) return;
                apply(clamp01((e.clientX - rect.left) / rect.width));
                useOwnColour();
            };
            strip.addEventListener("pointerdown", e => {
                if (e.button !== 0) return;
                e.preventDefault();
                try { strip.setPointerCapture(e.pointerId); } catch (error) {}
                pick(e);
            });
            strip.addEventListener("pointermove", e => {
                if (strip.hasPointerCapture?.(e.pointerId)) pick(e);
            });
            strip.addEventListener("keydown", e => {
                const delta = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step }[e.key];
                if (delta === undefined) return;
                e.preventDefault();
                apply(null, delta);
                useOwnColour();
            });
        }

        bindColourStrip(hueStrip, (at, delta) => {
            ownHue = Math.round(at === null ? (ownHue + delta * 360 + 360) % 360 : at * 360);
        }, 0.03);
        bindColourStrip(shadeStrip, (at, delta) => {
            ownShade = at === null ? clamp01(ownShade + delta) : at;
        }, 0.05);

        // Tapping anywhere else (the note, the ? tab, the wall) hides the strips.
        document.addEventListener("pointerdown", e => {
            if (!isPaletteOpen() || palette.contains(e.target) || ownButton.contains(e.target)) return;
            setPaletteOpen(false);
        }, true);
        document.addEventListener("keydown", e => {
            if (e.key === "Escape" && isPaletteOpen()) {
                setPaletteOpen(false);
                ownButton.focus();
            }
        });
        const drawingWidgetEl = document.getElementById("drawing-widget");
        if (drawingWidgetEl && palette) {
            new MutationObserver(() => {
                if (!drawingWidgetEl.classList.contains("active")) setPaletteOpen(false);
            }).observe(drawingWidgetEl, { attributes: true, attributeFilter: ["class"] });
        }

        brushControl?.addEventListener("input", e => {
            brushSize = Math.min(20, Math.max(2, Number(e.target.value) || 6));
            persistDrawingDraft();
        });

        function undoLastStroke() {
            if (historyIndex > 0 && !isDrawing) {
                historyIndex--;
                drawingRevision += 1;
                // Restore before the next input event; PNG decoding can finish
                // after another stroke and lose the intended undo operation.
                ctx.putImageData(drawingHistory[historyIndex], 0, 0);
                persistDrawingDraft();
                updateUndoState();
            }
        }

        function canvasIsBlank() {
            const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            for (let i = 0; i < data.length; i += 4) {
                if (data[i] !== 255 || data[i + 1] !== 255 || data[i + 2] !== 255) return false;
            }
            return true;
        }

        // Clearing is a normal step, so undo brings the drawing back.
        function clearDrawing() {
            finishActiveStroke();
            drawingRestorePending = false;
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            saveState();
        }

        function cancelUndoHold() {
            window.clearTimeout(undoHoldTimer);
            undoHoldTimer = 0;
            undoButton?.classList.remove("is-holding");
        }

        if (undoButton) {
            undoButton.addEventListener("pointerdown", e => {
                if (e.button !== 0) return;
                cancelUndoHold();
                undoHoldCleared = false;
                if (isDrawing || canvasIsBlank()) return;
                undoButton.classList.add("is-holding");
                undoHoldTimer = window.setTimeout(() => {
                    undoHoldTimer = 0;
                    undoButton.classList.remove("is-holding");
                    undoHoldCleared = true;
                    clearDrawing();
                }, HOLD_TO_CLEAR_MS);
            });
            undoButton.addEventListener("pointerup", () => {
                cancelUndoHold();
                // The click that follows a finished hold must not also undo the clear.
                if (undoHoldCleared) window.setTimeout(() => { undoHoldCleared = false; }, 400);
            });
            undoButton.addEventListener("pointerleave", cancelUndoHold);
            undoButton.addEventListener("pointercancel", cancelUndoHold);
            undoButton.addEventListener("contextmenu", e => e.preventDefault());
            undoButton.addEventListener("click", () => {
                if (undoHoldCleared) {
                    undoHoldCleared = false;
                    return;
                }
                undoLastStroke();
            });
        }

        function getDrawingQualityError() {
            const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            let inkPixels = 0;
            let minX = canvas.width;
            let minY = canvas.height;
            let maxX = 0;
            let maxY = 0;

            for (let i = 0; i < imageData.length; i += 4) {
                const alpha = imageData[i + 3];
                if (alpha < 18) continue;

                const red = imageData[i];
                const green = imageData[i + 1];
                const blue = imageData[i + 2];
                const distanceFromWhite = (255 - red) + (255 - green) + (255 - blue);
                if (distanceFromWhite < 52) continue;

                const pixelIndex = i / 4;
                const x = pixelIndex % canvas.width;
                const y = Math.floor(pixelIndex / canvas.width);

                inkPixels += 1;
                if (x < minX) minX = x;
                if (y < minY) minY = y;
                if (x > maxX) maxX = x;
                if (y > maxY) maxY = y;
            }

            if (inkPixels < 95) {
                return "Draw a little something first ^-^";
            }

            const inkWidth = maxX - minX + 1;
            const inkHeight = maxY - minY + 1;
            const inkSpread = Math.hypot(inkWidth, inkHeight);

            if (inkPixels < 150 || inkSpread < 44 || (inkWidth < 18 && inkHeight < 18)) {
                return "Make your doodle a tiny bit bigger ^-^";
            }

            return "";
        }

        document.getElementById("send-drawing")?.addEventListener("click", async function() {
            const sendButton = this;
            if (sendButton.disabled) return;
            if (siteLinkSettings.drawings_enabled === false) {
                showSubmitPopup("Doodles are paused for a bit.");
                if (!isCommunityHubOpen()) showNoteImage();
                return;
            }
            const qualityError = getDrawingQualityError();
            if (qualityError) {
                showSubmitPopup(qualityError);
                return;
            }

            const dataUrl = canvas.toDataURL("image/png");
            const submittedRevision = drawingRevision;
            const base64Data = dataUrl.split(',')[1];
            
            if (base64Data.length > 20 * 1024 * 1024) {
                showSubmitPopup("Drawing is too large. Please make it smaller.");
                return;
            }
            
            setSendButtonLoading(sendButton, true);
            try {
                const ipAddress = await getVisitorIdentity();

                const { error } = await withSubmitDeadline(window.supabase
                    .from('drawings')
                    .insert([{ 
                        imageData: base64Data,
                        ip_address: ipAddress
                    }]), 45000);

                if (error) throw error;
                markSubmissionsDirty();
                playAnonymousSubmitSound();
                const submitSoundMinimum = wait(1000);
                
                // A slow send must not erase strokes made after it started.
                if (drawingRevision === submittedRevision && !isDrawing) {
                    ctx.clearRect(0, 0, canvas.width, canvas.height);
                    ctx.fillStyle = "#ffffff";
                    ctx.fillRect(0, 0, canvas.width, canvas.height);
                    resetCanvasHistory();
                }
                await submitSoundMinimum;
                await showSubmitPopupAndWait("Got it! ^-^");
                if (!isCommunityHubOpen()) showNoteImage();
            } catch (error) {
                console.error("Error submitting drawing:", error);
                showSubmitPopup(`Failed to submit drawing: ${error.message || 'Please try again.'}`);
            } finally {
                setSendButtonLoading(sendButton, false);
            }
        });

        initCanvas();
        setupEventListeners();
        syncDoodleTools();
        if (drawingRestorePending) {
            const revision = drawingRevision;
            const restored = new Image();
            restored.onload = () => {
                if (revision !== drawingRevision || isDrawing || !drawingRestorePending) return;
                drawingRestorePending = false;
                ctx.drawImage(restored, 0, 0, canvas.width, canvas.height);
                if (/^#[0-9a-f]{6}$/i.test(storedDrawing.color || '')) adoptColour(storedDrawing.color);
                brushSize = Math.min(20, Math.max(2, Number(storedDrawing.size) || 6));
                resetCanvasHistory();
                syncDoodleTools();
            };
            restored.src = storedDrawing.image;
        }
        window.addEventListener('blur', finishActiveStroke);
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) finishActiveStroke();
        });
        window.addEventListener('pagehide', () => {
            finishActiveStroke();
            persistDrawingDraft();
        });
    }

    function initApp() {
        // ===== ASK! =====
        const askButton = document.getElementById('ask-button');
        const askFormContainer = document.getElementById('ask-form-container');
        const askTextarea = document.getElementById('ask-textarea');
        const charCount = document.getElementById('char-count');
        const sendQuestionBtn = document.getElementById('send-question');
        const askHandleReminder = document.getElementById('ask-handle-reminder');
        let askHandleReminderStartTimer = 0;
        let askHandleReminderHideTimer = 0;
        let askHandleReminderShownForDraft = false;

        function hideAskHandleReminder({ resetDraft = false } = {}) {
            window.clearTimeout(askHandleReminderStartTimer);
            window.clearTimeout(askHandleReminderHideTimer);
            askHandleReminderStartTimer = 0;
            askHandleReminderHideTimer = 0;
            askHandleReminder?.classList.remove('is-visible');
            askHandleReminder?.setAttribute('aria-hidden', 'true');
            if (resetDraft) askHandleReminderShownForDraft = false;
        }

        function scheduleAskHandleReminder() {
            if (!askHandleReminder
                || askHandleReminderShownForDraft
                || askHandleReminderStartTimer
                || !askTextarea.value.trim()) return;
            askHandleReminderStartTimer = window.setTimeout(() => {
                askHandleReminderStartTimer = 0;
                if (!askTextarea.value.trim()) return;
                askHandleReminderShownForDraft = true;
                askHandleReminder.setAttribute('aria-hidden', 'false');
                askHandleReminder.classList.add('is-visible');
                askHandleReminderHideTimer = window.setTimeout(() => {
                    askHandleReminderHideTimer = 0;
                    askHandleReminder.classList.remove('is-visible');
                    askHandleReminder.setAttribute('aria-hidden', 'true');
                }, 3200);
            }, 2000);
        }

        if (askButton && askFormContainer) {
            askButton.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (siteLinkSettings.questions_enabled === false) {
                    showSubmitPopup("Questions are paused for a bit.");
                    return;
                }
                playUiSound('tap');
                if (isCommunityHubOpen()) {
                    // The tabs work as a switch: tapping the open one turns it off.
                    const askOpen = communityHub?.dataset.composerMode === 'ask';
                    setCommunityComposerMode(askOpen ? 'closed' : 'ask', { focus: !askOpen });
                    if (!askOpen) revealCommunityComposerSpace();
                    return;
                }
                const open = askFormContainer.style.display === 'block';
                if (!open) {
                    loadDeferredImage(
                        askFormContainer.querySelector('.ask-corner-mascot'),
                        'questionSrc'
                    );
                    closeDrawingWidget();
                    closePostsPanel();
                    if (typeof window.closeThroneMockup === 'function') window.closeThroneMockup();
                    hideNoteImage();
                } else {
                    notePeelTarget?.classList.remove('hidden');
                    noteImage?.classList.remove('hidden');
                    hideAskHandleReminder();
                }
                askFormContainer.style.display = open ? 'none' : 'block';
                askButton.textContent = open ? '?' : '×';
                if (!open) askTextarea.focus();
            });

            askButton.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    askButton.click();
                }
            });

            askTextarea.addEventListener('input', function() {
                const len = this.value.length;
                charCount.textContent = `${len}/200`;
                charCount.style.color = len > 180 ? '#ff6b6b' : 'rgba(255, 132, 187, 0.82)';
                askFormContainer.classList.toggle('has-text', len > 0);
                if (this.value.trim()) scheduleAskHandleReminder();
                else hideAskHandleReminder({ resetDraft: true });
                writeCommunityDraft(ASK_DRAFT_KEY, this.value ? { text: this.value } : null);
            });
            const storedQuestion = readCommunityDraft(ASK_DRAFT_KEY);
            if (typeof storedQuestion?.text === 'string') {
                askTextarea.value = storedQuestion.text.slice(0, 200);
                charCount.textContent = `${askTextarea.value.length}/200`;
                charCount.style.color = askTextarea.value.length > 180 ? '#ff6b6b' : 'rgba(255, 132, 187, 0.82)';
                askFormContainer.classList.toggle('has-text', Boolean(askTextarea.value));
            }

            sendQuestionBtn?.addEventListener('click', async function() {
                const sendButton = this;
                if (sendButton.disabled) return;
                if (siteLinkSettings.questions_enabled === false) {
                    showSubmitPopup("Questions are paused for a bit.");
                    if (!isCommunityHubOpen()) showNoteImage();
                    return;
                }
                const submittedDraft = askTextarea.value;
                const question = submittedDraft.trim();
                if (!question) {
                    showSubmitPopup("Please enter a question first!");
                    return;
                }

                setSendButtonLoading(sendButton, true);
                try {
                    const ipAddress = await getVisitorIdentity();

                    const { error } = await withSubmitDeadline(window.supabase
                        .from('questions')
                        .insert([{ 
                            question, 
                            answer: null, 
                            ip_address: ipAddress
                        }]), 20000);
                    
                    if (error) throw error;
                    markSubmissionsDirty();
                    playAnonymousSubmitSound();
                    const submitSoundMinimum = wait(1000);
                    
                    // Clear only the submitted draft, preserving newer edits.
                    if (askTextarea.value === submittedDraft) {
                        askTextarea.value = '';
                        writeCommunityDraft(ASK_DRAFT_KEY, null);
                        charCount.textContent = '0/200';
                        charCount.style.color = 'rgba(255, 132, 187, 0.82)';
                        askFormContainer.classList.remove('has-text');
                        hideAskHandleReminder({ resetDraft: true });
                    }
                    await submitSoundMinimum;
                    await showSubmitPopupAndWait("Got it! ^-^");
                    if (!isCommunityHubOpen()) showNoteImage();
                } catch (error) {
                    console.error("Error saving question:", error);
                    showSubmitPopup("Failed to submit question. Please try again.");
                } finally {
                    setSendButtonLoading(sendButton, false);
                }
            });
        }

        // ===== POSTS SYSTEM =====
        const postsPopup = postsPanel;
        const drawingsList = document.getElementById('drawings-list');
        const questionsList = document.getElementById('questions-list');
        let postsLoadingOverlay = null;
        let postsLoadMoreObserver = null;
        let postsLoadMorePromise = null;
        const drawingDataInfoCache = new WeakMap();
        const drawingLikesObserver = 'IntersectionObserver' in window
            ? new IntersectionObserver(entries => {
                entries.forEach(entry => {
                    if (!entry.isIntersecting) return;
                    const item = entry.target;
                    drawingLikesObserver.unobserve(item);
                    const likeSticker = item.querySelector('.like-sticker');
                    const drawingId = likeSticker?.dataset.drawingId;
                    if (!drawingId || item.dataset.likesReady === 'true') return;
                    item.dataset.likesReady = 'true';
                    initLikeSystem(item, drawingId);
                });
            }, {
                root: communityScrollBody || postsPopup,
                rootMargin: '160px 0px'
            })
            : null;

        function submissionsStatusMarkup(message, failed = false) {
            return `
                <div class="posts-fetch-state${failed ? ' is-error' : ''}" role="status">
                    <span class="loading-paw-print posts-fetch-paw" aria-hidden="true"></span>
                    <span>${escapeHtml(message)}</span>
                </div>
            `;
        }

        function ensurePostsLoadingOverlay() {
            if (postsLoadingOverlay?.isConnected) return postsLoadingOverlay;
            postsLoadingOverlay = document.createElement('div');
            postsLoadingOverlay.className = 'posts-loading-overlay';
            postsContentEl?.appendChild(postsLoadingOverlay);
            return postsLoadingOverlay;
        }

        function showSubmissionsLoadingState() {
            const overlay = ensurePostsLoadingOverlay();
            if (!overlay) return;
            overlay.innerHTML = submissionsStatusMarkup('fetching the latest...');
            overlay.hidden = false;
            postsContentEl?.classList.add('posts-is-fetching');
        }

        let retryPostsLoad = null;

        function showSubmissionsLoadError() {
            const overlay = ensurePostsLoadingOverlay();
            if (!overlay) return;
            overlay.innerHTML = submissionsStatusMarkup('couldn\'t fetch yet', true);
            // A retry right here, in the same pill as "more pins...".
            const retry = document.createElement('button');
            retry.type = 'button';
            retry.className = 'community-load-more posts-fetch-retry';
            retry.textContent = 'try again';
            retry.addEventListener('click', () => {
                playUiSound('tap');
                retryPostsLoad?.();
            });
            overlay.querySelector('.posts-fetch-state')?.appendChild(retry);
            overlay.hidden = false;
            postsContentEl?.classList.add('posts-is-fetching');
        }

        // Back online while the error shows: try again on our own.
        window.addEventListener('online', () => {
            if (postsLoadingOverlay?.querySelector('.posts-fetch-state.is-error')) retryPostsLoad?.();
        });

        function hideSubmissionsLoadingState() {
            postsContentEl?.classList.remove('posts-is-fetching');
            if (postsLoadingOverlay) {
                postsLoadingOverlay.hidden = true;
                postsLoadingOverlay.replaceChildren();
            }
        }

        function waitForPostsLoaderPaint() {
            return new Promise(resolve => {
                let settled = false;
                const finish = () => {
                    if (settled) return;
                    settled = true;
                    window.clearTimeout(fallbackTimer);
                    resolve();
                };
                const fallbackTimer = window.setTimeout(
                    finish,
                    document.hidden ? 80 : 1000
                );
                window.requestAnimationFrame(() => {
                    window.requestAnimationFrame(finish);
                });
            });
        }

        async function initPostsSystem() {
            async function openPostsSurface({ playTap = false } = {}) {
                if (postsPopup?.classList.contains('active')) return;
                if (playTap) playUiSound('tap');
                if (!isCommunityHubOpen()) {
                    closeDrawingWidget();
                    closeQuestionForm();
                    if (typeof window.closeThroneMockup === 'function') window.closeThroneMockup();
                    hideNoteImage();
                }
                const freshLoad = beginFreshPostsLoad();
                const openGeneration = freshLoad.generation;
                postsPopup?.classList.add('active');
                setPostsPanelLayoutOpen(true);
                showSubmissionsLoadingState();
                await waitForPostsLoaderPaint();
                if (openGeneration !== postsOpenGeneration
                    || !postsPopup?.classList.contains('active')) return;
                discardPostsRetainedResourcesForFreshLoad();
                try {
                    await renderSubmissions(openGeneration, freshLoad.signal);
                } catch (error) {
                    if (openGeneration !== postsOpenGeneration) return;
                    if (error?.name === 'AbortError') return;
                    console.error('Error fetching public submissions:', error);
                    showSubmissionsLoadError();
                }
                if (openGeneration !== postsOpenGeneration
                    || !postsPopup?.classList.contains('active')) return;
                syncPostsMediaPlayback();
                syncPostsPanelSpace();
            }

            openCommunityPosts = () => openPostsSurface();
            retryPostsLoad = () => {
                if (!postsPopup?.classList.contains('active')) return;
                // Re-run the same open in this task, so nothing visibly closes.
                postsPopup.classList.remove('active');
                void openPostsSurface();
            };
        }

// Add tab switching functionality
        document.querySelectorAll('.tab-button').forEach(btn => {
            btn.addEventListener('click', function() {
                playUiSound('tap');
                const switchingTabs = !this.classList.contains('active');
                if (switchingTabs && postsContentEl) postsContentEl.scrollTop = 0;
                if (switchingTabs) resetIconsCollapse();
                document.querySelectorAll('.tab-button').forEach(b => b.classList.remove('active'));
                document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
                this.classList.add('active');
                document.getElementById(this.dataset.tab).classList.add('active');
                this.closest('.posts-tabs')?.classList.toggle('questions-active', this.dataset.tab === 'questions-tab');
                syncPostsMediaPlayback();
                // Doods and Mi can have very different content heights. A tab
                // switch is a stationary reset-to-top boundary, so rebuild the
                // frozen viewport/extent here instead of keeping the previous
                // tab's bottom fade and icon-collapse range.
                if (switchingTabs) {
                    syncPostsPanelSpace();
                } else {
                    updateScrollEdgeState(postsContentEl, postsPanel);
                }
            });
        });

        function escapeHtml(str) {
            return String(str)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#039;');
        }

        function parseAnswerUrl(href) {
            try {
                const url = new URL(href);
                return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
            } catch (error) {
                return null;
            }
        }

        function decodeTenorShortCode(code) {
            const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
            if (!code || !/^[a-zA-Z0-9]+$/.test(code)) return '';
            let value = 0n;
            for (const character of code) {
                const digit = alphabet.indexOf(character);
                if (digit < 0) return '';
                value = (value * 62n) + BigInt(digit);
            }
            return value.toString();
        }

        function getTenorPostId(url) {
            const hostname = url.hostname.toLowerCase().replace(/^www\./, '');
            if (hostname !== 'tenor.com') return '';
            let pathname;
            try { pathname = decodeURIComponent(url.pathname); } catch (error) { return ''; }
            const embedMatch = pathname.match(/\/embed\/(\d+)/i);
            if (embedMatch) return embedMatch[1];
            const viewMatch = pathname.match(/-(\d+)\/?$/);
            if (viewMatch) return viewMatch[1];
            const shortMatch = pathname.match(/^\/([a-zA-Z0-9]+)\.gif\/?$/i);
            return shortMatch ? decodeTenorShortCode(shortMatch[1]) : '';
        }

        function getGiphyPostId(url) {
            const hostname = url.hostname.toLowerCase().replace(/^www\./, '');
            if (hostname !== 'giphy.com' && !hostname.endsWith('.giphy.com')) return '';
            let pathname;
            try { pathname = decodeURIComponent(url.pathname).replace(/\/$/, ''); } catch (error) { return ''; }
            const embedMatch = pathname.match(/\/embed\/([a-zA-Z0-9]+)/i);
            if (embedMatch) return embedMatch[1];
            const directMediaMatch = pathname.match(/\/([a-zA-Z0-9]+)\/(?:[^/]+\.gif)$/i);
            if (directMediaMatch) return directMediaMatch[1];
            const directFileMatch = pathname.match(/\/([a-zA-Z0-9]+)\.gif$/i);
            if (directFileMatch) return directFileMatch[1];
            const lastSegment = pathname.split('/').filter(Boolean).pop() || '';
            const id = lastSegment.split('-').pop() || '';
            return /^[a-zA-Z0-9]+$/.test(id) ? id : '';
        }

        // Direct media URLs avoid Tenor's oversized branded player. Keep
        // resolved share links here so saved answers remain compact and the
        // GIF itself loops immediately.
        const resolvedTenorMedia = Object.freeze({
            '4349555': 'https://media1.tenor.com/m/4uTXyXwtUB8AAAAC/excited-bob.gif'
        });

        function renderAnswerEmbed(provider, postId, originalHref) {
            if (provider === 'Tenor') {
                const directMediaUrl = resolvedTenorMedia[postId];
                if (directMediaUrl) {
                    const safeMediaUrl = escapeHtml(directMediaUrl);
                    return `<a href="${escapeHtml(originalHref)}" target="_blank" rel="nofollow ugc noopener noreferrer" class="answer-gif-link answer-gif-link-small"><img data-posts-src="${safeMediaUrl}" alt="GIF reply" class="answer-gif" loading="lazy" referrerpolicy="no-referrer" data-media-url="${safeMediaUrl}"></a>`;
                }
                const embedHref = `https://tenor.com/embed/${encodeURIComponent(postId)}`;
                return `<span class="answer-media-frame answer-tenor-frame"><iframe src="about:blank" data-posts-src="${escapeHtml(embedHref)}" title="GIF reply" tabindex="-1" aria-hidden="true" loading="lazy" allow="autoplay; fullscreen" referrerpolicy="strict-origin-when-cross-origin"></iframe><a href="${escapeHtml(originalHref)}" target="_blank" rel="nofollow ugc noopener noreferrer" class="answer-media-click-target" aria-label="Open GIF"></a></span>`;
            }
            // Giphy's iframe preserves its own source ratio inside our tiny
            // 4:3 reply card, producing the large top/bottom letterbox gaps.
            // Its compact direct rendition loops by itself and can be neatly
            // cropped inside the same small card without a nested player.
            const directMediaUrl = `https://media.giphy.com/media/${encodeURIComponent(postId)}/200w.gif`;
            const safeMediaUrl = escapeHtml(directMediaUrl);
            return `<a href="${escapeHtml(originalHref)}" target="_blank" rel="nofollow ugc noopener noreferrer" class="answer-gif-link answer-gif-link-small answer-giphy-link"><img data-posts-src="${safeMediaUrl}" alt="GIF reply" class="answer-gif answer-giphy-gif" loading="lazy" referrerpolicy="no-referrer" data-media-url="${safeMediaUrl}"></a>`;
        }

        function getXPostId(url) {
            const hostname = url.hostname.toLowerCase().replace(/^(?:www|mobile)\./, '');
            if (!/^(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com$/.test(hostname)) return '';
            const match = url.pathname.match(/^\/(?:[^/]+|i(?:\/web)?)\/status(?:es)?\/(\d{5,25})(?:\/|$)/i);
            return match ? match[1] : '';
        }

        function renderAnswerXPost(postId, href) {
            const safeHref = escapeHtml(href);
            return `<span class="answer-video-frame answer-x-frame"><video data-x-post="${escapeHtml(postId)}" data-media-url="${safeHref}" muted loop playsinline preload="none" aria-label="GIF reply"></video><a href="${safeHref}" target="_blank" rel="nofollow ugc noopener noreferrer" class="answer-media-click-target" aria-label="Open GIF"></a></span>`;
        }

        function isDirectAnswerImage(url) {
            return /\.(?:gif|png|jpe?g|webp|avif)(?:$|[?#])/i.test(`${url.pathname}${url.search}${url.hash}`);
        }

        function getDirectAnswerVideoUrl(url) {
            if (/\.gifv$/i.test(url.pathname) && /(^|\.)imgur\.com$/i.test(url.hostname)) {
                const mp4Url = new URL(url.href);
                mp4Url.pathname = mp4Url.pathname.replace(/\.gifv$/i, '.mp4');
                return mp4Url.href;
            }
            return /\.(?:mp4|webm)(?:$|[?#])/i.test(`${url.pathname}${url.search}${url.hash}`)
                ? url.href
                : '';
        }

        function renderAnswerVideo(href) {
            const safeHref = escapeHtml(href);
            return `<span class="answer-video-frame"><video data-posts-src="${safeHref}" muted loop playsinline preload="none" aria-label="Video reply" data-media-url="${safeHref}"></video></span>`;
        }

        function linkifyText(str) {
            const urlPattern = /(\bhttps?:\/\/[^\s<>"']+|\bwww\.[^\s<>"']+\.[^\s<>"']+|\b[a-zA-Z0-9-]+\.[a-zA-Z]{2,}(?:\/[^\s<>"']*)?)/g;
            let html = '';
            let lastIndex = 0;
            String(str).replace(urlPattern, (match, _url, offset) => {
                html += escapeHtml(String(str).slice(lastIndex, offset));
                const trailingPunctuation = match.match(/[),.!?;:]+$/)?.[0] || '';
                const cleanMatch = trailingPunctuation ? match.slice(0, -trailingPunctuation.length) : match;
                const href = /^https?:\/\//i.test(cleanMatch) ? cleanMatch : 'https://' + cleanMatch;
                const safeHref = escapeHtml(href);
                const safeText = escapeHtml(cleanMatch);
                const parsedUrl = parseAnswerUrl(href);
                const tenorPostId = parsedUrl ? getTenorPostId(parsedUrl) : '';
                const giphyPostId = parsedUrl ? getGiphyPostId(parsedUrl) : '';
                const videoUrl = parsedUrl ? getDirectAnswerVideoUrl(parsedUrl) : '';
                const xPostId = parsedUrl ? getXPostId(parsedUrl) : '';
                const answerContainsOnlyThisUrl = String(str).trim() === match;
                if (tenorPostId) {
                    html += renderAnswerEmbed('Tenor', tenorPostId, href);
                } else if (giphyPostId) {
                    html += renderAnswerEmbed('Giphy', giphyPostId, href);
                } else if (videoUrl) {
                    html += renderAnswerVideo(videoUrl);
                } else if (xPostId) {
                    html += renderAnswerXPost(xPostId, href);
                } else if (parsedUrl && (isDirectAnswerImage(parsedUrl) || answerContainsOnlyThisUrl)) {
                    html += `<a href="${safeHref}" target="_blank" rel="nofollow ugc noopener noreferrer" class="answer-gif-link"><img data-posts-src="${safeHref}" alt="Image reply" class="answer-gif" loading="lazy" referrerpolicy="no-referrer" data-media-url="${safeHref}"></a>`;
                } else {
                    html += `<a href="${safeHref}" target="_blank" rel="nofollow ugc noopener noreferrer" class="answer-link">${safeText}</a>`;
                }
                html += escapeHtml(trailingPunctuation);
                lastIndex = offset + match.length;
                return match;
            });
            html += escapeHtml(String(str).slice(lastIndex));
            return html;
        }

        function getDrawingSrcForDrawing(drawing) {
            if (!drawing || typeof drawing !== 'object') return '';
            let info = drawingDataInfoCache.get(drawing);
            if (!info) {
                const raw = String(drawing.imageData || '');
                const hasWhitespace = /\s/.test(raw);
                const clean = hasWhitespace ? raw.replace(/\s/g, '') : raw;
                info = {
                    valid: Boolean(clean && /^[A-Za-z0-9+/=]+$/.test(clean)),
                    clean: hasWhitespace ? clean : null,
                };
                drawingDataInfoCache.set(drawing, info);
            }
            if (!info.valid) return '';
            return `data:image/png;base64,${info.clean ?? drawing.imageData}`;
        }

        function createPostsMediaFallback(href, label) {
            const replacement = document.createElement('a');
            replacement.href = href || '#';
            replacement.target = '_blank';
            replacement.rel = 'nofollow ugc noopener noreferrer';
            replacement.className = 'answer-link answer-media-unavailable';
            replacement.textContent = label;
            return replacement;
        }

        function replaceUnavailablePostsMedia(media) {
            if (media instanceof HTMLImageElement && media.matches('.post-item > img')) {
                const replacement = document.createElement('div');
                replacement.className = 'posts-media-placeholder';
                replacement.textContent = 'dood unavailable';
                media.replaceWith(replacement);
                return;
            }

            if (media instanceof HTMLImageElement && media.classList.contains('like-icon')) {
                // Keep the element itself because the lazy likes query updates
                // this same <img>. A tiny inline heart is a guaranteed local
                // fallback if the decorative reaction asset ever fails.
                const fallback = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M12 20S4 15 4 9.5C4 6.5 7.6 5 12 8.6 16.4 5 20 6.5 20 9.5 20 15 12 20 12 20Z' fill='none' stroke='%237d6871' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E";
                media.dataset.postsSrc = fallback;
                media.src = fallback;
                return media;
            }

            if (media instanceof HTMLImageElement && media.classList.contains('answer-gif')) {
                const link = media.closest('.answer-gif-link');
                const href = link?.href || media.dataset.mediaUrl || '';
                if (link) link.replaceWith(createPostsMediaFallback(href, 'image link'));
                return;
            }

            if (media instanceof HTMLVideoElement) {
                const frame = media.closest('.answer-video-frame');
                const href = media.dataset.mediaUrl || '';
                if (frame) frame.replaceWith(createPostsMediaFallback(href, 'media link'));
                return;
            }

            if (media instanceof HTMLIFrameElement) {
                const frame = media.closest('.answer-media-frame');
                const clickTarget = frame?.querySelector(
                    '.answer-media-click-target, .answer-media-source'
                );
                const href = clickTarget?.href || media.dataset.postsSrc || '';
                if (frame) frame.replaceWith(createPostsMediaFallback(href, 'GIF link'));
            }
        }

        function buildStagedDrawings(drawings, signal) {
            const container = document.createElement('div');
            container.className = 'posts-list posts-staging-list';
            const items = [];

            drawings.forEach(drawing => {
                if (signal.aborted) throw createSubmissionsAbortError();
                const el = document.createElement('div');
                el.className = 'post-item';
                el.dataset.communityType = 'doodle';
                el.dataset.createdAt = String(drawing.created_at || '');
                el.dataset.submissionId = String(drawing.id || '');
                const drawingSrc = getDrawingSrcForDrawing(drawing);
                if (drawingSrc) {
                    const image = document.createElement('img');
                    image.alt = 'User drawing';
                    image.loading = 'lazy';
                    image.decoding = 'async';
                    image.dataset.drawingId = String(drawing.id);
                    image.dataset.postsSrc = drawingSrc;
                    image.src = drawingSrc;
                    el.appendChild(image);
                } else {
                    const unavailable = document.createElement('div');
                    unavailable.className = 'posts-media-placeholder';
                    unavailable.textContent = 'dood unavailable';
                    el.appendChild(unavailable);
                }
                el.insertAdjacentHTML('beforeend', `
                    <div class="like-sticker" data-drawing-id="${drawing.id}">
                        <div class="like-button" role="button" tabindex="0" aria-label="React to this doodle" aria-haspopup="true">
                            <img src="site-images/reactions.png" data-posts-src="site-images/reactions.png" alt="Like" class="like-icon" width="96" height="88" decoding="async">
                        </div>
                    </div>
                `);
                container.appendChild(el);
                items.push(el);
            });

            return { container, items };
        }

        function bindQuestionMediaErrors(root) {
            root.querySelectorAll('img.answer-gif').forEach(image => {
                if (image.dataset.mediaErrorBound === 'true') return;
                image.dataset.mediaErrorBound = 'true';
                image.addEventListener('error', () => {
                    if (!image.getAttribute('src') && image.dataset.postsSrc) return;
                    replaceUnavailablePostsMedia(image);
                });
            });
            root.querySelectorAll('video[data-media-url]').forEach(video => {
                if (video.dataset.mediaErrorBound === 'true') return;
                video.dataset.mediaErrorBound = 'true';
                video.addEventListener('error', () => {
                    if (!video.getAttribute('src') && video.dataset.postsSrc) return;
                    replaceUnavailablePostsMedia(video);
                });
            });
        }

        function buildStagedQuestions(questions, signal) {
            const container = document.createElement('div');
            container.className = 'posts-list posts-staging-list';
            const items = [];
            questions.forEach(q => {
                if (signal.aborted) throw createSubmissionsAbortError();
                const el = document.createElement('div');
                el.className = 'question-item';
                el.dataset.communityType = 'question';
                el.dataset.createdAt = String(q.created_at || '');
                el.dataset.submissionId = String(q.id || '');
                const answerHtml = q.answer ? `<p class="answer-text">${linkifyText(q.answer)}</p>` : '';
                el.innerHTML = `
                    <p class="question-text">"${escapeHtml(q.question)}"</p>
                    ${answerHtml}
                `;
                container.appendChild(el);
                items.push(el);
            });
            return { container, items };
        }

        function hasMoreSubmissionPages() {
            return Object.values(submissionFeeds).some(state => !state.done);
        }

        function disconnectPostsLoadMoreObserver() {
            postsLoadMoreObserver?.disconnect();
            postsLoadMoreObserver = null;
        }

        function bindProgressiveWallMediaErrors(root) {
            root?.querySelectorAll('.post-item > img, img.like-icon').forEach(image => {
                if (image.dataset.mediaErrorBound === 'true') return;
                image.dataset.mediaErrorBound = 'true';
                image.addEventListener('error', () => {
                    if (!image.getAttribute('src') && image.dataset.postsSrc) return;
                    replaceUnavailablePostsMedia(image);
                });
            });
            bindQuestionMediaErrors(root);
        }

        async function loadMoreCommunitySubmissions(openGeneration, signal, control) {
            if (signal.aborted || openGeneration !== postsOpenGeneration
                || !postsPopup?.classList.contains('active')) return;
            if (postsLoadMorePromise || !hasMoreSubmissionPages()) return;
            if (deferPanelLayout()) {
                postsPanelRenderPending ||= () => loadMoreCommunitySubmissions(openGeneration, signal, control);
                return;
            }
            // A keyboard user who pressed this keeps their place: focus moves
            // to the first newly pinned note once the wall re-renders.
            const hadFocus = document.activeElement === control;
            const pinnedBefore = new Set(Array.from(
                communityWallList?.querySelectorAll('[data-submission-id]') || [],
                item => `${item.dataset.communityType}:${item.dataset.submissionId}`
            ));
            control.disabled = true;
            control.classList.add('is-loading');
            control.textContent = 'pinning more...';

            const loadPromise = loadNextSubmissionBatch();
            postsLoadMorePromise = loadPromise;
            try {
                await loadPromise;
                if (signal.aborted || openGeneration !== postsOpenGeneration
                    || !postsPopup?.classList.contains('active')) {
                    throw createSubmissionsAbortError();
                }
                await renderCurrentSubmissions(openGeneration, signal);
                if (hadFocus && communityWallList) {
                    const firstNew = Array.from(communityWallList.querySelectorAll('[data-submission-id]'))
                        .filter(item => !pinnedBefore.has(`${item.dataset.communityType}:${item.dataset.submissionId}`))
                        .sort((left, right) => Number(left.getAttribute('aria-posinset'))
                            - Number(right.getAttribute('aria-posinset')))[0];
                    const focusTarget = firstNew || communityWallList.querySelector('.community-load-more')
                        || communityWallList;
                    if (!focusTarget.hasAttribute('tabindex')) focusTarget.setAttribute('tabindex', '-1');
                    focusTarget.focus({ preventScroll: true });
                }
            } catch (error) {
                if (error?.name === 'AbortError') return;
                console.error('Error fetching more public submissions:', error);
                if (control.isConnected) {
                    control.disabled = false;
                    control.classList.remove('is-loading');
                    control.textContent = 'couldn’t load more — retry';
                }
            } finally {
                if (postsLoadMorePromise === loadPromise) postsLoadMorePromise = null;
            }
        }

        function createPostsLoadMoreControl(openGeneration, signal) {
            if (!hasMoreSubmissionPages()) return null;
            const control = document.createElement('button');
            control.type = 'button';
            control.className = 'community-load-more';
            control.textContent = 'more pins...';
            control.addEventListener('click', () => {
                void loadMoreCommunitySubmissions(openGeneration, signal, control);
            });
            return control;
        }

        async function renderCurrentSubmissions(openGeneration, signal) {
            if (signal.aborted || openGeneration !== postsOpenGeneration
                || !postsPopup?.classList.contains('active')) {
                throw createSubmissionsAbortError();
            }
            if (deferPanelLayout()) {
                // Keep callers (and their keyboard handoff) waiting for the real
                // committed render, rather than focusing the old disabled DOM.
                return new Promise((resolve, reject) => {
                    const aborted = () => reject(createSubmissionsAbortError());
                    signal.addEventListener('abort', aborted, { once: true });
                    postsPanelRenderPending = () => {
                        signal.removeEventListener('abort', aborted);
                        return renderCurrentSubmissions(openGeneration, signal).then(resolve, reject);
                    };
                });
            }

            const wallScroller = communityScrollBody || postsContentEl;
            const wallScrollerRect = wallScroller?.getBoundingClientRect();
            const visibleAnchor = wallScrollerRect
                ? Array.from(communityWallList?.querySelectorAll('[data-submission-id]') || [])
                    .find(item => item.getBoundingClientRect().bottom > wallScrollerRect.top + 8)
                : null;
            const visibleAnchorId = String(visibleAnchor?.dataset.submissionId || '');
            const visibleAnchorOffset = visibleAnchor && wallScrollerRect
                ? visibleAnchor.getBoundingClientRect().top - wallScrollerRect.top
                : 0;

            const drawingsStage = buildStagedDrawings(preloadedSubmissions.drawings, signal);
            const questionsStage = buildStagedQuestions(preloadedSubmissions.questions, signal);
            const wallFragment = document.createDocumentFragment();
            const wallItems = [...drawingsStage.items, ...questionsStage.items]
                .sort((left, right) => {
                    const leftTime = Date.parse(left.dataset.createdAt || '') || 0;
                    const rightTime = Date.parse(right.dataset.createdAt || '') || 0;
                    if (rightTime !== leftTime) return rightTime - leftTime;
                    return String(right.dataset.submissionId || '')
                        .localeCompare(String(left.dataset.submissionId || ''));
                });
            const wallColumns = [0, 1].map(index => {
                const column = document.createElement('div');
                column.className = 'community-masonry-column';
                column.dataset.column = String(index + 1);
                return column;
            });
            wallItems.forEach((item, index) => {
                item.classList.add(`community-pin-${(index % 4) + 1}`);
                item.setAttribute('aria-posinset', String(index + 1));
                item.setAttribute('aria-setsize', String(wallItems.length));
                wallColumns[index % 2].appendChild(item);
            });
            if (wallItems.length) wallFragment.append(...wallColumns);

            disconnectPostsLoadMoreObserver();
            drawingLikesObserver?.disconnect();
            postsMediaObserver?.disconnect();
            drawingsList?.replaceChildren();
            questionsList?.replaceChildren();
            communityWallList?.classList.toggle('is-single', wallItems.length === 1);
            communityWallList?.replaceChildren(wallFragment);
            if (!wallItems.length && communityWallList) {
                communityWallList.innerHTML = submissionsStatusMarkup('nothing is pinned here yet ♡');
            }

            const loadMoreControl = createPostsLoadMoreControl(openGeneration, signal);
            if (loadMoreControl) communityWallList?.appendChild(loadMoreControl);

            if (visibleAnchorId && wallScroller && wallScrollerRect) {
                const nextAnchor = Array.from(
                    communityWallList?.querySelectorAll('[data-submission-id]') || []
                ).find(item => item.dataset.submissionId === visibleAnchorId);
                if (nextAnchor) {
                    const nextOffset = nextAnchor.getBoundingClientRect().top - wallScrollerRect.top;
                    wallScroller.scrollTop += nextOffset - visibleAnchorOffset;
                }
            }

            drawingsStage.items.forEach(item => {
                const drawingId = item.querySelector('.like-sticker')?.dataset.drawingId;
                if (!drawingId) return;
                if (drawingLikesObserver) drawingLikesObserver.observe(item);
                else initLikeSystem(item, drawingId);
            });
            bindProgressiveWallMediaErrors(communityWallList);
            observePostsMedia(communityWallList);
            syncPostsMediaPlayback();
            await settleCommittedPostsPaint(
                communityWallList,
                openGeneration,
                signal
            );
            hideSubmissionsLoadingState();

            if (loadMoreControl && 'IntersectionObserver' in window) {
                postsLoadMoreObserver = new IntersectionObserver(entries => {
                    if (!entries.some(entry => entry.isIntersecting)) return;
                    void loadMoreCommunitySubmissions(openGeneration, signal, loadMoreControl);
                }, {
                    root: communityScrollBody || postsContentEl,
                    rootMargin: '260px 0px'
                });
                postsLoadMoreObserver.observe(loadMoreControl);
            }
        }

        async function renderSubmissions(openGeneration, signal) {
            await loadNextSubmissionBatch();
            await renderCurrentSubmissions(openGeneration, signal);
        }

        clearRenderedSubmissionsCache = ({ preserveLoader = false } = {}) => {
            disconnectPostsLoadMoreObserver();
            postsLoadMorePromise = null;
            drawingLikesObserver?.disconnect();
            postsMediaObserver?.disconnect();
            drawingsList?.replaceChildren();
            questionsList?.replaceChildren();
            communityWallList?.replaceChildren();
            if (!preserveLoader) hideSubmissionsLoadingState();
        };

        // ===== LIKE SYSTEM =====
        const reactionIcons = {
            'happy': 'site-images/happy.png',
            'cool': 'site-images/cool.png',
            'meh': 'site-images/meh.png',
            'sad': 'site-images/sad.png'
        };
        const defaultReactionIcon = 'site-images/reactions.png';
        const reactionIconPreloads = new Map();
        let currentOpenPicker = null; // Track currently open picker
        let currentOpenPickerCleanup = null;
        let reactionPickerRequestRun = 0;
        const pendingReactionMutations = new Set();
        let lastClickTime = 0; // Prevent rapid-fire clicks
        let lastTouchReactionTime = 0;

        function getReactionIconVersion(icon) {
            return Number.parseInt(icon?.dataset.reactionVersion || '0', 10) || 0;
        }

        function bumpReactionIconVersion(icon) {
            const version = getReactionIconVersion(icon) + 1;
            if (icon) icon.dataset.reactionVersion = String(version);
            return version;
        }

        function preloadReactionIcon(url) {
            if (!url) return Promise.resolve(false);
            if (reactionIconPreloads.has(url)) return reactionIconPreloads.get(url);
            const promise = new Promise(resolve => {
                const image = new Image();
                let settled = false;
                const finish = ready => {
                    if (settled) return;
                    settled = true;
                    window.clearTimeout(timeoutId);
                    image.onload = null;
                    image.onerror = null;
                    if (!ready || typeof image.decode !== 'function') {
                        resolve(Boolean(ready));
                        return;
                    }
                    let decodeSettled = false;
                    const finishDecode = decoded => {
                        if (decodeSettled) return;
                        decodeSettled = true;
                        window.clearTimeout(decodeTimer);
                        resolve(decoded);
                    };
                    const decodeTimer = window.setTimeout(() => finishDecode(false), 1500);
                    image.decode().then(
                        () => finishDecode(true),
                        () => finishDecode(false)
                    );
                };
                const timeoutId = window.setTimeout(() => finish(false), 3000);
                image.onload = () => finish(Boolean(image.naturalWidth));
                image.onerror = () => finish(false);
                image.src = url;
                if (image.complete) {
                    Promise.resolve().then(() => finish(Boolean(image.naturalWidth)));
                }
            });
            reactionIconPreloads.set(url, promise);
            promise.then(ready => {
                if (!ready && reactionIconPreloads.get(url) === promise) {
                    reactionIconPreloads.delete(url);
                }
            });
            return promise;
        }

        async function setReactionIconWhenReady(icon, url, expectedVersion) {
            if (!icon?.isConnected || !url || getReactionIconVersion(icon) !== expectedVersion) {
                return false;
            }
            const currentIsFallback = String(icon.getAttribute('src') || '')
                .startsWith('data:image/svg+xml');
            if (url === defaultReactionIcon && currentIsFallback) return true;
            if (icon.getAttribute('src') === url) return true;
            const ready = await preloadReactionIcon(url);
            if (!icon.isConnected || getReactionIconVersion(icon) !== expectedVersion) {
                return false;
            }
            if (!ready) {
                const fallbackSource = String(icon.dataset.postsSrc || '');
                if (url === defaultReactionIcon
                    && fallbackSource.startsWith('data:image/svg+xml')) {
                    icon.src = fallbackSource;
                    return true;
                }
                return false;
            }
            icon.src = url;
            return true;
        }

        async function initLikeSystem(drawingElement, drawingId) {
            const likeSticker = drawingElement.querySelector('.like-sticker');
            const likeButton = likeSticker.querySelector('.like-button');
            const likeIcon = likeButton.querySelector('.like-icon');
            
            // Set up click and touch handlers for mobile compatibility
            const handleReactionClick = async (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'click' && Date.now() - lastTouchReactionTime < 500) {
                    return;
                }
                
                // Prevent double-tap zoom on mobile
                if (e.type === 'touchstart') {
                    e.preventDefault();
                    lastTouchReactionTime = Date.now();
                }
                // Prevent rapid-fire clicks (debounce)
                const now = Date.now();
                if (now - lastClickTime < 300) {
                    return;
                }
                lastClickTime = now;
                playUiSound('tap');
                bumpReactionIconVersion(likeIcon);
                
                // Check if this picker is already open
                const existingPicker = document.querySelector('.reaction-picker');
                if (existingPicker && existingPicker.dataset.drawingId === drawingId) {
                    // Close this picker
                    closeReactionPicker();
                    return;
                }
                
                // Close any other open picker first
                if (currentOpenPicker) {
                    closeReactionPicker();
                }
                
                const requestRun = ++reactionPickerRequestRun;
                const openGeneration = postsOpenGeneration;
                if (!likeButton.isConnected || !postsPopup?.classList.contains('active')) return;
                // Owner report (2026-12-02): the picker lagged behind the tap
                // because it waited for the visitor lookup and a database
                // read first. Open it now; that read only marks the visitor's
                // own reaction, and choosing a face re-checks it anyway.
                showReactionPickerInternal(likeButton, drawingId, null, likeIcon, null);
                const picker = currentOpenPicker;
                try {
                    const ipAddress = await getVisitorIdentity();
                    const { data: existingLike, error: checkError } = await withSubmitDeadline(
                        window.supabase.from('drawing_likes')
                            .select('*')
                            .eq('drawing_id', drawingId)
                            .eq('ip_address', ipAddress)
                            .maybeSingle(), 10000
                    );
                    if (requestRun !== reactionPickerRequestRun
                        || openGeneration !== postsOpenGeneration
                        || currentOpenPicker !== picker || !picker?.isConnected) return;
                    if (checkError && checkError.code !== 'PGRST116') throw checkError;
                    const mine = String(existingLike?.reaction_type || '');
                    picker.querySelectorAll('.reaction-option').forEach(option => {
                        if (option.dataset.reaction === mine) option.classList.add('current-reaction');
                    });
                } catch (error) {
                    console.error("Error checking existing like:", error);
                }
            };

            // Add both click and touch event listeners
            likeButton.addEventListener('click', handleReactionClick);
            likeButton.addEventListener('touchstart', handleReactionClick, { passive: false });
            // Delayed reads must not pull focus back after the visitor moved on.
            likeButton.addEventListener('keydown', async (e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                const generation = postsOpenGeneration;
                const focusOwner = document.activeElement;
                const opening = handleReactionClick(e);
                const requestRun = reactionPickerRequestRun;
                await opening;
                if (generation !== postsOpenGeneration || requestRun !== reactionPickerRequestRun
                    || !postsPopup?.classList.contains('active') || !likeButton.isConnected
                    || focusOwner !== likeButton || document.activeElement !== focusOwner
                    || currentOpenPicker?.dataset.drawingId !== drawingId) return;
                currentOpenPicker.querySelector('.reaction-option')?.focus({ preventScroll: true });
            });

            // The pin must be tappable as soon as the atomically prepared
            // card appears. Its count/icon can update independently when the
            // likes query finishes instead of blocking event binding.
            void loadDrawingLikes(drawingId, likeIcon);
        }

        // Pins that scroll into view together share one likes query instead
        // of one request (and one CORS preflight) each.
        const pendingDrawingLikes = new Map();
        let drawingLikesBatchTimer = 0;

        function fetchDrawingLikesBatched(drawingId) {
            return new Promise(resolve => {
                const key = String(drawingId);
                if (!pendingDrawingLikes.has(key)) pendingDrawingLikes.set(key, []);
                pendingDrawingLikes.get(key).push(resolve);
                if (!drawingLikesBatchTimer) {
                    drawingLikesBatchTimer = window.setTimeout(flushDrawingLikesBatch, 30);
                }
            });
        }

        async function flushDrawingLikesBatch() {
            drawingLikesBatchTimer = 0;
            const batch = new Map(pendingDrawingLikes);
            pendingDrawingLikes.clear();
            const ids = Array.from(batch.keys());
            const settle = (id, result) => batch.get(id).forEach(resolve => resolve(result));
            try {
                const query = window.supabase.from('drawing_likes').select('drawing_id,reaction_type');
                if (typeof query.in !== 'function') {
                    // The offline stand-in client: nothing to count.
                    ids.forEach(id => settle(id, { data: [], error: null }));
                    return;
                }
                const { data, error } = await query.in('drawing_id', ids);
                if (error) throw error;
                const byDrawing = new Map(ids.map(id => [id, []]));
                (data || []).forEach(row => byDrawing.get(String(row.drawing_id))?.push(row));
                ids.forEach(id => settle(id, { data: byDrawing.get(id), error: null }));
            } catch (error) {
                ids.forEach(id => settle(id, { data: null, error }));
            }
        }

        async function loadDrawingLikes(drawingId, likeIconElement) {
            const expectedVersion = getReactionIconVersion(likeIconElement);
            try {
                const { data: likes, error } = await fetchDrawingLikesBatched(drawingId);
                
                if (error) throw error;
                
                // Update icon to show most common reaction or default
                if (likes.length > 0) {
                    const reactionCounts = {};
                    likes.forEach(like => {
                        reactionCounts[like.reaction_type] = (reactionCounts[like.reaction_type] || 0) + 1;
                    });
                    
                    const mostCommonReaction = Object.keys(reactionCounts).reduce((a, b) => 
                        reactionCounts[a] > reactionCounts[b] ? a : b
                    );
                    
                    await setReactionIconWhenReady(
                        likeIconElement,
                        reactionIcons[mostCommonReaction],
                        expectedVersion
                    );
                } else {
                    await setReactionIconWhenReady(
                        likeIconElement,
                        defaultReactionIcon,
                        expectedVersion
                    );
                }
            } catch (error) {
                console.error("Error loading likes:", error);
            }
        }

        function showReactionPickerInternal(likeButton, drawingId, ipAddress, likeIconElement, currentReaction = null) {
            // Create reaction picker overlay
            const generation = postsOpenGeneration;
            const requestRun = reactionPickerRequestRun;
            let entranceTimer = 0;
            let outsideTimer = 0;
            const picker = document.createElement('div');
            picker.className = 'reaction-picker';
            picker.dataset.drawingId = drawingId;
            picker.innerHTML = `
                <div class="reaction-options">
                    <div class="reaction-option" data-reaction="happy" role="button" tabindex="0">
                        <img src="site-images/happy.png" alt="Happy" width="96" height="94" decoding="async">
                        <span class="reaction-count">0</span>
                    </div>
                    <div class="reaction-option" data-reaction="cool" role="button" tabindex="0">
                        <img src="site-images/cool.png" alt="Cool" width="96" height="94" decoding="async">
                        <span class="reaction-count">0</span>
                    </div>
                    <div class="reaction-option" data-reaction="meh" role="button" tabindex="0">
                        <img src="site-images/meh.png" alt="Meh" width="96" height="94" decoding="async">
                        <span class="reaction-count">0</span>
                    </div>
                    <div class="reaction-option" data-reaction="sad" role="button" tabindex="0">
                        <img src="site-images/sad.png" alt="Sad" width="96" height="94" decoding="async">
                        <span class="reaction-count">0</span>
                    </div>
                </div>
            `;
            
            // Position picker centered within the canvas boundaries
            const drawingElement = likeButton.closest('.post-item');
            const drawingRect = drawingElement.getBoundingClientRect();
            
            // Center the picker horizontally, keep it at the bottom
            const pickerWidth = 112;
            const pickerHeight = 35;
            
            // Center horizontally, position at bottom
            let left = (drawingRect.width - pickerWidth) / 2;
            const top = drawingRect.height - pickerHeight - 10; // 10px from bottom
            
            // Ensure picker stays within canvas boundaries
            if (left < 5) left = 5;
            if (left + pickerWidth > drawingRect.width - 5) {
                left = drawingRect.width - pickerWidth - 5;
            }
            
            // Only the measured spot is inline; the look and motion live in CSS.
            picker.style.left = `${left}px`;
            picker.style.top = `${top}px`;
            
            // Append to the drawing element instead of body
            drawingElement.appendChild(picker);
            currentOpenPicker = picker;
            if (currentOpenPickerCleanup) {
                currentOpenPickerCleanup();
                currentOpenPickerCleanup = null;
            }
            
            // A close during the delay must not hide the restored pin again.
            entranceTimer = window.setTimeout(() => {
                entranceTimer = 0;
                if (currentOpenPicker !== picker || !picker.isConnected
                    || generation !== postsOpenGeneration || requestRun !== reactionPickerRequestRun
                    || !postsPopup?.classList.contains('active')) return;
                // Reset all other buttons first
                const allButtons = document.querySelectorAll('.like-button');
                allButtons.forEach(button => {
                    if (button !== likeButton) button.classList.remove('is-rolled-away');
                });
                // The heart rolls away and the picker springs in (CSS owns both).
                likeButton.classList.add('is-rolled-away');
                picker.classList.add('is-open');
            }, 50);
            
            // Load and display reaction counts
            loadReactionCounts(drawingId, picker, currentReaction);
            
            // Add click and touch handlers for reactions
            picker.querySelectorAll('.reaction-option').forEach(option => {
                const handleReactionOptionClick = async (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.type === 'click' && Date.now() - lastTouchReactionTime < 500) {
                        return;
                    }
                    
                    // Prevent double-tap zoom on mobile
                    if (e.type === 'touchstart') {
                        e.preventDefault();
                        lastTouchReactionTime = Date.now();
                    }
                    
                    const reaction = option.dataset.reaction;
                    if (pendingReactionMutations.has(drawingId)) return;
                    pendingReactionMutations.add(drawingId);
                    playUiSound('tap');
                    try {
                        // Check if user already has this reaction
                        const ipAddress = await getVisitorIdentity();

                        const { data: existingLike, error: checkError } = await withSubmitDeadline(
                            window.supabase.from('drawing_likes')
                                .select('*')
                                .eq('drawing_id', drawingId)
                                .eq('ip_address', ipAddress)
                                .maybeSingle(), 10000
                        );
                        if (checkError && checkError.code !== 'PGRST116') throw checkError;
                        // Leaving the picker before its read completes cancels
                        // the intent; never write from a detached/closed card.
                        if (currentOpenPicker !== picker || !likeButton.isConnected) return;

                        if (existingLike && existingLike.reaction_type === reaction) {
                            // User clicked same reaction - remove it (undo)
                            await removeLike(drawingId, ipAddress, likeIconElement);
                        } else {
                            // Add new reaction or change existing one (overwrite)
                            if (existingLike) {
                                // Update existing reaction
                                await updateLike(drawingId, ipAddress, reaction, likeIconElement);
                            } else {
                                // Add new reaction
                                await addLike(drawingId, ipAddress, reaction, likeIconElement);
                            }
                        }
                    } catch (error) {
                        console.error("Error checking reaction:", error);
                        if (picker.isConnected) showSubmitPopup("Couldn't save reaction. Please try again.");
                    } finally {
                        pendingReactionMutations.delete(drawingId);
                        if (currentOpenPicker === picker) closeReactionPicker();
                    }
                };
                
                // Add both click and touch event listeners
                option.addEventListener('click', handleReactionOptionClick);
                option.addEventListener('touchstart', handleReactionOptionClick, { passive: false });
                option.addEventListener('keydown', async (e) => {
                    if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        closeReactionPicker();
                        likeButton.focus({ preventScroll: true });
                        return;
                    }
                    if (e.key !== 'Enter' && e.key !== ' ') return;
                    const generation = postsOpenGeneration;
                    const requestRun = reactionPickerRequestRun;
                    const focusOwner = document.activeElement;
                    let focusMoved = focusOwner !== option;
                    const trackFocus = event => { if (event.target !== focusOwner) focusMoved = true; };
                    document.addEventListener('focusin', trackFocus);
                    try {
                        await handleReactionOptionClick(e);
                    } finally {
                        document.removeEventListener('focusin', trackFocus);
                    }
                    if (!focusMoved && generation === postsOpenGeneration
                        && reactionPickerRequestRun === requestRun + 1 && !currentOpenPicker
                        && postsPopup?.classList.contains('active') && likeButton.isConnected) {
                        likeButton.focus({ preventScroll: true });
                    }
                });
            });
            
            // Close picker when clicking outside
            let outsideClickHandler = null;
            const cleanupPickerListeners = () => {
                window.clearTimeout(entranceTimer);
                window.clearTimeout(outsideTimer);
                if (outsideClickHandler) {
                    document.removeEventListener('click', outsideClickHandler);
                }
                document.removeEventListener('scroll', scrollHandler, true);
            };

            outsideTimer = window.setTimeout(() => {
                outsideTimer = 0;
                if (currentOpenPicker !== picker) return;
                outsideClickHandler = (e) => {
                    if (!picker.contains(e.target) && !likeButton.contains(e.target)) {
                        closeReactionPicker();
                    }
                };
                document.addEventListener('click', outsideClickHandler);
            }, 100);
            
            // Close picker on scroll
            const scrollHandler = () => {
                closeReactionPicker();
            };
            document.addEventListener('scroll', scrollHandler, { capture: true, passive: true });
            currentOpenPickerCleanup = cleanupPickerListeners;
        }

        function closeReactionPicker() {
            reactionPickerRequestRun += 1;
            if (currentOpenPickerCleanup) {
                currentOpenPickerCleanup();
                currentOpenPickerCleanup = null;
            }
            if (currentOpenPicker && currentOpenPicker.parentElement) {
                // Find the original like button
                const drawingId = currentOpenPicker.dataset.drawingId;
                const originalButton = document.querySelector(`[data-drawing-id="${drawingId}"] .like-button`);
                
                originalButton?.classList.remove('is-rolled-away');
                    
                    // Remove picker immediately
                    currentOpenPicker.parentElement.removeChild(currentOpenPicker);
                    currentOpenPicker = null;
            }
            
            // Always reset all buttons to normal state
            const allButtons = document.querySelectorAll('.like-button');
            allButtons.forEach(button => button.classList.remove('is-rolled-away'));
        }
        closeActiveReactionPicker = closeReactionPicker;

        async function loadReactionCounts(drawingId, picker, currentReaction) {
            try {
                const { data: likes, error } = await withSubmitDeadline(window.supabase
                    .from('drawing_likes')
                    .select('reaction_type')
                    .eq('drawing_id', drawingId), 10000);
                
                if (error) throw error;
                
                // Count each reaction type
                const reactionCounts = {};
                likes.forEach(like => {
                    reactionCounts[like.reaction_type] = (reactionCounts[like.reaction_type] || 0) + 1;
                });
                
                // Update display
                picker.querySelectorAll('.reaction-option').forEach(option => {
                    const reaction = option.dataset.reaction;
                    const count = reactionCounts[reaction] || 0;
                    const countElement = option.querySelector('.reaction-count');
                    
                    // Only show count if greater than 0
                    if (count > 0) {
                        countElement.textContent = count;
                        countElement.style.display = 'flex';
                    } else {
                        countElement.style.display = 'none';
                    }
                    
                    // Highlight current user's reaction
                    if (currentReaction === reaction) {
                        option.classList.add('current-reaction');
                    }
                });
            } catch (error) {
                console.error("Error loading reaction counts:", error);
            }
        }

        async function addLike(drawingId, ipAddress, reactionType, likeIconElement) {
            try {
                const { error } = await withSubmitDeadline(window.supabase
                    .from('drawing_likes')
                    .insert([{
                        drawing_id: drawingId,
                        reaction_type: reactionType,
                        ip_address: ipAddress
                    }]), 20000);
                
                if (error) throw error;
                
                // Update UI with animation
                const iconVersion = bumpReactionIconVersion(likeIconElement);
                await setReactionIconWhenReady(
                    likeIconElement,
                    reactionIcons[reactionType],
                    iconVersion
                );
                
                // Facebook-like animation
                animateLikeButton(likeIconElement);
                
            } catch (error) {
                console.error("Error adding like:", error);
                showSubmitPopup("Failed to add reaction. Please try again.");
            }
        }

        async function updateLike(drawingId, ipAddress, newReactionType, likeIconElement) {
            try {
                const { error } = await withSubmitDeadline(window.supabase
                    .from('drawing_likes')
                    .update({ reaction_type: newReactionType })
                    .eq('drawing_id', drawingId)
                    .eq('ip_address', ipAddress), 20000);
                
                if (error) throw error;
                
                // Update UI with animation
                const iconVersion = bumpReactionIconVersion(likeIconElement);
                await setReactionIconWhenReady(
                    likeIconElement,
                    reactionIcons[newReactionType],
                    iconVersion
                );
                
                // Facebook-like animation
                animateLikeButton(likeIconElement);
                
            } catch (error) {
                console.error("Error updating like:", error);
                showSubmitPopup("Failed to update reaction. Please try again.");
            }
        }

        async function removeLike(drawingId, ipAddress, likeIconElement) {
            try {
                const { error } = await withSubmitDeadline(window.supabase
                    .from('drawing_likes')
                    .delete()
                    .eq('drawing_id', drawingId)
                    .eq('ip_address', ipAddress), 20000);
                
                if (error) throw error;
                
                // Reset icon if no likes left
                const { data: remainingLikes } = await withSubmitDeadline(window.supabase
                    .from('drawing_likes')
                    .select('reaction_type')
                    .eq('drawing_id', drawingId), 20000);
                
                if (!remainingLikes?.length) {
                    const iconVersion = bumpReactionIconVersion(likeIconElement);
                    await setReactionIconWhenReady(
                        likeIconElement,
                        defaultReactionIcon,
                        iconVersion
                    );
                } else {
                    // Update to most common remaining reaction
                    const reactionCounts = {};
                    remainingLikes.forEach(like => {
                        reactionCounts[like.reaction_type] = (reactionCounts[like.reaction_type] || 0) + 1;
                    });
                    const mostCommonReaction = Object.keys(reactionCounts).reduce((a, b) => 
                        reactionCounts[a] > reactionCounts[b] ? a : b
                    );
                    const iconVersion = bumpReactionIconVersion(likeIconElement);
                    await setReactionIconWhenReady(
                        likeIconElement,
                        reactionIcons[mostCommonReaction],
                        iconVersion
                    );
                }
                
            } catch (error) {
                console.error("Error removing like:", error);
                showSubmitPopup("Failed to remove reaction. Please try again.");
            }
        }

        function animateLikeButton(iconElement) {
            // A quick tilted pop; .like-icon.is-popping in styles.css.
            iconElement.classList.add('is-popping');
            setTimeout(() => iconElement.classList.remove('is-popping'), 300);
        }

        initPostsSystem();
    }
});

/* Match Safari edge colors to the loading, entry, and main screens. */
(() => {
    const root = document.documentElement;
    const palettes = {
        loading: ['#ffeef6', '#fff7fb'],
        // Measured under the entry blur, which darkens the screen edges.
        entry: ['#eed7e2', '#fbedf5'],
        main: ['#fcf1f7', '#fcf1f7'],
    };
    let pending = 0;

    function mix(a, b, progress) {
        const rgb = color => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
        const from = rgb(a);
        const to = rgb(b);
        return '#' + from.map((value, i) => Math.round(value * (1 - progress) + to[i] * progress)
            .toString(16).padStart(2, '0')).join('');
    }

    function update() {
        pending = 0;
        const loader = document.getElementById('loading-screen');
        const popup = document.getElementById('popup');
        const loading = loader && getComputedStyle(loader).display !== 'none';
        const entry = popup && getComputedStyle(popup).display !== 'none';
        const screen = loading ? 'loading' : entry ? 'entry' : 'main';
        const alpha = loading ? Number(getComputedStyle(loader).opacity) : 0;
        const base = palettes[entry ? 'entry' : 'main'];
        const colors = loading
            ? [mix(base[0], palettes.loading[0], alpha), mix(base[1], palettes.loading[1], alpha)]
            : palettes[screen];

        if (root.dataset.siteScreen !== screen) {
            root.dataset.siteScreen = screen;
            document.querySelector('meta[name="theme-color"]')?.setAttribute('content', palettes[screen][0]);
        }
        root.style.setProperty('--screen-top', colors[0]);
        root.style.setProperty('--screen-bottom', colors[1]);
        if (loading && loader.style.opacity === '0' && alpha > 0) {
            pending = requestAnimationFrame(update);
        }
    }

    function schedule() {
        if (!pending) pending = requestAnimationFrame(update);
    }
    const observer = new MutationObserver(schedule);
    for (const id of ['loading-screen', 'popup']) {
        const element = document.getElementById(id);
        if (element) observer.observe(element, { attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
    }
    document.addEventListener('transitionend', schedule);
    window.addEventListener('pageshow', schedule);
    update();
})();
