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
    let refreshToken = '';

    // 1. Pehle Redis se saved access_token aur refresh_token nikalein
    if (redisUrl && redisToken) {
      const getRes = await fetch(`${redisUrl}/get/${shop}`, {
        headers: { Authorization: `Bearer ${redisToken}` }
      });
      const getData = await getRes.json();
      if (getData.result) {
        const parsed = typeof getData.result === 'string' ? JSON.parse(getData.result) : getData.result;
        accessToken = parsed.access_token || '';
        refreshToken = parsed.refresh_token || '';
      }
    }

    // 2. Agar sessionToken aaya hai toh naya token exchange karein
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
        if (tokenData.refresh_token) refreshToken = tokenData.refresh_token;
        if (redisUrl && redisToken) {
          await fetch(`${redisUrl}/set/${shop}`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${redisToken}` },
            body: JSON.stringify({ access_token: accessToken, refresh_token: refreshToken })
          });
        }
      }
    }

    // 3. Agar refreshToken maujood hai toh us se fresh access_token hasil karein (taake kabhi expire na ho)
    if (refreshToken) {
      const refreshRes = await fetch(`https://${shop}/admin/oauth/access_token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: 'refresh_token',
          refresh_token: refreshToken
        })
      });
      const refreshData = await refreshRes.json();
      if (refreshData.access_token) {
        accessToken = refreshData.access_token;
      }
    }

    if (!accessToken) {
      return res.status(401).json({ error: 'Store ka token nahi mila — pehle app install karein' });
    }

    const query = `
      mutation AppSubscriptionCreate(
        $name: String!,
        $lineItems: [AppSubscriptionLineItemInput!]!,
        $returnUrl: URL!,
        $test: Boolean,
        $trialDays: Int,
        $replacementBehavior: AppSubscriptionReplacementBehavior
      ) {
        appSubscriptionCreate(
          name: $name,
          returnUrl: $returnUrl,
          lineItems: $lineItems,
          test: $test,
          trialDays: $trialDays,
          replacementBehavior: $replacementBehavior
        ) {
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
      replacementBehavior: "STANDARD",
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

    const rawError = result.errors?.[0]?.message || JSON.stringify(result);
    return res.status(400).json({ error: rawError });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
