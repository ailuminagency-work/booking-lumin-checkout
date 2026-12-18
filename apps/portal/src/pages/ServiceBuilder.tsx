import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { usePortal } from "../components/PortalProvider";
import { createService, getTenant } from "../data/api";
import { fmtMoney } from "../data/i18n";
import "./service-builder.css";

type Step = 1 | 2 | 3;
type PricingKind = "paid" | "free" | "ask";

interface AddonDraft {
  id: string;
  name: string;
  price: string;
}

interface AnswerDraft {
  id: string;
  name: string;
  price: string;
}

interface BuilderDraft {
  title: string;
  optionName: string;
  description: string;
  pricing: PricingKind;
  price: string;
  durationMinutes: string;
  staff: string;
  slots: string;
  addons: AddonDraft[];
  question: string;
  answers: AnswerDraft[];
  photoUpload: boolean;
  notes: boolean;
  enabled: {
    image: boolean;
    title: boolean;
    price: boolean;
    description: boolean;
    addons: boolean;
    questions: boolean;
    photo: boolean;
    notes: boolean;
  };
}

const STEPS: { id: Step; label: string }[] = [
  { id: 1, label: "Setup" },
  { id: 2, label: "Fill in details" },
  { id: 3, label: "Review" },
];

function emptyDraft(): BuilderDraft {
  return {
    title: "",
    optionName: "",
    description: "",
    pricing: "paid",
    price: "0",
    durationMinutes: "60",
    staff: "1",
    slots: "1",
    addons: [],
    question: "",
    answers: [
      { id: "a1", name: "", price: "0" },
      { id: "a2", name: "", price: "0" },
    ],
    photoUpload: false,
    notes: false,
    enabled: {
      image: true,
      title: true,
      price: true,
      description: true,
      addons: true,
      questions: true,
      photo: true,
      notes: false,
    },
  };
}

function dollarsToMinor(value: string): number {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return 0;
  return Math.round(amount * 100);
}

function serviceName(draft: BuilderDraft): string {
  return draft.optionName.trim() || draft.title.trim();
}

export function ServiceBuilderPage() {
  const { ctx, store } = usePortal();
  const tenant = getTenant(ctx, store);
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>(1);
  const [draft, setDraft] = useState<BuilderDraft>(emptyDraft);
  const [error, setError] = useState("");

  const priceMinor = draft.pricing === "free" || !draft.enabled.price ? 0 : dollarsToMinor(draft.price);
  const previewName = serviceName(draft) || "Untitled service";
  const previewPrice = fmtMoney(tenant, { amount: priceMinor, currency: tenant.currency });
  const selectedAddons = draft.enabled.addons
    ? draft.addons.filter((addon) => addon.name.trim())
    : [];
  const questionAnswers = draft.enabled.questions
    ? draft.answers.filter((answer) => answer.name.trim())
    : [];

  const canContinue = useMemo(() => serviceName(draft).length > 0, [draft]);

  function patch(next: Partial<BuilderDraft>) {
    setDraft((current) => ({ ...current, ...next }));
    setError("");
  }

  function go(next: Step) {
    if (next > 1 && !canContinue) {
      setError("Add a service name before continuing.");
      return;
    }
    setStep(next);
  }

  function save() {
    if (!canContinue) {
      setError("Add a service name before saving.");
      setStep(2);
      return;
    }
    createService(
      ctx,
      {
        name: serviceName(draft),
        description: draft.enabled.description ? draft.description : "",
        basePrice: priceMinor,
        durationMinutes: Number(draft.durationMinutes) || 60,
        addons: selectedAddons.map((addon) => ({
          name: addon.name,
          price: dollarsToMinor(addon.price),
        })),
        question:
          draft.enabled.questions && draft.question.trim() && questionAnswers.length > 0
            ? {
                prompt: draft.question,
                answers: questionAnswers.map((answer) => ({
                  label: answer.name,
                  priceDelta: dollarsToMinor(answer.price),
                })),
              }
            : undefined,
      },
      store,
    );
    navigate("/services");
  }

  return (
    <div className="sp-builder">
      <div className="sp-top">
        <div>
          <p className="sp-kicker">Services & Pricing</p>
          <div className="sp-heading">
            <span className="sp-stepno" aria-hidden="true">{step}</span>
            <h1>{step === 1 ? "Setup" : step === 2 ? "Fill in details" : "Review"}</h1>
            {step === 2 ? (
              <button type="button" className="sp-setuplink" onClick={() => go(1)}>
                Step 1 · Setup
              </button>
            ) : null}
          </div>
        </div>
        <div className="sp-steps" role="tablist" aria-label="Builder steps">
          {STEPS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-current={step === item.id ? "step" : undefined}
              onClick={() => go(item.id)}
            >
              {item.id} · {item.label}
            </button>
          ))}
        </div>
      </div>

      <p className="note-banner" role="note">
        Local preview only. This draft and the saved service stay in this workspace. They are not saved to a server.
      </p>

      {error ? (
        <p role="alert" className="sp-muted">
          {error}
        </p>
      ) : null}

      <div className="sp-grid">
        <div>
          {step === 1 ? (
            <section className="sp-card" aria-labelledby="setup-heading">
              <h2 id="setup-heading">1 · Service setup</h2>
              <label className="sp-field">
                Card title
                <input
                  value={draft.title}
                  onChange={(event) => patch({ title: event.target.value })}
                  placeholder="Name the service customers will see"
                />
              </label>
              <label className="sp-field">
                Option name
                <input
                  value={draft.optionName}
                  onChange={(event) => patch({ optionName: event.target.value })}
                  placeholder="Name your service"
                />
              </label>
              <div className="sp-row">
                <label className="sp-field">
                  Staff available
                  <input
                    inputMode="numeric"
                    value={draft.staff}
                    onChange={(event) => patch({ staff: event.target.value })}
                  />
                </label>
                <label className="sp-field">
                  Daily slots per person
                  <input
                    inputMode="numeric"
                    value={draft.slots}
                    onChange={(event) => patch({ slots: event.target.value })}
                  />
                </label>
              </div>
              <p className="sp-muted">
                {draft.staff || "0"} appointments available from the staff count above. Availability stays in this workspace and is not saved to a server.
              </p>
              <h2>Card layout</h2>
              <p className="sp-muted">Only enabled sections appear in the editor and the live preview.</p>
              <div className="sp-layout">
                {(
                  [
                    ["image", "Image"],
                    ["title", "Title"],
                    ["price", "Price"],
                    ["description", "Description"],
                    ["addons", "Add-ons"],
                    ["questions", "Questions"],
                    ["photo", "Photo upload"],
                    ["notes", "Notes"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key}>
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={draft.enabled[key]}
                      onChange={(event) =>
                        patch({ enabled: { ...draft.enabled, [key]: event.target.checked } })
                      }
                    />
                  </label>
                ))}
              </div>
              <p className="sp-muted">Turning off Price makes the base service free. Save & continue keeps this draft in the browser until you save.</p>
              <div className="sp-actions">
                <Link className="sp-secondary" to="/services">
                  Back to services
                </Link>
                <button type="button" className="sp-primary" onClick={() => go(2)}>
                  Save & continue
                </button>
              </div>
            </section>
          ) : null}

          {step === 2 ? (
            <>
              <section className="sp-card" aria-labelledby="details-heading">
                <h2 id="details-heading">Service options</h2>
                {draft.enabled.image ? <p className="sp-muted">Image preview is local and is not uploaded to a server.</p> : null}
                <label className="sp-field">
                  Option name
                  <input
                    value={draft.optionName}
                    onChange={(event) => patch({ optionName: event.target.value, title: draft.title || event.target.value })}
                  />
                </label>
                {draft.enabled.price ? (
                  <div className="sp-row">
                    <label className="sp-field">
                      Pricing
                      <select
                        value={draft.pricing}
                        onChange={(event) => patch({ pricing: event.target.value as PricingKind })}
                      >
                        <option value="paid">Fixed price</option>
                        <option value="free">Free</option>
                        <option value="ask">Customer sets price</option>
                      </select>
                    </label>
                    {draft.pricing === "free" ? null : (
                      <label className="sp-field">
                        {draft.pricing === "ask" ? "Suggested ($)" : "Price ($)"}
                        <input
                          inputMode="decimal"
                          value={draft.price}
                          onChange={(event) => patch({ price: event.target.value })}
                        />
                      </label>
                    )}
                  </div>
                ) : null}
                {draft.enabled.description ? (
                  <label className="sp-field">
                    Description
                    <textarea
                      rows={3}
                      value={draft.description}
                      onChange={(event) => patch({ description: event.target.value })}
                    />
                  </label>
                ) : null}
                <label className="sp-field">
                  Duration (minutes)
                  <input
                    inputMode="numeric"
                    value={draft.durationMinutes}
                    onChange={(event) => patch({ durationMinutes: event.target.value })}
                  />
                </label>
              </section>

              {draft.enabled.addons ? (
                <section className="sp-card" aria-labelledby="addons-heading">
                  <h2 id="addons-heading">Add-ons</h2>
                  {draft.addons.map((addon, index) => (
                    <div className="sp-addon" key={addon.id}>
                      <label className="sp-field">
                        Add-on name {index + 1}
                        <input
                          value={addon.name}
                          onChange={(event) =>
                            patch({
                              addons: draft.addons.map((row) =>
                                row.id === addon.id ? { ...row, name: event.target.value } : row,
                              ),
                            })
                          }
                        />
                      </label>
                      <label className="sp-field">
                        Add-on price {index + 1}
                        <input
                          inputMode="decimal"
                          value={addon.price}
                          onChange={(event) =>
                            patch({
                              addons: draft.addons.map((row) =>
                                row.id === addon.id ? { ...row, price: event.target.value } : row,
                              ),
                            })
                          }
                        />
                      </label>
                      <button
                        type="button"
                        className="sp-secondary"
                        onClick={() => patch({ addons: draft.addons.filter((row) => row.id !== addon.id) })}
                      >
                        Remove add-on {index + 1}
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="sp-secondary"
                    onClick={() =>
                      patch({
                        addons: [...draft.addons, { id: crypto.randomUUID(), name: "", price: "0" }],
                      })
                    }
                  >
                    Add add-on
                  </button>
                </section>
              ) : null}

              {draft.enabled.questions ? (
                <section className="sp-card" aria-labelledby="questions-heading">
                  <h2 id="questions-heading">Questions</h2>
                  <label className="sp-field">
                    Question
                    <input
                      value={draft.question}
                      onChange={(event) => patch({ question: event.target.value })}
                    />
                  </label>
                  {draft.answers.map((answer, index) => (
                    <label className="sp-field" key={answer.id}>
                      Answer {index + 1}
                      <input
                        value={answer.name}
                        onChange={(event) =>
                          patch({
                            answers: draft.answers.map((row) =>
                              row.id === answer.id ? { ...row, name: event.target.value } : row,
                            ),
                          })
                        }
                      />
                    </label>
                  ))}
                </section>
              ) : null}

              <div className="sp-actions">
                <button type="button" className="sp-secondary" onClick={() => go(1)}>
                  Step 1 · Setup
                </button>
                <button type="button" className="sp-primary" onClick={() => go(3)}>
                  Continue to review
                </button>
              </div>
            </>
          ) : null}

          {step === 3 ? (
            <section className="sp-card sp-review" aria-labelledby="review-heading">
              <h2 id="review-heading">Review service</h2>
              <dl>
                <div>
                  <dt>Service</dt>
                  <dd>{previewName}</dd>
                </div>
                <div>
                  <dt>Price</dt>
                  <dd>{draft.pricing === "ask" ? `Customer sets price, suggested ${previewPrice}` : previewPrice}</dd>
                </div>
                <div>
                  <dt>Duration</dt>
                  <dd>{draft.durationMinutes || "60"} minutes</dd>
                </div>
                <div>
                  <dt>Description</dt>
                  <dd>{draft.description.trim() || "No description."}</dd>
                </div>
                <div>
                  <dt>Add-ons</dt>
                  <dd>{selectedAddons.length ? selectedAddons.map((addon) => addon.name).join(", ") : "None"}</dd>
                </div>
                <div>
                  <dt>Saved where</dt>
                  <dd>This workspace only. Not saved to a server.</dd>
                </div>
              </dl>
              <div className="sp-actions">
                <button type="button" className="sp-secondary" onClick={() => go(2)}>
                  Back to details
                </button>
                <button type="button" className="sp-primary" onClick={save}>
                  Save
                </button>
              </div>
            </section>
          ) : null}
        </div>

        <aside className="sp-preview" aria-label="Live preview">
          <h2>Live preview</h2>
          <div className="sp-preview-card">
            {draft.enabled.title ? <h3>{previewName}</h3> : null}
            <div className="sp-mode">
              <strong>Service options</strong>
              <span>Choose one</span>
            </div>
            <div className="sp-option" data-selected="true">
              <span>
                <strong>{draft.optionName.trim() || previewName}</strong>
                {draft.enabled.description && draft.description.trim() ? <small> {draft.description}</small> : null}
              </span>
              <span>{draft.pricing === "ask" ? "Your price" : previewPrice}</span>
            </div>
            {selectedAddons.length > 0 ? (
              <div className="sp-mode">
                <strong>Add-ons</strong>
                <span>Choose multiple</span>
              </div>
            ) : null}
            {selectedAddons.map((addon) => (
              <div className="sp-option" key={addon.id}>
                <span>{addon.name}</span>
                <span>+{fmtMoney(tenant, { amount: dollarsToMinor(addon.price), currency: tenant.currency })}</span>
              </div>
            ))}
            {draft.enabled.questions && draft.question.trim() ? (
              <div>
                <strong>{draft.question}</strong>
                {questionAnswers.map((answer) => (
                  <p key={answer.id} className="sp-muted">
                    {answer.name}
                  </p>
                ))}
              </div>
            ) : null}
            {draft.enabled.photo && draft.photoUpload ? <p>Customer photo requested</p> : null}
            <div className="sp-total">
              <span>Total</span>
              <span>{previewPrice}</span>
            </div>
            {step === 2 ? (
              <button type="button" className="sp-primary" onClick={() => go(3)}>
                Review selection
              </button>
            ) : null}
          </div>
          <p className="sp-muted">Changes update this preview as you type. Nothing here is saved to a server.</p>
        </aside>
      </div>
    </div>
  );
}
