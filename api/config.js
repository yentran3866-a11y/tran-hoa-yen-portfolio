import { getEnvConfig } from '../lib/server-clients.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const cfg = getEnvConfig();
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  return res.status(200).json({
    supabaseUrl: cfg.supabaseUrl,
    supabasePublishableKey: cfg.supabasePublishableKey,
    r2PublicUrl: cfg.r2PublicUrl,
    r2BucketName: cfg.r2BucketName,
    r2Configured: cfg.r2Configured
  });
}
