export async function onRequest(context) {
  const url = new URL(context.request.url);
  const path = url.pathname.replace(/\/+$/, "");

  if (
    path === "/api/orders" &&
    !["GET", "HEAD"].includes(context.request.method)
  ) {
    return Response.json(
      { error: "Öffentliche Bestellungen sind noch gesperrt." },
      {
        status: 403,
        headers: {
          "Cache-Control": "no-store"
        }
      }
    );
  }

  return context.next();
}
