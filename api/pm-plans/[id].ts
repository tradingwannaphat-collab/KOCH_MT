import { getRedis } from '../_redis';

export default async function handler(req: any, res: any) {
  try {
    if (req.method !== 'PUT') {
      return res.status(405).json({ success: false, error: 'Method not allowed' });
    }
    const id = String(req.query.id);
    const plan = req.body;
    if (!plan || !plan.year || plan.id !== id) {
      return res.status(400).json({ success: false, error: 'invalid plan' });
    }
    const redis = await getRedis();
    await redis.hSet(`koch:pm_plans:${plan.year}`, id, JSON.stringify(plan));
    return res.status(200).json({ success: true, plan });
  } catch (e: any) {
    console.error(e);
    return res.status(500).json({ success: false, error: e.message });
  }
}
