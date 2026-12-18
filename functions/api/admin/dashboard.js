function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store"
    }
  });
}

function dateKey(date) {
  const parts = new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);

  const get = type =>
    parts.find(p => p.type === type).value;

  return `${get("year")}-${get("month")}-${get("day")}`;
}

export async function onRequestGet({ env }) {
  try {

    const today = dateKey(new Date());
    const month = today.slice(0, 7);

    const dates = [];
    const base = new Date(today + "T12:00:00Z");

    for (let i = 29; i >= 0; i--) {
      const day = new Date(base);
      day.setUTCDate(day.getUTCDate() - i);

      dates.push(
        day.toISOString().slice(0, 10)
      );
    }

    const firstDay = dates[0];

    const [
      orderStats,
      productStats,
      lowStock,
      payments
    ] = await env.DB.batch([

      env.DB.prepare(`
        SELECT
          COUNT(CASE
            WHEN is_test = 0
            THEN 1 END
          ) AS total_orders,

          COUNT(CASE
            WHEN is_test = 1
            THEN 1 END
          ) AS test_orders,

          COUNT(CASE
            WHEN is_test = 0
              AND order_status IN (
                'pending', 'confirmed', 'packing'
              )
            THEN 1 END
          ) AS open_orders,

          COUNT(CASE
            WHEN is_test = 0
              AND payment_status = 'pending'
              AND order_status NOT IN (
                'cancelled', 'completed'
              )
            THEN 1 END
          ) AS unpaid_orders,

          COUNT(CASE
            WHEN is_test = 0
              AND payment_status = 'paid'
              AND order_status IN (
                'confirmed', 'packing'
              )
            THEN 1 END
          ) AS ready_to_ship,

          COUNT(CASE
            WHEN is_test = 0
              AND order_status = 'shipped'
            THEN 1 END
          ) AS shipped_orders

        FROM orders
      `),

      env.DB.prepare(`
        SELECT
          COUNT(*) AS total_products,

          COUNT(CASE
            WHEN active = 1
            THEN 1 END
          ) AS active_products,

          COUNT(CASE
            WHEN active = 0
            THEN 1 END
          ) AS inactive_products,

          COUNT(CASE
            WHEN active = 1 AND stock = 0
            THEN 1 END
          ) AS sold_out_products,

          COUNT(CASE
            WHEN active = 1
              AND stock BETWEEN 1 AND 2
            THEN 1 END
          ) AS low_stock_products,

          COALESCE(SUM(CASE
            WHEN active = 1
            THEN stock ELSE 0 END
          ), 0) AS total_stock,

          COALESCE(SUM(CASE
            WHEN active = 1
            THEN stock * price_cents
            ELSE 0 END
          ), 0) AS inventory_value_cents

        FROM products
      `),

      env.DB.prepare(`
        SELECT
          id,
          name,
          category,
          stock,
          price_cents,
          image_url

        FROM products

        WHERE active = 1
          AND stock <= 2

        ORDER BY stock ASC, name ASC

        LIMIT 20
      `),

      env.DB.prepare(`
        SELECT
          paid_at,
          SUM(total_cents) AS amount_cents

        FROM orders

        WHERE is_test = 0
          AND payment_status = 'paid'
          AND order_status <> 'cancelled'
          AND paid_at IS NOT NULL
          AND paid_at >= datetime(?, '-1 day')

        GROUP BY paid_at
      `).bind(
        firstDay < month + "-01"
          ? firstDay
          : month + "-01"
      )

    ]);

    const orders = orderStats.results[0] || {};
    const products = productStats.results[0] || {};

    let revenueToday = 0;
    let revenueMonth = 0;

    const daily = new Map(
      dates.map(date => [date, 0])
    );

    for (const payment of payments.results || []) {

      const timestamp = new Date(
        payment.paid_at.replace(" ", "T") + "Z"
      );

      if (!Number.isFinite(timestamp.getTime())) {
        continue;
      }

      const day = dateKey(timestamp);
      const amount = Number(payment.amount_cents);

      if (day === today) {
        revenueToday += amount;
      }

      if (day.slice(0, 7) === month && day <= today) {
        revenueMonth += amount;
      }

      if (daily.has(day)) {
        daily.set(
          day,
          daily.get(day) + amount
        );
      }
    }

    return json({
      success: true,
      timezone: "Europe/Berlin",

      revenue: {
        today_cents: revenueToday,
        month_cents: revenueMonth
      },

      orders,
      products,

      low_stock: lowStock.results || [],

      revenue_history: dates.map(date => ({
        date,
        revenue_cents: daily.get(date)
      })),

      updated_at: new Date().toISOString()
    });

  } catch (error) {

    console.error("Dashboard API failed", error);

    return json({
      error: "Dashboard konnte nicht geladen werden."
    }, 500);
  }
}
