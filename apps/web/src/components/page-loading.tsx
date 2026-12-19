export function PageLoading({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="page-loading" role="status" aria-live="polite">
      <span className="spinner big" aria-hidden />
      <span>{label}</span>
    </div>
  );
}
