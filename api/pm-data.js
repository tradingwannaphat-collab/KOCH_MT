import { createClient } from 'redis';

let client;
async function getClient() {
  if (!client) {
    client = createClient({ url: process.env.REDIS_URL });
    client.on('error', (e) => console.error('Redis error', e));
    await client.connect();
  }
  return client;
}

export default async function handler(req, res) {
  const redis = await getClient();
  const KEY = 'pmPlanData';

  if (req.method === 'GET') {
    const data = await redis.get(KEY);
    return res.status(200).json(data ? JSON.parse(data) : null);
  }

  if (req.method === 'POST') {
    await redis.set(KEY, JSON.stringify(req.body));
    return res.status(200).json({ ok: true });
  }

  res.status(405).end();
}
