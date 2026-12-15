import { ArrowUpRight, LoaderCircle } from "lucide-react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./auth/useAuth";
import { Help } from "./components/Help";
import { WorkspaceNav } from "./components/WorkspaceNav";
import { Dashboard } from "./pages/Dashboard";
import { Login } from "./pages/Login";
import { OrganizationActivity } from "./pages/OrganizationActivity";
import { OrganizationMembers } from "./pages/OrganizationMembers";
import { Organizations } from "./pages/Organizations";
import { Repositories } from "./pages/Repositories";
import { RepositoryDetails } from "./pages/RepositoryDetails";

export function App() {
  const { auth, checkSession, ...logout } = useAuth();
  const signedIn = auth.status === "authenticated";
  return (
    <div className="shell">
      <header>
        <a className="brand" href="/">
          <img src="/mark.svg" width="32" height="35" alt="" />
          MergeGuard
        </a>
        {signedIn ? <WorkspaceNav /> : <Help />}
      </header>
      <main>
        <div className="card">
          <div className="art" aria-hidden="true" />
          {auth.status === "loading" ? (
            <div className="panel loading" role="status">
              <LoaderCircle size={22} aria-hidden /> Checking your session…
            </div>
          ) : auth.status === "unavailable" ? (
            <Login retry={() => void checkSession()} />
          ) : (
            <Routes>
              <Route
                path="/login"
                element={
                  signedIn ? (
                    <Navigate to="/dashboard" replace />
                  ) : (
                    <Login error={auth.error} />
                  )
                }
              />
              <Route
                path="/dashboard"
                element={
                  signedIn ? (
                    <Dashboard session={auth.session} {...logout} />
                  ) : (
                    <Navigate
                      to={
                        auth.loggedOut
                          ? "/login"
                          : "/login?error=" + (auth.error ?? "unauthorized")
                      }
                      replace
                    />
                  )
                }
              />
              <Route
                path="/organizations"
                element={
                  signedIn ? (
                    <Organizations />
                  ) : (
                    <Navigate to="/login" replace />
                  )
                }
              />
              <Route
                path="/organizations/:organizationId/repositories"
                element={
                  signedIn ? <Repositories /> : <Navigate to="/login" replace />
                }
              />
              <Route
                path="/organizations/:organizationId/members"
                element={
                  signedIn ? (
                    <OrganizationMembers />
                  ) : (
                    <Navigate to="/login" replace />
                  )
                }
              />
              <Route
                path="/organizations/:organizationId/activity"
                element={
                  signedIn ? (
                    <OrganizationActivity />
                  ) : (
                    <Navigate to="/login" replace />
                  )
                }
              />
              <Route
                path="/repositories/:repositoryId"
                element={
                  signedIn ? (
                    <RepositoryDetails />
                  ) : (
                    <Navigate to="/login" replace />
                  )
                }
              />
              <Route
                path="*"
                element={
                  <Navigate to={signedIn ? "/dashboard" : "/login"} replace />
                }
              />
            </Routes>
          )}
        </div>
      </main>
      <footer>
        <span>© {new Date().getFullYear()} MergeGuard</span>
        <a
          href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement"
          target="_blank"
          rel="noreferrer"
        >
          GitHub Privacy <ArrowUpRight size={14} aria-hidden />
        </a>
      </footer>
    </div>
  );
}
