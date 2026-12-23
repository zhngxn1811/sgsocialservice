CREATE TABLE "training_directory_freshness" (
	"id" boolean PRIMARY KEY DEFAULT true,
	"changed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "training_directory_freshness_singleton" CHECK ("id")
);
--> statement-breakpoint
CREATE FUNCTION note_training_directory_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO training_directory_freshness (id, changed_at)
  VALUES (true, clock_timestamp())
  ON CONFLICT (id) DO UPDATE SET changed_at =
    greatest(training_directory_freshness.changed_at, excluded.changed_at);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER training_directory_visibility_changed
AFTER INSERT OR DELETE ON hidden_training_courses
FOR EACH ROW EXECUTE FUNCTION note_training_directory_change();
--> statement-breakpoint
CREATE TRIGGER training_directory_course_published
AFTER INSERT ON training_courses FOR EACH ROW
WHEN (NEW.status = 'published')
EXECUTE FUNCTION note_training_directory_change();
--> statement-breakpoint
CREATE TRIGGER training_directory_course_changed
AFTER UPDATE ON training_courses FOR EACH ROW
WHEN ((OLD.status = 'published' OR NEW.status = 'published') AND OLD IS DISTINCT FROM NEW)
EXECUTE FUNCTION note_training_directory_change();
--> statement-breakpoint
CREATE TRIGGER training_directory_course_deleted
AFTER DELETE ON training_courses FOR EACH ROW
WHEN (OLD.status = 'published')
EXECUTE FUNCTION note_training_directory_change();
