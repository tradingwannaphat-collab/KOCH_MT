import { getRedis } from '../_redis';

export default async function handler(req: any, res: any) {
  try {
    if (req.method !== 'GET') {
      return res.status(405).json({ success: false, error: 'Method not allowed' });
    }
    const year = parseInt(String(req.query.year), 10);
    if (!year) {
      return res.status(400).json({ success: false, error: 'year is required' });
    }
    const redis = await getRedis();
    const all = await redis.hGetAll(`koch:pm_plans:${year}`);
    const pmPlans = Object.values(all).map((v) => JSON.parse(v as string));
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ success: true, pmPlans });
  } catch (e: any) {
    console.error(e);
    return res.status(500).json({ success: false, error: e.message });
  }
}
