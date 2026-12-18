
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
                id,
                category,
                name,
                sort_order
            FROM shop_subcategories
            WHERE active = 1
            ORDER BY category, sort_order, id
        `).all();

        return json({
            success: true,
            categories: result.results
        });

    } catch (error) {
        console.error("Categories GET:", error.message);

        return json({
            error: "Kategorien konnten nicht geladen werden."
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
