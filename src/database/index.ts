import type { SQLiteDatabase } from 'expo-sqlite';
import { CATEGORIES } from '../finance';
import { initialSchema } from './migrations/001_initial';
import { financeSchema } from './migrations/002_finance';
import { incomeSchema } from './migrations/004_income';
import { monthlySchema } from './migrations/005_monthly';
import { investmentSchema } from './migrations/006_investments';

export async function initializeDatabase(db: SQLiteDatabase, uuid: () => string) {
  await db.execAsync('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  await db.withTransactionAsync(async () => {
    const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    if (!version || version.user_version > 7) throw new Error('Versão do banco incompatível');
    if (version.user_version === 0) await seed(db, uuid);
    if (version.user_version < 2) {
      await db.execAsync(financeSchema);
      await db.execAsync('PRAGMA user_version = 2');
    }
    if (version.user_version < 3) {
      await db.execAsync(`
        CREATE TABLE legacy_import (
          source TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
          imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        ) STRICT;
        ALTER TABLE transactions ADD COLUMN legacy_method TEXT;
        PRAGMA user_version = 3;
      `);
    }
    if (version.user_version < 4) {
      await db.execAsync(incomeSchema);
      await db.execAsync('PRAGMA user_version = 4');
    }
    if (version.user_version < 5) {
      await db.execAsync(monthlySchema);
      await db.execAsync('PRAGMA user_version = 5');
    }
    if (version.user_version < 6) {
      await db.execAsync(investmentSchema);
      await db.execAsync('PRAGMA user_version = 6');
    }
    if (version.user_version < 7) {
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS user_setup (
          user_id TEXT PRIMARY KEY REFERENCES users(id),
          step INTEGER NOT NULL DEFAULT 0 CHECK(step BETWEEN 0 AND 5),
          reference TEXT
        ) STRICT;
        CREATE TRIGGER IF NOT EXISTS setup_new_user AFTER INSERT ON users
        BEGIN INSERT INTO user_setup(user_id) VALUES(NEW.id); END;
        INSERT OR IGNORE INTO user_setup(user_id,step)
        SELECT id, CASE WHEN initial_balance<>0 OR EXISTS(SELECT 1 FROM cards WHERE user_id=users.id)
          OR EXISTS(SELECT 1 FROM transactions WHERE user_id=users.id)
          OR EXISTS(SELECT 1 FROM goals WHERE user_id=users.id)
          THEN 5 ELSE 0 END FROM users;
        PRAGMA user_version = 7;
      `);
    }
  });
}

async function seed(db: SQLiteDatabase, uuid: () => string) {
  await db.execAsync(initialSchema);
  const userId = uuid();
  await db.runAsync('INSERT INTO users (id) VALUES (?)', userId);
  for (const category of CATEGORIES) {
    await db.runAsync(
      'INSERT INTO categories (id, user_id, name, color, is_default) VALUES (?, ?, ?, ?, 1)',
      uuid(),
      userId,
      category.name,
      category.color,
    );
  }
}
