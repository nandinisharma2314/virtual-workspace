"use client";

import { FormEvent, ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CalendarCheck2,
  Check,
  ChevronDown,
  KanbanSquare,
  KeyRound,
  Mail,
  MessagesSquare,
  Mic,
  PhoneOff,
  PlusCircle,
  Search,
  Video,
  Zap,
} from "lucide-react";
import PublicTopbar from "@/components/PublicTopbar";
import { isValidEmail, suggestEmailCorrection } from "@/lib/emailFlow";

const REMEMBERED_EMAIL_KEY = "nannex:landing-email";

/** Fades content up the first time it scrolls into view. */
function Reveal({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.12 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      className={`${className ?? ""} transition-all duration-700 ${
        visible ? "translate-y-0 opacity-100" : "translate-y-6 opacity-0"
      }`}
    >
      {children}
    </div>
  );
}

function MockAvatar({ initials, color }: { initials: string; color: string }) {
  return (
    <span
      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[10px] font-black text-white ${color}`}
    >
      {initials}
    </span>
  );
}

function ChatPreview() {
  const messages = [
    { initials: "MK", color: "bg-purple-500", name: "Maya K.", time: "9:02 AM", text: "Standup notes are posted in #announcements 📋" },
    { initials: "AR", color: "bg-indigo-500", name: "Alex R.", time: "9:04 AM", text: "Shipping the new onboarding flow today 🚀" },
    { initials: "PS", color: "bg-teal-500", name: "Priya S.", time: "9:05 AM", text: "I'll review the designs this afternoon" },
  ];
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-3.5">
        <span className="text-sm font-black text-slate-900"># announcements</span>
        <span className="text-[11px] font-semibold text-slate-400">24 members</span>
      </div>
      <div className="flex-1 space-y-4 px-5 py-4">
        {messages.map((m) => (
          <div key={m.name} className="flex gap-3">
            <MockAvatar initials={m.initials} color={m.color} />
            <div className="min-w-0">
              <p className="text-xs">
                <span className="font-bold text-slate-900">{m.name}</span>{" "}
                <span className="text-[10px] text-slate-400">{m.time}</span>
              </p>
              <p className="text-[13px] leading-snug text-slate-600">{m.text}</p>
            </div>
          </div>
        ))}
        <div className="flex items-center gap-3 pt-1">
          <MockAvatar initials="PS" color="bg-teal-500" />
          <p className="text-xs text-slate-400">
            Priya is typing
            <span className="ml-1 inline-flex gap-0.5 align-middle">
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400"
                  style={{ animationDelay: `${i * 0.15}s` }}
                />
              ))}
            </span>
          </p>
        </div>
      </div>
      <div className="border-t border-slate-100 px-5 py-3">
        <p className="rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-400">
          Message #announcements
        </p>
      </div>
    </div>
  );
}

function MeetingsPreview() {
  const people = [
    { initials: "MK", name: "Maya K.", color: "from-purple-500 to-indigo-600" },
    { initials: "AR", name: "Alex R.", color: "from-indigo-500 to-blue-600" },
    { initials: "YO", name: "You", color: "from-fuchsia-500 to-purple-600" },
    { initials: "PS", name: "Priya S.", color: "from-teal-500 to-emerald-600" },
  ];
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-3.5">
        <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
        <span className="text-sm font-black text-slate-900">Design review</span>
        <span className="text-[11px] font-semibold text-slate-400">Live · 12:40</span>
      </div>
      <div className="grid flex-1 grid-cols-2 gap-2.5 p-4">
        {people.map((p) => (
          <div
            key={p.name}
            className={`flex flex-col items-center justify-center gap-2 rounded-2xl bg-gradient-to-br ${p.color}`}
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/20 text-sm font-black text-white">
              {p.initials}
            </span>
            <span className="text-[11px] font-bold text-white">{p.name}</span>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-center gap-3 pb-4">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-600">
          <Mic size={16} />
        </span>
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-red-500 text-white">
          <PhoneOff size={16} />
        </span>
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-600">
          <Video size={16} />
        </span>
      </div>
    </div>
  );
}

function BoardsPreview() {
  const columns = [
    { title: "To do", count: 3, cards: ["Release notes draft", "Update pricing page"], tag: "bg-slate-100 text-slate-600" },
    { title: "In progress", count: 2, cards: ["Onboarding flow v2", "API rate limits"], tag: "bg-amber-50 text-amber-700" },
    { title: "Done", count: 5, cards: ["Homepage hero copy", "Q3 roadmap"], tag: "bg-emerald-50 text-emerald-700" },
  ];
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-3.5">
        <span className="text-sm font-black text-slate-900">Product launch board</span>
      </div>
      <div className="grid flex-1 grid-cols-3 gap-2.5 p-4">
        {columns.map((col) => (
          <div key={col.title} className="rounded-2xl bg-slate-50 p-2.5">
            <p className="mb-2 flex items-center justify-between text-[11px] font-black text-slate-600">
              {col.title}
              <span className="rounded-full bg-white px-1.5 py-0.5 text-[9px] font-bold text-slate-400">
                {col.count}
              </span>
            </p>
            <div className="space-y-2">
              {col.cards.map((card) => (
                <div key={card} className="rounded-xl bg-white p-2.5 shadow-xs ring-1 ring-slate-100">
                  <p className="text-[11px] font-semibold leading-snug text-slate-700">{card}</p>
                  <span className={`mt-1.5 inline-block rounded-md px-1.5 py-0.5 text-[9px] font-bold ${col.tag}`}>
                    {col.title}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function SprintsPreview() {
  const rows = [
    { title: "Design onboarding emails", status: "Done", chip: "bg-emerald-50 text-emerald-700" },
    { title: "Fix invite acceptance edge case", status: "In progress", chip: "bg-amber-50 text-amber-700" },
    { title: "Performance pass on dashboard", status: "In progress", chip: "bg-amber-50 text-amber-700" },
    { title: "Prepare release checklist", status: "To do", chip: "bg-slate-100 text-slate-600" },
  ];
  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-slate-100 px-5 py-3.5">
        <div className="flex items-center justify-between">
          <span className="text-sm font-black text-slate-900">Sprint 24</span>
          <span className="text-[11px] font-semibold text-slate-400">Day 6 of 14</span>
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
          <div className="h-full w-[60%] rounded-full bg-gradient-to-r from-purple-600 to-indigo-600" />
        </div>
        <p className="mt-1.5 text-[11px] font-semibold text-slate-400">14 of 23 tasks complete</p>
      </div>
      <div className="flex-1 space-y-1 p-3">
        {rows.map((row) => (
          <div key={row.title} className="flex items-center gap-2.5 rounded-xl px-2.5 py-2.5 hover:bg-slate-50">
            <span
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[10px] font-black ${
                row.status === "Done" ? "bg-emerald-500 text-white" : "ring-1 ring-slate-300"
              }`}
            >
              {row.status === "Done" ? <Check size={12} /> : null}
            </span>
            <p className={`flex-1 truncate text-[13px] font-semibold ${row.status === "Done" ? "text-slate-400 line-through" : "text-slate-700"}`}>
              {row.title}
            </p>
            <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${row.chip}`}>{row.status}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const PREVIEW_TABS = [
  { key: "chat", label: "Chat", icon: MessagesSquare, panel: <ChatPreview /> },
  { key: "meetings", label: "Meetings", icon: Video, panel: <MeetingsPreview /> },
  { key: "boards", label: "Boards", icon: KanbanSquare, panel: <BoardsPreview /> },
  { key: "sprints", label: "Sprints", icon: Zap, panel: <SprintsPreview /> },
] as const;

const FEATURES = [
  {
    icon: MessagesSquare,
    title: "Team chat",
    text: "Channels and direct messages, organized by workspace.",
    details: [
      "Private channels with creator-managed members",
      "Threaded replies, reactions and @mentions",
      "A separate @username for every workspace",
    ],
  },
  {
    icon: Video,
    title: "Meetings",
    text: "Schedule and join video meetings without leaving the app.",
    details: [
      "Calendar with day/week views and reminders",
      "One-click join from chat or the calendar",
      "Organizer controls for who can manage a meeting",
    ],
  },
  {
    icon: KanbanSquare,
    title: "Boards & sprints",
    text: "Roadmaps, tasks and sprints tracked next to the conversation.",
    details: [
      "Kanban boards linked to projects and sprints",
      "Plan sprints, roll unfinished work over automatically",
      "Workload views so nobody is overloaded",
    ],
  },
  {
    icon: CalendarCheck2,
    title: "Calendar & files",
    text: "One calendar and one file library for the whole team.",
    details: [
      "Shared files scoped by workspace permissions",
      "Documents you can co-edit with version history",
      "Everything stays inside your workspace boundaries",
    ],
  },
];

const FAQS = [
  {
    q: "Do I need an invitation to join nannex?",
    a: "No. You can create your own workspace in about a minute, or open a workspace's join page (its URL) and request an invitation — an admin approves it and emails you an invite. If someone already invited you, the link in that email takes you straight in.",
  },
  {
    q: "I already have an account. What happens when I enter my email?",
    a: "We never create a duplicate account. After you confirm your email with a code, we show the workspaces you belong to and invitations waiting for you, and send you to sign in.",
  },
  {
    q: "Can I belong to more than one workspace?",
    a: "Yes. One account can be in many workspaces, with a different username and role in each. Switch between them from the workspace switcher in the sidebar.",
  },
  {
    q: "Who controls what members can do?",
    a: "The workspace owner. They create custom roles (Manager, Lead, or any designation) and pick exactly which permissions each role gets — invite members, manage teams, edit any task, and so on. Members without a role keep basic access: chat and their assigned work.",
  },
  {
    q: "Do I need to install anything?",
    a: "No. nannex runs in your browser — chat, meetings, boards, calendar, files and documents all work from the web app.",
  },
];

/**
 * The signed-out home page, modelled on Slack's landing page: an email-first
 * entry that hands off to the get-started flow, plus shortcuts for people who
 * already have a workspace or want to create one.
 */
export default function LandingPage() {
  const router = useRouter();
  // Remembered email from a previous visit (client-only; server snapshot is "").
  const rememberedEmail = useSyncExternalStore(
    () => () => {},
    () => {
      try {
        return localStorage.getItem(REMEMBERED_EMAIL_KEY) ?? "";
      } catch {
        return "";
      }
    },
    () => "",
  );
  const [emailOverride, setEmailOverride] = useState<string | null>(null);
  const email = emailOverride ?? rememberedEmail;
  const [error, setError] = useState("");
  const suggestion = suggestEmailCorrection(email);
  const [activeTab, setActiveTab] = useState(0);
  const [tabNonce, setTabNonce] = useState(0);
  const [expandedFeature, setExpandedFeature] = useState<string | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  // Auto-rotate the product preview until the visitor interacts with it.
  useEffect(() => {
    const timer = setTimeout(
      () => setActiveTab((v) => (v + 1) % PREVIEW_TABS.length),
      5000,
    );
    return () => clearTimeout(timer);
  }, [activeTab, tabNonce]);

  const updateEmail = (value: string) => {
    setEmailOverride(value);
    try {
      if (value.trim()) localStorage.setItem(REMEMBERED_EMAIL_KEY, value);
      else localStorage.removeItem(REMEMBERED_EMAIL_KEY);
    } catch {
      // storage unavailable — remembering is a nicety
    }
  };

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
              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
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
                    onChange={(e) => updateEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="w-full rounded-2xl border border-slate-300 bg-white py-3 pl-10 pr-3 text-sm shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-purple-600 focus:ring-4 focus:ring-purple-600/10"
                  />
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-purple-600/25 transition-all hover:opacity-95"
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
              {!error && suggestion && (
                <p className="mt-2 text-xs text-slate-600">
                  Did you mean{" "}
                  <button
                    type="button"
                    onClick={() => updateEmail(suggestion)}
                    className="font-bold text-purple-700 hover:underline"
                  >
                    {suggestion}
                  </button>
                  ?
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
            <div
              className="mb-3 flex justify-center gap-1.5"
              role="tablist"
              aria-label="Product preview"
            >
              {PREVIEW_TABS.map((tab, i) => (
                <button
                  key={tab.key}
                  role="tab"
                  aria-selected={activeTab === i}
                  type="button"
                  onClick={() => {
                    setActiveTab(i);
                    setTabNonce((n) => n + 1);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition-all ${
                    activeTab === i
                      ? "bg-purple-600 text-white shadow-md shadow-purple-600/30"
                      : "border border-slate-200 bg-white text-slate-600 hover:border-purple-300 hover:text-purple-700"
                  }`}
                >
                  <tab.icon size={13} />
                  {tab.label}
                </button>
              ))}
            </div>
            <div className="rounded-[2rem] bg-gradient-to-br from-[#581c87] via-[#3b0764] to-[#2e1065] p-3 shadow-2xl shadow-purple-900/30">
              <div className="aspect-[4/3] w-full overflow-hidden rounded-3xl bg-white sm:aspect-square">
                {PREVIEW_TABS[activeTab].panel}
              </div>
            </div>
            <p className="mt-2.5 text-center text-[11px] font-medium text-slate-400">
              A closer look at {PREVIEW_TABS[activeTab].label.toLowerCase()} in nannex
            </p>
          </div>
        </section>

        <Reveal className="mt-16">
          <section aria-label="What nannex includes" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map(({ icon: Icon, title, text, details }) => {
              const expanded = expandedFeature === title;
              return (
                <div key={title} className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => setExpandedFeature(expanded ? null : title)}
                    className="flex w-full items-start justify-between gap-2 text-left"
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-purple-100 text-purple-700">
                      <Icon size={20} />
                    </span>
                    <ChevronDown
                      size={16}
                      className={`mt-2 shrink-0 text-slate-400 transition-transform duration-300 ${
                        expanded ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                  <h2 className="mt-3 text-sm font-bold">{title}</h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">{text}</p>
                  {expanded && (
                    <ul className="mt-3 space-y-1.5 border-t border-slate-100 pt-3">
                      {details.map((detail) => (
                        <li key={detail} className="flex items-start gap-1.5 text-xs leading-relaxed text-slate-600">
                          <Check size={13} className="mt-0.5 shrink-0 text-emerald-500" />
                          {detail}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </section>
        </Reveal>

        <Reveal className="mt-10">
          <section aria-label="How to get started" className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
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
        </Reveal>

        <Reveal className="mt-10">
          <section aria-label="Frequently asked questions" className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
            <h2 className="text-base font-black">Frequently asked questions</h2>
            <div className="mt-4 divide-y divide-slate-100">
              {FAQS.map((faq, i) => {
                const open = openFaq === i;
                return (
                  <div key={faq.q}>
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => setOpenFaq(open ? null : i)}
                      className="flex w-full items-center justify-between gap-3 py-4 text-left"
                    >
                      <span className="text-sm font-bold text-slate-800">{faq.q}</span>
                      <ChevronDown
                        size={16}
                        className={`shrink-0 text-slate-400 transition-transform duration-300 ${
                          open ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                    {open && (
                      <p className="pb-4 pr-6 text-sm leading-relaxed text-slate-500">{faq.a}</p>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </Reveal>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-5 text-xs text-slate-500 sm:px-6">
          <p>nannex — Chat. Meet. Connect.</p>
          <nav className="flex flex-wrap gap-5" aria-label="Footer">
            <Link href="/signin" className="font-semibold hover:text-purple-700">Sign in</Link>
            <Link href="/get-started" className="font-semibold hover:text-purple-700">Get started</Link>
            <Link href="/forgot-password" className="font-semibold hover:text-purple-700">Forgot password</Link>
            <Link href="/privacy" className="font-semibold hover:text-purple-700">Privacy Policy</Link>
            <Link href="/terms" className="font-semibold hover:text-purple-700">Terms of Service</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
