import type { Router } from "express";
import { z } from "zod";
import { parseJsonBody } from "../../middleware/errors.ts";
import { checked, emailAddress } from "./recipient-input.ts";
import type { OwnerRoute } from "./routes.ts";

const reason = z.enum(["manual", "opt_out", "invalid_address"]);

export function suppressionRoutes(router: Router, route: OwnerRoute) {
  router.get(
    "/recipient-suppressions",
    route(async (query, owner, request) => {
      const page = checked(z.coerce.number().int().min(1).max(10000), request.query.page ?? 1);
      const { rows } = await query(
        `select email,reason from public.recipient_suppressions
         where user_id=$1 order by email limit 101 offset $2`,
        [owner, (page - 1) * 100],
      );
      const items = z.array(z.object({ email: emailAddress, reason })).parse(rows);
      return {
        items: items.slice(0, 100),
        next: items.length > 100 && page < 10000 ? page + 1 : null,
      };
    }),
  );
  router.post(
    "/recipient-suppressions",
    parseJsonBody,
    route(async (query, owner, request) => {
      const value = checked(z.strictObject({ email: emailAddress, reason }), request.body);
      await query(
        `insert into public.recipient_suppressions (user_id,email,reason) values ($1,$2,$3)
         on conflict (user_id,email) do nothing`,
        [owner, value.email, value.reason],
      );
      return null;
    }),
  );
  router.post(
    "/recipient-suppressions/remove",
    parseJsonBody,
    route(async (query, owner, request) => {
      const { email } = checked(z.strictObject({ email: emailAddress }), request.body);
      await query("delete from public.recipient_suppressions where user_id=$1 and email=$2", [
        owner,
        email,
      ]);
      return null;
    }),
  );
}
