import { getPool, withConnection, type DbRow } from "@/lib/db/pool";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";

type DbParam = string | number | boolean | Date | Buffer | null;
type DbParams = DbParam[];

function safeDatabaseFailure(error: unknown): Error {
  const code = error && typeof error === "object" && "code" in error && typeof error.code === "string"
    ? error.code : "DB_OPERATION_FAILED";
  return new Error(`Database operation failed (${code.slice(0, 64).replace(/[^A-Z0-9_]/gi, "_")}).`);
}

async function databaseCall<T>(call: () => Promise<T>): Promise<T> {
  try { return await call(); } catch (error) {
    // MySQL driver messages may include row values or SQL fragments. Never propagate them.
    if (error && typeof error === "object" && "code" in error) throw safeDatabaseFailure(error);
    throw error;
  }
}

export async function dbQuery<T = DbRow[]>(sql: string, params: DbParams = []): Promise<T> {
  const [rows] = await databaseCall(() => getPool().query<RowDataPacket[]>(sql, params));
  return rows as unknown as T;
}

export async function dbExecute(sql: string, params: DbParams = []): Promise<void> {
  await databaseCall(() => getPool().execute(sql, params));
}

export async function dbInsert(sql: string, params: DbParams = []): Promise<number> {
  const [result] = await databaseCall(() => getPool().execute<ResultSetHeader>(sql, params));
  return result.insertId;
}

export async function dbTransaction<T>(
  handler: (helpers: {
    query<R = DbRow[]>(sql: string, params?: DbParams): Promise<R>;
    execute(sql: string, params?: DbParams): Promise<ResultSetHeader>;
  }) => Promise<T>
): Promise<T> {
  return withConnection(async (conn) => {
    await databaseCall(() => conn.beginTransaction());

    try {
      const result = await handler({
        query: async <R = DbRow[]>(sql: string, params: DbParams = []) => {
          const [rows] = await databaseCall(() => conn.query<RowDataPacket[]>(sql, params));
          return rows as unknown as R;
        },
        execute: async (sql: string, params: DbParams = []) => {
          const [result] = await databaseCall(() => conn.execute<ResultSetHeader>(sql, params));
          return result;
        },
      });

      await databaseCall(() => conn.commit());
      return result;
    } catch (error) {
      try { await databaseCall(() => conn.rollback()); } catch {}
      throw error;
    }
  });
}
