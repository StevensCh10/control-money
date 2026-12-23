import { incomeSchema } from './004_income';

// Recria também a tabela filha para manter as chaves estrangeiras ativas durante a migração.
export const monthlySchema = `
ALTER TABLE recurring_transactions RENAME TO old_schedules;
CREATE TABLE recurring_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  category_id TEXT NOT NULL,
  card_id TEXT,
  description TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount > 0),
  type TEXT NOT NULL CHECK(type IN ('expense','income')),
  payment_method TEXT CHECK(payment_method IN ('credit','debit','pix','cash')),
  frequency TEXT NOT NULL CHECK(frequency IN ('weekly','monthly','yearly')),
  start_date TEXT NOT NULL,
  end_date TEXT CHECK(end_date >= start_date),
  next_occurrence TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','cancelled')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TEXT,
  UNIQUE(user_id,id),
  CHECK(type='income' OR payment_method IS NOT NULL),
  CHECK((payment_method IS 'credit') = (card_id IS NOT NULL)),
  FOREIGN KEY(user_id,category_id) REFERENCES categories(user_id,id),
  FOREIGN KEY(user_id,card_id) REFERENCES cards(user_id,id)
) STRICT;


INSERT INTO recurring_transactions SELECT * FROM old_schedules;
${incomeSchema}
DROP TABLE old_schedules;
CREATE INDEX recurring_due ON recurring_transactions(user_id,status,next_occurrence);
DROP TRIGGER occurrence_immutable;
CREATE TRIGGER occurrence_immutable BEFORE UPDATE OF recurring_id, occurrence_date, user_id ON transactions
WHEN OLD.recurring_id IS NOT NULL OR NEW.user_id != OLD.user_id OR NEW.occurrence_date IS NULL
  OR NOT EXISTS (SELECT 1 FROM recurring_transactions WHERE id=NEW.recurring_id AND user_id=NEW.user_id)
BEGIN SELECT RAISE(ABORT, 'Invalid transaction origin'); END;
`;
