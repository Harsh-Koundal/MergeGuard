import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { organizations, type Organization } from "../auth/api";

export function Organizations() {
  const [items, setItems] = useState<Organization[]>([]);
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    try {
      const result = await organizations.list();
      setItems(result.organizations);
    } catch {
      setError("Could not load your organizations.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await organizations.create(name);
      setItems((current) => [...current, result.organization]);
      setName("");
    } catch {
      setError("Could not create the organization. Choose a different name and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel wide-panel">
      <Link to="/dashboard" className="back-link">← Dashboard</Link>
      <h1>Organizations</h1>
      <p>Choose an organization to manage its GitHub repositories.</p>
      {error && <p className="alert" role="alert">{error}</p>}
      {loading ? (
        <p role="status">Loading organizations…</p>
      ) : (
        <div className="organization-list">
          {items.map((organization) => (
            <Link
              className="organization-card"
              key={organization.id}
              to={`/organizations/${organization.id}/repositories`}
            >
              <span><strong>{organization.name}</strong><small>{organization.role}</small></span>
              <span>Manage repositories →</span>
            </Link>
          ))}
          {!items.length && <p>No organizations yet. Create one to get started.</p>}
        </div>
      )}
      <form className="create-org" onSubmit={(event) => void create(event)}>
        <label htmlFor="org-name">Create an organization</label>
        <div className="form-row">
          <input
            id="org-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            minLength={2}
            maxLength={80}
            required
            placeholder="Organization name"
          />
          <button className="small-primary" disabled={busy}>{busy ? "Creating…" : "Create"}</button>
        </div>
      </form>
    </section>
  );
}
