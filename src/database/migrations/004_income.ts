// SQLite exige recriar a tabela para remover NOT NULL da forma de pagamento.
export const incomeSchema = `
CREATE TABLE transactions_v4 (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TEXT,
  category_id TEXT NOT NULL,
  invoice_id TEXT,
  description TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount > 0),
  type TEXT NOT NULL CHECK(type IN ('income','expense')),
  payment_method TEXT CHECK(payment_method IN ('pix','cash','debit','credit')),
  date TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','completed','cancelled')),
  installment_group TEXT,
  installment_number INTEGER,
  installment_total INTEGER,
  recurring_id TEXT REFERENCES recurring_transactions(id),
  occurrence_date TEXT,
  legacy_method TEXT,
  CHECK(type = 'income' OR payment_method IS NOT NULL),
  CHECK((payment_method IS 'credit') = (invoice_id IS NOT NULL)),
  CHECK((installment_group IS NULL AND installment_number IS NULL AND installment_total IS NULL)
      OR (installment_group IS NOT NULL AND invoice_id IS NOT NULL AND installment_number IS NOT NULL
          AND installment_total IS NOT NULL AND installment_number BETWEEN 1 AND installment_total)),
  FOREIGN KEY(user_id,category_id) REFERENCES categories(user_id,id),
  FOREIGN KEY(user_id,invoice_id) REFERENCES invoices(user_id,id)
) STRICT;

INSERT INTO transactions_v4 (id, user_id, created_at, updated_at, deleted_at, category_id, invoice_id, description, amount, type, payment_method, date, status, installment_group, installment_number, installment_total, recurring_id, occurrence_date, legacy_method)
SELECT id, user_id, created_at, updated_at, deleted_at, category_id, invoice_id, description, amount, type, payment_method, date, status, installment_group, installment_number, installment_total, recurring_id, occurrence_date, legacy_method FROM transactions;
DROP TABLE transactions;
ALTER TABLE transactions_v4 RENAME TO transactions;
CREATE INDEX transactions_by_date ON transactions(user_id, date);
CREATE INDEX transactions_by_invoice ON transactions(user_id, invoice_id);
CREATE UNIQUE INDEX occurrence_once ON transactions(recurring_id, occurrence_date);

CREATE TRIGGER occurrence_owner BEFORE INSERT ON transactions
WHEN NEW.recurring_id IS NOT NULL AND (NEW.occurrence_date IS NULL OR NOT EXISTS
  (SELECT 1 FROM recurring_transactions WHERE id=NEW.recurring_id AND user_id=NEW.user_id))
BEGIN SELECT RAISE(ABORT, 'Invalid occurrence'); END;
CREATE TRIGGER occurrence_immutable BEFORE UPDATE OF recurring_id, occurrence_date, user_id ON transactions
BEGIN SELECT RAISE(ABORT, 'Immutable transaction origin'); END;
`;
