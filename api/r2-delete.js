import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import { verifySupabaseRequestUser, createR2Client } from '../lib/server-clients.js';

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

  if (req.method !== 'POST' && req.method !== 'DELETE') {
    res.setHeader('Allow', 'POST, DELETE');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    await verifySupabaseRequestUser(req);

    const body = await parseJsonBody(req);
    const objectKey = String(body.objectKey || '').trim().replace(/^\/+/, '');

    if (!objectKey || objectKey.includes('..')) {
      return res.status(400).json({ error: 'Mã tệp objectKey không hợp lệ.' });
    }

    const { s3, cfg } = createR2Client();
    await s3.send(
      new DeleteObjectCommand({
        Bucket: cfg.r2BucketName,
        Key: objectKey
      })
    );

    return res.status(200).json({
      deleted: true,
      bucket: cfg.r2BucketName,
      objectKey
    });
  } catch (err) {
    const status = err.statusCode || 500;
    return res.status(status).json({
      error: err.message || 'Không thể xóa tệp trên Cloudflare R2.'
    });
  }
}
