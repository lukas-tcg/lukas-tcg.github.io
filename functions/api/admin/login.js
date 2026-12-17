export async function onRequestPost({ request, env }) {
  const headers = { "Cache-Control": "no-store" };

  try {
    if (!env.ADMIN_PASSWORD || !env.SESSION_SECRET) {
      return Response.json(
        { error: "Konfigurationsfehler" },
        { status: 500, headers }
      );
    }

    if (request.headers.get("Origin") !== new URL(request.url).origin) {
      return Response.json(
        { error: "Zugriff verweigert" },
        { status: 403, headers }
      );
    }

    const { password } = await request.json();

    if (typeof password !== "string" ||
        password !== env.ADMIN_PASSWORD) {
      return Response.json(
        { error: "Falsches Passwort" },
        { status: 401, headers }
      );
    }

    const encoder = new TextEncoder();
    const expires = Math.floor(Date.now() / 1000) + 3600;
    const payload = `${expires}.${crypto.randomUUID()}`;

    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(env.SESSION_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );

    const signature = await crypto.subtle.sign(
      "HMAC", key, encoder.encode(payload)
    );

    const token = payload + "." +
      Array.from(new Uint8Array(signature))
        .map(b => b.toString(16).padStart(2, "0"))
        .join("");

    return Response.json(
      { success: true },
      {
        headers: {
          ...headers,
          "Set-Cookie":
            `admin_session=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=3600`
        }
      }
    );
  } catch {
    return Response.json(
      { error: "Login fehlgeschlagen" },
      { status: 400, headers }
    );
  }
}
