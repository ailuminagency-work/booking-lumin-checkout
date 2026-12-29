import { vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { AssistantOverview, AssistantProposal, AssistantTurn } from "@lumin/contracts";
import { AssistantError, type AssistantClient, type LiveTurn } from "@lumin/runtime-client";
import { createAssistantFixture, FIXTURE_TENANT } from "@lumin/runtime-client/src/assistant-fixture";
import { AssistantPictures } from "../connected/AssistantDestinations";
import { ConnectedAssistant } from "../connected/ConnectedAssistant";

/** The page of the assistant for tests about files and pictures. A CSV file of 100 rows has two parts, one of 160 rows has four. */
export const csv = (count: number, what = "Package") => ["Name,Price,Duration", ...Array.from({ length: count }, (_, n) => `${what} number ${n + 1} with everything that is in it,${n + 20},${(n + 1) * 5} min`)].join("\n");

/** `hold`: the answer is not there before `finish` is called. An error: the question never arrives. */
type Answer = Partial<AssistantTurn> | Error | "hold";
type Options = {
  /** The machine stands still for a moment after every question, so the answer is there before the page has been drawn. */
  busy?: boolean;
  /** As the panel beside a page. */
  compact?: boolean;
  /** The cards that an answer brings along, from the rows it was asked with. */
  cardOf?: (rows: string, turn: AssistantTurn) => AssistantProposal | AssistantProposal[];
  /** How many turns of a conversation come at once. The others are "Earlier turns". */
  pageSize?: number;
  /** After this many answers a conversation is full. */
  fullAfter?: number;
};
/** An assistant that answers each question as the test says, with the conversations this makes. */
export async function assistantWith(answers: Answer[], { busy = false, compact = false, cardOf, pageSize = 20, fullAfter = Infinity }: Options = {}) {
  const fixture = createAssistantFixture("new-business", { pace: 0 }), overview: AssistantOverview = await fixture.overview(FIXTURE_TENANT);
  const asked: Parameters<AssistantClient["send"]>[1][] = [], turns: AssistantTurn[] = [], cards: AssistantProposal[] = [];
  let finish = () => {}, finished = Promise.resolve(), decided = () => {};
  const inside = (id: string) => turns.filter(turn => turn.conversationId === id);
  const conversation = (id: string) => ({ id, title: "Prices", state: inside(id).filter(turn => turn.status !== "running").length < fullAfter ? "idle" as const : "full" as const, createdAt: overview.now, updatedAt: overview.now, turnCount: inside(id).length });
  const live = (turn: AssistantTurn): LiveTurn => ({ conversation: conversation(turn.conversationId), turn, proposals: turn.status === "running" ? [] : cards.filter(card => card.turnId === turn.id), link: "live" });
  const assistant: AssistantClient = { ...fixture,
    conversations: async () => ({ tenantId: FIXTURE_TENANT, conversations: [...new Set(turns.map(turn => turn.conversationId))].reverse().map(conversation), nextCursor: null }),
    conversation: async (_, id, before = Infinity) => {
      if (!inside(id).length) throw new AssistantError("refused", "NOT_FOUND");
      const all = inside(id).filter(turn => turn.number < before);
      return { tenantId: FIXTURE_TENANT, conversation: conversation(id), turns: all.slice(-pageSize), proposals: cards.filter(card => card.conversationId === id), hasEarlier: all.length > pageSize };
    },
    decide: async (_, { id }, decision) => {
      await new Promise<void>(done => { decided = done; });
      const at = cards.findIndex(card => card.id === id), proposal: AssistantProposal = { ...cards[at]!, status: decision === "reject" ? "rejected" : "applied", decidedAt: overview.now };
      cards.splice(at, 1, proposal);
      return { tenantId: FIXTURE_TENANT, proposal, others: [], outcome: decision === "reject" ? "rejected" as const : "applied" as const, message: "Decided." };
    },
    deleteConversation: async (_, id) => { turns.splice(0, turns.length, ...turns.filter(turn => turn.conversationId !== id)); },
    watch: async (_, id, { onChange } = {}) => {
      await finished;
      const done = live(turns.find(turn => turn.id === id)!);
      onChange?.(done);
      return done;
    },
    send: async (_, question, { onChange, signal } = {}) => {
      asked.push(question);
      const answer = answers.shift() ?? {}, conversationId = question.conversationId!;
      if (answer instanceof Error) throw Object.assign(answer, { question });
      const done: AssistantTurn = { id: question.turnId!, conversationId, number: inside(conversationId).length + 1, mode: question.mode, status: "completed", request: question.input.kind === "message" ? question.input.text : null,
        reply: "Read.", question: false, activities: [], proposalIds: [], problem: null, stopRequested: false, startedAt: overview.now, finishedAt: overview.now, ...(answer === "hold" ? {} : answer) };
      const running: AssistantTurn = { ...done, status: "running", finishedAt: null, problem: null, question: false }, at = turns.push(answer === "hold" ? running : done) - 1;
      if (cardOf && question.catalogSource?.kind === "text") cards.push(...[cardOf(question.catalogSource.text, done)].flat());
      onChange?.(live(running));
      if (answer === "hold") {
        finished = new Promise(ended => { finish = () => { turns[at] = done; ended(); }; });
        await finished;
      } else {
        const answered = new Promise(ended => setTimeout(ended, 5)), until = performance.now() + (busy ? 12 : 0);
        while (performance.now() < until);
        await answered;
      }
      if (!signal?.aborted) onChange?.(live(done));
      return live(done);
    } } as AssistantClient;
  const access = { data: { ...overview, connections: { ...overview.connections, model: "connected" as const } }, error: undefined, loading: false, available: true, refresh: vi.fn() };
  const pictures = { open: async () => "", add: vi.fn(async () => {}) };
  const page = (status: AssistantOverview["status"]) => <MemoryRouter><AssistantPictures.Provider value={pictures}>
    <label>Field of the page<input /></label>
    <ConnectedAssistant assistant={assistant} tenant={FIXTURE_TENANT} actor="owner" compact={compact} access={{ ...access, data: { ...access.data, status } }} /></AssistantPictures.Provider></MemoryRouter>;
  let shown: ReturnType<typeof render>;
  const open = () => { shown = render(page("ready")); };
  open();
  return { asked, turns, open, pictures, finish: () => finish(), decided: () => decided(), reload: () => { cleanup(); open(); }, status: (status: AssistantOverview["status"]) => shown.rerender(page(status)),
    texts: () => asked.map(({ input }) => input.kind === "message" ? input.text : null), files: () => asked.map(({ catalogSource: file }) => file?.kind === "text" ? file.text : file?.kind) };
}
export async function choose(...files: File[]) {
  fireEvent.change(await screen.findByLabelText("Mode"), { target: { value: "act" } });
  const section = screen.getByText("Add service or package details from a file");
  if (!section.closest("details")!.open) fireEvent.click(section);
  fireEvent.change(screen.getByLabelText(/^Service list/), { target: { files } });
}
export const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
export const write = (words: string) => fireEvent.change(screen.getByRole("textbox", { name: "Question" }), { target: { value: words } });
