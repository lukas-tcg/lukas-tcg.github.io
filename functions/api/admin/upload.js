function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" }
  });
}

export async function onRequestPost({ request, env }) {
  try {
    const form = await request.formData();
    const file = form.get("image");
    const id = Number(form.get("product_id"));

    if (!Number.isSafeInteger(id) || id <= 0) {
      return json({ error: "Ungültige Produkt-ID" }, 400);
    }

    if (!(file instanceof File)) {
      return json({ error: "Kein Bild ausgewählt" }, 400);
    }

    if (file.size === 0 || file.size > 500000) {
      return json({ error: "Bild darf maximal 500 KB groß sein" }, 400);
    }

    const bytes = new Uint8Array(await file.arrayBuffer());

    const jpeg =
      file.type === "image/jpeg" &&
      bytes[0] === 255 &&
      bytes[1] === 216 &&
      bytes[2] === 255;

    const png =
      file.type === "image/png" &&
      [137, 80, 78, 71, 13, 10, 26, 10]
        .every((b, i) => bytes[i] === b);

    const webp =
      file.type === "image/webp" &&
      String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";

    if (!jpeg && !png && !webp) {
      return json({ error: "Nur JPG, PNG und WebP erlaubt" }, 400);
    }

    const product = await env.DB.prepare(
      "SELECT id FROM products WHERE id = ?"
    ).bind(id).first();

    if (!product) {
      return json({ error: "Produkt nicht gefunden" }, 404);
    }

    const imageUrl = `/api/image?id=${id}`;

    await env.DB.batch([
      env.DB.prepare(`
        INSERT INTO product_images
          (product_id, mime_type, image_data)
        VALUES (?, ?, ?)
        ON CONFLICT(product_id) DO UPDATE SET
          mime_type = excluded.mime_type,
          image_data = excluded.image_data
      `).bind(id, file.type, bytes.buffer),

      env.DB.prepare(`
        UPDATE products
        SET image_url = ?
        WHERE id = ?
      `).bind(imageUrl, id)
    ]);

    return json({
      success: true,
      image_url: imageUrl
    });

  } catch (error) {
    console.error(error);
    return json({ error: "Bilderupload fehlgeschlagen" }, 500);
  }
}
