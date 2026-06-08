/**
 * netlify/functions/chat.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Serverless proxy for the Anthropic Messages API.
 *
 * Keeps ANTHROPIC_API_KEY server-side — the browser never sees it.
 * Streams the SSE response from Anthropic straight back to the client so the
 * word-by-word typing effect works exactly as before.
 *
 * Required environment variable (set in Netlify dashboard):
 *   ANTHROPIC_API_KEY
 *
 * Exposed at: /api/chat  (configured via `config.path` below)
 * ─────────────────────────────────────────────────────────────────────────────
 */

export default async (req) => {
  // ── CORS preflight ────────────────────────────────────────────────────────
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors() });
  }

  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  // ── Validate server config ────────────────────────────────────────────────
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error("ANTHROPIC_API_KEY environment variable is not set");
    return Response.json(
      { error: "Server misconfiguration — API key missing" },
      { status: 500, headers: cors() }
    );
  }

  // ── Parse request body ────────────────────────────────────────────────────
  let payload;
  try {
    payload = await req.json();
  } catch {
    return Response.json(
      { error: "Invalid JSON body" },
      { status: 400, headers: cors() }
    );
  }

  const { messages, system, model, max_tokens } = payload;

  if (!Array.isArray(messages) || messages.length === 0) {
    return Response.json(
      { error: "messages must be a non-empty array" },
      { status: 400, headers: cors() }
    );
  }

  // ── Forward to Anthropic ──────────────────────────────────────────────────
  try {
    const upstream = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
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

    // Surface Anthropic errors cleanly
    if (!upstream.ok) {
      const err = await upstream.json().catch(() => ({}));
      return Response.json(
        { error: err?.error?.message ?? `Anthropic returned ${upstream.status}` },
        { status: upstream.status, headers: cors() }
      );
    }

    // ── Pipe the SSE stream straight back to the browser ──────────────────
    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type":    "text/event-stream",
        "Cache-Control":   "no-cache",
        "X-Accel-Buffering": "no",   // disable nginx proxy buffering
        ...cors(),
      },
    });

  } catch (err) {
    console.error("Proxy error:", err);
    return Response.json(
      { error: "Internal server error" },
      { status: 500, headers: cors() }
    );
  }
};

/** Reusable CORS headers */
function cors() {
  return {
    "Access-Control-Allow-Origin":  "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}

/**
 * Mount this function at /api/chat instead of the default
 * /.netlify/functions/chat path.
 */
export const config = {
  path: "/api/chat",
};
