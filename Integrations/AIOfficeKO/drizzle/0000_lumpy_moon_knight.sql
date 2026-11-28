CREATE TABLE `monitor_accounts` (
	`user_id` text NOT NULL,
	`slot` text NOT NULL,
	`label` text NOT NULL,
	`syncKey` text,
	`used` real,
	`reset` integer,
	`observed` integer,
	PRIMARY KEY(`user_id`, `slot`)
);
--> statement-breakpoint
CREATE TABLE `monitor_sources` (
	`user_id` text NOT NULL,
	`source_key` text NOT NULL,
	`seen` integer NOT NULL,
	`windows` text NOT NULL,
	PRIMARY KEY(`user_id`, `source_key`)
);
--> statement-breakpoint
CREATE TABLE `monitor_tasks` (
	`user_id` text NOT NULL,
	`id` text NOT NULL,
	`slot` text NOT NULL,
	`title` text NOT NULL,
	`state` text NOT NULL,
	`updated` integer NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`user_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `monitor_tasks_state` ON `monitor_tasks` (`user_id`,`state`,`updated`);