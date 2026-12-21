const express = require('express');
const { sql, getPool } = require('../config/database');

const router = express.Router();

router.get('/health/database', async (req, res, next) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query('SELECT 1 AS connected');
    res.json({ status: 'connected', result: result.recordset[0].connected });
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
        (SELECT COUNT(*) FROM dbo.EOI_Underwriting_Reviews WHERE review_status=N'Pending') AS underwritingReferrals,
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
    const pool = await poolPromise;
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

router.post('/notifications/draft', async (req, res, next) => {
  try {
    const { applicationId, templateCode, recipientEmail, reason, caseSummary, missingItems, effectiveDate } = req.body;
    if (!applicationId || !templateCode) return res.status(400).json({ error: 'applicationId and templateCode are required' });
    const pool = await poolPromise;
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
