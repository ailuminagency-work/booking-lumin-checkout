import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { KitAvatar } from "./kit";

afterEach(cleanup);

describe("KitAvatar", () => {
  const text = (name: string) => render(<KitAvatar name={name} />).container.querySelector(".kit-avatar")!.textContent;

  it("keeps an emoji whole when a name starts with one", () => {
    expect(text("😀 Smith")).toBe("😀S");
    expect(text("Avery 🦊")).toBe("A🦊");
  });

  it("still shows the first letters of the first two words", () => {
    expect(text("ada lovelace byron")).toBe("AL");
    expect(text("Prince")).toBe("P");
  });
});
