export const investmentSchema = `
CREATE TABLE IF NOT EXISTS investments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  goal_id TEXT NOT NULL,
  description TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount <> 0),
  date TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','completed','cancelled')),
  next_date TEXT,
  parent_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TEXT,
  UNIQUE(user_id,id),
  UNIQUE(parent_id,date),
  CHECK(next_date IS NULL OR (amount > 0 AND parent_id IS NULL AND next_date > date)),
  FOREIGN KEY(user_id,goal_id) REFERENCES goals(user_id,id),
  FOREIGN KEY(user_id,parent_id) REFERENCES investments(user_id,id)
) STRICT;
`;
