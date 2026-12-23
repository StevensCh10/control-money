import type { Entry, Method, Purchase, Repositories, Row, Schedule } from '../repositories';
import { billing } from './billing';
import { check, date, money, monthly, next } from './dates';

type Filter = {
  from?: string;
  to?: string;
  category?: string;
  card?: string;
  method?: Method;
  invoice?: string;
};
type Origin = { recurring_id: string; occurrence_date: string };

export function ledger(r: Repositories, today: string, uuid: () => string) {
  const bills = billing(r, today);
  function list(filter: Filter = {}) {
    const clauses: string[] = [];
    const values: string[] = [];
    for (const [column, value] of [
      ['t.date>=', filter.from],
      ['t.date<=', filter.to],
      ['t.category_id=', filter.category],
      ['i.card_id=', filter.card],
      ['t.payment_method=', filter.method],
      ['t.invoice_id=', filter.invoice],
    ] as const) {
      if (value) {
        clauses.push(column + '?');
        values.push(value);
      }
    }
    return r.all<Row<'transactions'> & { card_id: string | null }>(
      `
      SELECT t.*,i.card_id FROM transactions t LEFT JOIN invoices i ON t.invoice_id=i.id
      WHERE t.user_id=? AND t.deleted_at IS NULL ${clauses.map((c) => 'AND ' + c).join(' ')}
      ORDER BY t.date DESC,t.created_at DESC`,
      ...values,
    );
  }

  async function validate(item: Entry) {
    money(item.amount);
    check(item.description.trim());
    const category = await r.categories.get(item.category_id);
    check(category.type === 'both' || category.type === item.type, 'Categoria incompatível');
    check(!!item.card_id === (item.payment_method === 'credit'));
    if (item.card_id) {
      const card = await r.cards.get(item.card_id);
      check(card.is_active && item.type === 'expense', 'Cartão inativo ou operação inválida');
      return card;
    }
  }

  async function editable(id: string) {
    const row = await r.transactions.get(id);
    if (row.invoice_id) check((await r.invoices.get(row.invoice_id)).status !== 'paid', 'Fatura já paga');
    return row;
  }

  async function save(item: Purchase, count = 1, confirmed = false, id?: string, origin?: Origin) {
    const card = await validate(item);
    const old = id ? await editable(id) : null;
    date(item.date);
    check(Number.isSafeInteger(count) && count >= 1 && count <= item.amount);
    check(card || (count === 1 && !old?.installment_group && !item.invoiceMonth));
    const status = item.status ?? 'completed';
    check(!card || status !== 'pending', 'Crédito exige lançamento confirmado');
    if (card && !confirmed && status === 'completed') {
      check(item.amount <= (await bills.limit(card.id, id)).available, 'LIMIT_CONFIRMATION_REQUIRED');
    }
    const base = Math.floor(item.amount / count);
    const group = count > 1 ? uuid() : null;
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const previous = old?.invoice_id ? await r.invoices.get(old.invoice_id) : null;
      const keep = previous && previous.card_id === card?.id && old?.date === item.date && !item.invoiceMonth;
      const data = {
        description: item.description.trim(),
        category_id: item.category_id,
        type: item.type,
        payment_method: item.payment_method,
        status,
        date: monthly(item.date, i),
        amount: base + (i === count - 1 ? item.amount % count : 0),
        invoice_id: keep
          ? previous.id
          : card
            ? await bills.invoice(card, item.date, i, item.invoiceMonth)
            : null,
      };
      if (id) {
        await r.transactions.update(id, data);
        ids.push(id);
      } else {
        ids.push(
          await r.transactions.insert({
            ...data,
            ...origin,
            installment_group: group,
            installment_number: group ? i + 1 : null,
            installment_total: group ? count : null,
          }),
        );
      }
    }
    return ids;
  }

  async function generate() {
    const rules = await r.schedules.list("AND status='active' AND next_occurrence<=?", today);
    for (const rule of rules) {
      let cursor = rule.next_occurrence;
      while (cursor <= today && (!rule.end_date || cursor <= rule.end_date)) {
        // Assinaturas já autorizadas não podem bloquear a atualização das demais.
        await save(
          { ...rule, date: cursor, status: rule.card_id ? 'completed' : 'pending' },
          1,
          true,
          undefined,
          { recurring_id: rule.id, occurrence_date: cursor },
        );
        cursor = next(rule, cursor);
      }
      await r.schedules.update(rule.id, {
        next_occurrence: cursor,
        status: rule.end_date && cursor > rule.end_date ? 'cancelled' : 'active',
      });
    }
    await r.run(
      "UPDATE invoices SET status='closed',updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND status='open' AND closing_date<=?",
      today,
    );
  }

  async function schedule(item: Schedule, confirmed = false) {
    const card = await validate(item);
    date(item.start_date);
    if (item.end_date != null) date(item.end_date);
    if (card && !confirmed)
      check(item.amount <= (await bills.limit(card.id)).available, 'LIMIT_CONFIRMATION_REQUIRED');
    const id = await r.schedules.insert({
      category_id: item.category_id,
      description: item.description,
      amount: item.amount,
      type: item.type,
      payment_method: item.payment_method,
      card_id: item.card_id ?? null,
      frequency: item.frequency,
      start_date: item.start_date,
      end_date: item.end_date ?? null,
      next_occurrence: item.start_date,
    });
    await generate();
    return id;
  }

  async function changeSchedule(id: string, status: 'active' | 'paused' | 'cancelled', amount?: number) {
    const rule = await r.schedules.get(id);
    check(rule.status !== 'cancelled');
    let cursor = rule.next_occurrence;
    if (rule.status === 'paused' && status === 'active') {
      await validate(rule);
      while (cursor < today) cursor = next(rule, cursor);
    }
    await r.schedules.update(id, { status, next_occurrence: cursor, amount: money(amount ?? rule.amount) });
    if (status === 'active') await generate();
  }

  return {
    list,
    generate,
    schedule,
    changeSchedule,
    schedules: () => r.schedules.list(),
    async reviseExpense(id:string, item:Purchase, confirmed=false, chargeId?:string) {
      const rule = await r.schedules.get(id);
      check(rule.type === 'expense' && rule.status === 'active' && item.type === 'expense' && item.payment_method);
      const card = await validate(item);
      const changed = date(item.date) !== rule.next_occurrence;
      if (changed) {
        check(item.date > today && (!rule.end_date || item.date <= rule.end_date), 'Data de cobrança inválida');
        const [latest] = await r.transactions.list('AND recurring_id=? ORDER BY occurrence_date DESC LIMIT 1',id);
        check(!latest?.occurrence_date || item.date > latest.occurrence_date, 'Data de cobrança inválida');
      }
      if (chargeId) {
        const charge = await editable(chargeId);
        check(charge.recurring_id === id && charge.invoice_id && charge.status === 'completed',
          'Cobrança não pertence à assinatura');
        const invoice = await r.invoices.get(charge.invoice_id);
        if (!confirmed && item.amount > charge.amount)
          check(item.amount <= (await bills.limit(invoice.card_id, chargeId)).available, 'LIMIT_CONFIRMATION_REQUIRED');
        // A correção de preço preserva a data e a fatura originalmente lançadas.
        await r.transactions.update(chargeId, {amount:item.amount});
      } else if (card && !confirmed && (card.id !== rule.card_id || item.amount !== rule.amount))
        check(item.amount <= (await bills.limit(card.id)).available, 'LIMIT_CONFIRMATION_REQUIRED');
      await r.schedules.update(id,{
        amount:item.amount, description:item.description.trim(), category_id:item.category_id,
        payment_method:item.payment_method, card_id:item.card_id ?? null,
        ...(changed ? {next_occurrence:item.date,start_date:item.date} : {}),
      });
    },
    async setMonthly(id: string, enabled: boolean, updateFuture: boolean) {
      const row = await r.transactions.get(id);
      const existing = row.recurring_id ? await r.schedules.get(row.recurring_id) : null;
      if (existing && (existing.frequency !== 'monthly' || existing.status !== 'active')) return;
      if (!enabled) {
        if (existing) await changeSchedule(existing.id, 'cancelled');
        return;
      }
      check(!row.installment_group, 'Parcelas não podem ser recorrentes');
      const template = {
        description: row.description,
        category_id: row.category_id,
        amount: row.amount,
        type: row.type,
        payment_method: row.payment_method,
        card_id: row.invoice_id ? (await r.invoices.get(row.invoice_id)).card_id : null,
      };
      if (existing) {
        if (updateFuture) await r.schedules.update(existing.id, template);
        return;
      }
      const recurring_id = await r.schedules.insert({
        ...template,
        frequency: 'monthly',
        start_date: row.date,
        next_occurrence: monthly(row.date, 1),
      });
      await r.transactions.update(id, { recurring_id, occurrence_date: row.date });
      await generate();
    },
    create: (item: Purchase, count = 1, confirmed = false) => save(item, count, confirmed),
    edit: (id: string, item: Purchase, confirmed = false) => save(item, 1, confirmed, id),
    async editGroup(id: string, item: Purchase, count: number, confirmed = false) {
      const row = await editable(id);
      check(row.installment_group && item.card_id, 'Compra parcelada obrigatória');
      const group = await r.transactions.list('AND installment_group=?', row.installment_group);
      for (const part of group) {
        await editable(part.id);
        await r.transactions.update(part.id, { deleted_at: today });
      }
      return save(item, count, confirmed);
    },
    async moveToInvoice(ids: string[], month: string) {
      check(ids.length && month);
      for (const id of ids) {
        const row = await editable(id);
        check(row.invoice_id, 'Compra no crédito obrigatória');
        const origin = await r.invoices.get(row.invoice_id);
        const card = await r.cards.get(origin.card_id);
        const invoice_id = await bills.invoice(card, row.date, 0, month);
        await r.transactions.update(id, { invoice_id });
      }
    },
    async remove(id: string, wholeGroup = false) {
      const row = await editable(id);
      const rows =
        wholeGroup && row.installment_group
          ? await r.transactions.list('AND installment_group=?', row.installment_group)
          : [row];
      for (const entry of rows) {
        await editable(entry.id);
        await r.transactions.update(entry.id, { deleted_at: today });
      }
    },
    async confirm(id: string) {
      const row = await editable(id);
      check(row.status === 'pending' && !row.invoice_id);
      await r.transactions.update(id, { status: 'completed' });
    },
  };
}
