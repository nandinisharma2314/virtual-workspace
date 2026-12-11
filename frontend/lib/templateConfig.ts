export interface TemplateActionCard {
  title: string;
  subtitle: string;
  actionText: string;
  icon: 'play' | 'plus' | 'file' | 'check' | 'link' | 'list' | 'refresh-cw';
  bgColorClass: string;
  textColorClass: string;
}

export interface TemplateStep {
  title: string;
  description: string;
  actionText: string;
  iconType: 'link' | 'list' | 'refresh-cw';
  iconBgColor: string;
  iconColor: string;
}

export interface TemplateTabContent {
  tabName: string;
  headline: string;
  description: string;
  actionCard?: TemplateActionCard;
  secondaryHeadline?: string;
  secondaryDescription?: string;
}

export interface CustomTab {
  id: string;
  name: string;
  icon?: string;
  badge?: string;
  description?: string;
}

export interface TaskCard {
  id: string;
  title: string;
  cover?: string;
  isTemplate?: boolean;
  checklist?: string;
  checklistDone?: string;
  hasDesc?: boolean;
  hasEye?: boolean;
  attachments?: number;
  assignee?: string;
  tag?: string;
  priority?: 'High' | 'Medium' | 'Low' | string;
  date?: string;
  status?: string;
}

export interface TaskColumn {
  id: string;
  title: string;
  color?: string;
  cards: TaskCard[];
}

export type TemplateTaskDraft = Pick<TaskCard, "id" | "title" | "status" | "priority" | "tag" | "date"> & {
  description?: string;
};

export type TierItem = { id: string; name: string; tier: string; category: string };
export type Milestone = { period: string; items: { id: string; label: string; done: boolean }[] };
type TemplateConfiguration = {
  bgImage?: string;
  boardName?: string;
  columns?: TaskColumn[];
  triageIssues?: { id: string; title: string; details?: string; type: string; priority: string; status: string; author: string; createdAt?: string; time?: string }[];
  milestones?: Milestone[];
  tiers?: { id: string; label: string; color: string; text: string; bgRow?: string }[];
  items?: TierItem[];
  buddies?: { name: string; role?: string }[];
  resources?: { title: string; url: string }[];
  stages?: { id: string; name: string; deals: { id: string; company: string; amount?: number; value?: string; owner?: string }[] }[];
  [key: string]: unknown;
};

export interface ChannelTemplate {
  id: string;
  name: string;
  category: string;
  author: string;
  uses: string;
  badge?: string;
  tagline?: string;
  defaultTab: string;
  customTabs: CustomTab[];
  templateConfig: TemplateConfiguration;
  bannerImage?: string;
  bannerGradient?: string;
  videoPlaceholder?: string;
  tabs: TemplateTabContent[];
  steps?: TemplateStep[];
}

export interface TemplateCategory {
  id: string;
  name: string;
  icon: string;
  iconColor: string;
  iconGradient: string;
  iconShadow: string;
  cardBgGradient: string;
  borderColor: string;
  hoverBorderColor: string;
  hoverShadowColor: string;
  badgeStyle: string;
  hoverTextColor: string;
}

export const templateCategories: TemplateCategory[] = [
  {
    id: 'project-management',
    name: 'Project Management',
    icon: 'project-management',
    iconColor: 'bg-amber-50 text-amber-600 border border-amber-200/80',
    iconGradient: 'from-amber-500 to-orange-500',
    iconShadow: 'shadow-amber-500/25',
    cardBgGradient: 'from-amber-500/[0.09] via-amber-500/[0.02] to-white',
    borderColor: 'border-amber-200/80',
    hoverBorderColor: 'group-hover:border-amber-400',
    hoverShadowColor: 'group-hover:shadow-amber-500/15',
    badgeStyle: 'bg-amber-100/80 text-amber-800 border-amber-200/70',
    hoverTextColor: 'group-hover:text-amber-700',
  },
  {
    id: 'business',
    name: 'Business',
    icon: 'business',
    iconColor: 'bg-blue-50 text-blue-600 border border-blue-200/80',
    iconGradient: 'from-blue-600 to-cyan-500',
    iconShadow: 'shadow-blue-500/25',
    cardBgGradient: 'from-blue-500/[0.09] via-blue-500/[0.02] to-white',
    borderColor: 'border-blue-200/80',
    hoverBorderColor: 'group-hover:border-blue-400',
    hoverShadowColor: 'group-hover:shadow-blue-500/15',
    badgeStyle: 'bg-blue-100/80 text-blue-800 border-blue-200/70',
    hoverTextColor: 'group-hover:text-blue-700',
  },
  {
    id: 'engineering',
    name: 'Engineering',
    icon: 'engineering',
    iconColor: 'bg-indigo-50 text-indigo-600 border border-indigo-200/80',
    iconGradient: 'from-indigo-600 to-violet-500',
    iconShadow: 'shadow-indigo-500/25',
    cardBgGradient: 'from-indigo-500/[0.09] via-indigo-500/[0.02] to-white',
    borderColor: 'border-indigo-200/80',
    hoverBorderColor: 'group-hover:border-indigo-400',
    hoverShadowColor: 'group-hover:shadow-indigo-500/15',
    badgeStyle: 'bg-indigo-100/80 text-indigo-800 border-indigo-200/70',
    hoverTextColor: 'group-hover:text-indigo-700',
  },
  {
    id: 'design',
    name: 'Design',
    icon: 'design',
    iconColor: 'bg-purple-50 text-purple-600 border border-purple-200/80',
    iconGradient: 'from-purple-600 to-pink-500',
    iconShadow: 'shadow-purple-500/25',
    cardBgGradient: 'from-purple-500/[0.09] via-purple-500/[0.02] to-white',
    borderColor: 'border-purple-200/80',
    hoverBorderColor: 'group-hover:border-purple-400',
    hoverShadowColor: 'group-hover:shadow-purple-500/15',
    badgeStyle: 'bg-purple-100/80 text-purple-800 border-purple-200/70',
    hoverTextColor: 'group-hover:text-purple-700',
  },
  {
    id: 'marketing',
    name: 'Marketing',
    icon: 'marketing',
    iconColor: 'bg-rose-50 text-rose-600 border border-rose-200/80',
    iconGradient: 'from-rose-500 to-pink-500',
    iconShadow: 'shadow-rose-500/25',
    cardBgGradient: 'from-rose-500/[0.09] via-rose-500/[0.02] to-white',
    borderColor: 'border-rose-200/80',
    hoverBorderColor: 'group-hover:border-rose-400',
    hoverShadowColor: 'group-hover:shadow-rose-500/15',
    badgeStyle: 'bg-rose-100/80 text-rose-800 border-rose-200/70',
    hoverTextColor: 'group-hover:text-rose-700',
  },
  {
    id: 'remote-work',
    name: 'Remote Work',
    icon: 'remote-work',
    iconColor: 'bg-cyan-50 text-cyan-600 border border-cyan-200/80',
    iconGradient: 'from-teal-500 to-cyan-600',
    iconShadow: 'shadow-cyan-500/25',
    cardBgGradient: 'from-cyan-500/[0.09] via-cyan-500/[0.02] to-white',
    borderColor: 'border-cyan-200/80',
    hoverBorderColor: 'group-hover:border-cyan-400',
    hoverShadowColor: 'group-hover:shadow-cyan-500/15',
    badgeStyle: 'bg-cyan-100/80 text-cyan-800 border-cyan-200/70',
    hoverTextColor: 'group-hover:text-cyan-700',
  },
  {
    id: 'education',
    name: 'Education',
    icon: 'education',
    iconColor: 'bg-emerald-50 text-emerald-600 border border-emerald-200/80',
    iconGradient: 'from-emerald-500 to-teal-500',
    iconShadow: 'shadow-emerald-500/25',
    cardBgGradient: 'from-emerald-500/[0.09] via-emerald-500/[0.02] to-white',
    borderColor: 'border-emerald-200/80',
    hoverBorderColor: 'group-hover:border-emerald-400',
    hoverShadowColor: 'group-hover:shadow-emerald-500/15',
    badgeStyle: 'bg-emerald-100/80 text-emerald-800 border-emerald-200/70',
    hoverTextColor: 'group-hover:text-emerald-700',
  },
];

export const channelTemplates: ChannelTemplate[] = [
  {
    id: "my-tasks",
    name: "My Tasks Board",
    category: "project-management",
    author: "nannex",
    uses: "",
    badge: "Interactive Kanban",
    tagline: "Track personal to-dos, priorities, and workflow in an interactive board.",
    defaultTab: "Board",
    customTabs: [
      { id: "board", name: "Board", icon: "layout", description: "Interactive personal Kanban board" },
      { id: "overview", name: "Overview", icon: "check-square", description: "Personal productivity checklist & stats" },
    ],
    bannerGradient: "from-orange-400 to-amber-500",
    templateConfig: {
      bgImage: "/cosmic_board_bg.jpg",
      boardName: "My Tasks",
      columns: [
        { id: "col-todo", title: "To Do", cards: [] },
        { id: "col-doing", title: "In Progress", cards: [] },
        { id: "col-done", title: "Done", cards: [] }
      ]
    },
    tabs: [
      {
        tabName: "Overview",
        headline: "Welcome to My Tasks",
        description: "Track all your to-dos in one board.",
        actionCard: {
          title: "Organize your workflow with a board",
          subtitle: "Move tasks from To Do to Completed seamlessly.",
          actionText: "Open Board",
          icon: "list",
          bgColorClass: "bg-[#FFF8E6]",
          textColorClass: "text-[#B78103]"
        }
      }
    ],
    steps: [
      {
        title: "Collect personal tasks",
        description: "Add everything you need to do in one place.",
        actionText: "Try your portal",
        iconType: "link",
        iconBgColor: "bg-purple-100",
        iconColor: "text-purple-700"
      },
      {
        title: "Prioritize your day",
        description: "Organize tasks by priority or deadline.",
        actionText: "Go to queues",
        iconType: "list",
        iconBgColor: "bg-green-100",
        iconColor: "text-green-700"
      },
      {
        title: "Update progress",
        description: "Move tasks to done and track your accomplishments.",
        actionText: "Explore work",
        iconType: "refresh-cw",
        iconBgColor: "bg-orange-100",
        iconColor: "text-orange-700"
      }
    ]
  },
  {
    id: "new-hire",
    name: "New Hire Onboarding",
    category: "business",
    author: "nannex",
    uses: "",
    badge: "Onboarding Portal",
    tagline: "Help new employees start strong with 30-day milestones, team buddies, and resources.",
    defaultTab: "Onboarding Hub",
    customTabs: [
      { id: "onboarding-hub", name: "Onboarding Hub", icon: "user-check", description: "First 30 days checklist and team directory" },
    ],
    bannerImage: "/template_banner_1.png",
    bannerGradient: "from-emerald-600 to-teal-800",
    templateConfig: {
      bgImage: "/workspace_desk_bg.jpg",
      boardName: "New Hire Onboarding",
      columns: [
        {
          id: "col-nh-day1",
          title: "Day 1: Welcome & Setup",
          cards: [
            { id: "nhc-1", title: "Complete IT security compliance & 2FA setup", cover: "/remote_laptop_cover.jpg" },
            { id: "nhc-2", title: "Set up laptop, passwords, and 1Password vault" },
            { id: "nhc-3", title: "Join essential Slack channels (#general, #eng)" },
            { id: "nhc-4", title: "Attend company orientation session" }
          ]
        },
        {
          id: "col-nh-week1",
          title: "Week 1: Foundations",
          cards: [
            { id: "nhc-5", title: "Meet your onboarding buddy for lunch/coffee", cover: "/support_cover.jpg" },
            { id: "nhc-6", title: "Review technical stack documentation and codebase" },
            { id: "nhc-7", title: "Submit benefits and payroll paperwork" },
            { id: "nhc-8", title: "Clone repositories and complete dev setup" }
          ]
        },
        {
          id: "col-nh-month1",
          title: "Month 1: Acceleration",
          cards: [
            { id: "nhc-9", title: "Ship your first production feature or bug fix", cover: "/goal_staircase_cover.jpg" },
            { id: "nhc-10", title: "30-day check-in with your engineering manager" },
            { id: "nhc-11", title: "Present an intro slide during the team all-hands" }
          ]
        },
        {
          id: "col-nh-team",
          title: "Team Directory & Buddies",
          cards: []
        },
        {
          id: "col-nh-resources",
          title: "Resources & Links",
          cards: [
            { id: "nhc-15", title: "Company Handbook & Benefits FAQ" },
            { id: "nhc-16", title: "Engineering Onboarding Notion Guide" }
          ]
        }
      ],
      milestones: [
        {
          period: "Day 1: Getting Started",
          items: [
            { id: "m1", label: "Set up laptop, passwords, and 1Password vault", done: false },
            { id: "m2", label: "Join essential Slack channels (#general, #announcements, #eng)", done: false },
            { id: "m3", label: "Attend company orientation session", done: false },
          ]
        },
        {
          period: "Week 1: Foundations",
          items: [
            { id: "m4", label: "Meet your onboarding buddy for lunch/coffee", done: false },
            { id: "m5", label: "Review technical stack documentation and codebase walkthrough", done: false },
            { id: "m6", label: "Submit your benefits and payroll paperwork", done: false },
          ]
        },
        {
          period: "Month 1: Acceleration",
          items: [
            { id: "m7", label: "Ship your first production feature or bug fix", done: false },
            { id: "m8", label: "30-day check-in with your engineering manager", done: false },
            { id: "m9", label: "Present an intro slide during the team all-hands", done: false },
          ]
        }
      ],
      buddies: []
    },
    tabs: [
      {
        tabName: "Onboarding Hub",
        headline: "Welcome new employees",
        description: "Help new employees start strong with this onboarding template.",
      }
    ],
    steps: [
      {
        title: "Complete Day 1 orientation",
        description: "Get credentials, join channels, and meet team buddies.",
        actionText: "View Checklist",
        iconType: "list",
        iconBgColor: "bg-emerald-100",
        iconColor: "text-emerald-700"
      },
      {
        title: "Explore dev environment",
        description: "Set up your tools, clone repos, and test the build.",
        actionText: "Read Docs",
        iconType: "link",
        iconBgColor: "bg-blue-100",
        iconColor: "text-blue-700"
      },
      {
        title: "Connect with mentor",
        description: "Schedule your weekly check-ins and ask any questions.",
        actionText: "Meet Buddy",
        iconType: "refresh-cw",
        iconBgColor: "bg-purple-100",
        iconColor: "text-purple-700"
      }
    ]
  },
  {
    id: "tier-list",
    name: "Tier List",
    category: "design",
    author: "nannex",
    uses: "",
    badge: "Visual Tier Maker",
    tagline: "Collaborative interactive S/A/B/C/D ranking board for items, tools, and ideas.",
    defaultTab: "Tier List",
    customTabs: [
      { id: "tier-list", name: "Tier List", icon: "award", description: "Interactive S, A, B, C, D ranking board" },
    ],
    bannerGradient: "from-slate-700 via-indigo-900 to-slate-900",
    templateConfig: {
      bgImage: "/track_sprint_bg.jpg",
      boardName: "Tech Stack Tier List",
      columns: [
        {
          id: "col-tier-s",
          title: "S Tier (God Tier)",
          cards: [
            { id: "tlc-1", title: "TypeScript — Strict Type Safety", cover: "/remote_laptop_cover.jpg" },
            { id: "tlc-2", title: "React 19 — Server Components & Actions" },
            { id: "tlc-3", title: "Tailwind CSS — Rapid Design System Utility" }
          ]
        },
        {
          id: "col-tier-a",
          title: "A Tier (Great)",
          cards: [
            { id: "tlc-4", title: "NestJS — Robust Enterprise Backend Framework", cover: "/goal_staircase_cover.jpg" },
            { id: "tlc-5", title: "PostgreSQL — Rock-solid Relational Database" },
            { id: "tlc-6", title: "Docker — Reproducible Containerization" }
          ]
        },
        {
          id: "col-tier-b",
          title: "B Tier (Solid)",
          cards: [
            { id: "tlc-7", title: "Redis — Ultra-fast In-memory Cache & PubSub" },
            { id: "tlc-8", title: "GraphQL — Strongly-typed Flexible API Layer" }
          ]
        },
        {
          id: "col-tier-c",
          title: "C Tier (Average)",
          cards: [
            { id: "tlc-9", title: "Webpack — Complex Legacy Bundler" },
            { id: "tlc-10", title: "CSS Modules — Component-scoped Stylesheet" }
          ]
        },
        {
          id: "col-tier-d",
          title: "D Tier (Legacy)",
          cards: [
            { id: "tlc-11", title: "jQuery — Deprecated DOM Manipulation", cover: "/support_cover.jpg" },
            { id: "tlc-12", title: "Grunt / Gulp — Outdated Task Runners" }
          ]
        },
        {
          id: "col-tier-pool",
          title: "Candidate Evaluation Pool",
          cards: [
            { id: "tlc-13", title: "Rust — High Performance Systems Language" },
            { id: "tlc-14", title: "Bun — High-speed JavaScript Runtime", cover: "/social_media_cover.jpg" },
            { id: "tlc-15", title: "tRPC — End-to-end Type-safe APIs" }
          ]
        }
      ],
      tiers: [
        { id: "S", label: "S Tier", color: "bg-rose-500", text: "text-white", bgRow: "bg-rose-50/50 border-rose-200" },
        { id: "A", label: "A Tier", color: "bg-orange-500", text: "text-white", bgRow: "bg-orange-50/50 border-orange-200" },
        { id: "B", label: "B Tier", color: "bg-amber-400", text: "text-gray-900", bgRow: "bg-amber-50/50 border-amber-200" },
        { id: "C", label: "C Tier", color: "bg-emerald-500", text: "text-white", bgRow: "bg-emerald-50/50 border-emerald-200" },
        { id: "D", label: "D Tier", color: "bg-blue-500", text: "text-white", bgRow: "bg-blue-50/50 border-blue-200" },
      ],
      items: [
        { id: "item-1", name: "TypeScript", tier: "S", category: "Language" },
        { id: "item-2", name: "React 19", tier: "S", category: "Frontend" },
        { id: "item-3", name: "Tailwind CSS", tier: "S", category: "Styling" },
        { id: "item-4", name: "NestJS", tier: "A", category: "Backend" },
        { id: "item-5", name: "PostgreSQL", tier: "A", category: "Database" },
        { id: "item-6", name: "Docker", tier: "A", category: "DevOps" },
        { id: "item-7", name: "Redis", tier: "B", category: "Cache" },
        { id: "item-8", name: "GraphQL", tier: "B", category: "API" },
        { id: "item-9", name: "Webpack", tier: "C", category: "Tooling" },
        { id: "item-10", name: "CSS Modules", tier: "C", category: "Styling" },
        { id: "item-11", name: "jQuery", tier: "D", category: "Legacy" },
      ]
    },
    tabs: [
      {
        tabName: "Tier List",
        headline: "Create a tier list",
        description: "Use this template to create a tier list for anything you want.",
      }
    ],
    steps: [
      {
        title: "Rank items into tiers",
        description: "Organize items from S Tier (God tier) down to D Tier.",
        actionText: "Start Ranking",
        iconType: "list",
        iconBgColor: "bg-rose-100",
        iconColor: "text-rose-700"
      },
      {
        title: "Add your custom items",
        description: "Insert new cards with custom tags and names.",
        actionText: "Add Item",
        iconType: "refresh-cw",
        iconBgColor: "bg-purple-100",
        iconColor: "text-purple-700"
      }
    ]
  },
  {
    id: "feedback-intake",
    name: "Feedback intake and triage",
    category: "engineering",
    author: "nannex",
    uses: "",
    badge: "Intake & Triage Portal",
    tagline: "Streamline user feedback submission, automated triage rules, and engineering prioritization.",
    defaultTab: "Feedback instructions",
    customTabs: [
      { id: "feedback-instructions", name: "Feedback instructions", icon: "inbox", description: "Submission portal and automated workflows" },
      { id: "triage-queue", name: "Triage Queue", icon: "alert-circle", description: "Incoming requests and bug triage board" },
    ],
    bannerImage: "/template_banner.png",
    bannerGradient: "from-blue-700 via-indigo-800 to-purple-900",
    templateConfig: {
      bgImage: "/crescent_moon_night_bg.jpg",
      boardName: "Feedback & Bug Triage",
      columns: [
        {
          id: "col-fi-incoming",
          title: "Incoming Feedback",
          cards: []
        },
        {
          id: "col-fi-investigating",
          title: "Needs Investigation",
          cards: []
        },
        {
          id: "col-fi-dev",
          title: "In Development",
          cards: []
        },
        {
          id: "col-fi-qa",
          title: "Review & QA",
          cards: []
        },
        {
          id: "col-fi-shipped",
          title: "Shipped & Closed",
          cards: []
        }
      ],
      triageIssues: []
    },
    tabs: [
      {
        tabName: "Feedback instructions",
        headline: "Feedback instructions",
        description: "Looking to submit or manage feedback? Welcome! You're in the right place.",
        actionCard: {
          title: "Need to submit a feedback? Use this workflow.",
          subtitle: "Replace with a new or existing workflow.",
          actionText: "Submit Feedback",
          icon: "play",
          bgColorClass: "bg-[#E8F2FA]",
          textColorClass: "text-[#1164A3]"
        }
      }
    ],
    steps: [
      {
        title: "Collect customer requests through your channels",
        description: "Use our integrated portal to gather feedback seamlessly.",
        actionText: "Try your portal",
        iconType: "link",
        iconBgColor: "bg-purple-100",
        iconColor: "text-purple-700"
      },
      {
        title: "Prioritize and assign requests in your queues",
        description: "Sort and assign issues to the right team members instantly.",
        actionText: "Go to queues",
        iconType: "list",
        iconBgColor: "bg-green-100",
        iconColor: "text-green-700"
      },
      {
        title: "Update customers and request status, all in one place",
        description: "Keep everyone in the loop with automated status updates.",
        actionText: "Explore work",
        iconType: "refresh-cw",
        iconBgColor: "bg-orange-100",
        iconColor: "text-orange-700"
      }
    ]
  },
  {
    id: "sales-deal",
    name: "Sales deal tracking",
    category: "marketing",
    author: "nannex",
    uses: "",
    badge: "CRM Deal Pipeline",
    tagline: "Track prospect pipeline, revenue targets, contract milestones, and deal velocity.",
    defaultTab: "Deal Hub",
    customTabs: [
      { id: "deal-hub", name: "Deal Hub", icon: "dollar-sign", description: "Deal velocity and pipeline revenue metrics" },
      { id: "pipeline", name: "Pipeline", icon: "kanban", description: "Stage-by-stage visual deal board" },
    ],
    bannerImage: "/template_banner_4.png",
    bannerGradient: "from-emerald-700 to-cyan-900",
    templateConfig: {
      bgImage: "/wood_planks_bg.jpg",
      boardName: "Enterprise Sales Pipeline",
      columns: [
        {
          id: "col-sd-lead",
          title: "Qualified Leads",
          cards: []
        },
        {
          id: "col-sd-demo",
          title: "Meeting / Demo",
          cards: []
        },
        {
          id: "col-sd-proposal",
          title: "Proposal Sent",
          cards: []
        },
        {
          id: "col-sd-negotiation",
          title: "Negotiation",
          cards: []
        },
        {
          id: "col-sd-won",
          title: "Closed Won",
          cards: []
        }
      ],
      stages: [
        {
          id: "lead",
          name: "Qualified Leads",
          deals: []
        },
        {
          id: "demo",
          name: "Meeting / Demo",
          deals: []
        },
        {
          id: "proposal",
          name: "Proposal Sent",
          deals: []
        },
        {
          id: "negotiation",
          name: "Negotiation",
          deals: []
        },
        {
          id: "won",
          name: "Closed Won",
          deals: []
        }
      ]
    },
    tabs: [
      {
        tabName: "Deal Hub",
        headline: "Close more deals",
        description: "Collaborate on active deals, share insights, and get approvals quickly.",
      }
    ],
    steps: [
      {
        title: "Track sales opportunities",
        description: "Move deals through stages from lead to closed won.",
        actionText: "View Pipeline",
        iconType: "list",
        iconBgColor: "bg-emerald-100",
        iconColor: "text-emerald-700"
      },
      {
        title: "Collaborate on contracts",
        description: "Review proposals and coordinate approvals in one channel.",
        actionText: "Open Deals",
        iconType: "link",
        iconBgColor: "bg-blue-100",
        iconColor: "text-blue-700"
      }
    ]
  },
  {
    id: "remote-standup",
    name: "Async Daily Standup & Sync",
    category: "remote-work",
    author: "nannex",
    uses: "",
    badge: "Distributed Teams",
    tagline: "Coordinate asynchronous standups, daily priorities, and blocker resolution across timezones.",
    defaultTab: "Standup Board",
    customTabs: [
      { id: "standup-board", name: "Standup Board", icon: "layout", description: "Daily asynchronous standup cards" },
      { id: "blockers", name: "Blockers & Asks", icon: "alert-circle", description: "Flagged impediments and team support queue" },
    ],
    bannerGradient: "from-cyan-600 via-sky-600 to-indigo-700",
    templateConfig: {
      bgImage: "/calm_ocean_bg.jpg",
      boardName: "Async Daily Standup & Sync",
      columns: [
        {
          id: "col-rs-yesterday",
          title: "Yesterday Completed",
          cards: []
        },
        {
          id: "col-rs-today",
          title: "Today's Focus",
          cards: []
        },
        {
          id: "col-rs-blockers",
          title: "Blockers & Asks",
          cards: []
        },
        {
          id: "col-rs-kudos",
          title: "Kudos & Shoutouts",
          cards: []
        }
      ]
    },
    tabs: [
      {
        tabName: "Standup Board",
        headline: "Asynchronous team standup",
        description: "Keep distributed teammates aligned without scheduling another video call.",
      }
    ],
    steps: [
      {
        title: "Post morning check-ins",
        description: "Submit your 3 key goals and what you shipped yesterday.",
        actionText: "Check In",
        iconType: "list",
        iconBgColor: "bg-cyan-100",
        iconColor: "text-cyan-700"
      },
      {
        title: "Clear blockers quickly",
        description: "Tag team members to unblock cross-functional dependencies.",
        actionText: "View Blockers",
        iconType: "refresh-cw",
        iconBgColor: "bg-rose-100",
        iconColor: "text-rose-700"
      }
    ]
  },
  {
    id: "team-learning",
    name: "Team Academy & Training Hub",
    category: "education",
    author: "nannex",
    uses: "",
    badge: "Learning Curriculum",
    tagline: "Structured curriculum tracks, skill development benchmarks, and certification checklists.",
    defaultTab: "Curriculum",
    customTabs: [
      { id: "curriculum", name: "Curriculum", icon: "book-open", description: "Structured learning modules and tracks" },
      { id: "certifications", name: "Certifications", icon: "award", description: "Team skill badges and completion status" },
    ],
    bannerGradient: "from-emerald-600 via-teal-600 to-indigo-700",
    templateConfig: {
      bgImage: "/library_books_bg.jpg",
      boardName: "Team Academy & Training Hub",
      columns: [
        {
          id: "col-tl-curriculum",
          title: "Curriculum Modules",
          cards: [
            { id: "tlc-1", title: "Module 1: Architecture & Design System", cover: "/remote_laptop_cover.jpg" },
            { id: "tlc-2", title: "Module 2: API Design & NestJS Microservices" },
            { id: "tlc-3", title: "Module 3: Database Indexing & Query Optimization" }
          ]
        },
        {
          id: "col-tl-workshops",
          title: "Hands-on Workshops",
          cards: [
            { id: "tlc-4", title: "Security Best Practices & OWASP Top 10", cover: "/goal_staircase_cover.jpg" },
            { id: "tlc-5", title: "Zero-Downtime Deployment & CI/CD Pipelines" }
          ]
        },
        {
          id: "col-tl-capstone",
          title: "Capstone Projects",
          cards: [
            { id: "tlc-6", title: "Full-Stack Dashboard Capstone Review", cover: "/social_media_cover.jpg" },
            { id: "tlc-7", title: "Microservice Event Queue Architecture Draft" }
          ]
        },
        {
          id: "col-tl-certified",
          title: "Certified Teammates",
          cards: []
        }
      ],
      modules: [
        { id: "m-1", title: "Module 1: Architecture & Design System", duration: "2 hours", completed: false },
        { id: "m-2", title: "Module 2: API Design & NestJS Microservices", duration: "3 hours", completed: false },
        { id: "m-3", title: "Module 3: Database Indexing & Query Optimization", duration: "2.5 hours", completed: false },
        { id: "m-4", title: "Module 4: CI/CD Pipelines & Zero-Downtime Deploys", duration: "2 hours", completed: false },
      ]
    },
    tabs: [
      {
        tabName: "Curriculum",
        headline: "Team skill growth & mastery",
        description: "Empower teammates to level up their core skills with guided modular learning.",
      }
    ],
    steps: [
      {
        title: "Enroll in team tracks",
        description: "Pick curated courses aligned with your role and career milestones.",
        actionText: "Browse Courses",
        iconType: "list",
        iconBgColor: "bg-emerald-100",
        iconColor: "text-emerald-700"
      },
      {
        title: "Track certification progress",
        description: "Earn company badges and showcase your technical accomplishments.",
        actionText: "View Badges",
        iconType: "link",
        iconBgColor: "bg-indigo-100",
        iconColor: "text-indigo-700"
      }
    ]
  }
];

export function getTemplateById(id: string): ChannelTemplate | undefined {
  return channelTemplates.find(t => t.id === id);
}

/** Fills the fields the UI relies on; admin-created templates only carry the basics. */
export function normalizeTemplate(value: unknown): ChannelTemplate {
  const raw = value && typeof value === "object"
    ? value as Partial<Omit<ChannelTemplate, "id">> & { id?: string | number }
    : {};
  return {
    ...raw,
    id: String(raw.id),
    name: raw.name || "Untitled template",
    category: raw.category || "project-management",
    author: raw.author || "Workspace admin",
    uses: raw.uses != null ? String(raw.uses) : "",
    defaultTab: raw.defaultTab || "Board",
    customTabs: Array.isArray(raw.customTabs) ? raw.customTabs : [],
    templateConfig: raw.templateConfig && typeof raw.templateConfig === "object" ? raw.templateConfig : {},
    tabs: Array.isArray(raw.tabs) ? raw.tabs : [],
  };
}

/** Built-in templates plus the ones added in the admin console (admin copies win on id clashes). */
export function mergeTemplates(remote: unknown): ChannelTemplate[] {
  const extra = Array.isArray(remote) ? remote.map(normalizeTemplate) : [];
  const ids = new Set(extra.map((t) => t.id));
  return [...channelTemplates.filter((t) => !ids.has(t.id)), ...extra];
}

/** The columns a board created from this template starts with. */
export function templateBoardLists(template: ChannelTemplate): { title: string }[] {
  const columns = Array.isArray(template.templateConfig?.columns) ? template.templateConfig.columns : [];
  return columns
    .map((c) => (typeof c?.title === "string" ? c.title.trim() : ""))
    .filter(Boolean)
    .slice(0, 20)
    .map((title) => ({ title }));
}
