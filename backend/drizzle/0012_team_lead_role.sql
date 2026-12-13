UPDATE "workspace_roles"
SET
  "name" = 'Team Lead',
  "description" = 'Works under a manager; can lead assigned team members, oversee tasks, projects, and sprints'
WHERE "is_system" = true
  AND "name" = 'Supervisor'
  AND NOT EXISTS (
    SELECT 1 FROM "workspace_roles" r2
    WHERE r2."workspace_id" = "workspace_roles"."workspace_id"
      AND lower(r2."name") = 'team lead'
  );--> statement-breakpoint
UPDATE "workspace_roles"
SET "permissions" = (
  SELECT coalesce(jsonb_agg(DISTINCT p), '[]'::jsonb)
  FROM jsonb_array_elements_text("permissions" || '["members:assign_role"]'::jsonb) AS p
)
WHERE "is_system" = true AND "name" = 'Manager';
