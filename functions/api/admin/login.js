export async function onRequestPost({ request, env }) {
  const headers = { "Cache-Control": "no-store" };

  const reply = (error, status) =>
    Response.json({ error }, { status, headers });

  try {
    if (!env.ADMIN_PASSWORD || !env.SESSION_SECRET || !env.DB) {
      return reply("Konfigurationsfehler", 500);
    }

    if (request.headers.get("Origin") !== new URL(request.url).origin) {
      return reply("Zugriff verweigert", 403);
    }

    const encoder = new TextEncoder();
    const now = Math.floor(Date.now() / 1000);
    const ip = request.headers.get("CF-Connecting-IP");

    if (!ip) return reply("Zugriff verweigert", 403);

    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(env.SESSION_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"]
    );

    const hex = buffer =>
      Array.from(new Uint8Array(buffer))
        .map(b => b.toString(16).padStart(2, "0"))
        .join("");

    const ipHash = hex(await crypto.subtle.sign(
      "HMAC", key, encoder.encode("ip:" + ip)
    ));

    await env.DB.prepare(`
      DELETE FROM admin_login_attempts
      WHERE window_start < ? AND blocked_until <= ?
    `).bind(now - 900, now).run();

    const attempt = await env.DB.prepare(`
      INSERT INTO admin_login_attempts
        (ip_hash, attempts, window_start, blocked_until)
      VALUES (?, 1, ?, 0)
      ON CONFLICT(ip_hash) DO UPDATE SET
        attempts = attempts + 1,
        blocked_until = CASE
          WHEN attempts >= 5 THEN ?
          ELSE blocked_until
        END
      WHERE blocked_until <= ? AND attempts < 6
      RETURNING attempts, blocked_until
    `).bind(ipHash, now, now + 900, now).first();

    if (!attempt || attempt.attempts > 5) {
      return reply("Zu viele Anmeldeversuche. Bitte warte 15 Minuten.", 429);
    }

    const { password } = await request.json();

    if (typeof password !== "string" || password.length > 1024) {
      return reply("Falsches Passwort", 401);
    }

    const expected = await crypto.subtle.sign(
      "HMAC", key,
      encoder.encode("password:" + env.ADMIN_PASSWORD)
    );

    const valid = await crypto.subtle.verify(
      "HMAC", key, expected,
      encoder.encode("password:" + password)
    );

    if (!valid) {
      return reply("Falsches Passwort", 401);
    }

    await env.DB.prepare(`
      DELETE FROM admin_login_attempts
      WHERE ip_hash = ?
    `).bind(ipHash).run();

    const expires = now + 3600;
    const payload = `${expires}.${crypto.randomUUID()}`;

    const signature = hex(await crypto.subtle.sign(
      "HMAC", key, encoder.encode(payload)
    ));

    const token = `${payload}.${signature}`;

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
    return reply("Login fehlgeschlagen", 500);
  }
}
