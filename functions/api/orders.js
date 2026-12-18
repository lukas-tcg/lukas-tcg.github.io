import { onRequestPost as calculateShipping } from "./shipping.js";

function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store"
    }
  });
}

function clean(value, max, required = true) {
  if (typeof value !== "string") {
    throw new Error("Ungültige Kundendaten.");
  }

  const text = value.trim();

  if (
    text.length > max ||
    (required && !text) ||
    /[\x00-\x1F\x7F]/.test(text)
  ) {
    throw new Error("Ungültige Kundendaten.");
  }

  return text;
}

export function onRequestGet() {
  return json({
    status: "ok",
    mode: "test",
    message: "LUKAS_TCG Bestell-API erreichbar"
  });
}

export async function onRequestPost({ request, env }) {

  if (
    request.headers.get("Origin") !==
    new URL(request.url).origin
  ) {
    return json({
      error: "Unzulässige Anfrage."
    }, 403);
  }

  if (env.TEST_ORDERS_ENABLED !== "true") {
    return json({
      error: "Bestellfunktion noch nicht freigeschaltet."
    }, 503);
  }

  let body;
  let customer;
  let requestId;
  let payment;
  let shippingCode;
  const quantities = new Map();

  try {
    const raw = await request.text();

    if (raw.length > 30000) {
      return json({
        error: "Anfrage zu groß."
      }, 413);
    }

    body = JSON.parse(raw);

    if (!body || body.is_test !== true) {
      throw new Error("Nur Testbestellungen erlaubt.");
    }

    requestId = clean(body.request_id, 36);

    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) {
      throw new Error("Ungültige Anfrage-ID.");
    }

    requestId = requestId.toLowerCase();

    const c = body.customer || {};

    customer = {
      first_name: clean(c.first_name, 80),
      last_name: clean(c.last_name, 80),
      email: clean(c.email, 254).toLowerCase(),
      street: clean(c.street, 120),
      house_number: clean(c.house_number, 20),
      address_extra: clean(c.address_extra ?? "", 120, false),
      postal_code: clean(c.postal_code, 5),
      city: clean(c.city, 100),
      country: clean(c.country, 2),
      note: clean(c.note ?? "", 500, false)
    };

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)) {
      throw new Error("Ungültige E-Mail-Adresse.");
    }

    if (!/^\d{5}$/.test(customer.postal_code)) {
      throw new Error("Ungültige Postleitzahl.");
    }

    if (customer.country !== "DE") {
      throw new Error("Versand nur innerhalb Deutschlands.");
    }

    payment = body.payment_method;

    if (!["paypal", "bank_transfer"].includes(payment)) {
      throw new Error("Ungültige Zahlungsart.");
    }

    shippingCode = clean(body.shipping_code, 50);

    if (
      !Array.isArray(body.items) ||
      body.items.length === 0 ||
      body.items.length > 100
    ) {
      throw new Error("Ungültiger Warenkorb.");
    }

    for (const item of body.items) {

      if (
        !item ||
        !Number.isSafeInteger(item.id) ||
        item.id < 1 ||
        !Number.isSafeInteger(item.quantity) ||
        item.quantity < 1 ||
        item.quantity > 10000
      ) {
        throw new Error("Ungültige Artikelmenge.");
      }

      const quantity =
        (quantities.get(item.id) || 0) +
        item.quantity;

      if (quantity > 10000) {
        throw new Error("Artikelmenge zu groß.");
      }

      quantities.set(item.id, quantity);
    }

  } catch (error) {
    return json({
      error: error.message || "Ungültige Bestelldaten."
    }, 400);
  }

  try {

    const existing = await env.DB.prepare(`
      SELECT id
      FROM orders
      WHERE request_id = ?
    `).bind(requestId).first();

    if (existing) {
      return json({
        error: "Diese Bestellanfrage wurde bereits verarbeitet."
      }, 409);
    }

    const shippingRequest = new Request(request.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        country: customer.country,
        items: [...quantities].map(([id, quantity]) => ({
          id,
          quantity
        }))
      })
    });

    const shippingResponse = await calculateShipping({
      request: shippingRequest,
      env
    });

    const shippingData = await shippingResponse.json();

    if (!shippingResponse.ok) {
      return json({
        error: shippingData.error ||
          "Versandberechnung fehlgeschlagen."
      }, shippingResponse.status);
    }

    const selected = shippingData.options.find(
      option => option.code === shippingCode
    );

    if (!selected) {
      return json({
        error: "Versandart nicht mehr verfügbar."
      }, 409);
    }

    const ids = [...quantities.keys()];
    const placeholders = ids.map(() => "?").join(",");

    const result = await env.DB.prepare(`
      SELECT id, name, category, set_name,
             card_number, language, condition,
             price_cents, stock, active
      FROM products
      WHERE id IN (${placeholders})
    `).bind(...ids).all();

    const products = result.results || [];

    if (products.length !== ids.length) {
      return json({
        error: "Artikel nicht mehr verfügbar."
      }, 409);
    }

    let subtotal = 0;
    const items = [];

    for (const p of products) {

      const quantity = quantities.get(p.id);

      if (p.active !== 1 || p.stock < quantity) {
        return json({
          error: "Nicht genügend Lagerbestand: " + p.name
        }, 409);
      }

      const total = p.price_cents * quantity;

      if (!Number.isSafeInteger(total) || total < 0) {
        return json({
          error: "Ungültiger Artikelpreis."
        }, 422);
      }

      subtotal += total;

      items.push({
        ...p,
        quantity,
        total
      });
    }

    if (
      !Number.isSafeInteger(subtotal) ||
      subtotal !== shippingData.subtotal_cents
    ) {
      return json({
        error: "Preise haben sich geändert. Bitte Warenkorb aktualisieren."
      }, 409);
    }

    // Shop-Regeln serverseitig anhand des echten Warenwerts prüfen.
    const settings = await env.DB.prepare(`
      SELECT vacation_mode, minimum_order_cents,
             free_shipping_active, free_shipping_min_cents,
              reservation_minutes
      FROM shop_settings WHERE id = 1
    `).first();

    if (!settings || ![0, 1].includes(settings.vacation_mode) ||
        !Number.isSafeInteger(settings.minimum_order_cents) ||
        settings.minimum_order_cents < 0 ||
        ![0, 1].includes(settings.free_shipping_active) ||
        !Number.isSafeInteger(settings.free_shipping_min_cents) ||
        settings.free_shipping_min_cents <= 0 ||
        !Number.isSafeInteger(settings.reservation_minutes) ||
        settings.reservation_minutes < 15 ||
        settings.reservation_minutes > 1440) {
      return json({ error: "Shop-Einstellungen nicht verfügbar." }, 503);
    }

    if (settings.vacation_mode === 1) {
      return json({ error: "Der Shop befindet sich in einer Bestellpause." }, 409);
    }

    if (subtotal < settings.minimum_order_cents) {
      const minimum = (settings.minimum_order_cents / 100)
        .toLocaleString("de-DE", { style: "currency", currency: "EUR" });
      return json({ error: "Mindestbestellwert: " + minimum }, 422);
    }

    if (shippingData.free_shipping_active !== (settings.free_shipping_active === 1) ||
        shippingData.free_shipping_min_cents !== settings.free_shipping_min_cents) {
      return json({ error: "Versandeinstellungen haben sich geändert. Bitte Warenkorb aktualisieren." }, 409);
    }

    const total = subtotal + selected.price_cents;

    if (!Number.isSafeInteger(total) || total < 0) {
      return json({
        error: "Ungültiger Gesamtbetrag."
      }, 422);
    }

    if (body.expected_total_cents !== total) {
      return json({
        error: "Gesamtbetrag hat sich geändert. Bitte erneut prüfen."
      }, 409);
    }

    const orderNumber =
      "LTCG-TEST-" + crypto.randomUUID().toUpperCase();

    const statements = [];

    statements.push(
      env.DB.prepare(`
        INSERT INTO orders (
          order_number,
          request_id,
          first_name,
          last_name,
          email,
          street,
          house_number,
          address_extra,
          postal_code,
          city,
          country,
          payment_method,
          shipping_code,
          shipping_name,
          shipping_carrier,
          subtotal_cents,
          shipping_cents,
          total_cents,
          customer_note,
          is_test,
          stock_reserved,
          reservation_expires_at
        ) VALUES (
          CASE WHEN EXISTS (
            SELECT 1 FROM shop_settings WHERE id = 1
              AND vacation_mode = 0
              AND minimum_order_cents <= ?
              AND free_shipping_active = ?
              AND free_shipping_min_cents = ?
              AND reservation_minutes = ?
          ) THEN ? ELSE NULL END,
          ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1,
          datetime('now', '+' || ? || ' minutes')
        )
      `).bind(
        subtotal,
        settings.free_shipping_active,
        settings.free_shipping_min_cents,
        settings.reservation_minutes,
        orderNumber,
        requestId,
        customer.first_name,
        customer.last_name,
        customer.email,
        customer.street,
        customer.house_number,
        customer.address_extra,
        customer.postal_code,
        customer.city,
        customer.country,
        payment,
        selected.code,
        selected.name,
        selected.carrier,
        subtotal,
        selected.price_cents,
        total,
        customer.note,
        settings.reservation_minutes
      )
    );

    for (const p of items) {

      // Lagerbestand innerhalb derselben
      // Datenbanktransaktion reservieren.
      // Bei einem Konflikt bricht der Trigger
      // die gesamte Transaktion ab.

      statements.push(
        env.DB.prepare(`
          UPDATE products
          SET stock = CASE
            WHEN active = 1
              AND price_cents = ?
              AND stock >= ?
            THEN stock - ?
            ELSE -1
          END
          WHERE id = ?
        `).bind(
          p.price_cents,
          p.quantity,
          p.quantity,
          p.id
        )
      );

      // Falls ein Produkt inzwischen gelöscht wurde,
      // erzwingt die NOT-NULL-Regel einen Abbruch.

      statements.push(
        env.DB.prepare(`
          INSERT INTO order_items (
            order_id,
            product_id,
            product_name,
            category,
            set_name,
            card_number,
            language,
            condition,
            quantity,
            unit_price_cents,
            total_cents
          ) VALUES (
            (SELECT id FROM orders WHERE order_number = ?),
            (SELECT id FROM products WHERE id = ?),
            ?, ?, ?, ?, ?, ?, ?, ?, ?
          )
        `).bind(
          orderNumber,
          p.id,
          p.name,
          p.category,
          p.set_name ?? "",
          p.card_number ?? "",
          p.language ?? "",
          p.condition ?? "",
          p.quantity,
          p.price_cents,
          p.total
        )
      );
    }

    // Bestellung, Positionen und Lagerbestand
    // gemeinsam speichern.
    // Bei einem SQL-Fehler wird alles zurückgerollt.

    // Bestellbestätigung als dauerhaften Versandauftrag speichern.
    // Der Versand erfolgt separat und ausschließlich im Testbetrieb.
    statements.push(env.DB.prepare(`
      INSERT INTO email_jobs (event_key, order_id, email_type, status)
      VALUES (?, (SELECT id FROM orders WHERE order_number = ?),
              'order_confirmation', 'pending')
    `).bind('order_confirmation:' + orderNumber, orderNumber));

    await env.DB.batch(statements);

    return json({
      success: true,
      is_test: true,
      order_number: orderNumber,
      subtotal_cents: subtotal,
      shipping_cents: selected.price_cents,
      total_cents: total,
      message: "Testbestellung erfolgreich gespeichert."
    }, 201);

  } catch (error) {

    console.error("Order creation failed", error);

    const message = String(error.message);

    if (message.includes("NOT NULL constraint failed: orders.order_number")) {
      return json({ error: "Shop-Einstellungen haben sich geändert. Bitte Warenkorb aktualisieren." }, 409);
    }

    if (message.includes("UNIQUE constraint")) {
      return json({
        error: "Bestellanfrage wurde bereits verarbeitet."
      }, 409);
    }

    if (
      message.includes("INSUFFICIENT_STOCK") ||
      message.includes("CHECK constraint") ||
      message.includes("NOT NULL constraint")
    ) {
      return json({
        error: "Artikelbestand oder Preis hat sich geändert. Bitte Warenkorb aktualisieren."
      }, 409);
    }

    return json({
      error: "Bestellung konnte nicht gespeichert werden."
    }, 500);
  }
}
