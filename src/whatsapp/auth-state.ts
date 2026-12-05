import { BufferJSON, initAuthCreds, proto, type AuthenticationCreds, type AuthenticationState, type SignalDataTypeMap } from "baileys";
import type { Db } from "../db/pool.js";
import type { Sealer } from "../lib/crypto.js";

/**
 * WhatsApp login state stored in Postgres, encrypted, one row per key. Railway containers lose
 * their disk on every deploy, so sessions cannot live in files. Mirrors Baileys' own
 * useMultiFileAuthState, with a database and encryption instead of a folder.
 */
export async function usePostgresAuthState(db: Db, sealer: Sealer, userId: number) {
  const read = async (key: string): Promise<any> => {
    const { rows } = await db.query<{ value: Buffer }>("SELECT value FROM wa_auth WHERE user_id = $1 AND key = $2", [userId, key]);
    if (!rows[0]) return null;
    return JSON.parse(sealer.open(rows[0].value), BufferJSON.reviver);
  };
  const write = async (key: string, value: unknown) => {
    const sealed = sealer.seal(JSON.stringify(value, BufferJSON.replacer));
    await db.query(
      `INSERT INTO wa_auth (user_id, key, value) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value`,
      [userId, key, sealed],
    );
  };
  const remove = (key: string) => db.query("DELETE FROM wa_auth WHERE user_id = $1 AND key = $2", [userId, key]);

  const creds: AuthenticationCreds = (await read("creds")) ?? initAuthCreds();
  const state: AuthenticationState = {
    creds,
    keys: {
      get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
        const data: { [id: string]: SignalDataTypeMap[T] } = {};
        await Promise.all(
          ids.map(async (id) => {
            let value = await read(`${type}-${id}`);
            if (type === "app-state-sync-key" && value) value = proto.Message.AppStateSyncKeyData.fromObject(value);
            data[id] = value;
          }),
        );
        return data;
      },
      set: async (data) => {
        const tasks: Promise<unknown>[] = [];
        for (const category in data) {
          const entries = data[category as keyof SignalDataTypeMap] ?? {};
          for (const id in entries) {
            const value = entries[id];
            const key = `${category}-${id}`;
            tasks.push(value ? write(key, value) : remove(key));
          }
        }
        await Promise.all(tasks);
      },
    },
  };
  return { state, saveCreds: () => write("creds", creds) };
}

/** Logs out for good: deletes every stored key for the user. */
export async function clearAuthState(db: Db, userId: number): Promise<void> {
  await db.query("DELETE FROM wa_auth WHERE user_id = $1", [userId]);
}
