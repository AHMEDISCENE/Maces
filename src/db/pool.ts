import pg from "pg";

// NUMERIC columns come back as strings, which keeps money values exact. Keep it that way.
export function createPool(databaseUrl: string): pg.Pool {
  const needsSsl = /sslmode=require/.test(databaseUrl);
  return new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
  });
}

export type Db = pg.Pool;
