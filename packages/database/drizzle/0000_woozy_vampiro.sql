CREATE TABLE `conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`archived_at` integer
);
--> statement-breakpoint
CREATE INDEX `conversations_updated_at_idx` ON `conversations` (`updated_at`);--> statement-breakpoint
CREATE TABLE `generation_events` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`job_id` text NOT NULL,
	`sequence` integer NOT NULL,
	`type` text NOT NULL,
	`payload_json` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`job_id`) REFERENCES `generation_jobs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `generation_events_conversation_sequence_uq` ON `generation_events` (`conversation_id`,`sequence`);--> statement-breakpoint
CREATE INDEX `generation_events_job_idx` ON `generation_events` (`job_id`);--> statement-breakpoint
CREATE TABLE `generation_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`assistant_message_id` text NOT NULL,
	`attempt_of_job_id` text,
	`status` text NOT NULL,
	`stage` text NOT NULL,
	`mode` text NOT NULL,
	`request_json` text NOT NULL,
	`engine_id` text,
	`engine_job_id` text,
	`progress_json` text,
	`error_code` text,
	`error_message` text,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`finished_at` integer,
	`cancel_requested_at` integer,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assistant_message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`attempt_of_job_id`) REFERENCES `generation_jobs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `generation_jobs_status_created_at_idx` ON `generation_jobs` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `generation_jobs_conversation_idx` ON `generation_jobs` (`conversation_id`);--> statement-breakpoint
CREATE TABLE `messages` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `messages_conversation_created_at_idx` ON `messages` (`conversation_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `model_installations` (
	`id` text PRIMARY KEY NOT NULL,
	`engine_id` text NOT NULL,
	`model_id` text NOT NULL,
	`manifest_json` text NOT NULL,
	`install_status` text NOT NULL,
	`local_path` text,
	`bytes_on_disk` integer DEFAULT 0 NOT NULL,
	`last_health_check_at` integer,
	`benchmark_json` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `model_installations_engine_model_uq` ON `model_installations` (`engine_id`,`model_id`);--> statement-breakpoint
CREATE TABLE `references` (
	`id` text PRIMARY KEY NOT NULL,
	`original_name` text NOT NULL,
	`mime_type` text NOT NULL,
	`sha256` text NOT NULL,
	`duration_seconds` real NOT NULL,
	`original_path` text NOT NULL,
	`normalised_path` text NOT NULL,
	`created_at` integer NOT NULL,
	`trashed_at` integer
);
--> statement-breakpoint
CREATE INDEX `references_sha256_idx` ON `references` (`sha256`);--> statement-breakpoint
CREATE TABLE `tags` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tags_name_uq` ON `tags` (`name`);--> statement-breakpoint
CREATE TABLE `track_tags` (
	`track_id` text NOT NULL,
	`tag_id` text NOT NULL,
	PRIMARY KEY(`track_id`, `tag_id`),
	FOREIGN KEY (`track_id`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `tracks` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`title` text NOT NULL,
	`wav_path` text NOT NULL,
	`mp3_path` text NOT NULL,
	`duration_seconds` real NOT NULL,
	`genre` text,
	`bpm` integer,
	`key` text,
	`time_signature` text,
	`composition_type` text NOT NULL,
	`generation_mode` text NOT NULL,
	`reference_id` text,
	`seed` integer,
	`engine_id` text NOT NULL,
	`model_id` text NOT NULL,
	`parameters_json` text NOT NULL,
	`waveform_peaks_json` text NOT NULL,
	`is_favourite` integer DEFAULT false NOT NULL,
	`play_count` integer DEFAULT 0 NOT NULL,
	`last_played_at` integer,
	`created_at` integer NOT NULL,
	`trashed_at` integer,
	FOREIGN KEY (`job_id`) REFERENCES `generation_jobs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reference_id`) REFERENCES `references`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tracks_job_uq` ON `tracks` (`job_id`);--> statement-breakpoint
CREATE INDEX `tracks_created_at_idx` ON `tracks` (`created_at`);--> statement-breakpoint
CREATE INDEX `tracks_trashed_at_idx` ON `tracks` (`trashed_at`);--> statement-breakpoint
CREATE INDEX `tracks_is_favourite_idx` ON `tracks` (`is_favourite`);