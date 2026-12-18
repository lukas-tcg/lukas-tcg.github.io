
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
                s.id,
                s.category,
                s.name,
                s.sort_order,
                s.active,
                (
                    SELECT COUNT(*)
                    FROM products p
                    WHERE p.subcategory_id = s.id
                ) AS product_count
            FROM shop_subcategories s
            ORDER BY s.category, s.sort_order, s.id
        `).all();

        return json({
            success: true,
            categories: result.results
        });

    } catch (error) {
        console.error("Admin categories GET:", error.message);
        return json({
            error: "Kategorien konnten nicht geladen werden."
        }, 500);
    }
}

async function saveCategory({ request, env }, update) {
    try {
        if (request.headers.get("Origin") !== new URL(request.url).origin) {
            return json({ error: "Zugriff verweigert." }, 403);
        }

        const text = await request.text();

        if (text.length > 5000) {
            return json({ error: "Anfrage zu groß." }, 413);
        }

        let data;

        try {
            data = JSON.parse(text);
        } catch {
            return json({ error: "Ungültige Anfrage." }, 400);
        }

        if (!data || typeof data !== "object" || Array.isArray(data)) {
            return json({ error: "Ungültige Anfrage." }, 400);
        }

        const name = typeof data.name === "string"
            ? data.name.trim()
            : "";

        const category = data.category;
        const sortOrder = data.sort_order;
        const active = data.active;

        if (!["Einzelkarten", "Sealed"].includes(category)) {
            return json({
                error: "Ungültige Hauptkategorie."
            }, 400);
        }

        if (!name || name.length > 100) {
            return json({
                error: "Bitte einen gültigen Namen eingeben."
            }, 400);
        }

        if (!Number.isInteger(sortOrder) ||
            sortOrder < 0 ||
            sortOrder > 9999) {
            return json({
                error: "Ungültige Reihenfolge."
            }, 400);
        }

        if (active !== 0 && active !== 1) {
            return json({
                error: "Ungültiger Status."
            }, 400);
        }

        if (update) {
            const id = data.id;

            if (!Number.isSafeInteger(id) || id < 1) {
                return json({
                    error: "Ungültige Kategorie-ID."
                }, 400);
            }

            const existing = await env.DB.prepare(`
                SELECT id, category
                FROM shop_subcategories
                WHERE id = ?
            `).bind(id).first();

            if (!existing) {
                return json({
                    error: "Kategorie nicht gefunden."
                }, 404);
            }

            if (existing.category !== category) {
                return json({
                    error: "Die Hauptkategorie kann nicht geändert werden."
                }, 400);
            }

            await env.DB.prepare(`
                UPDATE shop_subcategories
                SET name = ?,
                    sort_order = ?,
                    active = ?
                WHERE id = ?
            `).bind(
                name,
                sortOrder,
                active,
                id
            ).run();

        } else {
            await env.DB.prepare(`
                INSERT INTO shop_subcategories
                (category, name, sort_order, active)
                VALUES (?, ?, ?, ?)
            `).bind(
                category,
                name,
                sortOrder,
                active
            ).run();
        }

        return json({
            success: true,
            message: update
                ? "Kategorie erfolgreich gespeichert!"
                : "Kategorie erfolgreich erstellt!"
        });

    } catch (error) {
        if (String(error.message).includes("UNIQUE constraint failed")) {
            return json({
                error: "Diese Unterkategorie existiert bereits."
            }, 409);
        }

        console.error("Admin categories SAVE:", error.message);

        return json({
            error: "Kategorie konnte nicht gespeichert werden."
        }, 500);
    }
}

export async function onRequestPost(context) {
    return saveCategory(context, false);
}

export async function onRequestPut(context) {
    return saveCategory(context, true);
}

export function onRequestDelete() {
    return json({
        error: "Kategorien können stattdessen deaktiviert werden."
    }, 405);
}

export function onRequestPatch() {
    return json({
        error: "Methode nicht erlaubt."
    }, 405);
}
