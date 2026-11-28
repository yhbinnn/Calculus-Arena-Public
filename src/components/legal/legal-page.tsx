import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./legal-page.module.css";

export function LegalContact() {
  const email = process.env.LEGAL_CONTACT_EMAIL?.trim();
  return email && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)
    ? <a href={`mailto:${email}`}>{email}</a>
    : "the operator of this instance";
}

export function LegalPage({ title, description, children }: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <main id="main-content" className={styles.page}>
      <nav className={styles.navigation} aria-label="Legal navigation">
        <Link href="/">Calculus Arena</Link>
        <Link href="/privacy">Privacy Policy</Link>
        <Link href="/terms">Terms of Service</Link>
      </nav>
      <header className={styles.heading}>
        <p className="eyebrow">CALCULUS ARENA</p>
        <h1>{title}</h1>
        <p>{description}</p>
      </header>
      <article className={styles.content}>{children}</article>
      <aside className={styles.contact} aria-label="Contact the operator">
        <strong>Contact Calculus Arena</strong>
        <LegalContact />
      </aside>
    </main>
  );
}
