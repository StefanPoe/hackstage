const ALLOWED = new Set(["apify~instagram-scraper", "apify~instagram-hashtag-scraper", "clockworks~tiktok-scraper"]);
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json",
};

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (request.method !== "POST") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: CORS });
    if (!env.APIFY_API_TOKEN) return new Response(JSON.stringify({ error: "APIFY_API_TOKEN not configured" }), { status: 500, headers: CORS });

    try {
      const { actor_id, input } = await request.json();
      if (!ALLOWED.has(actor_id)) return new Response(JSON.stringify({ error: "Disallowed actor_id" }), { status: 400, headers: CORS });

      const safeInput = input && typeof input === "object" ? { ...input } : {};
      if (safeInput.resultsLimit !== undefined) safeInput.resultsLimit = Math.min(Number(safeInput.resultsLimit) || 15, 15);
      if (safeInput.resultsPerPage !== undefined) safeInput.resultsPerPage = Math.min(Number(safeInput.resultsPerPage) || 15, 15);

      const url = `https://api.apify.com/v2/acts/${actor_id}/run-sync-get-dataset-items?token=${encodeURIComponent(env.APIFY_API_TOKEN)}&timeout=40`;
      const upstream = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(safeInput),
      });
      return new Response(await upstream.text(), { status: upstream.status, headers: CORS });
    } catch {
      return new Response(JSON.stringify({ error: "Invalid request" }), { status: 400, headers: CORS });
    }
  },
};
