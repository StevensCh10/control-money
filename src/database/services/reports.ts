import { setupService } from './setup';
import { baseline } from '../reference';
import type { Repositories } from '../repositories';
import { date, monthly } from './dates';

export function reports(r: Repositories, today: string) {
  async function balance() {
    const user = await r.profile();
    const setup = setupService(r, today);
    const { reference } = await setup.settings();
    const posted = await setup.posted();
    const { outstanding } = await r.one<{ outstanding: number }>(`
      SELECT COALESCE(SUM(t.amount),0) outstanding FROM transactions t JOIN invoices i ON i.id=t.invoice_id
      WHERE t.user_id=? AND t.deleted_at IS NULL AND t.status='completed' AND i.status!='paid'`);
    const total = posted.reduce(
      (sum, p) => (p.day <= today ? sum + p.value : sum),
      baseline(user.initial_balance, reference, posted),
    );
    return { total, available: total, outstanding, projected: total - outstanding };
  }
  async function summary(start: string) {
    const rows = await r.all<{ category_id: string; name: string; type: string; amount: number }>(
      `
      SELECT t.category_id,c.name,t.type,SUM(t.amount) amount
      FROM transactions t JOIN categories c ON c.id=t.category_id
      WHERE t.user_id=? AND t.date>=? AND t.date<? AND t.status='completed' AND t.deleted_at IS NULL
      GROUP BY t.category_id,t.type`,
      start,
      monthly(start, 1),
    );
    const sum = (kind: string) => rows.filter((x) => x.type === kind).reduce((n, x) => n + x.amount, 0);
    return {
      income: sum('income'),
      expenses: sum('expense'),
      byCategory: rows.filter((x) => x.type === 'expense'),
    };
  }
  async function dashboard(month = today.slice(0, 7)) {
    const start = date(month + '-01');
    const current = await summary(start);
    const previous = await summary(monthly(start, -1));
    return {
      ...(await balance()),
      current,
      previous,
      incomeChange: current.income - previous.income,
      expenseChange: current.expenses - previous.expenses,
    };
  }
  return { balance, dashboard };
}
