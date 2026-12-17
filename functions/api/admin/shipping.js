function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

export async function onRequestGet({ env }) {
  try {
    const result = await env.DB.prepare(`
      SELECT *
      FROM shipping_rates
      ORDER BY id ASC
    `).all();

    return json(result.results || []);

  } catch (error) {
    console.error(error);
    return json({
      error: "Versandtarife konnten nicht geladen werden."
    }, 500);
  }
}

export async function onRequestPut({ request, env }) {
  try {
    if (request.headers.get("Origin") !==
        new URL(request.url).origin) {
      return json({
        error: "Anfrage nicht erlaubt."
      }, 403);
    }

    let body;

    try {
      body = await request.json();
    } catch {
      return json({
        error: "Ungültige Anfrage."
      }, 400);
    }

    if (!body || !Array.isArray(body.rates) ||
        body.rates.length < 1 ||
        body.rates.length > 30) {
      return json({
        error: "Ungültige Versandtarife."
      }, 400);
    }

    const existing = await env.DB.prepare(`
      SELECT id FROM shipping_rates
    `).all();

    const validIds = new Set(
      existing.results.map(r => r.id)
    );

    const seen = new Set();
    const statements = [];

    for (const rate of body.rates) {
      if (!rate ||
          !Number.isSafeInteger(rate.id) ||
          !validIds.has(rate.id) ||
          seen.has(rate.id)) {
        return json({
          error: "Ungültige Versandart."
        }, 400);
      }

      seen.add(rate.id);

      if (!Number.isSafeInteger(rate.price_cents) ||
          rate.price_cents < 0 ||
          rate.price_cents > 100000) {
        return json({
          error: "Ungültiger Versandpreis."
        }, 400);
      }

      if (rate.max_cards !== null &&
          (!Number.isSafeInteger(rate.max_cards) ||
           rate.max_cards < 1 ||
           rate.max_cards > 100000)) {
        return json({
          error: "Ungültige Kartenanzahl."
        }, 400);
      }

      if (rate.max_value_cents !== null &&
          (!Number.isSafeInteger(rate.max_value_cents) ||
           rate.max_value_cents < 0 ||
           rate.max_value_cents > 100000000)) {
        return json({
          error: "Ungültige Warenwertgrenze."
        }, 400);
      }

      if (![0, 1].includes(rate.active)) {
        return json({
          error: "Ungültiger Versandstatus."
        }, 400);
      }

      statements.push(
        env.DB.prepare(`
          UPDATE shipping_rates
          SET price_cents = ?,
              max_cards = ?,
              max_value_cents = ?,
              active = ?
          WHERE id = ?
        `).bind(
          rate.price_cents,
          rate.max_cards,
          rate.max_value_cents,
          rate.active,
          rate.id
        )
      );
    }

    await env.DB.batch(statements);

    return json({
      success: true,
      message: "Versandeinstellungen gespeichert."
    });

  } catch (error) {
    console.error(error);

    return json({
      error: "Versandeinstellungen konnten nicht gespeichert werden."
    }, 500);
  }
}
