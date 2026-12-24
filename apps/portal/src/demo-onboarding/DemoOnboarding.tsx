import { useState, type FormEvent } from "react";
import { DEMO_SERVICE_CHOICES, saveDemoOnboarding, type DemoOnboardingRecord } from "./choice";
import "../connected/owner-setup.css";

type Step = "account" | "service";

export function DemoOnboarding({ onComplete }: { onComplete: (record: DemoOnboardingRecord) => void }) {
  const [step, setStep] = useState<Step>("account");
  const [ownerName, setOwnerName] = useState("");
  const [email, setEmail] = useState("");
  const [serviceKey, setServiceKey] = useState("");
  const [error, setError] = useState("");

  function submitAccount(event: FormEvent) {
    event.preventDefault();
    const name = ownerName.trim();
    const address = email.trim();
    if (!name || name.length > 200) {
      setError("Enter the business owner name.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      setError("Enter a valid email address.");
      return;
    }
    setError("");
    setOwnerName(name);
    setEmail(address);
    setStep("service");
  }

  function submitService(event: FormEvent) {
    event.preventDefault();
    if (!DEMO_SERVICE_CHOICES.some((choice) => choice.key === serviceKey)) {
      setError("Choose one service type.");
      return;
    }
    const record = { ownerName, email, serviceKey };
    saveDemoOnboarding(record);
    onComplete(record);
  }

  return (
    <div className="booking-studio portal-entry">
      <main className="content" id="main-content">
        <div className="owner-setup">
          <div className="setup-context">
            <div className="portal-signin-brand">
              Booking Lumin<span aria-hidden="true">.</span>
            </div>
            <p>Business setup</p>
            <ol>
              <li aria-current={step === "account" ? "step" : undefined}>
                <span>{step === "service" ? "✓" : "1"}</span>Create account
              </li>
              <li aria-current={step === "service" ? "step" : undefined}>
                <span>2</span>Choose a service
              </li>
            </ol>
          </div>
          <div className="setup-main">
            <p className="setup-progress">
              {step === "account" ? "Step 1 of 2" : "Step 2 of 2"} · Demo
            </p>
            <h1>{step === "account" ? "Create your account" : "Choose a service"}</h1>
            {error ? (
              <div role="alert">
                <p>{error}</p>
              </div>
            ) : null}
            <form noValidate hidden={step !== "account"} onSubmit={submitAccount}>
              <fieldset>
                <p>Create the owner account for this business. The next step records the service this portal will show.</p>
                <div className="setup-grid">
                  <label>
                    Business owner name
                    <input
                      value={ownerName}
                      maxLength={200}
                      autoComplete="name"
                      onChange={(event) => setOwnerName(event.target.value)}
                    />
                  </label>
                  <label>
                    Email
                    <input
                      type="email"
                      value={email}
                      maxLength={200}
                      autoComplete="email"
                      onChange={(event) => setEmail(event.target.value)}
                    />
                  </label>
                </div>
                <div className="setup-actions">
                  <button type="submit" className="btn btn-primary">
                    Continue
                  </button>
                </div>
              </fieldset>
            </form>
            <form noValidate hidden={step !== "service"} onSubmit={submitService}>
              <fieldset>
                <p>Choose the service this business offers. The portal will show only that type.</p>
                <label>
                  Service
                  <select
                    value={serviceKey}
                    onChange={(event) => setServiceKey(event.target.value)}
                  >
                    <option value="">Choose a service</option>
                    {DEMO_SERVICE_CHOICES.map((choice) => (
                      <option key={choice.key} value={choice.key}>
                        {choice.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="setup-actions">
                  <button
                    type="button"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      setError("");
                      setStep("account");
                    }}
                  >
                    Back
                  </button>
                  <button type="submit" className="btn btn-primary">
                    Open portal
                  </button>
                </div>
              </fieldset>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}
