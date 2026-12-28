CREATE TABLE "eye_test_decks" (
	"id" text PRIMARY KEY NOT NULL,
	"definition" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "eye_test_entries" (
	"user_id" uuid NOT NULL,
	"deck_id" text NOT NULL,
	"position" integer NOT NULL,
	"question" integer NOT NULL,
	"waited_minutes" integer,
	"answer" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "eye_test_entries_pkey" PRIMARY KEY("user_id","deck_id","position"),
	CONSTRAINT "eye_test_entries_order" CHECK ("eye_test_entries"."position" >= 0 AND "eye_test_entries"."question" >= 0),
	CONSTRAINT "eye_test_entries_kind" CHECK (("eye_test_entries"."waited_minutes" IS NULL) <> ("eye_test_entries"."answer" IS NULL)),
	CONSTRAINT "eye_test_entries_waited" CHECK ("eye_test_entries"."waited_minutes" > 0)
);
--> statement-breakpoint
CREATE TABLE "eye_test_questions" (
	"deck_id" text NOT NULL,
	"number" integer NOT NULL,
	"coin" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"rule" text NOT NULL,
	"market_cost" double precision NOT NULL,
	"bars" "bytea" NOT NULL,
	CONSTRAINT "eye_test_questions_pkey" PRIMARY KEY("deck_id","number")
);
--> statement-breakpoint
ALTER TABLE "eye_test_entries" ADD CONSTRAINT "eye_test_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eye_test_entries" ADD CONSTRAINT "eye_test_entries_deck_id_eye_test_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."eye_test_decks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eye_test_questions" ADD CONSTRAINT "eye_test_questions_deck_id_eye_test_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."eye_test_decks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "eye_test_entries_answer_uq" ON "eye_test_entries" USING btree ("user_id","deck_id","question") WHERE "eye_test_entries"."answer" IS NOT NULL;