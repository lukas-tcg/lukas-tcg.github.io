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
      SELECT
        minimum_order_cents,
        vacation_mode,
        vacation_message,
        banner_active,
        banner_text,
        free_shipping_active,
        free_shipping_min_cents,
        processing_time,
        contact_email
      FROM shop_settings
      WHERE id = 1
    `).first();

    if (!settings) {
      return json({
        error: "Shop-Einstellungen nicht verfügbar."
      }, 503);
    }

    return json({
      success: true,
      settings: {
        minimum_order_cents:
          settings.minimum_order_cents,

        vacation_mode:
          settings.vacation_mode === 1,

        vacation_message:
          settings.vacation_mode === 1
            ? settings.vacation_message
            : "",

        banner_active:
          settings.banner_active === 1,

        banner_text:
          settings.banner_active === 1
            ? settings.banner_text
            : "",

        free_shipping_active:
          settings.free_shipping_active === 1,

        free_shipping_min_cents:
          settings.free_shipping_min_cents,

        processing_time:
          settings.processing_time,

        contact_email:
          settings.contact_email
      }
    });

  } catch (error) {

    console.error("Public settings failed", error);

    return json({
      error: "Shop-Einstellungen konnten nicht geladen werden."
    }, 503);
  }
}

export function onRequestPost() {
  return json({ error: "Nicht erlaubt." }, 405);
}

export function onRequestPut() {
  return json({ error: "Nicht erlaubt." }, 405);
}

export function onRequestPatch() {
  return json({ error: "Nicht erlaubt." }, 405);
}

export function onRequestDelete() {
  return json({ error: "Nicht erlaubt." }, 405);
}
