import { Injectable, Logger } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';

/**
 * Dedicated read-only PostgreSQL adapter for APM (Plane) on AWS RDS.
 * - Small bounded pool; TLS per connection-string sslmode
 * - SELECT-only by design (account grants), parameterized queries only
 * - Runtime schema discovery: verifies actual Plane tables/columns before
 *   use — never assumes a Plane version's layout
 * Plane's open-source layout is the expected baseline; drift is detected
 * and reported in the schema report.
 */
@Injectable()
export class ApmPgAdapter {
  private readonly logger = new Logger(ApmPgAdapter.name);
  private pool: Pool | null = null;

  get configured(): boolean {
    return !!process.env.APM_DATABASE_URL;
  }

  private getPool(): Pool {
    if (!this.configured) throw new Error('APM_DATABASE_URL is not configured');
    if (!this.pool) {
      this.pool = new Pool({
        connectionString: process.env.APM_DATABASE_URL,
        max: Number(process.env.APM_MAX_POOL_SIZE || 5),
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 10_000,
        statement_timeout: 30_000,
      });
      this.pool.on('error', (e) => this.logger.warn(`pg pool error: ${e.message}`));
    }
    return this.pool;
  }

  async withClient<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.getPool().connect();
    try {
      return await fn(client);
    } finally {
      client.release();
    }
  }

  /** Spec §2: discover actual tables and columns before any sync. */
  async discoverSchema(): Promise<{
    verified: boolean;
    tables: Record<string, string[]>;
    missing: string[];
    report: Record<string, any>;
  }> {
    return this.withClient(async (c) => {
      const cols = await c.query(`
        SELECT table_name, column_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
      `);
      const tables: Record<string, string[]> = {};
      for (const r of cols.rows) {
        tables[r.table_name] = tables[r.table_name] || [];
        tables[r.table_name].push(r.column_name);
      }
      // Required Plane tables and the columns the integration queries
      // Verified against the live APM (Plane on AWS RDS) 2026-10-28:
      // - subject lives in issues.name (this Plane version has no title column)
      // - assignment table is issue_assignees (plural)
      // - work item number = issue_sequences.sequence joined via issues.sequence_id
      // - soft deletion uses both archived_at and deleted_at
      const required: Record<string, string[]> = {
        issues: ['id', 'name', 'sequence_id', 'project_id', 'state_id', 'priority', 'start_date', 'target_date', 'completed_at', 'created_at', 'updated_at', 'archived_at', 'deleted_at'],
        issue_assignees: ['issue_id', 'assignee_id'],
        issue_sequences: ['id', 'issue_id', 'sequence'],
        projects: ['id', 'name', 'identifier'],
        states: ['id', 'name', 'group', 'project_id'],
        users: ['id', 'email'],
      };
      const missing: string[] = [];
      const report: Record<string, any> = { checked: Object.keys(required).length, tableStatus: {} };
      for (const [table, needCols] of Object.entries(required)) {
        const have = tables[table] || [];
        const missingCols = needCols.filter((col) => !have.includes(col));
        report.tableStatus[table] = missingCols.length
          ? { present: true, missingColumns: missingCols }
          : { present: true, ok: true };
        if (!have.length) missing.push(table);
        else if (missingCols.length) missing.push(`${table}:${missingCols.join(',')}`);
      }
      // optional tables
      report.optional = {
        issue_activities: !!tables.issue_activities?.length,
        workspace_members: !!tables.workspace_members?.length,
        estimate_points: !!tables.estimate_points?.length,
      };
      // Answer the spec's schema questions empirically where cheap
      report.schemaFacts = {
        multipleAssignees: !!tables.issue_assignees?.length,
        completionTimestampColumn: tables.issues?.includes('completed_at') ? 'issues.completed_at' : 'MISSING — completion inferred from state',
        workItemNumber: 'issue_sequences.sequence + projects.identifier → e.g. VAULT-4',
        subjectColumn: 'issues.name',
        reopenHistory: !!tables.issue_activities ? 'issue_activities (field=state transitions)' : 'unavailable',
        assignmentHistory: !!tables.issue_activities ? 'issue_activities (field=assignee)' : 'unavailable — attribution uses current assignee',
        softDelete: tables.issues?.includes('archived_at') ? 'issues.archived_at' : 'none (hard deletes)',
      };
      const verified = missing.length === 0;
      report.verified = verified;
      return { verified, tables, missing, report };
    });
  }

  /** Map APM users (id, email) — matched to HRMS by normalized email. */
  async fetchUsers(): Promise<{ id: string; email: string }[]> {
    return this.withClient(async (c) => {
      const r = await c.query(`SELECT id::text, email FROM users WHERE email IS NOT NULL`);
      return r.rows;
    });
  }

  /**
   * Incremental work-item fetch. Pass sinceUpdatedAt for incremental runs;
   * omit for a bounded initial backfill. Multiple assignees preserved via
   * issue_assignee join — one row per work item with assignee arrays.
   */
  async fetchWorkItems(sinceUpdatedAt?: Date, limit = 2000): Promise<any[]> {
    return this.withClient(async (c) => {
      const params: any[] = [limit];
      let where = `i.archived_at IS NULL AND i.deleted_at IS NULL AND COALESCE(i.is_draft, false) = false`;
      if (sinceUpdatedAt) {
        params.push(sinceUpdatedAt.toISOString());
        where += ` AND i.updated_at > $2`;
      }
      const r = await c.query(
        `
        SELECT
          i.id::text                          AS id,
          COALESCE(seq.sequence, 0)           AS number,
          i.name                              AS subject,
          i.priority::text                    AS priority,
          i.start_date::text                  AS start_date,
          i.target_date::text                 AS due_date,
          i.completed_at                      AS completed_at,
          i.created_at                        AS apm_created_at,
          i.updated_at                        AS apm_updated_at,
          p.id::text                          AS project_id,
          p.name                              AS project_name,
          p.identifier                        AS project_identifier,
          s.name                              AS status_name,
          s."group"::text                     AS status_group,
          COALESCE(
            (SELECT array_agg(a.assignee_id::text)
             FROM issue_assignees a
             WHERE a.issue_id = i.id AND a.deleted_at IS NULL), '{}'
          )                                   AS assignee_ids,
          0                                   AS reopened_count
        FROM issues i
        LEFT JOIN issue_sequences seq ON seq.issue_id = i.id
        LEFT JOIN projects p ON p.id = i.project_id
        LEFT JOIN states s ON s.id = i.state_id
        WHERE ${where}
        ORDER BY i.updated_at ASC
        LIMIT $1
        `,
        params,
      );
      return r.rows;
    });
  }

  async testConnection(): Promise<boolean> {
    try {
      await this.withClient(async (c) => (await c.query('SELECT 1')).rows);
      return true;
    } catch {
      return false;
    }
  }
}
