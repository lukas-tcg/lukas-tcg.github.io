export async function onRequestGet({ request, env }) {
  try {
    const url = new URL(request.url);
    const id = Number(url.searchParams.get("id"));

    if (!Number.isSafeInteger(id) || id <= 0) {
      return new Response("Ungültige Bild-ID", {
        status: 400
      });
    }

    const image = await env.DB.prepare(`
      SELECT i.mime_type, i.image_data
      FROM product_images i
      JOIN products p ON p.id = i.product_id
      WHERE i.product_id = ?
      AND p.active = 1
    `).bind(id).first();

    if (!image) {
      return new Response("Bild nicht gefunden", {
        status: 404
      });
    }

    return new Response(
      new Uint8Array(image.image_data),
      {
        headers: {
          "Content-Type": image.mime_type,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        }
      }
    );

  } catch (error) {
    console.error(error);

    return new Response("Bild konnte nicht geladen werden", {
      status: 500
    });
  }
}
