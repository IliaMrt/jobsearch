-- Extend CRM statuses for the job-search kanban workflow.
-- Existing: applied | skipped | maybe
-- Added: interview | offer | rejected_ext | withdrawn

ALTER TABLE job_actions DROP CONSTRAINT IF EXISTS job_actions_status_check;

ALTER TABLE job_actions
    ADD CONSTRAINT job_actions_status_check
    CHECK (
        status IS NULL
        OR status IN (
            'applied',
            'skipped',
            'maybe',
            'interview',
            'offer',
            'rejected_ext',
            'withdrawn'
        )
    );
