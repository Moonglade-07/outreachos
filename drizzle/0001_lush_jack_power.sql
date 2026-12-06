ALTER TABLE `startups` ADD `domain` text NOT NULL;--> statement-breakpoint
ALTER TABLE `startups` ADD `team_size` text;--> statement-breakpoint
CREATE UNIQUE INDEX `startups_domain_unique` ON `startups` (`domain`);--> statement-breakpoint
CREATE UNIQUE INDEX `founders_startup_id_name_unique` ON `founders` (`startup_id`,`name`);