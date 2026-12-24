/** A turning ring. The label is for screen readers; leave it out when words stand next to it. */
export function Spinner({ label, className = "size-4" }: { label?: string; className?: string }) {
  return (
    <span className="inline-flex align-middle">
      <span aria-hidden className={`${className} animate-spin rounded-full border-2 border-current border-t-transparent`} />
      {label && <span className="sr-only">{label}</span>}
    </span>
  );
}
