import { useContext, useEffect, useRef, useState } from "react";
import { AssistantPictures } from "./AssistantDestinations";

/** A new picture for the media library, until it is saved there. Its place on the page comes and goes with the question field, it stays. */
export function usePicture(saved: (name: string) => void) {
  const library = useContext(AssistantPictures), serial = useRef(0);
  const [src, setSrc] = useState<string>(), [name, setName] = useState(""), [state, setState] = useState<"saving" | "saved">(), [problem, setProblem] = useState(""), [unfolded, unfold] = useState(false);
  useEffect(() => () => { serial.current++; }, []);
  function clear() { serial.current++; setSrc(undefined); setName(""); setState(undefined); setProblem(""); }
  async function choose(file: File) {
    const run = ++serial.current;
    setProblem("");
    try {
      const { preparePhoto } = await import("./JourneyAppearanceEditor"), photo = await preparePhoto(file);
      if (run === serial.current) { setSrc(photo.src); setState(undefined); }
    } catch {
      // The one that is there already stays.
      if (run === serial.current) setProblem("Choose a readable JPG, PNG or WebP image up to 8 MB. Try a smaller image if needed.");
    }
  }
  async function save() {
    const run = serial.current, description = name.trim();
    if (!src || !description || state === "saving") return;
    setState("saving"); setProblem("");
    try {
      await library!.add(src, description);
      if (run !== serial.current) return;
      // The next picture shows something else.
      setSrc(undefined); setName(""); setState("saved"); saved(description);
    } catch (error) { if (run === serial.current) { setState(undefined); setProblem((error as Error).message); } }
  }
  return library && { src, name, state, problem, unfolded, unfold, setName, choose, save, clear };
}

/** It goes to the business's own storage and never to the AI provider, which only reads the description. */
export function LibraryPicture({ picture: { src, name, state, problem, unfolded, unfold, setName, choose, save, clear } }: { picture: NonNullable<ReturnType<typeof usePicture>> }) {
  const saving = state === "saving";
  return <details data-picture="" open={unfolded} onToggle={event => unfold(event.currentTarget.open)}>
    <summary>Add a picture for a service</summary>
    <p>It is saved in your Media library and not sent to the AI provider. The assistant only reads your description.</p>
    <label>Picture for the Media library (JPG, PNG or WebP)<input type="file" accept="image/jpeg,image/png,image/webp" disabled={saving} onChange={event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = "";
      if (file) void choose(file);
    }} /></label>
    {src && <>
      <img alt="Picture to save" style={{ display: "block", maxWidth: "100%", maxHeight: 300 }} src={src} />
      {/* What is pressed keeps the keyboard while it is saved: a field that is switched off would lose it. */}
      <label>What it shows<input dir="auto" maxLength={200} value={name} readOnly={saving} onChange={event => setName(event.target.value)} onKeyDown={event => {
        // Here Enter belongs to the picture. The browser would send the question instead.
        if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); void save(); }
      }} /></label>
      <button type="button" disabled={!name.trim()} aria-disabled={saving || undefined} onClick={() => void save()}>{saving ? "Saving…" : "Save to Media library"}</button>
      <button type="button" disabled={saving} onClick={clear}>Discard picture</button>
    </>}
    {state === "saved" && <p role="status">Saved in your Media library. Now say which service it is for.</p>}
    {problem && <p role="alert">{problem}</p>}
  </details>;
}
