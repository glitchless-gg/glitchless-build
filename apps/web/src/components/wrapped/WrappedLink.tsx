import { Link } from "@tanstack/react-router";
import { T } from "gt-react";
import { ArrowRightIcon } from "lucide-react";

import { useWrappedNotice } from "~/state/wrappedNotice";

/** The quiet way in from Usage. It has a dot in December, until this year's Wrapped is opened. */
export function WrappedLink() {
  const isReady = useWrappedNotice();
  return (
    <Link
      to="/wrapped"
      className="ml-auto flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
    >
      {isReady ? <span className="size-1.5 rounded-full bg-primary" /> : null}
      <T>Open Glitchless Wrapped</T>
      <ArrowRightIcon className="size-3.5" />
    </Link>
  );
}
