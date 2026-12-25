module.exports = async function (req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { shop, sessionToken } = req.body;
  if (!shop || !sessionToken) return res.status(400).json({ error: 'Missing data' });

  const redisUrl = process.env.REDIS_TOK_KV_REST_API_URL;
  const redisToken = process.env.REDIS_TOK_KV_REST_API_TOKEN;

  try {
    const tokenRes = await fetch(`https://${shop}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({
        client_id: process.env.SHOPIFY_CLIENT_ID,
        client_secret: process.env.SHOPIFY_CLIENT_SECRET,
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        subject_token: sessionToken,
        subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
        requested_token_type: 'urn:shopify:params:oauth:token-type:offline-access-token',
        expiring: 1
      })
    });
    const data = await tokenRes.json();

    if (data.access_token && redisUrl && redisToken) {
      await fetch(`${redisUrl}/set/${shop}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${redisToken}` },
        body: JSON.stringify({ access_token: data.access_token, refresh_token: data.refresh_token || '' })
      });
      return res.status(200).json({ success: true });
    }
    return res.status(400).json({ error: 'Exchange failed', details: data });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
