-- Optional functional category on repo_lineage rows (kernel, boot, gpu, drivers, app, tools, reference).
ALTER TABLE repo_lineage ADD COLUMN category TEXT NOT NULL DEFAULT '';
