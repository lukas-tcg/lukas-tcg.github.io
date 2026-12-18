function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store"
    }
  });
}

export async function onRequestGet({ env }) {
  try {
    const result = await env.DB.prepare(`
      SELECT
        id, order_number,
        first_name, last_name, email,
        street, house_number, address_extra,
        postal_code, city, country,
        payment_method, payment_status,
        order_status, shipping_code,
        shipping_name, shipping_carrier,
        subtotal_cents, shipping_cents,
        total_cents, tracking_number,
        customer_note, admin_note,
        is_test, created_at, updated_at,
        paid_at, shipped_at
      FROM orders
      ORDER BY id DESC
      LIMIT 100
    `).all();

    const orders = result.results || [];

    if (orders.length === 0) {
      return json({
        success: true,
        orders: []
      });
    }

    const ids = orders.map(order => order.id);
    const placeholders = ids.map(() => "?").join(",");

    const itemResult = await env.DB.prepare(`
      SELECT
        id, order_id, product_id,
        product_name, category, set_name,
        card_number, language, condition,
        quantity, unit_price_cents,
        total_cents
      FROM order_items
      WHERE order_id IN (${placeholders})
      ORDER BY id ASC
    `).bind(...ids).all();

    const grouped = new Map();

    for (const item of itemResult.results || []) {
      if (!grouped.has(item.order_id)) {
        grouped.set(item.order_id, []);
      }

      grouped.get(item.order_id).push(item);
    }

    return json({
      success: true,
      orders: orders.map(order => ({
        ...order,
        items: grouped.get(order.id) || []
      }))
    });

  } catch (error) {
    console.error("Admin orders GET failed", error);

    return json({
      error: "Bestellungen konnten nicht geladen werden."
    }, 500);
  }
}

export async function onRequestPut({ request, env }) {
  try {
    const origin = request.headers.get("Origin");

    if (origin !== new URL(request.url).origin) {
      return json({
        error: "Nicht erlaubte Anfrage."
      }, 403);
    }

    const raw = await request.text();

    if (raw.length > 20000) {
      return json({
        error: "Anfrage zu groß."
      }, 413);
    }

    let data;

    try {
      data = JSON.parse(raw);
    } catch {
      return json({
        error: "Ungültige Anfrage."
      }, 400);
    }

    if (!data || typeof data !== "object") {
      return json({
        error: "Ungültige Anfrage."
      }, 400);
    }

    const id = data.id;

    const allowedOrderStatuses = [
      "pending",
      "confirmed",
      "packing",
      "shipped",
      "completed",
      "cancelled"
    ];

    const allowedPaymentStatuses = [
      "pending",
      "paid",
      "refunded"
    ];

    if (!Number.isSafeInteger(id) || id < 1) {
      return json({
        error: "Ungültige Bestell-ID."
      }, 400);
    }

    if (!allowedOrderStatuses.includes(data.order_status)) {
      return json({
        error: "Ungültiger Bestellstatus."
      }, 400);
    }

    if (!allowedPaymentStatuses.includes(data.payment_status)) {
      return json({
        error: "Ungültiger Zahlungsstatus."
      }, 400);
    }

    if (
      typeof data.tracking_number !== "string" ||
      data.tracking_number.length > 150
    ) {
      return json({
        error: "Ungültige Sendungsnummer."
      }, 400);
    }

    if (
      typeof data.admin_note !== "string" ||
      data.admin_note.length > 5000
    ) {
      return json({
        error: "Ungültige interne Notiz."
      }, 400);
    }

    const existing = await env.DB.prepare(`
      SELECT id, is_test
      FROM orders
      WHERE id = ?
    `).bind(id).first();

    if (!existing) {
      return json({
        error: "Bestellung nicht gefunden."
      }, 404);
    }

    if (existing.is_test !== 1) {
      return json({
        error: "Aktuell dürfen nur Testbestellungen bearbeitet werden."
      }, 403);
    }

    const result = await env.DB.prepare(`
      UPDATE orders
      SET
        order_status = ?,
        payment_status = ?,
        tracking_number = ?,
        admin_note = ?,
        updated_at = CURRENT_TIMESTAMP,

        paid_at = CASE
          WHEN ? = 'paid'
          THEN COALESCE(paid_at, CURRENT_TIMESTAMP)
          ELSE paid_at
        END,

        shipped_at = CASE
          WHEN ? = 'shipped'
          THEN COALESCE(shipped_at, CURRENT_TIMESTAMP)
          ELSE shipped_at
        END

      WHERE id = ? AND is_test = 1
    `).bind(
      data.order_status,
      data.payment_status,
      data.tracking_number.trim(),
      data.admin_note.trim(),
      data.payment_status,
      data.order_status,
      id
    ).run();

    if (result.meta.changes !== 1) {
      return json({
        error: "Bestellung konnte nicht aktualisiert werden."
      }, 409);
    }

    return json({
      success: true,
      message: "Bestellung erfolgreich gespeichert."
    });

  } catch (error) {
    console.error("Admin orders PUT failed", error);

    return json({
      error: "Bestellung konnte nicht gespeichert werden."
    }, 500);
  }
}
