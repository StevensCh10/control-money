const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const ts = require('typescript');

// Usa o mesmo SQL e os mesmos serviços do app com SQLite em memória no Node 24.
require.extensions['.ts'] = (mod, file) =>
  mod._compile(
    ts.transpile(require('node:fs').readFileSync(file, 'utf8'), {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    }),
    file,
  );
const { initializeDatabase } = require('../src/database/index.ts');
const { importLegacy, snapshot, record, reviseBill } = require('../src/database/mobile.ts');

test('editar recorrência em Cartões muda apenas as próximas cobranças', async (t) => {
  const { run, entry, setDay, session } = await setup(t);
  const id = await run((f) => f.schedule({ ...entry, frequency: 'monthly', start_date: entry.date }));
  const before = await run(snapshot);
  const change = {
    type: 'expense',
    description: 'Assinatura',
    category: 'Casa',
    amount: 89.9,
    date: '2027-02-15',
    paymentMethod: 'Pix',
  };
  await run((f) => reviseBill(f, id, change));
  const after = await session()(snapshot);
  assert.equal(after.recurringBills[0].nextDate, change.date);
  assert.equal(after.recurringBills[0].paymentMethod, 'Pix');
  assert.equal(after.transactions[0].amount, before.transactions[0].amount);
  assert.equal(after.transactions[0].cardId, before.transactions[0].cardId);
  setDay('2027-02-14');
  assert.equal((await run(snapshot)).transactions.length, 1);
  setDay('2027-02-15');
  const result = await run(snapshot);
  assert.equal(result.transactions.length, 2);
  assert.equal(result.transactions[0].amount, 89.9);
  assert.equal(result.transactions[0].cardId, undefined);
  assert.equal(result.transactions[0].pending, true);
  assert.equal(result.recurringBills[0].nextDate, '2027-03-15');
});
const { INITIAL_CARDS, INITIAL_TRANSACTIONS } = require('../src/finance.ts');
const { parseGoalAmount } = require('../src/finance.ts');
const { cashflow, wealth } = require('../src/database/cashflow.ts');

test('primeira abertura, retomada, conclusão e revisão preservam o perfil local', async (t) => {
  const { db, run, session } = await setup(t);
  const user = await run((f) => f.profile());
  assert.equal((await run(snapshot)).step, 0);
  await run((f) => f.setStep(2));
  assert.equal((await session()(snapshot)).step, 2);
  await run((f) => f.setStep(5));
  await initializeDatabase(db, randomUUID);
  assert.equal((await session()(snapshot)).step, 5);
  await run((f) => f.setStep(0));
  assert.equal((await run((f) => f.profile())).id, user.id);
  assert.equal((await run(snapshot)).cards.length, 1);
});

test('referência dia 23 mantém histórico e desconta a fatura só no pagamento dia 25', async (t) => {
  const { run, session, setDay, entry } = await setup(t);
  setDay('2026-12-23');
  const card = await run((f) =>
    f.saveCard({
      name: 'PicPay',
      brand: 'Visa',
      last_four: '1234',
      color: '#fff',
      closing_day: 19,
      due_day: 25,
      credit_limit: 100000,
    }),
  );
  await run((f) => f.setBalance(500000, '2026-12-23'));
  const pix = {
    type: 'expense',
    paymentMethod: 'Pix',
    description: 'Mercado',
    category: 'Alimentação',
    date: '2026-12-20',
  };
  await run((f) => record(f, pix, 200, 1, false));
  await run((f) =>
    record(f, { ...pix, type: 'income', category: 'Salário', date: '2026-12-05' }, 3000, 1, false),
  );
  await run((f) => f.create({ ...entry, card_id: card, date: '2026-12-18', amount: 6000 }));
  const bill = (await run((f) => f.invoices(card)))[0];
  assert.equal(bill.due_date, '2026-12-25');
  const view = await viewMonth(session());
  assert.equal(view.available, 500000);
  assert.equal(view.income, 300000);
  assert.equal(view.expenses, 20000);
  assert.equal(view.forecast[0].balance, 494000);
  setDay('2026-12-24');
  await run((f) => record(f, { ...pix, date: '2026-12-24' }, 100, 1, false));
  assert.equal((await viewMonth(run)).available, 490000);
  setDay('2026-12-25');
  await run((f) => f.pay(bill.id, 6000));
  assert.equal((await run((f) => f.balance())).available, 484000);
  assert.equal((await viewMonth(run)).forecast[0].balance, 484000);
  setDay('2027-01-01');
  assert.equal((await viewMonth(run)).opening, 484000);
});

test('movimentos do mesmo dia, pendências, ajuste posterior e referência futura', async (t) => {
  const { run, session } = await setup(t);
  const pix = {
    type: 'expense',
    paymentMethod: 'Pix',
    description: 'Pix',
    category: 'Casa',
    date: '2027-01-05',
  };
  await run((f) => record(f, pix, 100, 1, false));
  await run((f) => f.setBalance(500000, pix.date));
  await run((f) => record(f, { ...pix, included: true }, 80, 1, false));
  const [id] = await run((f) => record(f, { ...pix, included: false }, 40, 1, false));
  await run((f) => record(f, { ...pix, pending: true }, 10, 1, false));
  assert.equal((await viewMonth(session())).available, 496000);
  assert.equal((await viewMonth(run)).forecast[0].balance, 495000);
  await run((f) => record(f, { ...pix, included: true }, 40, 1, false, id));
  assert.equal((await run((f) => f.balance())).available, 500000);
  await run((f) => f.setBalance(600000, pix.date));
  await assert.rejects(run((f) => f.setBalance(0, '2027-01-06')));
  assert.equal((await viewMonth(run)).available, 600000);
});

test('aporte, resgate e quitação de fatura preservam patrimônio líquido', async (t) => {
  const { run, entry, session } = await setup(t);
  await run((f) => f.updateProfile({ initial_balance: 500000 }));
  const goalId = await run((f) => f.setGoal({ name: 'Reserva', current: 200000, target: 300000 }));
  await run((f) => f.create({ ...entry, date: '2027-01-02', amount: 20000 }));
  const transfer = {
    kind: 'create',
    goalId,
    amount: 50000,
    description: 'Reserva',
    date: '2027-01-05',
    monthly: false,
    pending: false,
  };
  await run((f) => f.invest(transfer));
  const data = await session()(snapshot);
  const view = await viewMonth(run);
  assert.equal(view.available, 450000);
  assert.equal(view.invested, 50000);
  assert.equal(view.expenses, 0);
  assert.equal(data.goals[0].current, 250000);
  assert.equal(wealth(view.available, data.goals, data.plan.bills).net, 680000);
  await run((f) => f.invest({ ...transfer, amount: -10000 }));
  const after = await viewMonth(run);
  assert.equal(after.withdrawn, 10000);
  assert.equal(after.income, 0);
  assert.equal(after.available, 460000);
  await run((f) => f.pay(data.plan.bills[0].id));
  const paid = await run(snapshot);
  assert.equal(wealth((await viewMonth(run)).available, paid.goals, paid.plan.bills).net, 680000);
  await assert.rejects(run((f) => f.invest({ ...transfer, amount: -250000 })));
  assert.equal((await run(snapshot)).plan.investments.length, 2);
  assert.equal((await run((f) => f.balance())).available, 440000);
});

test('aportes mensais previstos só movem saldo após confirmação e não duplicam', async (t) => {
  const { run, setDay, session } = await setup(t);
  const goalId = await run((f) => f.setGoal({ name: 'Viagem', current: 0, target: 100000 }));
  const id = await run((f) =>
    f.invest({
      kind: 'create',
      goalId,
      amount: 10000,
      date: '2027-01-31',
      description: 'Viagem',
      pending: true,
      monthly: true,
    }),
  );
  assert.equal((await viewMonth(run)).available, 0);
  assert.deepEqual(
    (await viewMonth(run)).forecast.slice(0, 3).map((row) => row.balance),
    [-10000, -20000, -30000],
  );
  await assert.rejects(run((f) => f.invest({ kind: 'confirm', id })));
  setDay('2027-01-31');
  await run((f) => f.invest({ kind: 'confirm', id }));
  await assert.rejects(run((f) => f.invest({ kind: 'confirm', id })));
  setDay('2027-02-28');
  const rows = await session()((f) => f.investments());
  assert.equal(rows.length, 2);
  assert.equal(rows.find((row) => row.id === id).next_date, '2027-03-31');
  assert.equal((await viewMonth(run)).available, -10000);
  const feb = rows.find((row) => row.parent_id === id);
  await run((f) => f.invest({ kind: 'cancel', id: feb.id }));
  await run((f) => f.invest({ kind: 'stop', id }));
  setDay('2027-04-01');
  assert.equal((await run(snapshot)).goals[0].current, 10000);
  assert.equal((await viewMonth(run)).forecast[0].balance, -10000);
  await run((f) => f.removeGoal(goalId));
  assert.equal((await viewMonth(run)).available, -10000);
});

test('saldo inicial é substituído uma única vez e não gera receitas nem despesas', async (t) => {
  const { run, session } = await setup(t);
  await run((f) => f.updateProfile({ initial_balance: 125050 }));
  const reopened = session();
  const first = await viewMonth(reopened);
  assert.equal(first.opening, 125050);
  assert.ok(first.forecast.every((month) => month.balance === 125050 && !month.income && !month.expenses));
  await reopened((f) => f.updateProfile({ initial_balance: -5000 }));
  assert.equal((await viewMonth(reopened, 3)).available, -5000);
  assert.equal((await reopened(snapshot)).transactions.length, 0);
  await reopened((f) => f.updateProfile({ initial_balance: 0 }));
  assert.equal((await viewMonth(session())).opening, 0);
});

test('guardar R$ 4 mil, retirar ou excluir uma meta não altera caixa ou projeção', async (t) => {
  const { run } = await setup(t);
  await run((f) => f.updateProfile({ initial_balance: 12500 }));
  const before = await viewMonth(run);
  const balance = await run((f) => f.balance());
  const id = await run((f) => f.setGoal({ name: 'Viagem', current: 400000, target: 500000 }));
  assert.deepEqual(await viewMonth(run), before);
  assert.deepEqual(await run((f) => f.balance()), balance);
  await run((f) => f.moveGoal(id, -50000));
  assert.deepEqual(await viewMonth(run), before);
  await run((f) => f.removeGoal(id));
  assert.deepEqual(await viewMonth(run), before);
});
const { cycle } = require('../src/database/services/dates.ts');

test('prévia de fatura com fechamento dia 19 coincide com a compra salva na virada do ano', async (t) => {
  const { run, entry } = await setup(t);
  const card = await run((f) =>
    f.saveCard({
      name: 'PicPay',
      brand: 'Visa',
      last_four: '1234',
      credit_limit: 50000,
      closing_day: 19,
      due_day: 26,
      color: '#19362F',
    }),
  );
  for (const day of [18, 19, 23]) {
    const date = '2027-12-' + day;
    const preview = cycle(date, 19, 26);
    assert.equal(preview.closing, day < 19 ? '2027-12-19' : '2028-01-19');
    const [id] = await run((f) => f.create({ ...entry, card_id: card, date, amount: 1000 }));
    const data = await run(snapshot);
    const row = data.transactions.find((item) => item.id === id);
    const bill = data.plan.bills.find((item) => item.id === row.invoiceId);
    assert.equal(bill.closing, preview.closing);
    assert.equal(bill.due, preview.due);
  }
});

test('corrige preço já salvo na assinatura sem duplicar ou alterar fatura paga', async (t) => {
  const { run, entry, card, setDay } = await setup(t);
  const id = await run((f) =>
    f.schedule({ ...entry, amount: 5000, start_date: entry.date, frequency: 'monthly' }),
  );
  const change = {
    type: 'expense',
    category: 'Casa',
    description: 'GPT',
    amount: 65,
    cardId: card,
    paymentMethod: 'Crédito',
    date: '2027-02-05',
  };
  await run((f) => reviseBill(f, id, change));
  const [charge] = (await run(snapshot)).transactions;
  assert.equal(charge.amount, 50);
  await run((f) => reviseBill(f, id, change, false, charge.id));
  const updated = await run(snapshot);
  assert.equal(updated.transactions.length, 1);
  assert.equal(updated.plan.bills[0].id, charge.invoiceId);
  assert.equal(updated.plan.bills[0].total, 6500);
  assert.equal((await run((f) => f.limit(card))).used, 6500);
  setDay('2027-02-06');
  await run((f) => f.pay(charge.invoiceId));
  await assert.rejects(
    run((f) => reviseBill(f, id, { ...change, amount: 70, date: '2027-03-05' }, false, charge.id)),
    /paga/,
  );
  assert.equal((await run(snapshot)).recurringBills[0].amount, 65);
  assert.equal((await run((f) => f.balance())).total, -6500);
});
async function viewMonth(run, offset = 0) {
  const { plan, cards, transactions } = await run(snapshot);
  return cashflow(plan, cards, transactions, offset);
}

test('saldo anterior, metas e projeção sem duplicar salário ou parcelas', async (t) => {
  const { run, entry, setDay } = await setup(t);
  await run((f) => f.updateProfile({ initial_balance: 5000 }));
  await run((f) =>
    f.create({ ...entry, date: '2026-12-28', amount: 1000, card_id: null, payment_method: 'pix' }),
  );
  await run((f) => f.setGoal({ name: 'Reserva', target: 30000, current: 2000 }));
  await run((f) =>
    record(
      f,
      { type: 'income', category: 'Salário', description: 'Salário', date: '2027-01-05', monthly: true },
      1000,
      1,
      false,
    ),
  );
  await run((f) => f.create({ ...entry, amount: 30000 }, 3));
  const jan = await viewMonth(run);
  assert.equal(jan.opening, 4000);
  assert.equal(jan.available, 104000);
  assert.equal(jan.forecast.length, 7);
  assert.deepEqual(
    jan.forecast.slice(0, 5).map((r) => r.balance),
    [104000, 194000, 284000, 374000, 474000],
  );
  assert.equal((await viewMonth(run, 2)).available, 284000);
  setDay('2027-02-06');
  const feb = await viewMonth(run);
  assert.equal(feb.available, 104000);
  assert.equal(feb.forecast[0].balance, 194000);
  assert.equal((await viewMonth(run, -1)).available, 104000);
});

test('pagamento atrasado sai no dia da confirmação e libera limite uma vez', async (t) => {
  const { run, entry, card, setDay } = await setup(t);
  await run((f) => f.create({ ...entry, date: '2027-01-04', amount: 2500 }));
  const [bill] = await run((f) => f.invoices());
  setDay('2027-02-03');
  assert.equal((await viewMonth(run)).forecast[0].balance, -2500);
  await assert.rejects(run((f) => f.pay(bill.id, 2499)));
  await run((f) => f.pay(bill.id, 2500));
  await assert.rejects(run((f) => f.pay(bill.id, 2500)));
  assert.equal((await viewMonth(run, -1)).available, 0);
  const current = await viewMonth(run);
  assert.equal(current.available, -2500);
  assert.equal(current.forecast[0].balance, -2500);
  assert.equal((await run((f) => f.limit(card))).used, 0);
});

test('assinatura no crédito entra na previsão pelo vencimento, inclusive após a virada do ano', async (t) => {
  const { run, entry, setDay } = await setup(t);
  setDay('2027-12-05');
  await run((f) => f.schedule({ ...entry, amount: 1990, start_date: '2027-12-05', frequency: 'monthly' }));
  const result = await viewMonth(run);
  assert.deepEqual(
    result.forecast.slice(0, 4).map((row) => row.balance),
    [0, -1990, -3980, -5970],
  );
  assert.equal((await run((f) => f.list())).length, 1);
});

test('metas aceitam reais e centavos, salvam ajustes sem alterar o saldo', async (t) => {
  const { run, session } = await setup(t);
  assert.equal(parseGoalAmount('1.200,50'), 120050);
  assert.equal(parseGoalAmount('85.05'), 8505);
  assert.ok(Number.isNaN(parseGoalAmount('-1')));
  assert.equal((await run(snapshot)).goals.length, 0);
  const draft = { name: 'Viagem', target: 120050, current: 8505 };
  const id = await run((f) => f.setGoal(draft));
  await run((f) => f.setGoal({ ...draft, id, name: 'Férias' }));
  assert.equal((await run((f) => f.history(id))).length, 1);
  await run((f) => f.setGoal({ ...draft, id, name: 'Férias', target: 10000, current: 10000 }));
  assert.equal((await run((f) => f.goals()))[0].status, 'completed');
  assert.equal((await run((f) => f.balance())).available, 0);
  await run((f) => f.setGoal({ ...draft, id, current: 5000 }));
  assert.deepEqual((await session()(snapshot)).goals, [{ ...draft, id, current: 5000 }]);
  assert.deepEqual(
    (await run((f) => f.history(id))).map((row) => row.amount),
    [-5000, 1495, 8505],
  );
  await run((f) => f.removeGoal(id));
  assert.equal((await run((f) => f.balance())).available, 0);
  assert.equal((await session()(snapshot)).goals.length, 0);
});

test('Cartões lista cada assinatura ativa uma vez, sem salários ou exemplos', async (t) => {
  const { run, entry, setDay } = await setup(t);
  assert.deepEqual((await run(snapshot)).recurringBills, []);
  const plan = {
    ...entry,
    description: 'ChatGPT',
    amount: 9990,
    frequency: 'monthly',
    start_date: entry.date,
  };
  const id = await run((f) => f.schedule(plan));
  await run((f) => f.schedule({ ...plan, type: 'income', payment_method: null, card_id: null }));
  setDay('2027-03-06');
  const bills = (await run(snapshot)).recurringBills;
  assert.equal(bills.length, 1);
  assert.equal(bills[0].title, 'ChatGPT');
  assert.equal(bills[0].amount, 99.9);
  assert.equal(bills[0].nextDate, '2027-04-05');
  await run((f) => f.changeSchedule(id, 'cancelled'));
  assert.deepEqual((await run(snapshot)).recurringBills, []);
});

test('migração de banco preenchido preserva os lançamentos e vínculos', async (t) => {
  const { db, run, entry } = await setup(t);
  const rule = await run((f) => f.schedule({ ...entry, start_date: entry.date, frequency: 'monthly' }));
  const before = await run((f) => f.list());
  db.execAsync('PRAGMA user_version=4');
  await initializeDatabase(db, randomUUID);
  assert.deepEqual(await run((f) => f.list()), before);
  assert.equal(before[0].recurring_id, rule);
  assert.deepEqual(db.getAllAsync('PRAGMA foreign_key_check'), []);
});

test('editar salário cria série sem duplicar e permite confirmar, reajustar e parar', async (t) => {
  const { run, session, setDay } = await setup(t);
  setDay('2027-01-31');
  const salary = { type: 'income', category: 'Salário', description: 'Salário', date: '2027-01-31' };
  const [id] = await run((f) => record(f, salary, 1200, 1, false));
  await run((f) => record(f, { ...salary, monthly: true }, 1500, 1, false, id));
  assert.equal((await run(snapshot)).transactions.length, 1);
  setDay('2027-02-28');
  const [feb] = (await session()(snapshot)).transactions;
  assert.equal(feb.pending, true);
  assert.equal(feb.nextDate, '2027-03-31');
  assert.equal((await run((f) => f.balance())).available, 150000);
  await run((f) => record(f, { ...feb, pending: false }, 1600, 1, false, feb.id, true));
  assert.equal((await run((f) => f.balance())).available, 310000);
  setDay('2027-03-31');
  const [march] = (await run(snapshot)).transactions;
  assert.equal(march.amount, 1600);
  await run((f) => record(f, { ...march, monthly: false }, 1600, 1, false, march.id));
  setDay('2027-05-31');
  assert.equal((await session()(snapshot)).transactions.length, 3);
});

test('compra sem vínculo com assinatura pode ser corrigida na própria fatura', async (t) => {
  const { run, card, session } = await setup(t);
  const item = {
    type: 'expense',
    category: 'Outros',
    description: 'GPT',
    date: '2027-01-05',
    paymentMethod: 'Crédito',
    cardId: card,
  };
  await run((f) => record(f, item, 80, 1, false));
  const before = await run(snapshot);
  const charge = before.transactions.find((row) => row.invoiceId === before.plan.bills[0].id);
  assert.equal(charge.recurringId, undefined);
  await run((f) => record(f, { ...item, monthly: false }, 99.9, 1, false, charge.id));
  const after = await session()(snapshot);
  assert.equal(after.plan.bills[0].id, charge.invoiceId);
  assert.equal(after.plan.bills[0].total, 9990);
  assert.equal(after.transactions.length, 1);
  assert.equal(after.recurringBills.length, 0);
});

test('edição de despesa preserva id e recalcula a fatura', async (t) => {
  const { run, card } = await setup(t);
  const purchase = {
    type: 'expense',
    category: 'Casa',
    description: 'Internet',
    date: '2027-01-05',
    paymentMethod: 'Crédito',
    cardId: card,
    monthly: true,
  };
  const [id] = await run((f) => record(f, purchase, 90, 1, false));
  await run((f) => record(f, purchase, 95, 1, false, id));
  assert.equal((await run((f) => f.invoices(card)))[0].total, 9500);
  assert.equal((await run(snapshot)).transactions[0].id, id);
});

test('salário sem forma de pagamento aumenta o saldo e não gera fatura', async (t) => {
  const { run, session } = await setup(t);
  const salary = { type: 'income', category: 'Salário', description: 'Salário', date: '2027-01-02' };
  await run((f) => record(f, salary, 2500, 1, false));
  const [row] = await session()((f) => f.list());
  assert.equal(row.payment_method, null);
  assert.equal(row.invoice_id, null);
  assert.equal((await run((f) => f.balance())).available, 250000);
  assert.equal((await run(snapshot)).transactions[0].paymentMethod, undefined);
  await assert.rejects(
    run((f) => record(f, { ...salary, type: 'expense' }, 10, 1, false)),
    /CHECK/,
  );
});

test('importa uma vez, preserva parcelas e remove apenas exemplos sem uso', async (t) => {
  const { db, run, session } = await setup(t);
  const parts = [1, 2].map((n) => ({
    ...INITIAL_TRANSACTIONS[2],
    id: 'legacy-' + n,
    description: 'Mesa (' + n + '/2)',
    amount: n === 1 ? 10.01 : 10.02,
    date: '2027-0' + n + '-02',
    installmentGroup: 'old',
    installmentNumber: n,
    installmentTotal: 2,
  }));
  const income = {
    ...INITIAL_TRANSACTIONS[0],
    id: 'my-income',
    date: '2027-01-01',
    paymentMethod: 'Crédito',
    cardId: 'card-main',
  };
  const read = async (key) =>
    JSON.stringify(key.includes('cards') ? INITIAL_CARDS : [...INITIAL_TRANSACTIONS, ...parts, income]);
  await run((f) => importLegacy(db, f, read, randomUUID));
  await session()((f) => importLegacy(db, f, () => assert.fail(), randomUUID));
  const data = await run(snapshot);
  assert.equal(data.cards.length, 2);
  assert.equal(data.transactions.length, 3);
  const [last, first, salary] = data.transactions;
  assert.equal(last.amount, 10.02);
  assert.equal(first.description, 'Mesa (1/2)');
  assert.equal(first.installmentGroup, last.installmentGroup);
  assert.equal(data.cards.find((c) => c.id === first.cardId).lastFour, '4821');
  assert.equal(salary.paymentMethod, 'Crédito');
  assert.equal((await run((f) => f.balance())).total, 400000);
  assert.equal((await run((f) => f.balance())).outstanding, 2003);
  await run((f) => record(f, { ...first, description: 'Café' }, 12.34, 2, false));
  assert.equal((await session()(snapshot)).transactions.length, 5);
});

test('falha de importação desfaz cartões e permite nova tentativa', async (t) => {
  const { db, run } = await setup(t);
  const cards = [{ ...INITIAL_CARDS[0], id: 'mine' }];
  const bad = [{ ...INITIAL_TRANSACTIONS[2], id: 'real', cardId: 'missing' }];
  await assert.rejects(
    run((f) =>
      importLegacy(db, f, async (key) => JSON.stringify(key.includes('cards') ? cards : bad), randomUUID),
    ),
  );
  assert.equal((await run(snapshot)).cards.length, 1);
  await run((f) =>
    importLegacy(db, f, async (key) => (key.includes('cards') ? JSON.stringify(cards) : null), randomUUID),
  );
  assert.equal((await run(snapshot)).cards.length, 2);
});
const { financeSession } = require('../src/database/services/index.ts');
const { initialSchema } = require('../src/database/migrations/001_initial.ts');

async function setup(t, upgrade = false) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  const db = {
    execAsync: (s) => sql.exec(s),
    runAsync: (s, ...args) => sql.prepare(s).run(...args),
    getFirstAsync: (s, ...args) => sql.prepare(s).get(...args),
    getAllAsync: (s, ...args) => sql.prepare(s).all(...args),
    async withTransactionAsync(fn) {
      sql.exec('BEGIN');
      try {
        await fn();
        sql.exec('COMMIT');
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
  if (upgrade)
    sql.exec(initialSchema + "INSERT INTO users(id,name) VALUES('old','Ana'); PRAGMA user_version=1;");
  await initializeDatabase(db, randomUUID);
  await initializeDatabase(db, randomUUID);
  const { id } = db.getFirstAsync('SELECT id FROM users');
  let day = '2027-01-05';
  const session = (user = id) => financeSession(db, user, randomUUID, () => day);
  const run = session();
  const [category] = await run((f) => f.categories());
  const card = await run((f) =>
    f.saveCard({
      name: 'A',
      brand: 'Visa',
      last_four: '0123',
      color: '#fff',
      credit_limit: 100000,
      closing_day: 5,
      due_day: 12,
    }),
  );
  const entry = {
    description: 'Compra',
    category_id: category?.id,
    amount: 100000,
    type: 'expense',
    payment_method: 'credit',
    card_id: card,
    date: day,
  };
  return { db, run, session, card, entry, setDay: (value) => (day = value) };
}

test('migração v1 preserva perfil e não recria registros', async (t) => {
  const { db, run } = await setup(t, true);
  assert.equal((await run((f) => f.profile())).name, 'Ana');
  assert.equal(db.getFirstAsync('PRAGMA user_version').user_version, 7);
  assert.deepEqual(db.getAllAsync('PRAGMA foreign_key_check'), []);
});

test('fechamento, limite, vencimento e pagamento integral único', async (t) => {
  const { run, card, entry, setDay } = await setup(t);
  await run((f) => f.updateProfile({ initial_balance: 200000 }));
  await run((f) => f.create(entry, 3));
  const bills = await run((f) => f.invoices(card));
  assert.deepEqual(
    bills.map((b) => b.total),
    [33334, 33333, 33333],
  );
  assert.equal(bills[2].due_date, '2027-02-12');
  assert.equal((await run((f) => f.limit(card))).available, 0);
  await assert.rejects(
    run((f) => f.create(entry)),
    /LIMIT/,
  );
  assert.equal((await run((f) => f.balance())).available, 200000);
  setDay('2027-02-13');
  assert.equal((await run((f) => f.invoices()))[2].overdue, 1);
  const pay = () => run((f) => f.pay(bills[2].id));
  const results = await Promise.allSettled([pay(), pay()]);
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal((await run((f) => f.limit(card))).available, 33333);
  assert.equal((await run((f) => f.balance())).available, 166667);
  assert.equal((await run((f) => f.dashboard())).current.expenses, 33333);
  const [first] = await run((f) => f.list({ invoice: bills[2].id }));
  await assert.rejects(
    run((f) => f.remove(first.id)),
    /paga/,
  );
});

test('recorrência sem fim, reabertura, pausa e alteração de valor', async (t) => {
  const { run, session, entry, setDay } = await setup(t);
  const id = await run((f) =>
    f.schedule({ ...entry, amount: 1000, frequency: 'monthly', start_date: '2027-01-31' }),
  );
  setDay('2027-03-31');
  await session()((f) => f.generate());
  assert.deepEqual(
    (await run((f) => f.list())).map((x) => x.date),
    ['2027-03-31', '2027-02-28', '2027-01-31'],
  );
  await run((f) => f.changeSchedule(id, 'paused'));
  setDay('2027-05-01');
  await run((f) => f.changeSchedule(id, 'active', 1500));
  setDay('2027-05-31');
  await run((f) => f.changeSchedule(id, 'cancelled'));
  setDay('2028-01-01');
  assert.deepEqual(
    (await run((f) => f.list())).map((x) => x.amount),
    [1500, 1000, 1000, 1000],
  );
});

test('receita pendente, reserva e resgate sem alterar patrimônio', async (t) => {
  const { run, entry } = await setup(t);
  await run((f) =>
    f.schedule({
      ...entry,
      card_id: null,
      type: 'income',
      payment_method: 'pix',
      start_date: entry.date,
      frequency: 'monthly',
    }),
  );
  const [row] = await run((f) => f.list({ method: 'pix' }));
  assert.equal((await run((f) => f.balance())).total, 0);
  await run((f) => f.confirm(row.id));
  const goal = await run((f) => f.saveGoal({ name: 'Viagem', target_amount: 30000 }));
  await run((f) => f.moveGoal(goal, 30000));
  assert.equal((await run((f) => f.goals()))[0].status, 'completed');
  assert.equal((await run((f) => f.balance())).available, 100000);
  await assert.rejects(run((f) => f.moveGoal(goal, -30001)));
  await run((f) => f.removeGoal(goal));
  assert.equal((await run((f) => f.history(goal))).length, 2);
  assert.equal((await run((f) => f.balance())).available, 100000);
});

test('isolamento entre perfis e rollback das parcelas', async (t) => {
  const { db, run, entry, session } = await setup(t);
  db.execAsync("INSERT INTO users(id) VALUES('other')");
  await assert.rejects(session('other')((f) => f.create(entry)));
  db.execAsync(
    "CREATE TRIGGER fail BEFORE INSERT ON transactions WHEN NEW.installment_number=2 BEGIN SELECT RAISE(ABORT,'falha'); END;",
  );
  await assert.rejects(
    run((f) => f.create(entry, 3)),
    /falha/,
  );
  assert.equal((await run((f) => f.list())).length, 0);
  assert.equal((await run((f) => f.invoices())).length, 0);
});

test('edição em grupo, antecipação e ajuste manual da fatura', async (t) => {
  const { run, entry, card } = await setup(t);
  const [id] = await run((f) => f.create(entry, 2));
  await assert.rejects(
    run((f) => f.editGroup(id, { ...entry, amount: 120000 }, 3)),
    /LIMIT/,
  );
  assert.equal((await run((f) => f.list())).length, 2);
  const ids = await run((f) => f.editGroup(id, { ...entry, amount: 120000 }, 3, true));
  await run((f) => f.moveToInvoice(ids.slice(1), '2027-02'));
  const bills = await run((f) => f.invoices(card));
  assert.equal(bills.find((b) => b.reference_month === '2027-02').total, 120000);
  assert.equal((await run((f) => f.limit(card))).available, -20000);
  await run((f) => f.remove(ids[0], true));
  assert.equal((await run((f) => f.invoices(card))).length, 0);
  assert.equal((await run((f) => f.limit(card))).used, 0);
});

test('despesa direta, histórico da categoria e comparativo mensal', async (t) => {
  const { run, entry, setDay } = await setup(t);
  const category_id = await run((f) => f.saveCategory({ name: 'Pet', type: 'expense', color: '#fff' }));
  const item = { ...entry, category_id, card_id: null, payment_method: 'cash' };
  const [id] = await run((f) => f.create(item));
  await run((f) => f.edit(id, { ...item, amount: 1200 }));
  await run((f) => f.deactivateCategory(category_id));
  setDay('2027-02-01');
  const report = await run((f) => f.dashboard());
  assert.equal(report.expenseChange, -1200);
  assert.equal(report.previous.byCategory[0].name, 'Pet');
  assert.equal(report.available, -1200);
});

test('recorrência anual em ano bissexto com término e edição isolada', async (t) => {
  const { run, entry, setDay } = await setup(t);
  await run((f) =>
    f.schedule({
      ...entry,
      frequency: 'yearly',
      amount: 100,
      start_date: '2028-02-29',
      end_date: '2032-02-29',
    }),
  );
  setDay('2033-03-01');
  const rows = await run((f) => f.list());
  assert.equal(rows.length, 5);
  assert.equal(rows[0].date, '2032-02-29');
  assert.equal(rows[1].date, '2031-02-28');
  await run((f) => f.edit(rows[0].id, { ...entry, date: rows[0].date, amount: 50 }));
  assert.equal((await run((f) => f.balance())).outstanding, 450);
});

const { readStatement, preview } = require('../src/features/import/csv.ts');
const { importStatement } = require('../src/database/mobile.ts');
test('CSV preserva saldo inicial, evita repetição e separa fatura', async (t) => {
  const { run, setDay, session } = await setup(t);
  setDay('2027-01-07');
  await run((f) => f.setBalance(500000, '2027-01-05'));
  const file = readStatement(
    require('node:fs').readFileSync('examples/picpay-exemplo.csv', 'utf8'),
    'picpay.csv',
  );
  const ref = (await run(snapshot)).plan.reference;
  const { candidates } = preview(file, [], ref);
  assert.equal(file.bank, 'PicPay');
  assert.deepEqual(
    candidates.map((c) => c.selected),
    [true, true, false, true, false],
  );
  const items = candidates.filter((c) => c.selected).map((c) => c.item);
  assert.equal(items[0].amount, 3000);
  assert.equal(items[1].paymentMethod, 'Pix');
  assert.equal(items[2].category, 'Transporte');
  await assert.rejects(run((f) => importStatement(f, [items[0], { ...items[1], amount: 0 }])));
  assert.equal((await run(snapshot)).transactions.length, 0);
  await run((f) => importStatement(f, items));
  assert.equal((await run((f) => f.balance())).available, 498410);
  const after = await session()(snapshot);
  assert.equal(after.transactions.length, 3);
  assert.ok(preview(file, after.transactions, ref).candidates.every((c) => !c.selected));
});
test('CSV genérico aceita ajuste, aspas e saldos e aponta datas inválidas', () => {
  const file = readStatement(
    'Quando,Texto,MontanteX\n2027-02-01,"Padaria, Centro",-23.50\n31/02/2027,Erro,11\n2027-02-02,Saldo final,15',
  );
  assert.throws(() => preview(file, []));
  file.mapping = { date: 0, description: 1, value: 2, direction: -1 };
  const p = preview(file, []);
  assert.equal(p.candidates[0].item.amount, 23.5);
  assert.equal(p.candidates[0].item.description, 'Padaria, Centro');
  assert.deepEqual(p.invalid, [2]);
  assert.equal(p.balances, 1);
});

test('CSV identificado como fatura pelo nome', () => {
  const csv = 'Data;Descrição;Valor\n01/01/2027;Uber;20,00';
  assert.equal(readStatement(csv, 'Fatura_PicPay.csv').invoice, true);
  assert.equal(readStatement(csv, 'extrato.csv').invoice, false);
});

test('CSV date,title,amount identifica compras no crédito sem depender do nome do arquivo', () => {
  const file = readStatement('date,title,amount\n2026-12-18,99app *99app,37.10\n2026-12-17,Pagamento recebido,-50.00');
  assert.equal(file.invoice, true);
  const card = { id: 'nu', closingDay: 20, dueDay: 28, lastFour: '1234' };
  const [ride, payment] = invoiceReview(file, card, [], []).candidates;
  assert.equal(ride.item.type, 'expense');
  assert.equal(ride.item.category, 'Transporte');
  assert.equal(ride.item.amount, 37.1);
  assert.equal(ride.item.cardId, card.id);
  assert.equal(payment.blocked, true);
  const account = readStatement('Data,Valor,Identificador,Descrição\n2026-12-18,37.10,abc,Pix recebido', 'Nubank.csv');
  assert.equal(account.invoice, false);
  assert.equal(preview(account, []).candidates[0].item.type, 'income');
});

test('Fatura com final do cartão e BOM mal decodificado separa cobranças e créditos', () => {
  const file = readStatement(
    'ï»¿Data;Descricao;Valor;Categoria;Final do cartao\n2026-12-16;DROGASIL;108,95;Compras a vista;1234\n2026-12-17;Estorno;-10,00;Estorno;1234',
  );
  assert.equal(file.invoice, true);
  assert.equal(file.mapping.date, 0);
  const [purchase, credit] = preview(file, []).candidates;
  assert.equal(purchase.item.paymentMethod, 'Crédito');
  assert.equal(purchase.item.amount, 108.95);
  assert.equal(purchase.item.category, 'Saúde');
  assert.equal(credit.item.type, 'income');
});

const { matchCard, invoiceReview } = require('../src/features/import/csv.ts');
test('Fatura CSV vincula ao cartão, mantém caixa até pagamento e detecta reimportação', async (t) => {
  const { run, setDay, session } = await setup(t);
  setDay('2026-12-23');
  const id = await run((f) =>
    f.saveCard({
      name: 'PicPay',
      brand: 'Visa',
      last_four: '1234',
      color: '#fff',
      closing_day: 19,
      due_day: 25,
      credit_limit: 100000,
    }),
  );
  await run((f) => f.setBalance(500000, '2026-12-23'));
  const file = readStatement(
    'Data;Descricao;Valor;Categoria;Final do cartao\n2026-12-16;DROGASIL;108,95;Compras a vista;1234\n2026-10-05;Loja 03/10;20,00;Parcelado;1234\n2026-11-25;Pagamento de fatura;500,00;Pagamento;1234\n2026-12-02;Estorno;-10,00;Estorno;1234',
  );
  const before = await run(snapshot);
  const card = matchCard(file, before.cards);
  assert.equal(card.id, id);
  assert.equal(matchCard(file, [card, card]), undefined);
  const review = invoiceReview(file, card, [], []);
  assert.equal(review.closing, '2026-12-19');
  assert.match(review.candidates[1].warning, /Parcela 3\/10/);
  assert.deepEqual(
    review.candidates.map((c) => c.selected),
    [true, true, false, false],
  );
  const items = review.candidates.filter((c) => c.selected).map((c) => c.item);
  await run((f) => importStatement(f, items));
  const data = await session()(snapshot);
  assert.equal(data.plan.bills.length, 1);
  const [bill] = data.plan.bills;
  assert.equal(bill.total, 12895);
  const open = await viewMonth(run);
  assert.equal(open.monthlyOutflows, 12895);
  assert.equal(open.unpaidBills, 12895);
  assert.equal(open.available, 500000);
  assert.equal(open.forecast[0].expenses, 12895);
  assert.equal((await viewMonth(run, 1)).monthlyOutflows, 0);
  assert.equal(bill.due, '2026-12-25');
  assert.equal((await run((f) => f.limit(id))).used, 12895);
  assert.equal((await run((f) => f.balance())).available, 500000);
  assert.ok(
    invoiceReview(file, card, data.transactions, data.plan.bills).candidates.every((c) => !c.selected),
  );
  await run((f) => f.pay(bill.id));
  assert.equal((await run((f) => f.balance())).available, 487105);
  const paid = await viewMonth(run);
  assert.equal(paid.monthlyOutflows, 12895);
  assert.equal(paid.unpaidBills, 0);
  assert.equal(paid.available, 487105);
  await assert.rejects(
    run((f) => importStatement(f, items)),
    /paga/,
  );
});
test('Fatura com finais diferentes exige escolha e respeita fechamento manual', () => {
  const file = readStatement(
    'Data;Descricao;Valor;Final do cartao\n2026-12-23;Loja;30;1234\n2027-02-24;B;30;5678\n2026-12-23;Loja;30;1234',
  );
  const card = { id: 'a', lastFour: '1234', closingDay: 19, dueDay: 5 };
  assert.equal(matchCard(file, [card]), undefined);
  const review = invoiceReview(file, card, [], []);
  assert.equal(review.due, '2027-02-05');
  assert.deepEqual(
    review.candidates.map((c) => c.selected),
    [true, false, false],
  );
  assert.equal(review.candidates[1].blocked, true);
  assert.equal(invoiceReview(file, card, [], [], '2027-02').candidates[0].item.invoiceMonth, '2027-02');
});

test('CSV reúne cartão virtual, cancelado e compras sem final na mesma fatura', () => {
  const file = readStatement([
    'Data;Descricao;Valor;Final do cartao',
    '2026-12-10;A;30;1234',
    '2026-12-12;B;50;5678',
    '2026-12-13;C;20;',
    '2026-12-14;Pagamento;100;5678',
    '2026-12-12;B;50;5678',
  ].join('\n'));
  const card = { id: 'atual', lastFour: '9999', closingDay: 19, dueDay: 25 };
  const review = invoiceReview(file, card, [], [], '2026-12', true);
  const selected = review.candidates.filter(c => c.selected);
  assert.deepEqual(selected.map(c => c.sourceLastFour), ['1234', '5678', undefined]);
  assert.ok(selected.every(c => c.item.cardId === 'atual' && c.item.invoiceMonth === '2026-12'));
  assert.equal(review.candidates[3].blocked, true);
  assert.match(review.candidates[4].warning, /duplicidade/);
});

test('Corridas de mesmo valor só correspondem uma vez por data, descrição e fatura', () => {
  const card = { id: 'nu', closingDay: 20, dueDay: 27, lastFour: '3476' };
  const bill = { id: 'dez', cardId: 'nu', closing: '2026-12-20', due: '2026-12-27' };
  const file = readStatement([
    'date,title,amount',
    '2026-12-01,99app *99app,4.10',
    '2026-12-01,99app *99app,4.10',
    '2026-12-02,99app *99app,4.10',
    '2026-12-01,Uber,4.10',
  ].join('\n'));
  const review = (existing) => invoiceReview(file, card, existing, [bill]).candidates;
  const rows = review([]);
  assert.match(rows[1].warning, /registro 1/);
  assert.equal(rows[1].blocked, false);
  const saved = { ...rows[0].item, invoiceId: bill.id };
  const partial = review([saved]);
  assert.deepEqual(partial.map(c => c.selected), [false, true, true, true]);
  assert.equal(partial[0].blocked, false);
  assert.match(partial[0].warning, /Já existe/);
  assert.deepEqual(review([saved, saved]).map(c => c.selected), [false, false, true, true]);
});

test('Duas corridas de R$ 4,10 permanecem no dia 09 da prévia até reabrir o SQLite', async (t) => {
  const { run, session } = await setup(t);
  await run(f => f.saveCard({
    name: 'Nubank', brand: 'Visa', last_four: '3476', color: '#fff',
    closing_day: 20, due_day: 27, credit_limit: 100000,
  }));
  const [card] = (await run(snapshot)).cards;
  for (const day of ['2026-12-09', '09/12/2026', '2026-12-09T23:55:00-03:00']) {
    const line = day + ',99app *99app,4.10';
    const file = readStatement(['date,title,amount', line, line].join('\n'));
    const { candidates } = invoiceReview(file, card, [], []);
    assert.deepEqual(candidates.map(c => c.item.date), ['2026-12-09', '2026-12-09']);
    if (day === '2026-12-09') {
      // O usuário incluiu também a segunda corrida na revisão.
      await run(f => importStatement(f, candidates.map(c => c.item)));
    }
  }
  const saved = await session()(snapshot);
  assert.deepEqual(saved.transactions.map(t => t.date), ['2026-12-09', '2026-12-09']);
  assert.equal(saved.plan.bills[0].total, 820);
});

test('A data da compra tem prioridade sobre a data de processamento na fatura', () => {
  const file = readStatement(
    'Data de processamento;Descrição;Valor;Data da compra\n10/12/2026;99app;4,10;09/12/2026',
    'fatura.csv',
  );
  assert.equal(file.mapping.date, 3);
  assert.equal(preview(file, []).candidates[0].item.date, '2026-12-09');
});
