import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  verifySupabaseRequestUser,
  createR2Client,
  slugifyFileBase
} from '../lib/server-clients.js';

const ALLOWED_MIME_MAP = {
  'image/jpeg': { ext: 'jpg', mediaType: 'image' },
  'image/jpg': { ext: 'jpg', mediaType: 'image' },
  'image/png': { ext: 'png', mediaType: 'image' },
  'image/webp': { ext: 'webp', mediaType: 'image' },
  'image/gif': { ext: 'gif', mediaType: 'image' },
  'image/svg+xml': { ext: 'svg', mediaType: 'image' },
  'image/avif': { ext: 'avif', mediaType: 'image' },
  'video/mp4': { ext: 'mp4', mediaType: 'video' },
  'video/webm': { ext: 'webm', mediaType: 'video' },
  'video/quicktime': { ext: 'mov', mediaType: 'video' }
};

const EXT_FALLBACK_MIME = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime'
};

async function parseJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.trim()) {
    return JSON.parse(req.body);
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    // 1. Xác thực tài khoản quản trị đã đăng nhập Supabase Auth
    const user = await verifySupabaseRequestUser(req);

    // 2. Đọc thông tin tệp tải lên
    const body = await parseJsonBody(req);
    const rawFileName = String(body.fileName || '').trim();
    if (!rawFileName) {
      return res.status(400).json({ error: 'Thiếu tên tệp (fileName).' });
    }

    const rawExt = (rawFileName.split('.').pop() || '').toLowerCase();
    let contentType = String(body.contentType || '').trim().toLowerCase();
    if (!ALLOWED_MIME_MAP[contentType] && EXT_FALLBACK_MIME[rawExt]) {
      contentType = EXT_FALLBACK_MIME[rawExt];
    }

    const typeInfo = ALLOWED_MIME_MAP[contentType];
    if (!typeInfo) {
      return res.status(400).json({
        error: `Định dạng tệp "${contentType || rawExt}" không được hỗ trợ. Chỉ chấp nhận Ảnh (.jpg, .png, .webp, .svg, .gif, .avif) và Video (.mp4, .webm, .mov).`
      });
    }

    const fileSize = Number(body.fileSize || 0);
    // Giới hạn an toàn: 2 GB cho Video, 25 MB cho Ảnh
    const maxBytes =
      typeInfo.mediaType === 'video' ? 2 * 1024 * 1024 * 1024 : 25 * 1024 * 1024;
    if (fileSize > maxBytes) {
      return res.status(400).json({
        error:
          typeInfo.mediaType === 'video'
            ? 'Dung lượng video vượt quá giới hạn cho phép (tối đa 2GB).'
            : 'Dung lượng ảnh vượt quá giới hạn cho phép (tối đa 25MB).'
      });
    }

    // 3. Khởi tạo kết nối Cloudflare R2 và tạo Object Key chuẩn hóa
    const { s3, cfg } = createR2Client();

    const now = new Date();
    const yyyy = now.getUTCFullYear();
    const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
    const baseWithoutExt = rawFileName.replace(/\.[^.]+$/, '');
    const safeBase = slugifyFileBase(baseWithoutExt);
    const uniquePrefix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const folder = typeInfo.mediaType === 'video' ? 'videos' : 'images';
    const objectKey = `${folder}/${yyyy}/${mm}/${uniquePrefix}-${safeBase}.${typeInfo.ext}`;

    // 4. Ký Presigned PUT URL trực tiếp tới bucket hoayen-media (hiệu lực 1 giờ cho video lớn)
    const command = new PutObjectCommand({
      Bucket: cfg.r2BucketName,
      Key: objectKey,
      ContentType: contentType
    });

    const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 3600 });
    const publicUrl = `${cfg.r2PublicUrl}/${objectKey}`;

    return res.status(200).json({
      uploadUrl,
      objectKey,
      publicUrl,
      bucket: cfg.r2BucketName,
      contentType,
      mediaType: typeInfo.mediaType,
      uploadedBy: user.id
    });
  } catch (err) {
    const status = err.statusCode || 500;
    return res.status(status).json({
      error: err.message || 'Lỗi máy chủ khi cấp Presigned PUT URL cho Cloudflare R2.'
    });
  }
}
