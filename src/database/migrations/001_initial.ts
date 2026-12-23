// Valores monetários em centavos. A fatura identifica o cartão de cada compra.
export const initialSchema = `
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TEXT,
  name TEXT,
  initial_balance INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'BRL'
) STRICT;

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TEXT,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  icon TEXT,
  type TEXT NOT NULL DEFAULT 'both' CHECK(type IN ('income','expense','both')),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
  UNIQUE(user_id,id)
) STRICT;

CREATE TABLE cards (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TEXT,
  name TEXT NOT NULL,
  brand TEXT NOT NULL,
  last_four TEXT NOT NULL CHECK(last_four GLOB '[0-9][0-9][0-9][0-9]'),
  credit_limit INTEGER NOT NULL CHECK(credit_limit >= 0),
  closing_day INTEGER NOT NULL CHECK(closing_day BETWEEN 1 AND 31),
  due_day INTEGER NOT NULL CHECK(due_day BETWEEN 1 AND 31),
  color TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
  UNIQUE(user_id,id)
) STRICT;

CREATE TABLE invoices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TEXT,
  card_id TEXT NOT NULL,
  reference_month TEXT NOT NULL,
  closing_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  paid_at TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed','paid')),
  UNIQUE(user_id,id),
  FOREIGN KEY(user_id,card_id) REFERENCES cards(user_id,id)
) STRICT;

CREATE TABLE transactions (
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
  payment_method TEXT NOT NULL CHECK(payment_method IN ('pix','cash','debit','credit')),
  date TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','completed','cancelled')),
  installment_group TEXT,
  installment_number INTEGER,
  installment_total INTEGER,
  CHECK((payment_method = 'credit') = (invoice_id IS NOT NULL)),
  CHECK((installment_group IS NULL AND installment_number IS NULL AND installment_total IS NULL)
      OR (installment_group IS NOT NULL AND invoice_id IS NOT NULL AND installment_number IS NOT NULL
          AND installment_total IS NOT NULL AND installment_number BETWEEN 1 AND installment_total)),
  FOREIGN KEY(user_id,category_id) REFERENCES categories(user_id,id),
  FOREIGN KEY(user_id,invoice_id) REFERENCES invoices(user_id,id)
) STRICT;

CREATE TABLE goals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TEXT,
  name TEXT NOT NULL,
  target_amount INTEGER NOT NULL CHECK(target_amount > 0),
  current_amount INTEGER NOT NULL DEFAULT 0 CHECK(current_amount >= 0),
  target_date TEXT,
  icon TEXT,
  color TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','completed','cancelled'))
) STRICT;

CREATE UNIQUE INDEX active_invoice_month ON invoices(card_id, reference_month) WHERE deleted_at IS NULL;
CREATE INDEX transactions_by_date ON transactions(user_id, date);
CREATE INDEX transactions_by_invoice ON transactions(user_id, invoice_id);
`;
