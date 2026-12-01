-- Studio-only collaboration notes on a page. Never sent to readers.
CREATE TABLE "page_notes" (
    "id" BIGSERIAL NOT NULL,
    "page_id" BIGINT NOT NULL,
    "author_id" TEXT NOT NULL,
    "author_name" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "page_notes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "page_notes_page_id_idx" ON "page_notes"("page_id");

ALTER TABLE "page_notes" ADD CONSTRAINT "page_notes_page_id_fkey" FOREIGN KEY ("page_id") REFERENCES "pages"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- Supabase exposes public tables through its REST API. With row level security
-- on and no policies, only the server (table owner) can read or write notes.
ALTER TABLE "page_notes" ENABLE ROW LEVEL SECURITY;
