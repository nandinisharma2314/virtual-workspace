"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Check,
  ChevronDown,
  Columns3,
  FolderOpen,
  Hash,
  Mail,
  MessagesSquare,
  Play,
  Video,
  Zap,
} from "lucide-react";
import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import BrandLogo from "@/components/BrandLogo";
import LandingProductPreview from "@/components/LandingProductPreview";
import { isValidEmail, suggestEmailCorrection } from "@/lib/emailFlow";
import styles from "./LandingPage.module.css";

const rememberedEmailKey = "nannex:landing-email";
const subscribe = () => () => {};
const emptyEmail = () => "";
const shell = "mx-auto w-full max-w-[83rem] px-5 sm:px-9";
const primary =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-[#2524a4] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#19186f]";
const sectionTitle =
  "text-[clamp(2rem,4.2vw,3.4rem)] font-bold leading-[1.06] tracking-[-.053em] text-[#101132]";
const features = [
  {
    label: "Chat",
    title: "Give every conversation a home.",
    description: "Pick up where your team left off in channels and threads.",
    icon: MessagesSquare,
    color: "bg-[#e6e5ff] text-[#3531a3]",
  },
  {
    label: "Meetings",
    title: "Go from a chat to a call.",
    description: "Schedule a meeting and keep the work around it in view.",
    icon: Video,
    color: "bg-[#daf3f1] text-[#1b655f]",
  },
  {
    label: "Boards",
    title: "See who’s doing what.",
    description: "Move cards, assign tasks, and keep the next step visible.",
    icon: Columns3,
    color: "bg-[#efe6ff] text-[#6341a1]",
  },
  {
    label: "Sprints",
    title: "Keep the week moving.",
    description: "Plan a sprint, check off work, and see what’s left.",
    icon: Zap,
    color: "bg-[#fff0d8] text-[#8b551e]",
  },
];
const steps = [
  {
    title: "Verify your email",
    description: "Enter your work email and confirm the six-digit code.",
    icon: Mail,
  },
  {
    title: "Set up your workspace",
    description: "Name your team’s workspace or follow an invitation.",
    icon: FolderOpen,
  },
  {
    title: "Start with your first task",
    description: "Open a channel, set up a board, or schedule your next meeting.",
    icon: Check,
  },
];
const questions = [
  [
    "How do I access a workspace?",
    "You can create your own workspace with your email. To join an existing workspace, follow the invitation you received from a workspace admin.",
  ],
  [
    "What if I already have an account?",
    "After verifying your email, you can sign in and see the workspaces and invitations connected to that address.",
  ],
  [
    "Can I belong to multiple workspaces?",
    "Yes. Each workspace can give you a different role and username. Switch between workspaces from the menu in the top bar.",
  ],
  [
    "Who controls workspace access?",
    "Workspace owners set permissions for inviting members, managing teams, editing tasks, and other actions.",
  ],
  [
    "Do I need to install anything?",
    "Chat, meetings, boards, calendars, files, and documents are all available in your web browser.",
  ],
] as const;

function readRememberedEmail() {
  try {
    return localStorage.getItem(rememberedEmailKey) ?? "";
  } catch {
    return "";
  }
}

function HeroWorkspace({ openDemo }: { openDemo: (index: number) => void }) {
  return (
    <div className={styles.heroVisual}>
      <Image
        src="/landing-indigo-glass.webp"
        alt=""
        fill
        preload
        sizes="(min-width: 1280px) 730px, (min-width: 1024px) 57vw, 100vw"
        className={styles.heroImage}
      />
      <div className={styles.workspace}>
        <div className="flex items-center gap-2 border-b border-[#e7e8f5] px-3 py-2.5 sm:px-4">
          <span className="grid size-7 shrink-0 place-items-center rounded-md bg-[#302bad] text-white">
            <Zap size={14} aria-hidden="true" />
          </span>
          <p className="text-sm font-bold text-[#111338]">Studio workspace</p>
          <span className="ml-auto text-[10px] font-medium text-[#575a78]">Sample</span>
        </div>
        <div className="grid min-h-40 grid-cols-[2.65rem_1fr] sm:grid-cols-[3.2rem_1fr]">
          <div className="flex flex-col items-center gap-1 border-r border-[#e7e8f5] bg-[#f6f6fe] py-2">
            {features.map(({ label, icon: Icon }, index) => (
              <a
                key={label}
                href="#product"
                aria-label={`Explore ${label} demo`}
                onClick={() => openDemo(index)}
                className="grid size-8 place-items-center rounded-md text-[#4e4c84] hover:bg-[#e3e1ff] hover:text-[#2524a4] sm:size-9"
              >
                <Icon size={16} aria-hidden="true" />
              </a>
            ))}
          </div>
          <div className="min-w-0 px-2.5 py-3 sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-[#101132] sm:text-sm">Product launch</p>
              <span className="rounded-full bg-[#e8e6ff] px-2 py-1 text-[9px] font-bold text-[#403aab] sm:text-[10px]">
                Sprint 04
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:gap-3">
              <div className="rounded-lg bg-[#f1f1fc] p-2 sm:p-2.5">
                <p className="mb-2 text-[10px] font-semibold text-[#535478]">In progress</p>
                <p className="rounded-md border border-[#e4e4f2] bg-white px-1.5 py-2 text-[10px] font-semibold text-[#252746] sm:px-2 sm:text-xs">
                  Review launch brief
                </p>
              </div>
              <div className="rounded-lg bg-[#edf7f6] p-2 sm:p-2.5">
                <p className="mb-2 text-[10px] font-semibold text-[#33685f]">Done</p>
                <p className="rounded-md border border-[#dceee9] bg-white px-1.5 py-2 text-[10px] font-semibold text-[#252746] sm:px-2 sm:text-xs">
                  Approve designs
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
      <a href="#product" onClick={() => openDemo(1)} className={styles.heroMeeting}>
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#e2f4ff] text-[#3535a7] sm:size-9">
          <Video size={15} aria-hidden="true" />
        </span>
        <span className="text-[11px] font-bold leading-tight text-[#181941] sm:text-xs">
          Design check-in
          <span className="mt-0.5 block text-[10px] font-medium text-[#575a78]">Try the call controls</span>
        </span>
        <ArrowUpRight size={14} aria-hidden="true" className="ml-auto shrink-0 text-[#4e50a7]" />
      </a>
    </div>
  );
}

export default function LandingPage() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const rememberedEmail = useSyncExternalStore(subscribe, readRememberedEmail, emptyEmail);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(0);
  const email = draft ?? rememberedEmail;
  const suggestion = suggestEmailCorrection(email);

  const updateEmail = (value: string) => {
    setDraft(value);
    setError("");
    try {
      if (value.trim()) localStorage.setItem(rememberedEmailKey, value);
      else localStorage.removeItem(rememberedEmailKey);
    } catch {}
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isValidEmail(email)) {
      setError("Please enter a valid work email.");
      input.current?.focus();
      return;
    }
    router.push(`/get-started?email=${encodeURIComponent(email.trim())}`);
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={`${shell} flex min-h-[4.5rem] items-center justify-between gap-2`}>
          <BrandLogo size="md" />
          <nav
            aria-label="Main navigation"
            className="hidden items-center gap-7 text-sm font-semibold text-[#3c3e68] md:flex"
          >
            <a href="#platform" className="hover:text-[#2724a0]">
              Platform
            </a>
            <a href="#product" className="hover:text-[#2724a0]">
              Product demo
            </a>
            <a href="#workflow" className="hover:text-[#2724a0]">
              How it works
            </a>
            <a href="#faq" className="hover:text-[#2724a0]">
              FAQ
            </a>
          </nav>
          <nav
            aria-label="Account"
            className="flex shrink-0 items-center gap-2.5 text-sm font-semibold sm:gap-5"
          >
            <Link href="/login" className="text-[#3c3e68] hover:text-[#2724a0]">
              Sign in
            </Link>
            <a href="#get-started" className={primary}>
              Get started <ArrowUpRight size={15} aria-hidden="true" className="hidden sm:block" />
            </a>
          </nav>
        </div>
      </header>

      <main>
        <section
          className={`${shell} grid items-center gap-7 py-9 sm:gap-10 sm:py-13 lg:grid-cols-[.92fr_1.08fr] lg:gap-12 lg:py-17`}
          aria-labelledby="landing-title"
        >
          <div className={styles.intro}>
            <h1
              id="landing-title"
              className="max-w-2xl text-[clamp(2.65rem,5.25vw,5.1rem)] font-bold leading-[.98] tracking-[-.067em] text-[#101132]"
            >
              Work moves <span className={styles.accent}>better together.</span>
            </h1>
            <p className="mt-5 max-w-md text-base leading-relaxed text-[#4d5173] sm:text-lg">
              Bring your team’s conversations, meetings, and project plans into one workspace.
            </p>

            <form id="get-started" onSubmit={submit} noValidate className="mt-6 max-w-md">
              <label htmlFor="landing-email" className="mb-2 block text-sm font-semibold text-[#24264e]">
                Work email
              </label>
              <div className="flex flex-col gap-2 min-[390px]:flex-row">
                <div className="relative min-w-0 flex-1">
                  <Mail
                    size={16}
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#666990]"
                  />
                  <input
                    id="landing-email"
                    ref={input}
                    name="email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(event) => updateEmail(event.target.value)}
                    aria-invalid={!!error}
                    aria-describedby={error ? "landing-email-error" : "landing-email-help"}
                    required
                    placeholder="you@company.com"
                    className="h-12 w-full rounded-full border border-[#cdd0e8] bg-white pl-10 pr-3 text-sm text-[#101132] placeholder:text-[#626781] focus:border-[#5148d5] focus:outline-2 focus:outline-[#d9d7ff]"
                  />
                </div>
                <button type="submit" className={`${primary} min-h-12 shrink-0`}>
                  Continue <ArrowRight size={16} aria-hidden="true" />
                </button>
              </div>
              {error && (
                <p id="landing-email-error" role="alert" className="mt-2 text-sm font-medium text-rose-800">
                  {error}
                </p>
              )}
              {!error && suggestion && (
                <p className="mt-2 text-sm text-[#4d5173]">
                  Did you mean{" "}
                  <button
                    type="button"
                    onClick={() => updateEmail(suggestion)}
                    className="font-semibold text-[#2524a4] underline"
                  >
                    {suggestion}
                  </button>
                  ?
                </p>
              )}
              <p id="landing-email-help" className="mt-2 text-sm text-[#525675]">
                We’ll email you a six-digit code to verify your address.
              </p>
            </form>
            <a
              href="#product"
              className="mt-5 inline-flex min-h-10 items-center gap-2 text-sm font-semibold text-[#2524a4] hover:underline"
            >
              <Play size={15} aria-hidden="true" /> Try the interactive demo
            </a>
          </div>
          <HeroWorkspace openDemo={setSelected} />
        </section>

        <section
          id="platform"
          aria-labelledby="platform-title"
          className={`${shell} border-t border-[#e2e4f4] pb-12 pt-10 sm:pb-17 sm:pt-14`}
        >
          <div className="mb-6 flex flex-wrap items-end justify-between gap-3 sm:mb-8">
            <h2 id="platform-title" className={sectionTitle}>
              One place for the workday.
            </h2>
            <a
              href="#product"
              className="inline-flex min-h-10 items-center gap-2 text-sm font-semibold text-[#2524a4] hover:underline"
            >
              Explore the workspace <ArrowDown size={15} aria-hidden="true" />
            </a>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {features.map(({ label, title, description, color, icon: Icon }, index) => (
              <a
                key={label}
                href="#product"
                onClick={() => setSelected(index)}
                className={`group flex min-h-46 flex-col rounded-[1.3rem] border border-[#e1e3f3] bg-white p-5 transition-colors hover:border-[#aaa5ee] ${styles.reveal}`}
              >
                <div className="mb-4 flex items-center justify-between">
                  <span className={`grid size-10 place-items-center rounded-xl ${color}`}>
                    <Icon size={20} aria-hidden="true" />
                  </span>
                  <ArrowUpRight
                    size={17}
                    aria-hidden="true"
                    className="text-[#525581] transition-colors group-hover:text-[#2524a4]"
                  />
                </div>
                <span className="text-xs font-semibold text-[#545977]">{label}</span>
                <h3 className="mt-1 text-lg font-bold leading-snug tracking-tight text-[#1b1d44]">{title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[#525675]">{description}</p>
              </a>
            ))}
          </div>
        </section>

        <section id="product" aria-labelledby="product-heading" className={styles.demoSection}>
          <div
            className={`${shell} grid min-w-0 items-start gap-6 py-11 sm:py-15 lg:grid-cols-[.68fr_1.32fr] lg:gap-12`}
          >
            <div className="lg:pt-6">
              <h2
                id="product-heading"
                className="max-w-sm text-[clamp(2rem,4.5vw,3.8rem)] font-bold leading-[1.03] tracking-[-.055em] text-white"
              >
                Take the workspace for a spin.
              </h2>
              <p className="mt-3 max-w-sm text-base leading-relaxed text-[#d5d6f6]">
                Try a conversation, move a task, or check off a sprint item with sample data.
              </p>
              <div className="mt-5 hidden items-center gap-2.5 text-sm font-medium text-[#c8c9f0] lg:flex">
                <Hash size={16} aria-hidden="true" /> Studio workspace
              </div>
            </div>
            <LandingProductPreview selected={selected} onSelect={setSelected} />
          </div>
        </section>

        <section
          id="workflow"
          aria-labelledby="workflow-heading"
          className={`${shell} grid items-center gap-7 py-12 sm:py-18 lg:grid-cols-[1.04fr_.96fr] lg:gap-14`}
        >
          <div
            className={`relative isolate min-h-66 overflow-hidden rounded-[1.6rem] bg-[#d9dcf1] sm:aspect-[7/5] ${styles.reveal}`}
          >
            <Image
              src="/landing-studio-team.webp"
              alt="Teammates reviewing project sketches at a table"
              fill
              sizes="(min-width: 1280px) 610px, (min-width: 1024px) 51vw, 100vw"
              className="object-cover"
            />
            <span className="absolute bottom-3 left-3 inline-flex items-center gap-2 rounded-full bg-white px-3 py-2 text-xs font-semibold text-[#292959] shadow-sm sm:bottom-5 sm:left-5">
              <CalendarDays size={15} aria-hidden="true" /> Give the team a place to plan
            </span>
          </div>
          <div>
            <h2 id="workflow-heading" className={sectionTitle}>
              Start your workspace in three steps.
            </h2>
            <ol className="mt-5 divide-y divide-[#e3e5f2]">
              {steps.map(({ title, description, icon: Icon }) => (
                <li key={title} className="flex items-start gap-3 py-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#e8e6ff] text-[#3734a7]">
                    <Icon size={17} aria-hidden="true" />
                  </span>
                  <div>
                    <h3 className="text-sm font-bold text-[#171941]">{title}</h3>
                    <p className="mt-0.5 text-sm leading-relaxed text-[#525675]">{description}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section
          id="faq"
          aria-labelledby="faq-heading"
          className={`${shell} grid gap-5 border-t border-[#e2e4f4] py-10 sm:py-14 lg:grid-cols-[.65fr_1.35fr] lg:gap-12`}
        >
          <h2 id="faq-heading" className={sectionTitle}>
            Frequently asked questions
          </h2>
          <div className="divide-y divide-[#e2e4f4] border-y border-[#e2e4f4]">
            {questions.map(([question, answer]) => (
              <details key={question} className="group">
                <summary className="flex min-h-13 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-1 py-3 font-semibold text-[#24264e] hover:text-[#3734a7] [&::-webkit-details-marker]:hidden">
                  {question}
                  <ChevronDown
                    size={18}
                    aria-hidden="true"
                    className="shrink-0 text-[#5e6288] group-open:rotate-180 motion-safe:transition-transform"
                  />
                </summary>
                <p className="pb-4 pl-1 pr-6 text-sm leading-relaxed text-[#525675]">{answer}</p>
              </details>
            ))}
          </div>
        </section>

        <section aria-labelledby="landing-cta" className={`${shell} pb-12`}>
          <div
            className={`flex flex-wrap items-center justify-between gap-5 rounded-[1.7rem] px-6 py-8 sm:px-10 sm:py-10 ${styles.finalCta}`}
          >
            <h2
              id="landing-cta"
              className="max-w-lg text-3xl font-bold leading-tight tracking-[-.04em] text-white sm:text-4xl"
            >
              Bring your next project to nannex.
            </h2>
            <a
              href="#get-started"
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-white px-5 text-sm font-bold text-[#2b249a] hover:bg-[#ebebff]"
            >
              Get started <ArrowUpRight size={16} aria-hidden="true" />
            </a>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#e2e4f4]">
        <div className={`${shell} flex flex-wrap items-center justify-between gap-4 py-5`}>
          <BrandLogo size="sm" priority={false} />
          <nav
            aria-label="Footer"
            className="flex flex-wrap gap-x-5 gap-y-2 text-sm font-semibold text-[#4d5173]"
          >
            <Link href="/login">Sign in</Link>
            <Link href="/get-started">Get started</Link>
            <Link href="/forgot-password">Forgot password</Link>
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
