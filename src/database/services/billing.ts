import type { Card, Repositories, Row } from '../repositories';
import { check, cycle } from './dates';

export function billing(r: Repositories, today: string) {
  const invoices = (cardId: string | null = null) =>
    r.all<Row<'invoices'> & { total: number; overdue: number }>(
      `
    WITH owner AS (SELECT ? AS id)
    SELECT i.*, COALESCE(SUM(t.amount),0) total, (i.status!='paid' AND i.due_date < ?) overdue
    FROM invoices i JOIN transactions t ON t.invoice_id=i.id AND t.deleted_at IS NULL AND t.status='completed'
    WHERE i.user_id=(SELECT id FROM owner) AND i.deleted_at IS NULL AND (? IS NULL OR i.card_id=?)
    GROUP BY i.id ORDER BY i.reference_month DESC`,
      today,
      cardId,
      cardId,
    );

  async function limit(cardId: string, excluding: string | null = null) {
    const card = await r.cards.get(cardId);
    const { used } = await r.one<{ used: number }>(
      `
      SELECT COALESCE(SUM(t.amount),0) used FROM transactions t JOIN invoices i ON i.id=t.invoice_id
      WHERE t.user_id=? AND i.card_id=? AND i.status!='paid' AND t.deleted_at IS NULL
        AND t.status='completed' AND t.id IS NOT ?`,
      cardId,
      excluding,
    );
    return { used, available: card.credit_limit - used };
  }

  async function invoice(card: Card & { id: string }, purchase: string, offset: number, override?: string) {
    // O mês de referência é o do fechamento. No próprio dia, a compra entra no ciclo seguinte.
    const { closing, due } = cycle(purchase, card.closing_day, card.due_day, offset, override);
    const reference = closing.slice(0, 7);
    const [existing] = await r.invoices.list('AND card_id=? AND reference_month=?', card.id, reference);
    if (existing) {
      check(existing.status !== 'paid', 'Fatura já paga');
      return existing.id;
    }
    return r.invoices.insert({
      card_id: card.id,
      reference_month: reference,
      closing_date: closing,
      due_date: due,
      status: closing <= today ? 'closed' : 'open',
    });
  }
  async function pay(id: string, expected?: number) {
    const bill = await r.invoices.get(id);
    check(bill.status !== 'paid' && bill.closing_date <= today, 'Fatura aberta ou já paga');
    const total = (await invoices(bill.card_id)).find((row) => row.id === id)?.total;
    check(total, 'Fatura vazia');
    check(expected === undefined || expected === total, 'O valor da fatura mudou');
    await r.invoices.update(id, { status: 'paid', paid_at: today });
  }
  return { invoices, limit, invoice, pay };
}
