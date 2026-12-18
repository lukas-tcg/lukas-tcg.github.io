
function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" }
  });
}

const fields = [
  "weight_grams",
  "length_mm",
  "width_mm",
  "height_mm"
];

function validate(p) {
  return p &&
    typeof p.name === "string" &&
    p.name.trim().length > 0 &&
    p.name.length <= 200 &&
    ["Einzelkarten", "Sealed"].includes(p.category) &&
    Number.isSafeInteger(p.price_cents) &&
    p.price_cents >= 0 &&
    Number.isSafeInteger(p.stock) &&
    p.stock >= 0 &&
    (
      p.subcategory_id == null ||
      (
        Number.isSafeInteger(p.subcategory_id) &&
        p.subcategory_id > 0
      )
    );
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

function shipping(p) {
  if (p.category !== "Sealed") return null;

  if (fields.every(k => p[k] == null || p[k] === "")) {
    return null;
  }

  const v = fields.map(k => p[k]);

  if (!v.every(n =>
    Number.isSafeInteger(n) &&
    n > 0 &&
    n <= 100000
  )) {
    throw new Error("Ungültige Versanddaten");
  }

  return v;
}

function sameOrigin(request) {
  return request.headers.get("Origin") ===
    new URL(request.url).origin;
}

async function validSubcategory(env, p, existing = null) {
  if (p.subcategory_id == null) return true;

  const sub = await env.DB.prepare(`
    SELECT id, category, active
    FROM shop_subcategories
    WHERE id = ?
  `).bind(p.subcategory_id).first();

  if (!sub || sub.category !== p.category) {
    return false;
  }

  return sub.active === 1 ||
    (
      existing &&
      existing.subcategory_id === sub.id &&
      existing.category === p.category
    );
}

export async function onRequestGet({ env }) {
  try {
    const { results } = await env.DB.prepare(`
      SELECT
        p.*,
        c.name AS subcategory_name,
        c.active AS subcategory_active,
        s.weight_grams,
        s.length_mm,
        s.width_mm,
        s.height_mm
      FROM products p
      LEFT JOIN product_shipping s
        ON s.product_id = p.id
      LEFT JOIN shop_subcategories c
        ON c.id = p.subcategory_id
      ORDER BY p.id DESC
    `).all();

    return json(results);

  } catch (error) {
    console.error(error);
    return json({ error: "Datenbankfehler" }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  if (!sameOrigin(request)) {
    return json({ error: "Unzulässiger Ursprung" }, 403);
  }

  let p, s;

  try {
    p = await request.json();

    if (!validate(p)) {
      throw new Error();
    }

    s = shipping(p);

  } catch {
    return json({
      error: "Ungültige Produkt- oder Versanddaten"
    }, 400);
  }

  try {
    if (!await validSubcategory(env, p)) {
      return json({
        error: "Ungültige oder deaktivierte Unterkategorie"
      }, 400);
    }

    const statements = [
      env.DB.prepare(`
        INSERT INTO products (
          name, category, set_name, card_number,
          rarity, language, condition, description,
          price_cents, stock, image_url, active,
          subcategory_id
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 0,
          CASE
            WHEN ? IS NULL THEN NULL
            WHEN EXISTS (
              SELECT 1 FROM shop_subcategories
              WHERE id = ?
                AND category = ?
                AND active = 1
            ) THEN ?
            ELSE -1
          END
        )
      `).bind(
        ...values(p),
        p.subcategory_id ?? null,
        p.subcategory_id ?? null,
        p.category,
        p.subcategory_id ?? null
      )
    ];

    if (s) {
      statements.push(
        env.DB.prepare(`
          INSERT INTO product_shipping (
            product_id,
            weight_grams,
            length_mm,
            width_mm,
            height_mm
          ) VALUES (last_insert_rowid(), ?, ?, ?, ?)
        `).bind(...s)
      );
    }

    const results = await env.DB.batch(statements);

    return json({
      success: true,
      id: results[0].meta.last_row_id
    }, 201);

  } catch (error) {
    console.error(error);

    if (String(error.message).includes("FOREIGN KEY")) {
      return json({
        error: "Unterkategorie wurde geändert. Bitte neu laden."
      }, 409);
    }

    return json({
      error: "Speichern fehlgeschlagen"
    }, 500);
  }
}

export async function onRequestPut({ request, env }) {
  if (!sameOrigin(request)) {
    return json({ error: "Unzulässiger Ursprung" }, 403);
  }

  let p, s;

  try {
    p = await request.json();

    if (
      !validate(p) ||
      !Number.isSafeInteger(p.id) ||
      p.id <= 0 ||
      ![0, 1].includes(p.active)
    ) {
      throw new Error();
    }

    s = shipping(p);

  } catch {
    return json({
      error: "Ungültige Produkt- oder Versanddaten"
    }, 400);
  }

  if (
    p.category === "Sealed" &&
    p.active === 1 &&
    !s
  ) {
    return json({
      error: "Aktive Sealed-Produkte benötigen vollständige Versanddaten"
    }, 400);
  }

  try {
    const existing = await env.DB.prepare(`
      SELECT id, category, subcategory_id
      FROM products
      WHERE id = ?
    `).bind(p.id).first();

    if (!existing) {
      return json({
        error: "Produkt nicht gefunden"
      }, 404);
    }

    const hasSubcategory =
      Object.prototype.hasOwnProperty.call(
        p, "subcategory_id"
      );

    if (!hasSubcategory) {
      p.subcategory_id =
        existing.category === p.category
          ? existing.subcategory_id
          : null;
    }

    if (!await validSubcategory(env, p, existing)) {
      return json({
        error: "Ungültige oder deaktivierte Unterkategorie"
      }, 400);
    }

    const subId = p.subcategory_id ?? null;

    const statements = [
      env.DB.prepare(`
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
          active = ?,
          subcategory_id = CASE
            WHEN ? IS NULL THEN NULL
            WHEN EXISTS (
              SELECT 1 FROM shop_subcategories c
              WHERE c.id = ?
                AND c.category = ?
                AND (
                  c.active = 1 OR
                  (
                    c.id = products.subcategory_id
                    AND c.category = products.category
                  )
                )
            ) THEN ?
            ELSE -1
          END
        WHERE id = ?
      `).bind(
        ...values(p),
        p.active,
        subId,
        subId,
        p.category,
        subId,
        p.id
      )
    ];

    if (s) {
      statements.push(
        env.DB.prepare(`
          INSERT INTO product_shipping (
            product_id,
            weight_grams,
            length_mm,
            width_mm,
            height_mm
          )
          SELECT id, ?, ?, ?, ?
          FROM products
          WHERE id = ?
          ON CONFLICT(product_id) DO UPDATE SET
            weight_grams = excluded.weight_grams,
            length_mm = excluded.length_mm,
            width_mm = excluded.width_mm,
            height_mm = excluded.height_mm
        `).bind(...s, p.id)
      );
    } else {
      statements.push(
        env.DB.prepare(`
          DELETE FROM product_shipping
          WHERE product_id = ?
        `).bind(p.id)
      );
    }

    const results = await env.DB.batch(statements);

    if (!results[0].meta.changes) {
      return json({
        error: "Produkt nicht gefunden"
      }, 404);
    }

    return json({ success: true });

  } catch (error) {
    console.error(error);

    if (String(error.message).includes("FOREIGN KEY")) {
      return json({
        error: "Unterkategorie wurde geändert. Bitte neu laden."
      }, 409);
    }

    return json({
      error: "Bearbeiten fehlgeschlagen"
    }, 500);
  }
}

export async function onRequestDelete({ request, env }) {
  if (!sameOrigin(request)) {
    return json({ error: "Unzulässiger Ursprung" }, 403);
  }

  let id;

  try {
    ({ id } = await request.json());

    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new Error();
    }

  } catch {
    return json({
      error: "Ungültige Produkt-ID"
    }, 400);
  }

  try {
    const result = await env.DB.prepare(`
      UPDATE products SET active = 0
      WHERE id = ?
    `).bind(id).run();

    if (!result.meta.changes) {
      return json({
        error: "Produkt nicht gefunden"
      }, 404);
    }

    return json({ success: true });

  } catch (error) {
    console.error(error);
    return json({
      error: "Deaktivieren fehlgeschlagen"
    }, 500);
  }
}
