import { check, date, money, monthly } from './services/dates';

// Centavos positivos transferem para a meta. Negativos devolvem ao saldo.
export type Investment = {
  id: string;
  goal_id: string;
  amount: number;
  date: string;
  description: string;
  status: 'pending' | 'completed' | 'cancelled';
  next_date: string | null;
  parent_id: string | null;
};
export type InvestmentAction =
  | {
      kind: 'create'; included?:boolean;
      goalId: string;
      amount: number;
      date: string;
      description: string;
      pending: boolean;
      monthly: boolean;
    }
  | { kind: 'confirm' | 'cancel' | 'stop'; id: string };
export type SaveInvestment = (action: InvestmentAction) => Promise<void>;

export function advanceInvestments(rows: Investment[], day: string, uuid: () => string) {
  const pending: Investment[] = [];
  const updated = rows.map((row) => {
    let cursor = row.next_date;
    if (!cursor || cursor > day) return row;
    while (cursor <= day) {
      pending.push({
        ...row,
        id: uuid(),
        date: cursor,
        parent_id: row.id,
        status: 'pending',
        next_date: null,
      });
      cursor = monthly(cursor, 1, Number(row.date.slice(8)));
    }
    return { ...row, next_date: cursor };
  });
  return [...updated, ...pending];
}

export function changeInvestment(
  rows: Investment[],
  action: InvestmentAction,
  day: string,
  uuid: () => string,
) {
  let entry: Investment;
  if (action.kind === 'create') {
    money(Math.abs(action.amount));
    check(action.description.trim() && (!action.monthly || action.amount > 0));
    check(date(action.date) <= day || action.pending, 'Marque a operação futura como prevista.');
    entry = {
      id: uuid(),
      goal_id: action.goalId,
      amount: action.amount,
      date: action.date,
      description: action.description.trim(),
      status: action.pending ? 'pending' : 'completed',
      next_date: action.monthly ? monthly(action.date, 1) : null,
      parent_id: null,
    };
  } else {
    const old = rows.find((row) => row.id === action.id);
    check(old, 'Investimento não encontrado.');
    if (action.kind === 'stop') {
      check(old.next_date);
      entry = { ...old, next_date: null };
    } else {
      check(old.status === 'pending', 'Operação já processada.');
      check(action.kind === 'cancel' || old.date <= day, 'A data deste lançamento ainda não chegou.');
      entry = { ...old, status: action.kind === 'confirm' ? 'completed' : 'cancelled' };
    }
  }
  const delta = entry.status === 'completed' && action.kind !== 'stop' ? entry.amount : 0;
  const changed =
    action.kind === 'create' ? [...rows, entry] : rows.map((r) => (r.id === entry.id ? entry : r));
  return { rows: advanceInvestments(changed, day, uuid), entry, delta };
}
