/**
 * ============================================================================
 * GIT-BACKED STATIC CMS ADMIN PANEL — PORTFOLIO THS. ĐẠO DIỄN TRẦN HOÀ YÊN
 * Path: /admin/admin.js
 * Kết nối trực tiếp GitHub REST API bằng Fine-grained Personal Access Token
 * Tài khoản mặc định hỗ trợ: yentran3866-a11y (Token lưu riêng tại localStorage)
 * ============================================================================
 */

const STORAGE_KEY_LOCAL = 'thy_cms_github_auth_v2';
const STORAGE_DEPLOY_HOOK = 'thy_cms_vercel_hook_v1';
const DEFAULT_GITHUB_OWNER = 'yentran3866-a11y';
const DEFAULT_GITHUB_REPO = 'yentran3866-a11y/tran-hoa-yen-portfolio';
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
  projects: 'Dự án & Tác phẩm',
  posts: 'Bài viết & Chia sẻ',
  media: 'Thư viện Ảnh (public/images/uploads/)',
  profile: 'Thông tin Cá nhân (content/profile.json)',
  settings: 'Trạng thái Kết nối GitHub'
};

const state = {
  auth: null, // { token, owner, repo, branch, user }
  needsBootstrap: false,
  activeTab: 'projects',

  // 3 Core JSON Data Documents in content/
  projectsDoc: null, // content/projects.json
  postsDoc: null,    // content/posts.json
  profileDoc: null,  // content/profile.json

  // Uploaded images in public/images/uploads/
  mediaFiles: [],

  // Unsaved JSON change flags
  dirty: {
    projects: false,
    posts: false,
    profile: false
  },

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
  bindMediaEvents();
  bindProfileEvents();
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
// GITHUB REST API CLIENT & UTF-8 BASE64 ENCODING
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

  const text = await res.text();
  let data = null;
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

async function ghGetFile(repoPath) {
  const { owner, repo, branch } = state.auth;
  const encodedPath = repoPath.split('/').map(encodeURIComponent).join('/');
  return ghFetch(
    `/repos/${owner}/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`
  );
}

async function ghGetFileText(repoPath) {
  const data = await ghGetFile(repoPath);
  if (!data || data.type !== 'file') throw new Error(`Không tìm thấy tệp ${repoPath}`);
  return base64ToUtf8(data.content);
}

/**
 * Put (create or update) a single file via GitHub Contents API.
 * Works natively with Fine-grained PAT (Contents: Read and write), even on empty 0-commit repos.
 */
async function ghPutFileBase64(repoPath, base64Content, commitMessage) {
  const { owner, repo, branch } = state.auth;
  const encodedPath = repoPath.split('/').map(encodeURIComponent).join('/');

  let existingSha = null;
  try {
    const existing = await ghGetFile(repoPath);
    if (existing?.sha) existingSha = existing.sha;
  } catch (err) {
    if (err.status !== 404 && err.status !== 409) {
      throw err;
    }
  }

  const body = {
    message: commitMessage,
    content: base64Content,
    branch
  };
  if (existingSha) body.sha = existingSha;

  return ghFetch(`/repos/${owner}/${repo}/contents/${encodedPath}`, {
    method: 'PUT',
    body
  });
}

// ============================================================================
// 1. ĐĂNG NHẬP BẰNG FINE-GRAINED PERSONAL ACCESS TOKEN (localStorage)
// ============================================================================
function bindLoginEvents() {
  const toggleBtn = document.getElementById('toggle-token-btn');
  const tokenInput = document.getElementById('login-token');
  const verifyBtn = document.getElementById('verify-token-btn');
  const loginForm = document.getElementById('login-form');

  toggleBtn?.addEventListener('click', () => {
    const isPwd = tokenInput.type === 'password';
    tokenInput.type = isPwd ? 'text' : 'password';
    toggleBtn.innerHTML = `<i class="fa-regular ${isPwd ? 'fa-eye-slash' : 'fa-eye'} text-xs"></i>`;
  });

  verifyBtn?.addEventListener('click', async () => {
    const token = tokenInput.value.trim();
    if (!token) {
      showLoginAlert('Vui lòng dán mã GitHub Fine-grained Token vào ô bên trên trước.', 'error');
      return;
    }
    verifyBtn.disabled = true;
    verifyBtn.textContent = 'Đang kiểm tra...';
    try {
      const user = await ghFetch('/user', {}, token);
      let repos = [];
      try {
        repos = await ghFetch('/user/repos?per_page=100&sort=updated', {}, token);
      } catch (_) {
        repos = [];
      }

      const datalist = document.getElementById('github-repos-datalist');
      if (datalist && Array.isArray(repos)) {
        datalist.innerHTML = repos
          .map((r) => `<option value="${escapeHtml(r.full_name)}"></option>`)
          .join('');
      }

      const repoInput = document.getElementById('login-repo');
      const branchInput = document.getElementById('login-branch');
      if (Array.isArray(repos) && repos.length > 0) {
        const preferred =
          repos.find((r) => /tran-hoa-yen-portfolio|portfolio/i.test(r.name)) || repos[0];
        if (preferred && repoInput) {
          repoInput.value = preferred.full_name;
          if (branchInput && preferred.default_branch) {
            branchInput.value = preferred.default_branch;
          }
        }
      } else if (repoInput && !repoInput.value.trim()) {
        repoInput.value = `${user.login || DEFAULT_GITHUB_OWNER}/tran-hoa-yen-portfolio`;
      }

      showLoginAlert(
        `Token hợp lệ! Xác thực tài khoản @${user.login}${
          repos.length ? ` (đã tự động chọn repo "${repoInput.value}")` : ''
        }. Bấm "Đăng Nhập Quản Trị" để tiếp tục.`,
        'success'
      );
    } catch (err) {
      showLoginAlert(
        `Token không hợp lệ hoặc đã hết hạn (${err.message}). Vui lòng kiểm tra lại Fine-grained Token.`,
        'error'
      );
    } finally {
      verifyBtn.disabled = false;
      verifyBtn.textContent = 'Tự nhận diện Repo';
    }
  });

  loginForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const token = tokenInput.value.trim();
    const repoFull = document
      .getElementById('login-repo')
      .value.trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/^\/+|\/+$/g, '');
    const branch = document.getElementById('login-branch').value.trim() || 'main';

    const parts = repoFull.split('/');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      showLoginAlert(
        `Định dạng Repository cần viết theo mẫu "${DEFAULT_GITHUB_REPO}".`,
        'error'
      );
      return;
    }

    const submitBtn = document.getElementById('login-submit-btn');
    submitBtn.disabled = true;
    submitBtn.innerHTML = `<i class="fa-solid fa-circle-notch fa-spin"></i><span>Đang kết nối GitHub API...</span>`;

    try {
      await authenticateAndEnter({
        token,
        owner: parts[0],
        repo: parts[1],
        branch
      });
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

async function tryRestoreSession() {
  const raw = localStorage.getItem(STORAGE_KEY_LOCAL);
  if (!raw) return;
  try {
    const saved = JSON.parse(raw);
    if (!saved?.token || !saved?.owner || !saved?.repo) return;
    document.getElementById('login-token').value = saved.token;
    document.getElementById('login-repo').value = `${saved.owner}/${saved.repo}`;
    document.getElementById('login-branch').value = saved.branch || 'main';
    await authenticateAndEnter(saved);
  } catch (_) {
    localStorage.removeItem(STORAGE_KEY_LOCAL);
  }
}

async function authenticateAndEnter({ token, owner, repo, branch }) {
  const user = await ghFetch('/user', {}, token);
  let repoInfo = null;
  try {
    repoInfo = await ghFetch(`/repos/${owner}/${repo}`, {}, token);
  } catch (err) {
    if (err.status === 404) {
      throw new Error(
        `Không tìm thấy hoặc Token chưa được cấp quyền truy cập vào repository "${owner}/${repo}". Hãy kiểm tra tên repo hoặc quyền Repository access của Fine-grained Token.`
      );
    }
    throw err;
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

  // Persist strictly in browser localStorage (never hardcoded in source)
  localStorage.setItem(
    STORAGE_KEY_LOCAL,
    JSON.stringify({ token, owner, repo, branch: effectiveBranch })
  );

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
    const ok = confirm('Bạn đang có thay đổi chưa xuất bản. Bạn vẫn muốn đăng xuất?');
    if (!ok) return;
  }
  localStorage.removeItem(STORAGE_KEY_LOCAL);
  state.auth = null;
  resetDirtyTracking();
  document.getElementById('dashboard-screen').classList.add('hidden');
  document.getElementById('login-screen').classList.remove('hidden');
  document.getElementById('login-token').value = '';
}

// ============================================================================
// LOAD CMS CONTENT FROM GITHUB (content/projects.json, posts.json, profile.json)
// ============================================================================
async function loadAllWorkspaceData() {
  resetDirtyTracking();
  state.needsBootstrap = false;

  let loadedFromGitHub = false;
  try {
    const [projTxt, postsTxt, profTxt] = await Promise.all([
      ghGetFileText('content/projects.json'),
      ghGetFileText('content/posts.json'),
      ghGetFileText('content/profile.json')
    ]);
    state.projectsDoc = JSON.parse(projTxt);
    state.postsDoc = JSON.parse(postsTxt);
    state.profileDoc = JSON.parse(profTxt);
    loadedFromGitHub = true;
  } catch (_) {
    // Fallback to live website content/*.json if GitHub repo is newly created
    state.needsBootstrap = true;
    const [projRes, postsRes, profRes] = await Promise.all([
      fetch(`/content/projects.json?t=${Date.now()}`).then((r) => r.json()),
      fetch(`/content/posts.json?t=${Date.now()}`).then((r) => r.json()),
      fetch(`/content/profile.json?t=${Date.now()}`).then((r) => r.json())
    ]);
    state.projectsDoc = projRes;
    state.postsDoc = postsRes;
    state.profileDoc = profRes;
  }

  document.getElementById('bootstrap-banner')?.classList.toggle('hidden', !state.needsBootstrap);

  await loadMediaLibrary();
  renderProjectsAdmin();
  renderPostsAdmin();
  populateProfileForm();
  updateCountsAndSyncPill();
  loadRecentCommits();

  if (loadedFromGitHub) {
    showToast('Đã nạp dữ liệu mới nhất từ GitHub repository!', 'success');
  } else {
    showToast('Repository mới: Bấm "Khởi tạo mã nguồn lên GitHub" để đồng bộ lần đầu.', 'info');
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
            sha: f.sha
          });
        }
      }
    }
  } catch (_) {
    // Folder not created on GitHub yet
  }

  state.mediaFiles = items;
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
    if (!confirm('Hủy các thay đổi chưa lưu và tải lại dữ liệu gốc từ GitHub?')) return;
    await loadAllWorkspaceData();
  });

  document.getElementById('bootstrap-repo-btn')?.addEventListener('click', bootstrapEntireWebsiteToGitHub);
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

function resetDirtyTracking() {
  state.dirty.projects = false;
  state.dirty.posts = false;
  state.dirty.profile = false;
  updateCountsAndSyncPill();
}

function countPendingChanges() {
  let count = 0;
  if (state.dirty.projects) count++;
  if (state.dirty.posts) count++;
  if (state.dirty.profile) count++;
  return count;
}

function describePendingChanges() {
  const lines = [];
  if (state.dirty.projects) {
    lines.push(`content/projects.json — Danh sách Dự án & Tác phẩm (${state.projectsDoc?.projects?.length || 0} dự án)`);
  }
  if (state.dirty.posts) {
    lines.push(`content/posts.json — Danh sách Bài viết & Chia sẻ (${state.postsDoc?.posts?.length || 0} bài viết)`);
  }
  if (state.dirty.profile) {
    lines.push('content/profile.json — Thông tin Cá nhân, Tiểu sử & Liên hệ');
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
      pill.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-gold animate-pulse"></span><span>${changes} tệp JSON chờ xuất bản</span>`;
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
// TAB 1: QUẢN LÝ DỰ ÁN & TÁC PHẨM (content/projects.json)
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

  document.getElementById('add-project-btn')?.addEventListener('click', () => openProjectEditor(null));
  document.getElementById('close-project-editor-btn')?.addEventListener('click', closeProjectEditor);
  document.getElementById('cancel-project-editor-btn')?.addEventListener('click', closeProjectEditor);

  document.getElementById('proj-edit-image')?.addEventListener('input', (e) => {
    document.getElementById('proj-edit-img-preview').src =
      resolveAdminPreviewUrl(e.target.value) || EMPTY_GIF;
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
        Không tìm thấy dự án nào phù hợp bộ lọc.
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
              ? `<span class="text-[#6E7687] hover:text-gold cursor-grab shrink-0 px-1" title="Kéo thả để sắp xếp"><i class="fa-solid fa-grip-vertical"></i></span>`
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
        container.querySelectorAll('.draggable-row').forEach((r) => r.classList.remove('drag-target'));
      });
      row.addEventListener('dragover', (e) => {
        e.preventDefault();
        row.classList.add('drag-target');
      });
      row.addEventListener('dragleave', () => row.classList.remove('drag-target'));
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        row.classList.remove('drag-target');
        const targetIdx = Number(row.getAttribute('data-idx'));
        if (state.dragSourceProjectIdx !== null && state.dragSourceProjectIdx !== targetIdx) {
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
  if (!confirm(`Bạn có chắc chắn muốn xóa dự án "${proj.title}" không?`)) return;

  state.projectsDoc.projects = list.filter((p) => Number(p.id) !== Number(projectId));
  state.dirty.projects = true;
  renderProjectsAdmin();
  updateCountsAndSyncPill();
  showToast(`Đã xóa "${proj.title}" (Bấm "Lưu & Xuất bản" để cập nhật lên GitHub).`, 'info');
};

window.openProjectEditor = function openProjectEditor(projectId) {
  populateProjectCategorySelectors();
  const list = state.projectsDoc?.projects || [];
  const existing = projectId !== null ? list.find((p) => Number(p.id) === Number(projectId)) : null;

  setText('project-modal-heading', existing ? 'Chỉnh sửa Dự án & Tác phẩm' : 'Thêm Dự án / Chương trình Mới');

  document.getElementById('proj-edit-id').value = existing ? String(existing.id) : '';
  document.getElementById('proj-edit-title').value = existing?.title || '';
  document.getElementById('proj-edit-code').value =
    existing?.code || String(list.length + 1).padStart(2, '0');
  document.getElementById('proj-edit-category').value = existing?.category || 'cau-truyen-hinh';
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
    showToast('Vui lòng nhập Tiêu đề dự án và Vai trò đạo diễn.', 'error');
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
  showToast('Đã lưu dự án! Bấm "Lưu & Xuất bản" để commit lên GitHub.', 'success');
}

// ============================================================================
// TAB 2: QUẢN LÝ BÀI VIẾT & CHIA SẺ (content/posts.json)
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
        Chưa có bài viết nào. Bấm <strong>“Soạn bài viết mới”</strong> để tạo bài chia sẻ đầu tiên!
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
            <i class="fa-regular fa-pen-to-square mr-1"></i>Sửa bài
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
  state.dirty.posts = true;
  renderPostsAdmin();
  updateCountsAndSyncPill();
};

window.deletePost = function deletePost(slug) {
  const list = state.postsDoc?.posts || [];
  const post = list.find((p) => p.slug === slug);
  if (!post) return;
  if (!confirm(`Xóa bài viết "${post.title}"?`)) return;

  state.postsDoc.posts = list.filter((p) => p.slug !== slug);
  state.dirty.posts = true;

  renderPostsAdmin();
  updateCountsAndSyncPill();
  showToast(`Đã xóa bài viết "${post.title}" (Bấm "Lưu & Xuất bản" để cập nhật).`, 'info');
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
  document.getElementById('post-body-input').value = existing?.content || '';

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
  const content = document.getElementById('post-body-input').value.trim();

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

  const existing = state.editingPostOriginalSlug
    ? posts.find((p) => p.slug === state.editingPostOriginalSlug)
    : null;

  const entry = {
    id: existing?.id || posts.reduce((m, p) => Math.max(m, Number(p.id) || 0), 0) + 1,
    slug,
    title,
    date: document.getElementById('post-date-input').value || new Date().toISOString().slice(0, 10),
    category: document.getElementById('post-category-input').value.trim() || 'Góc Chia Sẻ',
    readTime: document.getElementById('post-readtime-input').value.trim() || '4 phút đọc',
    coverImage:
      document.getElementById('post-cover-input').value.trim() ||
      'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?auto=format&fit=crop&w=1200&q=85',
    excerpt: document.getElementById('post-excerpt-input').value.trim(),
    published: document.getElementById('post-published-input').value !== 'false',
    content
  };

  if (state.editingPostOriginalSlug) {
    const idx = posts.findIndex((p) => p.slug === state.editingPostOriginalSlug);
    if (idx >= 0) posts[idx] = entry;
  } else {
    posts.unshift(entry);
  }

  state.dirty.posts = true;
  showPostsListView();
  renderPostsAdmin();
  updateCountsAndSyncPill();
  showToast('Đã lưu bài viết! Bấm "Lưu & Xuất bản" để đẩy lên GitHub.', 'success');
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
// TAB 3: THƯ VIỆN ẢNH — UPLOAD THẲNG LÊN public/images/uploads/ TRÊN GITHUB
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
      await uploadImageFilesDirectlyToGitHub(e.dataTransfer.files);
    }
  });

  fileInput?.addEventListener('change', async (e) => {
    if (e.target.files?.length) {
      await uploadImageFilesDirectlyToGitHub(e.target.files);
      fileInput.value = '';
    }
  });

  document.getElementById('refresh-media-btn')?.addEventListener('click', loadMediaLibrary);

  const singleInput = document.getElementById('quick-single-file-input');
  singleInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    singleInput.value = '';
    if (!file) return;
    const uploaded = await uploadImageFilesDirectlyToGitHub([file]);
    if (uploaded.length && typeof state.quickUploadCallback === 'function') {
      state.quickUploadCallback(uploaded[0].publicPath, uploaded[0].previewUrl);
    }
    state.quickUploadCallback = null;
  });

  document.getElementById('close-media-picker-btn')?.addEventListener('click', () => {
    document.getElementById('media-picker-modal').classList.add('hidden');
  });

  const pickerUpload = document.getElementById('picker-upload-input');
  pickerUpload?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    pickerUpload.value = '';
    if (!file) return;
    const uploaded = await uploadImageFilesDirectlyToGitHub([file]);
    if (uploaded.length && typeof state.mediaPickerCallback === 'function') {
      state.mediaPickerCallback(uploaded[0].publicPath, uploaded[0].previewUrl);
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
          Thư mục <code>public/images/uploads/</code> chưa có ảnh nào. Hãy bấm <strong>“Upload ảnh mới”</strong> ở góc trên!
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

/**
 * Upload selected image file(s) directly to public/images/uploads/ on GitHub repository.
 */
async function uploadImageFilesDirectlyToGitHub(fileList) {
  const shouldOptimize = document.getElementById('media-optimize-toggle')?.checked !== false;
  const progressBox = document.getElementById('media-upload-progress');
  const progressText = document.getElementById('media-upload-progress-text');
  const uploadedResults = [];

  const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
  if (!files.length) {
    showToast('Vui lòng chọn tệp định dạng hình ảnh (.jpg, .png, .webp, .svg).', 'error');
    return [];
  }

  progressBox?.classList.remove('hidden');

  try {
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (progressText) {
        progressText.textContent = `Đang xử lý & upload (${i + 1}/${files.length}): ${file.name}...`;
      }

      const processed = await prepareImageForUpload(file, shouldOptimize);
      const repoPath = `public/images/uploads/${processed.filename}`;

      const putRes = await ghPutFileBase64(
        repoPath,
        processed.base64,
        `Upload ảnh mới: ${repoPath}`
      );

      const entry = {
        name: processed.filename,
        path: repoPath,
        publicPath: `/${repoPath}`,
        previewUrl: processed.dataUrl || putRes?.content?.download_url || `/${repoPath}`,
        size: processed.size,
        sha: putRes?.content?.sha || null
      };

      const existingIdx = state.mediaFiles.findIndex((m) => m.path === repoPath);
      if (existingIdx >= 0) state.mediaFiles[existingIdx] = entry;
      else state.mediaFiles.unshift(entry);

      uploadedResults.push(entry);
    }

    renderMediaGrid();
    updateCountsAndSyncPill();
    loadRecentCommits();
    showToast(
      `Đã upload trực tiếp ${uploadedResults.length} ảnh lên public/images/uploads/ trên GitHub!`,
      'success'
    );
  } catch (err) {
    showToast(`Lỗi upload ảnh lên GitHub: ${err.message}`, 'error');
  } finally {
    progressBox?.classList.add('hidden');
  }

  return uploadedResults;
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
        Thư mục <code>public/images/uploads/</code> trên GitHub hiện chưa có hình ảnh nào. Hãy chọn ảnh từ máy tính để upload ngay!
      </div>
    `;
    return;
  }

  grid.innerHTML = state.mediaFiles
    .map((m) => {
      const kb = m.size ? `${Math.max(1, Math.round(m.size / 1024))} KB` : '';
      return `
      <div class="rounded-2xl bg-slateDark border border-white/[0.08] hover:border-gold/40 overflow-hidden flex flex-col justify-between group">
        <div class="relative aspect-square bg-obsidian overflow-hidden">
          <img src="${escapeHtml(m.previewUrl)}" alt="${escapeHtml(m.name)}" class="w-full h-full object-cover" />
        </div>
        <div class="p-3 space-y-2">
          <div>
            <p class="text-xs font-semibold text-ivory truncate" title="${escapeHtml(m.name)}">${escapeHtml(m.name)}</p>
            <p class="text-[10px] text-[#7C8496] font-mono truncate">${escapeHtml(kb)}</p>
          </div>
          <div class="flex items-center justify-between gap-1.5 pt-1 border-t border-white/[0.06]">
            <button type="button" onclick="copyMediaPath('${escapeHtml(m.publicPath)}')" class="flex-1 py-1.5 px-2 rounded-lg bg-obsidian border border-white/10 hover:border-gold/50 text-[11px] text-[#C8CDD8] hover:text-gold-light cursor-pointer">
              <i class="fa-regular fa-copy mr-1"></i>Copy link
            </button>
            <button type="button" onclick="setAsHeroPortrait('${escapeHtml(m.publicPath)}')" title="Đặt làm ảnh Chân dung Hero" class="py-1.5 px-2 rounded-lg bg-obsidian border border-white/10 hover:border-gold/50 text-[11px] text-gold cursor-pointer">
              <i class="fa-regular fa-user"></i>
            </button>
            <button type="button" onclick="deleteMediaFile('${escapeHtml(m.path)}')" title="Xóa ảnh trên GitHub" class="py-1.5 px-2 rounded-lg bg-obsidian border border-white/10 hover:border-red-500/50 text-[11px] text-red-300 cursor-pointer">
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
    showToast(`Đã sao chép đường dẫn ảnh: ${publicPath}`, 'success');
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
  showToast('Đã chọn làm Ảnh Chân dung Hero! Bấm "Lưu & Xuất bản" để áp dụng.', 'success');
};

window.deleteMediaFile = async function deleteMediaFile(repoPath) {
  if (!confirm(`Xóa vĩnh viễn tệp ảnh "${repoPath}" khỏi GitHub repository?`)) return;
  try {
    const { owner, repo, branch } = state.auth;
    const encodedPath = repoPath.split('/').map(encodeURIComponent).join('/');
    const fileData = await ghGetFile(repoPath);
    await ghFetch(`/repos/${owner}/${repo}/contents/${encodedPath}`, {
      method: 'DELETE',
      body: {
        message: `Xóa ảnh: ${repoPath}`,
        sha: fileData.sha,
        branch
      }
    });
    state.mediaFiles = state.mediaFiles.filter((m) => m.path !== repoPath);
    renderMediaGrid();
    updateCountsAndSyncPill();
    loadRecentCommits();
    showToast(`Đã xóa ảnh ${repoPath} trên GitHub!`, 'success');
  } catch (err) {
    showToast(`Không thể xóa ảnh: ${err.message}`, 'error');
  }
};

function resolveAdminPreviewUrl(url) {
  if (!url) return '';
  const clean = url.trim();
  const normalizedRepoPath = clean.replace(/^\.?\//, '');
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
// THÔNG TIN CÁ NHÂN (content/profile.json)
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
    showToast('Đã ghi nhận thay đổi Thông tin Cá nhân! Bấm "Lưu & Xuất bản" để đẩy lên GitHub.', 'success');
  }
}

// ============================================================================
// NÚT "LƯU & XUẤT BẢN" (PUBLISH ENGINE — TƯƠNG THÍCH 100% FINE-GRAINED PAT)
// ============================================================================
function bindPublishEvents() {
  document.getElementById('publish-btn')?.addEventListener('click', openPublishModal);
  document.getElementById('close-publish-modal-btn')?.addEventListener('click', closePublishModal);
  document.getElementById('cancel-publish-btn')?.addEventListener('click', closePublishModal);
  document.getElementById('confirm-publish-btn')?.addEventListener('click', executePublish);
}

function openPublishModal() {
  if (state.activeTab === 'profile') {
    syncProfileFormToState(false);
  }

  const summaryEl = document.getElementById('publish-changes-summary');
  const changes = describePendingChanges();

  if (summaryEl) {
    if (state.needsBootstrap) {
      summaryEl.innerHTML = `<li class="flex items-start gap-2"><i class="fa-solid fa-rocket text-gold mt-0.5 text-[11px]"></i><span>Khởi tạo &amp; đồng bộ toàn bộ mã nguồn website + <code>content/*.json</code> lên GitHub</span></li>`;
    } else if (!changes.length) {
      summaryEl.innerHTML = `<li class="text-[#8E96A8]">Không có thay đổi mới nào chờ lưu — Bạn vẫn có thể bấm "Lưu &amp; Xuất Bản Ngay" để đồng bộ lại 3 tệp <code>content/*.json</code> lên GitHub.</li>`;
    } else {
      summaryEl.innerHTML = changes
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

/**
 * Commits map of (repoPath -> base64Content) to GitHub.
 * Tries single-commit Git Data API first; automatically falls back to Contents API PUT
 * so Fine-grained PATs with `Contents: Read and write` ALWAYS succeed (even on 0-commit repos).
 */
async function commitFilesToGitHub(filesMap, commitMsg, onProgress) {
  const { owner, repo, branch } = state.auth;

  try {
    const ref = await ghFetch(`/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
    const headSha = ref.object.sha;
    const headCommit = await ghFetch(`/repos/${owner}/${repo}/git/commits/${headSha}`);

    const treeEntries = [];
    let i = 0;
    for (const [path, b64] of filesMap.entries()) {
      i++;
      if (onProgress) onProgress(`Đang đóng gói tệp (${i}/${filesMap.size}): ${path}...`);
      const blob = await ghFetch(`/repos/${owner}/${repo}/git/blobs`, {
        method: 'POST',
        body: { content: b64, encoding: 'base64' }
      });
      treeEntries.push({ path, mode: '100644', type: 'blob', sha: blob.sha });
    }

    if (onProgress) onProgress('Đang tạo bản ghi Commit trên GitHub...');
    const newTree = await ghFetch(`/repos/${owner}/${repo}/git/trees`, {
      method: 'POST',
      body: { base_tree: headCommit.tree.sha, tree: treeEntries }
    });

    const newCommit = await ghFetch(`/repos/${owner}/${repo}/git/commits`, {
      method: 'POST',
      body: { message: commitMsg, tree: newTree.sha, parents: [headSha] }
    });

    await ghFetch(`/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
      method: 'PATCH',
      body: { sha: newCommit.sha, force: false }
    });

    return newCommit.sha;
  } catch (_) {
    // Fallback to sequential Contents API PUT (100% compatible with empty 0-commit repos & Fine-grained PATs)
    let lastSha = '';
    let i = 0;
    for (const [path, b64] of filesMap.entries()) {
      i++;
      if (onProgress) onProgress(`Đang ghi tệp (${i}/${filesMap.size}): ${path}...`);
      const res = await ghPutFileBase64(path, b64, commitMsg);
      lastSha = res?.commit?.sha || lastSha;
    }
    return lastSha;
  }
}

async function executePublish() {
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
    const filesToWrite = new Map();
    const forceAll = countPendingChanges() === 0;

    if (state.dirty.projects || forceAll) {
      filesToWrite.set(
        'content/projects.json',
        utf8ToBase64(JSON.stringify(state.projectsDoc, null, 2) + '\n')
      );
    }
    if (state.dirty.posts || forceAll) {
      filesToWrite.set(
        'content/posts.json',
        utf8ToBase64(JSON.stringify(state.postsDoc, null, 2) + '\n')
      );
    }
    if (state.dirty.profile || forceAll) {
      filesToWrite.set(
        'content/profile.json',
        utf8ToBase64(JSON.stringify(state.profileDoc, null, 2) + '\n')
      );
    }

    const commitSha = await commitFilesToGitHub(filesToWrite, commitMsg, (msg) => {
      if (progressText) progressText.textContent = msg;
    });

    const hookUrl = localStorage.getItem(STORAGE_DEPLOY_HOOK);
    if (hookUrl) {
      fetch(hookUrl, { method: 'POST' }).catch(() => {});
    }

    resetDirtyTracking();
    loadRecentCommits();
    closePublishModal();

    showToast(
      `Đã xuất bản lên GitHub thành công${
        commitSha ? ` (${commitSha.slice(0, 7)})` : ''
      }! Vercel đang tự động cập nhật website.`,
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
// ĐỒNG BỘ TOÀN BỘ MÃ NGUỒN WEBSITE LÊN KHO GITHUB MỚI
// ============================================================================
async function bootstrapEntireWebsiteToGitHub() {
  const btn = document.getElementById('bootstrap-repo-btn');
  const syncBtn = document.getElementById('manual-sync-all-btn');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<i class="fa-solid fa-circle-notch fa-spin mr-1.5"></i>Đang đẩy mã nguồn...`;
  }
  if (syncBtn) syncBtn.disabled = true;

  try {
    showToast('Đang đồng bộ toàn bộ mã nguồn website và content/*.json lên GitHub...', 'info');
    const filesToPush = new Map();

    for (const relPath of SITE_CORE_FILES) {
      const res = await fetch(`/${relPath}?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        const buf = await res.arrayBuffer();
        filesToPush.set(relPath, bytesToBase64(new Uint8Array(buf)));
      }
    }

    filesToPush.set(
      'content/projects.json',
      utf8ToBase64(JSON.stringify(state.projectsDoc, null, 2) + '\n')
    );
    filesToPush.set(
      'content/posts.json',
      utf8ToBase64(JSON.stringify(state.postsDoc, null, 2) + '\n')
    );
    filesToPush.set(
      'content/profile.json',
      utf8ToBase64(JSON.stringify(state.profileDoc, null, 2) + '\n')
    );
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

    await commitFilesToGitHub(
      filesToPush,
      'Đồng bộ toàn bộ mã nguồn Portfolio & Git-backed Static CMS (/admin)'
    );

    state.needsBootstrap = false;
    document.getElementById('bootstrap-banner')?.classList.add('hidden');
    resetDirtyTracking();
    await loadMediaLibrary();
    loadRecentCommits();

    showToast(
      `Đã đồng bộ toàn bộ website lên ${state.auth.owner}/${state.auth.repo} thành công!`,
      'success'
    );
  } catch (err) {
    showToast(`Lỗi đồng bộ lên GitHub: ${err.message}`, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `<i class="fa-solid fa-rocket mr-1.5"></i>Khởi tạo mã nguồn lên GitHub`;
    }
    if (syncBtn) syncBtn.disabled = false;
  }
}

// ============================================================================
// CẤU HÌNH BỔ TRỢ & LỊCH SỬ COMMIT
// ============================================================================
function bindSettingsEvents() {
  document.getElementById('save-deploy-hook-btn')?.addEventListener('click', () => {
    const val = document.getElementById('settings-deploy-hook')?.value.trim() || '';
    if (val) localStorage.setItem(STORAGE_DEPLOY_HOOK, val);
    else localStorage.removeItem(STORAGE_DEPLOY_HOOK);
    showToast('Đã lưu cấu hình Vercel Deploy Hook!', 'success');
  });

  document.getElementById('manual-sync-all-btn')?.addEventListener('click', async () => {
    if (!confirm('Đồng bộ toàn bộ tệp giao diện hiện tại và content/*.json lên GitHub repository?')) return;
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
      listEl.innerHTML = `<p class="text-[#7C8496]">Chưa có commit nào trên nhánh ${escapeHtml(branch)}.</p>`;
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
// UTILITIES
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
