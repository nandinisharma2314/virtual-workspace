"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  ArrowRight,
  Hash,
  KanbanSquare,
  MessagesSquare,
  Mic,
  MicOff,
  Send,
  Video,
  VideoOff,
  Zap,
} from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";

const panelTitle =
  "flex flex-wrap items-center justify-between gap-2 border-b border-[#e8e4ee] px-4 py-3.5 sm:px-5";
const control =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6242bf]";
const filledControl = `${control} bg-[#5b37bc] text-white hover:bg-[#472594] disabled:opacity-50`;
const quietControl = `${control} border border-[#e5e0ed] bg-white text-[#3b2d4e] hover:bg-[#f1eafd] aria-pressed:bg-[#ede3fc]`;

const sampleMessages = [
  {
    id: 1,
    name: "Maya K.",
    initials: "MK",
    text: "The launch brief is ready for a final read.",
    style: "bg-[#e8defe] text-[#513295]",
  },
  {
    id: 2,
    name: "Priya S.",
    initials: "PS",
    text: "I’ve checked the checklist. The demo is looking good.",
    style: "bg-[#dcefe8] text-[#285447]",
  },
];

function ChatPreview() {
  const [messages, setMessages] = useState(sampleMessages);
  const [draft, setDraft] = useState("");
  const messageList = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const list = messageList.current;
    if (list && messages.length > sampleMessages.length) list.scrollTop = list.scrollHeight;
  }, [messages.length]);
  const send = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setMessages([
      ...messages,
      { id: messages.length + 1, name: "You", initials: "YO", text, style: "bg-[#f0dbef] text-[#733c73]" },
    ]);
    setDraft("");
  };

  return (
    <div className="flex h-full min-h-76 flex-col">
      <div className={panelTitle}>
        <h3 className="flex items-center gap-2 font-bold text-[#241631]">
          <Hash size={17} aria-hidden="true" /> product-launch
        </h3>
        <span className="text-xs font-medium text-[#62556f]">Sample channel</span>
      </div>
      <ol
        ref={messageList}
        aria-live="polite"
        aria-relevant="additions"
        className="max-h-54 min-h-42 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5"
      >
        {messages.map((message) => (
          <li key={message.id} className="flex gap-3">
            <span
              aria-hidden="true"
              className={`grid size-8 shrink-0 place-items-center rounded-lg text-xs font-bold ${message.style}`}
            >
              {message.initials}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#241631]">{message.name}</p>
              <p className="break-words text-sm text-[#62556f]">{message.text}</p>
            </div>
          </li>
        ))}
      </ol>
      <form
        onSubmit={send}
        className="m-3 mt-auto flex flex-wrap gap-2 rounded-xl border border-[#e8e4ee] p-2 sm:m-4"
      >
        <input
          aria-label="Demo message"
          placeholder="Write a sample message…"
          maxLength={180}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          className="min-h-10 min-w-28 flex-1 rounded-lg px-2 text-sm text-[#241631] placeholder:text-[#74677e] focus-visible:outline-[#6242bf]"
        />
        <button type="submit" disabled={!draft.trim()} className={filledControl}>
          Send <Send size={15} aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}

const people = [
  { initials: "MK", name: "Maya", color: "bg-[#6542ac]" },
  { initials: "PS", name: "Priya", color: "bg-[#376a68]" },
  { initials: "AR", name: "Alex", color: "bg-[#73516b]" },
];

function MeetingsPreview() {
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  return (
    <div className="flex h-full min-h-76 flex-col">
      <div className={panelTitle}>
        <h3 className="font-bold text-[#241631]">Launch planning</h3>
        <span className="text-xs font-medium text-[#62556f]">Sample call</span>
      </div>
      <div className="grid flex-1 grid-cols-2 gap-2.5 p-3 sm:grid-cols-4 sm:p-4">
        {people.map((person) => (
          <div
            key={person.name}
            className={`grid min-h-22 place-items-center rounded-xl p-3 text-white ${person.color}`}
          >
            <span className="text-xl font-bold">{person.initials}</span>
            <span className="text-xs font-medium">{person.name}</span>
          </div>
        ))}
        <div className="grid min-h-22 place-items-center rounded-xl bg-[#e9e0f7] p-3 text-[#4a2d7c]">
          {cameraOff ? (
            <VideoOff size={22} aria-hidden="true" />
          ) : (
            <span className="text-xl font-bold">YO</span>
          )}
          <span className="text-xs font-bold">You{muted ? " · Muted" : ""}</span>
        </div>
      </div>
      <div className="flex flex-wrap justify-center gap-2 px-3 pb-4">
        <button type="button" aria-pressed={muted} onClick={() => setMuted(!muted)} className={quietControl}>
          {muted ? <MicOff size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />} Mic
        </button>
        <button
          type="button"
          aria-pressed={cameraOff}
          onClick={() => setCameraOff(!cameraOff)}
          className={quietControl}
        >
          {cameraOff ? <VideoOff size={16} aria-hidden="true" /> : <Video size={16} aria-hidden="true" />}{" "}
          Camera
        </button>
      </div>
    </div>
  );
}

const boardColumns = ["To do", "In progress", "Done"];
const initialCards = [
  { title: "Prepare release notes", column: 0 },
  { title: "Review support playbook", column: 0 },
  { title: "Record product demo", column: 1 },
  { title: "Approve launch copy", column: 2 },
];

function BoardsPreview() {
  const [cards, setCards] = useState(initialCards);
  const [announcement, setAnnouncement] = useState("");
  const reduceMotion = useReducedMotion();
  const cardButtons = useRef(new Map<string, HTMLButtonElement>());

  return (
    <div className="flex min-h-76 flex-col">
      <div className={panelTitle}>
        <h3 className="font-bold text-[#241631]">Product launch board</h3>
        <span className="text-xs font-medium text-[#62556f]">Click a card to move it forward</span>
      </div>
      <div className="grid flex-1 grid-cols-3 gap-1.5 p-2.5 sm:gap-3 sm:p-4">
        {boardColumns.map((column, index) => {
          const items = cards.filter((card) => card.column === index);
          return (
            <section
              key={column}
              aria-label={column}
              className="min-w-0 space-y-2 rounded-xl bg-[#f4f0f9] p-2 sm:p-3"
            >
              <h4 className="flex flex-wrap items-center gap-1 text-xs font-bold text-[#463457]">
                {column} <span className="text-[#6c5a79]">{items.length}</span>
              </h4>
              {items.map((card) => {
                const nextIndex = (index + 1) % boardColumns.length;
                return (
                  <motion.button
                    layoutId={reduceMotion ? undefined : card.title}
                    key={card.title}
                    type="button"
                    ref={(button) => {
                      if (button) cardButtons.current.set(card.title, button);
                      else cardButtons.current.delete(card.title);
                    }}
                    aria-label={`Move ${card.title} to ${boardColumns[nextIndex]}`}
                    onClick={(event) => {
                      const restoreFocus = document.activeElement === event.currentTarget;
                      setCards((current) =>
                        current.map((item) =>
                          item.title === card.title ? { ...item, column: nextIndex } : item,
                        ),
                      );
                      setAnnouncement(`${card.title} moved to ${boardColumns[nextIndex]}.`);
                      if (restoreFocus)
                        requestAnimationFrame(() => cardButtons.current.get(card.title)?.focus());
                    }}
                    className="group flex w-full items-start justify-between gap-1 rounded-lg border border-[#e8e0f1] bg-white p-2 text-left text-xs font-semibold text-[#32223f] shadow-xs hover:border-[#9d7cdc] focus-visible:outline-[#6242bf]"
                  >
                    <span className="min-w-0 wrap-break-word">{card.title}</span>
                    <ArrowRight
                      size={13}
                      aria-hidden="true"
                      className="hidden shrink-0 text-[#6242bf] sm:block"
                    />
                  </motion.button>
                );
              })}
            </section>
          );
        })}
      </div>
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}

const sprintTasks = [
  "Finalize onboarding emails",
  "Review signup flow",
  "Publish release notes",
  "Share the demo recording",
];

function SprintsPreview() {
  const [done, setDone] = useState([sprintTasks[0]]);

  return (
    <div className="min-h-76">
      <div className={panelTitle}>
        <h3 className="font-bold text-[#241631]">Launch sprint</h3>
        <span aria-live="polite" className="text-xs font-medium text-[#62556f]">
          {done.length} of {sprintTasks.length} complete
        </span>
      </div>
      <div className="p-4 sm:p-5">
        <progress
          max={sprintTasks.length}
          value={done.length}
          aria-label="Sprint progress"
          className="mb-3 block h-2 w-full overflow-hidden rounded-full accent-[#6442be]"
        />
        <ul className="divide-y divide-[#eee9f3]">
          {sprintTasks.map((task) => (
            <li key={task}>
              <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-sm font-medium text-[#382947] hover:bg-[#f4effa]">
                <input
                  type="checkbox"
                  checked={done.includes(task)}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setDone((current) =>
                      checked ? [...current, task] : current.filter((item) => item !== task),
                    );
                  }}
                  className="size-4 accent-[#6442be]"
                />
                {task}
              </label>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

const tabs = [
  {
    name: "Chat",
    icon: MessagesSquare,
    description: "Send a message in a sample team channel.",
    panel: ChatPreview,
  },
  {
    name: "Meetings",
    icon: Video,
    description: "Try the controls in a sample video call.",
    panel: MeetingsPreview,
  },
  {
    name: "Boards",
    icon: KanbanSquare,
    description: "Move a task through a launch board.",
    panel: BoardsPreview,
  },
  {
    name: "Sprints",
    icon: Zap,
    description: "Check off items and watch progress update.",
    panel: SprintsPreview,
  },
];

export default function LandingProductPreview({
  selected,
  onSelect,
}: {
  selected: number;
  onSelect: (index: number) => void;
}) {
  const base = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const keyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? tabs.length - 1
          : event.key === "ArrowRight"
            ? (index + 1) % tabs.length
            : event.key === "ArrowLeft"
              ? (index + tabs.length - 1) % tabs.length
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    onSelect(next);
    refs.current[next]?.focus();
  };

  return (
    <div className="overflow-hidden rounded-[1.5rem] border border-[#e7ddee] bg-white shadow-[0_20px_60px_#31175312]">
      <div
        role="tablist"
        aria-label="Product preview"
        className="grid grid-cols-2 gap-1 border-b border-[#eee7f3] bg-[#faf7fc] p-2 sm:grid-cols-4"
      >
        {tabs.map(({ name, icon: Icon }, index) => (
          <button
            key={name}
            ref={(element) => {
              refs.current[index] = element;
            }}
            role="tab"
            type="button"
            id={`${base}-tab-${index}`}
            aria-controls={`${base}-panel-${index}`}
            aria-selected={selected === index}
            tabIndex={selected === index ? 0 : -1}
            onClick={() => onSelect(index)}
            onKeyDown={(event) => keyDown(event, index)}
            className="flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-[#594765] transition-colors hover:bg-[#f0e8f8] focus-visible:outline-[#6242bf] aria-selected:bg-[#e9dcfa] aria-selected:text-[#46257d]"
          >
            <Icon size={16} aria-hidden="true" /> {name}
          </button>
        ))}
      </div>
      <div className="border-b border-[#eee7f3] bg-[#fdfbff] px-4 py-2 text-xs text-[#62556f] sm:px-5">
        {tabs[selected].description}
      </div>
      {tabs.map(({ name, panel: Panel }, index) => (
        <div
          key={name}
          role="tabpanel"
          id={`${base}-panel-${index}`}
          aria-labelledby={`${base}-tab-${index}`}
          hidden={selected !== index}
          className={selected === index ? "motion-safe:animate-[landing-enter_280ms_ease-out]" : undefined}
        >
          <Panel />
        </div>
      ))}
    </div>
  );
}
