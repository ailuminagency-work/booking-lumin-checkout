import { useEffect, useMemo, useRef, useState, type ChangeEvent, type MouseEvent } from "react";
import { ASSISTANT_LIMITS, AssistantCatalogSource, askAboutLines, filePartNote, type AssistantProposal, type AssistantTurn } from "@lumin/contracts";
import { catalogParts, readCatalogFile, type CatalogPart } from "./catalog-files";
import { linesWithoutCard } from "./left-out-lines";
import { usePicture } from "./AssistantPicture";

type FileName = { name: string; print: string };
/**
 * Reviewed files and how far they are read. Each part goes with one question. It stays while the assistant has a question
 * about it, and the next one follows by itself. Only this page has the files.
 */
export type Material = {
  /** `asked` is the last question it went along with. */
  parts: (CatalogPart & { asked?: string })[]; at: number;
  /** The owner's words that began it. They are said again with each part. */
  words: string;
  files: FileName[];
  /** The question that has this part, while it is not known how it ended. */
  turnId?: string;
  /** Where the last part was asked. In another conversation nothing follows by itself. */
  conversationId?: string;
  /** Sent as soon as the conversation is ready for it. */
  go?: boolean;
  /** It would have gone while the owner was writing, so it waits for what they send or for a press. False once they have pressed. */
  held?: boolean;
  why?: "question" | "stopped";
  /** What held before the question `turnId`, and the words from the field that went with it, or null when it went by itself. */
  before?: Pick<Material, "why" | "conversationId">; own?: string | null;
  finished?: boolean;
  /** What is left of files that were being read before a reload and have not been chosen again. Without files it only says what else was read. */
  rest?: MaterialPlace;
};
/** What a reload leaves of it: which files they were, which pieces of them were read in which answer, and what comes next. Never what is in them. */
export type MaterialPlace = Pick<Material, "words" | "files" | "turnId" | "conversationId"> & { total: number; read: { of: string[]; asked?: string }[]; next: string[]; /** The assistant has asked something about the next piece. */ why?: "question" };
type Last = Pick<MaterialPlace, "turnId" | "conversationId" | "why" | "next">;
/** What was asked last, as long as nobody knows how that ended, or the owner has a question to answer. */
const lastOf = ({ turnId, conversationId, why, next }: MaterialPlace): Last => ({ turnId, conversationId, why, next });
export const placeOf = ({ parts, files, at, words, turnId, conversationId, why, before, rest }: Material): MaterialPlace => {
  const own: Last = { turnId, conversationId, why: (turnId ? before?.why : why) === "question" ? "question" : undefined, next: parts[at]?.of ?? [] };
  return { files: [...files, ...rest?.files ?? []], words, total: parts.length + (rest?.total ?? 0),
    read: [...parts.slice(0, at).map(({ of, asked }) => ({ of, asked })), ...rest?.read ?? []], ...(rest?.why && !own.turnId && !own.why ? lastOf(rest) : own) };
};

/** More parts than this follow only after the owner has pressed once more. */
const MOST = ASSISTANT_LIMITS.fileParts * 5;
const isRead = (turn: AssistantTurn) => turn.status === "completed" && !turn.problem && !turn.question;
const moved = (material: Material, go: boolean): Material => {
  const { parts, rest } = material, at = material.at + 1, finished = at >= parts.length;
  return { ...material, at, go: go && !finished, held: undefined, turnId: undefined, before: undefined, why: undefined, finished,
    // Of the files that are still missing it also has to be known what was read next to them.
    rest: finished && rest ? { ...rest, read: [...rest.read, ...parts.map(({ of, asked }) => ({ of, asked }))], total: rest.total + parts.length } : rest };
};
/** What happens to the files when the answer to one of their parts has ended. */
export const afterTurn = (material: Material, turn: AssistantTurn): Material => material.turnId !== turn.id ? material
  : isRead(turn) ? moved(material, (material.at + 1) % ASSISTANT_LIMITS.fileParts !== 0)
  : { ...material, turnId: undefined, before: undefined, go: false, why: turn.question ? "question" : "stopped" };
/** A question that was refused has changed nothing. A question of the assistant still waits for its answer, and that is not what the later parts go with. */
export const afterRefusal = (material: Material, turnId: string): Material => material.turnId !== turnId ? material : { ...material, ...material.before, turnId: undefined, before: undefined };
/** The owner does not want to send it again. */
export const afterDismissal = (material: Material, turnId: string): Material => material.turnId !== turnId ? material
  : { ...material, turnId: undefined, before: undefined, why: material.before?.why === "question" ? "question" : "stopped" };
/**
 * Where to go on after a reload, once it is known how the answer to the last part ended. The same place while that is open.
 * `all`: these are the newest turns of its conversation, so a question that is not among them never arrived. Nothing is left
 * when all of it is read, unless files are `chosen` already: then it still says what was read of them.
 */
export const placeAfterReload = (place: MaterialPlace, turns: readonly AssistantTurn[], all = false, chosen = false): MaterialPlace | undefined => {
  const { turnId, why } = place, turn = turnId ? turns.find(({ id }) => id === turnId) : undefined, last = turns.at(-1);
  const known = { ...place, turnId: undefined, conversationId: undefined, why: undefined };
  // What the assistant wanted to know can have been said without the file.
  if (!turnId) return why && all && last && last.status !== "running" && !last.question ? known : place;
  if (turn ? turn.status === "running" : !all) return place;
  // The part goes along with the answer, also when the one that was sent never arrived.
  if (turn ? turn.question : why) return { ...place, turnId: undefined, why: "question" };
  if (!turn || !isRead(turn)) return known;
  return chosen || place.read.length + 1 < place.total ? { ...known, read: [...place.read, { of: place.next, asked: turn.id }], next: [] } : undefined;
};
/** What is in the storage of the browser can be anything. */
export function readPlace(value: unknown): MaterialPlace | undefined {
  const { total, words, files, turnId, conversationId, read, next, why } = (value ?? {}) as Partial<Record<keyof MaterialPlace, unknown>>;
  const texts = (list: unknown): list is string[] => Array.isArray(list) && list.every(item => typeof item === "string"), maybe = (id: unknown) => id === undefined || typeof id === "string";
  return Array.isArray(files) && files.length > 0 && files.every(file => typeof file?.name === "string" && typeof file.print === "string")
    && Array.isArray(read) && read.every(part => texts(part?.of) && maybe(part.asked)) && texts(next) && Number.isInteger(total) && read.length < (total as number)
    && typeof words === "string" && maybe(turnId) && maybe(conversationId)
    ? { total, words, turnId, conversationId, next, why: why === "question" ? why : undefined, read: read.map(({ of, asked }) => ({ of, asked })), files: files.map(({ name, print }) => ({ name, print })) } as MaterialPlace : undefined;
}
/** The pieces of one file have its print and, when there are several, "2 of 5" behind it. */
const isOf = (piece: string, print: string) => piece === print || piece.startsWith(print + ", ");
/** How far the files are read that are not read to the end: this many parts of so many. */
const progressOf = ({ files, read, total }: MaterialPlace) => {
  const begun = read.filter(({ of }) => of.some(piece => files.some(({ print }) => isOf(piece, print)))).length;
  return [begun, total - read.length + begun] as const;
};
/** What is still left of the files that were being read, without those that are chosen by now. What was read of any other file stays known. */
export function restOf(place: MaterialPlace, chosen: readonly FileName[]): MaterialPlace | undefined {
  const pieces = place.read.flatMap(({ of }) => of), many = (print: string) => Number(/ of (\d+)$/.exec([...pieces, ...place.next].find(piece => isOf(piece, print)) ?? "")?.[1] ?? 1);
  const among = (list: readonly FileName[]) => (piece: string) => list.some(({ print }) => isOf(piece, print));
  const files = place.files.filter(({ print }) => !chosen.some(file => file.print === print) && pieces.filter(piece => isOf(piece, print)).length < many(print));
  const read = place.read.filter(({ of }) => !of.every(among(chosen))), begun = read.filter(({ of }) => of.some(among(files))).length;
  if (!files.length && !read.length) return undefined;
  return { files, words: place.words, read, ...(place.next.some(among(files)) ? lastOf(place) : { next: [] }),
    total: read.length - begun + (files.length && Math.max(begun + 1, files.reduce((sum, { print }) => sum + many(print), 0))) };
}
export const partNote = ({ parts, at }: Pick<Material, "parts" | "at">) => filePartNote(at + 1, parts.length);
const partOf = ({ parts, at }: Pick<Material, "parts" | "at">) => parts.length > 1 ? "part " + (at + 1) + " of " + parts.length : "the file";

export function ReferencePreview({ source }: { source: AssistantCatalogSource }) {
  return <div>
    <small>Reference for this question only</small>
    {source.kind === "text" ? <p dir="auto" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{source.text}</p> :
      <img alt="Service list preview" style={{ display: "block", maxWidth: "100%", maxHeight: 300 }} src={source.src} />}
  </div>;
}

/** While a part is being read, and between two parts. */
export function ReadingProgress({ material }: { material: Material }) {
  const { parts, at } = material;
  return <div className="assistant-reading">
    <p role="status">Reading {partOf(material)}<bdi dir="auto">{parts.length > 1 && " · " + parts[at]!.label}</bdi></p>
    {parts.length > 1 && <progress aria-label="Parts that are read" max={parts.length} value={at} />}
  </div>;
}

/** Reviewed files that go with the next message. */
export function AttachedFiles({ material, change, waiting, stuck }: { material: Material; change: (next: Material | undefined) => void; /** Cards that have to be decided on first. */ waiting: number; /** The words are too long for this part. */ stuck: boolean }) {
  const { parts, at, why, words, go, held } = material, part = parts[at]!, many = parts.length > 1, begun = many && (at > 0 || !!words);
  return <div className="assistant-files" role="group" aria-label="Reviewed files">
    {many && <p><strong>{partOf(material).replace(/^p/, "P")}</strong> · <bdi dir="auto">{part.label}</bdi></p>}
    {begun && <progress aria-label="Parts that are read" max={parts.length} value={at} />}
    {why === "question" ? <p>It goes along with your answer.</p>
      : why === "stopped" ? <p>This was not read to its end. What is on a card stays there.</p>
      : many && !begun && <p>Each part is a question of its own, with your words. The next one follows by itself.</p>}
    {begun && !!words && <p>{why === "question" ? "The next parts go with" : "Goes with"} your words: <q dir="auto">{words.length > 200 ? words.slice(0, 200) + "…" : words}</q>{!go && why !== "question" && " Write others and send them to change that."}</p>}
    {stuck ? <p role="alert">Your words are too long to go along with this part. Write shorter ones and send them with it.</p>
      : held ? <p role="status">The next part waits while you write. It goes along with what you send.</p>
      : go && waiting > 0 && <p role="status">{waiting} cards wait for your decision. The next part follows when there are fewer.</p>}
    {many ? <details><summary>Show this part</summary><ReferencePreview source={part.source} /></details> : <ReferencePreview source={part.source} />}
    {why === "stopped" && words && <button type="button" onClick={() => change({ ...material, go: true, held: false, why: undefined })}>Read {partOf(material)} again</button>}
    {begun && (!go || held) && (why ? at + 1 < parts.length && <button type="button" onClick={() => change({ ...moved(material, true), held: false })}>Go on with part {at + 2} of {parts.length}</button>
      : !!words && <button type="button" onClick={() => change({ ...material, go: true, held: false })}>Go on with part {at + 1} of {parts.length}</button>)}
    {go && !held && <button type="button" onClick={() => change({ ...material, go: false })}>Wait</button>}
    <button type="button" onClick={() => change(undefined)}>{many ? "Remove files" : "Remove file"}</button>
  </div>;
}

/** After the last part: what a script finds on no card. It only compares the parts whose answers and cards are on the page. `full`: nothing more can be asked in this conversation. */
export function ReadFiles({ material: { parts }, turns, cards, full, ask, close }: { material: Material; turns: readonly AssistantTurn[]; cards: readonly AssistantProposal[]; full: boolean; ask: (words: string) => void; close: () => void }) {
  const compared = useMemo(() => parts.filter(({ asked }) => turns.some(({ id }) => id === asked)), [parts, turns]);
  const lines = useMemo(() => linesWithoutCard(compared, cards), [compared, cards]), shown = lines.slice(0, 20);
  if (!compared.length || parts.length < 2 && !lines.length) return null;
  return <div className="assistant-files" role="group" aria-label="Files that are read">
    <p role="status">{parts.length > 1 ? "All " + parts.length + " parts are read." : "The file is read."}{compared.length < parts.length && " " + (parts.length - compared.length) + " of them in another conversation or further back, so their rows are not compared here."}</p>
    {!!lines.length && <details>
      <summary>{lines.length === 1 ? "1 line of it is on no card" : lines.length + " lines of it are on no card"}</summary>
      <p>They can be notes, or things you already have. Ask about them if something is missing.</p>
      <ul>{shown.map(line => <li key={line} dir="auto">{line}</li>)}</ul>
      {lines.length > shown.length && <p>And {lines.length - shown.length} more.</p>}
      {/* What the owner goes on with stands in a line of its own, not in the last one of the file. */}
      <button type="button" onClick={() => ask(askAboutLines(shown) + "\n")}>Ask about these lines{full && " in a new conversation"}</button>
    </details>}
    <button type="button" onClick={close}>Close</button>
  </div>;
}

type Draft = CatalogPart & { id: number };
/** Files that are opened and looked at. Their place on the page comes and goes with the question field, they stay. */
export function useOpenedFiles() {
  const version = useRef(0), ids = useRef(0);
  const [parts, setParts] = useState<Draft[]>([]), [files, setFiles] = useState<Material["files"]>([]);
  const [problem, setProblem] = useState(""), [notes, setNotes] = useState<string[]>([]), [reading, setReading] = useState(""), [opening, setOpening] = useState(false), [unfolded, unfold] = useState(false);
  useEffect(() => () => { version.current++; }, []);
  function reset() {
    version.current++;
    setParts([]); setFiles([]); setProblem(""); setNotes([]); setReading(""); setOpening(false);
  }
  /** A file whose parts are all left out makes room for another one. */
  const held = files.filter(({ print }) => parts.some(({ of }) => of.some(piece => isOf(piece, print))));
  /** `known` are the pieces that were read or asked before a reload. */
  async function review(chosen: readonly File[], image: boolean, known?: Parameters<typeof catalogParts>[1]) {
    const serial = ++version.current, here = () => serial === version.current, printOf = ({ name, size, lastModified }: File) => [name, size, lastModified].join(":");
    setProblem(""); setOpening(true);
    try {
      if (held.length + chosen.length > ASSISTANT_LIMITS.files) throw new Error("Choose up to " + ASSISTANT_LIMITS.files + " files at once.");
      const added: CatalogPart[] = [], read: Awaited<ReturnType<typeof readCatalogFile>>[] = [], said: string[] = [], pictures: FileName[] = [], have = new Set(held.map(({ print }) => print));
      const twice = ({ name }: File, print: string) => { if (!have.has(print)) { have.add(print); return false; } said.push(name + " is here already."); return true; };
      for (const [index, file] of chosen.entries()) {
        if (chosen.length > 1) setReading("Opening file " + (index + 1) + " of " + chosen.length + "…");
        else if (/\.(?:docx|pdf)$/i.test(file.name)) setReading("Opening the file…");
        const which = (error: unknown) => new Error((chosen.length > 1 ? file.name + ": " : "") + (error as Error).message);
        if (image) {
          if (twice(file, printOf(file))) continue;
          const { preparePhoto } = await import("./JourneyAppearanceEditor");
          const photo = await preparePhoto(file).catch(() => { throw which(new Error("Choose a readable JPG, PNG or WebP image up to 8 MB. Try a smaller image if needed.")); });
          pictures.push({ name: file.name, print: printOf(file) });
          added.push({ label: file.name, of: [printOf(file)], source: { kind: "image", src: photo.src } });
        } else {
          const text = await readCatalogFile(file).catch(error => { throw which(error); });
          if (twice(file, text.print)) continue;
          read.push(text);
          if (text.note) said.push((chosen.length > 1 ? file.name + ": " : "") + text.note);
        }
        if (!here()) return;
      }
      added.push(...catalogParts(read, known));
      if (parts.length + added.length > MOST) throw new Error("This list is too long to be read at once. Choose a file that only has your services.");
      setParts(old => [...old, ...added.map(part => ({ ...part, id: ++ids.current }))]);
      const chose = [...pictures, ...read.map(({ name, print }) => ({ name, print }))];
      setFiles(old => [...old.filter(({ print }) => !chose.some(file => file.print === print)), ...chose]);
      setNotes(old => [...new Set([...old, ...said])]);
    } catch (error) {
      if (!here()) return;
      setProblem((error as Error).message);
    }
    setReading(""); setOpening(false);
  }
  const edit = (id: number, text: string) => setParts(old => old.map(part => part.id === id ? { ...part, source: { kind: "text", text } } : part));
  const drop = (id: number) => { if (parts.length === 1) reset(); else setParts(old => old.filter(part => part.id !== id)); };
  return { parts, files, held, problem, notes, reading, opening, unfolded, unfold, review, edit, drop, reset };
}
/**
 * What the owner has chosen and not sent yet: files that are looked at or read part by part, and a picture for the library.
 * It outlives a change of conversation. Of the files a reload leaves only the place.
 */
export function useAtHand(draft: { files?: MaterialPlace }) {
  const [material, setMaterial] = useState<Material>(), [left, setLeft] = useState(draft.files), opened = useOpenedFiles();
  const saved = useRef<(name: string) => void>(), picture = usePicture(name => saved.current?.(name));
  // Once the chosen files are read, what is left of the others goes on by itself.
  const settle = (place?: MaterialPlace) => { draft.files = place; setLeft(place); setMaterial(old => old?.finished ? { ...old, rest: place } : old); };
  const over = !!left && left.read.length >= left.total && !opened.opening && !opened.parts.length;
  useEffect(() => { if (over) settle(undefined); }, [over]);
  useEffect(() => {
    if (!material) return;
    draft.files = !material.finished && material.words ? placeOf(material) : material.rest;
    setLeft(material.finished ? material.rest : undefined);
  }, [material]);
  return { material, setMaterial, left, settle, opened, picture, saved, /** The next conversation begins in the question field. */ toField: useRef(false),
    remove() { settle(material?.rest); setMaterial(undefined); },
    /** How the answer ended can never be known when its conversation is gone. `uncertain`: a question that may never have arrived there can still be sent again. */
    deleted(id: string, uncertain?: string) {
      const gone = (place: Pick<Material, "turnId" | "conversationId">) => place.conversationId === id && !(uncertain && place.turnId === uncertain);
      setMaterial(old => old && gone(old) ? { ...old, turnId: undefined, before: undefined, conversationId: undefined, go: false, why: old.turnId || old.why ? "stopped" : undefined } : old);
      if (left && gone(left)) settle({ ...left, turnId: undefined, conversationId: undefined, why: undefined });
    } };
}
export type AtHand = ReturnType<typeof useAtHand>;
export function CatalogFile({ question, attach, opened, resume, forget, openOther }: {
  question: string; attach: (material: Material) => void; opened: ReturnType<typeof useOpenedFiles>;
  /** Files that were being read before a reload. */
  resume?: MaterialPlace; forget: () => void; openOther: (conversationId: string) => void;
}) {
  const { parts, files, held, problem, notes, reading, opening, unfolded, unfold, review, edit, drop, reset } = opened;
  // Where to go on follows from what was read, not from its number: the same files can be chosen together this time, or without a part.
  const [begun, all] = resume ? progressOf(resume) : [0, 0], known = new Map(resume?.read.flatMap(({ of, asked }) => of.map(piece => [piece, asked] as const))), before = parts.filter(part => part.of.every(piece => known.has(piece)));
  const rest = resume && restOf(resume, files), again = !!resume && files.some(file => resume.files.some(({ print }) => print === file.print));
  // The part that the assistant has asked about comes first, because it goes along with the answer.
  const unread = parts.filter(part => !before.includes(part)), asked = resume?.why && unread.find(({ of }) => of.join() === resume.next.join());
  const from = before.length, left = asked ? [asked, ...unread.filter(part => part !== asked)] : unread, many = parts.length > 1;
  // What is still being answered elsewhere stays apart, and nothing is added before it is known how that ended. Without a reload it is the same.
  const answering = resume?.turnId && resume.conversationId ? resume.next : [], open = !!answering.length && !!parts.length;
  const tooLong = left.some(({ source }) => source.kind === "text" && source.text.length + question.length + (many ? 60 : 0) + 2 > ASSISTANT_LIMITS.message);
  const valid = left.length > 0 && left.every(({ source }) => AssistantCatalogSource.safeParse(source).success), blank = left.some(({ source }) => source.kind === "text" && !source.text.trim());
  // Another file that is chosen while one is opened would take its place.
  const wait = { "aria-disabled": opening || undefined, onClick: (event: MouseEvent) => { if (opening) event.preventDefault(); } };
  const chose = (image: boolean) => (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = [...event.currentTarget.files ?? []];
    event.currentTarget.value = "";
    if (chosen.length && !opening) void review(chosen, image, new Map([...[...known.keys()].map(piece => [piece, "read"] as const), ...answering.map(piece => [piece, "asked"] as const)]));
  };
  const editor = ({ id, source }: Draft, label: string) => source.kind === "text"
    ? <label>{label}<textarea dir="auto" value={source.text} onChange={event => edit(id, event.target.value)} /></label> : <ReferencePreview source={source} />;
  return <details open={unfolded || !!resume} onToggle={event => unfold(event.currentTarget.open)}>
    <summary>Add service or package details from a file</summary>
    {resume && !parts.length && resume.read.length < resume.total && <p role="status">{all > 1 ? "Part " + (begun + 1) + " of " + all + " is next: " : "Not read yet: "}<bdi dir="auto">{resume.files.map(({ name }) => name).join(", ")}</bdi>. Files are never kept, so choose the same {resume.files.length > 1 ? "files" : "file"} again to go on there. What you changed in them or left out has to be changed again.{" "}
      {resume.why && "It goes along with your answer, so choose it first. "}
      {resume.turnId && resume.conversationId && <>This part was asked in another conversation. <button type="button" onClick={() => openOther(resume.conversationId!)}>Open it</button>{" "}</>}
      <button type="button" onClick={forget}>Forget it</button></p>}
    {open && <p role="status">{all > 1 ? "Part " + (begun + 1) + " of " + all : "This file"} is still being answered in another conversation. <button type="button" onClick={() => openOther(resume!.conversationId!)}>Open it</button> What you have chosen stays, so you can add it there as soon as that has ended. <button type="button" onClick={forget}>Forget it</button></p>}
    {again && !!rest?.files.length && !!parts.length && <p role="status">Not chosen again: <bdi dir="auto">{rest.files.map(({ name }) => name).join(", ")}</bdi>. {rest.files.length > 1 ? "They were" : "It was"} not read to the end. Choose {rest.files.length > 1 ? "them" : "it"} as well, or go on without {rest.files.length > 1 ? "them" : "it"} and come back to {rest.files.length > 1 ? "them" : "it"} later.</p>}
    <p>Remove private details first. Send shares the reviewed file with the AI provider for this question. Your conversation and proposals can include details from it. You approve changes separately.</p>
    <label>Service list (.txt, .md, .csv, .docx or .pdf)<input type="file" multiple accept=".txt,.md,.csv,.docx,.pdf" {...wait} onChange={chose(false)} /></label>
    <label>Service image (JPG, PNG or WebP)<input type="file" multiple accept="image/jpeg,image/png,image/webp" {...wait} onChange={chose(true)} /></label>
    {reading && <p role="status">{reading}</p>}
    {problem && <p role="alert" dir="auto">{problem}</p>}
    {notes.map(note => <p key={note} dir="auto">{note}</p>)}
    {!many && !!left[0] && editor(left[0], "Text to add")}
    {many && <>
      <p>{parts.length} parts. Look at each one. The names of the files are not sent.{from > 0 && " " + from + " of them " + (from === 1 ? "was" : "were") + " read before."}</p>
      {left.map((part, index) => <details key={part.id} open={index === 0}>
        <summary><bdi dir="auto">{part.label}</bdi></summary>
        {editor(part, "Text of part " + (from + index + 1))}
        <button type="button" onClick={() => drop(part.id)}>Leave this part out</button>
      </details>)}
    </>}
    {!!parts.length && !left.length && <p role="status">{many ? "All of this" : "This"} was read before. Choose the other files as well, or read it again.</p>}
    {!!parts.length && <>
      {tooLong ? <p role="alert">Shorten your question or file to fit {ASSISTANT_LIMITS.message} characters in total.</p>
        : left.length > 0 && !valid && <p role="alert">{!blank ? "This text has characters that cannot be added. Write it again without them." : many ? "Write something in every part, or leave it out." : "There is nothing to add. Write something, or discard the file."}</p>}
      {!left.length ? <button type="button" onClick={forget}>Read {many ? "all of it" : "it"} again</button>
        : <button type="button" disabled={tooLong || !valid || opening || open} onClick={() => { attach({ parts: [...before, ...left].map(({ label, source, of }) => ({ label, source, of, asked: known.get(of[0]!) })), files: held, at: from, words: again ? resume.words : "", rest,
          ...(asked && { why: "question", conversationId: resume!.conversationId }) }); reset(); }}>
          Add reviewed {many ? left.length + (left.length === 1 ? " part" : " parts") : left[0]!.source.kind} to question</button>}
      <button type="button" onClick={reset}>{many ? "Discard files" : "Discard file"}</button>
    </>}
  </details>;
}
