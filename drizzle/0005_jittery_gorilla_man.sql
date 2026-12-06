CREATE TABLE `saved_founders` (
	`user_id` integer NOT NULL,
	`founder_id` integer NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`founder_id`) REFERENCES `founders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `saved_founders_user_id_idx` ON `saved_founders` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `saved_founders_user_id_founder_id_unique` ON `saved_founders` (`user_id`,`founder_id`);