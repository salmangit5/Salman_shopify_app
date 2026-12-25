module.exports = async function (req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { shop, sessionToken } = req.body;
  if (!shop) return res.status(400).json({ error: 'Shop URL missing hai' });

  const clientId = process.env.SHOPIFY_CLIENT_ID;
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET;
  const returnUrl = `https://${shop}/admin/apps`;

  const redisUrl = process.env.REDIS_TOK_KV_REST_API_URL;
  const redisToken = process.env.REDIS_TOK_KV_REST_API_TOKEN;

  try {
    let accessToken = '';

    if (sessionToken) {
      const tokenRes = await fetch(`https://${shop}/admin/oauth/access_token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
          subject_token: sessionToken,
          subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
          requested_token_type: 'urn:shopify:params:oauth:token-type:offline-access-token',
          expiring: 1
        })
      });
      const tokenData = await tokenRes.json();
      if (tokenData.access_token) {
        accessToken = tokenData.access_token;
        if (redisUrl && redisToken) {
          await fetch(`${redisUrl}/set/${shop}`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${redisToken}` },
            body: JSON.stringify({ access_token: tokenData.access_token, refresh_token: tokenData.refresh_token || '' })
          });
        }
      }
    }

    if (!accessToken && redisUrl && redisToken) {
      const getRes = await fetch(`${redisUrl}/get/${shop}`, {
        headers: { Authorization: `Bearer ${redisToken}` }
      });
      const getData = await getRes.json();
      if (getData.result) {
        const parsed = typeof getData.result === 'string' ? JSON.parse(getData.result) : getData.result;
        accessToken = parsed.access_token || '';
      }
    }

    if (!accessToken) {
      return res.status(401).json({ error: 'Store ka token nahi mila — pehle app install karein' });
    }

    // Pehle check karein ke kya subscription pehle se ACTIVE hai
    const checkQuery = `{
      currentAppInstallation {
        activeSubscriptions {
          id
          status
        }
      }
    }`;

    const checkRes = await fetch(`https://${shop}/admin/api/2026-01/graphql.json`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': accessToken
      },
      body: JSON.stringify({ query: checkQuery })
    });

    const checkResult = await checkRes.json();
    const activeSubs = checkResult.data?.currentAppInstallation?.activeSubscriptions || [];
    if (activeSubs.some(s => s.status === 'ACTIVE')) {
      return res.status(200).json({ alreadyActive: true, message: 'Aap ka Pro Plan pehle se Active hai!' });
    }

    // Agar active nahi hai toh naya payment approval link banayein
    const query = `
      mutation AppSubscriptionCreate($name: String!, $lineItems: [AppSubscriptionLineItemInput!]!, $returnUrl: URL!, $test: Boolean, $trialDays: Int) {
        appSubscriptionCreate(name: $name, returnUrl: $returnUrl, lineItems: $lineItems, test: $test, trialDays: $trialDays) {
          userErrors { field message }
          confirmationUrl
          appSubscription { id }
        }
      }
    `;

    const variables = {
      name: "Salman Smart Products Pro",
      returnUrl: returnUrl,
      test: true,
      trialDays: 7,
      lineItems: [{
        plan: {
          appRecurringPricingDetails: {
            price: { amount: 5.00, currencyCode: "USD" },
            interval: "EVERY_30_DAYS"
          }
        }
      }]
    };

    const gqlRes = await fetch(`https://${shop}/admin/api/2026-01/graphql.json`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': accessToken
      },
      body: JSON.stringify({ query, variables })
    });

    const result = await gqlRes.json();
    const subData = result.data?.appSubscriptionCreate;

    if (subData?.userErrors?.length > 0) {
      return res.status(400).json({ error: subData.userErrors[0].message });
    }

    if (subData?.confirmationUrl) {
      return res.status(200).json({ confirmationUrl: subData.confirmationUrl });
    }

    return res.status(400).json({ error: result.errors?.[0]?.message || 'Billing failed' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
