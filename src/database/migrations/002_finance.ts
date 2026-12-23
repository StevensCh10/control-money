export const financeSchema = `
CREATE TABLE recurring_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  category_id TEXT NOT NULL,
  card_id TEXT,
  description TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount > 0),
  type TEXT NOT NULL CHECK(type IN ('expense','income')),
  payment_method TEXT NOT NULL CHECK(payment_method IN ('credit','debit','pix','cash')),
  frequency TEXT NOT NULL CHECK(frequency IN ('weekly','monthly','yearly')),
  start_date TEXT NOT NULL,
  end_date TEXT CHECK(end_date >= start_date),
  next_occurrence TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','cancelled')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TEXT,
  UNIQUE(user_id,id),
  CHECK((payment_method='credit') = (card_id IS NOT NULL)),
  FOREIGN KEY(user_id,category_id) REFERENCES categories(user_id,id),
  FOREIGN KEY(user_id,card_id) REFERENCES cards(user_id,id)
) STRICT;

ALTER TABLE transactions ADD COLUMN recurring_id TEXT REFERENCES recurring_transactions(id);
ALTER TABLE transactions ADD COLUMN occurrence_date TEXT;
CREATE UNIQUE INDEX occurrence_once ON transactions(recurring_id, occurrence_date);
CREATE INDEX recurring_due ON recurring_transactions(user_id,status,next_occurrence);
CREATE TRIGGER occurrence_owner BEFORE INSERT ON transactions
WHEN NEW.recurring_id IS NOT NULL AND (NEW.occurrence_date IS NULL OR NOT EXISTS
  (SELECT 1 FROM recurring_transactions WHERE id=NEW.recurring_id AND user_id=NEW.user_id))
BEGIN SELECT RAISE(ABORT, 'Invalid occurrence'); END;
CREATE TRIGGER occurrence_immutable BEFORE UPDATE OF recurring_id, occurrence_date, user_id ON transactions
BEGIN SELECT RAISE(ABORT, 'Immutable transaction origin'); END;

CREATE UNIQUE INDEX goal_owner ON goals(user_id,id);
CREATE TABLE goal_movements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  goal_id TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount <> 0),
  date TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(user_id,goal_id) REFERENCES goals(user_id,id)
) STRICT;
CREATE INDEX goal_history ON goal_movements(user_id,goal_id,date);
`;
