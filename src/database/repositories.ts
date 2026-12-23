import type { SQLiteDatabase } from 'expo-sqlite';

export type Kind = 'income' | 'expense';
export type Method = 'credit' | 'pix' | 'cash' | 'debit';
export type Entry = {
  description: string;
  category_id: string;
  amount: number;
  type: Kind;
  payment_method: Method | null;
  card_id?: string | null;
};
export type Purchase = Entry & {
  date: string;
  status?: 'pending' | 'completed' | 'cancelled';
  invoiceMonth?: string;
};
export type Schedule = Entry & {
  frequency: 'weekly' | 'monthly' | 'yearly';
  start_date: string;
  end_date?: string | null;
};
export type Card = {
  name: string;
  brand: string;
  last_four: string;
  color: string;
  credit_limit: number;
  closing_day: number;
  due_day: number;
};
export type Goal = {
  name: string;
  target_amount: number;
  target_date?: string | null;
  icon?: string | null;
  color?: string | null;
};
export type Category = { name: string; color: string; icon?: string | null; type: Kind | 'both' };
export type Profile = { name: string | null; initial_balance: number; currency: string };
type Rows = {
  categories: Category & { is_default: number };
  cards: Card & { is_active: number };
  invoices: {
    card_id: string;
    reference_month: string;
    closing_date: string;
    due_date: string;
    status: 'open' | 'closed' | 'paid';
    paid_at: string | null;
  };
  transactions: Omit<Purchase, 'card_id' | 'invoiceMonth'> & {
    invoice_id: string | null;
    legacy_method: string | null;
    installment_group: string | null;
    installment_number: number | null;
    installment_total: number | null;
    recurring_id: string | null;
    occurrence_date: string | null;
  };
  recurring_transactions: Schedule & { next_occurrence: string; status: 'active' | 'paused' | 'cancelled' };
  goals: Goal & { current_amount: number; status: 'active' | 'completed' | 'cancelled' };
  goal_movements: { goal_id: string; amount: number; date: string };
};
export type Row<K extends keyof Rows> = Rows[K] & { id: string; user_id: string };
type Value = string | number | null;

// Apenas nomes internos de colunas entram no SQL. Valores são sempre parametrizados.
export function repositories(db: SQLiteDatabase, user: string, uuid: () => string) {
  const run = (sql: string, ...args: Value[]) => db.runAsync(sql, user, ...args);
  const all = <T>(sql: string, ...args: Value[]) => db.getAllAsync<T>(sql, user, ...args);
  async function one<T>(sql: string, ...args: Value[]) {
    const row = await db.getFirstAsync<T>(sql, user, ...args);
    if (!row) throw new Error('Registro não encontrado');
    return row;
  }
  function table<K extends keyof Rows>(name: K) {
    const select =
      'SELECT * FROM ' +
      name +
      ' WHERE user_id=?' +
      (name === 'goal_movements' ? '' : ' AND deleted_at IS NULL');
    return {
      get: (id: string) => one<Row<K>>(select + ' AND id=?', id),
      list: (suffix = '', ...args: Value[]) => all<Row<K>>(select + ' ' + suffix, ...args),
      async insert(data: Partial<Rows[K]>) {
        const id = uuid();
        const keys = Object.keys(data);
        await run(
          'INSERT INTO ' +
            name +
            '(user_id,id,' +
            keys.join() +
            ') VALUES (?,?,' +
            keys.map(() => '?').join() +
            ')',
          id,
          ...(Object.values(data) as Value[]),
        );
        return id;
      },
      async update(id: string, data: Partial<Rows[K]> & { deleted_at?: string }) {
        const fields = Object.keys(data)
          .map((key) => key + '=?')
          .join();
        const result = await db.runAsync(
          'UPDATE ' +
            name +
            ' SET ' +
            fields +
            ',updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND id=? AND deleted_at IS NULL',
          ...(Object.values(data) as Value[]),
          user,
          id,
        );
        if (!result.changes) throw new Error('Registro não encontrado');
      },
    };
  }
  return {
    run,
    all,
    one,
    profile: () => one<Profile & { id: string }>('SELECT * FROM users WHERE id=? AND deleted_at IS NULL'),
    categories: table('categories'),
    cards: table('cards'),
    invoices: table('invoices'),
    transactions: table('transactions'),
    schedules: table('recurring_transactions'),
    goals: table('goals'),
    movements: table('goal_movements'),
  };
}
export type Repositories = ReturnType<typeof repositories>;
