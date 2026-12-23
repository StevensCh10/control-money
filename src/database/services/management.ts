import type { Card, Category, Goal, Kind, Profile, Repositories } from '../repositories';
import { check, date, money } from './dates';
import { advanceInvestments, changeInvestment, type Investment, type InvestmentAction } from '../investments';

export function management(r: Repositories, today: string, uuid: () => string) {
  const investments = () =>
    r.all<Investment>(
      'SELECT id,goal_id,description,date,amount,status,next_date,parent_id FROM investments WHERE user_id=? AND deleted_at IS NULL',
    );
  async function persist(before: Investment[], after: Investment[]) {
    const previous = new Map(before.map((row) => [row.id, row]));
    for (const row of after) {
      if (previous.get(row.id) === row) continue;
      if (previous.has(row.id)) {
        await r.run(
          `WITH owner AS (SELECT ? AS id)
          UPDATE investments SET status=?,next_date=?,updated_at=CURRENT_TIMESTAMP
          WHERE user_id=(SELECT id FROM owner) AND id=?`,
          row.status,
          row.next_date,
          row.id,
        );
      } else {
        await r.run(
          `INSERT INTO investments(user_id,id,goal_id,description,date,amount,status,next_date,parent_id)
          VALUES(?,?,?,?,?,?,?,?,?)`,
          row.id,
          row.goal_id,
          row.description,
          row.date,
          row.amount,
          row.status,
          row.next_date,
          row.parent_id,
        );
      }
    }
  }
  async function saveCard(c: Card, id?: string) {
    check(c.name.trim() && c.brand.trim());
    const data = {
      name: c.name.trim(),
      brand: c.brand,
      last_four: c.last_four,
      color: c.color,
      credit_limit: money(c.credit_limit, 0),
      closing_day: c.closing_day,
      due_day: c.due_day,
    };
    if (!id) return r.cards.insert(data);
    await r.cards.update(id, data);
    return id;
  }
  async function saveCategory(c: Category, id?: string) {
    check(c.name.trim());
    const data = { name: c.name.trim(), color: c.color, icon: c.icon ?? null, type: c.type };
    if (!id) return r.categories.insert(data);
    if (c.type !== 'both')
      check(
        !(await r.schedules.list("AND category_id=? AND type!=? AND status!='cancelled' LIMIT 1", id, c.type))
          .length,
        'Categoria em uso',
      );
    await r.categories.update(id, data);
    return id;
  }
  async function saveGoal(g: Goal, id?: string) {
    check(g.name.trim());
    const data = {
      name: g.name.trim(),
      target_amount: money(g.target_amount),
      target_date: g.target_date == null ? null : date(g.target_date),
      icon: g.icon ?? null,
      color: g.color ?? null,
    };
    if (!id) return r.goals.insert(data);
    const goal = await r.goals.get(id);
    await r.goals.update(id, {
      ...data,
      status: goal.current_amount >= g.target_amount ? 'completed' : 'active',
    });
    return id;
  }
  async function moveGoal(id: string, amount: number, day = today) {
    money(Math.abs(amount));
    const goal = await r.goals.get(id);
    const total = money(goal.current_amount + amount, 0);
    await r.movements.insert({ goal_id: id, amount, date: day });
    await r.goals.update(id, {
      current_amount: total,
      status: total >= goal.target_amount ? 'completed' : 'active',
    });
  }
  return {
    profile: r.profile,
    async updateProfile(p: Partial<Profile>) {
      const user = { ...(await r.profile()), ...p };
      check(/^[A-Z]{3}$/.test(user.currency));
      await r.run(
        `WITH owner AS (SELECT ? AS id)
        UPDATE users SET name=?,initial_balance=?,currency=?,updated_at=CURRENT_TIMESTAMP
        WHERE id=(SELECT id FROM owner) AND deleted_at IS NULL`,
        user.name,
        money(user.initial_balance, Number.MIN_SAFE_INTEGER),
        user.currency,
      );
    },
    saveCard,
    saveCategory,
    saveGoal,
    investments,
    async advanceInvestments() {
      const before = await investments();
      await persist(before, advanceInvestments(before, today, uuid));
    },
    async invest(action: InvestmentAction) {
      const before = await investments();
      const { entry, rows, delta } = changeInvestment(before, action, today, uuid);
      const goal = await r.goals.get(entry.goal_id);
      check(goal.current_amount + delta >= 0, 'O resgate supera o valor guardado.');
      await persist(before, rows);
      if (delta) await moveGoal(goal.id, delta, entry.date);
      return entry.id;
    },
    async setGoal(draft: import('../../finance').GoalDraft) {
      const previous = draft.id ? await r.goals.get(draft.id) : undefined;
      const current = money(draft.current, 0);
      const id = await saveGoal(
        {
          name: draft.name,
          target_amount: draft.target,
          target_date: previous?.target_date,
          icon: previous?.icon,
          color: previous?.color,
        },
        draft.id,
      );
      const difference = current - (previous?.current_amount ?? 0);
      if (difference) await moveGoal(id, difference);
      return id;
    },
    moveGoal,
    cards: (includeInactive = false) => r.cards.list(includeInactive ? '' : 'AND is_active=1'),
    categories: (type?: Kind) =>
      type ? r.categories.list("AND type IN ('both',?)", type) : r.categories.list(),
    async deactivateCard(id: string) {
      check(
        !(await r.schedules.list("AND card_id=? AND status='active' LIMIT 1", id)).length,
        'Pause as assinaturas primeiro',
      );
      await r.cards.update(id, { is_active: 0 });
    },
    async deactivateCategory(id: string) {
      check(
        !(await r.schedules.list("AND category_id=? AND status!='cancelled' LIMIT 1", id)).length,
        'Categoria em uso',
      );
      await r.categories.update(id, { deleted_at: today });
    },
    async goals() {
      return (await r.goals.list()).map((g) => ({ ...g, progress: g.current_amount / g.target_amount }));
    },
    history: (id: string) => r.movements.list('AND goal_id=? ORDER BY date DESC,rowid DESC', id),
    async removeGoal(id: string) {
      const goal = await r.goals.get(id);
      await r.run(
        `UPDATE investments SET next_date=NULL,updated_at=CURRENT_TIMESTAMP,
        status=CASE WHEN status='pending' THEN 'cancelled' ELSE status END
        WHERE user_id=? AND goal_id=?`,
        id,
      );
      if (goal.current_amount) await moveGoal(id, -goal.current_amount);
      await r.goals.update(id, { deleted_at: today });
    },
  };
}
