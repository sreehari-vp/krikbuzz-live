import { Link, useParams } from "react-router-dom";
import { fixtures } from "../lib/fixtures";
import { FixtureList } from "../components/cricket/MatchCard";
import { MatchCentre } from "./Home";
import { EmptyState, PageHeader, ResponsiveContainer } from "../components/ui";
import type { ReactNode } from "react";

export function MatchesPage() {
  return (
    <div className="list-page">
      <div className="container">
        <h1>Matches</h1>
        <p>Illustrative fixtures and results</p>
      </div>
      <FixtureList listing />
    </div>
  );
}
export function MatchPage() {
  const { id } = useParams();
  const match = fixtures.find((f) => f.id === id);
  return match ? (
    <div className="container detail">
      <h1>Match centre</h1>
      <MatchCentre match={match} />
    </div>
  ) : (
    <PageFrame
      eyebrow="Match centre"
      title="Match unavailable"
      description="This fixture is outside the preview collection."
    >
      <Link to="/matches">Browse matches</Link>
    </PageFrame>
  );
}
export function LoginPage() {
  return (
    <PageFrame
      eyebrow="Your account"
      title="Sign in"
      description="Secure fan accounts are planned for a later phase."
    >
      <EmptyState
        title="Account access is not available yet"
        detail="Authentication is not implemented in this foundation. No credentials are collected."
      />
    </PageFrame>
  );
}
export function SignupPage() {
  return (
    <PageFrame
      eyebrow="Your account"
      title="Join Krikbuzz Live"
      description="Fan accounts are planned for a later phase."
    >
      <EmptyState
        title="Sign up is not available yet"
        detail="Authentication is not implemented in this foundation. No credentials are collected."
      />
    </PageFrame>
  );
}
export function NotFoundPage() {
  return (
    <PageFrame
      eyebrow="404"
      title="This over is out of play."
      description="We couldn't find the page you were looking for."
    >
      <Link className="button button-primary" to="/">
        Back to home
      </Link>
    </PageFrame>
  );
}

function PageFrame({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <ResponsiveContainer className="route-page">
      <PageHeader eyebrow={eyebrow} title={title} description={description} />
      <div className="route-content">{children}</div>
    </ResponsiveContainer>
  );
}
