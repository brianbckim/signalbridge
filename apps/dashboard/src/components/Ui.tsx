export function PageHeader({
  title,
  children,
}: {
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <section className="pageHeader">
      <h1>{title}</h1>
      <div>{children}</div>
    </section>
  );
}

export function Metric({
  label,
  value,
  tone,
}: {
  label: string;
  value: string | number;
  tone?: string;
}) {
  return (
    <div className={`metric ${tone ?? ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`status status-${status.replaceAll("_", "-")}`}>
      {status}
    </span>
  );
}

export function EmptyState({ text }: { text: string }) {
  return <div className="empty">{text}</div>;
}

export function ErrorMessage({ error }: { error?: unknown }) {
  if (!error) return null;
  return (
    <div className="error" role="alert">
      {error instanceof Error ? error.message : String(error)}
    </div>
  );
}

export function ShortValue({
  value,
  max = 24,
  className = "",
  fallback = "-",
}: {
  value?: string | null;
  max?: number;
  className?: string;
  fallback?: string;
}) {
  const fullValue = value ? String(value) : fallback;
  const isFallback = fullValue === fallback;
  return (
    <code
      className={`shortValue ${className}`.trim()}
      title={isFallback ? undefined : fullValue}
      aria-label={isFallback ? undefined : fullValue}
    >
      {isFallback ? fallback : shortenValue(fullValue, max)}
    </code>
  );
}

export function shortenValue(value: string, max = 24) {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(1, max - 3))}...`;
}
