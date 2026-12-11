import type { ReactNode } from "react";

export function CommandBar({ navigation, status, actions }: {
  navigation?: ReactNode;
  status?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="command-bar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">✳</span>
        <div><span className="brand-name">Lumin</span><span className="brand-sub">Command Center</span></div>
      </div>
      {navigation}
      <div className="bar-tools">{status}{actions}</div>
    </header>
  );
}
