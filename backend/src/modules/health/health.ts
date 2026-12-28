import type { RequestHandler } from "express";

export const health: RequestHandler = (_request, response) => {
  response.setHeader("Cache-Control", "no-store");
  response.json({ data: { status: "ok" } });
};
