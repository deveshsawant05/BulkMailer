const loopback = new Set(["localhost", "127.0.0.1"]);

export function getVisualOrigin(appOrigin: string) {
  const app = URL.parse(appOrigin);
  if (!app) return null;
  const configured = process.env.NEXT_PUBLIC_VISUAL_EDITOR_ORIGIN;
  if (configured) {
    const origin = URL.parse(configured);
    if (
      !origin ||
      origin.origin !== configured ||
      origin.hostname === app.hostname ||
      !(
        origin.protocol === "https:" ||
        (origin.protocol === "http:" && loopback.has(origin.hostname) && loopback.has(app.hostname))
      )
    ) {
      return null;
    }
    return origin.origin;
  }
  if (app.protocol !== "http:" || !loopback.has(app.hostname)) return null;
  app.hostname = app.hostname === "localhost" ? "127.0.0.1" : "localhost";
  return app.origin;
}
