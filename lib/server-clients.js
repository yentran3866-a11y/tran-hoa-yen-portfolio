import { createClient } from '@supabase/supabase-js';
import { S3Client } from '@aws-sdk/client-s3';

export function getEnvConfig() {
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

  const supabaseSecretKey = (
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();

  const r2AccountId = (process.env.R2_ACCOUNT_ID || '').trim();
  const r2AccessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const r2SecretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const r2BucketName = (process.env.R2_BUCKET_NAME || 'hoayen-media').trim();
  const r2PublicUrl = (
    process.env.R2_PUBLIC_URL || 'https://media.hoayendirector.com'
  )
    .trim()
    .replace(/\/+$/, '');

  const r2Endpoint = (
    process.env.R2_ENDPOINT ||
    (r2AccountId ? `https://${r2AccountId}.r2.cloudflarestorage.com` : '')
  )
    .trim()
    .replace(/\/+$/, '');

  return {
    supabaseUrl,
    supabasePublishableKey,
    supabaseSecretKey,
    r2AccountId,
    r2AccessKeyId,
    r2SecretAccessKey,
    r2BucketName,
    r2PublicUrl,
    r2Endpoint,
    r2Configured: Boolean(r2Endpoint && r2AccessKeyId && r2SecretAccessKey && r2BucketName)
  };
}

export async function verifySupabaseRequestUser(req) {
  const cfg = getEnvConfig();
  const supabaseKey = cfg.supabaseSecretKey || cfg.supabasePublishableKey;

  if (!cfg.supabaseUrl || !supabaseKey) {
    const err = new Error(
      'Chưa cấu hình biến môi trường SUPABASE_URL và SUPABASE_SECRET_KEY (hoặc SUPABASE_PUBLISHABLE_KEY) trên Vercel.'
    );
    err.statusCode = 500;
    throw err;
  }

  const authHeader = req.headers?.authorization || req.headers?.Authorization || '';
  const match = String(authHeader).match(/^Bearer\s+(.+)$/i);
  const accessToken = match?.[1]?.trim();

  if (!accessToken) {
    const err = new Error('Thiếu mã xác thực phiên đăng nhập (Bearer Token). Vui lòng đăng nhập /admin.');
    err.statusCode = 401;
    throw err;
  }

  const supabase = createClient(cfg.supabaseUrl, supabaseKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false
    }
  });

  const { data, error } = await supabase.auth.getUser(accessToken);
  if (error || !data?.user) {
    const err = new Error(
      'Phiên đăng nhập Supabase không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.'
    );
    err.statusCode = 401;
    throw err;
  }

  return data.user;
}

export function createR2Client() {
  const cfg = getEnvConfig();
  if (!cfg.r2Configured) {
    const err = new Error(
      'Chưa cấu hình đầy đủ biến môi trường Cloudflare R2 (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY).'
    );
    err.statusCode = 500;
    throw err;
  }

  const s3 = new S3Client({
    region: 'auto',
    endpoint: cfg.r2Endpoint,
    credentials: {
      accessKeyId: cfg.r2AccessKeyId,
      secretAccessKey: cfg.r2SecretAccessKey
    },
    // Tắt CRC32 mặc định của AWS SDK v3 để tương thích 100% với Presigned PUT URL trên Cloudflare R2
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED'
  });

  return { s3, cfg };
}

export function slugifyFileBase(name) {
  if (!name) return 'media';
  return String(name)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72) || 'media';
}
