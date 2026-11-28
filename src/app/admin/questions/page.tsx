import { AdminNavigation } from "@/components/admin/admin-navigation";
import { notFound } from "next/navigation";
import { requireProfile } from "@/features/auth/session";
import { QuestionBankAdmin } from "@/components/admin/question-bank-admin";
export const metadata = {
  title: "Question bank",
  robots: { index: false, follow: false },
};
export default async function QuestionBankPage() {
  const context = await requireProfile();
  if (context.profile.role !== "admin") notFound();
  const { data, error } = await context.supabase.rpc("question_bank_list");
  return (
    <main id="main-content" className="mx-auto max-w-5xl space-y-6 px-5 py-12">
      <h1 className="text-3xl">Question bank</h1>
      <AdminNavigation current="/admin/questions" />
      <p>
        Import → draft → teacher validation → publish. Both battle modes use
        published, validated questions.
      </p>
      <QuestionBankAdmin
        initialRows={data ?? []}
        initialError={
          error
            ? "Question bank unavailable. Apply the question-bank migration first."
            : ""
        }
      />
    </main>
  );
}
