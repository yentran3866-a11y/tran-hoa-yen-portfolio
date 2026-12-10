/**
 * ============================================================================
 * STATIC CMS ADMIN PANEL — PORTFOLIO THS. ĐẠO DIỄN TRẦN HOÀ YÊN
 * Path: /admin/admin.js
 * Kết nối trực tiếp GitHub REST & Git Data API (Zero Database, Atomic Commit)
 * ============================================================================
 */

const STORAGE_KEY_LOCAL = 'thy_cms_auth_v1';
const STORAGE_KEY_SESSION = 'thy_cms_auth_session_v1';
const STORAGE_DEPLOY_HOOK = 'thy_cms_vercel_hook_v1';
const EMPTY_GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const SITE_CORE_FILES = [
  'index.html',
  'robots.txt',
  'vercel.json',
  'assets/favicon.svg',
  'css/style.css',
  'js/main.js',
  'admin/index.html',
  'admin/admin.css',
  'admin/admin.js'
];

const TAB_TITLES = {
  projects: 'Quản lý Dự án & Tác phẩm',
  posts: 'Quản lý Bài viết / Góc chia sẻ',
  profile: 'Quản lý Tiểu sử & Hồ sơ Cá nhân',
  media: 'Thư viện Hình ảnh (Media Manager)',
  settings: 'Kết nối GitHub & Lịch sử Xuất bản'
};

const state = {
  auth: null, // { token, owner, repo, branch, user }
  needsBootstrap: false,
  activeTab: 'projects',

  // CMS Data
  projectsDoc: null, // content/projects.json
  profileDoc: null,  // content/profile.json
  postsDoc: null,    // content/posts/index.json
  postBodies: new Map(), // slug -> raw markdown body (without frontmatter)

  // Media library items: { name, path: 'public/images/uploads/x.jpg', url, size, sha, isPending, base64, dataUrl }
  mediaFiles: [],

  // Change tracking
  dirty: {
    projects: false,
    profile: false,
    postsIndex: false,
    postsChanged: new Set(), // slugs modified/added
    filesDeleted: new Set(), // repo-relative paths to delete on publish
    uploadsAdded: new Map()  // repo-relative path -> { name, base64, dataUrl, size }
  },

  // UI helpers
  editingPostOriginalSlug: null,
  mediaPickerCallback: null,
  quickUploadCallback: null,
  dragSourceProjectIdx: null
};

// ============================================================================
// INITIALIZATION
// ============================================================================
document.addEventListener('DOMContentLoaded', () => {
  bindLoginEvents();
  bindNavigationEvents();
  bindProjectsEvents();
  bindPostsEvents();
  bindProfileEvents();
  bindMediaEvents();
  bindPublishEvents();
  bindSettingsEvents();

  window.addEventListener('beforeunload', (e) => {
    if (countPendingChanges() > 0) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  tryRestoreSession();
});

// ============================================================================
// GITHUB API CLIENT & UTF-8 BASE64 HELPERS
// ============================================================================
function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  return bytesToBase64(bytes);
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToUtf8(b64) {
  const clean = String(b64).replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

async function ghFetch(endpoint, options = {}, tokenOverride = null) {
  const token = tokenOverride || state.auth?.token;
  const url = endpoint.startsWith('https://')
    ? endpoint
    : `https://api.github.com${endpoint.startsWith('/') ? '' : '/'}${endpoint}`;

  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(options.headers || {})
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.body);
  }

  const res = await fetch(url, {
    ...options,
    headers,
    cache: 'no-store'
  });

  if (res.status === 204) return null;

  let data = null;
  const text = await res.text();
  try {
    data = text ? JSON.parse(text) : null;
  } catch (_) {
    data = { message: text };
  }

  if (!res.ok) {
    const err = new Error(data?.message || `GitHub API lỗi HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function ghGetFileText(repoPath) {
  const { owner, repo, branch } = state.auth;
  const encodedPath = repoPath.split('/').map(encodeURIComponent).join('/');
  const data = await ghFetch(
    `/repos/${owner}/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`
  );
  if (!data || data.type !== 'file') throw new Error(`Không tìm thấy tệp ${repoPath}`);
  return base64ToUtf8(data.content);
}

// ============================================================================
// 1. AUTHENTICATION & REPOSITORY DISCOVERY
// ============================================================================
function bindLoginEvents() {
  const toggleBtn = document.getElementById('toggle-token-btn');
  const tokenInput = document.getElementById('login-token');
  const verifyBtn = document.getElementById('verify-token-btn');
  const createRepoBtn = document.getElementById('create-repo-btn');
  const loginForm = document.getElementById('login-form');

  toggleBtn?.addEventListener('click', () => {
    const isPwd = tokenInput.type === 'password';
    tokenInput.type = isPwd ? 'text' : 'password';
    toggleBtn.innerHTML = `<i class="fa-regular ${isPwd ? 'fa-eye-slash' : 'fa-eye'} text-xs"></i>`;
  });

  verifyBtn?.addEventListener('click', async () => {
    const token = tokenInput.value.trim();
    if (!token) {
      showLoginAlert('Vui lòng dán mã GitHub Personal Access Token vào ô số 1 trước.', 'error');
      return;
    }
    verifyBtn.disabled = true;
    verifyBtn.textContent = 'Đang kiểm tra...';
    try {
      const user = await ghFetch('/user', {}, token);
      const repos = await ghFetch('/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator', {}, token);

      const datalist = document.getElementById('github-repos-datalist');
      const writableRepos = Array.isArray(repos)
        ? repos.filter((r) => !r.permissions || r.permissions.push)
        : [];

      if (datalist) {
        datalist.innerHTML = writableRepos
          .map((r) => `<option value="${escapeHtml(r.full_name)}"></option>`)
          .join('');
      }

      const repoInput = document.getElementById('login-repo');
      const branchInput = document.getElementById('login-branch');
      const preferred = writableRepos.find((r) =>
        /tran-hoa-yen-portfolio|portfolio/i.test(r.name)
      );

      if (preferred && repoInput && !repoInput.value.trim()) {
        repoInput.value = preferred.full_name;
        if (branchInput && preferred.default_branch) {
          branchInput.value = preferred.default_branch;
        }
      }

      const quickBox = document.getElementById('quick-create-repo-box');
      const greeting = document.getElementById('verified-user-greeting');
      if (greeting) greeting.textContent = `Xác thực thành công (@${user.login})!`;
      if (quickBox) {
        const hasExact = writableRepos.some((r) => r.name === 'tran-hoa-yen-portfolio');
        quickBox.classList.toggle('hidden', hasExact);
      }

      showLoginAlert(
        `Mã hợp lệ! Xin chào ${user.name || user.login}. Đã tìm thấy ${writableRepos.length} kho lưu trữ có quyền chỉnh sửa.`,
        'success'
      );
    } catch (err) {
      showLoginAlert(
        `Mã Token không hợp lệ hoặc hết hạn (${err.message}). Vui lòng kiểm tra lại.`,
        'error'
      );
    } finally {
      verifyBtn.disabled = false;
      verifyBtn.textContent = 'Kiểm tra mã';
    }
  });

  createRepoBtn?.addEventListener('click', async () => {
    const token = tokenInput.value.trim();
    if (!token) return;
    createRepoBtn.disabled = true;
    createRepoBtn.innerHTML = `<i class="fa-solid fa-circle-notch fa-spin mr-1"></i>Đang tạo kho...`;
    try {
      const created = await ghFetch(
        '/user/repos',
        {
          method: 'POST',
          body: {
            name: 'tran-hoa-yen-portfolio',
            description: 'Website Portfolio chính thức của ThS. Đạo diễn Trần Hoà Yên (Static CMS)',
            private: false,
            auto_init: true
          }
        },
        token
      );
      document.getElementById('login-repo').value = created.full_name;
      document.getElementById('login-branch').value = created.default_branch || 'main';
      document.getElementById('quick-create-repo-box')?.classList.add('hidden');
      showLoginAlert(
        `Đã khởi tạo kho lưu trữ "${created.full_name}" trên GitHub! Bấm "Đăng Nhập Trang Quản Trị" bên dưới để bắt đầu.`,
        'success'
      );
    } catch (err) {
      showLoginAlert(
        `Không thể tạo tự động kho lưu trữ (${err.message}). Nếu dùng Fine-grained Token, bạn hãy tạo kho trên GitHub.com rồi điền tên kho vào ô số 2.`,
        'error'
      );
    } finally {
      createRepoBtn.disabled = false;
      createRepoBtn.innerHTML = `<i class="fa-solid fa-wand-magic-sparkles mr-1"></i>Tạo tự động kho tran-hoa-yen-portfolio`;
    }
  });

  loginForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const token = tokenInput.value.trim();
    const repoFull = document.getElementById('login-repo').value.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
    const branch = document.getElementById('login-branch').value.trim() || 'main';
    const remember = document.getElementById('login-remember').checked;

    const parts = repoFull.split('/');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      showLoginAlert('Định dạng kho lưu trữ phải là "ten-tai-khoan/ten-repo" (ví dụ: yentran/tran-hoa-yen-portfolio).', 'error');
      return;
    }

    const submitBtn = document.getElementById('login-submit-btn');
    submitBtn.disabled = true;
    submitBtn.innerHTML = `<i class="fa-solid fa-circle-notch fa-spin"></i><span>Đang xác thực quyền quản trị...</span>`;

    try {
      await authenticateAndEnter({
        token,
        owner: parts[0],
        repo: parts[1],
        branch,
        remember
      });
    } catch (err) {
      showLoginAlert(err.message, 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.innerHTML = `<i class="fa-solid fa-shield-halved"></i><span>Đăng Nhập Trang Quản Trị</span>`;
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

async function tryRestoreSession() {
  const raw = localStorage.getItem(STORAGE_KEY_LOCAL) || sessionStorage.getItem(STORAGE_KEY_SESSION);
  if (!raw) return;
  try {
    const saved = JSON.parse(raw);
    if (!saved?.token || !saved?.owner || !saved?.repo) return;
    document.getElementById('login-token').value = saved.token;
    document.getElementById('login-repo').value = `${saved.owner}/${saved.repo}`;
    document.getElementById('login-branch').value = saved.branch || 'main';
    await authenticateAndEnter({
      ...saved,
      remember: Boolean(localStorage.getItem(STORAGE_KEY_LOCAL))
    });
  } catch (_) {
    localStorage.removeItem(STORAGE_KEY_LOCAL);
    sessionStorage.removeItem(STORAGE_KEY_SESSION);
  }
}

async function authenticateAndEnter({ token, owner, repo, branch, remember }) {
  const user = await ghFetch('/user', {}, token);
  const repoInfo = await ghFetch(`/repos/${owner}/${repo}`, {}, token);

  if (repoInfo.permissions && repoInfo.permissions.push === false) {
    throw new Error(`Tài khoản @${user.login} không có quyền ghi (Write/Push) vào kho ${owner}/${repo}.`);
  }

  const effectiveBranch = branch || repoInfo.default_branch || 'main';
  state.auth = {
    token,
    owner,
    repo,
    branch: effectiveBranch,
    user: {
      login: user.login,
      name: user.name || user.login,
      avatar_url: user.avatar_url
    }
  };

  const payload = JSON.stringify({ token, owner, repo, branch: effectiveBranch });
  if (remember) {
    localStorage.setItem(STORAGE_KEY_LOCAL, payload);
    sessionStorage.removeItem(STORAGE_KEY_SESSION);
  } else {
    sessionStorage.setItem(STORAGE_KEY_SESSION, payload);
    localStorage.removeItem(STORAGE_KEY_LOCAL);
  }

  // Update header UI
  const avatar = document.getElementById('gh-user-avatar');
  if (avatar && user.avatar_url) avatar.src = user.avatar_url;
  setText('gh-repo-label', `${owner}/${repo}`);
  setText('gh-branch-label', `Nhánh: ${effectiveBranch} • @${user.login}`);
  setText('settings-gh-user', `@${user.login}`);
  setText('settings-gh-repo', `${owner}/${repo}`);
  setText('settings-gh-branch', effectiveBranch);

  const savedHook = localStorage.getItem(STORAGE_DEPLOY_HOOK) || '';
  const hookInput = document.getElementById('settings-deploy-hook');
  if (hookInput) hookInput.value = savedHook;

  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('dashboard-screen').classList.remove('hidden');

  await loadAllWorkspaceData();
}

function logoutAdmin() {
  if (countPendingChanges() > 0) {
    const ok = confirm('Bạn đang có thay đổi chưa xuất bản. Bạn có chắc muốn đăng xuất không?');
    if (!ok) return;
  }
  localStorage.removeItem(STORAGE_KEY_LOCAL);
  sessionStorage.removeItem(STORAGE_KEY_SESSION);
  state.auth = null;
  resetDirtyTracking();
  document.getElementById('dashboard-screen').classList.add('hidden');
  document.getElementById('login-screen').classList.remove('hidden');
  document.getElementById('login-token').value = '';
}

// ============================================================================
// LOAD ALL CMS CONTENT (FROM GITHUB OR LOCAL FALLBACK IF NEW REPO)
// ============================================================================
async function loadAllWorkspaceData() {
  resetDirtyTracking();
  state.postBodies.clear();
  state.needsBootstrap = false;

  showToast('Đang tải dữ liệu nội dung từ GitHub...', 'info');

  let loadedFromGitHub = false;
  try {
    const [projTxt, profTxt, postsTxt] = await Promise.all([
      ghGetFileText('content/projects.json'),
      ghGetFileText('content/profile.json'),
      ghGetFileText('content/posts/index.json')
    ]);
    state.projectsDoc = JSON.parse(projTxt);
    state.profileDoc = JSON.parse(profTxt);
    state.postsDoc = JSON.parse(postsTxt);
    loadedFromGitHub = true;
  } catch (err) {
    // Fallback to current live website content/ files if GitHub repo hasn't been initialized yet
    state.needsBootstrap = true;
    const [projRes, profRes, postsRes] = await Promise.all([
      fetch(`/content/projects.json?t=${Date.now()}`).then((r) => r.json()),
      fetch(`/content/profile.json?t=${Date.now()}`).then((r) => r.json()),
      fetch(`/content/posts/index.json?t=${Date.now()}`).then((r) => r.json())
    ]);
    state.projectsDoc = projRes;
    state.profileDoc = profRes;
    state.postsDoc = postsRes;
  }

  document.getElementById('bootstrap-banner')?.classList.toggle('hidden', !state.needsBootstrap);

  // Preload post markdown bodies
  const posts = state.postsDoc?.posts || [];
  await Promise.all(
    posts.map(async (p) => {
      const filePath = p.file || `content/posts/${p.slug}.md`;
      try {
        const raw = loadedFromGitHub
          ? await ghGetFileText(filePath)
          : await fetch(`/${filePath}?t=${Date.now()}`).then((r) => r.text());
        state.postBodies.set(p.slug, stripFrontmatter(raw));
      } catch (_) {
        state.postBodies.set(p.slug, p.excerpt || '');
      }
    })
  );

  await loadMediaLibrary();
  renderProjectsAdmin();
  renderPostsAdmin();
  populateProfileForm();
  updateCountsAndSyncPill();
  loadRecentCommits();

  if (loadedFromGitHub) {
    showToast('Đã đồng bộ dữ liệu mới nhất từ GitHub!', 'success');
  } else {
    showToast('Kho GitHub mới: Đã nạp dữ liệu mẫu từ website hiện tại.', 'info');
  }
}

async function loadMediaLibrary() {
  const { owner, repo, branch } = state.auth;
  const items = [];
  try {
    const dirList = await ghFetch(
      `/repos/${owner}/${repo}/contents/public/images/uploads?ref=${encodeURIComponent(branch)}`
    );
    if (Array.isArray(dirList)) {
      for (const f of dirList) {
        if (f.type === 'file' && /\.(jpe?g|png|webp|svg|gif|avif)$/i.test(f.name)) {
          items.push({
            name: f.name,
            path: `public/images/uploads/${f.name}`,
            publicPath: `/public/images/uploads/${f.name}`,
            previewUrl: f.download_url || `/public/images/uploads/${f.name}`,
            size: f.size || 0,
            sha: f.sha,
            isPending: false
          });
        }
      }
    }
  } catch (_) {
    // Directory doesn't exist on GitHub yet
  }

  // Merge pending uploads & exclude pending deletions
  const merged = items.filter((it) => !state.dirty.filesDeleted.has(it.path));
  for (const [path, up] of state.dirty.uploadsAdded.entries()) {
    const existingIdx = merged.findIndex((m) => m.path === path);
    const entry = {
      name: up.name,
      path,
      publicPath: `/${path}`,
      previewUrl: up.dataUrl,
      size: up.size,
      isPending: true
    };
    if (existingIdx >= 0) merged[existingIdx] = entry;
    else merged.unshift(entry);
  }

  state.mediaFiles = merged;
  renderMediaGrid();
  updateCountsAndSyncPill();
}

// ============================================================================
// NAVIGATION & DIRTY TRACKING
// ============================================================================
function bindNavigationEvents() {
  document.querySelectorAll('.cms-nav-btn[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchTab(btn.getAttribute('data-tab'));
    });
  });

  document.getElementById('logout-btn')?.addEventListener('click', logoutAdmin);
  document.getElementById('mobile-logout-btn')?.addEventListener('click', logoutAdmin);

  document.getElementById('discard-changes-btn')?.addEventListener('click', async () => {
    if (!confirm('Hủy toàn bộ các chỉnh sửa chưa xuất bản và tải lại dữ liệu gốc từ GitHub?')) return;
    await loadAllWorkspaceData();
  });

  document.getElementById('bootstrap-repo-btn')?.addEventListener('click', bootstrapEntireWebsiteToGitHub);
}

function switchTab(tabId) {
  state.activeTab = tabId;
  document.querySelectorAll('.cms-nav-btn[data-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-tab') === tabId);
  });

  ['projects', 'posts', 'profile', 'media', 'settings'].forEach((id) => {
    const sec = document.getElementById(`tab-${id}`);
    if (sec) sec.classList.toggle('hidden', id !== tabId);
  });

  setText('current-tab-heading', TAB_TITLES[tabId] || 'Quản trị nội dung');
}

function resetDirtyTracking() {
  state.dirty.projects = false;
  state.dirty.profile = false;
  state.dirty.postsIndex = false;
  state.dirty.postsChanged.clear();
  state.dirty.filesDeleted.clear();
  state.dirty.uploadsAdded.clear();
  updateCountsAndSyncPill();
}

function countPendingChanges() {
  let count = 0;
  if (state.dirty.projects) count++;
  if (state.dirty.profile) count++;
  if (state.dirty.postsIndex) count++;
  count += state.dirty.postsChanged.size;
  count += state.dirty.uploadsAdded.size;
  count += state.dirty.filesDeleted.size;
  return count;
}

function describePendingChanges() {
  const lines = [];
  if (state.dirty.projects) {
    lines.push(`Cập nhật danh sách Dự án & Tác phẩm (${state.projectsDoc?.projects?.length || 0} chương trình)`);
  }
  if (state.dirty.profile) {
    lines.push('Cập nhật Tiểu sử, Hồ sơ & Thông tin liên hệ (content/profile.json)');
  }
  for (const slug of state.dirty.postsChanged) {
    lines.push(`Bài viết: content/posts/${slug}.md`);
  }
  if (state.dirty.postsIndex && !state.dirty.postsChanged.size) {
    lines.push('Cập nhật danh mục Bài viết / Góc chia sẻ (content/posts/index.json)');
  }
  for (const [path] of state.dirty.uploadsAdded) {
    lines.push(`Tải ảnh mới: ${path}`);
  }
  for (const path of state.dirty.filesDeleted) {
    lines.push(`Xóa tệp: ${path}`);
  }
  return lines;
}

function updateCountsAndSyncPill() {
  setText('badge-count-projects', String(state.projectsDoc?.projects?.length || 0));
  setText('badge-count-posts', String(state.postsDoc?.posts?.length || 0));
  setText('badge-count-media', String(state.mediaFiles.length));
  setText('media-total-label', String(state.mediaFiles.length));

  const changes = countPendingChanges();
  const pill = document.getElementById('sync-status-pill');
  const discardBtn = document.getElementById('discard-changes-btn');

  if (pill) {
    if (changes > 0) {
      pill.className =
        'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold bg-amber-950/80 text-gold-light border border-gold/50';
      pill.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-gold animate-pulse"></span><span>${changes} thay đổi chờ xuất bản</span>`;
    } else {
      pill.className =
        'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold bg-emerald-950/70 text-emerald-300 border border-emerald-500/30';
      pill.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span><span>Đã đồng bộ GitHub</span>`;
    }
  }

  if (discardBtn) {
    discardBtn.classList.toggle('hidden', changes === 0);
  }
}

// ============================================================================
// 2. QUẢN LÝ DỰ ÁN & TÁC PHẨM (TAB 1)
// ============================================================================
function bindProjectsEvents() {
  document.getElementById('project-search-input')?.addEventListener('input', renderProjectsAdmin);
  document.getElementById('project-filter-select')?.addEventListener('change', renderProjectsAdmin);

  document.getElementById('renumber-projects-btn')?.addEventListener('click', () => {
    const list = state.projectsDoc?.projects || [];
    list.forEach((p, idx) => {
      p.code = String(idx + 1).padStart(2, '0');
    });
    state.dirty.projects = true;
    renderProjectsAdmin();
    updateCountsAndSyncPill();
    showToast('Đã đánh lại mã số thứ tự #01 → #' + String(list.length).padStart(2, '0'), 'success');
  });

  document.getElementById('add-project-btn')?.addEventListener('click', () => {
    openProjectEditor(null);
  });

  document.getElementById('close-project-editor-btn')?.addEventListener('click', closeProjectEditor);
  document.getElementById('cancel-project-editor-btn')?.addEventListener('click', closeProjectEditor);

  document.getElementById('proj-edit-image')?.addEventListener('input', (e) => {
    document.getElementById('proj-edit-img-preview').src = resolveAdminPreviewUrl(e.target.value) || EMPTY_GIF;
  });

  document.getElementById('proj-upload-img-btn')?.addEventListener('click', () => {
    triggerQuickSingleUpload((publicPath, previewUrl) => {
      document.getElementById('proj-edit-image').value = publicPath;
      document.getElementById('proj-edit-img-preview').src = previewUrl;
    });
  });

  document.getElementById('proj-pick-img-btn')?.addEventListener('click', () => {
    openMediaPicker((publicPath, previewUrl) => {
      document.getElementById('proj-edit-image').value = publicPath;
      document.getElementById('proj-edit-img-preview').src = previewUrl;
    });
  });

  document.getElementById('save-project-editor-btn')?.addEventListener('click', saveProjectFromEditor);
}

function populateProjectCategorySelectors() {
  const cats = (state.projectsDoc?.categories || []).filter((c) => c.id !== 'all');
  const filterSel = document.getElementById('project-filter-select');
  const editSel = document.getElementById('proj-edit-category');

  if (filterSel) {
    const current = filterSel.value || 'all';
    filterSel.innerHTML =
      `<option value="all">Tất cả nhóm danh mục (${state.projectsDoc?.projects?.length || 0})</option>` +
      cats.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.label)}</option>`).join('');
    filterSel.value = current;
  }

  if (editSel) {
    editSel.innerHTML = cats
      .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.fullTitle || c.label)}</option>`)
      .join('');
  }
}

function renderProjectsAdmin() {
  populateProjectCategorySelectors();
  const container = document.getElementById('admin-projects-list');
  if (!container) return;

  const projects = state.projectsDoc?.projects || [];
  const q = (document.getElementById('project-search-input')?.value || '').trim().toLowerCase();
  const catFilter = document.getElementById('project-filter-select')?.value || 'all';

  const filtered = projects
    .map((proj, realIdx) => ({ proj, realIdx }))
    .filter(({ proj }) => {
      if (catFilter !== 'all' && proj.category !== catFilter) return false;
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
        Không tìm thấy tác phẩm nào phù hợp bộ lọc.
      </div>
    `;
    return;
  }

  const canDrag = !q && catFilter === 'all';

  container.innerHTML = filtered
    .map(({ proj, realIdx }) => {
      const thumb = resolveAdminPreviewUrl(proj.image) || EMPTY_GIF;
      return `
      <div
        class="draggable-row rounded-2xl bg-slateDark border border-white/[0.08] hover:border-gold/40 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-all"
        ${canDrag ? `draggable="true" data-idx="${realIdx}"` : ''}
      >
        <div class="flex items-center gap-3.5 min-w-0 flex-1">
          ${
            canDrag
              ? `<span class="text-[#6E7687] hover:text-gold cursor-grab shrink-0 px-1" title="Kéo thả để đổi vị trí"><i class="fa-solid fa-grip-vertical"></i></span>`
              : ''
          }
          <img src="${escapeHtml(thumb)}" alt="" class="w-16 h-12 rounded-lg object-cover bg-obsidian border border-white/10 shrink-0" />
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-gold/15 text-gold">#${escapeHtml(proj.code || String(realIdx + 1).padStart(2, '0'))}</span>
              <span class="text-[11px] px-2.5 py-0.5 rounded-full bg-obsidian text-gold-light border border-gold/25 truncate">${escapeHtml(proj.categoryName || proj.category)}</span>
            </div>
            <h4 class="font-editorial text-base font-bold text-ivory truncate mt-1">${escapeHtml(proj.title)}</h4>
            <p class="text-xs text-[#9BA3B4] truncate">${escapeHtml(proj.role)} • ${escapeHtml(proj.organization || '')}</p>
          </div>
        </div>

        <div class="flex items-center justify-end gap-1.5 shrink-0 border-t sm:border-t-0 border-white/[0.06] pt-2.5 sm:pt-0">
          <button type="button" onclick="moveProject(${realIdx}, -1)" ${realIdx === 0 ? 'disabled' : ''} title="Đưa lên trên" class="w-8 h-8 rounded-lg bg-obsidian border border-white/10 hover:border-gold/50 disabled:opacity-30 text-xs text-[#C8CDD8] cursor-pointer">
            <i class="fa-solid fa-arrow-up"></i>
          </button>
          <button type="button" onclick="moveProject(${realIdx}, 1)" ${realIdx === projects.length - 1 ? 'disabled' : ''} title="Đưa xuống dưới" class="w-8 h-8 rounded-lg bg-obsidian border border-white/10 hover:border-gold/50 disabled:opacity-30 text-xs text-[#C8CDD8] cursor-pointer">
            <i class="fa-solid fa-arrow-down"></i>
          </button>
          <button type="button" onclick="openProjectEditor(${Number(proj.id)})" class="px-3 py-1.5 rounded-lg bg-gold/15 border border-gold/35 hover:bg-gold hover:text-obsidian text-gold-light text-xs font-semibold transition-colors cursor-pointer">
            <i class="fa-regular fa-pen-to-square mr-1"></i>Sửa
          </button>
          <button type="button" onclick="deleteProject(${Number(proj.id)})" class="px-2.5 py-1.5 rounded-lg bg-obsidian border border-white/10 hover:border-red-500/50 text-red-300 text-xs cursor-pointer" title="Xóa tác phẩm">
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
        container.querySelectorAll('.draggable-row').forEach((r) => r.classList.remove('drag-target'));
      });
      row.addEventListener('dragover', (e) => {
        e.preventDefault();
        row.classList.add('drag-target');
      });
      row.addEventListener('dragleave', () => {
        row.classList.remove('drag-target');
      });
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        row.classList.remove('drag-target');
        const targetIdx = Number(row.getAttribute('data-idx'));
        if (
          state.dragSourceProjectIdx !== null &&
          state.dragSourceProjectIdx !== targetIdx
        ) {
          const list = state.projectsDoc.projects;
          const [moved] = list.splice(state.dragSourceProjectIdx, 1);
          list.splice(targetIdx, 0, moved);
          state.dirty.projects = true;
          renderProjectsAdmin();
          updateCountsAndSyncPill();
        }
      });
    });
  }
}

window.moveProject = function moveProject(index, delta) {
  const list = state.projectsDoc?.projects || [];
  const target = index + delta;
  if (target < 0 || target >= list.length) return;
  const tmp = list[index];
  list[index] = list[target];
  list[target] = tmp;
  state.dirty.projects = true;
  renderProjectsAdmin();
  updateCountsAndSyncPill();
};

window.deleteProject = function deleteProject(projectId) {
  const list = state.projectsDoc?.projects || [];
  const proj = list.find((p) => Number(p.id) === Number(projectId));
  if (!proj) return;
  if (!confirm(`Bạn có chắc chắn muốn xóa chương trình "${proj.title}" không?`)) return;

  state.projectsDoc.projects = list.filter((p) => Number(p.id) !== Number(projectId));
  state.dirty.projects = true;
  renderProjectsAdmin();
  updateCountsAndSyncPill();
  showToast(`Đã xóa "${proj.title}" (Bấm "Lưu & Xuất bản" để áp dụng lên web).`, 'info');
};

window.openProjectEditor = function openProjectEditor(projectId) {
  populateProjectCategorySelectors();
  const list = state.projectsDoc?.projects || [];
  const existing = projectId !== null ? list.find((p) => Number(p.id) === Number(projectId)) : null;

  setText('project-modal-heading', existing ? 'Chỉnh sửa Tác phẩm' : 'Thêm Chương trình / Tác phẩm Mới');

  document.getElementById('proj-edit-id').value = existing ? String(existing.id) : '';
  document.getElementById('proj-edit-title').value = existing?.title || '';
  document.getElementById('proj-edit-code').value =
    existing?.code || String(list.length + 1).padStart(2, '0');
  document.getElementById('proj-edit-category').value =
    existing?.category || 'cau-truyen-hinh';
  document.getElementById('proj-edit-role').value = existing?.role || '';
  document.getElementById('proj-edit-org').value = existing?.organization || '';
  document.getElementById('proj-edit-format').value = existing?.format || '';
  document.getElementById('proj-edit-image').value = existing?.image || '';
  document.getElementById('proj-edit-img-preview').src =
    resolveAdminPreviewUrl(existing?.image) || EMPTY_GIF;
  document.getElementById('proj-edit-img-note').value = existing?.imagePlaceholderNote || '';
  document.getElementById('proj-edit-summary').value = existing?.summary || '';
  document.getElementById('proj-edit-description').value = existing?.description || '';
  document.getElementById('proj-edit-highlights').value = Array.isArray(existing?.highlights)
    ? existing.highlights.join('\n')
    : '';

  document.getElementById('project-editor-modal').classList.remove('hidden');
};

function closeProjectEditor() {
  document.getElementById('project-editor-modal').classList.add('hidden');
}

function saveProjectFromEditor() {
  const title = document.getElementById('proj-edit-title').value.trim();
  const role = document.getElementById('proj-edit-role').value.trim();
  if (!title || !role) {
    showToast('Vui lòng nhập Tên chương trình và Vai trò đảm nhiệm.', 'error');
    return;
  }

  const catId = document.getElementById('proj-edit-category').value;
  const catObj = (state.projectsDoc?.categories || []).find((c) => c.id === catId);
  const categoryName = catObj?.fullTitle || catObj?.label || catId;

  const highlights = document
    .getElementById('proj-edit-highlights')
    .value.split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

  const editIdRaw = document.getElementById('proj-edit-id').value;
  const list = state.projectsDoc.projects;

  const payload = {
    id: editIdRaw
      ? Number(editIdRaw)
      : list.reduce((max, p) => Math.max(max, Number(p.id) || 0), 0) + 1,
    code:
      document.getElementById('proj-edit-code').value.trim() ||
      String(list.length + 1).padStart(2, '0'),
    category: catId,
    categoryName,
    title,
    role,
    organization: document.getElementById('proj-edit-org').value.trim(),
    format: document.getElementById('proj-edit-format').value.trim(),
    image:
      document.getElementById('proj-edit-image').value.trim() ||
      'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?auto=format&fit=crop&w=1000&q=80',
    imagePlaceholderNote: document.getElementById('proj-edit-img-note').value.trim(),
    summary: document.getElementById('proj-edit-summary').value.trim(),
    description: document.getElementById('proj-edit-description').value.trim(),
    highlights
  };

  if (editIdRaw) {
    const idx = list.findIndex((p) => Number(p.id) === Number(editIdRaw));
    if (idx >= 0) list[idx] = payload;
  } else {
    list.unshift(payload);
  }

  state.dirty.projects = true;
  closeProjectEditor();
  renderProjectsAdmin();
  updateCountsAndSyncPill();
  showToast('Đã lưu thông tin tác phẩm! Bấm "Lưu & Xuất bản" để đẩy lên website.', 'success');
}

// ============================================================================
// 3. QUẢN LÝ BÀI VIẾT / GÓC CHIA SẺ (TAB 2)
// ============================================================================
function bindPostsEvents() {
  document.getElementById('new-post-btn')?.addEventListener('click', () => openPostEditor(null));
  document.getElementById('back-to-posts-btn')?.addEventListener('click', showPostsListView);
  document.getElementById('save-post-draft-btn')?.addEventListener('click', savePostFromEditor);

  const titleInput = document.getElementById('post-title-input');
  const slugInput = document.getElementById('post-slug-input');
  titleInput?.addEventListener('input', () => {
    if (!state.editingPostOriginalSlug) {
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
      resolveAdminPreviewUrl(e.target.value) || EMPTY_GIF;
  });

  document.getElementById('post-upload-cover-btn')?.addEventListener('click', () => {
    triggerQuickSingleUpload((publicPath, previewUrl) => {
      document.getElementById('post-cover-input').value = publicPath;
      document.getElementById('post-cover-preview').src = previewUrl;
    });
  });

  document.getElementById('post-pick-cover-btn')?.addEventListener('click', () => {
    openMediaPicker((publicPath, previewUrl) => {
      document.getElementById('post-cover-input').value = publicPath;
      document.getElementById('post-cover-preview').src = previewUrl;
    });
  });

  // Write / Preview switch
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

  // Formatting buttons
  document.querySelectorAll('#md-toolbar [data-md]').forEach((btn) => {
    btn.addEventListener('click', () => applyMarkdownFormat(btn.getAttribute('data-md')));
  });

  document.getElementById('md-insert-image-btn')?.addEventListener('click', () => {
    openMediaPicker((publicPath) => {
      insertAtCursor(bodyInput, `\n![Hình minh họa](${publicPath})\n`);
    });
  });
}

function renderPostsAdmin() {
  const container = document.getElementById('admin-posts-list');
  if (!container) return;

  const posts = state.postsDoc?.posts || [];
  if (!posts.length) {
    container.innerHTML = `
      <div class="p-10 rounded-2xl bg-slateDark border border-white/[0.06] text-center text-xs text-[#8E96A8]">
        Chưa có bài viết nào. Hãy bấm <strong>“Viết bài chia sẻ mới”</strong> để khởi tạo bài viết đầu tiên!
      </div>
    `;
    return;
  }

  container.innerHTML = posts
    .map((p, idx) => {
      const thumb = resolveAdminPreviewUrl(p.coverImage) || EMPTY_GIF;
      const isPub = p.published !== false;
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
              <span class="text-[11px] text-[#7C8496]">• ${escapeHtml(p.date || '')}</span>
            </div>
            <h4 class="font-editorial text-base font-bold text-ivory truncate mt-1">${escapeHtml(p.title)}</h4>
            <p class="text-xs text-[#9BA3B4] truncate mt-0.5">${escapeHtml(p.excerpt || '')}</p>
          </div>
        </div>

        <div class="flex items-center justify-end gap-1.5 shrink-0">
          <button type="button" onclick="movePost(${idx}, -1)" ${idx === 0 ? 'disabled' : ''} class="w-8 h-8 rounded-lg bg-obsidian border border-white/10 hover:border-gold/50 disabled:opacity-30 text-xs text-[#C8CDD8] cursor-pointer" title="Đưa lên trên">
            <i class="fa-solid fa-arrow-up"></i>
          </button>
          <button type="button" onclick="movePost(${idx}, 1)" ${idx === posts.length - 1 ? 'disabled' : ''} class="w-8 h-8 rounded-lg bg-obsidian border border-white/10 hover:border-gold/50 disabled:opacity-30 text-xs text-[#C8CDD8] cursor-pointer" title="Đưa xuống dưới">
            <i class="fa-solid fa-arrow-down"></i>
          </button>
          <button type="button" onclick="openPostEditor('${escapeHtml(p.slug)}')" class="px-3 py-1.5 rounded-lg bg-gold/15 border border-gold/35 hover:bg-gold hover:text-obsidian text-gold-light text-xs font-semibold transition-colors cursor-pointer">
            <i class="fa-regular fa-pen-to-square mr-1"></i>Soạn thảo
          </button>
          <button type="button" onclick="deletePost('${escapeHtml(p.slug)}')" class="px-2.5 py-1.5 rounded-lg bg-obsidian border border-white/10 hover:border-red-500/50 text-red-300 text-xs cursor-pointer" title="Xóa bài viết">
            <i class="fa-regular fa-trash-can"></i>
          </button>
        </div>
      </div>
    `;
    })
    .join('');
}

window.movePost = function movePost(idx, delta) {
  const list = state.postsDoc?.posts || [];
  const target = idx + delta;
  if (target < 0 || target >= list.length) return;
  const tmp = list[idx];
  list[idx] = list[target];
  list[target] = tmp;
  state.dirty.postsIndex = true;
  renderPostsAdmin();
  updateCountsAndSyncPill();
};

window.deletePost = function deletePost(slug) {
  const list = state.postsDoc?.posts || [];
  const post = list.find((p) => p.slug === slug);
  if (!post) return;
  if (!confirm(`Xóa bài viết "${post.title}"?`)) return;

  state.postsDoc.posts = list.filter((p) => p.slug !== slug);
  state.postBodies.delete(slug);
  state.dirty.postsChanged.delete(slug);
  state.dirty.filesDeleted.add(post.file || `content/posts/${slug}.md`);
  state.dirty.postsIndex = true;

  renderPostsAdmin();
  updateCountsAndSyncPill();
  showToast(`Đã xóa bài viết "${post.title}".`, 'info');
};

window.openPostEditor = function openPostEditor(slug) {
  const posts = state.postsDoc?.posts || [];
  const existing = slug ? posts.find((p) => p.slug === slug) : null;
  state.editingPostOriginalSlug = existing ? existing.slug : null;

  const today = new Date().toISOString().slice(0, 10);
  document.getElementById('post-title-input').value = existing?.title || '';
  document.getElementById('post-slug-input').value = existing?.slug || '';
  document.getElementById('post-date-input').value = existing?.date || today;
  document.getElementById('post-category-input').value = existing?.category || 'Hậu trường Đạo diễn';
  document.getElementById('post-readtime-input').value = existing?.readTime || '4 phút đọc';
  document.getElementById('post-published-input').value =
    existing?.published === false ? 'false' : 'true';
  document.getElementById('post-cover-input').value = existing?.coverImage || '';
  document.getElementById('post-cover-preview').src =
    resolveAdminPreviewUrl(existing?.coverImage) || EMPTY_GIF;
  document.getElementById('post-excerpt-input').value = existing?.excerpt || '';
  document.getElementById('post-body-input').value = existing
    ? state.postBodies.get(existing.slug) || ''
    : '';

  // Reset write tab
  document.getElementById('editor-mode-write')?.click();

  document.getElementById('posts-list-view').classList.add('hidden');
  document.getElementById('post-editor-view').classList.remove('hidden');
};

function showPostsListView() {
  document.getElementById('post-editor-view').classList.add('hidden');
  document.getElementById('posts-list-view').classList.remove('hidden');
}

function savePostFromEditor() {
  const title = document.getElementById('post-title-input').value.trim();
  let slug = slugifyVietnamese(document.getElementById('post-slug-input').value.trim() || title);
  const body = document.getElementById('post-body-input').value.trim();

  if (!title || !slug) {
    showToast('Vui lòng nhập Tiêu đề bài viết.', 'error');
    return;
  }

  const posts = state.postsDoc.posts;
  const duplicate = posts.find(
    (p) => p.slug === slug && p.slug !== state.editingPostOriginalSlug
  );
  if (duplicate) {
    slug = `${slug}-${Date.now().toString().slice(-4)}`;
  }

  const meta = {
    slug,
    title,
    date: document.getElementById('post-date-input').value || new Date().toISOString().slice(0, 10),
    category: document.getElementById('post-category-input').value.trim() || 'Góc Chia Sẻ',
    readTime: document.getElementById('post-readtime-input').value.trim() || '4 phút đọc',
    coverImage:
      document.getElementById('post-cover-input').value.trim() ||
      'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?auto=format&fit=crop&w=1200&q=85',
    excerpt: document.getElementById('post-excerpt-input').value.trim(),
    file: `content/posts/${slug}.md`,
    published: document.getElementById('post-published-input').value !== 'false'
  };

  if (state.editingPostOriginalSlug) {
    const idx = posts.findIndex((p) => p.slug === state.editingPostOriginalSlug);
    if (idx >= 0) posts[idx] = meta;
    if (state.editingPostOriginalSlug !== slug) {
      state.postBodies.delete(state.editingPostOriginalSlug);
      state.dirty.postsChanged.delete(state.editingPostOriginalSlug);
      state.dirty.filesDeleted.add(`content/posts/${state.editingPostOriginalSlug}.md`);
    }
  } else {
    posts.unshift(meta);
  }

  state.postBodies.set(slug, body);
  state.dirty.postsChanged.add(slug);
  state.dirty.filesDeleted.delete(`content/posts/${slug}.md`);
  state.dirty.postsIndex = true;

  showPostsListView();
  renderPostsAdmin();
  updateCountsAndSyncPill();
  showToast('Đã lưu bài viết! Bấm "Lưu & Xuất bản" ở góc phải để đăng lên website.', 'success');
}

function buildMarkdownFileWithFrontmatter(meta, body) {
  const escYaml = (v) => String(v || '').replace(/"/g, '\\"');
  return [
    '---',
    `title: "${escYaml(meta.title)}"`,
    `slug: "${escYaml(meta.slug)}"`,
    `date: "${escYaml(meta.date)}"`,
    `category: "${escYaml(meta.category)}"`,
    `readTime: "${escYaml(meta.readTime)}"`,
    `coverImage: "${escYaml(meta.coverImage)}"`,
    `excerpt: "${escYaml(meta.excerpt)}"`,
    `published: ${meta.published !== false}`,
    '---',
    '',
    body || ''
  ].join('\n');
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
// 4. QUẢN LÝ TIỂU SỬ & HỒ SƠ CÁ NHÂN (TAB 3)
// ============================================================================
function bindProfileEvents() {
  document.getElementById('prof-hero-portrait')?.addEventListener('input', (e) => {
    document.getElementById('prof-hero-portrait-preview').src =
      resolveAdminPreviewUrl(e.target.value) || EMPTY_GIF;
  });

  document.getElementById('prof-about-image')?.addEventListener('input', (e) => {
    document.getElementById('prof-about-image-preview').src =
      resolveAdminPreviewUrl(e.target.value) || EMPTY_GIF;
  });

  document.querySelectorAll('.quick-upload-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inputId = btn.getAttribute('data-upload-target');
      const prevId = btn.getAttribute('data-preview-target');
      triggerQuickSingleUpload((publicPath, previewUrl) => {
        const inp = document.getElementById(inputId);
        const prev = document.getElementById(prevId);
        if (inp) inp.value = publicPath;
        if (prev) prev.src = previewUrl;
        syncProfileFormToState();
      });
    });
  });

  document.querySelectorAll('.quick-pick-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inputId = btn.getAttribute('data-pick-target');
      const prevId = btn.getAttribute('data-preview-target');
      openMediaPicker((publicPath, previewUrl) => {
        const inp = document.getElementById(inputId);
        const prev = document.getElementById(prevId);
        if (inp) inp.value = publicPath;
        if (prev) prev.src = previewUrl;
        syncProfileFormToState();
      });
    });
  });

  document.querySelectorAll('#tab-profile input, #tab-profile textarea').forEach((el) => {
    el.addEventListener('change', () => syncProfileFormToState(false));
  });

  document.getElementById('apply-profile-btn')?.addEventListener('click', () => {
    syncProfileFormToState(true);
  });
}

function populateProfileForm() {
  const p = state.profileDoc;
  if (!p) return;

  document.getElementById('prof-hero-name').value = p.hero?.fullName || '';
  document.getElementById('prof-hero-roles').value = (p.hero?.roles || []).join(', ');
  document.getElementById('prof-hero-manifesto').value = p.hero?.manifesto || '';
  document.getElementById('prof-hero-lead').value = p.hero?.lead || '';
  document.getElementById('prof-hero-portrait').value = p.hero?.portraitImage || '';
  document.getElementById('prof-hero-portrait-preview').src =
    resolveAdminPreviewUrl(p.hero?.portraitImage) || EMPTY_GIF;
  document.getElementById('prof-hero-timecode').value = p.hero?.timecode || '';
  document.getElementById('prof-hero-caption-title').value = p.hero?.captionTitle || '';
  document.getElementById('prof-hero-caption-note').value = p.hero?.captionNote || '';

  document.getElementById('prof-about-image').value = p.about?.image || '';
  document.getElementById('prof-about-image-preview').src =
    resolveAdminPreviewUrl(p.about?.image) || EMPTY_GIF;
  document.getElementById('prof-about-badge').value = p.about?.imageBadge || '';
  document.getElementById('prof-about-note').value = p.about?.imageNote || '';
  document.getElementById('prof-about-lead').value = p.about?.bioLead || '';
  document.getElementById('prof-about-secondary').value = p.about?.bioSecondary || '';

  document.getElementById('prof-acad-main').value =
    p.academicLeadership?.academic?.institutionMain || '';
  document.getElementById('prof-acad-sub').value =
    p.academicLeadership?.academic?.institutionSub || '';
  document.getElementById('prof-lead-main').value =
    p.academicLeadership?.leadership?.orgMain || '';
  document.getElementById('prof-lead-sub').value =
    p.academicLeadership?.leadership?.orgSub || '';

  document.getElementById('prof-contact-email').value = p.contact?.email || '';
  document.getElementById('prof-contact-location').value = p.contact?.location || '';
  document.getElementById('prof-contact-tags').value = (p.contact?.collaborationTags || []).join(', ');
}

function syncProfileFormToState(notify = false) {
  const p = state.profileDoc;
  if (!p) return;

  p.hero = p.hero || {};
  p.hero.fullName = document.getElementById('prof-hero-name').value.trim();
  if (p.siteMeta) p.siteMeta.brandName = p.hero.fullName;
  p.hero.roles = document
    .getElementById('prof-hero-roles')
    .value.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  p.hero.manifesto = document.getElementById('prof-hero-manifesto').value.trim();
  p.hero.lead = document.getElementById('prof-hero-lead').value.trim();
  p.hero.portraitImage = document.getElementById('prof-hero-portrait').value.trim();
  p.hero.timecode = document.getElementById('prof-hero-timecode').value.trim();
  p.hero.captionTitle = document.getElementById('prof-hero-caption-title').value.trim();
  p.hero.captionNote = document.getElementById('prof-hero-caption-note').value.trim();

  p.about = p.about || {};
  p.about.image = document.getElementById('prof-about-image').value.trim();
  p.about.imageBadge = document.getElementById('prof-about-badge').value.trim();
  p.about.imageNote = document.getElementById('prof-about-note').value.trim();
  p.about.bioLead = document.getElementById('prof-about-lead').value.trim();
  p.about.bioSecondary = document.getElementById('prof-about-secondary').value.trim();

  if (p.academicLeadership?.academic) {
    p.academicLeadership.academic.institutionMain = document
      .getElementById('prof-acad-main')
      .value.trim();
    p.academicLeadership.academic.institutionSub = document
      .getElementById('prof-acad-sub')
      .value.trim();
  }
  if (p.academicLeadership?.leadership) {
    p.academicLeadership.leadership.orgMain = document
      .getElementById('prof-lead-main')
      .value.trim();
    p.academicLeadership.leadership.orgSub = document
      .getElementById('prof-lead-sub')
      .value.trim();
  }

  p.contact = p.contact || {};
  p.contact.email = document.getElementById('prof-contact-email').value.trim();
  p.contact.location = document.getElementById('prof-contact-location').value.trim();
  p.contact.collaborationTags = document
    .getElementById('prof-contact-tags')
    .value.split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  state.dirty.profile = true;
  updateCountsAndSyncPill();
  if (notify) {
    showToast('Đã ghi nhận thay đổi Hồ sơ! Bấm "Lưu & Xuất bản" để cập nhật lên website.', 'success');
  }
}

// ============================================================================
// 5. THƯ VIỆN HÌNH ẢNH — MEDIA MANAGER (public/images/uploads/)
// ============================================================================
function bindMediaEvents() {
  const dropzone = document.getElementById('media-dropzone');
  const fileInput = document.getElementById('media-file-input');

  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('drag-over');
  });
  dropzone?.addEventListener('dragleave', () => {
    dropzone.classList.remove('drag-over');
  });
  dropzone?.addEventListener('drop', async (e) => {
    e.preventDefault();
    dropzone.classList.remove('drag-over');
    if (e.dataTransfer?.files?.length) {
      await handleImageFilesSelected(e.dataTransfer.files);
    }
  });

  fileInput?.addEventListener('change', async (e) => {
    if (e.target.files?.length) {
      await handleImageFilesSelected(e.target.files);
      fileInput.value = '';
    }
  });

  document.getElementById('refresh-media-btn')?.addEventListener('click', loadMediaLibrary);

  // Quick single-file upload helper
  const singleInput = document.getElementById('quick-single-file-input');
  singleInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    singleInput.value = '';
    if (!file) return;
    const added = await handleImageFilesSelected([file]);
    if (added.length && typeof state.quickUploadCallback === 'function') {
      state.quickUploadCallback(added[0].publicPath, added[0].previewUrl);
    }
    state.quickUploadCallback = null;
  });

  // Media Picker Modal
  document.getElementById('close-media-picker-btn')?.addEventListener('click', () => {
    document.getElementById('media-picker-modal').classList.add('hidden');
  });

  const pickerUpload = document.getElementById('picker-upload-input');
  pickerUpload?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    pickerUpload.value = '';
    if (!file) return;
    const added = await handleImageFilesSelected([file]);
    if (added.length && typeof state.mediaPickerCallback === 'function') {
      state.mediaPickerCallback(added[0].publicPath, added[0].previewUrl);
      document.getElementById('media-picker-modal').classList.add('hidden');
    }
  });
}

function triggerQuickSingleUpload(callback) {
  state.quickUploadCallback = callback;
  document.getElementById('quick-single-file-input')?.click();
}

function openMediaPicker(callback) {
  state.mediaPickerCallback = callback;
  const grid = document.getElementById('media-picker-grid');
  if (grid) {
    if (!state.mediaFiles.length) {
      grid.innerHTML = `
        <div class="col-span-full py-10 text-center text-xs text-[#8E96A8]">
          Thư mục <code>public/images/uploads/</code> hiện chưa có ảnh nào. Hãy bấm nút <strong>“Tải ảnh mới”</strong> ở góc trên bên phải!
        </div>
      `;
    } else {
      grid.innerHTML = state.mediaFiles
        .map(
          (m) => `
          <button
            type="button"
            data-pick-path="${escapeHtml(m.publicPath)}"
            class="group rounded-xl overflow-hidden bg-obsidian border border-white/10 hover:border-gold text-left transition-all cursor-pointer flex flex-col"
          >
            <div class="aspect-square w-full bg-black overflow-hidden">
              <img src="${escapeHtml(m.previewUrl)}" alt="" class="w-full h-full object-cover group-hover:scale-105 transition-transform" />
            </div>
            <div class="p-2 text-[11px] text-[#C8CDD8] truncate w-full">${escapeHtml(m.name)}</div>
          </button>
        `
        )
        .join('');

      grid.querySelectorAll('[data-pick-path]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const p = btn.getAttribute('data-pick-path');
          const found = state.mediaFiles.find((x) => x.publicPath === p);
          if (typeof state.mediaPickerCallback === 'function') {
            state.mediaPickerCallback(p, found?.previewUrl || p);
          }
          document.getElementById('media-picker-modal').classList.add('hidden');
        });
      });
    }
  }
  document.getElementById('media-picker-modal').classList.remove('hidden');
}

async function handleImageFilesSelected(fileList) {
  const shouldOptimize = document.getElementById('media-optimize-toggle')?.checked !== false;
  const addedItems = [];

  for (const file of Array.from(fileList)) {
    if (!file.type.startsWith('image/')) {
      showToast(`Bỏ qua "${file.name}" vì không phải định dạng hình ảnh.`, 'error');
      continue;
    }

    try {
      const processed = await prepareImageForUpload(file, shouldOptimize);
      const repoPath = `public/images/uploads/${processed.filename}`;

      state.dirty.filesDeleted.delete(repoPath);
      state.dirty.uploadsAdded.set(repoPath, {
        name: processed.filename,
        base64: processed.base64,
        dataUrl: processed.dataUrl,
        size: processed.size
      });

      const entry = {
        name: processed.filename,
        path: repoPath,
        publicPath: `/${repoPath}`,
        previewUrl: processed.dataUrl,
        size: processed.size,
        isPending: true
      };

      const existingIdx = state.mediaFiles.findIndex((m) => m.path === repoPath);
      if (existingIdx >= 0) state.mediaFiles[existingIdx] = entry;
      else state.mediaFiles.unshift(entry);

      addedItems.push(entry);
    } catch (err) {
      showToast(`Lỗi xử lý ảnh "${file.name}": ${err.message}`, 'error');
    }
  }

  if (addedItems.length) {
    renderMediaGrid();
    updateCountsAndSyncPill();
    showToast(
      `Đã chuẩn bị ${addedItems.length} ảnh vào public/images/uploads/! Bấm "Lưu & Xuất bản" để tải lên GitHub.`,
      'success'
    );
  }
  return addedItems;
}

async function prepareImageForUpload(file, optimize = true) {
  const rawBaseName = file.name.replace(/\.[^.]+$/, '');
  const rawExt = (file.name.split('.').pop() || 'jpg').toLowerCase();
  const safeBase = slugifyVietnamese(rawBaseName) || `anh-${Date.now()}`;

  const isSvgOrGif = /svg|gif/i.test(file.type) || rawExt === 'svg' || rawExt === 'gif';
  if (!optimize || isSvgOrGif) {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const b64 = bytesToBase64(bytes);
    const mime = file.type || 'image/jpeg';
    return {
      filename: `${safeBase}.${rawExt}`,
      base64: b64,
      dataUrl: `data:${mime};base64,${b64}`,
      size: bytes.byteLength
    };
  }

  // Resize/compress HD max 1920px using HTML5 Canvas
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không thể đọc dữ liệu ảnh'));
      el.src = bitmapUrl;
    });

    const maxDim = 1920;
    let { width, height } = img;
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
    const dataUrl = canvas.toDataURL(outMime, keepPng ? undefined : 0.88);
    const b64 = dataUrl.split(',')[1];
    const approxBytes = Math.round((b64.length * 3) / 4);

    return {
      filename: `${safeBase}.${outExt}`,
      base64: b64,
      dataUrl,
      size: approxBytes
    };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

function renderMediaGrid() {
  const grid = document.getElementById('media-grid');
  if (!grid) return;

  if (!state.mediaFiles.length) {
    grid.innerHTML = `
      <div class="col-span-full p-10 rounded-2xl bg-slateDark border border-white/[0.06] text-center text-xs text-[#8E96A8]">
        Chưa có hình ảnh nào trong <code>public/images/uploads/</code>. Hãy chọn ảnh từ máy tính hoặc kéo thả ảnh vào khung bên trên.
      </div>
    `;
    return;
  }

  grid.innerHTML = state.mediaFiles
    .map((m) => {
      const kb = m.size ? `${Math.max(1, Math.round(m.size / 1024))} KB` : '';
      return `
      <div class="rounded-2xl bg-slateDark border ${
        m.isPending ? 'border-gold/60' : 'border-white/[0.08]'
      } overflow-hidden flex flex-col justify-between group">
        <div class="relative aspect-square bg-obsidian overflow-hidden">
          <img src="${escapeHtml(m.previewUrl)}" alt="${escapeHtml(m.name)}" class="w-full h-full object-cover" />
          ${
            m.isPending
              ? `<span class="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-gold text-obsidian">Chờ xuất bản</span>`
              : ''
          }
        </div>
        <div class="p-3 space-y-2">
          <div>
            <p class="text-xs font-semibold text-ivory truncate" title="${escapeHtml(m.name)}">${escapeHtml(m.name)}</p>
            <p class="text-[10px] text-[#7C8496] font-mono truncate">${escapeHtml(kb)}</p>
          </div>
          <div class="flex items-center justify-between gap-1.5 pt-1 border-t border-white/[0.06]">
            <button type="button" onclick="copyMediaPath('${escapeHtml(m.publicPath)}')" class="flex-1 py-1.5 px-2 rounded-lg bg-obsidian border border-white/10 hover:border-gold/50 text-[11px] text-[#C8CDD8] hover:text-gold-light cursor-pointer">
              <i class="fa-regular fa-copy mr-1"></i>Sao chép link
            </button>
            <button type="button" onclick="setAsHeroPortrait('${escapeHtml(m.publicPath)}')" title="Đặt làm ảnh Chân dung Hero" class="py-1.5 px-2 rounded-lg bg-obsidian border border-white/10 hover:border-gold/50 text-[11px] text-gold cursor-pointer">
              <i class="fa-regular fa-user"></i>
            </button>
            <button type="button" onclick="deleteMediaFile('${escapeHtml(m.path)}')" title="Xóa ảnh" class="py-1.5 px-2 rounded-lg bg-obsidian border border-white/10 hover:border-red-500/50 text-[11px] text-red-300 cursor-pointer">
              <i class="fa-regular fa-trash-can"></i>
            </button>
          </div>
        </div>
      </div>
    `;
    })
    .join('');
}

window.copyMediaPath = async function copyMediaPath(publicPath) {
  try {
    await navigator.clipboard.writeText(publicPath);
    showToast(`Đã sao chép đường dẫn: ${publicPath}`, 'success');
  } catch (_) {
    prompt('Sao chép đường dẫn ảnh:', publicPath);
  }
};

window.setAsHeroPortrait = function setAsHeroPortrait(publicPath) {
  if (!state.profileDoc?.hero) return;
  state.profileDoc.hero.portraitImage = publicPath;
  state.dirty.profile = true;
  populateProfileForm();
  updateCountsAndSyncPill();
  showToast('Đã đặt làm Ảnh Chân dung Hero! Bấm "Lưu & Xuất bản" để cập nhật lên trang chủ.', 'success');
};

window.deleteMediaFile = function deleteMediaFile(repoPath) {
  if (!confirm(`Xóa tệp ảnh "${repoPath}" khỏi kho lưu trữ?`)) return;
  if (state.dirty.uploadsAdded.has(repoPath)) {
    state.dirty.uploadsAdded.delete(repoPath);
  } else {
    state.dirty.filesDeleted.add(repoPath);
  }
  state.mediaFiles = state.mediaFiles.filter((m) => m.path !== repoPath);
  renderMediaGrid();
  updateCountsAndSyncPill();
  showToast('Đã đánh dấu xóa ảnh (Bấm "Lưu & Xuất bản" để hoàn tất).', 'info');
};

function resolveAdminPreviewUrl(url) {
  if (!url) return '';
  const clean = url.trim();
  const normalizedRepoPath = clean.replace(/^\.?\//, '');
  if (state.dirty.uploadsAdded.has(normalizedRepoPath)) {
    return state.dirty.uploadsAdded.get(normalizedRepoPath).dataUrl;
  }
  const found = state.mediaFiles.find(
    (m) => m.publicPath === clean || m.path === normalizedRepoPath
  );
  if (found?.previewUrl) return found.previewUrl;
  if (clean.startsWith('http://') || clean.startsWith('https://') || clean.startsWith('data:')) {
    return clean;
  }
  return clean.startsWith('/') ? clean : `/${clean}`;
}

// ============================================================================
// 6. ATOMIC PUBLISH ENGINE ("LƯU & XUẤT BẢN" LÊN GITHUB -> VERCEL AUTO DEPLOY)
// ============================================================================
function bindPublishEvents() {
  document.getElementById('publish-btn')?.addEventListener('click', openPublishModal);
  document.getElementById('close-publish-modal-btn')?.addEventListener('click', closePublishModal);
  document.getElementById('cancel-publish-btn')?.addEventListener('click', closePublishModal);
  document.getElementById('confirm-publish-btn')?.addEventListener('click', executeAtomicPublish);
}

function openPublishModal() {
  // Sync profile form fields if user is currently editing profile tab
  if (state.activeTab === 'profile') {
    syncProfileFormToState(false);
  }

  const summaryEl = document.getElementById('publish-changes-summary');
  const changes = describePendingChanges();

  if (summaryEl) {
    if (!changes.length && !state.needsBootstrap) {
      summaryEl.innerHTML = `<li class="text-[#8E96A8]">Không có thay đổi mới nào chờ lưu — Bạn vẫn có thể bấm "Xuất Bản Ngay" để đồng bộ lại toàn bộ dữ liệu hiện tại lên GitHub.</li>`;
    } else {
      const items = state.needsBootstrap
        ? ['Khởi tạo & đồng bộ toàn bộ mã nguồn website + thư mục content/ lên GitHub', ...changes]
        : changes;
      summaryEl.innerHTML = items
        .map(
          (line) =>
            `<li class="flex items-start gap-2"><i class="fa-solid fa-circle-check text-gold mt-0.5 text-[11px]"></i><span>${escapeHtml(line)}</span></li>`
        )
        .join('');
    }
  }

  document.getElementById('publish-progress-box')?.classList.add('hidden');
  document.getElementById('publish-modal').classList.remove('hidden');
}

function closePublishModal() {
  document.getElementById('publish-modal').classList.add('hidden');
}

async function ensureRepoHasInitialCommit() {
  const { owner, repo, branch } = state.auth;
  try {
    const ref = await ghFetch(`/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
    return ref.object.sha;
  } catch (err) {
    if (err.status === 404 || err.status === 409) {
      // Empty 0-commit repo: create initial commit via Contents API
      const initJson = JSON.stringify(
        {
          directory: 'public/images/uploads',
          updatedAt: new Date().toISOString(),
          files: []
        },
        null,
        2
      );
      await ghFetch(`/repos/${owner}/${repo}/contents/public/images/uploads/index.json`, {
        method: 'PUT',
        body: {
          message: 'Khởi tạo cấu trúc kho lưu trữ Portfolio ThS. Trần Hoà Yên',
          content: utf8ToBase64(initJson),
          branch
        }
      });
      const ref = await ghFetch(`/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
      return ref.object.sha;
    }
    throw err;
  }
}

async function executeAtomicPublish() {
  if (state.needsBootstrap) {
    closePublishModal();
    await bootstrapEntireWebsiteToGitHub();
    return;
  }

  const confirmBtn = document.getElementById('confirm-publish-btn');
  const progressBox = document.getElementById('publish-progress-box');
  const progressText = document.getElementById('publish-progress-text');
  const commitMsg =
    document.getElementById('publish-commit-msg')?.value.trim() ||
    'Cập nhật nội dung website từ trang Quản trị (/admin)';

  confirmBtn.disabled = true;
  progressBox?.classList.remove('hidden');

  try {
    const { owner, repo, branch } = state.auth;
    if (progressText) progressText.textContent = 'Đang kiểm tra nhánh GitHub hiện tại...';
    const headCommitSha = await ensureRepoHasInitialCommit();
    const headCommit = await ghFetch(`/repos/${owner}/${repo}/git/commits/${headCommitSha}`);
    const baseTreeSha = headCommit.tree.sha;

    // Collect files to write (path -> base64)
    const filesToWrite = new Map();

    // Always write updated JSON manifests if dirty or forced publish
    const forceAll = countPendingChanges() === 0;
    if (state.dirty.projects || forceAll) {
      filesToWrite.set(
        'content/projects.json',
        utf8ToBase64(JSON.stringify(state.projectsDoc, null, 2) + '\n')
      );
    }
    if (state.dirty.profile || forceAll) {
      filesToWrite.set(
        'content/profile.json',
        utf8ToBase64(JSON.stringify(state.profileDoc, null, 2) + '\n')
      );
    }
    if (state.dirty.postsIndex || state.dirty.postsChanged.size > 0 || forceAll) {
      filesToWrite.set(
        'content/posts/index.json',
        utf8ToBase64(JSON.stringify(state.postsDoc, null, 2) + '\n')
      );
    }

    for (const slug of state.dirty.postsChanged) {
      const meta = (state.postsDoc?.posts || []).find((p) => p.slug === slug);
      if (meta) {
        const mdFull = buildMarkdownFileWithFrontmatter(meta, state.postBodies.get(slug) || '');
        filesToWrite.set(`content/posts/${slug}.md`, utf8ToBase64(mdFull + '\n'));
      }
    }

    for (const [repoPath, up] of state.dirty.uploadsAdded.entries()) {
      filesToWrite.set(repoPath, up.base64);
    }

    if (state.dirty.uploadsAdded.size > 0 || state.dirty.filesDeleted.size > 0) {
      const manifest = {
        directory: 'public/images/uploads',
        updatedAt: new Date().toISOString(),
        files: state.mediaFiles.map((m) => ({
          name: m.name,
          path: m.publicPath,
          size: m.size || 0
        }))
      };
      filesToWrite.set(
        'public/images/uploads/index.json',
        utf8ToBase64(JSON.stringify(manifest, null, 2) + '\n')
      );
    }

    // Create Git blobs
    const treeEntries = [];
    let idx = 0;
    for (const [path, b64] of filesToWrite.entries()) {
      idx++;
      if (progressText) {
        progressText.textContent = `Đang tải dữ liệu lên GitHub (${idx}/${filesToWrite.size}): ${path}...`;
      }
      const blob = await ghFetch(`/repos/${owner}/${repo}/git/blobs`, {
        method: 'POST',
        body: {
          content: b64,
          encoding: 'base64'
        }
      });
      treeEntries.push({
        path,
        mode: '100644',
        type: 'blob',
        sha: blob.sha
      });
    }

    // Deletions
    for (const delPath of state.dirty.filesDeleted) {
      if (!filesToWrite.has(delPath)) {
        treeEntries.push({
          path: delPath,
          mode: '100644',
          type: 'blob',
          sha: null
        });
      }
    }

    if (progressText) progressText.textContent = 'Đang đóng gói phiên bản Commit mới...';
    const newTree = await ghFetch(`/repos/${owner}/${repo}/git/trees`, {
      method: 'POST',
      body: {
        base_tree: baseTreeSha,
        tree: treeEntries
      }
    });

    const newCommit = await ghFetch(`/repos/${owner}/${repo}/git/commits`, {
      method: 'POST',
      body: {
        message: commitMsg,
        tree: newTree.sha,
        parents: [headCommitSha]
      }
    });

    await ghFetch(`/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
      method: 'PATCH',
      body: {
        sha: newCommit.sha,
        force: false
      }
    });

    // Trigger optional Vercel Deploy Hook if configured
    const hookUrl = localStorage.getItem(STORAGE_DEPLOY_HOOK);
    if (hookUrl) {
      fetch(hookUrl, { method: 'POST' }).catch(() => {});
    }

    resetDirtyTracking();
    await loadMediaLibrary();
    loadRecentCommits();
    closePublishModal();

    showToast(
      `Xuất bản thành công (Commit ${newCommit.sha.slice(0, 7)})! Vercel sẽ tự động cập nhật website sau ~30 giây.`,
      'success'
    );
  } catch (err) {
    showToast(`Lỗi khi xuất bản lên GitHub: ${err.message}`, 'error');
  } finally {
    confirmBtn.disabled = false;
    progressBox?.classList.add('hidden');
  }
}

// ============================================================================
// ONE-CLICK FULL WEBSITE BOOTSTRAP TO GITHUB REPOSITORY
// ============================================================================
async function bootstrapEntireWebsiteToGitHub() {
  const btn = document.getElementById('bootstrap-repo-btn');
  const syncBtn = document.getElementById('manual-sync-all-btn');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<i class="fa-solid fa-circle-notch fa-spin mr-1.5"></i>Đang đồng bộ mã nguồn...`;
  }
  if (syncBtn) syncBtn.disabled = true;

  try {
    const { owner, repo, branch } = state.auth;
    showToast('Đang khởi tạo và tải toàn bộ mã nguồn website lên GitHub...', 'info');

    const headCommitSha = await ensureRepoHasInitialCommit();
    const headCommit = await ghFetch(`/repos/${owner}/${repo}/git/commits/${headCommitSha}`);

    const filesToPush = new Map();

    // 1. Core static website & /admin files from current origin
    for (const relPath of SITE_CORE_FILES) {
      const res = await fetch(`/${relPath}?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        const buf = await res.arrayBuffer();
        filesToPush.set(relPath, bytesToBase64(new Uint8Array(buf)));
      }
    }

    // 2. Current CMS JSON & Markdown data in memory
    filesToPush.set(
      'content/projects.json',
      utf8ToBase64(JSON.stringify(state.projectsDoc, null, 2) + '\n')
    );
    filesToPush.set(
      'content/profile.json',
      utf8ToBase64(JSON.stringify(state.profileDoc, null, 2) + '\n')
    );
    filesToPush.set(
      'content/posts/index.json',
      utf8ToBase64(JSON.stringify(state.postsDoc, null, 2) + '\n')
    );

    for (const post of state.postsDoc?.posts || []) {
      const mdFull = buildMarkdownFileWithFrontmatter(
        post,
        state.postBodies.get(post.slug) || ''
      );
      filesToPush.set(`content/posts/${post.slug}.md`, utf8ToBase64(mdFull + '\n'));
    }

    for (const [repoPath, up] of state.dirty.uploadsAdded.entries()) {
      filesToPush.set(repoPath, up.base64);
    }

    filesToPush.set(
      'public/images/uploads/index.json',
      utf8ToBase64(
        JSON.stringify(
          {
            directory: 'public/images/uploads',
            updatedAt: new Date().toISOString(),
            files: state.mediaFiles.map((m) => ({ name: m.name, path: m.publicPath, size: m.size || 0 }))
          },
          null,
          2
        ) + '\n'
      )
    );

    const treeEntries = [];
    for (const [path, b64] of filesToPush.entries()) {
      const blob = await ghFetch(`/repos/${owner}/${repo}/git/blobs`, {
        method: 'POST',
        body: { content: b64, encoding: 'base64' }
      });
      treeEntries.push({ path, mode: '100644', type: 'blob', sha: blob.sha });
    }

    const newTree = await ghFetch(`/repos/${owner}/${repo}/git/trees`, {
      method: 'POST',
      body: { base_tree: headCommit.tree.sha, tree: treeEntries }
    });

    const newCommit = await ghFetch(`/repos/${owner}/${repo}/git/commits`, {
      method: 'POST',
      body: {
        message: 'Đồng bộ toàn bộ mã nguồn Portfolio & Static CMS (/admin)',
        tree: newTree.sha,
        parents: [headCommitSha]
      }
    });

    await ghFetch(`/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
      method: 'PATCH',
      body: { sha: newCommit.sha, force: false }
    });

    state.needsBootstrap = false;
    document.getElementById('bootstrap-banner')?.classList.add('hidden');
    resetDirtyTracking();
    await loadMediaLibrary();
    loadRecentCommits();

    showToast(
      `Đã đồng bộ toàn bộ mã nguồn lên ${owner}/${repo} thành công! Hãy kết nối kho này trong Vercel Settings → Git.`,
      'success'
    );
  } catch (err) {
    showToast(`Lỗi đồng bộ kho GitHub: ${err.message}`, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `<i class="fa-solid fa-rocket mr-1.5"></i>Đồng bộ toàn bộ Website lên GitHub`;
    }
    if (syncBtn) syncBtn.disabled = false;
  }
}

// ============================================================================
// 7. CẤU HÌNH & LỊCH SỬ COMMIT (TAB 5)
// ============================================================================
function bindSettingsEvents() {
  document.getElementById('save-deploy-hook-btn')?.addEventListener('click', () => {
    const val = document.getElementById('settings-deploy-hook')?.value.trim() || '';
    if (val) localStorage.setItem(STORAGE_DEPLOY_HOOK, val);
    else localStorage.removeItem(STORAGE_DEPLOY_HOOK);
    showToast('Đã lưu cấu hình Vercel Deploy Hook!', 'success');
  });

  document.getElementById('manual-sync-all-btn')?.addEventListener('click', async () => {
    if (!confirm('Đồng bộ toàn bộ tệp giao diện hiện tại và dữ liệu nội dung lên kho GitHub?')) return;
    await bootstrapEntireWebsiteToGitHub();
  });

  document.getElementById('refresh-commits-btn')?.addEventListener('click', loadRecentCommits);
}

async function loadRecentCommits() {
  const listEl = document.getElementById('commits-history-list');
  if (!listEl || !state.auth) return;

  try {
    const { owner, repo, branch } = state.auth;
    const commits = await ghFetch(
      `/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=8`
    );
    if (!Array.isArray(commits) || !commits.length) {
      listEl.innerHTML = `<p class="text-[#7C8496]">Chưa có bản ghi commit nào trên nhánh ${escapeHtml(branch)}.</p>`;
      return;
    }

    listEl.innerHTML = commits
      .map((c) => {
        const sha = (c.sha || '').slice(0, 7);
        const msg = c.commit?.message?.split('\n')[0] || '';
        const dateStr = c.commit?.author?.date
          ? new Date(c.commit.author.date).toLocaleString('vi-VN')
          : '';
        return `
        <div class="p-3 rounded-xl bg-obsidian border border-white/[0.06] flex items-center justify-between gap-3">
          <div class="min-w-0">
            <p class="text-xs font-semibold text-ivory truncate">${escapeHtml(msg)}</p>
            <p class="text-[11px] text-[#7C8496] mt-0.5">${escapeHtml(dateStr)}</p>
          </div>
          <a href="${escapeHtml(c.html_url || '#')}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 rounded bg-gold/10 border border-gold/30 text-[11px] font-mono text-gold-light hover:bg-gold hover:text-obsidian shrink-0">
            ${escapeHtml(sha)}
          </a>
        </div>
      `;
      })
      .join('');
  } catch (_) {
    listEl.innerHTML = `<p class="text-[#7C8496]">Kho lưu trữ mới chưa có lịch sử commit.</p>`;
  }
}

// ============================================================================
// UTILITIES (SLUGIFY VIETNAMESE, MARKDOWN PREVIEW, TOAST)
// ============================================================================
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

function stripFrontmatter(md) {
  if (!md) return '';
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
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
      const resolved = escapeHtml(resolveAdminPreviewUrl(src));
      return `<img src="${resolved}" alt="${alt}" />`;
    });
    h = h.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" class="text-gold underline">$1</a>');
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
  }, 4500);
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
