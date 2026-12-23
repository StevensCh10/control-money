import type { SQLiteDatabase } from 'expo-sqlite';
import { repositories } from '../repositories';
import { billing } from './billing';
import { date, today } from './dates';
import { management } from './management';
import { reports } from './reports';
import { ledger } from './transactions';
import {setupService} from './setup';

function services(db: SQLiteDatabase, user: string, uuid: () => string, day: string) {
  const r = repositories(db, user, uuid);
  const { invoices, limit, pay } = billing(r, day);
  return {
    ...management(r, day, uuid),
    ...setupService(r,day),
    ...reports(r, day),
    ...ledger(r, day, uuid),
    invoices,
    day,
    limit: (cardId: string) => limit(cardId),
    pay,
  };
}

export type Finance = ReturnType<typeof services>;
const queues = new WeakMap<SQLiteDatabase, Promise<void>>();

// Use uma conexão dedicada e aguarde todas as operações do callback.
// A fila impede que duas operações assíncronas compartilhem a mesma transação.
export function financeSession(db: SQLiteDatabase, user: string, uuid: () => string, clock = today) {
  let refreshed: string | undefined;
  return function execute<T>(task: (finance: Finance) => Promise<T>): Promise<T> {
    const pending = queues.get(db) ?? Promise.resolve();
    const result = pending.then(async () => {
      const day = date(clock());
      let value!: T;
      await db.withTransactionAsync(async () => {
        const api = services(db, user, uuid, day);
        await api.profile();
        if (refreshed !== day) {
          await api.generate();
          await api.advanceInvestments();
        }
        value = await task(api);
      });
      refreshed = day;
      return value;
    });
    queues.set(
      db,
      result.then(
        () => undefined,
        () => undefined,
      ),
    );
    return result;
  };
}

export async function localSession(db: SQLiteDatabase, uuid: () => string) {
  const user = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM users WHERE deleted_at IS NULL ORDER BY rowid LIMIT 1',
  );
  if (!user) throw new Error('Perfil local indisponível');
  return financeSession(db, user.id, uuid);
}
