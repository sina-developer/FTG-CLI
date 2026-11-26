// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DebouncedInput } from "../src/table-features/shared";
import type { TableRuntime } from "../src/table-features/types";
import { testUi } from "../src/testing";

const runtime = { ui: testUi } as unknown as TableRuntime;

/**
 * A table that takes over a reported value only when told to, the way a value written to the URL
 * comes back a moment after it was reported.
 */
let apply: (value: string) => void = () => undefined;
const reported: string[] = [];
function Harness() {
  const [value, setValue] = useState("");
  apply = setValue;
  return <DebouncedInput runtime={runtime} value={value} onChange={(next) => reported.push(next)} label="Search…" />;
}

const box = () => screen.getByRole("textbox", { name: "Search…" }) as HTMLInputElement;
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
const pause = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const arrive = (value: string) => act(() => apply(value));

beforeEach(() => {
  vi.useFakeTimers();
  reported.length = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the search box", () => {
  it("reports what was typed once typing pauses, not on every key", () => {
    render(<Harness />);
    type("B");
    pause(100);
    type("Bo");
    pause(100);
    type("Bolt");
    expect(reported).toEqual([]);
    pause(300);
    expect(reported).toEqual(["Bolt"]);
  });

  it("is not overwritten by its own value coming back late", () => {
    render(<Harness />);
    type("Bolt");
    pause(300);
    expect(reported).toEqual(["Bolt"]);
    // The user clears the box before the table has taken "Bolt" over.
    type("");
    arrive("Bolt");
    // What is in the box is what the user left there, and the clearing is still reported.
    expect(box().value).toBe("");
    pause(300);
    expect(reported).toEqual(["Bolt", ""]);
    arrive("");
    expect(box().value).toBe("");
  });

  it("keeps what is being typed while earlier values arrive one after another", () => {
    render(<Harness />);
    type("a");
    pause(300);
    type("ab");
    pause(300);
    type("abc");
    arrive("a");
    expect(box().value).toBe("abc");
    arrive("ab");
    expect(box().value).toBe("abc");
    pause(300);
    expect(reported).toEqual(["a", "ab", "abc"]);
  });

  it("still follows a change that comes from somewhere else", () => {
    render(<Harness />);
    type("Bolt");
    pause(300);
    arrive("Bolt");
    // "Clear filters", a link, or the back button.
    arrive("");
    expect(box().value).toBe("");
    arrive("Acme");
    expect(box().value).toBe("Acme");
    // Nothing is reported back for a value the box was given.
    pause(300);
    expect(reported).toEqual(["Bolt"]);
  });
});
