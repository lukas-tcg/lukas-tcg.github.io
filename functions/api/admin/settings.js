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
    const settings = await env.DB.prepare(`
      SELECT *
      FROM shop_settings
      WHERE id = 1
    `).first();

    if (!settings) {
      return json({
        error: "Shop-Einstellungen nicht gefunden."
      }, 404);
    }

    return json({
      success: true,
      settings
    });

  } catch (error) {
    console.error("Settings GET failed", error);

    return json({
      error: "Einstellungen konnten nicht geladen werden."
    }, 500);
  }
}

export async function onRequestPut({ request, env }) {
  try {

    const origin = request.headers.get("Origin");

    if (origin !== new URL(request.url).origin) {
      return json({
        error: "Anfrage nicht erlaubt."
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

    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return json({
        error: "Ungültige Einstellungen."
      }, 400);
    }

    const validMoney = (value, min = 0) =>
      Number.isSafeInteger(value) &&
      value >= min &&
      value <= 100000000;

    const validSwitch = value =>
      value === 0 || value === 1;

    const validText = (value, max) =>
      typeof value === "string" &&
      value.length <= max;

    const validReservation = value =>
      Number.isSafeInteger(value) &&
      value >= 15 &&
      value <= 1440;

    if (
      !validMoney(data.minimum_order_cents) ||
      !validSwitch(data.vacation_mode) ||
      !validText(data.vacation_message, 1000) ||
      !validSwitch(data.banner_active) ||
      !validText(data.banner_text, 1000) ||
      !validSwitch(data.free_shipping_active) ||
      !validMoney(data.free_shipping_min_cents, 1) ||
      !validText(data.processing_time, 100) ||
      !validText(data.contact_email, 254)
    ) {
      return json({
        error: "Bitte überprüfe deine Eingaben."
      }, 400);
    }

    // Kompatibilität mit der bisherigen Admin-Oberfläche.
    // Fehlt die Reservierungsdauer, bleibt sie unverändert.

    const hasReservation =
      Object.prototype.hasOwnProperty.call(
        data,
        "reservation_minutes"
      );

    if (
      hasReservation &&
      !validReservation(data.reservation_minutes)
    ) {
      return json({
        error: "Die Reservierungsdauer muss zwischen 15 und 1440 Minuten liegen."
      }, 400);
    }

    const email = data.contact_email.trim();

    if (
      email &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      return json({
        error: "Ungültige E-Mail-Adresse."
      }, 400);
    }

    if (
      data.banner_active === 1 &&
      !data.banner_text.trim()
    ) {
      return json({
        error: "Bitte gib einen Bannertext ein."
      }, 400);
    }

    if (
      data.vacation_mode === 1 &&
      !data.vacation_message.trim()
    ) {
      return json({
        error: "Bitte gib eine Urlaubsnachricht ein."
      }, 400);
    }

    const result = await env.DB.prepare(`
      UPDATE shop_settings
      SET
        minimum_order_cents = ?,
        vacation_mode = ?,
        vacation_message = ?,
        banner_active = ?,
        banner_text = ?,
        free_shipping_active = ?,
        free_shipping_min_cents = ?,
        processing_time = ?,
        contact_email = ?,
        reservation_minutes = COALESCE(
          ?, reservation_minutes
        ),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = 1
    `).bind(
      data.minimum_order_cents,
      data.vacation_mode,
      data.vacation_message.trim(),
      data.banner_active,
      data.banner_text.trim(),
      data.free_shipping_active,
      data.free_shipping_min_cents,
      data.processing_time.trim(),
      email,
      hasReservation
        ? data.reservation_minutes
        : null
    ).run();

    if (result.meta.changes !== 1) {
      return json({
        error: "Einstellungen konnten nicht gespeichert werden."
      }, 500);
    }

    return json({
      success: true,
      message: "Shop-Einstellungen gespeichert."
    });

  } catch (error) {
    console.error("Settings PUT failed", error);

    return json({
      error: "Einstellungen konnten nicht gespeichert werden."
    }, 500);
  }
}
