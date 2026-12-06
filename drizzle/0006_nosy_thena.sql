ALTER TABLE `outreach` ADD `user_id` integer NOT NULL REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `outreach` ADD `founder_id` integer NOT NULL REFERENCES founders(id);--> statement-breakpoint
ALTER TABLE `outreach` ADD `sent_at` text;--> statement-breakpoint
ALTER TABLE `outreach` ADD `followup_due_at` text;--> statement-breakpoint
ALTER TABLE `outreach` ADD `is_demo` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `outreach_user_id_status_idx` ON `outreach` (`user_id`,`status`);