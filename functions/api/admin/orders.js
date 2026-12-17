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
        id,
        order_number,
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
        payment_status,
        order_status,
        shipping_code,
        shipping_name,
        shipping_carrier,
        subtotal_cents,
        shipping_cents,
        total_cents,
        tracking_number,
        customer_note,
        admin_note,
        is_test,
        created_at,
        updated_at,
        paid_at,
        shipped_at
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
        id,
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
      FROM order_items
      WHERE order_id IN (${placeholders})
      ORDER BY id ASC
    `).bind(...ids).all();

    const items = itemResult.results || [];

    const grouped = new Map();

    for (const item of items) {
      if (!grouped.has(item.order_id)) {
        grouped.set(item.order_id, []);
      }

      grouped.get(item.order_id).push(item);
    }

    const completeOrders = orders.map(order => ({
      ...order,
      items: grouped.get(order.id) || []
    }));

    return json({
      success: true,
      orders: completeOrders
    });

  } catch (error) {
    console.error("Admin orders failed", error);

    return json({
      error: "Bestellungen konnten nicht geladen werden."
    }, 500);
  }
}
