function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" }
  });
}

function validate(p) {
  return p &&
    typeof p.name === "string" &&
    p.name.trim().length > 0 &&
    p.name.length <= 200 &&
    ["Einzelkarten", "Sealed"].includes(p.category) &&
    Number.isSafeInteger(p.price_cents) &&
    p.price_cents >= 0 &&
    Number.isSafeInteger(p.stock) &&
    p.stock >= 0;
}

function values(p) {
  return [
    p.name.trim(),
    p.category,
    String(p.set_name ?? ""),
    String(p.card_number ?? ""),
    String(p.rarity ?? ""),
    String(p.language ?? ""),
    String(p.condition ?? ""),
    String(p.description ?? ""),
    p.price_cents,
    p.stock
  ];
}

export async function onRequestGet({ env }) {
  try {
    const { results } = await env.DB.prepare(`
      SELECT * FROM products
      ORDER BY id DESC
    `).all();

    return json(results);
  } catch (error) {
    console.error(error);
    return json({ error: "Datenbankfehler" }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const p = await request.json();

    if (!validate(p)) {
      return json({ error: "Ungültige Produktdaten" }, 400);
    }

    const result = await env.DB.prepare(`
      INSERT INTO products (
        name, category, set_name, card_number,
        rarity, language, condition, description,
        price_cents, stock, image_url, active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 0)
    `).bind(...values(p)).run();

    return json({
      success: true,
      id: result.meta.last_row_id
    }, 201);

  } catch (error) {
    console.error(error);
    return json({ error: "Speichern fehlgeschlagen" }, 500);
  }
}

export async function onRequestPut({ request, env }) {
  try {
    const p = await request.json();

    if (!validate(p) ||
        !Number.isSafeInteger(p.id) ||
        p.id <= 0 ||
        ![0, 1].includes(p.active)) {
      return json({ error: "Ungültige Produktdaten" }, 400);
    }

    const result = await env.DB.prepare(`
      UPDATE products SET
        name = ?,
        category = ?,
        set_name = ?,
        card_number = ?,
        rarity = ?,
        language = ?,
        condition = ?,
        description = ?,
        price_cents = ?,
        stock = ?,
        active = ?
      WHERE id = ?
    `).bind(...values(p), p.active, p.id).run();

    if (!result.meta.changes) {
      return json({ error: "Produkt nicht gefunden" }, 404);
    }

    return json({ success: true });

  } catch (error) {
    console.error(error);
    return json({ error: "Bearbeiten fehlgeschlagen" }, 500);
  }
}

export async function onRequestDelete({ request, env }) {
  try {
    const { id } = await request.json();

    if (!Number.isSafeInteger(id) || id <= 0) {
      return json({ error: "Ungültige Produkt-ID" }, 400);
    }

    const result = await env.DB.prepare(`
      UPDATE products SET active = 0
      WHERE id = ?
    `).bind(id).run();

    if (!result.meta.changes) {
      return json({ error: "Produkt nicht gefunden" }, 404);
    }

    return json({ success: true });

  } catch (error) {
    console.error(error);
    return json({ error: "Deaktivieren fehlgeschlagen" }, 500);
  }
}
