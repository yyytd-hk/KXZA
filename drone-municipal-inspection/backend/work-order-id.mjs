const dateFormatter = new Intl.DateTimeFormat("en", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function workOrderDateKey(date = new Date()) {
  const parts = Object.fromEntries(
    dateFormatter
      .formatToParts(date)
      .filter(({ type }) => ["year", "month", "day"].includes(type))
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.year}${parts.month}${parts.day}`;
}

// Callers must hold a SQLite write transaction while allocating an ID.
export function nextWorkOrderId(db, date = new Date()) {
  const dateKey = workOrderDateKey(date);
  const scope = `work_order:${dateKey}`;
  const existing = db
    .prepare(`
      SELECT COALESCE(MAX(CAST(substr(id, 13) AS INTEGER)), 0) AS value
      FROM work_orders
      WHERE id GLOB ?
    `)
    .get(`WO-${dateKey}-[0-9]*`);
  const initialValue = Number(existing.value) + 1;
  const row = db
    .prepare(`
      INSERT INTO id_counters (scope, value)
      VALUES (?, ?)
      ON CONFLICT(scope) DO UPDATE SET value = MAX(value + 1, excluded.value)
      RETURNING value
    `)
    .get(scope, initialValue);
  return `WO-${dateKey}-${String(row.value).padStart(3, "0")}`;
}
