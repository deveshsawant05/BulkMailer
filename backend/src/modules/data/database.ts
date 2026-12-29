import { ApiError } from "../../middleware/errors.ts";

export type Query = (
  sql: string,
  parameters?: unknown[],
) => Promise<{ rows: unknown[]; rowCount?: number | null }>;

export type Connection = {
  query: Query;
  release(discard?: boolean): void;
};

export type Database = {
  connect(): Promise<Connection>;
};

export async function asOwner<T>(
  database: Database,
  userId: string,
  operation: (query: Query) => Promise<T>,
): Promise<T> {
  const client = await database.connect();
  let discard = false;
  try {
    await client.query("begin");
    await client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    const { rows } = await client.query(
      "select 1 from public.account_controls where user_id = $1 and suspended_at is not null",
      [userId],
    );
    if (rows.length) throw new ApiError("FORBIDDEN");
    const result = await operation(client.query.bind(client));
    await client.query("commit");
    return result;
  } catch (error) {
    try {
      await client.query("rollback");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}
