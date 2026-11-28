CREATE TABLE `monitor_devices` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`key_hash` text NOT NULL,
	`name` text NOT NULL,
	`created` integer NOT NULL,
	`last_seen` integer,
	`tasks_seen` integer,
	`active_tasks` text
);
--> statement-breakpoint
CREATE INDEX `monitor_devices_user` ON `monitor_devices` (`user_id`,`created`);