ALTER TABLE `generation_jobs` ADD `user_message_id` text REFERENCES messages(id);--> statement-breakpoint
ALTER TABLE `generation_jobs` ADD `kind` text DEFAULT 'generation' NOT NULL;--> statement-breakpoint
ALTER TABLE `generation_jobs` ADD `result_json` text;