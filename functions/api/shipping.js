function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

export function onRequestGet() {
  return json({
    status: "ok",
    message: "LUKAS_TCG Versand-API erreichbar"
  });
}

export async function onRequestPost({ request, env }) {
  try {
    const raw = await request.text();

    if (raw.length > 20000) {
      return json({ error: "Anfrage zu groß." }, 413);
    }

    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return json({ error: "Ungültige Anfrage." }, 400);
    }

    if (!body || body.country !== "DE") {
      return json({
        error: "Versand nur innerhalb Deutschlands."
      }, 400);
    }

    if (!Array.isArray(body.items) ||
        body.items.length === 0 ||
        body.items.length > 100) {
      return json({ error: "Ungültiger Warenkorb." }, 400);
    }

    const quantities = new Map();

    for (const item of body.items) {
      if (!item ||
          !Number.isSafeInteger(item.id) ||
          item.id <= 0 ||
          !Number.isSafeInteger(item.quantity) ||
          item.quantity < 1 ||
          item.quantity > 1000) {
        return json({
          error: "Ungültige Artikelmenge."
        }, 400);
      }

      const quantity =
        (quantities.get(item.id) || 0) + item.quantity;

      if (quantity > 1000) {
        return json({
          error: "Artikelmenge zu groß."
        }, 400);
      }

      quantities.set(item.id, quantity);
    }

    let subtotal = 0;
    let cards = 0;
    let sealed = 0;
    let weight = 0;
    let length = 0;
    let width = 0;
    let height = 0;

    const ids = [...quantities.keys()];
    const placeholders = ids.map(() => "?").join(",");

    const result = await env.DB.prepare(`
      SELECT p.id, p.name, p.category,
             p.price_cents, p.stock, p.active,
             s.weight_grams, s.length_mm,
             s.width_mm, s.height_mm
      FROM products p
      LEFT JOIN product_shipping s
        ON s.product_id = p.id
      WHERE p.id IN (${placeholders})
    `).bind(...ids).all();

    const products = result.results || [];

    if (products.length !== ids.length) {
      return json({
        error: "Ein Artikel ist nicht mehr verfügbar."
      }, 409);
    }

    for (const p of products) {
      const quantity = quantities.get(p.id);

      if (p.active !== 1 || p.stock < quantity) {
        return json({
          error: "Nicht genügend Lagerbestand: " + p.name
        }, 409);
      }

      subtotal += p.price_cents * quantity;

      if (p.category === "Einzelkarten") {
        cards += quantity;

      } else if (p.category === "Sealed") {
        sealed += quantity;

        if (![p.weight_grams, p.length_mm,
              p.width_mm, p.height_mm].every(
                v => Number.isSafeInteger(v) && v > 0
              )) {
          return json({
            error: "Versanddaten fehlen: " + p.name
          }, 422);
        }

        weight += p.weight_grams * quantity;
        length = Math.max(length, p.length_mm);
        width = Math.max(width, p.width_mm);
        height += p.height_mm * quantity;

      } else {
        return json({
          error: "Unbekannte Produktkategorie."
        }, 422);
      }
    }

    if (!Number.isSafeInteger(subtotal) || subtotal < 0) {
      return json({
        error: "Ungültiger Warenwert."
      }, 422);
    }

    // Shop-Einstellungen aus der Datenbank laden
    const settings = await env.DB.prepare(`
      SELECT
        free_shipping_active,
        free_shipping_min_cents
      FROM shop_settings
      WHERE id = 1
    `).first();

    if (!settings ||
        ![0, 1].includes(settings.free_shipping_active) ||
        !Number.isSafeInteger(settings.free_shipping_min_cents) ||
        settings.free_shipping_min_cents <= 0) {
      return json({
        error: "Versandeinstellungen nicht verfügbar."
      }, 503);
    }

    // Kostenloser Versand anhand des echten Warenwerts
    const freeShipping =
      settings.free_shipping_active === 1 &&
      subtotal >= settings.free_shipping_min_cents;

    // Vorläufige Verpackungswerte für Einzelkarten
    weight += cards * 4 + 30;

    if (cards > 0) {
      length = Math.max(length, 110);
      width = Math.max(width, 80);
      height += cards * 2;
    }

    const ratesResult = await env.DB.prepare(`
      SELECT *
      FROM shipping_rates
      WHERE active = 1
      ORDER BY price_cents ASC
    `).all();

    const rates = ratesResult.results || [];

    const eligible = rates.filter(rate => {
      if (rate.max_cards !== null &&
          cards > rate.max_cards) {
        return false;
      }

      if (rate.max_value_cents !== null &&
          subtotal > rate.max_value_cents) {
        return false;
      }

      return true;
    });

    let options = [];

    // Briefversand bei reinen Einzelkartenbestellungen
    if (sealed === 0 && cards <= 40) {
      const letters = eligible.filter(rate => {
        if (rate.parcel !== 0) return false;

        if (rate.code.startsWith("large_")) {
          return weight <= 500 && height + 5 <= 20;
        }

        if (rate.code.startsWith("maxi_")) {
          return weight <= 1000 && height + 5 <= 50;
        }

        return false;
      });

      const standard = letters.find(
        r => r.tracked === 0
      );

      const tracked = letters.find(
        r => r.tracked === 1
      );

      if (standard) options.push(standard);
      if (tracked) options.push(tracked);
    }

    // Paketversand bei größeren Bestellungen
    // oder Sealed-Produkten
    if (options.length === 0) {
      const dimensions = [
        length + 40,
        width + 40,
        height + 40
      ].sort((a, b) => b - a);

      const size = dimensions[0] + dimensions[2];

      const limits = {
        hermes_s: 500,
        hermes_m: 800,
        hermes_l: 1200
      };

      const parcel = eligible
        .filter(r =>
          r.parcel === 1 &&
          limits[r.code] !== undefined &&
          size <= limits[r.code] &&
          weight + 500 <= 25000
        )
        .sort((a, b) =>
          limits[a.code] - limits[b.code]
        )[0];

      if (parcel) options.push(parcel);
    }

    if (options.length === 0) {
      return json({
        error: "Für diesen Warenkorb ist eine individuelle Versandberechnung erforderlich."
      }, 422);
    }

    return json({
      country: "DE",
      subtotal_cents: subtotal,
      card_count: cards,
      sealed_count: sealed,

      free_shipping: freeShipping,

      free_shipping_active:
        settings.free_shipping_active === 1,

      free_shipping_min_cents:
        settings.free_shipping_min_cents,

      free_shipping_remaining_cents:
        settings.free_shipping_active === 1
          ? Math.max(
              0,
              settings.free_shipping_min_cents - subtotal
            )
          : null,

      options: options.map(rate => {
        const price = freeShipping
          ? 0
          : rate.price_cents;

        return {
          code: rate.code,
          name: rate.name,
          carrier: rate.carrier,
          tracked: rate.tracked === 1,
          original_price_cents: rate.price_cents,
          price_cents: price,
          total_cents: subtotal + price
        };
      })
    });

  } catch (error) {
    console.error("Shipping calculation failed", error);

    return json({
      error: "Versandkosten konnten nicht berechnet werden."
    }, 500);
  }
}
