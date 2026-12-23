import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

// 1. Copy @supabase/supabase-js browser bundle (v2.121.0+) from node_modules to js/vendor/supabase.js
const srcUmd = path.join(
  rootDir,
  'node_modules',
  '@supabase',
  'supabase-js',
  'dist',
  'umd',
  'supabase.js'
);
const vendorDir = path.join(rootDir, 'js', 'vendor');
const destUmd = path.join(vendorDir, 'supabase.js');

if (!fs.existsSync(srcUmd)) {
  throw new Error(`Không tìm thấy bundle @supabase/supabase-js tại: ${srcUmd}`);
}

fs.mkdirSync(vendorDir, { recursive: true });
fs.copyFileSync(srcUmd, destUmd);

// 2. Generate js/env-config.js with ONLY public client-safe variables
const supabaseUrl = (
  process.env.SUPABASE_URL ||
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  ''
).trim();

const supabasePublishableKey = (
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  ''
).trim();

if (supabasePublishableKey.startsWith('sb_secret_')) {
  throw new Error(
    'Bảo mật: SUPABASE_PUBLISHABLE_KEY không được chứa khóa bí mật sb_secret_... Hãy dùng khóa sb_publishable_...'
  );
}

const r2PublicUrl = (
  process.env.R2_PUBLIC_URL || 'https://media.hoayendirector.com'
)
  .trim()
  .replace(/\/+$/, '');

const r2BucketName = (process.env.R2_BUCKET_NAME || 'hoayen-media').trim();

const envConfigJs = `// Generated at build time by scripts/build.mjs (Public config only)
window.__PORTFOLIO_CONFIG__ = ${JSON.stringify(
  {
    supabaseUrl,
    supabasePublishableKey,
    r2PublicUrl,
    r2BucketName
  },
  null,
  2
)};
`;

fs.writeFileSync(path.join(rootDir, 'js', 'env-config.js'), envConfigJs, 'utf8');

// 2.5. Refresh public/images/uploads/index.json manifest so legacy uploaded images can be imported to media_assets
const uploadsDir = path.join(rootDir, 'public', 'images', 'uploads');
if (fs.existsSync(uploadsDir)) {
  const entries = fs
    .readdirSync(uploadsDir)
    .filter((f) => /\.(jpe?g|png|webp|svg|gif|avif)$/i.test(f))
    .sort()
    .map((name) => {
      const stat = fs.statSync(path.join(uploadsDir, name));
      return {
        name,
        publicUrl: `/public/images/uploads/${name}`,
        size: stat.size
      };
    });

  fs.writeFileSync(
    path.join(uploadsDir, 'index.json'),
    JSON.stringify(
      {
        directory: 'public/images/uploads',
        updatedAt: new Date().toISOString(),
        files: entries
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
}

// 3. Assemble clean static output directory ./dist (isolating static assets from /api serverless code)
fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

const staticEntries = [
  'index.html',
  'robots.txt',
  'assets',
  'css',
  'js',
  'admin',
  'content',
  'public'
];

for (const entry of staticEntries) {
  const srcPath = path.join(rootDir, entry);
  if (fs.existsSync(srcPath)) {
    fs.cpSync(srcPath, path.join(distDir, entry), { recursive: true });
  }
}

console.log('[build] Copied @supabase/supabase-js browser bundle -> js/vendor/supabase.js');
console.log(
  `[build] Generated js/env-config.js & assembled clean static output -> dist/ (SUPABASE_URL: ${
    supabaseUrl ? 'configured' : 'runtime /api/config fallback'
  })`
);
