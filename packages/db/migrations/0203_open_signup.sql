CREATE TABLE "signup_choices" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "signup_choices_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"open" boolean NOT NULL,
	"chosen_at" timestamp with time zone DEFAULT now() NOT NULL
);
