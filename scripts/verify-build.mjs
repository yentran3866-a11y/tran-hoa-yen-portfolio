import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const jsFilesToCheck = [
  'lib/server-clients.js',
  'api/config.js',
  'api/r2-presign.js',
  'api/r2-delete.js',
  'scripts/build.mjs',
  'scripts/import-to-supabase.mjs',
  'js/supabase-client.js',
  'js/main.js',
  'admin/admin.js'
];

console.log('1. Kiểm tra cú pháp JavaScript (node --check)...');
for (const rel of jsFilesToCheck) {
  const full = path.join(rootDir, rel);
  if (!fs.existsSync(full)) {
    throw new Error(`Thiếu tệp bắt buộc: ${rel}`);
  }
  execFileSync(process.execPath, ['--check', full], { stdio: 'inherit' });
  console.log(`   ✔ ${rel}`);
}

console.log('\n2. Kiểm tra chạy build script...');
execFileSync(process.execPath, [path.join(rootDir, 'scripts/build.mjs')], {
  stdio: 'inherit'
});
if (!fs.existsSync(path.join(rootDir, 'js/vendor/supabase.js'))) {
  throw new Error('Build không tạo ra js/vendor/supabase.js');
}
if (!fs.existsSync(path.join(rootDir, 'js/env-config.js'))) {
  throw new Error('Build không tạo ra js/env-config.js');
}

console.log('\n3. Kiểm tra đối chiếu DOM ID giữa HTML và JS...');
function verifyDomIds(htmlRel, jsRel) {
  const html = fs.readFileSync(path.join(rootDir, htmlRel), 'utf8');
  const js = fs.readFileSync(path.join(rootDir, jsRel), 'utf8');
  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const jsIds = [...js.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]);
  const missing = [...new Set(jsIds)].filter((id) => !htmlIds.has(id));
  if (missing.length) {
    throw new Error(`Các ID được gọi trong ${jsRel} nhưng thiếu trong ${htmlRel}: ${missing.join(', ')}`);
  }
  console.log(`   ✔ ${htmlRel} <-> ${jsRel} (${new Set(jsIds).size} ID khớp 100%)`);
}

verifyDomIds('index.html', 'js/main.js');
verifyDomIds('admin/index.html', 'admin/admin.js');

console.log('\n4. Kiểm tra API routes & Cloudflare R2 Presigner...');
const { default: configHandler } = await import(path.join(rootDir, 'api/config.js'));
const { default: presignHandler } = await import(path.join(rootDir, 'api/r2-presign.js'));
const { createR2Client } = await import(path.join(rootDir, 'lib/server-clients.js'));
const { PutObjectCommand } = await import('@aws-sdk/client-s3');
const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

// Test /api/config
const resCfg = createMockRes();
await configHandler({ method: 'GET', headers: {} }, resCfg);
if (resCfg.statusCode !== 200 || resCfg.body.r2BucketName !== 'hoayen-media') {
  throw new Error('Lỗi phản hồi từ /api/config');
}
console.log('   ✔ GET /api/config trả về cấu hình công khai an toàn.');

// Test /api/r2-presign blocks unauthenticated requests (401)
process.env.SUPABASE_URL = 'https://example-test.supabase.co';
process.env.SUPABASE_SECRET_KEY = 'sb_secret_test_key_only';
const resUnauth = createMockRes();
await presignHandler({ method: 'POST', headers: {}, body: { fileName: 'demo.mp4' } }, resUnauth);
if (resUnauth.statusCode !== 401) {
  throw new Error(`/api/r2-presign phải chặn truy cập chưa đăng nhập với HTTP 401 (nhận ${resUnauth.statusCode})`);
}
console.log('   ✔ POST /api/r2-presign chặn chính xác HTTP 401 khi chưa đăng nhập Supabase.');

// Test Cloudflare R2 Presigned PUT URL generation (no CRC32 checksum query param pollution)
process.env.R2_ACCOUNT_ID = '11223344556677889900aabbccddeeff';
process.env.R2_ACCESS_KEY_ID = 'test_r2_access_key';
process.env.R2_SECRET_ACCESS_KEY = 'test_r2_secret_key';
process.env.R2_BUCKET_NAME = 'hoayen-media';
process.env.R2_PUBLIC_URL = 'https://media.hoayendirector.com';

const { s3, cfg } = createR2Client();
const testKey = 'videos/2026/12/showreel-director.mp4';
const signed = await getSignedUrl(
  s3,
  new PutObjectCommand({
    Bucket: cfg.r2BucketName,
    Key: testKey,
    ContentType: 'video/mp4'
  }),
  { expiresIn: 3600 }
);
if (!signed.includes('r2.cloudflarestorage.com') || !signed.includes('hoayen-media')) {
  throw new Error(`Presigned URL không trỏ tới bucket hoayen-media trên R2: ${signed}`);
}
if (signed.includes('x-amz-checksum-crc32')) {
  throw new Error('Presigned URL chứa tham số x-amz-checksum-crc32 gây lỗi PUT trên trình duyệt!');
}
console.log('   ✔ Cloudflare R2 Presigned PUT URL chuẩn xác (bucket hoayen-media, không lỗi CRC32).');

console.log('\n5. Kiểm tra tệp supabase/schema.sql...');
const schemaSql = fs.readFileSync(path.join(rootDir, 'supabase/schema.sql'), 'utf8');
for (const table of ['site_profile', 'project_categories', 'projects', 'posts', 'media_assets']) {
  if (!schemaSql.includes(`public.${table}`)) {
    throw new Error(`supabase/schema.sql thiếu bảng ${table}`);
  }
}
if (!schemaSql.includes('enable row level security')) {
  throw new Error('supabase/schema.sql thiếu cấu hình RLS');
}
console.log('   ✔ supabase/schema.sql đầy đủ 5 bảng + Row Level Security (RLS).');

console.log('\n✅ TẤT CẢ KIỂM TRA BUILD & KIẾN TRÚC ĐỀU VƯỢT QUA 100%!');
