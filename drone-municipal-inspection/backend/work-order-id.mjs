const dateFormatter = new Intl.DateTimeFormat("en", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function datedIdDateKey(date = new Date()) {
  const parts = Object.fromEntries(
    dateFormatter
      .formatToParts(date)
      .filter(({ type }) => ["year", "month", "day"].includes(type))
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.year}${parts.month}${parts.day}`;
}

// Callers must hold a SQLite write transaction while allocating an ID.
export function nextDatedId(db, prefix, table, date = new Date()) {
  const dateKey = datedIdDateKey(date);
  const scope = `${prefix}:${dateKey}`;
  const suffixStart = prefix.length + 11;
  const existing = db
    .prepare(`
      SELECT COALESCE(MAX(CAST(substr(id, ${suffixStart}) AS INTEGER)), 0) AS value
      FROM ${table}
      WHERE id GLOB ?
    `)
    .get(`${prefix}-${dateKey}-[0-9]*`);
  const initialValue = Number(existing.value) + 1;
  const row = db
    .prepare(`
      INSERT INTO id_counters (scope, value)
      VALUES (?, ?)
      ON CONFLICT(scope) DO UPDATE SET value = MAX(value + 1, excluded.value)
      RETURNING value
    `)
    .get(scope, initialValue);
  return `${prefix}-${dateKey}-${String(row.value).padStart(3, "0")}`;
}

export function nextWorkOrderId(db, date = new Date()) {
  return nextDatedId(db, "WO", "work_orders", date);
}
