import type { Metadata } from "next";
import Link from "next/link";
import { LegalContact, LegalPage } from "@/components/legal/legal-page";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "How Calculus Arena uses Google sign-in, player profiles, game records and browser storage.",
};

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" description="How information is used when you visit, sign in and play Calculus Arena.">
      <section>
        <h2>1. About this policy</h2>
        <p>Calculus Arena is the operator name for this competitive calculus service. This policy describes the information handled by the current application. For privacy questions or account requests, contact <LegalContact />.</p>
      </section>
      <section>
        <h2>2. Information we handle</h2>
        <ul>
          <li><strong>Google sign-in:</strong> Google account identifiers, your verified email address and basic profile information supplied during Google OAuth sign-in. Supabase Auth manages identity and session records. You enter your Google password with Google; Calculus Arena does not ask for it.</li>
          <li><strong>Player profile:</strong> your account identifier, email, real name, nickname, onboarding status, account role and profile timestamps. An initial name may be supplied by Google; onboarding asks you to provide or confirm your real name and choose a nickname.</li>
          <li><strong>Optional profile photo:</strong> an image you choose to upload. The app processes the image into WebP format and stores the processed photo in Supabase Storage.</li>
          <li><strong>Game activity:</strong> match participants, question and answer submissions, answer timing, scores, item events, results, match history, wins and losses, Season RP, XP, achievements and progression. Competition administration also uses ranking, eligibility and integrity-review records.</li>
          <li><strong>Browser and connection information:</strong> authentication cookies and local browser preferences described below. Google, Supabase and Vercel also receive connection and request information when you use their services to access this app.</li>
        </ul>
      </section>
      <section>
        <h2>3. Why we use this information</h2>
        <p>We use account and profile information to verify sign-in, create your player profile and control access to your account. We use game records to provide matchmaking, synchronized battles, scoring, ranked results, history and progression, and to review competition integrity. Authorized administrators use relevant account and competition records to operate and support the service.</p>
        <p>The current app requests basic Google sign-in information. It does not request access to Gmail messages, Google Drive files, calendars or contacts.</p>
      </section>
      <section>
        <h2>4. What other players can see</h2>
        <p>Signed-in users with authorized school access can see your nickname, profile photo and game statistics on your individual student profile. The regular leaderboard displays nicknames. Your real name is visible to you and authorized administrators. Administrators can also see real names on live standings and in finalized season exports.</p>
        <p>Authorized administrators can see your verified school Google email on the administrator season standings. Other students cannot see your email, and private authentication details stay private. Signing out does not remove your profile or historical match records.</p>
      </section>
      <section>
        <h2>5. Service providers and storage</h2>
        <p>Google provides sign-in. Supabase provides authentication, the application database and profile-photo storage. Vercel hosts the website and its server endpoints. These providers process information needed to deliver their services. Their infrastructure may process data outside your location.</p>
        <p>Profile photos are stored in a private storage bucket and delivered through application endpoints that check access. Database authorization and account checks limit access to account and game data. No online service can guarantee absolute security.</p>
        <p>Provider information: <a href="https://policies.google.com/privacy">Google Privacy Policy</a>, <a href="https://supabase.com/privacy">Supabase Privacy Policy</a> and <a href="https://vercel.com/legal/privacy-policy">Vercel Privacy Policy</a>.</p>
      </section>
      <section>
        <h2>6. Cookies and browser preferences</h2>
        <p>Supabase authentication cookies keep you signed in and support secure sign-in/session handling. The app uses local storage for sound preferences and session storage for presentation state, such as sounds already played or animations already shown. The current application does not include advertising or third-party analytics tracking code.</p>
        <p>You can sign out or clear browser cookies and storage using your browser controls. Clearing authentication cookies can sign you out, and clearing preferences can reset sound or presentation settings. It does not delete server-side account or match records.</p>
      </section>
      <section>
        <h2>7. Retention and account requests</h2>
        <p>The app retains account, profile and game-history records and does not currently implement automatic account-data expiry or a self-service account-deletion button. This policy does not promise a fixed retention or deletion period. Provider logs and backups can have separate retention practices.</p>
        <p>You can edit your nickname and upload a replacement profile photo through your profile. Real-name corrections and requests to access, correct or delete account information should be sent to <LegalContact />. We may need to verify account ownership. Requests involving shared match or ranking history need to account for records involving other players; we will explain any information that remains.</p>
        <p>You can also manage or revoke Google account access in your Google settings. Revoking Google access does not itself erase your Calculus Arena account or game history. Nothing in this policy takes away privacy rights that apply to you under applicable law.</p>
      </section>
      <section>
        <h2>8. Updates and related terms</h2>
        <p>Changes to this policy will be published on this page with an updated effective date. See the <Link href="/terms">Terms of Service</Link> for use of the game and contact the operator if you have questions about these practices.</p>
      </section>
    </LegalPage>
  );
}
