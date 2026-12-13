"use client";

import { FormEvent, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CalendarCheck2,
  KanbanSquare,
  KeyRound,
  Mail,
  MessagesSquare,
  PlusCircle,
  Search,
  Video,
} from "lucide-react";
import PublicTopbar from "@/components/PublicTopbar";
import { isValidEmail } from "@/lib/emailFlow";

/**
 * The signed-out home page, modelled on Slack's landing page: an email-first
 * entry that hands off to the get-started flow, plus shortcuts for people who
 * already have a workspace or want to create one.
 */
export default function LandingPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isValidEmail(email)) {
      setError("Please enter a valid work email.");
      return;
    }
    setError("");
    router.push(`/get-started?email=${encodeURIComponent(email.trim())}`);
  };

  return (
    <div className="min-h-screen bg-[#F4F6FB] text-slate-900">
      <PublicTopbar signInHref="/signin" />

      <main className="mx-auto w-full max-w-6xl px-4 pb-16 sm:px-6">
        <section className="grid items-center gap-10 pt-8 lg:grid-cols-2 lg:pt-14">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-purple-600">
              Chat · Meet · Connect
            </p>
            <h1 className="mt-3 text-4xl font-black leading-[1.08] tracking-tight sm:text-5xl">
              Your team&apos;s work,
              <span className="bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-800 bg-clip-text text-transparent">
                {" "}
                in one place
              </span>
            </h1>
            <p className="mt-4 max-w-md text-base leading-relaxed text-slate-600">
              Messages, meetings, boards and documents for your whole team. Enter your
              work email to create a workspace — or to find the one you already belong to.
            </p>

            <form onSubmit={handleSubmit} className="mt-7 max-w-md" noValidate>
              <label htmlFor="landing-email" className="text-xs font-semibold text-slate-700">
                Work email
              </label>
              <div className="mt-2 flex gap-2">
                <div className="relative flex-1">
                  <Mail
                    size={16}
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    id="landing-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="w-full rounded-2xl border border-slate-300 bg-white py-3 pl-10 pr-3 text-sm shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-purple-600 focus:ring-4 focus:ring-purple-600/10"
                  />
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95"
                >
                  Continue
                  <ArrowRight size={16} />
                </button>
              </div>
              {error && (
                <p role="alert" className="mt-2 text-xs font-semibold text-rose-600">
                  {error}
                </p>
              )}
              <p className="mt-2.5 text-xs text-slate-500">
                We&apos;ll email you a 6-digit code to confirm this address. No spam, ever.
              </p>
            </form>

            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                href="/get-started"
                className="inline-flex items-center gap-2 rounded-full border border-purple-200 bg-white px-5 py-2.5 text-sm font-semibold text-purple-700 shadow-sm transition-all hover:border-purple-400"
              >
                <PlusCircle size={16} />
                Create a new workspace
              </Link>
              <Link
                href="/signin"
                className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition-all hover:border-slate-400"
              >
                <Search size={16} />
                Find your workspace
              </Link>
            </div>
          </div>

          <div className="relative mx-auto w-full max-w-[520px]">
            <div className="rounded-[2rem] bg-gradient-to-br from-[#581c87] via-[#3b0764] to-[#2e1065] p-3 shadow-2xl shadow-purple-900/30">
              <Image
                src="/login-dashboard-preview.png"
                alt="nannex dashboard preview"
                width={1040}
                height={1040}
                priority
                className="aspect-square w-full rounded-3xl object-cover"
              />
            </div>
          </div>
        </section>

        <section aria-label="What nannex includes" className="mt-16 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              icon: MessagesSquare,
              title: "Team chat",
              text: "Channels and direct messages, organized by workspace.",
            },
            {
              icon: Video,
              title: "Meetings",
              text: "Schedule and join video meetings without leaving the app.",
            },
            {
              icon: KanbanSquare,
              title: "Boards & sprints",
              text: "Roadmaps, tasks and sprints tracked next to the conversation.",
            },
            {
              icon: CalendarCheck2,
              title: "Calendar & files",
              text: "One calendar and one file library for the whole team.",
            },
          ].map(({ icon: Icon, title, text }) => (
            <div key={title} className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-purple-100 text-purple-700">
                <Icon size={20} />
              </div>
              <h2 className="mt-3 text-sm font-bold">{title}</h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">{text}</p>
            </div>
          ))}
        </section>

        <section aria-label="How to get started" className="mt-10 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <h2 className="flex items-center gap-2 text-base font-black">
            <KeyRound size={18} className="text-purple-600" />
            How getting started works
          </h2>
          <ol className="mt-5 grid gap-6 sm:grid-cols-3">
            {[
              {
                step: "1. Enter your work email",
                text: "Tell us who you are — we'll check whether you already have an account or an invitation waiting.",
              },
              {
                step: "2. Confirm with a code",
                text: "We email a 6-digit code. Enter it (or use the link in the email) to prove you own that inbox.",
              },
              {
                step: "3. Create or join a workspace",
                text: "Name your new workspace, or pick the existing one you were invited to, and you're in.",
              },
            ].map(({ step, text }) => (
              <li key={step}>
                <h3 className="text-sm font-bold text-slate-900">{step}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{text}</p>
              </li>
            ))}
          </ol>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-5 text-xs text-slate-500 sm:px-6">
          <p>nannex — Chat. Meet. Connect.</p>
          <nav className="flex gap-5" aria-label="Footer">
            <Link href="/signin" className="font-semibold hover:text-purple-700">Sign in</Link>
            <Link href="/get-started" className="font-semibold hover:text-purple-700">Get started</Link>
            <Link href="/forgot-password" className="font-semibold hover:text-purple-700">Forgot password</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
