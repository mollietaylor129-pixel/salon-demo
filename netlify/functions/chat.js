/**
 * netlify/functions/chat.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Serverless proxy for the Anthropic Messages API.
 *
 * Keeps ANTHROPIC_API_KEY server-side — the browser never sees it.
 * Streams the SSE response from Anthropic straight back to the client so the
 * word-by-word typing effect works exactly as before.
 *
 * Accessible at:  /api/chat
 *   (routed via [[redirects]] in netlify.toml → /.netlify/functions/chat)
 *
 * Required env var — set in Netlify dashboard → Site configuration → Env vars:
 *   ANTHROPIC_API_KEY
 * ─────────────────────────────────────────────────────────────────────────────
 */

export default async (req) => {

  // ── CORS preflight ──────────────────────────────────────────────────────────
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors() });
  }

  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: cors() });
  }

  // ── Guard: env var must be present ──────────────────────────────────────────
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error("[chat] ANTHROPIC_API_KEY is not set");
    return jsonError("Server misconfiguration — API key not set", 500);
  }

  // ── Parse request body ──────────────────────────────────────────────────────
  let payload;
  try {
    payload = await req.json();
  } catch {
    return jsonError("Invalid JSON body", 400);
  }

  const { messages, system, model, max_tokens } = payload;

  if (!Array.isArray(messages) || messages.length === 0) {
    return jsonError("messages must be a non-empty array", 400);
  }

  // ── Proxy to Anthropic ──────────────────────────────────────────────────────
  try {
    const upstream = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type":    "application/json",
        "x-api-key":       apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model:      model      ?? "claude-haiku-4-5-20251001",
        max_tokens: max_tokens ?? 1024,
        system,
        messages,
        stream: true,
      }),
    });

    // Surface Anthropic-level errors (bad key, quota, etc.)
    if (!upstream.ok) {
      const err = await upstream.json().catch(() => ({}));
      const msg = err?.error?.message ?? `Anthropic returned HTTP ${upstream.status}`;
      console.error("[chat] Anthropic error:", msg);
      return jsonError(msg, upstream.status);
    }

    // ── Stream the SSE response straight back to the browser ──────────────────
    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type":      "text/event-stream",
        "Cache-Control":     "no-cache",
        "X-Accel-Buffering": "no",    // prevent nginx from buffering chunks
        ...cors(),
      },
    });

  } catch (err) {
    console.error("[chat] Unexpected error:", err);
    return jsonError("Internal server error", 500);
  }
};

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Returns a JSON error response — avoids Response.json() static method */
function jsonError(message, status) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "Content-Type": "application/json", ...cors() },
  });
}

/** CORS headers — allow requests from any origin (fine for a demo) */
function cors() {
  return {
    "Access-Control-Allow-Origin":  "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}
