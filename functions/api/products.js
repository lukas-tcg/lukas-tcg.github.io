export async function onRequestGet(context) {
  try {
    const { results } = await context.env.DB.prepare(`
      SELECT id, name, category, set_name, card_number,
             rarity, language, condition, description,
             price_cents, stock, image_url
      FROM products
      WHERE active = 1 AND stock > 0
      ORDER BY id DESC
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
