import { businessRequest, persistenceResult } from "@/lib/backend/client";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const template = await businessRequest(
      persistenceResult.template,
      "templates/" + encodeURIComponent(id),
    );
    const filename =
      template.name
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .slice(0, 70)
        .replace(/^-|-$/g, "") || "template";
    return new Response(
      '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
        template.body_template +
        "</body></html>",
      {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Disposition": 'attachment; filename="' + filename + '.html"',
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
          "Referrer-Policy": "no-referrer",
          "Cache-Control": "no-store",
        },
      },
    );
  } catch {
    return new Response("Template unavailable.", { status: 404 });
  }
}
