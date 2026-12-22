const express = require('express');
const { sql, getPool } = require('../config/database');

const router = express.Router();
const workflowStages = {
  1: 'EOI Request',
  2: 'Receipt & Intake',
  3: 'EOI Analyst Review (E&B)',
  4: 'Auto-approval (where eligible)',
  5: 'Medical Underwriting Review',
  6: 'Code Decision & Notify'
};
const workflowStatuses = new Set(['Completed', 'In Progress', 'Pending', 'Rejected']);
const decisionActions = new Set(['Approve', 'Close', 'Follow Up', 'Send to Underwriting']);

function parseUserId(value) {
  if (value == null || value === '') return null;
  const userId = Number(value);
  if (!Number.isSafeInteger(userId) || userId < 1) {
    const error = new Error('Invalid assigned user');
    error.status = 400;
    throw error;
  }
  return userId;
}

async function insertDecision(transaction, applicationId, action, reason, reviewerId) {
  if (!reason) return;
  await new sql.Request(transaction)
    .input('ApplicationId', sql.BigInt, applicationId)
    .input('RecommendedAction', sql.NVarChar(40), action)
    .input('DecisionReason', sql.NVarChar(sql.MAX), reason)
    .input('ReviewerId', sql.NVarChar(200), reviewerId || null)
    .query(`
      INSERT INTO dbo.EOI_Decisions (
        application_id, recommended_action, decision_reason,
        is_final, reviewer_id, reviewed_at, created_at
      )
      VALUES (
        @ApplicationId, @RecommendedAction, @DecisionReason,
        0, @ReviewerId, SYSUTCDATETIME(), SYSUTCDATETIME()
      )
    `);
}

router.get('/health/database', async (req, res, next) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query('SELECT 1 AS connected');
    res.json({ status: 'connected', result: result.recordset[0].connected });
  } catch (error) {
    next(error);
  }
});

router.get('/users', async (req, res, next) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT user_id, username, display_name, email, user_role
      FROM dbo.App_Users
      WHERE is_active = 1
      ORDER BY display_name, username
    `);
    res.json(result.recordset);
  } catch (error) {
    next(error);
  }
});

async function listApplications(req, res, next) {
  try {
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 25)));
    const search = String(req.query.search || '').trim();
    const pool = await getPool();
    const request = pool.request()
      .input('Search', sql.NVarChar, search ? `%${search}%` : null)
      .input('Offset', sql.Int, (page - 1) * pageSize)
      .input('PageSize', sql.Int, pageSize);
    const result = await request.query(`
      SELECT application_id,case_id,first_name,last_name,member_id,group_id,division_id,class_id,
             product,current_amount,requested_amount,received_date
      FROM dbo.EOI_Applications
      WHERE @Search IS NULL OR case_id LIKE @Search OR first_name LIKE @Search OR last_name LIKE @Search
         OR member_id LIKE @Search OR CONVERT(NVARCHAR(100),group_id) LIKE @Search
      ORDER BY application_id DESC
      OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY
    `);
    const count = await request.query(`
      SELECT COUNT(*) AS total FROM dbo.EOI_Applications
      WHERE @Search IS NULL OR case_id LIKE @Search OR first_name LIKE @Search OR last_name LIKE @Search
         OR member_id LIKE @Search OR CONVERT(NVARCHAR(100),group_id) LIKE @Search
    `);
    res.json({ items: result.recordset, page, pageSize, total: count.recordset[0].total });
  } catch (error) {
    next(error);
  }
}

router.get('/applications', listApplications);
router.get('/dashboard/summary', async (req, res, next) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT
        (SELECT COUNT(*) FROM dbo.EOI_Applications) AS totalApplications,
        (SELECT COUNT(*) FROM dbo.EOI_Workflow WHERE status=N'Pending') AS pendingApplications,
        (SELECT COUNT(*) FROM dbo.EOI_Underwriting_AI) AS underwritingReferrals,
        (SELECT COUNT(*) FROM dbo.EOI_Decisions WHERE is_final=0) AS awaitingDecisions
    `);
    res.json(result.recordset[0]);
  } catch (error) {
    next(error);
  }
});

router.get('/applications/:id', async (req, res, next) => {
  try {
    const pool = await getPool();
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid application id' });
    const result = await pool.request()
      .input('ApplicationId', sql.BigInt, id)
      .query(`
        SELECT a.*,
          (SELECT COUNT(*) FROM dbo.EOI_Rule_Results r WHERE r.application_id=a.application_id) AS ruleResultCount
        FROM dbo.EOI_Applications a WHERE a.application_id=@ApplicationId
      `);
    if (!result.recordset.length) return res.status(404).json({ error: 'Application not found' });
    res.json(result.recordset[0]);
  } catch (error) {
    next(error);
  }
});

router.get('/applications/:id/workflow', async (req, res, next) => {
  try {
    const applicationId = Number(req.params.id);
    if (!Number.isSafeInteger(applicationId) || applicationId < 1) {
      const error = new Error('Invalid application id');
      error.status = 400;
      throw error;
    }

    const pool = await getPool();
    const result = await pool.request()
      .input('ApplicationId', sql.BigInt, applicationId)
      .query(`
        WITH RankedWorkflow AS (
          SELECT
            w.workflow_id,
            w.application_id,
            w.stage_number,
            w.stage_name,
            w.status,
            w.assigned_to,
            w.started_at,
            w.completed_at,
            w.updated_at,
            ROW_NUMBER() OVER (
              PARTITION BY w.application_id
              ORDER BY w.stage_number DESC, w.updated_at DESC, w.workflow_id DESC
            ) AS latest_rank
          FROM dbo.EOI_Workflow w
          WHERE w.application_id = @ApplicationId
        )
        SELECT
          rw.workflow_id,
          rw.application_id,
          rw.stage_number,
          rw.stage_name,
          rw.status,
          rw.assigned_to,
          u.display_name AS assigned_user,
          rw.started_at,
          rw.completed_at,
          rw.updated_at,
          CASE WHEN rw.latest_rank = 1 THEN 1 ELSE 0 END AS is_latest
        FROM RankedWorkflow rw
        LEFT JOIN dbo.App_Users u
          ON TRY_CONVERT(BIGINT, rw.assigned_to) = u.user_id
        ORDER BY rw.stage_number ASC, rw.updated_at ASC, rw.workflow_id ASC
      `);
    res.json(result.recordset);
  } catch (error) {
    next(error);
  }
});

router.put('/applications/:id/workflow/:workflowId', async (req, res, next) => {
  try {
    const applicationId = Number(req.params.id);
    const workflowId = Number(req.params.workflowId);
    const status = String(req.body?.status || '').trim();
    const assignedTo = req.body?.assignedTo == null ? null : String(req.body.assignedTo).trim();
    const assignedToId = parseUserId(assignedTo);
    const comment = req.body?.comment == null ? null : String(req.body.comment).trim();
    const decisionAction = String(req.body?.decisionAction || 'Follow Up').trim();

    if (!Number.isSafeInteger(applicationId) || applicationId < 1 ||
        !Number.isSafeInteger(workflowId) || workflowId < 1) {
      const error = new Error('Invalid application or workflow id');
      error.status = 400;
      throw error;
    }
    if (!workflowStatuses.has(status)) {
      const error = new Error('Invalid workflow status');
      error.status = 400;
      throw error;
    }
    if (!decisionActions.has(decisionAction)) {
      const error = new Error('Invalid decision action');
      error.status = 400;
      throw error;
    }

    const pool = await getPool();
    const transaction = new sql.Transaction(pool);
    await transaction.begin();
    try {
      const workflow = await new sql.Request(transaction)
        .input('ApplicationId', sql.BigInt, applicationId)
        .input('WorkflowId', sql.BigInt, workflowId)
        .query(`
          SELECT workflow_id
          FROM dbo.EOI_Workflow
          WHERE application_id = @ApplicationId AND workflow_id = @WorkflowId
        `);
      if (!workflow.recordset.length) {
        const error = new Error('Workflow record not found');
        error.status = 404;
        throw error;
      }

      if (assignedTo) {
        const user = await new sql.Request(transaction)
          .input('UserId', sql.BigInt, assignedToId)
          .query('SELECT user_id FROM dbo.App_Users WHERE user_id = @UserId AND is_active = 1');
        if (!user.recordset.length) {
          const error = new Error('Assigned user not found');
          error.status = 400;
          throw error;
        }
      }

      await new sql.Request(transaction)
        .input('ApplicationId', sql.BigInt, applicationId)
        .input('WorkflowId', sql.BigInt, workflowId)
        .input('Status', sql.NVarChar(50), status)
        .input('AssignedTo', sql.NVarChar(200), assignedTo)
        .query(`
          UPDATE dbo.EOI_Workflow
          SET status = @Status,
              assigned_to = COALESCE(@AssignedTo, assigned_to),
              started_at = CASE
                WHEN @Status = N'In Progress' THEN COALESCE(started_at, SYSUTCDATETIME())
                ELSE started_at
              END,
              completed_at = CASE
                WHEN @Status IN (N'Completed', N'Rejected') THEN COALESCE(completed_at, SYSUTCDATETIME())
                ELSE completed_at
              END,
              updated_at = SYSUTCDATETIME()
          WHERE application_id = @ApplicationId AND workflow_id = @WorkflowId
        `);

      await insertDecision(transaction, applicationId, decisionAction, comment, assignedTo);
      await transaction.commit();
      res.json({ workflow_id: workflowId, status, assigned_to: assignedTo, comment_saved: Boolean(comment) });
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  } catch (error) {
    next(error);
  }
});

router.post('/applications/:id/workflow/advance', async (req, res, next) => {
  try {
    const applicationId = Number(req.params.id);
    const assignedTo = req.body?.assignedTo == null ? null : String(req.body.assignedTo).trim();
    const assignedToId = parseUserId(assignedTo);
    const comment = req.body?.comment == null ? null : String(req.body.comment).trim();
    if (!Number.isSafeInteger(applicationId) || applicationId < 1) {
      const error = new Error('Invalid application id');
      error.status = 400;
      throw error;
    }

    const pool = await getPool();
    const transaction = new sql.Transaction(pool);
    await transaction.begin();
    try {
      const current = await new sql.Request(transaction)
        .input('ApplicationId', sql.BigInt, applicationId)
        .query(`
          SELECT TOP (1) workflow_id, stage_number
          FROM dbo.EOI_Workflow
          WHERE application_id = @ApplicationId
          ORDER BY stage_number DESC, updated_at DESC, workflow_id DESC
        `);
      if (!current.recordset.length) {
        const error = new Error('Workflow record not found');
        error.status = 404;
        throw error;
      }

      if (assignedToId) {
        const user = await new sql.Request(transaction)
          .input('UserId', sql.BigInt, assignedToId)
          .query('SELECT user_id FROM dbo.App_Users WHERE user_id = @UserId AND is_active = 1');
        if (!user.recordset.length) {
          const error = new Error('Assigned user not found');
          error.status = 400;
          throw error;
        }
      }

      const currentStage = current.recordset[0];
      await new sql.Request(transaction)
        .input('ApplicationId', sql.BigInt, applicationId)
        .input('WorkflowId', sql.BigInt, currentStage.workflow_id)
        .input('AssignedTo', sql.NVarChar(200), assignedTo)
        .query(`
          UPDATE dbo.EOI_Workflow
          SET status = N'Completed',
              assigned_to = COALESCE(@AssignedTo, assigned_to),
              completed_at = COALESCE(completed_at, SYSUTCDATETIME()),
              updated_at = SYSUTCDATETIME()
          WHERE application_id = @ApplicationId AND workflow_id = @WorkflowId
        `);

      let nextStage = null;
      if (currentStage.stage_number < 6) {
        const nextStageNumber = currentStage.stage_number + 1;
        const next = await new sql.Request(transaction)
          .input('ApplicationId', sql.BigInt, applicationId)
          .input('StageNumber', sql.TinyInt, nextStageNumber)
          .query(`
            SELECT TOP (1) workflow_id
            FROM dbo.EOI_Workflow
            WHERE application_id = @ApplicationId AND stage_number = @StageNumber
            ORDER BY workflow_id DESC
          `);

        if (next.recordset.length) {
          await new sql.Request(transaction)
            .input('ApplicationId', sql.BigInt, applicationId)
            .input('WorkflowId', sql.BigInt, next.recordset[0].workflow_id)
            .input('AssignedTo', sql.NVarChar(200), assignedTo)
            .query(`
              UPDATE dbo.EOI_Workflow
              SET status = N'In Progress',
                  assigned_to = COALESCE(@AssignedTo, assigned_to),
                  started_at = COALESCE(started_at, SYSUTCDATETIME()),
                  completed_at = NULL,
                  updated_at = SYSUTCDATETIME()
              WHERE application_id = @ApplicationId AND workflow_id = @WorkflowId
            `);
          nextStage = nextStageNumber;
        } else {
          const insert = await new sql.Request(transaction)
            .input('ApplicationId', sql.BigInt, applicationId)
            .input('StageNumber', sql.TinyInt, nextStageNumber)
            .input('StageName', sql.NVarChar(100), workflowStages[nextStageNumber])
            .input('AssignedTo', sql.NVarChar(200), assignedTo)
            .query(`
              INSERT INTO dbo.EOI_Workflow (
                application_id, stage_number, stage_name, status,
                assigned_to, started_at, updated_at
              )
              OUTPUT INSERTED.stage_number
              VALUES (
                @ApplicationId, @StageNumber, @StageName, N'In Progress',
                @AssignedTo, SYSUTCDATETIME(), SYSUTCDATETIME()
              )
            `);
          nextStage = insert.recordset[0].stage_number;
        }
      }

      await insertDecision(transaction, applicationId, 'Follow Up', comment, assignedTo);
      await transaction.commit();
      res.json({
        completed_stage: currentStage.stage_number,
        active_stage: nextStage,
        message: nextStage ? 'Workflow advanced successfully.' : 'Workflow completed.'
      });
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  } catch (error) {
    next(error);
  }
});

router.post('/applications/:id/workflow/auto-evaluate', async (req, res, next) => {
  try {
    const applicationId = Number(req.params.id);
    const assignedTo = req.body?.assignedTo == null ? null : String(req.body.assignedTo).trim();
    const assignedToId = parseUserId(assignedTo);
    const comment = req.body?.comment == null ? null : String(req.body.comment).trim();
    if (!Number.isSafeInteger(applicationId) || applicationId < 1) {
      const error = new Error('Invalid application id');
      error.status = 400;
      throw error;
    }

    const pool = await getPool();
    const transaction = new sql.Transaction(pool);
    await transaction.begin();
    try {
      const application = await new sql.Request(transaction)
        .input('ApplicationId', sql.BigInt, applicationId)
        .query('SELECT application_id FROM dbo.EOI_Applications WHERE application_id = @ApplicationId');
      if (!application.recordset.length) {
        const error = new Error('Application not found');
        error.status = 404;
        throw error;
      }

      if (assignedToId) {
        const user = await new sql.Request(transaction)
          .input('UserId', sql.BigInt, assignedToId)
          .query('SELECT user_id FROM dbo.App_Users WHERE user_id = @UserId AND is_active = 1');
        if (!user.recordset.length) {
          const error = new Error('Assigned user not found');
          error.status = 400;
          throw error;
        }
      }

      const ruleCounts = await new sql.Request(transaction)
        .input('ApplicationId', sql.BigInt, applicationId)
        .query(`
          SELECT
            SUM(CASE WHEN result = N'Fail' THEN 1 ELSE 0 END) AS fail_count,
            SUM(CASE WHEN result = N'Pending' THEN 1 ELSE 0 END) AS pending_count,
            COUNT(*) AS total_count
          FROM dbo.EOI_Rule_Results
          WHERE application_id = @ApplicationId
        `);
      const counts = ruleCounts.recordset[0];
      const status = Number(counts.fail_count) > 0
        ? 'Rejected'
        : Number(counts.pending_count) > 0 || Number(counts.total_count) === 0
          ? 'Pending'
          : 'Completed';

      const existing = await new sql.Request(transaction)
        .input('ApplicationId', sql.BigInt, applicationId)
        .query(`
          SELECT TOP (1) workflow_id
          FROM dbo.EOI_Workflow
          WHERE application_id = @ApplicationId AND stage_number = 4
          ORDER BY workflow_id DESC
        `);

      if (existing.recordset.length) {
        await new sql.Request(transaction)
          .input('WorkflowId', sql.BigInt, existing.recordset[0].workflow_id)
          .input('Status', sql.NVarChar(50), status)
          .input('AssignedTo', sql.NVarChar(200), assignedTo)
          .query(`
            UPDATE dbo.EOI_Workflow
            SET status = @Status,
                assigned_to = COALESCE(@AssignedTo, assigned_to),
                started_at = COALESCE(started_at, SYSUTCDATETIME()),
                completed_at = CASE WHEN @Status IN (N'Completed', N'Rejected')
                  THEN COALESCE(completed_at, SYSUTCDATETIME()) ELSE NULL END,
                updated_at = SYSUTCDATETIME()
            WHERE workflow_id = @WorkflowId
          `);
      } else {
        await new sql.Request(transaction)
          .input('ApplicationId', sql.BigInt, applicationId)
          .input('Status', sql.NVarChar(50), status)
          .input('AssignedTo', sql.NVarChar(200), assignedTo)
          .query(`
            INSERT INTO dbo.EOI_Workflow (
              application_id, stage_number, stage_name, status,
              assigned_to, started_at, completed_at, updated_at
            )
            VALUES (
              @ApplicationId, 4, N'Auto-approval (where eligible)', @Status,
              @AssignedTo, SYSUTCDATETIME(),
              CASE WHEN @Status IN (N'Completed', N'Rejected')
                THEN SYSUTCDATETIME() ELSE NULL END,
              SYSUTCDATETIME()
            )
          `);
      }

      await insertDecision(transaction, applicationId, status === 'Rejected' ? 'Close' : 'Follow Up', comment, assignedTo);
      await transaction.commit();
      res.json({ status, fail_count: Number(counts.fail_count), pending_count: Number(counts.pending_count) });
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  } catch (error) {
    next(error);
  }
});

router.post('/applications/:id/decisions', async (req, res, next) => {
  try {
    const applicationId = Number(req.params.id);
    const action = String(req.body?.recommendedAction || '').trim();
    const reason = String(req.body?.decisionReason || '').trim();
    const reviewerId = req.body?.reviewerId == null ? null : String(req.body.reviewerId).trim();
    const reviewerIdValue = parseUserId(reviewerId);
    const isFinal = req.body?.isFinal === true;
    if (!Number.isSafeInteger(applicationId) || applicationId < 1) {
      const error = new Error('Invalid application id');
      error.status = 400;
      throw error;
    }
    if (!decisionActions.has(action) || !reason) {
      const error = new Error('Decision action and reason are required');
      error.status = 400;
      throw error;
    }

    const pool = await getPool();
    const transaction = new sql.Transaction(pool);
    await transaction.begin();
    try {
      const application = await new sql.Request(transaction)
        .input('ApplicationId', sql.BigInt, applicationId)
        .query('SELECT application_id FROM dbo.EOI_Applications WHERE application_id = @ApplicationId');
      if (!application.recordset.length) {
        const error = new Error('Application not found');
        error.status = 404;
        throw error;
      }

      if (reviewerIdValue) {
        const user = await new sql.Request(transaction)
          .input('UserId', sql.BigInt, reviewerIdValue)
          .query('SELECT user_id FROM dbo.App_Users WHERE user_id = @UserId AND is_active = 1');
        if (!user.recordset.length) {
          const error = new Error('Reviewer not found');
          error.status = 400;
          throw error;
        }
      }

      await new sql.Request(transaction)
        .input('ApplicationId', sql.BigInt, applicationId)
        .input('RecommendedAction', sql.NVarChar(40), action)
        .input('DecisionReason', sql.NVarChar(sql.MAX), reason)
        .input('ReviewerId', sql.NVarChar(200), reviewerId)
        .input('IsFinal', sql.Bit, isFinal)
        .query(`
          INSERT INTO dbo.EOI_Decisions (
            application_id, recommended_action, decision_reason,
            is_final, reviewer_id, reviewed_at, created_at
          )
          VALUES (
            @ApplicationId, @RecommendedAction, @DecisionReason,
            @IsFinal, @ReviewerId, SYSUTCDATETIME(), SYSUTCDATETIME()
          )
        `);

      const stageSix = await new sql.Request(transaction)
        .input('ApplicationId', sql.BigInt, applicationId)
        .query(`
          SELECT TOP (1) workflow_id
          FROM dbo.EOI_Workflow
          WHERE application_id = @ApplicationId AND stage_number = 6
          ORDER BY workflow_id DESC
        `);

      if (stageSix.recordset.length) {
        await new sql.Request(transaction)
          .input('ApplicationId', sql.BigInt, applicationId)
          .input('WorkflowId', sql.BigInt, stageSix.recordset[0].workflow_id)
          .input('AssignedTo', sql.NVarChar(200), reviewerId)
          .query(`
            UPDATE dbo.EOI_Workflow
            SET status = N'Completed',
                assigned_to = COALESCE(@AssignedTo, assigned_to),
                completed_at = COALESCE(completed_at, SYSUTCDATETIME()),
                updated_at = SYSUTCDATETIME()
            WHERE application_id = @ApplicationId AND workflow_id = @WorkflowId
          `);
      } else {
        await new sql.Request(transaction)
          .input('ApplicationId', sql.BigInt, applicationId)
          .input('AssignedTo', sql.NVarChar(200), reviewerId)
          .query(`
            INSERT INTO dbo.EOI_Workflow (
              application_id, stage_number, stage_name, status,
              assigned_to, started_at, completed_at, updated_at
            )
            VALUES (
              @ApplicationId, 6, N'Code Decision & Notify', N'Completed',
              @AssignedTo, SYSUTCDATETIME(), SYSUTCDATETIME(), SYSUTCDATETIME()
            )
          `);
      }
      await transaction.commit();
      res.status(201).json({ recommended_action: action, is_final: isFinal });
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  } catch (error) {
    next(error);
  }
});

router.get('/dashboard/workflow', async (req, res, next) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT stage_number,stage_name,status,COUNT(*) AS application_count
      FROM dbo.EOI_Workflow
      GROUP BY stage_number,stage_name,status
      ORDER BY stage_number
    `);
    res.json(result.recordset);
  } catch (error) {
    next(error);
  }
});

router.get('/dashboard/latest-workflow', async (req, res, next) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      WITH RankedWorkflow AS (
        SELECT
          application_id,
          stage_name,
          status,
          assigned_to,
          updated_at,
          ROW_NUMBER() OVER (
            PARTITION BY application_id
            ORDER BY stage_number DESC, updated_at DESC, workflow_id DESC
          ) AS row_number
        FROM dbo.EOI_Workflow
      )
      SELECT
        a.application_id,
        a.received_date AS modified_date,
        w.stage_name,
        w.status,
        w.assigned_to,
        w.updated_at AS workflow_updated_at
      FROM dbo.EOI_Applications a
      LEFT JOIN RankedWorkflow w
        ON w.application_id = a.application_id
       AND w.row_number = 1
      ORDER BY a.received_date DESC, a.application_id DESC
    `);
    res.json(result.recordset);
  } catch (error) {
    next(error);
  }
});

router.get('/dashboard/priority-queue', async (req, res, next) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT TOP (50) a.application_id,a.case_id,a.first_name,a.last_name,a.product,a.requested_amount,
             COALESCE(w.status,'Pending') AS workflow_status
      FROM dbo.EOI_Applications a
      LEFT JOIN dbo.EOI_Workflow w ON w.application_id=a.application_id
      ORDER BY a.application_id DESC
    `);
    res.json(result.recordset);
  } catch (error) {
    next(error);
  }
});

router.get('/rules/results/:applicationId', async (req, res, next) => {
  try {
    const pool = await getPool();
    const result = await pool.request()
      .input('ApplicationId', sql.BigInt, Number(req.params.applicationId))
      .query(`
        SELECT r.*, b.rule_name
        FROM dbo.EOI_Rule_Results r
        JOIN dbo.Business_Rules b ON b.rule_id=r.rule_id
        WHERE r.application_id=@ApplicationId
        ORDER BY b.priority_order,r.evaluated_at DESC
      `);
    res.json(result.recordset);
  } catch (error) {
    next(error);
  }
});

router.get('/rules', async (req, res, next) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT b.*, p.parameter_id,p.parameter_name,p.parameter_value,p.data_type,p.unit
      FROM dbo.Business_Rules b
      LEFT JOIN dbo.Rule_Parameters p ON p.rule_id=b.rule_id
      ORDER BY b.priority_order,p.parameter_name
    `);
    res.json(result.recordset);
  } catch (error) {
    next(error);
  }
});

router.get('/underwriting/users', async (req, res, next) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT user_id, username, display_name, email, user_role
      FROM dbo.App_Users
      WHERE is_active = 1
        AND LOWER(user_role) = N'underwriter'
      ORDER BY display_name, username
    `);
    res.json(result.recordset);
  } catch (error) {
    next(error);
  }
});

router.get('/underwriting', async (req, res, next) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT
        a.application_id, a.case_id, a.first_name, a.last_name,
        a.member_id, a.product, a.requested_amount,
        u.ID AS underwriting_id, u.AISummary AS ai_summary,
        u.FailureReason AS failure_reason,
        u.Recommendation AS recommendation,
        u.EmailSubject AS email_subject,
        u.EmailBody AS email_body,
        u.CreatedDate AS created_date
      FROM dbo.EOI_Applications a
      OUTER APPLY (
        SELECT TOP (1) ID, AISummary, FailureReason, Recommendation,
          EmailSubject, EmailBody, CreatedDate
        FROM dbo.EOI_Underwriting_AI
        WHERE ApplicationID = a.application_id
        ORDER BY CreatedDate DESC, ID DESC
      ) u
      ORDER BY a.application_id DESC
    `);
    res.json(result.recordset);
  } catch (error) {
    next(error);
  }
});

router.get('/underwriting/:applicationId/workflow', async (req, res, next) => {
  try {
    const applicationId = Number(req.params.applicationId);
    if (!Number.isSafeInteger(applicationId) || applicationId < 1) {
      const error = new Error('Invalid application id');
      error.status = 400;
      throw error;
    }

    const pool = await getPool();
    const result = await pool.request()
      .input('ApplicationId', sql.BigInt, applicationId)
      .query(`
        WITH RankedWorkflow AS (
          SELECT
            workflow_id,
            application_id,
            stage_number,
            stage_name,
            status,
            assigned_to,
            updated_at,
            ROW_NUMBER() OVER (
              ORDER BY stage_number DESC, updated_at DESC, workflow_id DESC
            ) AS latest_rank
          FROM dbo.EOI_Workflow
          WHERE application_id = @ApplicationId
        )
        SELECT
          workflow_id,
          application_id,
          stage_number,
          stage_name,
          status,
          assigned_to,
          updated_at,
          CASE WHEN latest_rank = 1 THEN 1 ELSE 0 END AS is_latest
        FROM RankedWorkflow
        ORDER BY stage_number ASC, updated_at ASC, workflow_id ASC
      `);
    res.json(result.recordset);
  } catch (error) {
    next(error);
  }
});

router.put('/underwriting/:applicationId', async (req, res, next) => {
  try {
    const applicationId = Number(req.params.applicationId);
    if (!Number.isSafeInteger(applicationId) || applicationId < 1) {
      const error = new Error('Invalid application id');
      error.status = 400;
      throw error;
    }

    const text = (value, maxLength) => {
      if (value == null) return null;
      const normalized = String(value).trim();
      if (maxLength && normalized.length > maxLength) {
        const error = new Error(`Value exceeds the ${maxLength} character limit`);
        error.status = 400;
        throw error;
      }
      return normalized || null;
    };

    const body = req.body || {};
    const aiSummary = text(body.aiSummary);
    const failureReason = text(body.failureReason);
    const recommendation = text(body.recommendation, 500);
    const emailSubject = text(body.emailSubject, 500);
    const emailBody = text(body.emailBody);
    const pool = await getPool();
    const application = await pool.request()
      .input('ApplicationId', sql.Int, applicationId)
      .query('SELECT application_id FROM dbo.EOI_Applications WHERE application_id = @ApplicationId');

    if (!application.recordset.length) {
      const error = new Error('Application not found');
      error.status = 404;
      throw error;
    }

    const result = await pool.request()
      .input('ApplicationId', sql.Int, applicationId)
      .input('AISummary', sql.NVarChar(sql.MAX), aiSummary)
      .input('FailureReason', sql.NVarChar(sql.MAX), failureReason)
      .input('Recommendation', sql.NVarChar(500), recommendation)
      .input('EmailSubject', sql.NVarChar(500), emailSubject)
      .input('EmailBody', sql.NVarChar(sql.MAX), emailBody)
      .query(`
        MERGE dbo.EOI_Underwriting_AI WITH (HOLDLOCK) AS target
        USING (SELECT @ApplicationId AS ApplicationID) AS source
          ON target.ApplicationID = source.ApplicationID
        WHEN MATCHED THEN UPDATE SET
          AISummary = @AISummary,
          FailureReason = @FailureReason,
          Recommendation = @Recommendation,
          EmailSubject = @EmailSubject,
          EmailBody = @EmailBody
        WHEN NOT MATCHED THEN INSERT (
          ApplicationID, AISummary, FailureReason, Recommendation,
          EmailSubject, EmailBody, CreatedDate
        ) VALUES (
          @ApplicationId, @AISummary, @FailureReason, @Recommendation,
          @EmailSubject, @EmailBody, SYSUTCDATETIME()
        );

        SELECT TOP (1)
          ID AS underwriting_id,
          ApplicationID AS application_id,
          AISummary AS ai_summary,
          FailureReason AS failure_reason,
          Recommendation AS recommendation,
          EmailSubject AS email_subject,
          EmailBody AS email_body,
          CreatedDate AS created_date
        FROM dbo.EOI_Underwriting_AI
        WHERE ApplicationID = @ApplicationId
        ORDER BY ID DESC;
      `);
    res.json(result.recordset[0]);
  } catch (error) {
    next(error);
  }
});

router.post('/notifications/draft', async (req, res, next) => {
  try {
    const { applicationId, templateCode, recipientEmail, reason, caseSummary, missingItems, effectiveDate } = req.body;
    if (!applicationId || !templateCode) return res.status(400).json({ error: 'applicationId and templateCode are required' });
    const pool = await getPool();
    const result = await pool.request()
      .input('ApplicationId', sql.BigInt, applicationId)
      .input('TemplateCode', sql.VarChar(50), templateCode)
      .input('RecipientEmail', sql.NVarChar(320), recipientEmail || null)
      .input('Reason', sql.NVarChar(1000), reason || null)
      .input('CaseSummary', sql.NVarChar(sql.MAX), caseSummary || null)
      .input('MissingItems', sql.NVarChar(1000), missingItems || null)
      .input('EffectiveDate', sql.Date, effectiveDate || null)
      .execute('dbo.usp_CreateUnderwritingEmailDraft');
    res.status(201).json(result.recordset[0]);
  } catch (error) {
    next(error);
  }
});

module.exports = router;
