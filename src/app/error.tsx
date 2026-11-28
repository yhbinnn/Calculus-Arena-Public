"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main id="main-content" className="page-width min-h-[65vh] py-20">
      <p className="eyebrow">Please try again</p>
      <h1 className="mt-4 text-4xl font-semibold">
        We couldn’t load this page.
      </h1>
      <p className="my-6 text-muted">
        Your account information is safe. Check your connection or try again in
        a moment.
      </p>
      <button
        type="button"
        onClick={reset}
        className="button-link button-primary"
      >
        Try again
      </button>
    </main>
  );
}
