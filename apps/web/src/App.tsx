import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Shell } from "./components/layout/Shell";
import { Home } from "./pages/Home";
import {
  LoginPage,
  MatchPage,
  MatchesPage,
  NotFoundPage,
  SignupPage,
} from "./pages/Pages";
import { PageHeader, ResponsiveContainer } from "./components/ui";
import { AuthProvider } from "./features/auth/AuthContext";

function PlannedPage({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <ResponsiveContainer className="route-page">
      <PageHeader
        eyebrow="Coming in a future phase"
        title={title}
        description={description}
      />
      <div className="planned-panel">
        <p>This experience is planned and is not available in Phase 1.</p>
      </div>
    </ResponsiveContainer>
  );
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Shell />}>
            <Route index element={<Home />} />
            <Route path="matches" element={<MatchesPage />} />
            <Route path="match/:id" element={<MatchPage />} />
            <Route
              path="predictions"
              element={
                <PlannedPage
                  title="Predictions"
                  description="Make a call, follow the over and compete with the community."
                />
              }
            />
            <Route
              path="leaderboard"
              element={
                <PlannedPage
                  title="Leaderboard"
                  description="See how your match predictions stack up."
                />
              }
            />
            <Route path="login" element={<LoginPage />} />
            <Route path="signup" element={<SignupPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
