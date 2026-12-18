
function json(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store"
        }
    });
}

export async function onRequestGet({ env }) {
    try {
        const [highlights, products] = await env.DB.batch([
            env.DB.prepare(`
                SELECT position, product_id
                FROM shop_highlights
                ORDER BY position
            `),
            env.DB.prepare(`
                SELECT id, name, category, set_name,
                       card_number, language, condition,
                       price_cents, stock, image_url, active
                FROM products
                ORDER BY name, id
            `)
        ]);

        return json({
            success: true,
            highlights: highlights.results,
            products: products.results
        });

    } catch (error) {
        console.error("Highlights GET:", error.message);

        return json({
            error: "Highlights konnten nicht geladen werden."
        }, 500);
    }
}

export async function onRequestPut({ request, env }) {
    try {
        if (
            request.headers.get("Origin") !==
            new URL(request.url).origin
        ) {
            return json({
                error: "Unzulässige Anfrage."
            }, 403);
        }

        const raw = await request.text();

        if (raw.length > 5000) {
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

        if (
            !data ||
            !Array.isArray(data.highlights) ||
            data.highlights.length > 3
        ) {
            return json({
                error: "Maximal drei Highlights erlaubt."
            }, 400);
        }

        const positions = new Set();
        const productIds = new Set();

        for (const item of data.highlights) {
            if (
                !item ||
                !Number.isInteger(item.position) ||
                item.position < 1 ||
                item.position > 3 ||
                !Number.isSafeInteger(item.product_id) ||
                item.product_id <= 0 ||
                positions.has(item.position) ||
                productIds.has(item.product_id)
            ) {
                return json({
                    error: "Ungültige oder doppelte Highlights."
                }, 400);
            }

            positions.add(item.position);
            productIds.add(item.product_id);
        }

        for (const item of data.highlights) {
            const product = await env.DB.prepare(`
                SELECT id
                FROM products
                WHERE id = ?
                  AND active = 1
                  AND stock > 0
            `).bind(item.product_id).first();

            if (!product) {
                return json({
                    error: "Ein Produkt ist nicht verfügbar."
                }, 409);
            }
        }

        const statements = [
            env.DB.prepare("DELETE FROM shop_highlights")
        ];

        for (const item of data.highlights) {
            statements.push(
                env.DB.prepare(`
                    INSERT INTO shop_highlights (
                        position, product_id
                    )
                    VALUES (
                        ?,
                        (
                            SELECT id
                            FROM products
                            WHERE id = ?
                              AND active = 1
                              AND stock > 0
                        )
                    )
                `).bind(item.position, item.product_id)
            );
        }

        await env.DB.batch(statements);

        return json({
            success: true,
            message: "Highlights erfolgreich gespeichert!"
        });

    } catch (error) {
        console.error("Highlights PUT:", error.message);

        return json({
            error: "Highlights konnten nicht gespeichert werden."
        }, 500);
    }
}
