/** A computer's name. The attribute hides it in Broadcast mode even if this app never saved it. */
export function ComputerName({
  name,
  className,
}: {
  readonly name: string;
  readonly className?: string | undefined;
}) {
  return (
    <span data-broadcast-secret className={className}>
      {name}
    </span>
  );
}
