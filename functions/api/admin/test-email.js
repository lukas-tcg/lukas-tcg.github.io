function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store"
    }
  });
}

export async function onRequestGet() {
  return json({
    status: "ok",
    message: "LUKAS_TCG E-Mail-API erreichbar"
  });
}

export async function onRequestPost({ request, env }) {
  try {
    const origin = request.headers.get("Origin");

    if (origin !== new URL(request.url).origin) {
      return json({
        error: "Nicht erlaubte Anfrage."
      }, 403);
    }

    if (env.TEST_ORDERS_ENABLED !== "true") {
      return json({
        error: "Testbetrieb ist deaktiviert."
      }, 403);
    }

    if (!env.BREVO_API_KEY || !env.BREVO_SENDER_EMAIL) {
      return json({
        error: "E-Mail-Einstellungen fehlen."
      }, 503);
    }

    // Serverseitige Versandbegrenzung
    const now = Math.floor(Date.now() / 1000);

    const limit = await env.DB.prepare(`
      INSERT INTO email_rate_limits (
        action,
        last_attempt_at
      )
      VALUES ('test_email', ?)

      ON CONFLICT(action) DO UPDATE SET
        last_attempt_at = excluded.last_attempt_at

      WHERE email_rate_limits.last_attempt_at
        <= excluded.last_attempt_at - 60

      RETURNING action
    `).bind(now).all();

    if (limit.results.length !== 1) {
      return json({
        error: "Bitte warte 60 Sekunden zwischen den Test-E-Mails."
      }, 429);
    }

    const response = await fetch(
      "https://api.brevo.com/v3/smtp/email",
      {
        method: "POST",
        headers: {
          "api-key": env.BREVO_API_KEY,
          "Content-Type": "application/json",
          "Accept": "application/json"
        },
        body: JSON.stringify({
          sender: {
            name: "LUKAS_TCG",
            email: env.BREVO_SENDER_EMAIL
          },

          to: [
            {
              email: env.BREVO_SENDER_EMAIL
            }
          ],

          subject: "LUKAS_TCG | E-Mail-System Test",

          htmlContent: `
            <div style="background:#090909;
                        padding:30px;
                        font-family:Arial,sans-serif;
                        color:#ffffff;">

              <div style="max-width:550px;
                          margin:auto;
                          background:#151515;
                          border:1px solid #d4af37;
                          border-radius:12px;
                          padding:30px;">

                <h1 style="color:#d4af37;">
                  LUKAS_TCG
                </h1>

                <h2 style="color:#ffffff;">
                  E-Mail-Test erfolgreich!
                </h2>

                <p>Hallo Lukas,</p>

                <p>
                  diese Test-E-Mail wurde automatisch
                  über dein neues Shop-System versendet.
                </p>

                <p>
                  Dein E-Mail-System ist mit Brevo
                  verbunden.
                </p>

                <hr style="border:0;
                           border-top:1px solid #393023;">

                <p style="color:#d4af37;">
                  LUKAS_TCG
                </p>

                <p style="color:#aaaaaa;font-size:12px;">
                  Dies ist eine technische Testnachricht.
                  Es wurde keine echte Bestellung
                  ausgelöst.
                </p>

              </div>
            </div>
          `,

          textContent:
            "Hallo Lukas! Dein LUKAS_TCG E-Mail-System " +
            "ist mit Brevo verbunden. Dies ist eine " +
            "technische Testnachricht."
        })
      }
    );

    if (!response.ok) {
      console.error(
        "Brevo Test fehlgeschlagen:",
        response.status
      );

      return json({
        error: "Brevo hat den Versand abgelehnt.",
        provider_status: response.status
      }, 502);
    }

    return json({
      success: true,
      message: "Test-E-Mail wurde von Brevo angenommen."
    });

  } catch (error) {
    console.error("E-Mail-Test fehlgeschlagen.");

    return json({
      error: "Test-E-Mail konnte nicht versendet werden."
    }, 500);
  }
}
