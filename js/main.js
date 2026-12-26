/**
 * ============================================================================
 * PORTFOLIO CÁ NHÂN — THS. ĐẠO DIỄN TRẦN HOÀ YÊN
 * File: js/main.js (Supabase Database + Cloudflare R2 Media Streaming)
 * Chủ đề: Cinematic Editorial & Stage Art
 * ============================================================================
 * Nguồn dữ liệu chính:
 *   - Supabase PostgreSQL: site_profile, project_categories, projects, posts
 *   - Cloudflare R2 CDN:   https://media.hoayendirector.com/... (Video .mp4 & Ảnh)
 *   - Fallback an toàn:    ./content/*.json (khi bảng Supabase chưa khởi tạo)
 * ============================================================================
 */

let PORTFOLIO_CATEGORIES = [];
let PORTFOLIO_DATA = [];
let POSTS_LIST = [];
let PROFILE_DATA = null;
let DIRECTOR_EMAIL = 'yentran.3866@gmail.com';

let activeCategory = 'all';
let currentModalProjectId = null;
let heroVideoObserver = null;
let cardVideoObserver = null;
let isAnyDetailModalOpen = false;
let isHeroIntersecting = true;
let activeHeroBgVideos = [];
const visiblePreviewVideos = new Set();

// ============================================================================
// INITIALIZATION
// ============================================================================
document.addEventListener('DOMContentLoaded', async () => {
  initNavbarAndScrollProgress();
  initMobileMenu();
  initScrollReveal();
  initModalEvents();
  initPostModalEvents();
  initShowreelModalEvents();
  initCopyEmailButton();
  initVisibilityResumeEvents();

  await loadCmsContent();
});

async function fetchJsonNoCache(path) {
  const sep = path.includes('?') ? '&' : '?';
  const res = await fetch(`${path}${sep}t=${Date.now()}`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status} when fetching ${path}`);
  return res.json();
}

function parseVideo(url) {
  if (window.PortfolioSupabase?.parseVideoSource) {
    return window.PortfolioSupabase.parseVideoSource(resolveMediaUrl(url));
  }
  return { type: 'none', url: '' };
}

/**
 * Nạp dữ liệu trực tiếp từ Supabase Database; tự động fallback sang ./content/*.json
 * nếu Supabase chưa được nhập dữ liệu để website không bao giờ bị trống nội dung.
 */
async function loadCmsContent() {
  let loadedFromSupabase = false;

  try {
    const supabase = await window.PortfolioSupabase?.getSupabaseClient();
    if (supabase) {
      const [profRes, catRes, projRes, postsRes] = await Promise.all([
        supabase.from('site_profile').select('*').eq('id', 'main').maybeSingle(),
        supabase
          .from('project_categories')
          .select('*')
          .order('sort_order', { ascending: true }),
        supabase
          .from('projects')
          .select('*')
          .eq('published', true)
          .order('sort_order', { ascending: true })
          .order('id', { ascending: true }),
        supabase
          .from('posts')
          .select('*')
          .eq('published', true)
          .order('sort_order', { ascending: true })
          .order('published_date', { ascending: false })
      ]);

      const hasProfile = !profRes.error && profRes.data;
      const hasProjects = !projRes.error && Array.isArray(projRes.data) && projRes.data.length > 0;
      const hasPosts = !postsRes.error && Array.isArray(postsRes.data) && postsRes.data.length > 0;

      if (hasProfile || hasProjects || hasPosts) {
        loadedFromSupabase = true;

        if (hasProfile) {
          const row = profRes.data;
          PROFILE_DATA = {
            siteMeta: row.site_meta || {},
            hero: row.hero || {},
            about: row.about || {},
            academicLeadership: row.academic_leadership || {},
            contact: row.contact || {},
            portfolioHeader: row.portfolio_header || {},
            postsHeader: row.posts_header || {}
          };
          hydrateProfile(PROFILE_DATA);

          if (row.portfolio_header) {
            setText('cms-portfolio-title', row.portfolio_header.sectionTitle);
            setText('cms-portfolio-subtitle', row.portfolio_header.sectionSubtitle);
          }
          if (row.posts_header) {
            setText('cms-posts-title', row.posts_header.sectionTitle);
            setText('cms-posts-subtitle', row.posts_header.sectionSubtitle);
          }
        }

        const rawCats = !catRes.error && Array.isArray(catRes.data) ? catRes.data : [];
        PORTFOLIO_CATEGORIES = rawCats.length
          ? rawCats.map((c) => ({
              id: c.id,
              label: c.label,
              fullTitle: c.full_title || c.label
            }))
          : [{ id: 'all', label: 'Tất cả tác phẩm', fullTitle: 'Toàn bộ Dự án Tiêu biểu' }];

        if (!PORTFOLIO_CATEGORIES.some((c) => c.id === 'all')) {
          PORTFOLIO_CATEGORIES.unshift({
            id: 'all',
            label: 'Tất cả tác phẩm',
            fullTitle: 'Toàn bộ Dự án Tiêu biểu'
          });
        }

        PORTFOLIO_DATA = (!projRes.error && Array.isArray(projRes.data) ? projRes.data : []).map(
          (p) => ({
            id: p.id,
            code: p.code,
            category: p.category_id,
            categoryName: p.category_name,
            title: p.title,
            role: p.role,
            organization: p.organization,
            format: p.format,
            image: p.image_url,
            imagePlaceholderNote: p.image_note,
            videoUrl: p.video_url || '',
            videoType: p.video_type || 'none',
            summary: p.summary,
            description: p.description,
            highlights: Array.isArray(p.highlights) ? p.highlights : []
          })
        );

        setText('cms-mobile-project-count', String(PORTFOLIO_DATA.length));
        initFilterTabs();
        renderPortfolioGrid('all', false);

        POSTS_LIST = (!postsRes.error && Array.isArray(postsRes.data) ? postsRes.data : []).map(
          (post) => ({
            id: post.id,
            slug: post.slug,
            title: post.title,
            date: post.published_date,
            category: post.category,
            readTime: post.read_time,
            coverImage: post.cover_image,
            videoUrl: post.video_url || '',
            excerpt: post.excerpt,
            published: post.published !== false,
            content: post.content
          })
        );
        renderPostsGrid(POSTS_LIST);
      }
    }
  } catch (err) {
    console.warn('Đang sử dụng dữ liệu tĩnh dự phòng:', err?.message || err);
  }

  if (loadedFromSupabase) return;

  // Fallback sang dữ liệu tĩnh ./content/*.json khi bảng Supabase chưa được Import
  const [profileRes, projectsRes, postsRes] = await Promise.allSettled([
    fetchJsonNoCache('./content/profile.json'),
    fetchJsonNoCache('./content/projects.json'),
    fetchJsonNoCache('./content/posts.json')
  ]);

  if (profileRes.status === 'fulfilled' && profileRes.value) {
    PROFILE_DATA = profileRes.value;
    hydrateProfile(PROFILE_DATA);
  }

  if (projectsRes.status === 'fulfilled' && projectsRes.value) {
    const data = projectsRes.value;
    PORTFOLIO_CATEGORIES = Array.isArray(data.categories) ? data.categories : [];
    PORTFOLIO_DATA = Array.isArray(data.projects) ? data.projects : [];

    setText('cms-portfolio-title', data.sectionTitle);
    setText('cms-portfolio-subtitle', data.sectionSubtitle);
    setText('cms-mobile-project-count', String(PORTFOLIO_DATA.length));

    initFilterTabs();
    renderPortfolioGrid('all', false);
  }

  if (postsRes.status === 'fulfilled' && postsRes.value) {
    const pData = postsRes.value;
    setText('cms-posts-title', pData.sectionTitle);
    setText('cms-posts-subtitle', pData.sectionSubtitle);
    POSTS_LIST = (Array.isArray(pData.posts) ? pData.posts : []).filter(
      (p) => p.published !== false
    );
    renderPostsGrid(POSTS_LIST);
  }
}

// ============================================================================
// MEDIA URL RESOLVER (Hỗ trợ Cloudflare R2 https://media.hoayendirector.com/... & local)
// ============================================================================
function resolveMediaUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:')
  ) {
    return trimmed;
  }
  if (trimmed.startsWith('/images/uploads/')) {
    return `./public${trimmed}`;
  }
  if (trimmed.startsWith('images/uploads/')) {
    return `./public/${trimmed}`;
  }
  if (trimmed.startsWith('/public/')) {
    return `.${trimmed}`;
  }
  if (trimmed.startsWith('public/')) {
    return `./${trimmed}`;
  }
  return trimmed;
}

// ============================================================================
// 1. HYDRATE PROFILE, HERO SHOWREEL, ABOUT, ACADEMIC/LEADERSHIP & CONTACT
// ============================================================================
function hydrateProfile(profile) {
  if (!profile) return;

  // Site Meta & Brand
  if (profile.siteMeta) {
    if (profile.siteMeta.pageTitle) document.title = profile.siteMeta.pageTitle;
    setText('cms-brand-name', profile.siteMeta.brandName);
    setText('cms-brand-subtitle', profile.siteMeta.brandSubtitle);
    setText('cms-footer-name', profile.siteMeta.brandName);
    setText('cms-footer-copyright', profile.siteMeta.copyright);
  }

  // Hero & Showreel
  if (profile.hero) {
    const h = profile.hero;
    setText('cms-hero-name', h.fullName);
    setText('cms-hero-manifesto', h.manifesto);
    setText('cms-hero-lead', sanitizeCmsText(h.lead));

    const captionEl = document.getElementById('cms-hero-caption-title');
    if (captionEl) {
      const captionText = sanitizeCmsText(h.captionTitle || '').trim();
      captionEl.textContent = captionText;
      captionEl.classList.toggle('hidden', !captionText);
    }

    if (Array.isArray(h.roles) && h.roles.length) {
      const rolesEl = document.getElementById('cms-hero-roles');
      if (rolesEl) {
        rolesEl.innerHTML = h.roles
          .map((r) => escapeHtml(r))
          .join(' <span class="text-gold mx-1.5">|</span> ');
      }
      const plainRoles = h.roles.join(' | ');
      setText('cms-contact-card-roles', plainRoles);
      setText('cms-footer-roles', plainRoles);
    }

    const portraitEl = document.getElementById('cms-hero-portrait');
    const resolvedPortrait = resolveMediaUrl(h.portraitImage);
    if (portraitEl && resolvedPortrait) {
      portraitEl.src = resolvedPortrait;
      if (h.portraitAlt) portraitEl.alt = h.portraitAlt;
    }

    hydrateHeroShowreel(h, resolvedPortrait);

    if (Array.isArray(h.stats) && h.stats.length) {
      const statsEl = document.getElementById('cms-hero-stats');
      if (statsEl) {
        statsEl.innerHTML = h.stats
          .map((st) => {
            const rawVal = String(st.value || '').trim();
            const isAlpha = /[A-Za-zÀ-ỹ]/.test(rawVal) || rawVal.length >= 4;
            const valClass = isAlpha
              ? 'hero-stat-value hero-stat-value--alpha text-metallic-gold'
              : 'hero-stat-value text-metallic-gold';
            return `
            <div class="hero-stat-card flex flex-col items-center text-center">
              <span class="${valClass}">${escapeHtml(rawVal)}</span>
              <p class="hero-stat-label">${escapeHtml(st.label)}</p>
              <p class="hero-stat-sublabel">${escapeHtml(st.sublabel)}</p>
            </div>
          `;
          })
          .join('');
      }
    }
  }

  // About & Credentials
  if (profile.about) {
    const ab = profile.about;
    setText('cms-about-title', ab.sectionTitle);
    setText('cms-about-image-badge', ab.imageBadge);
    setText('cms-about-image-note', ab.imageNote);
    setText('cms-about-bio-title', ab.bioTitle);
    setText('cms-about-bio-lead', ab.bioLead);
    setText('cms-about-bio-secondary', ab.bioSecondary);
    setText('cms-about-pillars-title', ab.pillarsTitle);

    const aboutImg = document.getElementById('cms-about-image');
    if (aboutImg && ab.image) {
      aboutImg.src = resolveMediaUrl(ab.image);
      if (ab.imageAlt) aboutImg.alt = ab.imageAlt;
    }

    if (Array.isArray(ab.pillars) && ab.pillars.length) {
      const pillarsEl = document.getElementById('cms-about-pillars');
      if (pillarsEl) {
        pillarsEl.innerHTML = ab.pillars
          .map(
            (p, idx) => `
            <div class="flex items-start gap-3.5 ${idx < ab.pillars.length - 1 ? 'pb-3.5 border-b border-white/[0.06]' : ''}">
              <div class="w-9 h-9 rounded-lg bg-gold/10 border border-gold/30 flex items-center justify-center text-gold shrink-0 mt-0.5">
                <i class="${escapeHtml(p.icon || 'fa-solid fa-star')} text-sm" aria-hidden="true"></i>
              </div>
              <div>
                <p class="font-semibold text-ivory">${escapeHtml(p.title)}</p>
                <p class="text-xs text-[#9BA3B4] mt-0.5">${escapeHtml(p.description)}</p>
              </div>
            </div>
          `
          )
          .join('');
      }
    }

    if (Array.isArray(ab.degrees) && ab.degrees.length) {
      const degEl = document.getElementById('cms-about-degrees');
      if (degEl) {
        degEl.innerHTML = ab.degrees
          .map(
            (d) => `
            <div class="rounded-2xl bg-obsidian p-6 border border-gold/30 hover:border-gold transition-all duration-300 group flex flex-col justify-between">
              <div>
                <div class="flex items-center justify-between mb-4">
                  <div class="w-11 h-11 rounded-xl bg-gold/15 border border-gold/35 flex items-center justify-center text-gold">
                    <i class="${escapeHtml(d.icon || 'fa-solid fa-graduation-cap')} text-lg" aria-hidden="true"></i>
                  </div>
                  <span class="text-[11px] font-semibold uppercase tracking-widest px-2.5 py-1 rounded bg-gold/10 text-gold-light border border-gold/25">
                    ${escapeHtml(d.badge)}
                  </span>
                </div>
                <h4 class="font-editorial text-xl font-bold text-ivory group-hover:text-gold-light transition-colors">
                  ${escapeHtml(d.title)}
                </h4>
                <p class="text-xs sm:text-sm text-[#A6ADBB] mt-2.5 leading-relaxed">
                  ${escapeHtml(d.description)}
                </p>
              </div>
              <div class="mt-5 pt-3 border-t border-white/[0.06] text-[11px] uppercase tracking-wider text-gold font-medium">
                ${escapeHtml(d.domain)}
              </div>
            </div>
          `
          )
          .join('');
      }
    }
  }

  // Academic & Leadership
  if (profile.academicLeadership) {
    const al = profile.academicLeadership;
    setText('cms-acad-section-title', al.sectionTitle);
    setText('cms-acad-section-subtitle', al.sectionSubtitle);

    const gridEl = document.getElementById('cms-academic-leadership-grid');
    if (gridEl && al.academic && al.leadership) {
      gridEl.innerHTML = `
        ${renderPillarColumn(al.academic, 'fa-solid fa-chalkboard-user', 'Học phần chuyên ngành phụ trách', 'Phương pháp đào tạo thực chiến tiên phong')}
        ${renderPillarColumn(al.leadership, 'fa-solid fa-chess-queen', 'Trọng tâm quản trị & chỉ đạo', 'Năng lực điều hành & sản xuất toàn diện')}
      `;
    }
  }

  // Contact
  if (profile.contact) {
    const c = profile.contact;
    setText('cms-contact-title', c.sectionTitle);
    setText('cms-contact-subtitle', c.sectionSubtitle);

    if (c.email) {
      DIRECTOR_EMAIL = c.email.trim();
      const emailLink = document.getElementById('cms-contact-email-link');
      if (emailLink) {
        emailLink.textContent = DIRECTOR_EMAIL;
        emailLink.href = `mailto:${DIRECTOR_EMAIL}`;
      }
      const mailtoBtn = document.getElementById('cms-contact-mailto-btn');
      if (mailtoBtn) {
        mailtoBtn.href = `mailto:${DIRECTOR_EMAIL}`;
      }
      const footerEmail = document.getElementById('cms-footer-email');
      if (footerEmail) {
        footerEmail.textContent = DIRECTOR_EMAIL;
        footerEmail.href = `mailto:${DIRECTOR_EMAIL}`;
      }
    }

    setText('cms-contact-location', c.location);
    setText('cms-footer-location', c.location);
    setText('cms-contact-location-note', c.locationNote);

    if (Array.isArray(c.collaborationTags) && c.collaborationTags.length) {
      const tagsEl = document.getElementById('cms-contact-tags');
      if (tagsEl) {
        tagsEl.innerHTML = c.collaborationTags
          .map(
            (t) =>
              `<span class="px-4 py-2.5 rounded-xl bg-[#12161F] border border-gold/20 text-xs sm:text-[13px] font-medium text-[#E2E6EE] text-center">${escapeHtml(t)}</span>`
          )
          .join('');
      }
    }
  }
}

// ============================================================================
// SILENT PREVIEW VIDEO ENGINE (INTERSECTION OBSERVER 25% & MODAL PAUSE/RESUME)
// ============================================================================
function prepareMutedPreviewVideo(video) {
  if (!video) return;
  try {
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.loop = true;
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
  } catch (_) {}
}

function safePlayMutedVideo(video) {
  if (!video || isAnyDetailModalOpen) return;
  try {
    prepareMutedPreviewVideo(video);
    const fallbackBtn = video.parentElement?.querySelector('.card-video-fallback-play');
    const playPromise = video.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          fallbackBtn?.classList.add('hidden');
        })
        .catch(() => {
          if (video.paused && fallbackBtn) {
            fallbackBtn.classList.remove('hidden');
          }
        });
    }
  } catch (_) {}
}

function safePausePreviewVideo(video) {
  if (!video) return;
  try {
    if (!video.paused) {
      video.pause();
    }
  } catch (_) {}
}

function updateModalOpenState() {
  const projectOpen = document.getElementById('project-modal')?.classList.contains('is-open');
  const postOpen = document.getElementById('post-modal')?.classList.contains('is-open');
  const showreelOpen = document.getElementById('showreel-modal')?.classList.contains('is-open');
  isAnyDetailModalOpen = Boolean(projectOpen || postOpen || showreelOpen);
}

function pauseAllBackgroundPreviews() {
  isAnyDetailModalOpen = true;
  document
    .querySelectorAll('.card-preview-video, #cms-hero-frame-video, #cms-hero-bg-video')
    .forEach((v) => {
      safePausePreviewVideo(v);
    });
}

function resumeVisibleBackgroundPreviews() {
  updateModalOpenState();
  if (isAnyDetailModalOpen || document.hidden) return;

  visiblePreviewVideos.forEach((v) => {
    if (v && v.isConnected) {
      safePlayMutedVideo(v);
    } else {
      visiblePreviewVideos.delete(v);
    }
  });

  if (isHeroIntersecting && activeHeroBgVideos.length) {
    activeHeroBgVideos.forEach((v) => {
      if (v && v.isConnected) {
        safePlayMutedVideo(v);
      }
    });
  }
}

function getOrCreateCardVideoObserver() {
  if (cardVideoObserver || !('IntersectionObserver' in window)) {
    return cardVideoObserver;
  }

  cardVideoObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        const video = entry.target;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.25) {
          visiblePreviewVideos.add(video);
          if (!isAnyDetailModalOpen) {
            safePlayMutedVideo(video);
          }
        } else {
          visiblePreviewVideos.delete(video);
          safePausePreviewVideo(video);
        }
      });
    },
    { threshold: [0, 0.25] }
  );

  return cardVideoObserver;
}

function cleanupPreviewVideosIn(container) {
  if (!container) return;
  const observer = cardVideoObserver;
  container.querySelectorAll('video.card-preview-video').forEach((v) => {
    visiblePreviewVideos.delete(v);
    if (observer) observer.unobserve(v);
    safePausePreviewVideo(v);
  });
}

function observePreviewVideosIn(container) {
  if (!container) return;
  const videos = container.querySelectorAll('video.card-preview-video');
  if (!videos.length) return;

  const observer = getOrCreateCardVideoObserver();
  const vh = window.innerHeight || document.documentElement.clientHeight || 800;

  videos.forEach((video) => {
    prepareMutedPreviewVideo(video);

    const fallbackBtn = video.parentElement?.querySelector('.card-video-fallback-play');
    video.addEventListener('playing', () => {
      fallbackBtn?.classList.add('hidden');
    });

    // Fallback an toàn về ảnh poster nếu file video lỗi tải
    video.addEventListener('error', () => {
      visiblePreviewVideos.delete(video);
      if (observer) observer.unobserve(video);
      const posterSrc = video.getAttribute('poster');
      if (posterSrc && video.parentElement) {
        const img = document.createElement('img');
        img.src = posterSrc;
        img.alt = video.getAttribute('aria-label') || '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.className =
          'card-image w-full h-full object-cover object-center brightness-90 group-hover:brightness-100';
        video.replaceWith(img);
        fallbackBtn?.classList.add('hidden');
      }
    });

    // Kiểm tra tức thì tỷ lệ hiển thị trong khung nhìn để tránh tải thừa các video nằm khuất
    const rect = video.getBoundingClientRect();
    const visiblePx = Math.max(0, Math.min(rect.bottom, vh) - Math.max(rect.top, 0));
    const ratio = rect.height > 0 ? visiblePx / rect.height : 0;

    if (ratio >= 0.25 && !isAnyDetailModalOpen) {
      visiblePreviewVideos.add(video);
      safePlayMutedVideo(video);
    } else {
      safePausePreviewVideo(video);
    }

    if (observer) {
      observer.observe(video);
    }
  });
}

function initVisibilityResumeEvents() {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      document
        .querySelectorAll('.card-preview-video, #cms-hero-frame-video, #cms-hero-bg-video')
        .forEach((v) => safePausePreviewVideo(v));
    } else {
      resumeVisibleBackgroundPreviews();
    }
  });
}

// ============================================================================
// HERO SHOWREEL BACKGROUND VIDEO & FULLSCREEN CINEMA SHOWREEL MODAL
// ============================================================================
function hydrateHeroShowreel(hero, posterUrl) {
  const showreelBtn = document.getElementById('cms-hero-showreel-btn');
  const framePlayBtn = document.getElementById('cms-hero-frame-play-btn');
  const frameVideo = document.getElementById('cms-hero-frame-video');
  const bgLayer = document.getElementById('cms-hero-bg-video-layer');
  const bgVideo = document.getElementById('cms-hero-bg-video');

  const parsed = parseVideo(hero?.showreelVideoUrl || '');
  const hasShowreel = parsed.type !== 'none';

  if (showreelBtn) showreelBtn.classList.toggle('hidden', !hasShowreel);

  if (hero?.showreelTitle) {
    setText('showreel-modal-title', hero.showreelTitle);
  }

  // Reset background videos first
  if (heroVideoObserver) {
    heroVideoObserver.disconnect();
    heroVideoObserver = null;
  }
  activeHeroBgVideos = [];
  [frameVideo, bgVideo].forEach((v) => {
    if (!v) return;
    safePausePreviewVideo(v);
    v.removeAttribute('src');
    v.classList.remove('opacity-100');
    v.classList.add('opacity-0');
  });
  frameVideo?.classList.add('hidden');
  bgLayer?.classList.add('hidden');

  const bgEnabled = hero?.showreelBgEnabled !== false;
  const bgMode = hero?.showreelBgMode || 'frame'; // 'frame' | 'ambient' | 'both' | 'off'
  const willAutoplayFrameVideo =
    hasShowreel && parsed.type === 'html5' && bgEnabled && (bgMode === 'frame' || bgMode === 'both');

  // Ẩn nút Play lớn ở giữa khi video khung Hero đang tự phát để lộ trọn vẹn hình ảnh
  if (framePlayBtn) {
    framePlayBtn.classList.toggle('hidden', !hasShowreel || willAutoplayFrameVideo);
  }

  // Hỗ trợ chạy nền không tiếng mượt mà bằng thẻ HTML5 <video> cho video trực tiếp
  if (hasShowreel && parsed.type === 'html5' && bgEnabled && bgMode !== 'off') {
    if ((bgMode === 'frame' || bgMode === 'both') && frameVideo) {
      prepareMutedPreviewVideo(frameVideo);
      if (posterUrl) frameVideo.poster = posterUrl;
      frameVideo.src = parsed.src;
      frameVideo.classList.remove('hidden');
      frameVideo.classList.add('cursor-pointer');
      frameVideo.onclick = () => window.openShowreelModal();
      frameVideo.oncanplay = () => {
        frameVideo.classList.remove('opacity-0');
        frameVideo.classList.add('opacity-100');
      };
      frameVideo.onplaying = () => {
        framePlayBtn?.classList.add('hidden');
      };
      activeHeroBgVideos.push(frameVideo);
    }

    if ((bgMode === 'ambient' || bgMode === 'both') && bgVideo && bgLayer) {
      prepareMutedPreviewVideo(bgVideo);
      if (posterUrl) bgVideo.poster = posterUrl;
      bgVideo.src = parsed.src;
      bgLayer.classList.remove('hidden');
      bgVideo.oncanplay = () => {
        bgVideo.classList.remove('opacity-0');
        bgVideo.classList.add('opacity-100');
      };
      activeHeroBgVideos.push(bgVideo);
    }

    activeHeroBgVideos.forEach((v) => {
      safePlayMutedVideo(v);
    });

    // Tự động tạm dừng video nền khi cuộn khuất khỏi vùng Hero (ngưỡng 25%)
    const heroSection = document.getElementById('hero');
    if (heroSection && activeHeroBgVideos.length && 'IntersectionObserver' in window) {
      heroVideoObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            const visible = entry.isIntersecting && entry.intersectionRatio >= 0.25;
            isHeroIntersecting = visible;
            activeHeroBgVideos.forEach((v) => {
              if (visible && !isAnyDetailModalOpen) {
                safePlayMutedVideo(v);
              } else {
                safePausePreviewVideo(v);
              }
            });
          });
        },
        { threshold: [0, 0.25] }
      );
      heroVideoObserver.observe(heroSection);
    }
  }
}

window.openShowreelModal = function openShowreelModal() {
  const rawUrl = PROFILE_DATA?.hero?.showreelVideoUrl || '';
  const parsed = parseVideo(rawUrl);
  if (parsed.type === 'none') return;

  const modal = document.getElementById('showreel-modal');
  const container = document.getElementById('showreel-video-container');
  if (!modal || !container) return;

  pauseAllBackgroundPreviews();

  const poster = resolveMediaUrl(PROFILE_DATA?.hero?.portraitImage || '');
  mountVideoPlayer(container, parsed, poster, true);

  modal.classList.remove('hidden');
  void modal.offsetWidth;
  modal.classList.add('is-open');
  document.body.classList.add('modal-locked');

  document.getElementById('showreel-close-btn')?.focus({ preventScroll: true });
};

window.closeShowreelModal = function closeShowreelModal() {
  const modal = document.getElementById('showreel-modal');
  const container = document.getElementById('showreel-video-container');
  if (!modal || !modal.classList.contains('is-open')) return;

  unmountVideoPlayer(container);

  modal.classList.remove('is-open');
  document.body.classList.remove('modal-locked');
  resumeVisibleBackgroundPreviews();

  setTimeout(() => {
    if (!modal.classList.contains('is-open')) {
      modal.classList.add('hidden');
    }
  }, 320);
};

function initShowreelModalEvents() {
  const modal = document.getElementById('showreel-modal');
  if (!modal) return;

  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      window.closeShowreelModal();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (modal.classList.contains('is-open') && e.key === 'Escape') {
      window.closeShowreelModal();
    }
  });
}

/**
 * Dựng trình phát Video trong Modal chi tiết (Bật tiếng ngay lập tức + Thanh điều khiển đầy đủ)
 */
function mountVideoPlayer(container, parsed, posterUrl = '', autoplay = true) {
  if (!container || !parsed || parsed.type === 'none') return;
  unmountVideoPlayer(container);

  if (parsed.type === 'youtube' || parsed.type === 'vimeo') {
    const iframe = document.createElement('iframe');
    iframe.src = autoplay ? parsed.autoplayEmbedUrl : parsed.embedUrl;
    iframe.title = 'Video Player';
    iframe.className = 'w-full h-full border-0';
    iframe.allow =
      'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
    iframe.allowFullscreen = true;
    container.appendChild(iframe);
    return;
  }

  // HTML5 <video> trực tiếp từ Cloudflare R2 / MP4 URL — BẬT TIẾNG (muted = false, volume = 1) + controls
  const video = document.createElement('video');
  video.src = parsed.src;
  video.controls = true;
  video.autoplay = Boolean(autoplay);
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  video.preload = autoplay ? 'auto' : 'metadata';
  video.muted = false;
  video.defaultMuted = false;
  video.volume = 1;
  if (posterUrl) video.poster = posterUrl;
  video.className = 'w-full h-full object-contain bg-black';
  container.appendChild(video);

  if (autoplay) {
    try {
      video.muted = false;
      video.defaultMuted = false;
      video.volume = 1;
      const playPromise = video.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          try {
            video.muted = true;
            video.play().catch(() => {});
          } catch (_) {}
        });
      }
    } catch (_) {}
  }
}

function unmountVideoPlayer(container) {
  if (!container) return;
  container.querySelectorAll('video').forEach((v) => {
    try {
      v.muted = true;
      v.volume = 0;
      v.pause();
      v.removeAttribute('src');
      v.load();
    } catch (_) {}
  });
  container.querySelectorAll('iframe').forEach((frame) => {
    try {
      frame.src = 'about:blank';
    } catch (_) {}
  });
  container.innerHTML = '';
}

function renderPillarColumn(col, iconClass, boxesHeading, itemsHeading) {
  const boxes = col.courses || col.domains || [];
  const items = col.methods || col.capabilities || [];
  const mainLabel = sanitizeCmsText(col.institutionLabel || col.orgLabel || '');
  const mainTitle = sanitizeCmsText(col.institutionMain || col.orgMain || '');
  const subTitle = sanitizeCmsText(col.institutionSub || col.orgSub || '');

  return `
    <div class="rounded-3xl bg-obsidian border border-gold/25 hover:border-gold/60 transition-all duration-400 p-7 sm:p-10 flex flex-col justify-between relative overflow-hidden">
      <div class="absolute top-0 inset-x-0 h-[3px] bg-gradient-to-r from-gold via-gold-light to-transparent"></div>
      <div>
        <div class="flex items-start justify-between gap-4 mb-6">
          <div>
            <span class="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.2em] text-gold">
              <span class="w-2 h-2 rounded-full bg-gold"></span>
              <span>${escapeHtml(col.badge || '')}</span>
            </span>
            <h3 class="font-editorial text-2xl sm:text-3xl font-bold text-ivory mt-2">
              ${escapeHtml(col.title || '')}
            </h3>
          </div>
          <div class="w-13 h-13 p-3.5 rounded-2xl bg-slateDark border border-gold/35 text-gold shrink-0">
            <i class="${escapeHtml(iconClass)} text-xl" aria-hidden="true"></i>
          </div>
        </div>

        <div class="p-4 sm:px-5 sm:py-[18px] rounded-xl bg-slateDark/90 border border-white/[0.07] mb-6">
          <p class="text-xs uppercase tracking-[0.12em] text-gold-light font-semibold mb-2">${escapeHtml(mainLabel)}</p>
          <p class="text-[15px] sm:text-base font-semibold text-ivory leading-relaxed">${escapeHtml(mainTitle)}</p>
          ${subTitle ? `<p class="text-xs sm:text-sm text-[#B2B8C6] leading-relaxed mt-1.5">${escapeHtml(subTitle)}</p>` : ''}
        </div>

        <div class="mb-6">
          <h4 class="text-xs font-bold uppercase tracking-[0.18em] text-[#9BA3B4] mb-3">${escapeHtml(boxesHeading)}</h4>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            ${boxes
              .map(
                (b) => `
              <div class="p-3.5 rounded-xl bg-slateDark border border-gold/20">
                <span class="inline-block text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-gold/15 text-gold mb-1.5">${escapeHtml(b.code)}</span>
                <p class="text-sm font-semibold text-ivory">${escapeHtml(b.name)}</p>
              </div>
            `
              )
              .join('')}
          </div>
        </div>

        <div>
          <h4 class="text-xs font-bold uppercase tracking-[0.18em] text-gold mb-3.5">${escapeHtml(itemsHeading)}</h4>
          <div class="space-y-4">
            ${items
              .map(
                (it) => `
              <div class="flex items-start gap-3.5">
                <div class="w-8 h-8 rounded-lg bg-gold/10 border border-gold/30 flex items-center justify-center text-gold shrink-0 mt-0.5">
                  <i class="${escapeHtml(it.icon || 'fa-solid fa-star')} text-xs" aria-hidden="true"></i>
                </div>
                <div>
                  <p class="text-sm font-semibold text-ivory">${escapeHtml(it.title)}</p>
                  <p class="text-xs sm:text-sm text-[#B2B8C6] mt-1 leading-relaxed">${escapeHtml(it.description)}</p>
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      </div>

      <div class="mt-8 pt-5 border-t border-white/[0.07] flex items-center justify-between text-xs text-[#8E96A8]">
        <span>${escapeHtml(col.footerNote || '')}</span>
        <span class="text-gold font-semibold">${escapeHtml(col.footerTag || '')}</span>
      </div>
    </div>
  `;
}

// ============================================================================
// 2. PORTFOLIO FILTER TABS & GRID RENDERER (WITH DIRECT VIDEO PLAY BUTTON)
// ============================================================================
function initFilterTabs() {
  const filterContainer = document.getElementById('portfolio-filters');
  if (!filterContainer) return;

  filterContainer.innerHTML = PORTFOLIO_CATEGORIES.map((cat) => {
    const count =
      cat.id === 'all'
        ? PORTFOLIO_DATA.length
        : PORTFOLIO_DATA.filter((item) => item.category === cat.id).length;

    const isActive = cat.id === activeCategory;
    return `
      <button
        type="button"
        data-category="${escapeHtml(cat.id)}"
        aria-pressed="${isActive}"
        class="filter-tab ${isActive ? 'active' : ''} inline-flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-full text-xs sm:text-sm tracking-wide whitespace-nowrap cursor-pointer select-none"
      >
        <span>${escapeHtml(cat.label)}</span>
        <span class="tab-count inline-flex items-center justify-center min-w-[22px] h-[20px] px-1.5 rounded-full text-[11px] font-semibold bg-white/10 text-[#C5A059] transition-colors">
          ${count}
        </span>
      </button>
    `;
  }).join('');

  filterContainer.querySelectorAll('.filter-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const selectedCat = btn.getAttribute('data-category');
      if (selectedCat === activeCategory) return;

      activeCategory = selectedCat;

      filterContainer.querySelectorAll('.filter-tab').forEach((b) => {
        const match = b.getAttribute('data-category') === selectedCat;
        b.classList.toggle('active', match);
        b.setAttribute('aria-pressed', String(match));
      });

      renderPortfolioGrid(selectedCat, true);
    });
  });
}

function getFilteredProjects(category) {
  if (category === 'all') return PORTFOLIO_DATA;
  return PORTFOLIO_DATA.filter((item) => item.category === category);
}

function renderPortfolioGrid(category, animate = true) {
  const grid = document.getElementById('portfolio-grid');
  const statusLabel = document.getElementById('portfolio-active-label');
  if (!grid) return;

  cleanupPreviewVideosIn(grid);

  const items = getFilteredProjects(category);
  const catObj = PORTFOLIO_CATEGORIES.find((c) => c.id === category);

  if (statusLabel && catObj) {
    statusLabel.innerHTML = `Hiển thị <strong class="text-[#C5A059] font-semibold">${items.length}</strong> tác phẩm — <span class="text-[#F5F5F7]">${escapeHtml(catObj.fullTitle)}</span>`;
  }

  if (!items.length) {
    grid.innerHTML = `
      <div class="col-span-full py-12 text-center text-sm text-[#8E96A8] rounded-2xl bg-slateDark/60 border border-white/[0.06]">
        Chưa có tác phẩm nào trong danh mục này.
      </div>
    `;
    return;
  }

  grid.innerHTML = items
    .map((item, idx) => {
      const animDelay = animate ? `style="animation-delay: ${Math.min(idx * 55, 330)}ms"` : '';
      const animClass = animate ? 'card-animate-in' : '';
      const videoInfo = parseVideo(item.videoUrl);
      const hasVideo = videoInfo.type !== 'none';
      const isDirectVideo = videoInfo.type === 'html5';
      const imgSrc =
        resolveMediaUrl(item.image) ||
        (videoInfo.type === 'youtube' ? videoInfo.thumbnailUrl : '');

      return `
      <article
        class="portfolio-card ${animClass} group rounded-2xl overflow-hidden flex flex-col cursor-pointer focus-within:ring-2 focus-within:ring-[#C5A059]"
        ${animDelay}
        onclick="openProjectModal(${Number(item.id)}, true)"
        tabindex="0"
        role="button"
        aria-label="Xem chi tiết tác phẩm ${escapeHtml(item.title)}"
        onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openProjectModal(${Number(item.id)}, true);}"
      >
        <div class="relative aspect-[16/10] bg-[#0B0D10] overflow-hidden">
          ${
            isDirectVideo
              ? `<video
                   src="${escapeHtml(videoInfo.src)}"
                   ${imgSrc ? `poster="${escapeHtml(imgSrc)}"` : ''}
                   autoplay
                   muted
                   loop
                   playsinline
                   webkit-playsinline
                   preload="metadata"
                   disablepictureinpicture
                   aria-label="${escapeHtml(item.title)}"
                   class="card-image card-preview-video w-full h-full object-cover object-center brightness-95 group-hover:brightness-100"
                 ></video>
                 <button
                   type="button"
                   onclick="event.stopPropagation(); openProjectModal(${Number(item.id)}, true);"
                   aria-label="Phát video tác phẩm ${escapeHtml(item.title)}"
                   title="Xem video có âm thanh"
                   class="card-video-fallback-play hidden absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-[#0B0D10]/80 hover:bg-[#C5A059] text-[#C5A059] hover:text-[#0B0D10] border border-[#C5A059]/80 shadow-[0_0_24px_rgba(197,160,89,0.4)] backdrop-blur-md flex items-center justify-center transition-all duration-300 cursor-pointer z-10"
                 >
                   <i class="fa-solid fa-play text-xs pl-0.5" aria-hidden="true"></i>
                 </button>`
              : `<img
                   src="${escapeHtml(imgSrc)}"
                   alt="${escapeHtml(item.title)} - ${escapeHtml(item.role)}"
                   loading="lazy"
                   decoding="async"
                   class="card-image w-full h-full object-cover object-center brightness-90 group-hover:brightness-100"
                 />`
          }
          <div class="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#14171D] via-[#0B0D10]/25 to-transparent"></div>

          <div class="absolute bottom-3.5 right-3.5 w-9 h-9 rounded-full bg-[#0B0D10]/85 border border-[#C5A059]/50 text-[#C5A059] flex items-center justify-center transform translate-y-1 opacity-85 group-hover:translate-y-0 group-hover:opacity-100 group-hover:bg-[#C5A059] group-hover:text-[#0B0D10] transition-all duration-300 z-10">
            <i class="fa-solid fa-arrow-up-right-from-square text-xs" aria-hidden="true"></i>
          </div>
        </div>

        <div class="p-6 flex-1 flex flex-col justify-between">
          <div>
            <div class="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#C5A059]">
              <span class="w-1.5 h-1.5 rounded-full bg-[#C5A059] shrink-0"></span>
              <span>${escapeHtml(item.role)}</span>
            </div>

            <h3 class="font-editorial text-xl font-bold text-[#F5F5F7] mt-2.5 group-hover:text-[#E4C88E] transition-colors line-clamp-2">
              ${escapeHtml(item.title)}
            </h3>

            <p class="text-sm text-[#B2B8C6] mt-3 leading-relaxed line-clamp-3">
              ${escapeHtml(item.summary)}
            </p>
          </div>

          <div class="pt-4 mt-5 border-t border-white/[0.07] flex items-center justify-between gap-3 text-xs">
            <span class="text-[#7C8496] truncate">${escapeHtml(item.organization)}</span>
            <span class="inline-flex items-center gap-1.5 font-semibold text-[#C5A059] group-hover:translate-x-0.5 transition-transform shrink-0">
              <span>${hasVideo ? 'Xem Video & Hồ sơ' : 'Chi tiết'}</span>
              <i class="fa-solid fa-chevron-right text-[10px]" aria-hidden="true"></i>
            </span>
          </div>
        </div>
      </article>
    `;
    })
    .join('');

  observePreviewVideosIn(grid);
}

// ============================================================================
// 3. PROJECT DETAIL MODAL (WITH CLOUDFLARE R2 HTML5 VIDEO & YOUTUBE/VIMEO PLAYER)
// ============================================================================
window.openProjectModal = function openProjectModal(projectId, autoPlayVideo = true) {
  const project = PORTFOLIO_DATA.find((p) => Number(p.id) === Number(projectId));
  if (!project) return;

  currentModalProjectId = project.id;

  const modal = document.getElementById('project-modal');
  if (!modal) return;

  pauseAllBackgroundPreviews();
  populateModalContent(project, autoPlayVideo);

  modal.classList.remove('hidden');
  void modal.offsetWidth;
  modal.classList.add('is-open');
  document.body.classList.add('modal-locked');

  const closeBtn = document.getElementById('modal-close-btn');
  if (closeBtn) closeBtn.focus({ preventScroll: true });
};

function stopProjectModalVideo() {
  const videoContainer = document.getElementById('modal-video-container');
  if (videoContainer) {
    unmountVideoPlayer(videoContainer);
    videoContainer.classList.add('hidden');
  }
}

window.playActiveModalVideo = function playActiveModalVideo() {
  const project = PORTFOLIO_DATA.find((p) => Number(p.id) === Number(currentModalProjectId));
  if (!project) return;

  const videoInfo = parseVideo(project.videoUrl);
  if (videoInfo.type === 'none') return;

  const videoContainer = document.getElementById('modal-video-container');
  const playBtn = document.getElementById('modal-video-play-btn');
  const noteWrap = document.getElementById('modal-image-note-wrap');
  if (!videoContainer) return;

  const poster =
    resolveMediaUrl(project.image) ||
    (videoInfo.type === 'youtube' ? videoInfo.thumbnailUrl : '');

  playBtn?.classList.add('hidden');
  noteWrap?.classList.add('hidden');
  videoContainer.classList.remove('hidden');
  mountVideoPlayer(videoContainer, videoInfo, poster, true);
};

function populateModalContent(project, autoPlayVideo = true) {
  stopProjectModalVideo();

  const imgEl = document.getElementById('modal-image');
  const playBtn = document.getElementById('modal-video-play-btn');
  const playLabel = document.getElementById('modal-video-play-label');
  const noteWrap = document.getElementById('modal-image-note-wrap');
  const codeEl = document.getElementById('modal-code');
  const catEl = document.getElementById('modal-category');
  const titleEl = document.getElementById('modal-title');
  const roleEl = document.getElementById('modal-role');
  const orgEl = document.getElementById('modal-org');
  const formatEl = document.getElementById('modal-format');
  const descEl = document.getElementById('modal-description');
  const highlightsEl = document.getElementById('modal-highlights');
  const noteEl = document.getElementById('modal-image-note');

  const videoInfo = parseVideo(project.videoUrl);
  const hasVideo = videoInfo.type !== 'none';
  const resolvedPoster =
    resolveMediaUrl(project.image) ||
    (videoInfo.type === 'youtube' ? videoInfo.thumbnailUrl : '');

  if (imgEl) {
    imgEl.src = resolvedPoster;
    imgEl.alt = `${project.title} - ${project.role}`;
  }

  if (playBtn) {
    playBtn.classList.toggle('hidden', !hasVideo);
    if (playLabel) {
      playLabel.textContent =
        videoInfo.type === 'youtube'
          ? 'Phát Video (YouTube)'
          : videoInfo.type === 'vimeo'
            ? 'Phát Video (Vimeo)'
            : 'Phát Video Tác Phẩm';
    }
  }

  if (noteWrap) noteWrap.classList.remove('hidden');
  if (codeEl) codeEl.textContent = `TÁC PHẨM #${project.code || '01'} / ${PORTFOLIO_DATA.length}`;
  if (catEl) catEl.textContent = project.categoryName || '';
  if (titleEl) titleEl.textContent = project.title || '';
  if (roleEl) roleEl.textContent = project.role || '';
  if (orgEl) orgEl.textContent = project.organization || '';
  if (formatEl) formatEl.textContent = project.format || '';
  if (descEl) descEl.textContent = project.description || '';
  if (noteEl) {
    noteEl.textContent = project.imagePlaceholderNote || '';
    noteEl.classList.toggle('hidden', !project.imagePlaceholderNote);
  }

  if (highlightsEl && Array.isArray(project.highlights)) {
    highlightsEl.innerHTML = project.highlights
      .map(
        (point) => `
      <li class="flex items-start gap-3 text-sm text-[#D5DAE4] leading-relaxed">
        <span class="mt-1.5 w-1.5 h-1.5 rounded-full bg-[#C5A059] shrink-0"></span>
        <span>${escapeHtml(point)}</span>
      </li>
    `
      )
      .join('');
  }

  if (hasVideo && autoPlayVideo) {
    window.playActiveModalVideo();
  }
}

window.closeProjectModal = function closeProjectModal() {
  const modal = document.getElementById('project-modal');
  if (!modal || !modal.classList.contains('is-open')) return;

  stopProjectModalVideo();

  modal.classList.remove('is-open');
  document.body.classList.remove('modal-locked');
  resumeVisibleBackgroundPreviews();

  setTimeout(() => {
    if (!modal.classList.contains('is-open')) {
      modal.classList.add('hidden');
    }
  }, 320);
};

window.navigateModalProject = function navigateModalProject(direction) {
  const list = getFilteredProjects(activeCategory);
  if (!list.length) return;

  const currentIndex = list.findIndex((p) => Number(p.id) === Number(currentModalProjectId));
  const nextIndex =
    currentIndex === -1 ? 0 : (currentIndex + direction + list.length) % list.length;

  const nextProject = list[nextIndex];
  currentModalProjectId = nextProject.id;
  populateModalContent(nextProject, true);

  const scrollBody = document.getElementById('modal-scroll-body');
  if (scrollBody) scrollBody.scrollTop = 0;
};

window.inquireSimilarProject = function inquireSimilarProject() {
  window.closeProjectModal();

  const contactSection = document.getElementById('contact');
  if (contactSection) {
    setTimeout(() => {
      contactSection.scrollIntoView({ behavior: 'smooth' });
    }, 180);
  }
};

function initModalEvents() {
  const modal = document.getElementById('project-modal');
  if (!modal) return;

  modal.addEventListener('click', (e) => {
    if (e.target === modal || e.target.hasAttribute('data-modal-backdrop')) {
      window.closeProjectModal();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (!modal.classList.contains('is-open')) return;

    if (e.key === 'Escape') {
      window.closeProjectModal();
    } else if (e.key === 'ArrowRight') {
      window.navigateModalProject(1);
    } else if (e.key === 'ArrowLeft') {
      window.navigateModalProject(-1);
    }
  });
}

// ============================================================================
// 4. GÓC CHIA SẺ & BÀI VIẾT CHUYÊN MÔN (POSTS FROM SUPABASE)
// ============================================================================
function formatVietnameseDate(isoDate) {
  if (!isoDate) return '';
  const parts = String(isoDate).slice(0, 10).split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return isoDate;
}

function renderPostsGrid(posts) {
  const grid = document.getElementById('posts-grid');
  if (!grid) return;

  cleanupPreviewVideosIn(grid);

  if (!posts || !posts.length) {
    grid.innerHTML = `
      <div class="col-span-full py-12 text-center text-sm text-[#8E96A8] rounded-2xl bg-slateDark/60 border border-white/[0.06]">
        Các bài viết chia sẻ chuyên môn đang được cập nhật.
      </div>
    `;
    return;
  }

  grid.innerHTML = posts
    .map((post) => {
      const videoInfo = parseVideo(post.videoUrl);
      const hasVideo = videoInfo.type !== 'none';
      const isDirectVideo = videoInfo.type === 'html5';
      const cover =
        resolveMediaUrl(post.coverImage) ||
        (videoInfo.type === 'youtube' ? videoInfo.thumbnailUrl : '');
      const safeSlug = escapeHtml(post.slug);
      return `
      <article
        class="portfolio-card group rounded-2xl overflow-hidden flex flex-col cursor-pointer focus-within:ring-2 focus-within:ring-[#C5A059]"
        onclick="openPostModal('${safeSlug}')"
        tabindex="0"
        role="button"
        aria-label="Đọc bài viết ${escapeHtml(post.title)}"
        onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openPostModal('${safeSlug}');}"
      >
        <div class="relative aspect-[16/9.5] bg-[#0B0D10] overflow-hidden">
          ${
            isDirectVideo
              ? `<video
                   src="${escapeHtml(videoInfo.src)}"
                   ${cover ? `poster="${escapeHtml(cover)}"` : ''}
                   autoplay
                   muted
                   loop
                   playsinline
                   webkit-playsinline
                   preload="metadata"
                   disablepictureinpicture
                   aria-label="${escapeHtml(post.title)}"
                   class="card-image card-preview-video w-full h-full object-cover object-center brightness-95 group-hover:brightness-100"
                 ></video>`
              : `<img
                   src="${escapeHtml(cover)}"
                   alt="${escapeHtml(post.title)}"
                   loading="lazy"
                   decoding="async"
                   class="card-image w-full h-full object-cover object-center brightness-90 group-hover:brightness-100"
                 />`
          }
          <div class="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#14171D] via-[#0B0D10]/25 to-transparent"></div>

          <div class="pointer-events-none absolute top-3.5 left-3.5 right-3.5 flex items-center justify-between gap-2 z-10">
            <span class="inline-flex items-center px-3 py-1 rounded-full text-[11px] font-medium tracking-wide bg-[#0B0D10]/85 text-[#E4C88E] border border-[#C5A059]/35 backdrop-blur-md">
              ${escapeHtml(post.category || 'Góc Chia Sẻ')}
            </span>
            <div class="flex items-center gap-1.5">
              ${
                hasVideo
                  ? `<span class="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-1 rounded-md bg-[#C5A059] text-[#0B0D10]">
                       <i class="fa-solid fa-play text-[9px]"></i> Video
                     </span>`
                  : ''
              }
              <span class="text-[11px] px-2.5 py-1 rounded-md bg-[#0B0D10]/80 text-[#C8CDD8] border border-white/10 backdrop-blur-md">
                ${escapeHtml(formatVietnameseDate(post.date))}
              </span>
            </div>
          </div>
        </div>

        <div class="p-6 flex-1 flex flex-col justify-between">
          <div>
            <h3 class="font-editorial text-xl font-bold text-[#F5F5F7] group-hover:text-[#E4C88E] transition-colors line-clamp-2 leading-snug">
              ${escapeHtml(post.title)}
            </h3>
            <p class="text-sm text-[#B2B8C6] mt-3 leading-relaxed line-clamp-3">
              ${escapeHtml(post.excerpt || '')}
            </p>
          </div>

          <div class="pt-4 mt-5 border-t border-white/[0.07] flex items-center justify-between gap-3 text-xs">
            <span class="text-[#7C8496] inline-flex items-center gap-1.5">
              <i class="fa-regular fa-clock text-[#C5A059]" aria-hidden="true"></i>
              <span>${escapeHtml(post.readTime || '4 phút đọc')}</span>
            </span>
            <span class="inline-flex items-center gap-1.5 font-semibold text-[#C5A059] group-hover:translate-x-0.5 transition-transform">
              <span>Đọc bài viết</span>
              <i class="fa-solid fa-arrow-right text-[10px]" aria-hidden="true"></i>
            </span>
          </div>
        </div>
      </article>
    `;
    })
    .join('');

  observePreviewVideosIn(grid);
}

window.openPostModal = function openPostModal(slug) {
  const post = POSTS_LIST.find((p) => p.slug === slug);
  if (!post) return;

  const modal = document.getElementById('post-modal');
  if (!modal) return;

  pauseAllBackgroundPreviews();

  setText('post-modal-category', post.category || 'Góc Chia Sẻ');
  setText('post-modal-date', formatVietnameseDate(post.date));
  setText('post-modal-readtime', post.readTime || '');
  setText('post-modal-title', post.title || '');
  setText('post-modal-excerpt', post.excerpt || '');

  const videoWrap = document.getElementById('post-modal-video-wrap');
  const coverWrap = document.getElementById('post-modal-cover-wrap');
  const coverImg = document.getElementById('post-modal-cover');
  const resolvedCover = resolveMediaUrl(post.coverImage);
  const parsedPostVideo = parseVideo(post.videoUrl);

  unmountVideoPlayer(videoWrap);

  if (videoWrap && parsedPostVideo.type !== 'none') {
    videoWrap.classList.remove('hidden');
    mountVideoPlayer(videoWrap, parsedPostVideo, resolvedCover, true);
    if (coverWrap) coverWrap.classList.add('hidden');
  } else {
    if (videoWrap) videoWrap.classList.add('hidden');
    if (coverImg && resolvedCover) {
      coverImg.src = resolvedCover;
      coverImg.alt = post.title || '';
      if (coverWrap) coverWrap.classList.remove('hidden');
    } else if (coverWrap) {
      coverWrap.classList.add('hidden');
    }
  }

  const contentEl = document.getElementById('post-modal-content');
  if (contentEl) {
    const rawBody = post.content || post.body || post.excerpt || '';
    contentEl.innerHTML = renderMarkdownToHtml(stripFrontmatter(rawBody));
  }

  modal.classList.remove('hidden');
  void modal.offsetWidth;
  modal.classList.add('is-open');
  document.body.classList.add('modal-locked');

  const scrollBody = document.getElementById('post-modal-scroll-body');
  if (scrollBody) scrollBody.scrollTop = 0;
};

window.closePostModal = function closePostModal() {
  const modal = document.getElementById('post-modal');
  if (!modal || !modal.classList.contains('is-open')) return;

  unmountVideoPlayer(document.getElementById('post-modal-video-wrap'));
  // Tắt tiếng và dừng hẳn các video nhúng trong nội dung bài viết ngay lập tức
  document.querySelectorAll('#post-modal-content video').forEach((v) => {
    try {
      v.muted = true;
      v.volume = 0;
      v.pause();
    } catch (_) {}
  });
  document.querySelectorAll('#post-modal-content iframe').forEach((frame) => {
    try {
      frame.src = 'about:blank';
    } catch (_) {}
  });

  modal.classList.remove('is-open');
  document.body.classList.remove('modal-locked');
  resumeVisibleBackgroundPreviews();

  setTimeout(() => {
    if (!modal.classList.contains('is-open')) {
      modal.classList.add('hidden');
    }
  }, 320);
};

function initPostModalEvents() {
  const modal = document.getElementById('post-modal');
  if (!modal) return;

  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      window.closePostModal();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (modal.classList.contains('is-open') && e.key === 'Escape') {
      window.closePostModal();
    }
  });
}

function stripFrontmatter(md) {
  if (!md) return '';
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
}

function renderInlineMarkdown(text) {
  let html = escapeHtml(text);
  // Media syntax ![alt](src) — supports Images, R2 .mp4/.webm/.mov Videos, and YouTube links
  html = html.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, src) => {
    const rawResolved = resolveMediaUrl(src);
    const vInfo = parseVideo(rawResolved);
    if (vInfo.type === 'youtube' || vInfo.type === 'vimeo') {
      return `<div class="video-embed-frame"><iframe src="${escapeHtml(vInfo.embedUrl)}" title="${alt}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen loading="lazy"></iframe></div>`;
    }
    if (/\.(mp4|webm|mov|m4v|ogv)(\?|#|$)/i.test(rawResolved)) {
      return `<video src="${escapeHtml(rawResolved)}" controls playsinline preload="metadata"></video>`;
    }
    return `<img src="${escapeHtml(rawResolved)}" alt="${alt}" loading="lazy" />`;
  });
  // Links [label](href)
  html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+|mailto:[^)]+|\/[^)]+)\)/g, (_, label, href) => {
    return `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  // Inline code `code`
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Bold **text**
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Italic *text*
  html = html.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
  return html;
}

function renderMarkdownToHtml(markdown) {
  if (!markdown) return '';
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let inUl = false;
  let inOl = false;
  let quoteLines = [];
  let paraLines = [];

  const flushPara = () => {
    if (paraLines.length) {
      out.push(`<p>${renderInlineMarkdown(paraLines.join(' '))}</p>`);
      paraLines = [];
    }
  };
  const flushLists = () => {
    if (inUl) {
      out.push('</ul>');
      inUl = false;
    }
    if (inOl) {
      out.push('</ol>');
      inOl = false;
    }
  };
  const flushQuote = () => {
    if (quoteLines.length) {
      out.push(`<blockquote><p>${renderInlineMarkdown(quoteLines.join(' '))}</p></blockquote>`);
      quoteLines = [];
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();

    if (!line) {
      flushPara();
      flushLists();
      flushQuote();
      continue;
    }

    if (line.startsWith('>')) {
      flushPara();
      flushLists();
      quoteLines.push(line.replace(/^>\s?/, ''));
      continue;
    } else {
      flushQuote();
    }

    if (line.startsWith('### ')) {
      flushPara();
      flushLists();
      out.push(`<h3>${renderInlineMarkdown(line.slice(4))}</h3>`);
      continue;
    }

    if (line.startsWith('## ')) {
      flushPara();
      flushLists();
      out.push(`<h2>${renderInlineMarkdown(line.slice(3))}</h2>`);
      continue;
    }

    if (line.startsWith('# ')) {
      flushPara();
      flushLists();
      out.push(`<h2>${renderInlineMarkdown(line.slice(2))}</h2>`);
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      flushPara();
      if (inOl) {
        out.push('</ol>');
        inOl = false;
      }
      if (!inUl) {
        out.push('<ul>');
        inUl = true;
      }
      out.push(`<li>${renderInlineMarkdown(line.replace(/^[-*]\s+/, ''))}</li>`);
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      flushPara();
      if (inUl) {
        out.push('</ul>');
        inUl = false;
      }
      if (!inOl) {
        out.push('<ol>');
        inOl = true;
      }
      out.push(`<li>${renderInlineMarkdown(line.replace(/^\d+\.\s+/, ''))}</li>`);
      continue;
    }

    flushLists();
    paraLines.push(line);
  }

  flushPara();
  flushLists();
  flushQuote();

  return out.join('\n');
}

// ============================================================================
// 5. GLASSMORPHISM NAVBAR, ACTIVE SPY & SCROLL PROGRESS
// ============================================================================
function initNavbarAndScrollProgress() {
  const navbar = document.getElementById('navbar');
  const progressBar = document.getElementById('scroll-progress');
  const navLinks = document.querySelectorAll('.nav-link[data-section]');
  const sections = Array.from(navLinks)
    .map((link) => document.getElementById(link.getAttribute('data-section')))
    .filter(Boolean);

  function updateOnScroll() {
    const scrollY = window.scrollY;

    if (navbar) {
      if (scrollY > 36) {
        navbar.classList.add('navbar-scrolled', 'py-3');
        navbar.classList.remove('py-4');
      } else {
        navbar.classList.remove('navbar-scrolled', 'py-3');
        navbar.classList.add('py-4');
      }
    }

    if (progressBar) {
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      const pct = docHeight > 0 ? Math.min(100, Math.max(0, (scrollY / docHeight) * 100)) : 0;
      progressBar.style.width = `${pct}%`;
    }

    let currentSectionId = '';
    const offset = scrollY + 180;
    sections.forEach((sec) => {
      if (offset >= sec.offsetTop) {
        currentSectionId = sec.id;
      }
    });

    navLinks.forEach((link) => {
      const isMatch = link.getAttribute('data-section') === currentSectionId;
      link.classList.toggle('active', isMatch);
    });
  }

  window.addEventListener('scroll', updateOnScroll, { passive: true });
  updateOnScroll();
}

function initMobileMenu() {
  const btn = document.getElementById('mobile-menu-btn');
  const drawer = document.getElementById('mobile-menu');
  const icon = document.getElementById('mobile-menu-icon');

  if (!btn || !drawer) return;

  function toggleMenu(forceClose = false) {
    const isHidden = drawer.classList.contains('hidden');
    const shouldClose = forceClose || !isHidden;

    if (shouldClose) {
      drawer.classList.add('hidden');
      btn.setAttribute('aria-expanded', 'false');
      if (icon) {
        icon.classList.remove('fa-xmark');
        icon.classList.add('fa-bars-staggered');
      }
    } else {
      drawer.classList.remove('hidden');
      btn.setAttribute('aria-expanded', 'true');
      if (icon) {
        icon.classList.remove('fa-bars-staggered');
        icon.classList.add('fa-xmark');
      }
    }
  }

  btn.addEventListener('click', () => toggleMenu(false));

  drawer.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => toggleMenu(true));
  });
}

// ============================================================================
// 6. SCROLL REVEAL ANIMATION
// ============================================================================
function initScrollReveal() {
  const elements = document.querySelectorAll('.reveal');
  if (!elements.length) return;

  if (!('IntersectionObserver' in window)) {
    elements.forEach((el) => el.classList.add('is-visible'));
    return;
  }

  const observer = new IntersectionObserver(
    (entries, obs) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          obs.unobserve(entry.target);
        }
      });
    },
    {
      threshold: 0.12,
      rootMargin: '0px 0px -40px 0px'
    }
  );

  elements.forEach((el) => observer.observe(el));
}

// ============================================================================
// 7. DIRECT EMAIL COPY INTEGRATION
// ============================================================================
function initCopyEmailButton() {
  const copyBtn = document.getElementById('copy-email-btn');
  const copyLabel = document.getElementById('copy-email-label');
  if (!copyBtn) return;

  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(DIRECTOR_EMAIL);
      if (copyLabel) copyLabel.textContent = 'Đã sao chép!';
      copyBtn.classList.add('border-[#C5A059]', 'text-[#E4C88E]');
      setTimeout(() => {
        if (copyLabel) copyLabel.textContent = 'Sao chép';
        copyBtn.classList.remove('border-[#C5A059]', 'text-[#E4C88E]');
      }, 2200);
    } catch (_) {
      window.location.href = `mailto:${DIRECTOR_EMAIL}`;
    }
  });
}

// ============================================================================
// HELPER UTILITIES
// ============================================================================
const TRUNCATED_HUTECH_URL_RE =
  /\s*https?:\/\/(?:www\.)?hutech\.edu\.vn\/\S*tri-thuc-ngh(?=\s|$)/gi;

function sanitizeCmsText(str) {
  if (typeof str !== 'string') return '';
  let out = str.normalize('NFC');
  if (TRUNCATED_HUTECH_URL_RE.test(out)) {
    out = out.replace(TRUNCATED_HUTECH_URL_RE, '').trim();
  }
  TRUNCATED_HUTECH_URL_RE.lastIndex = 0;
  return out;
}

function setText(id, value) {
  if (typeof value !== 'string') return;
  const cleaned = sanitizeCmsText(value).trim();
  if (!cleaned) return;
  const el = document.getElementById(id);
  if (el) el.textContent = cleaned;
}

function escapeHtml(str) {
  if (typeof str !== 'string') return '';
  return sanitizeCmsText(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
