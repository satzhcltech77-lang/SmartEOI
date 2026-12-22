import { useEffect, useState } from 'react';

const pages = ['Dashboard', 'EOI Cases', 'Underwriting', 'Audit Trail', 'Rule Configuration'];

async function api(path, options) {
  const response = await fetch(path, options);
  let payload;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    throw new Error(payload?.error || `Request failed (${response.status})`);
  }
  return payload;
}

function money(value) {
  return value == null ? 'Not available' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value);
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString();
}

function WorkflowStatus({ status }) {
  const normalized = String(status || '').toLowerCase().replaceAll(' ', '-');
  return <span className={`workflow-badge ${normalized}`}>{status || 'Not available'}</span>;
}

function Field({ label, value }) {
  return <div className="field"><b>{label}</b>{value == null || value === '' ? 'Not available' : String(value)}</div>;
}

export default function App() {
  const [page, setPage] = useState('Dashboard');
  const [error, setError] = useState('');
  const [summary, setSummary] = useState(null);
  const [workflow, setWorkflow] = useState([]);
  const [queue, setQueue] = useState([]);
  const [latestWorkflow, setLatestWorkflow] = useState([]);
  const [latestWorkflowLoading, setLatestWorkflowLoading] = useState(true);
  const [latestWorkflowError, setLatestWorkflowError] = useState('');
  const [applications, setApplications] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [selected, setSelected] = useState(null);
  const [rules, setRules] = useState([]);
  const [ruleResults, setRuleResults] = useState([]);
  const [search, setSearch] = useState('');

  useEffect(() => {
    Promise.all([api('/api/dashboard/summary'), api('/api/dashboard/workflow'), api('/api/dashboard/priority-queue')])
      .then(([s, w, q]) => { setSummary(s); setWorkflow(w); setQueue(q); })
      .catch(e => setError(e.message));
  }, []);

  useEffect(() => {
    api('/api/dashboard/latest-workflow')
      .then(setLatestWorkflow)
      .catch(error => setLatestWorkflowError(error.message))
      .finally(() => setLatestWorkflowLoading(false));
  }, []);

  useEffect(() => {
    api(`/api/applications?page=1&pageSize=100&search=${encodeURIComponent(search)}`)
      .then(data => setApplications(data.items))
      .catch(e => setError(e.message));
  }, [search]);

  useEffect(() => {
    if (page !== 'Rule Configuration') return;
    api('/api/rules').then(setRules).catch(e => setError(e.message));
  }, [page]);

  useEffect(() => {
    if (!selectedId) return;
    Promise.all([api(`/api/applications/${selectedId}`), api(`/api/rules/results/${selectedId}`)])
      .then(([application, results]) => { setSelected(application); setRuleResults(results); })
      .catch(e => setError(e.message));
  }, [selectedId]);

  function openApplication(application) {
    setSelectedId(application.application_id);
    setPage('Case Details');
  }

  return (
    <div>
      <header className="top"><strong>☰ SmartEOI</strong><span className="grow" /><span>Azure SQL</span></header>
      <div className="layout">
        <nav>{pages.map(name => <button key={name} className={name === page ? 'active' : ''} onClick={() => setPage(name)}>{name}</button>)}</nav>
        <main>
          {error && <div className="error" role="alert">{error}</div>}
          {page === 'Dashboard' && (
            <>
              <h1>Dashboard</h1><div className="sub">End-to-end EOI journey</div>
              <div className="metrics">
                <div className="card"><div className="metric">{summary?.totalApplications ?? '—'}</div><div className="small">Total applications</div></div>
                <div className="card"><div className="metric">{summary?.pendingApplications ?? '—'}</div><div className="small">Pending applications</div></div>
                <div className="card"><div className="metric">{summary?.underwritingReferrals ?? '—'}</div><div className="small">Underwriting referrals</div></div>
                <div className="card"><div className="metric">{summary?.awaitingDecisions ?? '—'}</div><div className="small">Awaiting decisions</div></div>
              </div>
              <div className="journey-flow">
                {[
                  ['1','EOI Request'],['2','Receipt & Intake'],['3','EOI Analyst Review (E&B)'],
                  ['4','Auto-approval'],['5','Medical Underwriting Review'],['6','Code Decision & Notify']
                ].map(([number,name]) => {
                  const rows = workflow.filter(row => row.stage_number === Number(number));
                  const count = rows.reduce((sum,row) => sum + Number(row.application_count), 0);
                  return <button className="card journey-count-card" key={number} onClick={() => setPage('EOI Cases')}>
                    <div className="journey-num">{number}</div><div className="journey-text"><strong>{name}</strong></div>
                    <div className="stage-count"><strong>{count}</strong><small>applications</small></div>
                  </button>;
                })}
              </div>
              <div className="card">
                <h2>Latest Workflow Status</h2>
                {latestWorkflowLoading && <div className="loading" role="status">Loading workflow status...</div>}
                {!latestWorkflowLoading && latestWorkflowError && <div className="error" role="alert">{latestWorkflowError}</div>}
                {!latestWorkflowLoading && !latestWorkflowError && !latestWorkflow.length &&
                  <div className="empty">No application workflow records are available.</div>}
                {!latestWorkflowLoading && !latestWorkflowError && latestWorkflow.length > 0 &&
                  <div className="table-responsive"><table className="table table-striped table-hover">
                    <thead><tr><th>Application ID</th><th>Stage Name</th><th>Status</th><th>Assigned To</th><th>Modified Date</th></tr></thead>
                    <tbody>{latestWorkflow.map(row => <tr key={row.application_id}>
                      <td>{row.application_id}</td>
                      <td>{row.stage_name || 'No workflow stage'}</td>
                      <td><WorkflowStatus status={row.status} /></td>
                      <td>{row.assigned_to || '—'}</td>
                      <td>{formatDate(row.modified_date)}</td>
                    </tr>)}</tbody>
                  </table></div>}
              </div>
              <div className="card"><h2>Priority Work Queue</h2><div className="scroll"><table><thead><tr><th>Case ID</th><th>Applicant</th><th>Product</th><th>Requested</th><th>Status</th><th>Action</th></tr></thead>
                <tbody>{queue.map(row => <tr key={row.application_id}><td>{row.case_id}</td><td>{row.first_name} {row.last_name}</td><td>{row.product}</td><td>{money(row.requested_amount)}</td><td>{row.workflow_status}</td><td><button className="btn primary" onClick={() => openApplication(row)}>Open</button></td></tr>)}</tbody>
              </table></div></div>
            </>
          )}
          {page === 'EOI Cases' && (
            <>
              <h1>EOI Cases</h1><div className="sub">Search and select an application</div>
              <div className="card"><div className="toolbar"><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search cases" /></div><div className="scroll"><table><thead><tr><th>Case</th><th>Applicant</th><th>Member</th><th>Group</th><th>Coverage</th><th>Action</th></tr></thead>
                <tbody>{applications.map(row => <tr key={row.application_id}><td>{row.case_id}</td><td>{row.first_name} {row.last_name}</td><td>{row.member_id}</td><td>{row.group_id}</td><td>{money(row.requested_amount)}</td><td><button className="btn primary" onClick={() => openApplication(row)}>View</button></td></tr>)}</tbody>
              </table></div></div>
            </>
          )}
          {page === 'Case Details' && (
            <>
              <h1>Case Details</h1><div className="sub">Application and validation details</div>
              {!selected && <div className="card">Select an application from EOI Cases or the dashboard queue.</div>}
              {selected && <>
                <div className="card"><h2>{selected.case_id} · {selected.first_name} {selected.last_name}</h2><div className="fields">
                  {['first_name','last_name','member_id','applicant_type','date_of_birth','age','gender','ssn_masked','date_of_hire','height_inches','weight_lb','product','current_amount','requested_amount','received_date','reason_eoi_required','channel','q1_answer','q2_answer','q3_answer','q4_answer','q5a_answer','q5b_answer','health_details','signed_by_applicant','signature_date','submission_channel','extracted_content'].map(key =>
                    <Field key={key} label={key.replaceAll('_',' ')} value={key.includes('amount') ? money(selected[key]) : selected[key]} />
                  )}
                </div></div>
                <div className="card"><h2>Rule validation</h2><div className="scroll"><table><thead><tr><th>Rule</th><th>Parameter</th><th>Result</th><th>Explanation</th></tr></thead><tbody>
                  {ruleResults.map(row => <tr key={row.result_id}><td>{row.rule_id}</td><td>{row.checked_parameter}</td><td><span className={`badge ${row.result === 'Pass' ? 'pass' : row.result === 'Fail' ? 'fail' : 'pending'}`}>{row.result}</span></td><td>{row.explanation}</td></tr>)}
                </tbody></table></div></div>
              </>}
            </>
          )}
          {page === 'Underwriting' && <Underwriting setError={setError} />}
          {page === 'Audit Trail' && <><h1>Audit Trail</h1><div className="card">Audit records are available through the database-backed audit API.</div></>}
          {page === 'Rule Configuration' && (
            <>
              <h1>Rule Configuration</h1><div className="sub">Admin configuration view</div>
              <div className="card"><div className="scroll"><table><thead><tr><th>ID</th><th>Name</th><th>Priority</th><th>Enabled</th><th>Parameter</th><th>Value</th></tr></thead><tbody>
                {rules.map(row => <tr key={`${row.rule_id}-${row.parameter_id || 'none'}`}><td>{row.rule_id}</td><td>{row.rule_name}</td><td>{row.priority_order}</td><td>{row.is_enabled ? 'Yes' : 'No'}</td><td>{row.parameter_name || '—'}</td><td>{row.parameter_value || '—'}</td></tr>)}
              </tbody></table></div></div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}

function Underwriting({ setError }) {
  const [items, setItems] = useState([]);
  const [users, setUsers] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [underwriterId, setUnderwriterId] = useState('');
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [workflowRecords, setWorkflowRecords] = useState([]);
  const [workflowLoading, setWorkflowLoading] = useState(false);
  const [workflowError, setWorkflowError] = useState('');

  useEffect(() => {
    Promise.all([api('/api/underwriting'), api('/api/underwriting/users')])
      .then(([records, activeUsers]) => {
        setItems(records);
        setUsers(activeUsers);
        setUnderwriterId(activeUsers[0]?.user_id ? String(activeUsers[0].user_id) : '');
        setSelectedId(records[0]?.application_id ? String(records[0].application_id) : '');
      })
      .catch(error => setError(error.message));
  }, [setError]);

  const selected = items.find(row => String(row.application_id) === selectedId);
  const underwriter = users.find(user => String(user.user_id) === underwriterId);

  useEffect(() => {
    let active = true;
    if (!selectedId) {
      setWorkflowRecords([]);
      setWorkflowLoading(false);
      setWorkflowError('');
      return () => {};
    }

    setWorkflowLoading(true);
    setWorkflowError('');
    api(`/api/underwriting/${selectedId}/workflow`)
      .then(records => {
        if (active) setWorkflowRecords(records);
      })
      .catch(error => {
        if (active) setWorkflowError(error.message);
      })
      .finally(() => {
        if (active) setWorkflowLoading(false);
      });

    return () => { active = false; };
  }, [selectedId]);

  useEffect(() => {
    if (!selected) return;
    setDraft({
      aiSummary: selected.ai_summary || '',
      failureReason: selected.failure_reason || '',
      recommendation: selected.recommendation || '',
      emailSubject: selected.email_subject || '',
      emailBody: selected.email_body || ''
    });
  }, [selectedId, items]);

  function selectCase(applicationId) {
    const row = items.find(item => String(item.application_id) === applicationId);
    setSelectedId(applicationId);
    if (!row) return;
    setDraft({
      aiSummary: row.ai_summary || '',
      failureReason: row.failure_reason || '',
      recommendation: row.recommendation || '',
      emailSubject: row.email_subject || '',
      emailBody: row.email_body || ''
    });
    setStatus('');
  }

  async function saveRecord(event) {
    event.preventDefault();
    if (!selected) return;
    setSaving(true);
    setStatus('');
    try {
      const saved = await api(`/api/underwriting/${selected.application_id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft)
      });
      setItems(records => records.map(row =>
        String(row.application_id) === String(selected.application_id) ? { ...row, ...saved } : row
      ));
      setStatus('Reviewed and notified.');
    } catch (error) {
      setError(error.message);
    } finally {
      setSaving(false);
    }
  }

  function updateDraft(field, value) {
    setDraft(current => ({ ...current, [field]: value }));
  }

  return <>
    <h1>Underwriting</h1><div className="sub">Human review and automatically prepared reason-based email</div>
    <div className="case-picker">
      <select value={selectedId} onChange={event => selectCase(event.target.value)}>
        {!items.length && <option value="">No underwriting cases</option>}
        {items.map(row => <option key={row.application_id} value={row.application_id}>
          {row.case_id} · {row.first_name} {row.last_name}
        </option>)}
      </select>
    </div>
    <div className="card workflow-details">
      <h2>Workflow Details</h2>
      {workflowLoading && <div className="loading" role="status">Loading workflow details...</div>}
      {!workflowLoading && workflowError && <div className="error" role="alert">{workflowError}</div>}
      {!workflowLoading && !workflowError && !workflowRecords.length &&
        <div className="empty">No workflow records are available for this application.</div>}
      {!workflowLoading && !workflowError && workflowRecords.length > 0 &&
        <div className="table-responsive"><table className="table table-striped table-hover">
          <thead><tr><th>Stage Name</th><th>Status</th><th>Assigned To</th><th>Updated At</th></tr></thead>
          <tbody>{workflowRecords.map(row => <tr key={row.workflow_id} className={row.is_latest ? 'latest-workflow-row' : ''}>
            <td>{row.stage_name}</td>
            <td><WorkflowStatus status={row.status} /></td>
            <td>{row.assigned_to || '—'}</td>
            <td>{formatDate(row.updated_at)}</td>
          </tr>)}</tbody>
        </table></div>}
    </div>
    <div className="underwriting-layout">
      <div className="card referral-summary">
        <h2>Referral summary</h2>
        {!selected && <div className="empty">Select a case to view its referral summary.</div>}
        {selected && <div className="summary-grid">
          <div className="summary-field"><b>Case</b>{selected.case_id}</div>
          <div className="summary-field"><b>Applicant</b>{selected.first_name} {selected.last_name}</div>
          <div className="summary-field"><b>Coverage</b>{money(selected.requested_amount)}</div>
          <div className="summary-field"><b>MIB</b>{selected.failure_reason || 'Pending report'}</div>
          <div className="summary-field"><b>Prior history</b>{selected.ai_summary || 'Pending reference data'}</div>
        </div>}
      </div>

      <div className="card underwriting-editor">
        <h2>Underwriter action</h2>
        {!selected && <div className="empty">Select a case to prepare an underwriting action.</div>}
        {selected && <form onSubmit={saveRecord}>
          <label>Application user
            <select value={underwriterId} onChange={event => setUnderwriterId(event.target.value)}>
              {!users.length && <option value="">No active underwriters</option>}
              {users.map(user => <option key={user.user_id} value={user.user_id}>
                {user.display_name || user.username}
              </option>)}
            </select>
          </label>
          <label>Recipient email (demo)<input value={underwriter?.email || ''} readOnly /></label>
          <div className="user-detail">Use the verified application user email when connected to case data.</div>
          <label>Email subject<input value={draft.emailSubject || ''} maxLength="500" onChange={event => updateDraft('emailSubject', event.target.value)} /></label>
          <label>Email body<textarea value={draft.emailBody || ''} onChange={event => updateDraft('emailBody', event.target.value)} /></label>
          <label>Recommendation<textarea value={draft.recommendation || ''} maxLength="500" onChange={event => updateDraft('recommendation', event.target.value)} /></label>
          <div className="form-actions">
            <button className="btn primary" disabled={saving}>{saving ? 'Verifying...' : 'Verify and Notify'}</button>
          </div>
          {status && <div className="status" role="status">{status}</div>}
          <div className="draft-note">Draft only. No email is sent. Human review is required before customer communication.</div>
        </form>}
      </div>
    </div>
  </>;
}
