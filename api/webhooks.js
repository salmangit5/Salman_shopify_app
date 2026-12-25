const crypto = require('crypto');

module.exports = async function (req, res) {
  if (req.method !== 'POST') {
    return res.status(405).send('Method Not Allowed');
  }

  const hmacHeader = req.headers['x-shopify-hmac-sha256'];
  const topic = req.headers['x-shopify-topic'];
  const shop = req.headers['x-shopify-shop-domain'];
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET;

  if (!hmacHeader || !clientSecret) {
    return res.status(401).send('Unauthorized: Missing HMAC or Secret');
  }

  try {
    // Raw body hasil karne ke liye stream read karein
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }
    const rawBody = Buffer.concat(chunks);

    // HMAC signature verify karein
    const generatedHash = crypto
      .createHmac('sha256', clientSecret)
      .update(rawBody)
      .digest('base64');

    const isValid = crypto.timingSafeEqual(
      Buffer.from(generatedHash, 'utf8'),
      Buffer.from(hmacHeader, 'utf8')
    );

    if (!isValid) {
      return res.status(401).send('Unauthorized: Invalid HMAC signature');
    }

    // Agar store app uninstall kare toh Redis se token delete karein
    if (topic === 'app/uninstalled' && shop) {
      const redisUrl = process.env.REDIS_TOK_KV_REST_API_URL;
      const redisToken = process.env.REDIS_TOK_KV_REST_API_TOKEN;
      if (redisUrl && redisToken) {
        await fetch(`${redisUrl}/del/${shop}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${redisToken}` }
        });
      }
    }

    // GDPR webhooks (customers/data_request, customers/redact, shop/redact) ke liye 200 OK
    return res.status(200).json({ received: true, topic: topic || 'unknown' });
  } catch (err) {
    return res.status(401).send('Webhook Verification Failed');
  }
};

module.exports.config = {
  api: {
    bodyParser: false
  }
};
