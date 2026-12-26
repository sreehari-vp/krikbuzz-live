import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Shell } from "./components/layout/Shell";
import { Home } from "./pages/Home";
import { LeaderboardPage } from "./pages/LeaderboardPage";
import {
  LoginPage,
  MatchPage,
  MatchesPage,
  NotFoundPage,
  SignupPage,
} from "./pages/Pages";
import { PredictionsPage } from "./pages/PredictionsPage";
import { AuthProvider } from "./features/auth/AuthContext";

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Shell />}>
            <Route index element={<Home />} />
            <Route path="matches" element={<MatchesPage />} />
            <Route path="match/:id" element={<MatchPage />} />
            <Route path="predictions" element={<PredictionsPage />} />
            <Route path="leaderboard" element={<LeaderboardPage />} />
            <Route path="login" element={<LoginPage />} />
            <Route path="signup" element={<SignupPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
