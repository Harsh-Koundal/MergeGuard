import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { organizations, type Organization } from "../auth/api";

export function WorkspaceNav() {
  const [items, setItems] = useState<Organization[]>([]);
  const navigate = useNavigate();
  const location = useLocation();
  const organizationId =
    /^\/organizations\/([^/]+)/.exec(location.pathname)?.[1] ?? "";
  const selectedId =
    organizationId ||
    new URLSearchParams(location.search).get("organization") ||
    "";

  useEffect(() => {
    let active = true;
    organizations
      .list()
      .then(({ organizations: values }) => {
        if (active) setItems(values);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return (
    <nav className="workspace-nav" aria-label="Workspace">
      <Link
        to="/dashboard"
        className={location.pathname === "/dashboard" ? "nav-active" : ""}
      >
        Overview
      </Link>
      <label className="organization-switcher">
        <span className="sr-only">Switch organization</span>
        <select
          aria-label="Switch organization"
          value={selectedId}
          onChange={(event) => {
            const id = event.target.value;
            navigate(
              id
                ? `/organizations/${encodeURIComponent(id)}/repositories`
                : "/organizations",
            );
          }}
        >
          <option value="">Select organization</option>
          {items.map((item) => (
            <option value={item.id} key={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      {selectedId ? (
        <>
          <Link
            to={`/organizations/${selectedId}/repositories`}
            className={
              location.pathname.endsWith("/repositories") ? "nav-active" : ""
            }
          >
            Repositories
          </Link>
          <Link
            to={`/organizations/${selectedId}/members`}
            className={
              location.pathname.endsWith("/members") ? "nav-active" : ""
            }
          >
            Members
          </Link>
          <Link
            to={`/organizations/${selectedId}/activity`}
            className={
              location.pathname.endsWith("/activity") ? "nav-active" : ""
            }
          >
            Activity
          </Link>
        </>
      ) : (
        <Link to="/organizations">Organizations</Link>
      )}
    </nav>
  );
}
