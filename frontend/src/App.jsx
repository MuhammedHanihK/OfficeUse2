import { Fragment, useCallback, useEffect, useMemo, useState } from "react";

const navigation = [
  ["overview", "Overview", "◫"],
  ["customers", "Customers", "♧"],
  ["tasks", "Task management", "✓"],
  ["sops", "SOP library", "▤"],
  ["documents", "Documents", "▧"],
  ["staff", "Staff & access", "♙"],
  ["activity", "Audit activity", "◷"],
];
const statuses = ["open", "in_progress", "waiting_documents", "completed"];
const statusNames = { open: "Open", in_progress: "In progress", waiting_documents: "Waiting for documents", completed: "Completed" };
const fmtDate = (value) => value ? new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "—";

export default function App() {
  const [token, setToken] = useState(() => sessionStorage.getItem("crm-token") || "");
  const [user, setUser] = useState(null);
  const [page, setPage] = useState("overview");
  const [data, setData] = useState({ customers: [], tasks: [], sops: [], documents: [], users: [], logs: [], dashboard: null });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [showLogin, setShowLogin] = useState(!token);

  const api = useCallback(async (url, options = {}) => {
    const headers = { ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers };
    const response = await fetch(url, { ...options, headers });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error || `Request failed (${response.status}).`);
    }
    if (response.status === 204) return null;
    return response.json();
  }, [token]);

  const refresh = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError("");
    try {
      const me = await api("/api/auth/me");
      setUser(me.user);
      if (me.user.mustChangePassword) return;
      const [dashboard, customers, tasks, sops, documents] = await Promise.all([
        api("/api/dashboard"), api("/api/customers"), api("/api/tasks"), api("/api/sops"), api("/api/documents"),
      ]);
      setData((old) => ({ ...old, dashboard, customers: customers.customers, tasks: tasks.tasks, sops: sops.sops, documents: documents.documents }));
      if (me.user.role !== "staff") {
        const [users, logs] = await Promise.all([
          api("/api/users"),
          me.user.role === "superadmin" ? api("/api/audit") : Promise.resolve({ logs: [] }),
        ]);
        setData((old) => ({ ...old, users: users.users, logs: logs.logs }));
      } else {
        setData((old) => ({ ...old, users: [], logs: [] }));
      }
    } catch (requestError) {
      setError(requestError.message);
      if (requestError.message.includes("session") || requestError.message.includes("Sign in")) logout();
    } finally { setLoading(false); }
  }, [api, token]);

  useEffect(() => { refresh(); }, [refresh]);

  function logout() {
    sessionStorage.removeItem("crm-token");
    setToken("");
    setUser(null);
    setShowLogin(true);
  }
  async function login(event) {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const result = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ email: form.get("email"), password: form.get("password") }) });
      sessionStorage.setItem("crm-token", result.token);
      setToken(result.token);
      setUser(result.user);
      setShowLogin(false);
    } catch (requestError) { setError(requestError.message); }
  }
  async function runAction(action, successMessage) {
    setError("");
    setNotice("");
    try {
      await action();
      await refresh();
      setNotice(successMessage);
      return true;
    } catch (requestError) { setError(requestError.message); }
    return false;
  }

  const isAdmin = user && user.role !== "staff";
  const canAudit = user?.role === "superadmin";
  const filteredCustomers = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return data.customers;
    return data.customers.filter((customer) => `${customer.name} ${customer.customerCode} ${customer.mobile}`.toLowerCase().includes(term));
  }, [data.customers, search]);

  if (!token || showLogin) return <Login onSubmit={login} error={error} />;
  if (!user) return <div className="loading-screen">Loading your workspace…</div>;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">O</span><span>office<span className="brand-light">crm</span><small>CLIENT SERVICES</small></span></div>
        <div className="nav-label">WORKSPACE</div>
        <nav>
          {navigation.filter(([id]) => (id !== "staff" || isAdmin) && (id !== "activity" || canAudit)).map(([id, label, icon]) => (
            <button key={id} className={`nav-item ${page === id ? "active" : ""}`} onClick={() => setPage(id)}>
              <span className="nav-icon">{icon}</span>{label}{id === "tasks" && data.dashboard?.openTasks > 0 && <span className="nav-count">{data.dashboard.openTasks}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card"><span className="help-icon">?</span><b>Need a hand?</b><p>Your customer records and files are stored securely.</p></div>
          <div className="profile">
            <div className="avatar">{initials(user.name)}</div>
            <div className="profile-copy"><b>{user.name}</b><span>{roleLabel(user.role)}</span></div>
            <button className="icon-button" title="Sign out" onClick={logout}>↗</button>
          </div>
        </div>
      </aside>
      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumbs">Workspace <span>/</span> <b>{navigation.find(([id]) => id === page)?.[1] || "Overview"}</b></div>
          <div className="topbar-right"><span className="live-dot" /> Office workspace <div className="avatar avatar-small">{initials(user.name)}</div></div>
        </header>
        <div className="content">
          {error && <div className="alert alert-error"><span>{error}</span><button onClick={() => setError("")}>×</button></div>}
          {notice && <div className="alert alert-success"><span>{notice}</span><button onClick={() => setNotice("")}>×</button></div>}
          {loading && <div className="refresh-indicator">Updating records…</div>}
          {page === "overview" && <Overview user={user} data={data} setPage={setPage} />}
          {page === "customers" && <Customers customers={filteredCustomers} allCustomers={data.customers} users={data.users} staff={user} search={search} setSearch={setSearch} runAction={runAction} api={api} isAdmin={isAdmin} />}
          {page === "tasks" && <Tasks tasks={data.tasks} customers={data.customers} sops={data.sops} runAction={runAction} api={api} />}
          {page === "sops" && <Sops sops={data.sops} isAdmin={isAdmin} runAction={runAction} api={api} />}
          {page === "documents" && <Documents documents={data.documents} customers={data.customers} api={api} runAction={runAction} />}
          {page === "staff" && isAdmin && <Staff users={data.users} isSuperAdmin={canAudit} api={api} runAction={runAction} />}
          {page === "activity" && canAudit && <Activity logs={data.logs} />}
        </div>
        <footer>Office CRM <span>•</span> Private workspace <span className="footer-date">{new Date().toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}</span></footer>
      </main>
      {user.mustChangePassword && <PasswordDialog api={api} onComplete={() => { setUser((value) => ({ ...value, mustChangePassword: false })); refresh(); }} />}
    </div>
  );
}

function Login({ onSubmit, error }) {
  return <main className="login-page">
    <div className="login-decoration decoration-one" /><div className="login-decoration decoration-two" />
    <section className="login-card">
      <div className="brand login-brand"><span className="brand-mark">O</span><span>office<span className="brand-light">crm</span><small>CLIENT SERVICES</small></span></div>
      <div className="login-eyebrow">WELCOME BACK</div>
      <h1>Your office, in sync.</h1>
      <p className="login-description">Sign in to manage your customers, daily tasks and documents.</p>
      {error && <div className="alert alert-error">{error}</div>}
      <form className="form-stack" onSubmit={onSubmit}>
        <label>Work email<input name="email" type="email" autoComplete="username" placeholder="you@company.com" required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" placeholder="Enter your password" required /></label>
        <button className="button button-primary button-wide" type="submit">Sign in <span>→</span></button>
      </form>
      <div className="login-foot"><span className="lock-icon">⌑</span> Authorized staff access only</div>
    </section>
    <div className="login-caption">A little more clarity in every customer conversation.</div>
  </main>;
}

function Overview({ user, data, setPage }) {
  const stats = [
    { label: user.role === "staff" ? "My customers" : "Total customers", value: data.dashboard?.customers ?? "—", note: "Customer records", icon: "♧", color: "lavender" },
    { label: user.role === "staff" ? "My tasks" : "Tasks in progress", value: data.dashboard?.openTasks ?? "—", note: `${data.dashboard?.tasks ?? 0} total tasks`, icon: "✓", color: "mint" },
    { label: "Documents", value: data.dashboard?.documents ?? "—", note: "Files on record", icon: "▤", color: "peach" },
  ];
  return <div className="page-enter">
    <div className="page-heading heading-row"><div><div className="eyebrow">YOUR DAY AT A GLANCE</div><h1>Good {timeGreeting()}, {user.name.split(" ")[0]} <span className="wave">✦</span></h1><p>Here’s what’s happening across your customer desk today.</p></div><div className="today-pill"><span>◷</span> {new Date().toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}</div></div>
    <div className="stats-grid">{stats.map((stat) => <div className="stat-card" key={stat.label}><div className={`stat-icon ${stat.color}`}>{stat.icon}</div><span className="stat-label">{stat.label}</span><b className="stat-value">{stat.value}</b><span className="stat-note">{stat.note}</span></div>)}</div>
    <section className="section-block">
      <div className="section-heading"><div><h2>Quick actions</h2><p>Pick up where your customers need you.</p></div></div>
      <div className="quick-grid">
        <button className="quick-card" onClick={() => setPage("customers")}><span className="quick-icon qi-blue">＋</span><span><b>Register a customer</b><small>Add a new customer visit</small></span><i>→</i></button>
        <button className="quick-card" onClick={() => setPage("tasks")}><span className="quick-icon qi-green">✓</span><span><b>Create a task</b><small>Keep the next step moving</small></span><i>→</i></button>
        <button className="quick-card" onClick={() => setPage("documents")}><span className="quick-icon qi-orange">↥</span><span><b>Find a document</b><small>View customer files</small></span><i>→</i></button>
      </div>
    </section>
    <section className="section-block">
      <div className="section-heading"><div><h2>Recent sign-ins</h2><p>Your login activity is recorded for office attendance.</p></div></div>
      <div className="table-card"><table><thead><tr><th>TEAM MEMBER</th><th>DATE & TIME</th><th>STATUS</th></tr></thead><tbody>
        {(data.dashboard?.recentVisits || []).map((visit) => <tr key={visit._id}><td><div className="person-cell"><span className="avatar avatar-tiny">{initials(visit.user?.name || user.name)}</span><b>{visit.user?.name || user.name}</b></div></td><td>{fmtDate(visit.loginAt)}</td><td><span className="status-badge status-active"><i /> Signed in</span></td></tr>)}
        {!data.dashboard?.recentVisits?.length && <EmptyRow colSpan={3} text="Your sign-in history will appear here." />}
      </tbody></table></div>
    </section>
  </div>;
}

function Customers({ customers, allCustomers, users, staff, search, setSearch, runAction, api, isAdmin }) {
  const [showForm, setShowForm] = useState(false);
  const [selected, setSelected] = useState("");
  const [editCustomer, setEditCustomer] = useState(null);
  const [visitReason, setVisitReason] = useState("");
  const [customerForVisit, setCustomerForVisit] = useState("");
  const [uploading, setUploading] = useState("");
  const staffOptions = users.filter((item) => item.role === "staff" && item.active);
  async function createCustomer(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (await runAction(() => api("/api/customers", { method: "POST", body: JSON.stringify({ name: form.get("name"), mobile: form.get("mobile"), reason: form.get("reason"), assignedStaff: form.get("assignedStaff") || undefined }) }), "Customer registered.")) setShowForm(false);
  }
  async function recordVisit(event) {
    event.preventDefault();
    await runAction(() => api(`/api/customers/${customerForVisit}/visits`, { method: "POST", body: JSON.stringify({ reason: visitReason }) }), "Visit added to the customer record.");
    setCustomerForVisit("");
    setVisitReason("");
  }
  async function saveCustomer(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (await runAction(() => api(`/api/customers/${editCustomer._id}`, { method: "PATCH", body: JSON.stringify({ name: form.get("name"), mobile: form.get("mobile"), assignedStaff: form.get("assignedStaff") }) }), "Customer record updated.")) setEditCustomer(null);
  }
  async function exportCustomers() {
    const response = await fetch("/api/reports/customers.xlsx", { headers: { Authorization: `Bearer ${sessionStorage.getItem("crm-token")}` } });
    if (!response.ok) { const result = await response.json().catch(() => ({})); throw new Error(result.error || "Could not export customer records."); }
    const blob = await response.blob();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "office-crm-customers.xlsx";
    link.click();
    URL.revokeObjectURL(link.href);
  }
  async function uploadFile(customerId, file) {
    if (!file) return;
    setUploading(customerId);
    await runAction(() => { const body = new FormData(); body.append("file", file); return api(`/api/customers/${customerId}/documents`, { method: "POST", body }); }, "Document uploaded.");
    setUploading("");
  }
  return <div className="page-enter">
    <div className="page-heading heading-row"><div><div className="eyebrow">CUSTOMER DIRECTORY</div><h1>Customers</h1><p>Every conversation starts with knowing who’s in front of you.</p></div><div className="heading-actions">{isAdmin && <button className="button button-secondary" onClick={() => runAction(exportCustomers, "Excel export downloaded.")}>↓ Export Excel</button>}<button className="button button-primary" onClick={() => setShowForm(true)}><span>＋</span> Register customer</button></div></div>
    <div className="toolbar"><div className="searchbox"><span>⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, customer ID, or mobile" /></div><span className="result-count">{customers.length} {customers.length === 1 ? "customer" : "customers"}</span></div>
    {customerForVisit && <form className="inline-form" onSubmit={recordVisit}><b>Record a new visit</b><input value={visitReason} onChange={(event) => setVisitReason(event.target.value)} placeholder="Reason for visit" required /><button className="button button-primary button-small">Save visit</button><button type="button" className="text-button" onClick={() => setCustomerForVisit("")}>Cancel</button></form>}
    <div className="table-card"><table><thead><tr><th>CUSTOMER</th><th>CUSTOMER ID</th><th>MOBILE</th><th>LAST VISIT</th><th>ASSIGNED STAFF</th><th></th></tr></thead><tbody>
      {customers.map((customer) => <Fragment key={customer._id}><tr className={selected === customer._id ? "expanded-row" : ""}>
        <td><button className="customer-link" onClick={() => setSelected(selected === customer._id ? "" : customer._id)}><span className="avatar avatar-tiny">{initials(customer.name)}</span><b>{customer.name}</b></button></td>
        <td><span className="code">{customer.customerCode}</span></td><td>{customer.mobile}</td><td>{fmtDate(customer.visits?.at(-1)?.visitedAt || customer.createdAt)}</td><td>{customer.assignedStaff?.name || "—"}</td>
        <td><button className="icon-button" title="Customer actions" onClick={() => setSelected(selected === customer._id ? "" : customer._id)}>···</button></td>
      </tr>{selected === customer._id && <tr className="customer-detail-row"><td colSpan="6"><div className="customer-detail">
          <div><b>Visit history</b>{customer.visits?.slice().reverse().map((visit, index) => <div className="visit-line" key={index}><span className="timeline-dot" /><span>{visit.reason}</span><small>{fmtDate(visit.visitedAt)}</small></div>)}</div>
          <div className="customer-actions">{isAdmin && <button className="button button-secondary button-small" onClick={() => setEditCustomer(customer)}>Edit record</button>}<button className="button button-secondary button-small" onClick={() => setCustomerForVisit(customer._id)}>＋ Add visit</button>
            <label className="button button-secondary button-small upload-label">{uploading === customer._id ? "Uploading…" : "↥ Upload document"}<input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" disabled={uploading === customer._id} onChange={(event) => uploadFile(customer._id, event.target.files?.[0])} /></label>
          </div>
        </div></td></tr>}</Fragment>)}
      {!customers.length && <EmptyRow colSpan={6} text={allCustomers.length ? "No customers match your search." : "No customers yet. Register your first customer to get started."} />}
    </tbody></table></div>
    {showForm && <Modal title="Register a customer" onClose={() => setShowForm(false)}><form className="form-stack" onSubmit={createCustomer}>
      <label>Customer name<input name="name" placeholder="Full name" required /></label><label>Mobile number<input name="mobile" type="tel" placeholder="Phone number" required /></label>
      <label>Reason for visit<textarea name="reason" placeholder="What brings them in today?" required /></label>
      {isAdmin && <label>Assign staff member<select name="assignedStaff" required defaultValue=""><option value="" disabled>Select a staff member</option>{staffOptions.map((person) => <option value={person.id} key={person.id}>{person.name}</option>)}</select></label>}
      {isAdmin && !staffOptions.length && <p className="form-hint">Add an active staff account before registering a customer as an admin.</p>}
      <div className="form-actions"><button type="button" className="button button-secondary" onClick={() => setShowForm(false)}>Cancel</button><button className="button button-primary" disabled={isAdmin && !staffOptions.length}>Save customer</button></div>
    </form></Modal>}
    {editCustomer && <Modal title="Edit customer record" onClose={() => setEditCustomer(null)}><form className="form-stack" onSubmit={saveCustomer}>
      <label>Customer name<input name="name" defaultValue={editCustomer.name} required /></label><label>Mobile number<input name="mobile" type="tel" defaultValue={editCustomer.mobile} required /></label>
      <label>Assigned staff member<select name="assignedStaff" defaultValue={editCustomer.assignedStaff?._id || ""} required>{staffOptions.map((person) => <option value={person.id} key={person.id}>{person.name}</option>)}</select></label>
      <div className="form-actions"><button type="button" className="button button-secondary" onClick={() => setEditCustomer(null)}>Cancel</button><button className="button button-primary">Save changes</button></div>
    </form></Modal>}
  </div>;
}

function Tasks({ tasks, customers, sops, runAction, api }) {
  const [showForm, setShowForm] = useState(false);
  const [activeTask, setActiveTask] = useState("");
  async function createTask(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (await runAction(() => api("/api/tasks", { method: "POST", body: JSON.stringify({ customer: form.get("customer"), sop: form.get("sop") || undefined, taskName: form.get("taskName"), details: form.get("details"), paymentMethod: form.get("paymentMethod"), amount: Number(form.get("amount") || 0) }) }), "Task created.")) setShowForm(false);
  }
  async function updateTask(task, patch) {
    await runAction(() => api(`/api/tasks/${task._id}`, { method: "PATCH", body: JSON.stringify(patch) }), "Task updated.");
  }
  return <div className="page-enter">
    <div className="page-heading heading-row"><div><div className="eyebrow">KEEP THE WORK MOVING</div><h1>Task management</h1><p>Track each customer request from first visit to completion.</p></div><button className="button button-primary" onClick={() => setShowForm(true)}><span>＋</span> Create task</button></div>
    <div className="task-list">{tasks.map((task) => <article className="task-card" key={task._id}>
      <div className="task-main"><span className={`task-status-mark mark-${task.status}`} />
        <div className="task-title-area"><div className="task-kicker">{task.customer?.customerCode || "Customer"} <span>·</span> {task.customer?.name || "—"}</div><h3>{task.taskName}</h3><p>{task.details || task.sop?.taskName || "No additional task details."}</p></div>
        <select className={`status-select status-${task.status}`} value={task.status} onChange={(event) => updateTask(task, { status: event.target.value })}>{statuses.map((status) => <option key={status} value={status}>{statusNames[status]}</option>)}</select>
      </div>
      <div className="task-meta"><span>♙ {task.staff?.name || "Staff"}</span><span>◷ {fmtDate(task.updatedAt)}</span>{task.paymentMethod && <span>◇ {task.paymentMethod} · {Number(task.amount || 0).toFixed(2)}</span>}</div>
      {!!task.requiredDocuments?.length && <div className="checklist"><b>Required documents</b><div className="checklist-items">{task.requiredDocuments.map((doc) => <label key={doc}><input type="checkbox" checked={task.documentsReceived?.includes(doc)} onChange={(event) => updateTask(task, { documentsReceived: event.target.checked ? [...(task.documentsReceived || []), doc] : (task.documentsReceived || []).filter((item) => item !== doc) })} />{doc}</label>)}</div>
        {task.pendingDocuments?.length > 0 && <small className="pending-note">Still needed: {task.pendingDocuments.join(", ")}</small>}
      </div>}
    </article>)}{!tasks.length && <div className="empty-card"><span>✓</span><h3>No tasks on the board</h3><p>Create a task for a customer visit to keep next steps clear.</p></div>}</div>
    {showForm && <Modal title="Create a task" onClose={() => setShowForm(false)}><form className="form-stack" onSubmit={createTask}>
      <label>Customer<select name="customer" required defaultValue=""><option value="" disabled>Select a customer</option>{customers.map((customer) => <option key={customer._id} value={customer._id}>{customer.customerCode} — {customer.name}</option>)}</select></label>
      <label>Use an SOP checklist<select name="sop" defaultValue=""><option value="">No SOP selected</option>{sops.map((sop) => <option key={sop._id} value={sop._id}>{sop.taskName}</option>)}</select></label>
      <label>Task name<input name="taskName" placeholder="What needs to be done?" /></label><label>Task details<textarea name="details" placeholder="Additional details or follow-up notes" /></label>
      <div className="split-fields"><label>Payment method<select name="paymentMethod"><option value="">Not recorded</option><option>Cash</option><option>Card</option><option>Bank transfer</option><option>UPI</option><option>Other</option></select></label><label>Amount<input name="amount" type="number" min="0" step="0.01" placeholder="0.00" /></label></div>
      <div className="form-actions"><button type="button" className="button button-secondary" onClick={() => setShowForm(false)}>Cancel</button><button className="button button-primary">Create task</button></div>
    </form></Modal>}
  </div>;
}

function Sops({ sops, isAdmin, runAction, api }) {
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  async function saveSop(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = { taskName: form.get("taskName"), description: form.get("description"), requiredDocuments: String(form.get("requiredDocuments") || "").split("\n").map((item) => item.trim()).filter(Boolean) };
    const endpoint = editing ? `/api/sops/${editing._id}` : "/api/sops";
    const method = editing ? "PATCH" : "POST";
    if (await runAction(() => api(endpoint, { method, body: JSON.stringify(payload) }), editing ? "SOP updated." : "SOP added to the library.")) {
      setShowForm(false);
      setEditing(null);
    }
  }
  return <div className="page-enter">
    <div className="page-heading heading-row"><div><div className="eyebrow">STANDARD OPERATING PROCEDURES</div><h1>SOP library</h1><p>Give every task a clear, repeatable checklist.</p></div>{isAdmin && <button className="button button-primary" onClick={() => setShowForm(true)}><span>＋</span> Create SOP</button>}</div>
    <div className="sop-grid">{sops.map((sop) => <article className="sop-card" key={sop._id}><div className="sop-card-top"><span className="sop-icon">▤</span><span className="mini-pill">{sop.requiredDocuments?.length || 0} documents</span></div><h3>{sop.taskName}</h3><p>{sop.description || "A consistent process for handling this request."}</p><div className="sop-doc-list"><b>REQUIRED DOCUMENTS</b>{sop.requiredDocuments?.length ? sop.requiredDocuments.map((doc) => <span key={doc}><i>✓</i>{doc}</span>) : <small>No required documents listed.</small>}</div>{isAdmin && <button className="text-button sop-edit" onClick={() => { setEditing(sop); setShowForm(true); }}>Edit SOP →</button>}</article>)}
      {!sops.length && <div className="empty-card"><span>▤</span><h3>Your SOP library is ready</h3><p>{isAdmin ? "Create your first standard procedure and document checklist." : "Your admin has not added any procedures yet."}</p></div>}</div>
    {showForm && <Modal title={editing ? "Edit standard procedure" : "Create standard procedure"} onClose={() => { setShowForm(false); setEditing(null); }}><form className="form-stack" onSubmit={saveSop}><label>Task type<input name="taskName" defaultValue={editing?.taskName || ""} placeholder="e.g. New account opening" required /></label><label>Procedure description<textarea name="description" defaultValue={editing?.description || ""} placeholder="Steps or guidance for staff" /></label><label>Required documents <span className="label-note">One item per line</span><textarea name="requiredDocuments" defaultValue={editing?.requiredDocuments?.join("\n") || ""} placeholder={"Proof of identity\nProof of address"} rows="5" /></label><div className="form-actions"><button type="button" className="button button-secondary" onClick={() => { setShowForm(false); setEditing(null); }}>Cancel</button><button className="button button-primary">{editing ? "Save changes" : "Save SOP"}</button></div></form></Modal>}
  </div>;
}

function Documents({ documents, customers, api, runAction }) {
  const [selectedCustomer, setSelectedCustomer] = useState("");
  async function upload(event) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const file = formElement.elements.file.files[0];
    if (!file || !selectedCustomer) return;
    if (await runAction(() => { const body = new FormData(); body.append("file", file); return api(`/api/customers/${selectedCustomer}/documents`, { method: "POST", body }); }, "Document uploaded.")) formElement.reset();
  }
  async function download(record) {
    const response = await fetch(`/api/documents/${record._id}/download`, { headers: { Authorization: `Bearer ${sessionStorage.getItem("crm-token")}` } });
    if (!response.ok) { const result = await response.json().catch(() => ({})); throw new Error(result.error || "Could not download file."); }
    const blob = await response.blob();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = record.originalName;
    link.click();
    URL.revokeObjectURL(link.href);
  }
  async function viewFile(record) {
    const tab = window.open("about:blank", "_blank");
    if (!tab) throw new Error("Allow pop-ups for this site to view customer files.");
    const response = await fetch(`/api/documents/${record._id}/download`, { headers: { Authorization: `Bearer ${sessionStorage.getItem("crm-token")}` } });
    if (!response.ok) { tab.close(); const result = await response.json().catch(() => ({})); throw new Error(result.error || "Could not open file."); }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    tab.location = url;
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  return <div className="page-enter">
    <div className="page-heading heading-row"><div><div className="eyebrow">CUSTOMER FILES</div><h1>Documents</h1><p>Private customer records, all in one place.</p></div></div>
    <form className="upload-panel" onSubmit={upload}><div className="upload-panel-copy"><span className="upload-illustration">↥</span><div><b>Add a customer document</b><p>PDF, JPG or PNG · up to 10 MB per file</p></div></div><select value={selectedCustomer} onChange={(event) => setSelectedCustomer(event.target.value)} required><option value="" disabled>Select customer</option>{customers.map((customer) => <option key={customer._id} value={customer._id}>{customer.customerCode} — {customer.name}</option>)}</select><label className="button button-primary upload-label">Choose file<input name="file" type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" required /></label><button className="button button-secondary">Upload</button></form>
    <div className="section-heading document-heading"><div><h2>Recently uploaded</h2><p>Only staff with access to the customer can view or download these files.</p></div><span className="result-count">{documents.length} files</span></div>
    <div className="table-card"><table><thead><tr><th>FILE</th><th>CUSTOMER</th><th>UPLOADED BY</th><th>DATE ADDED</th><th>SIZE</th><th></th></tr></thead><tbody>
      {documents.map((item) => <tr key={item._id}><td><div className="file-cell"><span className={`file-icon ${item.mimeType === "application/pdf" ? "pdf" : "image"}`}>{item.mimeType === "application/pdf" ? "PDF" : "IMG"}</span><span><b>{item.originalName}</b><small>{item.mimeType}</small></span></div></td><td><b>{item.customer?.name || "—"}</b><small className="sub-cell">{item.customer?.customerCode}</small></td><td>{item.uploadedBy?.name || "—"}</td><td>{fmtDate(item.createdAt)}</td><td>{formatBytes(item.size)}</td><td><div className="table-actions"><button className="button button-secondary button-small" onClick={() => runAction(() => viewFile(item), "Document opened in a new tab.")}>View</button><button className="button button-secondary button-small" onClick={() => runAction(() => download(item), "Download started.")}>↓ Download</button></div></td></tr>)}
      {!documents.length && <EmptyRow colSpan={6} text="Uploaded customer files will appear here." />}
    </tbody></table></div>
  </div>;
}

function Staff({ users, isSuperAdmin, api, runAction }) {
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  async function createUser(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (await runAction(() => api("/api/users", { method: "POST", body: JSON.stringify({ name: form.get("name"), email: form.get("email"), role: form.get("role"), password: form.get("password") }) }), "Account created. The user must change their temporary password at first sign-in.")) setShowForm(false);
  }
  async function updateUser(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (await runAction(() => api(`/api/users/${editing.id}`, { method: "PATCH", body: JSON.stringify({ name: form.get("name") }) }), "Account updated.")) setEditing(null);
  }
  return <div className="page-enter">
    <div className="page-heading heading-row"><div><div className="eyebrow">PEOPLE & PERMISSIONS</div><h1>Staff & access</h1><p>Manage your team’s accounts and review sign-in activity.</p></div><button className="button button-primary" onClick={() => setShowForm(true)}><span>＋</span> Add account</button></div>
    <div className="table-card"><table><thead><tr><th>TEAM MEMBER</th><th>ROLE</th><th>LAST SIGN-IN</th><th>ACCOUNT</th><th></th></tr></thead><tbody>{users.map((person) => <tr key={person.id}><td><div className="person-cell"><span className="avatar avatar-tiny">{initials(person.name)}</span><span><b>{person.name}</b><small>{person.email}</small></span></div></td><td><span className={`role-pill role-${person.role}`}>{roleLabel(person.role)}</span></td><td>{fmtDate(person.lastLogin)}</td><td><span className={`status-badge ${person.active ? "status-active" : "status-inactive"}`}><i />{person.active ? "Active" : "Deactivated"}</span></td><td><button className="text-button" onClick={() => setEditing(person)}>Edit</button><button className="text-button" onClick={() => runAction(() => api(`/api/users/${person.id}`, { method: "PATCH", body: JSON.stringify({ active: !person.active }) }), person.active ? "Account deactivated." : "Account reactivated.")}>{person.active ? "Deactivate" : "Reactivate"}</button></td></tr>)}
      {!users.length && <EmptyRow colSpan={5} text="Add a team account to get started." />}
    </tbody></table></div>
    {editing && <Modal title="Edit account" onClose={() => setEditing(null)}><form className="form-stack" onSubmit={updateUser}><label>Full name<input name="name" defaultValue={editing.name} required /></label><p className="field-note">Account email and role cannot be changed here.</p><div className="form-actions"><button type="button" className="button button-secondary" onClick={() => setEditing(null)}>Cancel</button><button className="button button-primary">Save changes</button></div></form></Modal>}
    {showForm && <Modal title="Create a team account" onClose={() => setShowForm(false)}><form className="form-stack" onSubmit={createUser}><label>Full name<input name="name" placeholder="Team member name" required /></label><label>Work email<input name="email" type="email" placeholder="name@company.com" required /></label>{isSuperAdmin && <label>Account role<select name="role"><option value="staff">Staff</option><option value="admin">Admin</option></select></label>}<label>Temporary password<input name="password" type="password" minLength="12" placeholder="At least 12 characters" required /><span className="field-note">They’ll be required to set a new password on first sign-in.</span></label><div className="form-actions"><button type="button" className="button button-secondary" onClick={() => setShowForm(false)}>Cancel</button><button className="button button-primary">Create account</button></div></form></Modal>}
  </div>;
}

function Activity({ logs }) {
  return <div className="page-enter">
    <div className="page-heading"><div className="eyebrow">SUPER ADMIN VIEW</div><h1>Audit activity</h1><p>Review administrative and customer-record actions across your office.</p></div>
    <div className="activity-feed">{logs.map((log) => <div className="activity-item" key={log._id}><span className="activity-mark">◷</span><div><b>{log.actor?.name || "System"} <span className="activity-action">{log.action.replaceAll("_", " ")}</span></b><p>{log.targetType}{log.details ? ` · ${log.details}` : ""}</p></div><time>{fmtDate(log.createdAt)}</time></div>)}{!logs.length && <div className="empty-card"><p>Audit events will appear here as your team works.</p></div>}</div>
  </div>;
}

function PasswordDialog({ api, onComplete }) {
  const [message, setMessage] = useState("");
  async function submit(event) {
    event.preventDefault();
    const password = new FormData(event.currentTarget).get("password");
    try {
      await api("/api/auth/password", { method: "PATCH", body: JSON.stringify({ password }) });
      onComplete();
    } catch (error) { setMessage(error.message); }
  }
  return <div className="modal-backdrop"><section className="modal-card"><div className="modal-header"><div><div className="eyebrow">ACCOUNT SECURITY</div><h2>Set a new password</h2><p>Your administrator created a temporary password. Choose a new one to continue.</p></div></div>{message && <div className="alert alert-error">{message}</div>}<form className="form-stack" onSubmit={submit}><label>New password<input type="password" name="password" minLength="12" autoComplete="new-password" placeholder="At least 12 characters" required /></label><button className="button button-primary button-wide">Update password</button></form></section></div>;
}

function Modal({ title, onClose, children }) {
  useEffect(() => { function escape(event) { if (event.key === "Escape") onClose(); } window.addEventListener("keydown", escape); return () => window.removeEventListener("keydown", escape); }, [onClose]);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="modal-card"><div className="modal-header"><div><div className="eyebrow">OFFICE CRM</div><h2>{title}</h2></div><button className="icon-button close-button" onClick={onClose}>×</button></div>{children}</section></div>;
}
function EmptyRow({ colSpan, text }) { return <tr><td colSpan={colSpan} className="empty-cell">{text}</td></tr>; }
function roleLabel(role) { return ({ superadmin: "Super admin", admin: "Admin", staff: "Staff" })[role] || role; }
function initials(name = "") { return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join(""); }
function timeGreeting() { const hour = new Date().getHours(); return hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"; }
function formatBytes(bytes = 0) { if (bytes < 1024) return `${bytes} B`; if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`; return `${(bytes / (1024 * 1024)).toFixed(1)} MB`; }
