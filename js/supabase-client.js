/**
 * ============================================================================
 * SHARED SUPABASE CLIENT & VIDEO MEDIA UTILITIES
 * Dự án: Portfolio ThS. Đạo diễn Trần Hoà Yên (https://hoayendirector.com)
 * Tương thích: @supabase/supabase-js v2.121.0+ (sb_publishable_...)
 * ============================================================================
 */

(function () {
  let cachedConfig = null;
  let configPromise = null;
  let supabaseInstance = null;

  async function resolvePortfolioConfig() {
    if (cachedConfig && cachedConfig.supabaseUrl && cachedConfig.supabasePublishableKey) {
      return cachedConfig;
    }

    const buildCfg = window.__PORTFOLIO_CONFIG__ || {};
    if (buildCfg.supabaseUrl && buildCfg.supabasePublishableKey) {
      cachedConfig = {
        supabaseUrl: String(buildCfg.supabaseUrl).trim(),
        supabasePublishableKey: String(buildCfg.supabasePublishableKey).trim(),
        r2PublicUrl: String(buildCfg.r2PublicUrl || 'https://media.hoayendirector.com')
          .trim()
          .replace(/\/+$/, ''),
        r2BucketName: String(buildCfg.r2BucketName || 'hoayen-media').trim(),
        r2Configured: true
      };
      return cachedConfig;
    }

    if (!configPromise) {
      configPromise = fetch('/api/config', { cache: 'no-store' })
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        })
        .then((data) => {
          cachedConfig = {
            supabaseUrl: String(data.supabaseUrl || buildCfg.supabaseUrl || '').trim(),
            supabasePublishableKey: String(
              data.supabasePublishableKey || buildCfg.supabasePublishableKey || ''
            ).trim(),
            r2PublicUrl: String(
              data.r2PublicUrl || buildCfg.r2PublicUrl || 'https://media.hoayendirector.com'
            )
              .trim()
              .replace(/\/+$/, ''),
            r2BucketName: String(
              data.r2BucketName || buildCfg.r2BucketName || 'hoayen-media'
            ).trim(),
            r2Configured: Boolean(data.r2Configured)
          };
          return cachedConfig;
        })
        .catch(() => {
          cachedConfig = {
            supabaseUrl: String(buildCfg.supabaseUrl || '').trim(),
            supabasePublishableKey: String(buildCfg.supabasePublishableKey || '').trim(),
            r2PublicUrl: String(buildCfg.r2PublicUrl || 'https://media.hoayendirector.com')
              .trim()
              .replace(/\/+$/, ''),
            r2BucketName: String(buildCfg.r2BucketName || 'hoayen-media').trim(),
            r2Configured: false
          };
          return cachedConfig;
        })
        .finally(() => {
          configPromise = null;
        });
    }

    return configPromise;
  }

  async function getSupabaseClient() {
    if (supabaseInstance) return supabaseInstance;

    const cfg = await resolvePortfolioConfig();
    if (!cfg.supabaseUrl || !cfg.supabasePublishableKey) {
      return null;
    }

    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      console.error('Chưa nạp thư viện @supabase/supabase-js.');
      return null;
    }

    supabaseInstance = window.supabase.createClient(
      cfg.supabaseUrl,
      cfg.supabasePublishableKey,
      {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          storageKey: 'thy_portfolio_supabase_auth'
        }
      }
    );

    return supabaseInstance;
  }

  /**
   * Nhận diện nguồn Video: Cloudflare R2 / HTML5 (.mp4, .webm, .mov), YouTube hoặc Vimeo
   */
  function parseVideoSource(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') {
      return { type: 'none', url: '' };
    }
    const url = rawUrl.trim();
    if (!url) return { type: 'none', url: '' };

    // 1. Kiểm tra YouTube (watch?v=, youtu.be/, embed/, shorts/, live/)
    const ytMatch = url.match(
      /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i
    );
    if (ytMatch && ytMatch[1]) {
      const videoId = ytMatch[1];
      return {
        type: 'youtube',
        url,
        videoId,
        embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?rel=0&modestbranding=1&playsinline=1`,
        autoplayEmbedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&mute=0&rel=0&modestbranding=1&playsinline=1`,
        thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
      };
    }

    // 2. Kiểm tra Vimeo (vimeo.com/{id} hoặc player.vimeo.com/video/{id})
    const vimeoMatch = url.match(
      /(?:vimeo\.com\/(?:video\/|channels\/[^/?#]+\/|groups\/[^/?#]+\/videos\/)?|player\.vimeo\.com\/video\/)(\d+)/i
    );
    if (vimeoMatch && vimeoMatch[1]) {
      const videoId = vimeoMatch[1];
      return {
        type: 'vimeo',
        url,
        videoId,
        embedUrl: `https://player.vimeo.com/video/${videoId}?dnt=1`,
        autoplayEmbedUrl: `https://player.vimeo.com/video/${videoId}?autoplay=1&muted=0&dnt=1`,
        thumbnailUrl: ''
      };
    }

    // 3. Video trực tiếp từ Cloudflare R2 (https://media.hoayendirector.com/...) hoặc file HTML5 video (.mp4, .webm, .mov...)
    const isR2 = /media\.hoayendirector\.com|\.r2\.dev/i.test(url);
    const hasVideoExt = /\.(mp4|webm|mov|m4v|ogv)(\?|#|$)/i.test(url);
    if (isR2 || hasVideoExt) {
      return {
        type: 'html5',
        url,
        src: url,
        isR2
      };
    }

    // Đường dẫn video trực tiếp khác (stream URL không đuôi)
    return {
      type: 'html5',
      url,
      src: url,
      isR2: false
    };
  }

  function detectDbVideoType(rawUrl) {
    const parsed = parseVideoSource(rawUrl);
    if (parsed.type === 'none') return 'none';
    if (parsed.type === 'youtube') return 'youtube';
    if (parsed.type === 'vimeo') return 'external';
    if (parsed.isR2 || /\.(mp4|webm|mov|m4v|ogv)(\?|#|$)/i.test(parsed.url)) return 'r2';
    return 'external';
  }

  window.PortfolioSupabase = {
    resolvePortfolioConfig,
    getSupabaseClient,
    parseVideoSource,
    detectDbVideoType
  };
})();
