/**
 * ============================================================================
 * SCRIPT CHUYỂN DỮ LIỆU HIỆN CÓ VÀO SUPABASE DATABASE
 * Chạy lệnh: npm run import:supabase
 * Yêu cầu biến môi trường: SUPABASE_URL và SUPABASE_SECRET_KEY (sb_secret_...)
 * ============================================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function loadLocalEnvFile(fileName) {
  const fullPath = path.join(rootDir, fileName);
  if (!fs.existsSync(fullPath)) return;
  const content = fs.readFileSync(fullPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadLocalEnvFile('.env.local');
loadLocalEnvFile('.env');

const supabaseUrl = (
  process.env.SUPABASE_URL ||
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  ''
).trim();
const supabaseSecretKey = (
  process.env.SUPABASE_SECRET_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  ''
).trim();

if (!supabaseUrl || !supabaseSecretKey) {
  console.error(
    'Thiếu biến môi trường SUPABASE_URL hoặc SUPABASE_SECRET_KEY (sb_secret_...).\n' +
      'Bạn có thể đặt trong .env.local rồi chạy: npm run import:supabase\n' +
      'Hoặc dùng trực tiếp nút "Import Dữ Liệu Gốc Vào Supabase" ngay trong trang /admin!'
  );
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseSecretKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false
  }
});

function readJson(relPath) {
  const full = path.join(rootDir, relPath);
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

function detectVideoType(url) {
  if (!url || typeof url !== 'string' || !url.trim()) return 'none';
  const u = url.trim().toLowerCase();
  if (u.includes('youtube.com/') || u.includes('youtu.be/')) return 'youtube';
  if (u.includes('media.hoayendirector.com') || /\.(mp4|webm|mov)(\?|$)/i.test(u)) return 'r2';
  return 'external';
}

async function main() {
  console.log('Đang đọc dữ liệu hiện có từ content/profile.json, projects.json, posts.json...');
  const profileJson = readJson('content/profile.json');
  const projectsJson = readJson('content/projects.json');
  const postsJson = readJson('content/posts.json');

  // 1. Upsert site_profile
  const profilePayload = {
    id: 'main',
    site_meta: profileJson.siteMeta || {},
    hero: {
      showreelVideoUrl: '',
      showreelBgEnabled: true,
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

  const { error: profErr } = await supabase
    .from('site_profile')
    .upsert(profilePayload, { onConflict: 'id' });
  if (profErr) throw new Error(`Lỗi import site_profile: ${profErr.message}`);
  console.log('✔ Đã import bảng site_profile.');

  // 2. Upsert project_categories
  const categories = (projectsJson.categories || []).map((cat, idx) => ({
    id: cat.id,
    label: cat.label,
    full_title: cat.fullTitle || cat.label,
    sort_order: idx
  }));

  if (categories.length) {
    const { error: catErr } = await supabase
      .from('project_categories')
      .upsert(categories, { onConflict: 'id' });
    if (catErr) throw new Error(`Lỗi import project_categories: ${catErr.message}`);
    console.log(`✔ Đã import ${categories.length} danh mục vào project_categories.`);
  }

  // 3. Upsert projects
  const projects = (projectsJson.projects || []).map((p, idx) => ({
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
    video_type: detectVideoType(p.videoUrl || ''),
    summary: p.summary || '',
    description: p.description || '',
    highlights: Array.isArray(p.highlights) ? p.highlights : [],
    gallery: Array.isArray(p.gallery) ? p.gallery : [],
    sort_order: idx,
    published: p.published !== false
  }));

  if (projects.length) {
    const { error: projErr } = await supabase
      .from('projects')
      .upsert(projects, { onConflict: 'id' });
    if (projErr) throw new Error(`Lỗi import projects: ${projErr.message}`);
    console.log(`✔ Đã import ${projects.length} dự án vào projects.`);
  }

  // 4. Upsert posts
  const posts = (postsJson.posts || []).map((post, idx) => ({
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

  if (posts.length) {
    const { error: postsErr } = await supabase
      .from('posts')
      .upsert(posts, { onConflict: 'slug' });
    if (postsErr) throw new Error(`Lỗi import posts: ${postsErr.message}`);
    console.log(`✔ Đã import ${posts.length} bài viết vào posts.`);
  }

  // 4.5. Import hình ảnh đã có trong public/images/uploads/
  const uploadsDir = path.join(rootDir, 'public', 'images', 'uploads');
  if (fs.existsSync(uploadsDir)) {
    const legacyFiles = fs
      .readdirSync(uploadsDir)
      .filter((f) => /\.(jpe?g|png|webp|svg|gif|avif)$/i.test(f));

    if (legacyFiles.length) {
      const mediaPayload = legacyFiles.map((name) => {
        const stat = fs.statSync(path.join(uploadsDir, name));
        return {
          file_name: name,
          object_key: `legacy/public/images/uploads/${name}`,
          public_url: `/public/images/uploads/${name}`,
          media_type: 'image',
          mime_type: name.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg',
          size_bytes: stat.size,
          alt_text: name.replace(/\.[^.]+$/, '')
        };
      });

      const { error: mediaErr } = await supabase
        .from('media_assets')
        .upsert(mediaPayload, { onConflict: 'object_key' });
      if (!mediaErr) {
        console.log(`✔ Đã import ${mediaPayload.length} ảnh sẵn có vào media_assets.`);
      }
    }
  }

  // 5. Đồng bộ sequence tự tăng
  await supabase.rpc('sync_identity_sequences').catch(() => {});

  console.log('\n🎉 Hoàn tất! Toàn bộ dữ liệu hiện có đã được chuyển nguyên vẹn lên Supabase.');
}

main().catch((err) => {
  console.error('Lỗi Import:', err.message);
  process.exit(1);
});
