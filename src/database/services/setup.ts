import type { Repositories } from '../repositories';
import { check, money } from './dates';
import { referenceAt, type Posted, type Reference } from '../reference';

export function setupService(r: Repositories, day: string) {
  async function settings() {
    const row = await r.one<{ step: number; reference: string | null }>(
      'SELECT step,reference FROM user_setup WHERE user_id=?',
    );
    return { step: row.step, reference: row.reference ? (JSON.parse(row.reference) as Reference) : null };
  }
  const posted = () =>
    r.all<Posted>(`
    WITH owner AS (SELECT ? AS id)
    SELECT id,date AS day,CASE WHEN type='income' THEN amount ELSE -amount END AS value
      FROM transactions WHERE user_id=(SELECT id FROM owner) AND invoice_id IS NULL AND deleted_at IS NULL AND status='completed'
    UNION ALL SELECT i.id,i.paid_at,-SUM(t.amount) FROM invoices i JOIN transactions t ON t.invoice_id=i.id
      WHERE i.user_id=(SELECT id FROM owner) AND i.status='paid' AND t.deleted_at IS NULL AND t.status='completed' GROUP BY i.id
    UNION ALL SELECT id,date,-amount FROM investments WHERE user_id=(SELECT id FROM owner) AND status='completed' AND deleted_at IS NULL`);
  async function writeReference(ref: Reference | null) {
    await r.run(
      'WITH owner AS (SELECT ? AS id) UPDATE user_setup SET reference=? WHERE user_id=(SELECT id FROM owner)',
      ref ? JSON.stringify(ref) : null,
    );
  }
  return {
    settings,
    posted,
    async setStep(step: number) {
      check(Number.isInteger(step) && step >= 0 && step <= 5);
      await r.run(
        'WITH owner AS (SELECT ? AS id) UPDATE user_setup SET step=? WHERE user_id=(SELECT id FROM owner)',
        step,
      );
    },
    async setBalance(amount: number, refDay?: string) {
      const ref = refDay ? referenceAt(refDay, day, await posted()) : null;
      await r.run(
        'WITH owner AS (SELECT ? AS id) UPDATE users SET initial_balance=?,updated_at=CURRENT_TIMESTAMP WHERE id=(SELECT id FROM owner)',
        money(amount, Number.MIN_SAFE_INTEGER),
      );
      await writeReference(ref);
    },
    async markIncluded(id: string, included: boolean) {
      const { reference } = await settings();
      if (!reference) return;
      const ids = new Set(reference.included);
      if (included) ids.add(id);
      else ids.delete(id);
      await writeReference({ ...reference, included: [...ids] });
    },
  };
}
