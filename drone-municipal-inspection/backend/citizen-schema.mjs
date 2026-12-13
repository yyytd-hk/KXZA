export function migrateCitizen(db) {
  const usersSchema = db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'users'").get().sql;
  if (!usersSchema.includes("'citizen'")) {
    // Disable FK actions while replacing the table; restore them before serving requests.
    db.exec("PRAGMA foreign_keys = OFF");
    try {
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE users_citizen_migration (
          id TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE,
          name TEXT NOT NULL, department TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('leader', 'operations', 'field', 'citizen')),
          field_position TEXT CHECK (field_position IN ('pilot', 'rectifier') OR field_position IS NULL),
          password_hash TEXT NOT NULL, salt TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        INSERT INTO users_citizen_migration
          SELECT id, username, name, department, role, field_position, password_hash, salt,
                 status, created_at, updated_at FROM users;
        DROP TABLE users;
        ALTER TABLE users_citizen_migration RENAME TO users;
        COMMIT;
      `);
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    } finally {
      db.exec("PRAGMA foreign_keys = ON");
    }
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS citizen_reports (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), request_key TEXT NOT NULL,
      category TEXT NOT NULL, description TEXT NOT NULL, location TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending','processing','supplement','rejected','duplicate','completed')),
      internal_note TEXT NOT NULL DEFAULT '', work_order_id TEXT UNIQUE REFERENCES work_orders(id),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(user_id, request_key)
    );
    CREATE INDEX IF NOT EXISTS citizen_queue ON citizen_reports(status, updated_at);
    CREATE TABLE IF NOT EXISTS citizen_report_history (
      id INTEGER PRIMARY KEY, report_id TEXT NOT NULL REFERENCES citizen_reports(id),
      status TEXT NOT NULL, message TEXT NOT NULL, request_key TEXT,
      created_at TEXT NOT NULL, UNIQUE(report_id, request_key)
    );
    CREATE TABLE IF NOT EXISTS citizen_report_photos (
      id TEXT PRIMARY KEY, report_id TEXT NOT NULL REFERENCES citizen_reports(id),
      mime_type TEXT NOT NULL, content BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS citizen_photos_by_report ON citizen_report_photos(report_id);
    CREATE TABLE IF NOT EXISTS citizen_rewards (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, pickup TEXT NOT NULL,
      cost INTEGER NOT NULL CHECK(cost > 0), stock INTEGER NOT NULL CHECK(stock >= 0),
      active INTEGER NOT NULL CHECK(active IN (0,1))
    );
    CREATE TABLE IF NOT EXISTS citizen_redemptions (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), request_key TEXT NOT NULL,
      reward_id TEXT NOT NULL REFERENCES citizen_rewards(id), reward_name TEXT NOT NULL,
      pickup TEXT NOT NULL, cost INTEGER NOT NULL, status TEXT NOT NULL
        CHECK(status IN ('pending','collected','cancelled')),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(user_id, request_key)
    );
    CREATE TABLE IF NOT EXISTS citizen_points (
      id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
      delta INTEGER NOT NULL, kind TEXT NOT NULL, reference TEXT NOT NULL, created_at TEXT NOT NULL,
      UNIQUE(kind, reference)
    );
    CREATE INDEX IF NOT EXISTS citizen_points_by_user ON citizen_points(user_id, id);
    CREATE TABLE IF NOT EXISTS citizen_settings (
      id INTEGER PRIMARY KEY CHECK(id = 1), report_reward INTEGER NOT NULL CHECK(report_reward BETWEEN 0 AND 10000)
    );
    INSERT OR IGNORE INTO citizen_settings VALUES (1, 10);

    DROP TRIGGER IF EXISTS citizen_work_order_verified;
    CREATE TRIGGER citizen_work_order_verified
    AFTER UPDATE OF board_column ON work_orders
    WHEN NEW.board_column = 'closed' AND OLD.board_column <> 'closed' AND NEW.review_decision = 'PASS'
    BEGIN
      INSERT INTO citizen_report_history (report_id, status, message, created_at)
        SELECT id, 'completed',
               COALESCE(NULLIF(NEW.review_comment, ''), '感谢反馈，感谢您对市政巡检运营组的工作支持。'),
               NEW.updated_at
        FROM citizen_reports WHERE work_order_id = NEW.id AND status = 'processing';
      INSERT INTO citizen_points (user_id, delta, kind, reference, created_at)
        SELECT user_id, report_reward, 'report', citizen_reports.id, NEW.updated_at
        FROM citizen_reports JOIN citizen_settings ON citizen_settings.id = 1
        WHERE work_order_id = NEW.id AND status = 'processing' AND report_reward > 0;
      INSERT INTO notifications (id, audience_user_id, type, title, message, resource_type, resource_id, created_at)
        SELECT lower(hex(randomblob(16))), user_id, 'citizen_report', '群众上报已办结',
               COALESCE(NULLIF(NEW.review_comment, ''), '感谢反馈，感谢您对市政巡检运营组的工作支持。'),
               'citizen_report', id, NEW.updated_at
        FROM citizen_reports WHERE work_order_id = NEW.id AND status = 'processing';
      UPDATE citizen_reports SET status = 'completed', updated_at = NEW.updated_at
        WHERE work_order_id = NEW.id AND status = 'processing';
    END;
  `);

  const reportColumns = db.prepare("PRAGMA table_info(citizen_reports)").all();
  if (!reportColumns.some((column) => column.name === "assigned_department")) {
    db.exec("ALTER TABLE citizen_reports ADD COLUMN assigned_department TEXT");
  }
}
