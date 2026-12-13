import BrandLogo from "@/components/BrandLogo";
import Link from "next/link";

/** Header for the pre-sign-in pages (landing, get-started, find-workspace). */
export default function PublicTopbar({
  signInHref = "/signin",
  showSignIn = true,
  showGetStarted = true,
}: {
  signInHref?: string;
  showSignIn?: boolean;
  showGetStarted?: boolean;
}) {
  return (
    <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
      <BrandLogo href="/" size="md" />
      <nav className="flex items-center gap-2 sm:gap-3" aria-label="Account">
        {showSignIn && (
          <Link
            href={signInHref}
            className="rounded-full px-4 py-2 text-sm font-semibold text-slate-700 transition-colors hover:bg-white hover:text-slate-900"
          >
            Sign in
          </Link>
        )}
        {showGetStarted && (
          <Link
            href="/get-started"
            className="rounded-full bg-gradient-to-r from-purple-600 to-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-md shadow-purple-600/25 transition-all hover:opacity-95"
          >
            Get started
          </Link>
        )}
      </nav>
    </header>
  );
}
