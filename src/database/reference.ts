import type { Transaction } from '../finance';
import type { Plan } from './cashflow';
import { date, check } from './services/dates';

export type Reference = { date: string; time: string; included: string[] };
export type SaveBalance = (amount: number, day?: string) => Promise<void>;
export type Posted = { id: string; day: string; value: number };

export function referenceAt(day: string, now: string, posted: Posted[]): Reference {
  check(date(day) <= now, 'A referência não pode estar no futuro.');
  const clock = new Date();
  return {
    date: day,
    time: day === now ? clock.toTimeString().slice(0, 5) : '23:59',
    included: posted.filter((p) => p.day === day).map((p) => p.id),
  };
}

// Reconstitui o saldo antes do histórico. Os relatórios continuam exibindo o mês inteiro.
export function baseline(amount: number, ref: Reference | null | undefined, posted: Posted[]) {
  if (!ref) return amount;
  const included = new Set(ref.included);
  return posted.reduce(
    (balance, p) =>
      p.day < ref.date || (p.day === ref.date && included.has(p.id)) ? balance - p.value : balance,
    amount,
  );
}

export function postedItems(plan: Plan, rows: Transaction[]): Posted[] {
  const result: Posted[] = [];
  for (const row of rows) {
    if (row.pending || (row.type === 'expense' && row.paymentMethod === 'Crédito')) continue;
    result.push({
      id: row.id,
      day: row.date,
      value: Math.round(row.amount * 100) * (row.type === 'income' ? 1 : -1),
    });
  }
  for (const b of plan.bills) if (b.paid) result.push({ id: b.id, day: b.paid, value: -b.total });
  for (const i of plan.investments)
    if (i.status === 'completed') result.push({ id: i.id, day: i.date, value: -i.amount });
  return result;
}
