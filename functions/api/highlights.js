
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
        const result = await env.DB.prepare(`
            SELECT
                h.position,
                h.product_id
            FROM shop_highlights h
            INNER JOIN products p
                ON p.id = h.product_id
            WHERE p.active = 1
              AND p.stock > 0
            ORDER BY h.position ASC
            LIMIT 3
        `).all();

        return json({
            success: true,
            highlights: result.results
        });

    } catch (error) {
        console.error("Highlights GET:", error.message);

        return json({
            error: "Highlights konnten nicht geladen werden."
        }, 500);
    }
}

export function onRequestPost() {
    return json({
        error: "Methode nicht erlaubt."
    }, 405);
}

export function onRequestPut() {
    return json({
        error: "Methode nicht erlaubt."
    }, 405);
}

export function onRequestPatch() {
    return json({
        error: "Methode nicht erlaubt."
    }, 405);
}

export function onRequestDelete() {
    return json({
        error: "Methode nicht erlaubt."
    }, 405);
}
