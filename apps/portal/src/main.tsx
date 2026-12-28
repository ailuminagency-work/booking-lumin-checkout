import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { base44VisualPreviewPath } from "./base44-staging";
import "./styles.css";
import "./lumin-theme.css";
import "./workspace-layout.css";

const container = document.getElementById("root");
if (!container) throw new Error("Missing #root element");

const visualPreviewPath = base44VisualPreviewPath(
  window.location.origin, window.location.pathname,
  window.location.search, window.location.hash, import.meta.env,
);
if (visualPreviewPath) {
  window.location.replace(visualPreviewPath);
} else {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
