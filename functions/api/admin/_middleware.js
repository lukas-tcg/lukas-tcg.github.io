
export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);

  const headers = {
    "Cache-Control": "no-store"
  };

  const denied = () => Response.json(
    { error: "Nicht angemeldet" },
    { status: 401, headers }
  );

  if (!["GET", "HEAD"].includes(request.method)) {
    if (request.headers.get("Origin") !== url.origin) {
      return Response.json(
        { error: "Zugriff verweigert" },
        { status: 403, headers }
      );
    }
  }

  if (
    url.pathname === "/api/admin/login" &&
    request.method === "POST"
  ) {
    return next();
  }

  try {
    if (!env.SESSION_SECRET) {
      return denied();
    }

    const cookies = request.headers.get("Cookie") || "";

    const match = cookies.match(
      /(?:^|;\s*)admin_session=([^;]+)/
    );

    if (!match) return denied();

    const parts = match[1].split(".");

    if (parts.length !== 3) return denied();

    const [expires, nonce, signature] = parts;

    if (!/^\d+$/.test(expires)) return denied();
    if (!/^[0-9a-f]{64}$/.test(signature)) return denied();

    const now = Math.floor(Date.now() / 1000);

    if (Number(expires) <= now) return denied();
    if (Number(expires) > now + 3600) return denied();

    const encoder = new TextEncoder();

    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(env.SESSION_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );

    const signatureBytes = Uint8Array.from(
      signature.match(/.{2}/g),
      byte => parseInt(byte, 16)
    );

    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      signatureBytes,
      encoder.encode(`${expires}.${nonce}`)
    );

    if (!valid) return denied();

  } catch {
    return denied();
  }

  const original = await next();

  const response = new Response(
    original.body,
    original
  );

  response.headers.set("Cache-Control", "no-store");

  return response;
}
