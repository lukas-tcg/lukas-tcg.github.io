import { onRequestPost } from "../orders.js";

export async function onRequest(context) {
  if (context.request.method !== "POST") {
    return Response.json(
      { error: "Methode nicht erlaubt" },
      { status: 405 }
    );
  }

  return onRequestPost(context);
}
