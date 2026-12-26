import { isEditorEntry } from "./editor-entry";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";
import "./customer-blueprints.css";

const container = document.getElementById("root");
if (!container) throw new Error("Missing #root element");

if (import.meta.env.DEV && isEditorEntry(window.location)) {
  document.title = "Booking Lumin Portal";
  void import("../../portal/src/main").catch(() => {
    container.setAttribute("role", "alert");
    container.textContent = "The editor could not open. Reload the preview to try again.";
  });
} else {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
