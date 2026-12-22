import Link from "next/link";

export default function NotFound() {
  return (
    <div className="page">
      <header className="page-header">
        <h1 className="t-large-title">Page not found</h1>
      </header>
      <div className="card">
        <div className="empty-state">
          <p className="empty-title">There’s nothing at this address.</p>
          <Link href="/" className="btn btn-primary">
            Go to Overview
          </Link>
        </div>
      </div>
    </div>
  );
}
