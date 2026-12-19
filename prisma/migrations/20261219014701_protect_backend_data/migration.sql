BEGIN;

DO $$
DECLARE
  app_schema name := current_schema();
  app_tables text[] := ARRAY[
    'user_profile', 'profile_skill', 'profile_interest', 'profile_evidence',
    'cv_document', 'competition', 'team', 'team_membership', 'recruitment_post',
    'recruitment_post_skill', 'application', 'chat_request', 'conversation',
    'team_conversation', 'direct_conversation', 'message', 'notification', 'idempotency_record'
  ];
  app_table text;
  client_roles text;
BEGIN
  -- The stock PostgreSQL CI database has no Supabase roles.
  SELECT concat_ws(', ', 'PUBLIC', string_agg(quote_ident(rolname), ', '))
    INTO client_roles
    FROM pg_roles
    WHERE rolname IN ('anon', 'authenticated', 'service_role');

  -- Prisma's shadow database can replay migrations without the history table.
  IF to_regclass(format('%I._prisma_migrations', app_schema)) IS NOT NULL THEN
    app_tables := array_append(app_tables, '_prisma_migrations');
  END IF;

  FOREACH app_table IN ARRAY app_tables LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', app_schema, app_table);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE %I.%I FROM %s', app_schema, app_table, client_roles);
  END LOOP;

  EXECUTE format('REVOKE EXECUTE ON FUNCTION %I.multition_search_fold(text) FROM %s', app_schema, client_roles);
END $$;

COMMIT;
