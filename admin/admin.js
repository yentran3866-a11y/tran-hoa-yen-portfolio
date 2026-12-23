/**
 * ============================================================================
 * SUPABASE + CLOUDFLARE R2 ADMIN STUDIO — PORTFOLIO THS. ĐẠO DIỄN TRẦN HOÀ YÊN
 * Path: /admin/admin.js
 * Kiến trúc:
 *   - Xác thực: Supabase Auth (Email & Mật khẩu — @supabase/supabase-js v2.121.0+)
 *   - Cơ sở dữ liệu: Supabase PostgreSQL + Row Level Security (RLS)
 *   - Lưu trữ Video (.mp4) & Ảnh: Cloudflare R2 (hoayen-media -> https://media.hoayendirector.com/...)
 *     qua Presigned PUT URL trực tiếp từ trình duyệt kèm thanh tiến trình %
 * ============================================================================
 */

const EMPTY_GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const DEFAULT_CATEGORIES = [
  { id: 'all', label: 'Tất cả tác phẩm', full_title: 'Toàn bộ Dự án Tiêu biểu', sort_order: 0 },
  {
    id: 'cau-truyen-hinh',
    label: 'Cầu truyền hình & Chính luận',
    full_title: 'Cầu truyền hình & Chính luận quy mô lớn',
    sort_order: 1
  },
  {
    id: 'truyen-hinh-cong-dong',
    label: 'Truyền hình & Cộng đồng (VTV9)',
    full_title: 'Chương trình Truyền hình & Cộng đồng (VTV9)',
    sort_order: 2
  },
  {
    id: 'le-hoi-the-thao',
    label: 'Lễ hội, Thể thao & Hoa hậu',
    full_title: 'Lễ hội, Thể thao & Hoa hậu',
    sort_order: 3
  },
  {
    id: 'am-nhac-nghe-thuat',
    label: 'Âm nhạc & Nghệ thuật',
    full_title: 'Âm nhạc & Nghệ thuật',
    sort_order: 4
  },
  {
    id: 'mv-phim-doanh-nghiep',
    label: 'MV & Phim Doanh nghiệp',
    full_title: 'Music Video & Phim Doanh nghiệp',
    sort_order: 5
  }
];

const TAB_TITLES = {
  projects: 'Dự án & Video Tác phẩm',
  posts: 'Bài viết & Góc chia sẻ',
  media: 'Kho Media Cloudflare R2 (hoayen-media)',
  profile: 'Hồ sơ Cá nhân & Video Showreel',
  settings: 'Hệ thống, Tài khoản & Import Dữ liệu'
};

const state = {
  supabase: null,
  config: null,
  user: null,
  activeTab: 'projects',
  mediaFilter: 'all', // 'all' | 'video' | 'image'

  categories: [],
  projects: [],
  posts: [],
  mediaAssets: [],
  profileRow: null,

  editingPostId: null,
  editingPostOriginalSlug: null,
  mediaPickerCallback: null,
  mediaPickerType: 'all',
  quickUploadCallback: null,
  dragSourceProjectIdx: null,
  isBootstrappedSession: false
};

// ============================================================================
// INITIALIZATION
// ============================================================================
document.addEventListener('DOMContentLoaded', async () => {
  bindLoginEvents();
  bindNavigationEvents();
  bindProjectsEvents();
  bindPostsEvents();
  bindMediaEvents();
  bindProfileEvents();
  bindSettingsEvents();

  await initSupabaseAuth();
});

async function initSupabaseAuth() {
  state.config = await window.PortfolioSupabase?.resolvePortfolioConfig();
  state.supabase = await window.PortfolioSupabase?.getSupabaseClient();

  if (!state.supabase) {
    showLoginAlert(
      'Chưa cấu hình biến môi trường SUPABASE_URL và SUPABASE_PUBLISHABLE_KEY (sb_publishable_...) trên Vercel. Hãy nhập Environment Variables trên Vercel và Redeploy để kích hoạt đăng nhập.',
      'error'
    );
    return;
  }

  // Kiểm tra phiên đăng nhập hiện tại
  const { data, error } = await state.supabase.auth.getSession();
  if (!error && data?.session?.user) {
    await enterDashboard(data.session.user);
  }

  // Lắng nghe thay đổi trạng thái đăng nhập Supabase Auth
  state.supabase.auth.onAuthStateChange(async (event, session) => {
    if (event === 'SIGNED_OUT' || !session?.user) {
      state.user = null;
      state.isBootstrappedSession = false;
      document.getElementById('dashboard-screen')?.classList.add('hidden');
      document.getElementById('login-screen')?.classList.remove('hidden');
    } else if (event === 'SIGNED_IN' && session?.user && !state.isBootstrappedSession) {
      await enterDashboard(session.user);
    }
  });
}

// ============================================================================
// 1. SUPABASE AUTH (EMAIL & PASSWORD)
// ============================================================================
function bindLoginEvents() {
  const togglePwdBtn = document.getElementById('toggle-password-btn');
  const pwdInput = document.getElementById('login-password');
  const forgotBtn = document.getElementById('forgot-password-btn');
  const loginForm = document.getElementById('login-form');

  togglePwdBtn?.addEventListener('click', () => {
    const isPwd = pwdInput.type === 'password';
    pwdInput.type = isPwd ? 'text' : 'password';
    togglePwdBtn.innerHTML = `<i class="fa-regular ${isPwd ? 'fa-eye-slash' : 'fa-eye'} text-xs"></i>`;
  });

  forgotBtn?.addEventListener('click', async () => {
    if (!state.supabase) {
      showLoginAlert('Chưa kết nối Supabase Auth.', 'error');
      return;
    }
    const email = document.getElementById('login-email')?.value.trim() || '';
    if (!email) {
      showLoginAlert('Vui lòng nhập địa chỉ Email Quản trị trước khi bấm "Quên mật khẩu?".', 'error');
      return;
    }
    try {
      const { error } = await state.supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/admin`
      });
      if (error) throw error;
      showLoginAlert(
        `Đã gửi email khôi phục mật khẩu tới ${email}. Vui lòng kiểm tra hộp thư đến.`,
        'success'
      );
    } catch (err) {
      showLoginAlert(`Không thể gửi email khôi phục: ${err.message}`, 'error');
    }
  });

  loginForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.supabase) {
      showLoginAlert(
        'Chưa cấu hình biến môi trường SUPABASE_URL và SUPABASE_PUBLISHABLE_KEY trên Vercel.',
        'error'
      );
      return;
    }

    const email = document.getElementById('login-email')?.value.trim() || '';
    const password = pwdInput?.value || '';

    if (!email || !password) {
      showLoginAlert('Vui lòng nhập đầy đủ Email và Mật khẩu quản trị.', 'error');
      return;
    }

    const submitBtn = document.getElementById('login-submit-btn');
    submitBtn.disabled = true;
    submitBtn.innerHTML = `<i class="fa-solid fa-circle-notch fa-spin"></i><span>Đang xác thực Supabase...</span>`;

    try {
      const { data, error } = await state.supabase.auth.signInWithPassword({
        email,
        password
      });

      if (error) {
        const msg =
          /invalid login credentials/i.test(error.message)
            ? 'Email hoặc mật khẩu chưa chính xác. Vui lòng kiểm tra lại.'
            : error.message;
        throw new Error(msg);
      }

      if (data?.user) {
        await enterDashboard(data.user);
      }
    } catch (err) {
      showLoginAlert(err.message, 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.innerHTML = `<i class="fa-solid fa-shield-halved"></i><span>Đăng Nhập Quản Trị (/admin)</span>`;
    }
  });
}

function showLoginAlert(msg, type = 'error') {
  const box = document.getElementById('login-alert');
  if (!box) return;
  box.className =
    type === 'success'
      ? 'p-3.5 rounded-xl text-xs sm:text-sm leading-relaxed bg-emerald-950/70 border border-emerald-500/40 text-emerald-200'
      : 'p-3.5 rounded-xl text-xs sm:text-sm leading-relaxed bg-red-950/70 border border-red-500/40 text-red-200';
  box.textContent = msg;
  box.classList.remove('hidden');
}

async function enterDashboard(user) {
  state.user = user;
  state.isBootstrappedSession = true;

  setText('sb-user-email', user.email || 'Quản trị viên');
  setText('settings-sb-email', user.email || user.id);
  setText('settings-r2-bucket', state.config?.r2BucketName || 'hoayen-media');
  setText('settings-r2-domain', state.config?.r2PublicUrl || 'https://media.hoayendirector.com');

  document.getElementById('login-alert')?.classList.add('hidden');
  document.getElementById('login-screen')?.classList.add('hidden');
  document.getElementById('dashboard-screen')?.classList.remove('hidden');

  await loadAllWorkspaceData();
}

async function logoutAdmin() {
  if (!state.supabase) return;
  await state.supabase.auth.signOut();
  state.user = null;
  state.isBootstrappedSession = false;
  document.getElementById('dashboard-screen')?.classList.add('hidden');
  document.getElementById('login-screen')?.classList.remove('hidden');
  const pwd = document.getElementById('login-password');
  if (pwd) pwd.value = '';
  showToast('Đã đăng xuất khỏi phiên quản trị.', 'info');
}

async function getAccessTokenOrThrow() {
  if (!state.supabase) throw new Error('Chưa kết nối Supabase.');
  const { data, error } = await state.supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (error || !token) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }
  return token;
}

// ============================================================================
// 2. LOAD ALL WORKSPACE DATA FROM SUPABASE
// ============================================================================
async function loadAllWorkspaceData(silent = false) {
  if (!state.supabase) return;
  setSyncStatus('saving', 'Đang tải dữ liệu Supabase...');

  try {
    const [catRes, projRes, postsRes, mediaRes, profRes] = await Promise.all([
      state.supabase
        .from('project_categories')
        .select('*')
        .order('sort_order', { ascending: true }),
      state.supabase
        .from('projects')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('id', { ascending: true }),
      state.supabase
        .from('posts')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('published_date', { ascending: false }),
      state.supabase
        .from('media_assets')
        .select('*')
        .order('created_at', { ascending: false }),
      state.supabase.from('site_profile').select('*').eq('id', 'main').maybeSingle()
    ]);

    if (projRes.error) {
      throw new Error(
        `Không thể đọc bảng Supabase (${projRes.error.message}). Hãy chắc chắn bạn đã chạy file supabase/schema.sql trên Supabase SQL Editor.`
      );
    }

    state.categories =
      Array.isArray(catRes.data) && catRes.data.length ? catRes.data : [...DEFAULT_CATEGORIES];
    state.projects = Array.isArray(projRes.data) ? projRes.data : [];
    state.posts = Array.isArray(postsRes.data) ? postsRes.data : [];
    state.mediaAssets = Array.isArray(mediaRes.data) ? mediaRes.data : [];
    state.profileRow = profRes.data || null;

    // Nếu bảng dữ liệu trống hoàn toàn -> Hiển thị banner gợi ý Import 1 chạm
    const isEmptyDatabase =
      state.projects.length === 0 && state.posts.length === 0 && !state.profileRow;
    document.getElementById('import-legacy-banner')?.classList.toggle('hidden', !isEmptyDatabase);

    // Nếu profileRow chưa có trên Supabase, tạm nạp bản xem trước từ content/profile.json để form không trống
    if (!state.profileRow) {
      try {
        const fallbackProf = await fetch(`/content/profile.json?t=${Date.now()}`).then((r) =>
          r.json()
        );
        state.profileRow = {
          id: 'main',
          site_meta: fallbackProf.siteMeta || {},
          hero: fallbackProf.hero || {},
          about: fallbackProf.about || {},
          academic_leadership: fallbackProf.academicLeadership || {},
          contact: fallbackProf.contact || {},
          portfolio_header: {},
          posts_header: {}
        };
      } catch (_) {}
    }

    renderProjectsAdmin();
    renderPostsAdmin();
    renderMediaGrid();
    populateProfileForm();
    updateSidebarBadges();
    setSyncStatus('synced', 'Đồng bộ trực tiếp Supabase');

    if (!silent) {
      if (isEmptyDatabase) {
        showToast(
          'Cơ sở dữ liệu Supabase đã sẵn sàng! Bấm "Import Dữ Liệu Gốc Ngay" để chuyển toàn bộ nội dung cũ vào Supabase.',
          'info'
        );
      } else {
        showToast('Đã đồng bộ dữ liệu mới nhất từ Supabase!', 'success');
      }
    }
  } catch (err) {
    setSyncStatus('error', 'Lỗi kết nối bảng');
    showToast(err.message, 'error');
  }
}

function setSyncStatus(mode, label) {
  const pill = document.getElementById('sync-status-pill');
  if (!pill) return;

  if (mode === 'saving') {
    pill.className =
      'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold bg-amber-950/80 text-gold-light border border-gold/50';
    pill.innerHTML = `<i class="fa-solid fa-circle-notch fa-spin text-[10px] text-gold"></i><span>${escapeHtml(label)}</span>`;
  } else if (mode === 'error') {
    pill.className =
      'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold bg-red-950/80 text-red-200 border border-red-500/40';
    pill.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-red-400"></span><span>${escapeHtml(label)}</span>`;
  } else {
    pill.className =
      'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold bg-emerald-950/70 text-emerald-300 border border-emerald-500/30';
    pill.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span><span>${escapeHtml(label)}</span>`;
  }
}

function updateSidebarBadges() {
  setText('badge-count-projects', String(state.projects.length));
  setText('badge-count-posts', String(state.posts.length));
  setText('badge-count-media', String(state.mediaAssets.length));
  setText('media-total-label', String(state.mediaAssets.length));

  const videoCount = state.mediaAssets.filter((m) => m.media_type === 'video').length;
  const imgCount = state.mediaAssets.filter((m) => m.media_type !== 'video').length;
  setText('media-video-count', String(videoCount));
  setText('media-image-count', String(imgCount));
}

// ============================================================================
// NAVIGATION
// ============================================================================
function bindNavigationEvents() {
  document.querySelectorAll('.cms-nav-btn[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchTab(btn.getAttribute('data-tab'));
    });
  });

  document.getElementById('logout-btn')?.addEventListener('click', logoutAdmin);
  document.getElementById('mobile-logout-btn')?.addEventListener('click', logoutAdmin);
  document.getElementById('reload-data-btn')?.addEventListener('click', () =>
    loadAllWorkspaceData(false)
  );
  document.getElementById('banner-import-btn')?.addEventListener('click', () =>
    importLegacyContentToSupabase(false)
  );
}

function switchTab(tabId) {
  state.activeTab = tabId;
  document.querySelectorAll('.cms-nav-btn[data-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-tab') === tabId);
  });

  ['projects', 'posts', 'media', 'profile', 'settings'].forEach((id) => {
    const sec = document.getElementById(`tab-${id}`);
    if (sec) sec.classList.toggle('hidden', id !== tabId);
  });

  setText('current-tab-heading', TAB_TITLES[tabId] || 'Quản trị nội dung');
}

// ============================================================================
// 3. ONE-CLICK IMPORT EXISTING WEBSITE CONTENT INTO SUPABASE
// ============================================================================
async function importLegacyContentToSupabase(askConfirmIfNotEmpty = true) {
  if (!state.supabase) return;

  if (askConfirmIfNotEmpty && (state.projects.length > 0 || state.posts.length > 0)) {
    const ok = confirm(
      'Bảng Supabase đã có dữ liệu. Việc Import sẽ cập nhật / khôi phục lại 15 dự án gốc, 3 bài viết gốc và hồ sơ gốc từ thư mục content/*.json (các dự án mới có ID khác vẫn được giữ nguyên). Bạn muốn tiếp tục?'
    );
    if (!ok) return;
  }

  const bannerBtn = document.getElementById('banner-import-btn');
  const manualBtn = document.getElementById('manual-import-legacy-btn');
  if (bannerBtn) bannerBtn.disabled = true;
  if (manualBtn) manualBtn.disabled = true;
  setSyncStatus('saving', 'Đang Import dữ liệu gốc...');

  try {
    const [profileJson, projectsJson, postsJson] = await Promise.all([
      fetch(`/content/profile.json?t=${Date.now()}`, { cache: 'no-store' }).then((r) => r.json()),
      fetch(`/content/projects.json?t=${Date.now()}`, { cache: 'no-store' }).then((r) => r.json()),
      fetch(`/content/posts.json?t=${Date.now()}`, { cache: 'no-store' }).then((r) => r.json())
    ]);

    // 1. Upsert site_profile
    const profilePayload = {
      id: 'main',
      site_meta: profileJson.siteMeta || {},
      hero: {
        showreelVideoUrl: state.profileRow?.hero?.showreelVideoUrl || '',
        showreelBgEnabled: state.profileRow?.hero?.showreelBgEnabled ?? true,
        showreelBgMode: state.profileRow?.hero?.showreelBgMode || 'frame',
        showreelTitle:
          state.profileRow?.hero?.showreelTitle || 'Director’s Showreel — ThS. Trần Hoà Yên',
        ...(profileJson.hero || {})
      },
      about: profileJson.about || {},
      academic_leadership: profileJson.academicLeadership || {},
      contact: profileJson.contact || {},
      portfolio_header: {
        sectionTitle: projectsJson.sectionTitle || 'Dự Án & Tác Phẩm Tiêu Biểu',
        sectionSubtitle: projectsJson.sectionSubtitle || '',
        footnote:
          '*Hình ảnh & Video được lưu trữ tốc độ cao trên Cloudflare R2 và quản trị trực tiếp qua /admin'
      },
      posts_header: {
        sectionTitle: postsJson.sectionTitle || 'Góc Chia Sẻ & Ghi Chép Nghề Đạo Diễn',
        sectionSubtitle: postsJson.sectionSubtitle || ''
      }
    };

    const { error: profErr } = await state.supabase
      .from('site_profile')
      .upsert(profilePayload, { onConflict: 'id' });
    if (profErr) throw new Error(`Lỗi lưu site_profile: ${profErr.message}`);

    // 2. Upsert project_categories
    const categoriesPayload = (projectsJson.categories || DEFAULT_CATEGORIES).map((c, idx) => ({
      id: c.id,
      label: c.label,
      full_title: c.fullTitle || c.full_title || c.label,
      sort_order: idx
    }));

    const { error: catErr } = await state.supabase
      .from('project_categories')
      .upsert(categoriesPayload, { onConflict: 'id' });
    if (catErr) throw new Error(`Lỗi lưu project_categories: ${catErr.message}`);

    // 3. Upsert projects
    const projectsPayload = (projectsJson.projects || []).map((p, idx) => ({
      id: Number(p.id) || idx + 1,
      code: p.code || String(idx + 1).padStart(2, '0'),
      category_id: p.category,
      category_name: p.categoryName || '',
      title: p.title,
      role: p.role,
      organization: p.organization || '',
      format: p.format || '',
      image_url: p.image || '',
      image_note: p.imagePlaceholderNote || '',
      video_url: p.videoUrl || '',
      video_type: window.PortfolioSupabase.detectDbVideoType(p.videoUrl || ''),
      summary: p.summary || '',
      description: p.description || '',
      highlights: Array.isArray(p.highlights) ? p.highlights : [],
      gallery: Array.isArray(p.gallery) ? p.gallery : [],
      sort_order: idx,
      published: true
    }));

    if (projectsPayload.length) {
      const { error: projErr } = await state.supabase
        .from('projects')
        .upsert(projectsPayload, { onConflict: 'id' });
      if (projErr) throw new Error(`Lỗi lưu projects: ${projErr.message}`);
    }

    // 4. Upsert posts
    const postsPayload = (postsJson.posts || []).map((post, idx) => ({
      id: Number(post.id) || idx + 1,
      slug: post.slug,
      title: post.title,
      published_date: post.date || new Date().toISOString().slice(0, 10),
      category: post.category || 'Góc Chia Sẻ',
      read_time: post.readTime || '4 phút đọc',
      cover_image: post.coverImage || '',
      video_url: post.videoUrl || '',
      excerpt: post.excerpt || '',
      content: post.content || '',
      published: post.published !== false,
      sort_order: idx
    }));

    if (postsPayload.length) {
      const { error: postsErr } = await state.supabase
        .from('posts')
        .upsert(postsPayload, { onConflict: 'slug' });
      if (postsErr) throw new Error(`Lỗi lưu posts: ${postsErr.message}`);
    }

    // 4.5. Import danh mục 23+ hình ảnh hiện có trong public/images/uploads/ vào bảng media_assets
    try {
      const uploadsIndex = await fetch(`/public/images/uploads/index.json?t=${Date.now()}`, {
        cache: 'no-store'
      }).then((r) => (r.ok ? r.json() : { files: [] }));

      if (Array.isArray(uploadsIndex.files) && uploadsIndex.files.length) {
        const legacyMediaPayload = uploadsIndex.files.map((f) => ({
          file_name: f.name,
          object_key: `legacy/public/images/uploads/${f.name}`,
          public_url: f.publicUrl || `/public/images/uploads/${f.name}`,
          media_type: 'image',
          mime_type: f.name.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg',
          size_bytes: Number(f.size) || 0,
          alt_text: f.name.replace(/\.[^.]+$/, '')
        }));

        await state.supabase
          .from('media_assets')
          .upsert(legacyMediaPayload, { onConflict: 'object_key' });
      }
    } catch (_) {}

    // 5. Đồng bộ bộ đếm ID tự tăng trên PostgreSQL
    await state.supabase.rpc('sync_identity_sequences').catch(() => {});

    document.getElementById('import-legacy-banner')?.classList.add('hidden');
    await loadAllWorkspaceData(true);

    showToast(
      `Import hoàn tất! Đã chuyển ${projectsPayload.length} dự án, ${postsPayload.length} bài viết và hồ sơ cá nhân vào Supabase.`,
      'success'
    );
  } catch (err) {
    setSyncStatus('error', 'Lỗi Import');
    showToast(`Không thể Import dữ liệu: ${err.message}`, 'error');
  } finally {
    if (bannerBtn) bannerBtn.disabled = false;
    if (manualBtn) manualBtn.disabled = false;
  }
}

// ============================================================================
// 4. CLOUDFLARE R2 DIRECT PRESIGNED PUT UPLOADER (WITH LIVE % PROGRESS BAR)
// ============================================================================
async function uploadFilesToR2(fileList, options = {}) {
  const files = Array.from(fileList || []);
  if (!files.length) return [];

  const shouldOptimizeImages =
    options.optimizeImages ??
    (document.getElementById('media-optimize-toggle')?.checked !== false);

  const onFileProgress = options.onProgress || null;
  const globalBanner = document.getElementById('global-upload-banner');
  const globalFileName = document.getElementById('global-upload-filename');
  const globalBytes = document.getElementById('global-upload-bytes');
  const globalPercent = document.getElementById('global-upload-percent');
  const globalBar = document.getElementById('global-upload-bar');

  const tabProgressBox = document.getElementById('media-upload-progress');
  const tabProgressText = document.getElementById('media-upload-progress-text');
  const tabProgressPct = document.getElementById('media-upload-progress-pct');
  const tabProgressBar = document.getElementById('media-upload-progress-bar');
  const tabProgressSub = document.getElementById('media-upload-progress-sub');

  const uploadedRecords = [];

  globalBanner?.classList.remove('hidden');
  tabProgressBox?.classList.remove('hidden');

  try {
    const accessToken = await getAccessTokenOrThrow();

    for (let i = 0; i < files.length; i++) {
      const rawFile = files[i];
      const isImage = rawFile.type.startsWith('image/');
      const isVideo =
        rawFile.type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(rawFile.name);

      if (!isImage && !isVideo) {
        showToast(
          `Bỏ qua "${rawFile.name}": Chỉ hỗ trợ Ảnh (.jpg, .png, .webp, .svg, .gif, .avif) và Video (.mp4, .webm, .mov).`,
          'error'
        );
        continue;
      }

      // Chuẩn bị tệp & đọc thông số kích thước / thời lượng
      let uploadBlob = rawFile;
      let uploadName = rawFile.name;
      let contentType = rawFile.type;
      let meta = { width: null, height: null, duration: null };

      if (isImage) {
        const prepared = await prepareImageBlob(rawFile, shouldOptimizeImages);
        uploadBlob = prepared.blob;
        uploadName = prepared.fileName;
        contentType = prepared.contentType;
        meta.width = prepared.width;
        meta.height = prepared.height;
      } else if (isVideo) {
        meta = await extractVideoMetadata(rawFile);
        if (!contentType) {
          const ext = (rawFile.name.split('.').pop() || 'mp4').toLowerCase();
          contentType =
            ext === 'webm' ? 'video/webm' : ext === 'mov' ? 'video/quicktime' : 'video/mp4';
        }
      }

      const labelPrefix =
        files.length > 1 ? `(${i + 1}/${files.length}) ${uploadName}` : uploadName;

      const updateProgressUi = (pct, loaded, total) => {
        const safePct = Math.min(100, Math.max(0, Math.round(pct)));
        const bytesLabel = `${formatFileSize(loaded)} / ${formatFileSize(total)}`;

        if (globalFileName) globalFileName.textContent = `Đang tải lên R2: ${labelPrefix}`;
        if (globalBytes) globalBytes.textContent = bytesLabel;
        if (globalPercent) globalPercent.textContent = `${safePct}%`;
        if (globalBar) globalBar.style.width = `${safePct}%`;

        if (tabProgressText) tabProgressText.textContent = `Đang tải lên R2: ${labelPrefix}`;
        if (tabProgressPct) tabProgressPct.textContent = `${safePct}%`;
        if (tabProgressBar) tabProgressBar.style.width = `${safePct}%`;
        if (tabProgressSub) tabProgressSub.textContent = bytesLabel;

        if (onFileProgress) {
          onFileProgress({ percent: safePct, loaded, total, fileName: uploadName });
        }
      };

      updateProgressUi(0, 0, uploadBlob.size);

      // Bước 1: Xin cấp Presigned PUT URL từ Serverless API /api/r2-presign
      const presignRes = await fetch('/api/r2-presign', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`
        },
        body: JSON.stringify({
          fileName: uploadName,
          contentType,
          fileSize: uploadBlob.size
        })
      });

      const presignData = await presignRes.json().catch(() => ({}));
      if (!presignRes.ok || !presignData.uploadUrl) {
        throw new Error(
          presignData.error || `Không thể lấy Presigned URL từ máy chủ (HTTP ${presignRes.status}).`
        );
      }

      // Bước 2: Tải trực tiếp file từ trình duyệt lên bucket hoayen-media trên Cloudflare R2
      await putBlobWithProgress(
        presignData.uploadUrl,
        uploadBlob,
        presignData.contentType || contentType,
        (loaded, total) => {
          const pct = total > 0 ? (loaded / total) * 100 : 0;
          updateProgressUi(pct, loaded, total);
        }
      );

      updateProgressUi(100, uploadBlob.size, uploadBlob.size);

      // Bước 3: Lưu đường dẫn công khai https://media.hoayendirector.com/... vào bảng media_assets trên Supabase
      const insertPayload = {
        file_name: uploadName,
        object_key: presignData.objectKey,
        public_url: presignData.publicUrl,
        media_type: presignData.mediaType,
        mime_type: presignData.contentType || contentType,
        size_bytes: uploadBlob.size,
        width: meta.width,
        height: meta.height,
        duration_seconds: meta.duration,
        alt_text: uploadName.replace(/\.[^.]+$/, ''),
        uploaded_by: state.user?.id || null
      };

      const { data: savedAsset, error: dbErr } = await state.supabase
        .from('media_assets')
        .insert(insertPayload)
        .select('*')
        .single();

      if (dbErr) {
        throw new Error(`Tệp đã lên R2 nhưng lỗi lưu vào bảng media_assets: ${dbErr.message}`);
      }

      state.mediaAssets.unshift(savedAsset);
      uploadedRecords.push(savedAsset);
    }

    renderMediaGrid();
    updateSidebarBadges();

    if (uploadedRecords.length) {
      showToast(
        `Đã tải thành công ${uploadedRecords.length} tệp lên Cloudflare R2 (${uploadedRecords[0].public_url})!`,
        'success'
      );
    }
  } catch (err) {
    showToast(`Lỗi tải tệp lên Cloudflare R2: ${err.message}`, 'error');
  } finally {
    setTimeout(() => {
      globalBanner?.classList.add('hidden');
      tabProgressBox?.classList.add('hidden');
      if (globalBar) globalBar.style.width = '0%';
      if (tabProgressBar) tabProgressBar.style.width = '0%';
    }, 600);
  }

  return uploadedRecords;
}

function putBlobWithProgress(uploadUrl, blob, contentType, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    if (contentType) {
      xhr.setRequestHeader('Content-Type', contentType);
    }

    xhr.upload.addEventListener('progress', (evt) => {
      if (evt.lengthComputable && typeof onProgress === 'function') {
        onProgress(evt.loaded, evt.total);
      }
    });

    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(
          new Error(
            `Cloudflare R2 từ chối PUT (HTTP ${xhr.status}). Vui lòng kiểm tra khóa R2 hoặc cấu hình CORS trên bucket hoayen-media.`
          )
        );
      }
    });

    xhr.addEventListener('error', () => {
      reject(
        new Error(
          'Lỗi mạng hoặc CORS khi tải trực tiếp lên Cloudflare R2. Hãy đảm bảo bucket hoayen-media đã bật CORS cho phép phương thức PUT từ tên miền của bạn.'
        )
      );
    });

    xhr.addEventListener('abort', () => {
      reject(new Error('Quá trình tải lên đã bị hủy.'));
    });

    xhr.send(blob);
  });
}

async function prepareImageBlob(file, optimize = true) {
  const rawBaseName = file.name.replace(/\.[^.]+$/, '');
  const rawExt = (file.name.split('.').pop() || 'jpg').toLowerCase();
  const safeBase = slugifyVietnamese(rawBaseName) || `anh-${Date.now()}`;
  const isSvgOrGif = /svg|gif/i.test(file.type) || rawExt === 'svg' || rawExt === 'gif';

  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không thể đọc kích thước ảnh'));
      el.src = bitmapUrl;
    });

    if (!optimize || isSvgOrGif) {
      return {
        blob: file,
        fileName: `${safeBase}.${rawExt}`,
        contentType: file.type || 'image/jpeg',
        width: img.naturalWidth || img.width || null,
        height: img.naturalHeight || img.height || null
      };
    }

    const maxDim = 1920;
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;

    if (width > maxDim || height > maxDim) {
      if (width >= height) {
        height = Math.round((height * maxDim) / width);
        width = maxDim;
      } else {
        width = Math.round((width * maxDim) / height);
        height = maxDim;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, width, height);

    const keepPng = file.type === 'image/png';
    const outMime = keepPng ? 'image/png' : 'image/jpeg';
    const outExt = keepPng ? 'png' : 'jpg';

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Không thể nén ảnh'))),
        outMime,
        keepPng ? undefined : 0.88
      );
    });

    return {
      blob,
      fileName: `${safeBase}.${outExt}`,
      contentType: outMime,
      width,
      height
    };
  } catch (_) {
    return {
      blob: file,
      fileName: `${safeBase}.${rawExt}`,
      contentType: file.type || 'image/jpeg',
      width: null,
      height: null
    };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

function extractVideoMetadata(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;

    const cleanup = (result) => {
      URL.revokeObjectURL(url);
      resolve(result);
    };

    const timer = setTimeout(() => {
      cleanup({ width: null, height: null, duration: null });
    }, 6000);

    video.onloadedmetadata = () => {
      clearTimeout(timer);
      const dur = Number.isFinite(video.duration)
        ? Math.round(video.duration * 100) / 100
        : null;
      cleanup({
        width: video.videoWidth || null,
        height: video.videoHeight || null,
        duration: dur
      });
    };

    video.onerror = () => {
      clearTimeout(timer);
      cleanup({ width: null, height: null, duration: null });
    };

    video.src = url;
  });
}

// ============================================================================
// 5. TAB 1: DỰ ÁN & TÁC PHẨM (public.projects)
// ============================================================================
function bindProjectsEvents() {
  document.getElementById('project-search-input')?.addEventListener('input', renderProjectsAdmin);
  document.getElementById('project-filter-select')?.addEventListener('change', renderProjectsAdmin);

  document.getElementById('renumber-projects-btn')?.addEventListener('click', renumberAllProjects);
  document.getElementById('add-project-btn')?.addEventListener('click', () => openProjectEditor(null));
  document.getElementById('close-project-editor-btn')?.addEventListener('click', closeProjectEditor);
  document.getElementById('cancel-project-editor-btn')?.addEventListener('click', closeProjectEditor);

  document.getElementById('proj-edit-image')?.addEventListener('input', (e) => {
    document.getElementById('proj-edit-img-preview').src =
      resolvePreviewUrl(e.target.value) || EMPTY_GIF;
  });

  document.getElementById('proj-upload-img-btn')?.addEventListener('click', () => {
    triggerQuickSingleUpload('image', (asset) => {
      document.getElementById('proj-edit-image').value = asset.public_url;
      document.getElementById('proj-edit-img-preview').src = asset.public_url;
    });
  });

  document.getElementById('proj-pick-img-btn')?.addEventListener('click', () => {
    openMediaPicker('image', (asset) => {
      document.getElementById('proj-edit-image').value = asset.public_url;
      document.getElementById('proj-edit-img-preview').src = asset.public_url;
    });
  });

  // Video controls inside Project Editor Modal
  document.getElementById('proj-edit-video')?.addEventListener('input', (e) => {
    renderProjectEditorVideoPreview(e.target.value);
  });

  document.getElementById('proj-clear-video-btn')?.addEventListener('click', () => {
    document.getElementById('proj-edit-video').value = '';
    renderProjectEditorVideoPreview('');
  });

  document.getElementById('proj-upload-video-btn')?.addEventListener('click', () => {
    const progWrap = document.getElementById('proj-video-upload-progress');
    const progLabel = document.getElementById('proj-video-progress-label');
    const progPct = document.getElementById('proj-video-progress-pct');
    const progBar = document.getElementById('proj-video-progress-bar');

    triggerQuickSingleUpload(
      'video',
      (asset) => {
        document.getElementById('proj-edit-video').value = asset.public_url;
        renderProjectEditorVideoPreview(asset.public_url);
        progWrap?.classList.add('hidden');
      },
      ({ percent, loaded, total, fileName }) => {
        progWrap?.classList.remove('hidden');
        if (progLabel) {
          progLabel.textContent = `${fileName} (${formatFileSize(loaded)} / ${formatFileSize(total)})`;
        }
        if (progPct) progPct.textContent = `${percent}%`;
        if (progBar) progBar.style.width = `${percent}%`;
      }
    );
  });

  document.getElementById('proj-pick-video-btn')?.addEventListener('click', () => {
    openMediaPicker('video', (asset) => {
      document.getElementById('proj-edit-video').value = asset.public_url;
      renderProjectEditorVideoPreview(asset.public_url);
    });
  });

  document
    .getElementById('save-project-editor-btn')
    ?.addEventListener('click', saveProjectFromEditor);
}

function renderProjectEditorVideoPreview(rawUrl) {
  const wrap = document.getElementById('proj-edit-video-preview-wrap');
  const box = document.getElementById('proj-edit-video-preview');
  if (!wrap || !box) return;

  box.innerHTML = '';
  const parsed = window.PortfolioSupabase.parseVideoSource(rawUrl || '');
  if (parsed.type === 'none') {
    wrap.classList.add('hidden');
    return;
  }

  wrap.classList.remove('hidden');
  if (parsed.type === 'youtube') {
    box.innerHTML = `<iframe src="${escapeHtml(parsed.embedUrl)}" class="w-full h-full border-0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
  } else {
    box.innerHTML = `<video src="${escapeHtml(parsed.src)}" controls playsinline preload="metadata" class="w-full h-full object-contain bg-black"></video>`;
  }
}

function populateProjectCategorySelectors() {
  const cats = (state.categories.length ? state.categories : DEFAULT_CATEGORIES).filter(
    (c) => c.id !== 'all'
  );
  const filterSel = document.getElementById('project-filter-select');
  const editSel = document.getElementById('proj-edit-category');

  if (filterSel) {
    const current = filterSel.value || 'all';
    filterSel.innerHTML =
      `<option value="all">Tất cả nhóm danh mục (${state.projects.length})</option>` +
      cats.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.label)}</option>`).join('');
    filterSel.value = current;
  }

  if (editSel) {
    editSel.innerHTML = cats
      .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.full_title || c.label)}</option>`)
      .join('');
  }
}

function renderProjectsAdmin() {
  populateProjectCategorySelectors();
  const container = document.getElementById('admin-projects-list');
  if (!container) return;

  const q = (document.getElementById('project-search-input')?.value || '').trim().toLowerCase();
  const catFilter = document.getElementById('project-filter-select')?.value || 'all';

  const filtered = state.projects
    .map((proj, realIdx) => ({ proj, realIdx }))
    .filter(({ proj }) => {
      if (catFilter !== 'all' && proj.category_id !== catFilter) return false;
      if (!q) return true;
      return (
        (proj.title || '').toLowerCase().includes(q) ||
        (proj.role || '').toLowerCase().includes(q) ||
        (proj.organization || '').toLowerCase().includes(q) ||
        (proj.code || '').toLowerCase().includes(q)
      );
    });

  if (!filtered.length) {
    container.innerHTML = `
      <div class="p-10 rounded-2xl bg-slateDark border border-white/[0.06] text-center text-xs text-[#8E96A8]">
        ${
          state.projects.length === 0
            ? 'Bảng <code>projects</code> trên Supabase hiện đang trống. Hãy bấm <strong>“Import Dữ Liệu Gốc Ngay”</strong> hoặc <strong>“Thêm dự án mới”</strong>!'
            : 'Không tìm thấy dự án nào phù hợp bộ lọc.'
        }
      </div>
    `;
    return;
  }

  const canDrag = !q && catFilter === 'all';

  container.innerHTML = filtered
    .map(({ proj, realIdx }) => {
      const thumb = resolvePreviewUrl(proj.image_url) || EMPTY_GIF;
      const hasVideo = Boolean(proj.video_url && proj.video_url.trim());
      return `
      <div
        class="draggable-row rounded-2xl bg-slateDark border border-white/[0.08] hover:border-gold/40 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-all"
        ${canDrag ? `draggable="true" data-idx="${realIdx}"` : ''}
      >
        <div class="flex items-center gap-3.5 min-w-0 flex-1">
          ${
            canDrag
              ? `<span class="text-[#6E7687] hover:text-gold cursor-grab shrink-0 px-1" title="Kéo thả để sắp xếp"><i class="fa-solid fa-grip-vertical"></i></span>`
              : ''
          }
          <img src="${escapeHtml(thumb)}" alt="" class="w-16 h-12 rounded-lg object-cover bg-obsidian border border-white/10 shrink-0" />
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-gold/15 text-gold">#${escapeHtml(proj.code || String(realIdx + 1).padStart(2, '0'))}</span>
              <span class="text-[11px] px-2.5 py-0.5 rounded-full bg-obsidian text-gold-light border border-gold/25 truncate">${escapeHtml(proj.category_name || proj.category_id)}</span>
              ${
                hasVideo
                  ? `<span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-emerald-950/90 text-emerald-300 border border-emerald-500/35 inline-flex items-center gap-1">
                       <i class="fa-solid fa-video text-[9px]"></i>
                       <span>${proj.video_type === 'youtube' ? 'YouTube' : 'R2 Video'}</span>
                     </span>`
                  : ''
              }
            </div>
            <h4 class="font-editorial text-base font-bold text-ivory truncate mt-1">${escapeHtml(proj.title)}</h4>
            <p class="text-xs text-[#9BA3B4] truncate">${escapeHtml(proj.role)} • ${escapeHtml(proj.organization || '')}</p>
          </div>
        </div>

        <div class="flex items-center justify-end gap-1.5 shrink-0 border-t sm:border-t-0 border-white/[0.06] pt-2.5 sm:pt-0">
          <button type="button" onclick="moveProject(${realIdx}, -1)" ${realIdx === 0 ? 'disabled' : ''} title="Đưa lên trên" class="w-8 h-8 rounded-lg bg-obsidian border border-white/10 hover:border-gold/50 disabled:opacity-30 text-xs text-[#C8CDD8] cursor-pointer">
            <i class="fa-solid fa-arrow-up"></i>
          </button>
          <button type="button" onclick="moveProject(${realIdx}, 1)" ${realIdx === state.projects.length - 1 ? 'disabled' : ''} title="Đưa xuống dưới" class="w-8 h-8 rounded-lg bg-obsidian border border-white/10 hover:border-gold/50 disabled:opacity-30 text-xs text-[#C8CDD8] cursor-pointer">
            <i class="fa-solid fa-arrow-down"></i>
          </button>
          <button type="button" onclick="openProjectEditor(${Number(proj.id)})" class="px-3 py-1.5 rounded-lg bg-gold/15 border border-gold/35 hover:bg-gold hover:text-obsidian text-gold-light text-xs font-semibold transition-colors cursor-pointer">
            <i class="fa-regular fa-pen-to-square mr-1"></i>Sửa
          </button>
          <button type="button" onclick="deleteProject(${Number(proj.id)})" class="px-2.5 py-1.5 rounded-lg bg-obsidian border border-white/10 hover:border-red-500/50 text-red-300 text-xs cursor-pointer" title="Xóa dự án">
            <i class="fa-regular fa-trash-can"></i>
          </button>
        </div>
      </div>
    `;
    })
    .join('');

  if (canDrag) {
    container.querySelectorAll('.draggable-row[draggable="true"]').forEach((row) => {
      row.addEventListener('dragstart', () => {
        state.dragSourceProjectIdx = Number(row.getAttribute('data-idx'));
        row.classList.add('dragging');
      });
      row.addEventListener('dragend', () => {
        row.classList.remove('dragging');
        container
          .querySelectorAll('.draggable-row')
          .forEach((r) => r.classList.remove('drag-target'));
      });
      row.addEventListener('dragover', (e) => {
        e.preventDefault();
        row.classList.add('drag-target');
      });
      row.addEventListener('dragleave', () => row.classList.remove('drag-target'));
      row.addEventListener('drop', async (e) => {
        e.preventDefault();
        row.classList.remove('drag-target');
        const targetIdx = Number(row.getAttribute('data-idx'));
        if (state.dragSourceProjectIdx !== null && state.dragSourceProjectIdx !== targetIdx) {
          const [moved] = state.projects.splice(state.dragSourceProjectIdx, 1);
          state.projects.splice(targetIdx, 0, moved);
          renderProjectsAdmin();
          await persistProjectSortOrders();
        }
      });
    });
  }
}

async function persistProjectSortOrders(alsoUpdateCodes = false) {
  if (!state.supabase || !state.projects.length) return;
  setSyncStatus('saving', 'Đang lưu thứ tự...');
  try {
    await Promise.all(
      state.projects.map((p, idx) => {
        p.sort_order = idx;
        const patch = { sort_order: idx };
        if (alsoUpdateCodes) {
          p.code = String(idx + 1).padStart(2, '0');
          patch.code = p.code;
        }
        return state.supabase.from('projects').update(patch).eq('id', p.id);
      })
    );
    setSyncStatus('synced', 'Đồng bộ trực tiếp Supabase');
  } catch (err) {
    setSyncStatus('error', 'Lỗi lưu thứ tự');
    showToast(`Không thể lưu thứ tự dự án: ${err.message}`, 'error');
  }
}

async function renumberAllProjects() {
  if (!state.projects.length) return;
  await persistProjectSortOrders(true);
  renderProjectsAdmin();
  showToast(
    `Đã đánh lại mã số thứ tự #01 → #${String(state.projects.length).padStart(2, '0')} trên Supabase!`,
    'success'
  );
}

window.moveProject = async function moveProject(index, delta) {
  const target = index + delta;
  if (target < 0 || target >= state.projects.length) return;
  const tmp = state.projects[index];
  state.projects[index] = state.projects[target];
  state.projects[target] = tmp;
  renderProjectsAdmin();
  await persistProjectSortOrders(false);
};

window.deleteProject = async function deleteProject(projectId) {
  const proj = state.projects.find((p) => Number(p.id) === Number(projectId));
  if (!proj) return;
  if (!confirm(`Bạn có chắc chắn muốn xóa dự án "${proj.title}" khỏi Supabase không?`)) return;

  setSyncStatus('saving', 'Đang xóa dự án...');
  try {
    const { error } = await state.supabase.from('projects').delete().eq('id', proj.id);
    if (error) throw error;

    state.projects = state.projects.filter((p) => Number(p.id) !== Number(projectId));
    renderProjectsAdmin();
    updateSidebarBadges();
    setSyncStatus('synced', 'Đồng bộ trực tiếp Supabase');
    showToast(`Đã xóa dự án "${proj.title}" khỏi website!`, 'success');
  } catch (err) {
    setSyncStatus('error', 'Lỗi xóa');
    showToast(`Không thể xóa dự án: ${err.message}`, 'error');
  }
};

window.openProjectEditor = function openProjectEditor(projectId) {
  populateProjectCategorySelectors();
  const existing =
    projectId !== null ? state.projects.find((p) => Number(p.id) === Number(projectId)) : null;

  setText(
    'project-modal-heading',
    existing ? 'Chỉnh sửa Dự án & Video Tác phẩm' : 'Thêm Dự án / Chương trình Mới'
  );

  document.getElementById('proj-edit-id').value = existing ? String(existing.id) : '';
  document.getElementById('proj-edit-title').value = existing?.title || '';
  document.getElementById('proj-edit-code').value =
    existing?.code || String(state.projects.length + 1).padStart(2, '0');
  document.getElementById('proj-edit-category').value =
    existing?.category_id || 'cau-truyen-hinh';
  document.getElementById('proj-edit-role').value = existing?.role || '';
  document.getElementById('proj-edit-org').value = existing?.organization || '';
  document.getElementById('proj-edit-format').value = existing?.format || '';
  document.getElementById('proj-edit-image').value = existing?.image_url || '';
  document.getElementById('proj-edit-img-preview').src =
    resolvePreviewUrl(existing?.image_url) || EMPTY_GIF;
  document.getElementById('proj-edit-img-note').value = existing?.image_note || '';
  document.getElementById('proj-edit-video').value = existing?.video_url || '';
  document.getElementById('proj-video-upload-progress')?.classList.add('hidden');
  renderProjectEditorVideoPreview(existing?.video_url || '');

  document.getElementById('proj-edit-summary').value = existing?.summary || '';
  document.getElementById('proj-edit-description').value = existing?.description || '';
  document.getElementById('proj-edit-highlights').value = Array.isArray(existing?.highlights)
    ? existing.highlights.join('\n')
    : '';

  document.getElementById('project-editor-modal').classList.remove('hidden');
};

function closeProjectEditor() {
  renderProjectEditorVideoPreview('');
  document.getElementById('project-editor-modal').classList.add('hidden');
}

async function saveProjectFromEditor() {
  const title = document.getElementById('proj-edit-title').value.trim();
  const role = document.getElementById('proj-edit-role').value.trim();
  if (!title || !role) {
    showToast('Vui lòng nhập Tiêu đề dự án và Vai trò đạo diễn.', 'error');
    return;
  }

  const saveBtn = document.getElementById('save-project-editor-btn');
  saveBtn.disabled = true;
  setSyncStatus('saving', 'Đang lưu dự án...');

  try {
    // Đảm bảo bảng project_categories đã có danh mục trước khi lưu khóa ngoại
    if (!state.categories.length) {
      await state.supabase
        .from('project_categories')
        .upsert(DEFAULT_CATEGORIES, { onConflict: 'id' });
      state.categories = [...DEFAULT_CATEGORIES];
    }

    const catId = document.getElementById('proj-edit-category').value;
    const catObj = state.categories.find((c) => c.id === catId);
    const categoryName = catObj?.full_title || catObj?.label || catId;

    const highlights = document
      .getElementById('proj-edit-highlights')
      .value.split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    const videoUrl = document.getElementById('proj-edit-video').value.trim();
    const videoType = window.PortfolioSupabase.detectDbVideoType(videoUrl);
    const editIdRaw = document.getElementById('proj-edit-id').value;

    const payload = {
      code:
        document.getElementById('proj-edit-code').value.trim() ||
        String(state.projects.length + 1).padStart(2, '0'),
      category_id: catId,
      category_name: categoryName,
      title,
      role,
      organization: document.getElementById('proj-edit-org').value.trim(),
      format: document.getElementById('proj-edit-format').value.trim(),
      image_url:
        document.getElementById('proj-edit-image').value.trim() ||
        'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?auto=format&fit=crop&w=1000&q=80',
      image_note: document.getElementById('proj-edit-img-note').value.trim(),
      video_url: videoUrl,
      video_type: videoType,
      summary: document.getElementById('proj-edit-summary').value.trim(),
      description: document.getElementById('proj-edit-description').value.trim(),
      highlights,
      published: true
    };

    if (editIdRaw) {
      const { data, error } = await state.supabase
        .from('projects')
        .update(payload)
        .eq('id', Number(editIdRaw))
        .select('*')
        .single();
      if (error) throw error;

      const idx = state.projects.findIndex((p) => Number(p.id) === Number(editIdRaw));
      if (idx >= 0) state.projects[idx] = data;
    } else {
      // Đảm bảo danh mục tồn tại trên DB nếu mới tạo lần đầu
      await state.supabase
        .from('project_categories')
        .upsert(DEFAULT_CATEGORIES, { onConflict: 'id' });

      payload.sort_order = 0;
      const { data, error } = await state.supabase
        .from('projects')
        .insert(payload)
        .select('*')
        .single();
      if (error) throw error;

      state.projects.unshift(data);
      await persistProjectSortOrders(false);
    }

    closeProjectEditor();
    renderProjectsAdmin();
    updateSidebarBadges();
    setSyncStatus('synced', 'Đồng bộ trực tiếp Supabase');
    showToast(`Đã lưu dự án "${title}" trực tiếp lên website!`, 'success');
  } catch (err) {
    setSyncStatus('error', 'Lỗi lưu dự án');
    showToast(`Không thể lưu dự án: ${err.message}`, 'error');
  } finally {
    saveBtn.disabled = false;
  }
}

// ============================================================================
// 6. TAB 2: BÀI VIẾT & CHIA SẺ (public.posts)
// ============================================================================
function bindPostsEvents() {
  document.getElementById('new-post-btn')?.addEventListener('click', () => openPostEditor(null));
  document.getElementById('back-to-posts-btn')?.addEventListener('click', showPostsListView);
  document.getElementById('save-post-draft-btn')?.addEventListener('click', savePostFromEditor);

  const titleInput = document.getElementById('post-title-input');
  const slugInput = document.getElementById('post-slug-input');
  titleInput?.addEventListener('input', () => {
    if (!state.editingPostId) {
      slugInput.value = slugifyVietnamese(titleInput.value);
    }
  });

  const bodyInput = document.getElementById('post-body-input');
  bodyInput?.addEventListener('input', () => {
    const words = bodyInput.value.trim().split(/\s+/).filter(Boolean).length;
    const mins = Math.max(2, Math.ceil(words / 220));
    const rtInput = document.getElementById('post-readtime-input');
    if (rtInput && (!rtInput.value || /\d+\s*phút đọc/.test(rtInput.value))) {
      rtInput.value = `${mins} phút đọc`;
    }
  });

  document.getElementById('post-cover-input')?.addEventListener('input', (e) => {
    document.getElementById('post-cover-preview').src =
      resolvePreviewUrl(e.target.value) || EMPTY_GIF;
  });

  document.getElementById('post-upload-cover-btn')?.addEventListener('click', () => {
    triggerQuickSingleUpload('image', (asset) => {
      document.getElementById('post-cover-input').value = asset.public_url;
      document.getElementById('post-cover-preview').src = asset.public_url;
    });
  });

  document.getElementById('post-pick-cover-btn')?.addEventListener('click', () => {
    openMediaPicker('image', (asset) => {
      document.getElementById('post-cover-input').value = asset.public_url;
      document.getElementById('post-cover-preview').src = asset.public_url;
    });
  });

  document.getElementById('post-upload-video-btn')?.addEventListener('click', () => {
    triggerQuickSingleUpload('video', (asset) => {
      document.getElementById('post-video-input').value = asset.public_url;
    });
  });

  document.getElementById('post-pick-video-btn')?.addEventListener('click', () => {
    openMediaPicker('video', (asset) => {
      document.getElementById('post-video-input').value = asset.public_url;
    });
  });

  const writeBtn = document.getElementById('editor-mode-write');
  const prevBtn = document.getElementById('editor-mode-preview');
  const toolbar = document.getElementById('md-toolbar');
  const previewBox = document.getElementById('post-body-preview');

  writeBtn?.addEventListener('click', () => {
    writeBtn.className = 'px-3 py-1 rounded-md bg-gold text-obsidian font-semibold cursor-pointer';
    prevBtn.className = 'px-3 py-1 rounded-md text-[#B2B8C6] hover:text-ivory cursor-pointer';
    bodyInput.classList.remove('hidden');
    toolbar.classList.remove('hidden');
    previewBox.classList.add('hidden');
  });

  prevBtn?.addEventListener('click', () => {
    prevBtn.className = 'px-3 py-1 rounded-md bg-gold text-obsidian font-semibold cursor-pointer';
    writeBtn.className = 'px-3 py-1 rounded-md text-[#B2B8C6] hover:text-ivory cursor-pointer';
    previewBox.innerHTML = renderPreviewMarkdown(bodyInput.value);
    bodyInput.classList.add('hidden');
    toolbar.classList.add('hidden');
    previewBox.classList.remove('hidden');
  });

  document.querySelectorAll('#md-toolbar [data-md]').forEach((btn) => {
    btn.addEventListener('click', () => applyMarkdownFormat(btn.getAttribute('data-md')));
  });

  document.getElementById('md-insert-image-btn')?.addEventListener('click', () => {
    openMediaPicker('image', (asset) => {
      insertAtCursor(bodyInput, `\n![Hình minh họa](${asset.public_url})\n`);
    });
  });

  document.getElementById('md-insert-video-btn')?.addEventListener('click', () => {
    openMediaPicker('video', (asset) => {
      insertAtCursor(bodyInput, `\n![Video tư liệu](${asset.public_url})\n`);
    });
  });
}

function renderPostsAdmin() {
  const container = document.getElementById('admin-posts-list');
  if (!container) return;

  if (!state.posts.length) {
    container.innerHTML = `
      <div class="p-10 rounded-2xl bg-slateDark border border-white/[0.06] text-center text-xs text-[#8E96A8]">
        Chưa có bài viết nào trên Supabase. Bấm <strong>“Import Dữ Liệu Gốc Ngay”</strong> hoặc <strong>“Soạn bài viết mới”</strong>!
      </div>
    `;
    return;
  }

  container.innerHTML = state.posts
    .map((p, idx) => {
      const thumb = resolvePreviewUrl(p.cover_image) || EMPTY_GIF;
      const isPub = p.published !== false;
      const hasVideo = Boolean(p.video_url && p.video_url.trim());
      return `
      <div class="rounded-2xl bg-slateDark border border-white/[0.08] hover:border-gold/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-all">
        <div class="flex items-center gap-3.5 min-w-0 flex-1">
          <img src="${escapeHtml(thumb)}" alt="" class="w-20 h-14 rounded-xl object-cover bg-obsidian border border-white/10 shrink-0" />
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-[11px] px-2.5 py-0.5 rounded-full ${
                isPub
                  ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-500/30'
                  : 'bg-zinc-800 text-zinc-300 border border-white/10'
              }">${isPub ? 'Công khai' : 'Bản nháp'}</span>
              <span class="text-[11px] text-gold font-medium">${escapeHtml(p.category || 'Góc Chia Sẻ')}</span>
              <span class="text-[11px] text-[#7C8496]">• ${escapeHtml(p.published_date || '')}</span>
              ${
                hasVideo
                  ? `<span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-gold/20 text-gold-light"><i class="fa-solid fa-video mr-1"></i>Video</span>`
                  : ''
              }
            </div>
            <h4 class="font-editorial text-base font-bold text-ivory truncate mt-1">${escapeHtml(p.title)}</h4>
            <p class="text-xs text-[#9BA3B4] truncate mt-0.5">${escapeHtml(p.excerpt || '')}</p>
          </div>
        </div>

        <div class="flex items-center justify-end gap-1.5 shrink-0">
          <button type="button" onclick="movePost(${idx}, -1)" ${idx === 0 ? 'disabled' : ''} class="w-8 h-8 rounded-lg bg-obsidian border border-white/10 hover:border-gold/50 disabled:opacity-30 text-xs text-[#C8CDD8] cursor-pointer" title="Đưa lên trên">
            <i class="fa-solid fa-arrow-up"></i>
          </button>
          <button type="button" onclick="movePost(${idx}, 1)" ${idx === state.posts.length - 1 ? 'disabled' : ''} class="w-8 h-8 rounded-lg bg-obsidian border border-white/10 hover:border-gold/50 disabled:opacity-30 text-xs text-[#C8CDD8] cursor-pointer" title="Đưa xuống dưới">
            <i class="fa-solid fa-arrow-down"></i>
          </button>
          <button type="button" onclick="openPostEditor(${Number(p.id)})" class="px-3 py-1.5 rounded-lg bg-gold/15 border border-gold/35 hover:bg-gold hover:text-obsidian text-gold-light text-xs font-semibold transition-colors cursor-pointer">
            <i class="fa-regular fa-pen-to-square mr-1"></i>Sửa bài
          </button>
          <button type="button" onclick="deletePost(${Number(p.id)})" class="px-2.5 py-1.5 rounded-lg bg-obsidian border border-white/10 hover:border-red-500/50 text-red-300 text-xs cursor-pointer" title="Xóa bài viết">
            <i class="fa-regular fa-trash-can"></i>
          </button>
        </div>
      </div>
    `;
    })
    .join('');
}

window.movePost = async function movePost(idx, delta) {
  const target = idx + delta;
  if (target < 0 || target >= state.posts.length) return;
  const tmp = state.posts[idx];
  state.posts[idx] = state.posts[target];
  state.posts[target] = tmp;
  renderPostsAdmin();

  setSyncStatus('saving', 'Đang lưu thứ tự...');
  await Promise.all(
    state.posts.map((p, orderIdx) => {
      p.sort_order = orderIdx;
      return state.supabase.from('posts').update({ sort_order: orderIdx }).eq('id', p.id);
    })
  );
  setSyncStatus('synced', 'Đồng bộ trực tiếp Supabase');
};

window.deletePost = async function deletePost(postId) {
  const post = state.posts.find((p) => Number(p.id) === Number(postId));
  if (!post) return;
  if (!confirm(`Xóa bài viết "${post.title}" khỏi Supabase?`)) return;

  setSyncStatus('saving', 'Đang xóa bài viết...');
  try {
    const { error } = await state.supabase.from('posts').delete().eq('id', post.id);
    if (error) throw error;

    state.posts = state.posts.filter((p) => Number(p.id) !== Number(postId));
    renderPostsAdmin();
    updateSidebarBadges();
    setSyncStatus('synced', 'Đồng bộ trực tiếp Supabase');
    showToast(`Đã xóa bài viết "${post.title}".`, 'success');
  } catch (err) {
    setSyncStatus('error', 'Lỗi xóa bài');
    showToast(`Không thể xóa bài viết: ${err.message}`, 'error');
  }
};

window.openPostEditor = function openPostEditor(postId) {
  const existing =
    postId !== null ? state.posts.find((p) => Number(p.id) === Number(postId)) : null;
  state.editingPostId = existing ? existing.id : null;
  state.editingPostOriginalSlug = existing ? existing.slug : null;

  const today = new Date().toISOString().slice(0, 10);
  document.getElementById('post-id-input').value = existing ? String(existing.id) : '';
  document.getElementById('post-title-input').value = existing?.title || '';
  document.getElementById('post-slug-input').value = existing?.slug || '';
  document.getElementById('post-date-input').value = existing?.published_date || today;
  document.getElementById('post-category-input').value =
    existing?.category || 'Hậu trường Đạo diễn';
  document.getElementById('post-readtime-input').value = existing?.read_time || '4 phút đọc';
  document.getElementById('post-published-input').value =
    existing?.published === false ? 'false' : 'true';
  document.getElementById('post-cover-input').value = existing?.cover_image || '';
  document.getElementById('post-cover-preview').src =
    resolvePreviewUrl(existing?.cover_image) || EMPTY_GIF;
  document.getElementById('post-video-input').value = existing?.video_url || '';
  document.getElementById('post-excerpt-input').value = existing?.excerpt || '';
  document.getElementById('post-body-input').value = existing?.content || '';

  document.getElementById('editor-mode-write')?.click();
  document.getElementById('posts-list-view').classList.add('hidden');
  document.getElementById('post-editor-view').classList.remove('hidden');
};

function showPostsListView() {
  document.getElementById('post-editor-view').classList.add('hidden');
  document.getElementById('posts-list-view').classList.remove('hidden');
}

async function savePostFromEditor() {
  const title = document.getElementById('post-title-input').value.trim();
  let slug = slugifyVietnamese(document.getElementById('post-slug-input').value.trim() || title);
  const content = document.getElementById('post-body-input').value.trim();

  if (!title || !slug) {
    showToast('Vui lòng nhập Tiêu đề bài viết.', 'error');
    return;
  }

  const duplicate = state.posts.find(
    (p) => p.slug === slug && Number(p.id) !== Number(state.editingPostId)
  );
  if (duplicate) {
    slug = `${slug}-${Date.now().toString().slice(-4)}`;
  }

  const saveBtn = document.getElementById('save-post-draft-btn');
  saveBtn.disabled = true;
  setSyncStatus('saving', 'Đang lưu bài viết...');

  try {
    const payload = {
      slug,
      title,
      published_date:
        document.getElementById('post-date-input').value || new Date().toISOString().slice(0, 10),
      category: document.getElementById('post-category-input').value.trim() || 'Góc Chia Sẻ',
      read_time: document.getElementById('post-readtime-input').value.trim() || '4 phút đọc',
      cover_image:
        document.getElementById('post-cover-input').value.trim() ||
        'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?auto=format&fit=crop&w=1200&q=85',
      video_url: document.getElementById('post-video-input').value.trim(),
      excerpt: document.getElementById('post-excerpt-input').value.trim(),
      published: document.getElementById('post-published-input').value !== 'false',
      content
    };

    if (state.editingPostId) {
      const { data, error } = await state.supabase
        .from('posts')
        .update(payload)
        .eq('id', Number(state.editingPostId))
        .select('*')
        .single();
      if (error) throw error;

      const idx = state.posts.findIndex((p) => Number(p.id) === Number(state.editingPostId));
      if (idx >= 0) state.posts[idx] = data;
    } else {
      payload.sort_order = 0;
      const { data, error } = await state.supabase
        .from('posts')
        .insert(payload)
        .select('*')
        .single();
      if (error) throw error;

      state.posts.unshift(data);
    }

    showPostsListView();
    renderPostsAdmin();
    updateSidebarBadges();
    setSyncStatus('synced', 'Đồng bộ trực tiếp Supabase');
    showToast(`Đã lưu bài viết "${title}" lên Supabase!`, 'success');
  } catch (err) {
    setSyncStatus('error', 'Lỗi lưu bài');
    showToast(`Không thể lưu bài viết: ${err.message}`, 'error');
  } finally {
    saveBtn.disabled = false;
  }
}

function applyMarkdownFormat(type) {
  const ta = document.getElementById('post-body-input');
  if (!ta) return;
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const sel = ta.value.slice(start, end);

  let insert = '';
  if (type === 'bold') insert = `**${sel || 'chữ in đậm'}**`;
  else if (type === 'italic') insert = `*${sel || 'chữ in nghiêng'}*`;
  else if (type === 'h2') insert = `\n## ${sel || 'Tiêu đề mục lớn'}\n`;
  else if (type === 'h3') insert = `\n### ${sel || 'Tiêu đề mục nhỏ'}\n`;
  else if (type === 'quote') insert = `\n> "${sel || 'Câu trích dẫn tâm đắc...'}"\n`;
  else if (type === 'ul') insert = `\n- ${sel || 'Ý chính thứ nhất'}\n- Ý chính thứ hai\n`;
  else if (type === 'link') {
    const url = prompt('Nhập đường dẫn liên kết (https://...):', 'https://');
    if (!url) return;
    insert = `[${sel || 'Nội dung liên kết'}](${url})`;
  }

  insertAtCursor(ta, insert);
}

function insertAtCursor(ta, text) {
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  ta.value = ta.value.slice(0, start) + text + ta.value.slice(end);
  ta.focus();
  ta.selectionStart = ta.selectionEnd = start + text.length;
}

// ============================================================================
// 7. TAB 3: KHO MEDIA CLOUDFLARE R2 (public.media_assets + bucket hoayen-media)
// ============================================================================
function bindMediaEvents() {
  const dropzone = document.getElementById('media-dropzone');
  const fileInput = document.getElementById('media-file-input');

  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('drag-over');
  });
  dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
  dropzone?.addEventListener('drop', async (e) => {
    e.preventDefault();
    dropzone.classList.remove('drag-over');
    if (e.dataTransfer?.files?.length) {
      await uploadFilesToR2(e.dataTransfer.files);
    }
  });

  fileInput?.addEventListener('change', async (e) => {
    if (e.target.files?.length) {
      await uploadFilesToR2(e.target.files);
      fileInput.value = '';
    }
  });

  document.querySelectorAll('.media-filter-btn[data-media-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mediaFilter = btn.getAttribute('data-media-filter') || 'all';
      document.querySelectorAll('.media-filter-btn[data-media-filter]').forEach((b) => {
        const active = b.getAttribute('data-media-filter') === state.mediaFilter;
        b.className = active
          ? 'media-filter-btn px-3.5 py-1.5 rounded-full text-xs font-semibold bg-gold text-obsidian cursor-pointer'
          : 'media-filter-btn px-3.5 py-1.5 rounded-full text-xs font-medium bg-slateDark border border-white/10 text-[#C8CDD8] hover:border-gold/40 cursor-pointer';
      });
      renderMediaGrid();
    });
  });

  document.getElementById('refresh-media-btn')?.addEventListener('click', async () => {
    const { data, error } = await state.supabase
      .from('media_assets')
      .select('*')
      .order('created_at', { ascending: false });
    if (!error && Array.isArray(data)) {
      state.mediaAssets = data;
      renderMediaGrid();
      updateSidebarBadges();
      showToast('Đã làm mới danh sách Kho Media Cloudflare R2.', 'info');
    }
  });

  // Quick single image/video upload hidden inputs
  const singleImgInput = document.getElementById('quick-single-image-input');
  singleImgInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    singleImgInput.value = '';
    if (!file) return;
    const cb = state.quickUploadCallback;
    const onProg = state.quickUploadProgress;
    state.quickUploadCallback = null;
    state.quickUploadProgress = null;
    const uploaded = await uploadFilesToR2([file], { onProgress: onProg });
    if (uploaded.length && typeof cb === 'function') {
      cb(uploaded[0]);
    }
  });

  const singleVidInput = document.getElementById('quick-single-video-input');
  singleVidInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    singleVidInput.value = '';
    if (!file) return;
    const cb = state.quickUploadCallback;
    const onProg = state.quickUploadProgress;
    state.quickUploadCallback = null;
    state.quickUploadProgress = null;
    const uploaded = await uploadFilesToR2([file], {
      optimizeImages: false,
      onProgress: onProg
    });
    if (uploaded.length && typeof cb === 'function') {
      cb(uploaded[0]);
    }
  });

  // Media Picker modal
  document.getElementById('close-media-picker-btn')?.addEventListener('click', () => {
    document.getElementById('media-picker-modal').classList.add('hidden');
  });

  const pickerUpload = document.getElementById('picker-upload-input');
  pickerUpload?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    pickerUpload.value = '';
    if (!file) return;
    const uploaded = await uploadFilesToR2([file]);
    if (uploaded.length && typeof state.mediaPickerCallback === 'function') {
      state.mediaPickerCallback(uploaded[0]);
      document.getElementById('media-picker-modal').classList.add('hidden');
    }
  });
}

function triggerQuickSingleUpload(mediaType = 'image', callback, onProgress = null) {
  state.quickUploadCallback = callback;
  state.quickUploadProgress = onProgress;
  if (mediaType === 'video') {
    document.getElementById('quick-single-video-input')?.click();
  } else {
    document.getElementById('quick-single-image-input')?.click();
  }
}

function openMediaPicker(mediaType = 'all', callback) {
  state.mediaPickerType = mediaType;
  state.mediaPickerCallback = callback;

  const pickerInput = document.getElementById('picker-upload-input');
  const pickerBtnLabel = document.getElementById('picker-upload-btn-label');
  if (pickerInput) {
    pickerInput.accept =
      mediaType === 'video'
        ? 'video/mp4,video/webm,video/quicktime'
        : mediaType === 'image'
          ? 'image/*'
          : 'image/*,video/mp4,video/webm,video/quicktime';
  }
  if (pickerBtnLabel) {
    pickerBtnLabel.textContent =
      mediaType === 'video'
        ? 'Tải Video (.mp4) mới lên R2'
        : mediaType === 'image'
          ? 'Tải Ảnh mới lên R2'
          : 'Tải tệp mới lên R2';
  }

  const items = state.mediaAssets.filter((m) =>
    mediaType === 'all' ? true : m.media_type === mediaType
  );

  const grid = document.getElementById('media-picker-grid');
  if (grid) {
    if (!items.length) {
      grid.innerHTML = `
        <div class="col-span-full py-10 text-center text-xs text-[#8E96A8]">
          Chưa có ${mediaType === 'video' ? 'video (.mp4)' : 'hình ảnh'} nào trong Kho Cloudflare R2. Hãy bấm nút tải lên ở góc trên!
        </div>
      `;
    } else {
      grid.innerHTML = items
        .map((m) => {
          const isVid = m.media_type === 'video';
          return `
          <button
            type="button"
            data-pick-id="${escapeHtml(m.id)}"
            class="group rounded-xl overflow-hidden bg-obsidian border border-white/10 hover:border-gold text-left transition-all cursor-pointer flex flex-col"
          >
            <div class="relative aspect-video w-full bg-black overflow-hidden flex items-center justify-center">
              ${
                isVid
                  ? `<video src="${escapeHtml(m.public_url)}" preload="metadata" muted playsinline class="w-full h-full object-cover"></video>
                     <span class="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-gold text-obsidian text-[10px] font-bold uppercase">MP4</span>`
                  : `<img src="${escapeHtml(m.public_url)}" alt="" class="w-full h-full object-cover group-hover:scale-105 transition-transform" loading="lazy" />`
              }
            </div>
            <div class="p-2 w-full">
              <p class="text-[11px] font-semibold text-ivory truncate">${escapeHtml(m.file_name)}</p>
              <p class="text-[10px] text-[#7C8496] font-mono">${escapeHtml(formatFileSize(m.size_bytes || 0))}</p>
            </div>
          </button>
        `;
        })
        .join('');

      grid.querySelectorAll('[data-pick-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-pick-id');
          const found = state.mediaAssets.find((x) => x.id === id);
          if (found && typeof state.mediaPickerCallback === 'function') {
            state.mediaPickerCallback(found);
          }
          document.getElementById('media-picker-modal').classList.add('hidden');
        });
      });
    }
  }

  document.getElementById('media-picker-modal').classList.remove('hidden');
}

function renderMediaGrid() {
  const grid = document.getElementById('media-grid');
  if (!grid) return;

  const list = state.mediaAssets.filter((m) =>
    state.mediaFilter === 'all' ? true : m.media_type === state.mediaFilter
  );

  if (!list.length) {
    grid.innerHTML = `
      <div class="col-span-full p-10 rounded-2xl bg-slateDark border border-white/[0.06] text-center text-xs text-[#8E96A8]">
        Kho Cloudflare R2 (<code>hoayen-media</code>) chưa có tệp nào thuộc mục này. Hãy kéo thả Video (<code>.mp4</code>) hoặc Ảnh vào khung phía trên để tải lên!
      </div>
    `;
    return;
  }

  grid.innerHTML = list
    .map((m) => {
      const isVid = m.media_type === 'video';
      const sizeStr = formatFileSize(m.size_bytes || 0);
      const durStr =
        isVid && m.duration_seconds ? ` • ${formatDuration(Number(m.duration_seconds))}` : '';
      const dimStr = !isVid && m.width && m.height ? ` • ${m.width}×${m.height}` : '';

      return `
      <div class="rounded-2xl bg-slateDark border border-white/[0.08] hover:border-gold/40 overflow-hidden flex flex-col justify-between group">
        <div class="relative aspect-video bg-obsidian overflow-hidden">
          ${
            isVid
              ? `<video src="${escapeHtml(m.public_url)}" controls preload="metadata" playsinline class="w-full h-full object-contain bg-black"></video>
                 <span class="pointer-events-none absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-gold text-obsidian text-[10px] font-bold uppercase shadow">
                   <i class="fa-solid fa-film mr-1"></i>Video
                 </span>`
              : `<img src="${escapeHtml(m.public_url)}" alt="${escapeHtml(m.file_name)}" loading="lazy" class="w-full h-full object-cover" />`
          }
        </div>
        <div class="p-3.5 space-y-2.5">
          <div>
            <p class="text-xs font-semibold text-ivory truncate" title="${escapeHtml(m.file_name)}">${escapeHtml(m.file_name)}</p>
            <p class="text-[10px] text-[#7C8496] font-mono truncate">${escapeHtml(sizeStr + durStr + dimStr)}</p>
            <p class="text-[10px] text-gold-light/80 font-mono truncate mt-0.5" title="${escapeHtml(m.public_url)}">${escapeHtml(m.public_url)}</p>
          </div>
          <div class="flex items-center justify-between gap-1.5 pt-1.5 border-t border-white/[0.06]">
            <button type="button" onclick="copyMediaUrl('${escapeHtml(m.public_url)}')" class="flex-1 py-1.5 px-2 rounded-lg bg-obsidian border border-white/10 hover:border-gold/50 text-[11px] text-[#C8CDD8] hover:text-gold-light cursor-pointer">
              <i class="fa-regular fa-copy mr-1"></i>Copy URL
            </button>
            ${
              isVid
                ? `<button type="button" onclick="useAsHeroShowreel('${escapeHtml(m.public_url)}')" title="Đặt làm Video Showreel Hero" class="py-1.5 px-2 rounded-lg bg-obsidian border border-white/10 hover:border-gold/50 text-[11px] text-gold cursor-pointer">
                     <i class="fa-solid fa-clapperboard"></i>
                   </button>`
                : `<button type="button" onclick="useAsHeroPortrait('${escapeHtml(m.public_url)}')" title="Đặt làm Ảnh Chân dung Hero" class="py-1.5 px-2 rounded-lg bg-obsidian border border-white/10 hover:border-gold/50 text-[11px] text-gold cursor-pointer">
                     <i class="fa-regular fa-user"></i>
                   </button>`
            }
            <button type="button" onclick="deleteMediaAsset('${escapeHtml(m.id)}')" title="Xóa tệp khỏi Cloudflare R2 & Supabase" class="py-1.5 px-2 rounded-lg bg-obsidian border border-white/10 hover:border-red-500/50 text-[11px] text-red-300 cursor-pointer">
              <i class="fa-regular fa-trash-can"></i>
            </button>
          </div>
        </div>
      </div>
    `;
    })
    .join('');
}

window.copyMediaUrl = async function copyMediaUrl(url) {
  try {
    await navigator.clipboard.writeText(url);
    showToast(`Đã sao chép URL: ${url}`, 'success');
  } catch (_) {
    prompt('Sao chép đường dẫn công khai:', url);
  }
};

window.useAsHeroPortrait = async function useAsHeroPortrait(url) {
  document.getElementById('prof-hero-portrait').value = url;
  document.getElementById('prof-hero-portrait-preview').src = url;
  await saveProfileToSupabase(true);
};

window.useAsHeroShowreel = async function useAsHeroShowreel(url) {
  document.getElementById('prof-hero-showreel-url').value = url;
  await saveProfileToSupabase(true);
};

window.deleteMediaAsset = async function deleteMediaAsset(assetId) {
  const asset = state.mediaAssets.find((m) => m.id === assetId);
  if (!asset) return;
  if (
    !confirm(
      `Xóa vĩnh viễn tệp "${asset.file_name}" khỏi bucket Cloudflare R2 (hoayen-media) và bảng media_assets?`
    )
  ) {
    return;
  }

  setSyncStatus('saving', 'Đang xóa tệp R2...');
  try {
    const accessToken = await getAccessTokenOrThrow();

    if (asset.object_key && !asset.object_key.startsWith('legacy/')) {
      const r2Res = await fetch('/api/r2-delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`
        },
        body: JSON.stringify({ objectKey: asset.object_key })
      });
      if (!r2Res.ok) {
        const errBody = await r2Res.json().catch(() => ({}));
        console.warn('Cảnh báo khi xóa object trên R2:', errBody.error);
      }
    }

    const { error } = await state.supabase.from('media_assets').delete().eq('id', asset.id);
    if (error) throw error;

    state.mediaAssets = state.mediaAssets.filter((m) => m.id !== assetId);
    renderMediaGrid();
    updateSidebarBadges();
    setSyncStatus('synced', 'Đồng bộ trực tiếp Supabase');
    showToast(`Đã xóa "${asset.file_name}" khỏi R2 & Supabase.`, 'success');
  } catch (err) {
    setSyncStatus('error', 'Lỗi xóa tệp');
    showToast(`Không thể xóa tệp: ${err.message}`, 'error');
  }
};

// ============================================================================
// 8. TAB 4: HỒ SƠ CÁ NHÂN & VIDEO SHOWREEL (public.site_profile)
// ============================================================================
function bindProfileEvents() {
  document.getElementById('prof-hero-portrait')?.addEventListener('input', (e) => {
    document.getElementById('prof-hero-portrait-preview').src =
      resolvePreviewUrl(e.target.value) || EMPTY_GIF;
  });

  document.getElementById('prof-about-image')?.addEventListener('input', (e) => {
    document.getElementById('prof-about-image-preview').src =
      resolvePreviewUrl(e.target.value) || EMPTY_GIF;
  });

  document.querySelectorAll('.quick-upload-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inputId = btn.getAttribute('data-upload-target');
      const prevId = btn.getAttribute('data-preview-target');
      const acceptType = btn.getAttribute('data-upload-accept') || 'image';
      triggerQuickSingleUpload(acceptType, (asset) => {
        const inp = document.getElementById(inputId);
        const prev = document.getElementById(prevId);
        if (inp) inp.value = asset.public_url;
        if (prev) prev.src = asset.public_url;
      });
    });
  });

  document.querySelectorAll('.quick-pick-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inputId = btn.getAttribute('data-pick-target');
      const prevId = btn.getAttribute('data-preview-target');
      const pickType = btn.getAttribute('data-pick-type') || 'image';
      openMediaPicker(pickType, (asset) => {
        const inp = document.getElementById(inputId);
        const prev = document.getElementById(prevId);
        if (inp) inp.value = asset.public_url;
        if (prev) prev.src = asset.public_url;
      });
    });
  });

  // Showreel video buttons
  document.getElementById('upload-showreel-video-btn')?.addEventListener('click', () => {
    triggerQuickSingleUpload('video', (asset) => {
      document.getElementById('prof-hero-showreel-url').value = asset.public_url;
      showToast('Đã gắn Video Showreel từ R2! Bấm "Lưu Hồ Sơ & Showreel" để xuất bản.', 'info');
    });
  });

  document.getElementById('pick-showreel-video-btn')?.addEventListener('click', () => {
    openMediaPicker('video', (asset) => {
      document.getElementById('prof-hero-showreel-url').value = asset.public_url;
    });
  });

  document.getElementById('clear-showreel-btn')?.addEventListener('click', () => {
    document.getElementById('prof-hero-showreel-url').value = '';
  });

  document
    .getElementById('apply-profile-btn')
    ?.addEventListener('click', () => saveProfileToSupabase(true));
  document
    .getElementById('save-profile-top-btn')
    ?.addEventListener('click', () => saveProfileToSupabase(true));
}

function populateProfileForm() {
  const row = state.profileRow;
  if (!row) return;

  const h = row.hero || {};
  const ab = row.about || {};
  const al = row.academic_leadership || {};
  const c = row.contact || {};

  document.getElementById('prof-hero-name').value = h.fullName || '';
  document.getElementById('prof-hero-roles').value = (h.roles || []).join(', ');
  document.getElementById('prof-hero-manifesto').value = h.manifesto || '';
  document.getElementById('prof-hero-lead').value = h.lead || '';
  document.getElementById('prof-hero-portrait').value = h.portraitImage || '';
  document.getElementById('prof-hero-portrait-preview').src =
    resolvePreviewUrl(h.portraitImage) || EMPTY_GIF;

  document.getElementById('prof-hero-showreel-url').value = h.showreelVideoUrl || '';
  document.getElementById('prof-hero-showreel-mode').value =
    h.showreelBgEnabled === false ? 'off' : h.showreelBgMode || 'frame';
  document.getElementById('prof-hero-showreel-title').value =
    h.showreelTitle || 'Director’s Showreel — ThS. Trần Hoà Yên';

  document.getElementById('prof-hero-timecode').value = h.timecode || '';
  document.getElementById('prof-hero-caption-title').value = h.captionTitle || '';
  document.getElementById('prof-hero-caption-note').value = h.captionNote || '';

  document.getElementById('prof-about-image').value = ab.image || '';
  document.getElementById('prof-about-image-preview').src =
    resolvePreviewUrl(ab.image) || EMPTY_GIF;
  document.getElementById('prof-about-badge').value = ab.imageBadge || '';
  document.getElementById('prof-about-note').value = ab.imageNote || '';
  document.getElementById('prof-about-lead').value = ab.bioLead || '';
  document.getElementById('prof-about-secondary').value = ab.bioSecondary || '';

  document.getElementById('prof-acad-main').value = al.academic?.institutionMain || '';
  document.getElementById('prof-acad-sub').value = al.academic?.institutionSub || '';
  document.getElementById('prof-lead-main').value = al.leadership?.orgMain || '';
  document.getElementById('prof-lead-sub').value = al.leadership?.orgSub || '';

  document.getElementById('prof-contact-email').value = c.email || '';
  document.getElementById('prof-contact-location').value = c.location || '';
  document.getElementById('prof-contact-tags').value = (c.collaborationTags || []).join(', ');
}

async function saveProfileToSupabase(notify = true) {
  if (!state.supabase) return;

  setSyncStatus('saving', 'Đang lưu Hồ sơ...');
  const row = state.profileRow || { id: 'main' };

  const fullName = document.getElementById('prof-hero-name').value.trim();
  const siteMeta = { ...(row.site_meta || {}) };
  if (fullName) siteMeta.brandName = fullName;

  const showreelMode = document.getElementById('prof-hero-showreel-mode').value || 'frame';

  const hero = {
    ...(row.hero || {}),
    fullName,
    roles: document
      .getElementById('prof-hero-roles')
      .value.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    manifesto: document.getElementById('prof-hero-manifesto').value.trim(),
    lead: document.getElementById('prof-hero-lead').value.trim(),
    portraitImage: document.getElementById('prof-hero-portrait').value.trim(),
    showreelVideoUrl: document.getElementById('prof-hero-showreel-url').value.trim(),
    showreelBgMode: showreelMode,
    showreelBgEnabled: showreelMode !== 'off',
    showreelTitle:
      document.getElementById('prof-hero-showreel-title').value.trim() ||
      'Director’s Showreel — ThS. Trần Hoà Yên',
    timecode: document.getElementById('prof-hero-timecode').value.trim(),
    captionTitle: document.getElementById('prof-hero-caption-title').value.trim(),
    captionNote: document.getElementById('prof-hero-caption-note').value.trim()
  };

  const about = {
    ...(row.about || {}),
    image: document.getElementById('prof-about-image').value.trim(),
    imageBadge: document.getElementById('prof-about-badge').value.trim(),
    imageNote: document.getElementById('prof-about-note').value.trim(),
    bioLead: document.getElementById('prof-about-lead').value.trim(),
    bioSecondary: document.getElementById('prof-about-secondary').value.trim()
  };

  const academicLeadership = JSON.parse(JSON.stringify(row.academic_leadership || {}));
  academicLeadership.academic = academicLeadership.academic || {};
  academicLeadership.academic.institutionMain = document
    .getElementById('prof-acad-main')
    .value.trim();
  academicLeadership.academic.institutionSub = document
    .getElementById('prof-acad-sub')
    .value.trim();

  academicLeadership.leadership = academicLeadership.leadership || {};
  academicLeadership.leadership.orgMain = document.getElementById('prof-lead-main').value.trim();
  academicLeadership.leadership.orgSub = document.getElementById('prof-lead-sub').value.trim();

  const contact = {
    ...(row.contact || {}),
    email: document.getElementById('prof-contact-email').value.trim(),
    location: document.getElementById('prof-contact-location').value.trim(),
    collaborationTags: document
      .getElementById('prof-contact-tags')
      .value.split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  };

  const payload = {
    id: 'main',
    site_meta: siteMeta,
    hero,
    about,
    academic_leadership: academicLeadership,
    contact,
    portfolio_header: row.portfolio_header || {},
    posts_header: row.posts_header || {}
  };

  try {
    const { data, error } = await state.supabase
      .from('site_profile')
      .upsert(payload, { onConflict: 'id' })
      .select('*')
      .single();
    if (error) throw error;

    state.profileRow = data;
    setSyncStatus('synced', 'Đồng bộ trực tiếp Supabase');
    if (notify) {
      showToast('Đã lưu Hồ sơ Cá nhân & cấu hình Showreel lên Supabase!', 'success');
    }
  } catch (err) {
    setSyncStatus('error', 'Lỗi lưu Hồ sơ');
    showToast(`Không thể lưu Hồ sơ: ${err.message}`, 'error');
  }
}

// ============================================================================
// 9. TAB 5: SETTINGS, JSON BACKUP & CHANGE ADMIN PASSWORD
// ============================================================================
function bindSettingsEvents() {
  document
    .getElementById('manual-import-legacy-btn')
    ?.addEventListener('click', () => importLegacyContentToSupabase(true));

  document.getElementById('export-backup-btn')?.addEventListener('click', exportSupabaseBackupJson);

  document.getElementById('change-password-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const p1 = document.getElementById('new-admin-password').value;
    const p2 = document.getElementById('confirm-admin-password').value;

    if (!p1 || p1.length < 6) {
      showToast('Mật khẩu mới cần có ít nhất 6 ký tự.', 'error');
      return;
    }
    if (p1 !== p2) {
      showToast('Mật khẩu xác nhận không trùng khớp.', 'error');
      return;
    }

    try {
      const { error } = await state.supabase.auth.updateUser({ password: p1 });
      if (error) throw error;
      e.target.reset();
      showToast('Đã cập nhật mật khẩu tài khoản quản trị thành công!', 'success');
    } catch (err) {
      showToast(`Không thể đổi mật khẩu: ${err.message}`, 'error');
    }
  });
}

function exportSupabaseBackupJson() {
  const backup = {
    exportedAt: new Date().toISOString(),
    site_profile: state.profileRow,
    project_categories: state.categories,
    projects: state.projects,
    posts: state.posts,
    media_assets: state.mediaAssets
  };

  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `tran-hoa-yen-portfolio-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Đã tải tệp sao lưu toàn bộ dữ liệu Supabase!', 'success');
}

// ============================================================================
// UTILITIES
// ============================================================================
function resolvePreviewUrl(url) {
  if (!url) return '';
  const clean = String(url).trim();
  if (clean.startsWith('http://') || clean.startsWith('https://') || clean.startsWith('data:')) {
    return clean;
  }
  return clean.startsWith('/') ? clean : `/${clean}`;
}

function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

function formatDuration(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function slugifyVietnamese(str) {
  if (!str) return '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function renderPreviewMarkdown(md) {
  if (!md || !md.trim()) {
    return `<p class="text-[#7C8496] italic">Chưa có nội dung để xem trước...</p>`;
  }
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let inUl = false;
  let quote = [];
  let para = [];

  const inline = (t) => {
    let h = escapeHtml(t);
    h = h.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, src) => {
      const resolved = resolvePreviewUrl(src);
      if (/\.(mp4|webm|mov)(\?|$)/i.test(resolved)) {
        return `<video src="${escapeHtml(resolved)}" controls playsinline preload="metadata"></video>`;
      }
      return `<img src="${escapeHtml(resolved)}" alt="${alt}" />`;
    });
    h = h.replace(
      /\[([^\]]+)\]\(([^)]+)\)/g,
      '<a href="$2" target="_blank" class="text-gold underline">$1</a>'
    );
    h = h.replace(/`([^`]+)`/g, '<code>$1</code>');
    h = h.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    h = h.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
    return h;
  };

  const flushP = () => {
    if (para.length) {
      out.push(`<p>${inline(para.join(' '))}</p>`);
      para = [];
    }
  };
  const flushUl = () => {
    if (inUl) {
      out.push('</ul>');
      inUl = false;
    }
  };
  const flushQ = () => {
    if (quote.length) {
      out.push(`<blockquote>${inline(quote.join(' '))}</blockquote>`);
      quote = [];
    }
  };

  for (const raw of lines) {
    const l = raw.trim();
    if (!l) {
      flushP();
      flushUl();
      flushQ();
      continue;
    }
    if (l.startsWith('>')) {
      flushP();
      flushUl();
      quote.push(l.replace(/^>\s?/, ''));
      continue;
    }
    flushQ();
    if (l.startsWith('### ')) {
      flushP();
      flushUl();
      out.push(`<h3>${inline(l.slice(4))}</h3>`);
      continue;
    }
    if (l.startsWith('## ') || l.startsWith('# ')) {
      flushP();
      flushUl();
      out.push(`<h2>${inline(l.replace(/^#+\s+/, ''))}</h2>`);
      continue;
    }
    if (/^[-*]\s+/.test(l)) {
      flushP();
      if (!inUl) {
        out.push('<ul>');
        inUl = true;
      }
      out.push(`<li>${inline(l.replace(/^[-*]\s+/, ''))}</li>`);
      continue;
    }
    flushUl();
    para.push(l);
  }
  flushP();
  flushUl();
  flushQ();
  return out.join('\n');
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const colors = {
    success: 'bg-emerald-950/95 border-emerald-500/50 text-emerald-100',
    error: 'bg-red-950/95 border-red-500/50 text-red-100',
    info: 'bg-slateDark/95 border-gold/50 text-ivory'
  };
  const icons = {
    success: 'fa-circle-check text-emerald-400',
    error: 'fa-circle-exclamation text-red-400',
    info: 'fa-circle-info text-gold'
  };

  const el = document.createElement('div');
  el.className = `toast-enter pointer-events-auto p-3.5 rounded-2xl border shadow-2xl backdrop-blur-xl text-xs leading-relaxed flex items-start gap-2.5 ${colors[type] || colors.info}`;
  el.innerHTML = `
    <i class="fa-solid ${icons[type] || icons.info} mt-0.5 shrink-0"></i>
    <span class="flex-1">${escapeHtml(message)}</span>
  `;
  container.appendChild(el);

  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 4800);
}

function setText(id, val) {
  const el = document.getElementById(id);
  if (el && typeof val === 'string') el.textContent = val;
}

function escapeHtml(str) {
  if (typeof str !== 'string') return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
