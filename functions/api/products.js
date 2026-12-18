
export async function onRequestGet(context) {
  try {
    const { results } = await context.env.DB.prepare(`
      SELECT
        p.id, p.name, p.category, p.set_name,
        p.card_number, p.rarity, p.language,
        p.condition, p.description,
        p.price_cents, p.stock, p.image_url,
        s.id AS subcategory_id,
        s.name AS subcategory_name
      FROM products p
      LEFT JOIN shop_subcategories s
        ON s.id = p.subcategory_id
        AND s.category = p.category
        AND s.active = 1
      WHERE p.active = 1 AND p.stock > 0
      ORDER BY p.id DESC
    `).all();

    return Response.json(results, {
      headers: {
        "Cache-Control": "no-store"
      }
    });
  } catch (error) {
    console.error(error);
    return Response.json(
      { error: "Produkte konnten nicht geladen werden." },
      { status: 500 }
    );
  }
}
