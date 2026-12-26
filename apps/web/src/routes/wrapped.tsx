import { createFileRoute, redirect } from "@tanstack/react-router";

import { WrappedPage } from "../components/wrapped/WrappedPage";
import { markWrappedOpened } from "../state/wrappedNotice";
import { currentWrappedYear, FIRST_WRAPPED_YEAR } from "../state/wrappedYear";

function WrappedRoute() {
  const { year } = Route.useSearch();
  return <WrappedPage year={year ?? currentWrappedYear()} />;
}

export const Route = createFileRoute("/wrapped")({
  validateSearch: (search: Record<string, unknown>): { year?: number } => {
    const year = Number(search.year);
    return Number.isInteger(year) && year >= FIRST_WRAPPED_YEAR && year <= currentWrappedYear()
      ? { year }
      : {};
  },
  beforeLoad: ({ context }) => {
    if (
      context.authGateState.status !== "authenticated" &&
      context.authGateState.status !== "hosted-static"
    ) {
      throw redirect({ to: "/pair", replace: true });
    }
  },
  onEnter: markWrappedOpened,
  component: WrappedRoute,
});
