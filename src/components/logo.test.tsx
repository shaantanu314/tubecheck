import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Logo } from "./logo";

afterEach(cleanup);

describe("<Logo />", () => {
  it("full variant has an accessible name and shows the wordmark", () => {
    const { container } = render(<Logo />);
    expect(screen.getByRole("img", { name: "Tube Check" })).toBeInTheDocument();
    expect(container.textContent).toMatch(/TubeCheck/);
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("mark variant has an accessible name and no wordmark text", () => {
    const { container } = render(<Logo variant="mark" />);
    expect(screen.getByRole("img", { name: "Tube Check" })).toBeInTheDocument();
    expect(container.textContent).toBe("");
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("gives each instance a unique gradient id", () => {
    const { container } = render(<><Logo /><Logo variant="mark" /></>);
    const ids = [...container.querySelectorAll("linearGradient")].map((g) => g.id);
    expect(new Set(ids).size).toBe(2);
  });
});
