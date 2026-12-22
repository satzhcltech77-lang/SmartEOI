import { useEffect, useState } from 'react';

const pages = [
  { label: 'Dashboard', icon: 'bi-grid-1x2-fill' },
  { label: 'EOI Cases', icon: 'bi-file-earmark-text-fill' },
  { label: 'Underwriting', icon: 'bi-shield-check' },
  { label: 'Audit Details', icon: 'bi-clock-history' }
];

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

function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

function money(value) {
  return value == null ? 'Not available' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value);
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString();
}

function answerLabel(value) {
  if (!value) return 'Not available';
  const match = String(value).match(/\[(X)\]\s*(Yes|No)/i);
  return match ? match[2] : String(value);
}

function workflowStageLabel(stageNumber, fallback) {
  const labels = {
    1: 'EOI Request',
    2: 'Receipt & Intake',
    3: 'EOI Analyst Review (E&B)',
    4: 'Auto-approval (where eligible)',
    5: 'Medical Underwriting Review',
    6: 'Code Decision & Notify'
  };
  return labels[Number(stageNumber)] || fallback || 'Workflow stage';
}

function WorkflowStatus({ status }) {
  const normalized = String(status || '').toLowerCase().replaceAll(' ', '-');
  return <span className={`workflow-badge ${normalized}`}>{status || 'Not available'}</span>;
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
  const [caseWorkflow, setCaseWorkflow] = useState([]);
  const [caseLoading, setCaseLoading] = useState(false);
  const [caseError, setCaseError] = useState('');
  const [rules, setRules] = useState([]);
  const [ruleResults, setRuleResults] = useState([]);
  const [search, setSearch] = useState('');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => window.innerWidth <= 760);
  const [theme, setTheme] = useState(() => localStorage.getItem('smarteoi-theme') || 'light');
  const [users, setUsers] = useState([]);
  const [activeUser, setActiveUser] = useState(null);
  const [workflowActionStatus, setWorkflowActionStatus] = useState('Pending');
  const [workflowAssignedTo, setWorkflowAssignedTo] = useState('');
  const [workflowComment, setWorkflowComment] = useState('');
  const [workflowDecision, setWorkflowDecision] = useState('Follow Up');
  const [workflowActionLoading, setWorkflowActionLoading] = useState(false);
  const [workflowActionError, setWorkflowActionError] = useState('');
  const [workflowActionMessage, setWorkflowActionMessage] = useState('');

  useEffect(() => {
    document.documentElement.dataset.bsTheme = theme;
    localStorage.setItem('smarteoi-theme', theme);
  }, [theme]);

  useEffect(() => {
    api('/api/users')
      .then(records => {
        setUsers(records);
        setActiveUser(records[0] || null);
      })
      .catch(error => setError(error.message));
  }, []);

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
    setCaseLoading(true);
    setCaseError('');
    Promise.all([
      api(`/api/applications/${selectedId}`),
      api(`/api/rules/results/${selectedId}`),
      api(`/api/applications/${selectedId}/workflow`)
    ])
      .then(([application, results, workflowRecords]) => {
        setSelected(application);
        setRuleResults(results);
        setCaseWorkflow(workflowRecords);
      })
      .catch(e => setCaseError(e.message))
      .finally(() => setCaseLoading(false));
  }, [selectedId]);

  const latestCaseWorkflow = caseWorkflow.find(row => row.is_latest);

  useEffect(() => {
    if (!latestCaseWorkflow) return;
    setWorkflowActionStatus(latestCaseWorkflow.status || 'Pending');
    setWorkflowAssignedTo(latestCaseWorkflow.assigned_to ? String(latestCaseWorkflow.assigned_to) : '');
  }, [latestCaseWorkflow?.workflow_id, latestCaseWorkflow?.status, latestCaseWorkflow?.assigned_to]);

  async function refreshCaseWorkflow() {
    if (!selectedId) return;
    const records = await api(`/api/applications/${selectedId}/workflow`);
    setCaseWorkflow(records);
  }

  async function saveWorkflowAction(event) {
    event.preventDefault();
    if (!latestCaseWorkflow) return;
    setWorkflowActionLoading(true);
    setWorkflowActionError('');
    setWorkflowActionMessage('');
    try {
      await api(`/api/applications/${selectedId}/workflow/${latestCaseWorkflow.workflow_id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: workflowActionStatus,
          assignedTo: workflowAssignedTo || null,
          comment: workflowComment,
          decisionAction: workflowDecision
        })
      });
      await refreshCaseWorkflow();
      setWorkflowComment('');
      setWorkflowActionMessage('Workflow update saved.');
    } catch (error) {
      setWorkflowActionError(error.message);
    } finally {
      setWorkflowActionLoading(false);
    }
  }

  async function advanceWorkflow() {
    if (!selectedId) return;
    setWorkflowActionLoading(true);
    setWorkflowActionError('');
    setWorkflowActionMessage('');
    try {
      const result = await api(`/api/applications/${selectedId}/workflow/advance`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assignedTo: workflowAssignedTo || null,
          comment: workflowComment
        })
      });
      await refreshCaseWorkflow();
      setWorkflowComment('');
      setWorkflowActionMessage(result.message);
    } catch (error) {
      setWorkflowActionError(error.message);
    } finally {
      setWorkflowActionLoading(false);
    }
  }

  async function runAutoApproval() {
    if (!selectedId) return;
    setWorkflowActionLoading(true);
    setWorkflowActionError('');
    setWorkflowActionMessage('');
    try {
      const result = await api(`/api/applications/${selectedId}/workflow/auto-evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assignedTo: workflowAssignedTo || null,
          comment: workflowComment
        })
      });
      await refreshCaseWorkflow();
      setWorkflowComment('');
      setWorkflowActionMessage(`Auto-approval evaluation completed: ${result.status}.`);
    } catch (error) {
      setWorkflowActionError(error.message);
    } finally {
      setWorkflowActionLoading(false);
    }
  }

  async function saveFinalDecision() {
    if (!selectedId || !workflowComment.trim()) {
      setWorkflowActionError('A decision reason is required.');
      return;
    }
    setWorkflowActionLoading(true);
    setWorkflowActionError('');
    setWorkflowActionMessage('');
    try {
      await api(`/api/applications/${selectedId}/decisions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recommendedAction: workflowDecision,
          decisionReason: workflowComment,
          reviewerId: workflowAssignedTo || null,
          isFinal: true
        })
      });
      await refreshCaseWorkflow();
      setWorkflowComment('');
      setWorkflowActionMessage('Final decision saved.');
    } catch (error) {
      setWorkflowActionError(error.message);
    } finally {
      setWorkflowActionLoading(false);
    }
  }

  function openApplication(application) {
    setSelectedId(application.application_id);
    setPage('Case Details');
  }

  function logout() {
    setActiveUser(null);
    setPage('Dashboard');
  }

  function exportCase() {
    if (!selected) return;
    const rows = [
      ['Application ID', selected.application_id],
      ['Case ID', selected.case_id],
      ['Member ID', selected.member_id],
      ['Applicant', `${selected.first_name || ''} ${selected.last_name || ''}`.trim()],
      ['Product', selected.product],
      ['Current Coverage', selected.current_amount],
      ['Requested Coverage', selected.requested_amount],
      ['Received Date', selected.received_date]
    ];
    const csv = rows.map(row => row.map(value => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',')).join('\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    link.download = `${selected.case_id || 'case-details'}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  return (
    <div className={`app-shell ${sidebarCollapsed ? 'sidebar-collapsed' : ''} ${theme === 'dark' ? 'theme-dark' : ''}`}>
      <aside className="sidebar">
        <div className="brand"><i className="bi bi-shield-check-fill" /><span>SmartEOI</span></div>
        <nav>
          {pages.map(item => <button key={item.label} className={item.label === page ? 'active' : ''} onClick={() => setPage(item.label)}>
            <i className={`bi ${item.icon}`} /><span>{item.label}</span>
          </button>)}
        </nav>
        <div className="sidebar-footer">
          <div className="theme-switcher">
            <button className={theme === 'light' ? 'active' : ''} onClick={() => setTheme('light')}><i className="bi bi-sun-fill" /> Light</button>
            <button className={theme === 'dark' ? 'active' : ''} onClick={() => setTheme('dark')}><i className="bi bi-moon-fill" /> Dark</button>
          </div>
          <div className="sidebar-user">
            <div className="avatar">{activeUser?.display_name?.slice(0, 1) || activeUser?.username?.slice(0, 1) || '?'}</div>
            <div><strong>{activeUser?.display_name || activeUser?.username || 'Signed out'}</strong><small>{activeUser?.user_role || 'No active user'}</small></div>
          </div>
          <button className="logout-button" onClick={logout}><i className="bi bi-box-arrow-right" /> Logout</button>
        </div>
      </aside>
      <div className="app-content">
        <header className="top-header">
          <button className="menu-toggle" aria-label="Toggle navigation" onClick={() => setSidebarCollapsed(value => !value)}><i className="bi bi-list" /></button>
          <div className="breadcrumb-header">
            <span>Dashboard</span><i className="bi bi-chevron-right" />
            <span>{page === 'Case Details' ? 'EOI Cases' : page}</span>
            {page === 'Case Details' && <><i className="bi bi-chevron-right" /><strong>Case Details</strong></>}
          </div>
          <div className="header-actions">
            <button className="icon-button" aria-label="Notifications"><i className="bi bi-bell-fill" /><span>3</span></button>
            <details className="profile-menu">
              <summary><span className="avatar small">{activeUser?.display_name?.slice(0, 1) || activeUser?.username?.slice(0, 1) || '?'}</span><span>{activeUser?.display_name || activeUser?.username || 'Signed out'}</span><i className="bi bi-chevron-down" /></summary>
              <div><strong>{activeUser?.display_name || activeUser?.username || 'Signed out'}</strong><small>{activeUser?.email || 'No email'}</small><button onClick={logout}>Logout</button></div>
            </details>
          </div>
        </header>
        <main className="page-content">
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
              <div className="breadcrumb">Dashboard <span>›</span> EOI Cases <span>›</span> Case Details</div>
              <div className="case-detail-heading">
                <div>
                  <h1>EOI Case Details</h1>
                  {selected && <div className="case-detail-meta">Case ID: <b>{selected.case_id}</b> | Member ID: <b>{selected.member_id || '—'}</b> | Applicant: <b>{selected.first_name} {selected.last_name}</b></div>}
                </div>
                {selected && <div className="case-detail-actions">
                  <button className="btn" onClick={() => window.print()}>Print</button>
                  <button className="btn primary" onClick={exportCase}>Export</button>
                </div>}
              </div>
              {caseLoading && <div className="card loading" role="status">Loading case details...</div>}
              {!caseLoading && caseError && <div className="error" role="alert">{caseError}</div>}
              {!caseLoading && !caseError && !selected && <div className="card">Select an application from EOI Cases or the dashboard queue.</div>}
              {!caseLoading && !caseError && selected && <>
                <div className="card workflow-details">
                  <h2>EOI Workflow</h2>
                  {!caseWorkflow.length && <div className="empty">No workflow records are available for this application.</div>}
                  {caseWorkflow.length > 0 && <div className="workflow-stage-list">
                    {caseWorkflow.map(row => <div className={`workflow-stage ${row.is_latest ? 'latest' : ''}`} key={row.workflow_id}>
                      <div className={`workflow-stage-number ${row.status?.toLowerCase().replaceAll(' ', '-')}`}>{row.is_latest ? row.stage_number : row.status?.toLowerCase() === 'completed' ? '✓' : row.stage_number}</div>
                      <div><strong>{row.stage_number}. {workflowStageLabel(row.stage_number, row.stage_name)}</strong><div><WorkflowStatus status={row.status} /></div><small>{row.completed_at ? formatDate(row.completed_at) : row.started_at ? formatDate(row.started_at) : '—'}</small></div>
                    </div>)}
                  </div>}
                </div>

                <div className="card workflow-actions">
                  <div className="card-heading-row">
                    <h2>Workflow Actions</h2>
                    {latestCaseWorkflow && <span className="current-stage">Current stage: {workflowStageLabel(latestCaseWorkflow.stage_number, latestCaseWorkflow.stage_name)}</span>}
                  </div>
                  {!latestCaseWorkflow && <div className="empty">No workflow stage is available for action.</div>}
                  {latestCaseWorkflow && <form onSubmit={saveWorkflowAction}>
                    <div className="workflow-action-grid">
                      <label>Status
                        <select value={workflowActionStatus} onChange={event => setWorkflowActionStatus(event.target.value)}>
                          {['Completed', 'In Progress', 'Pending', 'Rejected'].map(status => <option key={status}>{status}</option>)}
                        </select>
                      </label>
                      <label>Assigned To
                        <select value={workflowAssignedTo} onChange={event => setWorkflowAssignedTo(event.target.value)}>
                          <option value="">Unassigned</option>
                          {users.map(user => <option key={user.user_id} value={user.user_id}>{user.display_name || user.username}</option>)}
                        </select>
                      </label>
                      <label>Decision Action
                        <select value={workflowDecision} onChange={event => setWorkflowDecision(event.target.value)}>
                          {['Approve', 'Close', 'Follow Up', 'Send to Underwriting'].map(action => <option key={action}>{action}</option>)}
                        </select>
                      </label>
                      <label className="full">Comments / Review Decision
                        <textarea value={workflowComment} onChange={event => setWorkflowComment(event.target.value)} placeholder="Enter review comments or decision reason" />
                      </label>
                    </div>
                    <div className="workflow-action-buttons">
                      <button className="btn primary" disabled={workflowActionLoading}>{workflowActionLoading ? 'Saving...' : 'Save Workflow Update'}</button>
                      <button type="button" className="btn" disabled={workflowActionLoading} onClick={advanceWorkflow}>Complete & Advance</button>
                      <button type="button" className="btn" disabled={workflowActionLoading} onClick={runAutoApproval}>Run Auto-Approval</button>
                      <button type="button" className="btn" disabled={workflowActionLoading} onClick={saveFinalDecision}>Save Final Decision</button>
                    </div>
                    {workflowActionError && <div className="error" role="alert">{workflowActionError}</div>}
                    {workflowActionMessage && <div className="status" role="status">{workflowActionMessage}</div>}
                  </form>}
                </div>

                <div className="case-detail-grid">
                  <div className="card key-information">
                    <h2>Key Information</h2>
                    <div className="key-info-grid">
                      <div><b>Application ID</b>{selected.application_id}</div>
                      <div><b>Case ID</b>{selected.case_id}</div>
                      <div><b>Product</b>{selected.product || '—'}</div>
                      <div><b>Current Coverage</b>{money(selected.current_amount)}</div>
                      <div><b>Requested Coverage</b>{money(selected.requested_amount)}</div>
                      <div><b>Received Date</b>{formatDate(selected.received_date)}</div>
                      <div><b>Assigned Analyst</b>{caseWorkflow.find(row => row.is_latest)?.assigned_user || '—'}</div>
                      <div><b>Status</b><WorkflowStatus status={caseWorkflow.find(row => row.is_latest)?.status} /></div>
                    </div>
                  </div>

                  <div className="card rule-summary">
                    <div className="card-heading-row"><h2>Rule Validation Summary</h2><button className="btn link" onClick={() => setPage('Rule Configuration')}>View All Rules →</button></div>
                    <div className="rule-count-grid">
                      {[
                        ['Passed', ruleResults.filter(row => row.result === 'Pass').length, 'pass'],
                        ['Failed', ruleResults.filter(row => row.result === 'Fail').length, 'fail'],
                        ['Pending', ruleResults.filter(row => row.result === 'Pending').length, 'pending'],
                        ['N/A', ruleResults.filter(row => row.result === 'N/A').length, 'na']
                      ].map(([label,count,className]) => <div className={`rule-count ${className}`} key={label}><strong>{count}</strong><span>{label}</span></div>)}
                    </div>
                  </div>

                  <div className="card health-information">
                    <h2>Health Information</h2>
                    <div className="health-grid">
                      {[
                        ['Q1', selected.q1_answer], ['Q2', selected.q2_answer], ['Q3', selected.q3_answer],
                        ['Q4', selected.q4_answer], ['Q5a', selected.q5a_answer], ['Q5b', selected.q5b_answer]
                      ].map(([label,value]) => <div key={label}><b>{label}:</b> {answerLabel(value)}</div>)}
                    </div>
                  </div>
                </div>

                <div className="case-detail-grid lower">
                  <div className="card recent-activity">
                    <h2>Recent Activity</h2>
                    <div className="table-responsive"><table className="table table-striped table-hover">
                      <thead><tr><th>Date & Time</th><th>Event</th><th>By</th><th>Details</th></tr></thead>
                      <tbody>{caseWorkflow.slice().reverse().slice(0,5).map(row => <tr key={row.workflow_id}>
                        <td>{formatDateTime(row.updated_at)}</td><td>{row.stage_name}</td><td>{row.assigned_user || row.assigned_to || '—'}</td><td>{row.status}</td>
                      </tr>)}</tbody>
                    </table></div>
                    {!caseWorkflow.length && <div className="empty">No recent workflow activity.</div>}
                  </div>

                  <div className="card workflow-timeline">
                    <h2>Workflow Timeline</h2>
                    <div className="timeline-list">
                      {caseWorkflow.map(row => <div className="timeline-item" key={row.workflow_id}>
                        <span className={`timeline-dot ${row.status?.toLowerCase().replaceAll(' ', '-')}`} />
                        <div><strong>{row.stage_name}</strong><small>{formatDateTime(row.updated_at)}</small></div>
                        <WorkflowStatus status={row.status} />
                      </div>)}
                    </div>
                    {!caseWorkflow.length && <div className="empty">No workflow timeline available.</div>}
                  </div>
                </div>
              </>}
            </>
          )}
          {page === 'Underwriting' && <Underwriting setError={setError} />}
          {page === 'Audit Details' && <><h1>Audit Details</h1><div className="card">Audit records are available through the database-backed audit API.</div></>}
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
        <div className="underwriting-stepper" aria-label="Application workflow stages">
          {workflowRecords.map(row => {
            const status = String(row.status || '').toLowerCase();
            const completed = status === 'completed';
            const latest = Boolean(row.is_latest);
            return <div className={`underwriting-step ${completed ? 'completed' : status.replaceAll(' ', '-')} ${latest ? 'latest' : ''}`} key={row.workflow_id}>
              <div className="underwriting-step-marker">
                {completed ? <i className="bi bi-check-lg" /> : row.stage_number}
              </div>
              <div className="underwriting-step-content">
                <strong>{row.stage_number}. {workflowStageLabel(row.stage_number, row.stage_name)}</strong>
                <WorkflowStatus status={row.status} />
                <small>{row.completed_at ? formatDate(row.completed_at) : row.started_at ? formatDate(row.started_at) : '—'}</small>
              </div>
            </div>;
          })}
        </div>}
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
