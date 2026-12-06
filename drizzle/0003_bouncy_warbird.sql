CREATE TABLE `founder_embeddings` (
	`founder_id` integer PRIMARY KEY NOT NULL,
	`vector` text NOT NULL,
	`model` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`founder_id`) REFERENCES `founders`(`id`) ON UPDATE no action ON DELETE cascade
);
