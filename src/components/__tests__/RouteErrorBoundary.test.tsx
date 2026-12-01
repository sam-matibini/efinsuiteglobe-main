import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { RouteErrorBoundary } from "@/components/RouteErrorBoundary";

const Boom = ({ error }: { error: Error }) => {
  throw error;
};

describe("RouteErrorBoundary", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.spyOn(console, "error").mockImplementation(() => {});
    Object.defineProperty(window, "location", { value: { ...window.location, reload: vi.fn() }, writable: true });
  });

  it("shows a reload panel instead of a blank screen when a page crashes", () => {
    render(<RouteErrorBoundary resetKey="/a"><Boom error={new Error("bad data")} /></RouteErrorBoundary>);
    expect(screen.getByText("This page couldn't be displayed")).toBeTruthy();
    expect(screen.getByRole("button", { name: /reload page/i })).toBeTruthy();
  });

  it("reloads automatically for a missing chunk after a deployment", () => {
    render(
      <RouteErrorBoundary resetKey="/a">
        <Boom error={new TypeError("Failed to fetch dynamically imported module: /assets/x.js")} />
      </RouteErrorBoundary>,
    );
    expect(window.location.reload).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Loading the latest version…")).toBeTruthy();
  });

  it("clears the error when the user navigates elsewhere", () => {
    const { rerender } = render(<RouteErrorBoundary resetKey="/a"><Boom error={new Error("x")} /></RouteErrorBoundary>);
    rerender(<RouteErrorBoundary resetKey="/b"><p>Other page</p></RouteErrorBoundary>);
    expect(screen.getByText("Other page")).toBeTruthy();
  });
});
