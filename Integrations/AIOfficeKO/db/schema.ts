import { index, integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const accounts = sqliteTable("monitor_accounts", {
  user: text("user_id").notNull(),
  slot: text("slot").notNull(),
  label: text("label").notNull(),
  syncKey: text("syncKey"),
  used: real("used"),
  reset: integer("reset"),
  observed: integer("observed"),
}, table => [primaryKey({ columns: [table.user, table.slot] })]);

export const tasks = sqliteTable("monitor_tasks", {
  user: text("user_id").notNull(),
  id: text("id").notNull(),
  slot: text("slot").notNull(),
  title: text("title").notNull(),
  state: text("state").notNull(),
  updated: integer("updated").notNull(),
  revision: integer("revision").notNull().default(0),
}, table => [primaryKey({ columns: [table.user, table.id] }), index("monitor_tasks_state").on(table.user, table.state, table.updated)]);

export const snapshots = sqliteTable("monitor_sources", {
  user: text("user_id").notNull(),
  key: text("source_key").notNull(),
  seen: integer("seen").notNull(),
  windows: text("windows").notNull(),
}, table => [primaryKey({ columns: [table.user, table.key] })]);

export const devices = sqliteTable("monitor_devices", {
  id: text("id").primaryKey(),
  user: text("user_id").notNull(),
  keyHash: text("key_hash").notNull(),
  name: text("name").notNull(),
  created: integer("created").notNull(),
  lastSeen: integer("last_seen"),
  tasksSeen: integer("tasks_seen"),
  activeTasks: text("active_tasks"),
}, table => [index("monitor_devices_user").on(table.user, table.created)]);
