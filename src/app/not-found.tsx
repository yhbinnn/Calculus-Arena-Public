import { ArrowLeft } from "lucide-react";
import { ButtonLink } from "@/components/ui/button-link";

export default function NotFound() {
  return <main id="main-content" className="page-width min-h-[65vh] py-24"><p className="eyebrow">404 / Out of bounds</p><h1 className="mt-5 text-4xl font-semibold tracking-tight">This page is undefined.</h1><p className="mt-5 text-muted">Let’s get you back to the arena.</p><ButtonLink href="/" className="mt-8"><ArrowLeft size={16} aria-hidden="true" />Back to home</ButtonLink></main>;
}
