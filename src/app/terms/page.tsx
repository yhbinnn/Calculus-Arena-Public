import type { Metadata } from "next";
import Link from "next/link";
import { LegalContact, LegalPage } from "@/components/legal/legal-page";

export const metadata: Metadata = {
  title: "Terms of Service",
  description: "Account responsibilities, fair play and use of Calculus Arena.",
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" description="Account responsibilities and fair play when using Calculus Arena.">
      <section>
        <h2>1. The service</h2>
        <p>Calculus Arena is the operator name for a competitive calculus game with Google sign-in, player profiles, ranked battles, match history and progression. These terms describe use of the service. If you do not agree to these terms, do not use the service. Questions can be sent to <LegalContact />.</p>
      </section>
      <section>
        <h2>2. Your account</h2>
        <p>Use a Google account you are authorized to use and complete the required profile setup. Do not impersonate another person or use another person’s account without permission. Protect your Google account and sign out on shared devices. Google and Supabase may apply their own sign-in and security requirements.</p>
        <p>If the rules that apply to you require permission from a parent or guardian to use this service or provide information, obtain that permission before using it.</p>
      </section>
      <section>
        <h2>3. Fair play and permitted use</h2>
        <ul>
          <li>Use the provided game controls and respect the match rules shown in the application.</li>
          <li>Do not forge requests, manipulate scores or timing, exploit bugs, or use unauthorized automation or assistance to gain an unfair advantage.</li>
          <li>Do not attempt to access other users’ private account data, administrator functions or infrastructure without authorization.</li>
          <li>Do not use profiles, nicknames or uploaded images to harass, impersonate others, expose someone else’s private information or share unlawful content.</li>
        </ul>
      </section>
      <section>
        <h2>4. Matches, rankings and progression</h2>
        <p>Match outcomes, points, Season RP, XP and achievements are determined by the application’s server-side rules. Disconnects, forfeits, eligibility rules, integrity review and season changes can affect results and rankings. These are game records, not money; the app does not provide a cash-redemption feature.</p>
        <p>Rankings and game performance do not guarantee an academic result or qualification. Refer to the current in-app rules for how a match is scored and counted.</p>
      </section>
      <section>
        <h2>5. Profiles and uploaded content</h2>
        <p>Only submit names, nicknames and images you are entitled to use. The app stores and displays profile information and processes uploaded photos to provide its profile features. Other signed-in users can access shared player information, including real names, nicknames, photos and game statistics, as explained in the <Link href="/privacy">Privacy Policy</Link>.</p>
        <p>Account corrections, privacy requests and reports of inappropriate content can be sent to the operator. The app does not currently provide a self-service account-deletion button.</p>
      </section>
      <section>
        <h2>6. Availability and access restrictions</h2>
        <p>Availability depends on the app and its Google, Supabase and Vercel services. Maintenance, outages, network conditions or provider restrictions can interrupt sign-in or matches. We do not promise uninterrupted operation or error-free results.</p>
        <p>Access may be restricted for account security, abuse or unauthorized activity. Restrictions and signing out do not automatically erase account or competition history. Contact the operator if you believe an account or result needs review.</p>
      </section>
      <section>
        <h2>7. Changes, questions and privacy</h2>
        <p>Updates to these terms will appear here with a revised effective date. These terms do not exclude rights that cannot be excluded under applicable law. The <Link href="/privacy">Privacy Policy</Link> explains account, profile and game-data practices.</p>
        <p>For support, account requests or questions about these terms, contact <LegalContact />.</p>
      </section>
    </LegalPage>
  );
}
