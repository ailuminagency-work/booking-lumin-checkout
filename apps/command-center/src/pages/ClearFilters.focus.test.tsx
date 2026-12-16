import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import Audit from "./Audit";
import Bookings from "./Bookings";
import Businesses from "./Businesses";
import Economics from "./Economics";
import Health from "./Health";
import Integrations from "./Integrations";
import Subscriptions from "./Subscriptions";
import Usage from "./Usage";
import { PLATFORM_DATASET } from "../data/platformData";

/**
 * "Clear filters" and "Show all businesses" remove themselves once used. Focus
 * must land on the filter bar's first control, never on the page body.
 */

const business = PLATFORM_DATASET.tenants[0]!;

type Case = [string, ReactElement, string, () => void, string, string];

const CASES: Case[] = [
  ["Businesses", <Businesses />, "/businesses", () => fireEvent.click(screen.getByRole("button", { name: "Inactive" })), "Clear filters", "Search businesses"],
  ["Bookings", <Bookings />, "/bookings", () => fireEvent.change(screen.getByLabelText("Period"), { target: { value: "2026-05" } }), "Clear filters", "Period"],
  ["Economics", <Economics />, "/economics", () => fireEvent.change(screen.getByLabelText("Period"), { target: { value: "2026-05" } }), "Clear filters", "Period"],
  ["Subscriptions", <Subscriptions />, "/subscriptions", () => fireEvent.change(screen.getByLabelText("State"), { target: { value: "active" } }), "Clear filters", "Search businesses"],
  ["Subscriptions scope", <Subscriptions />, `/subscriptions?business=${business.id}`, () => {}, "Show all businesses", "Search businesses"],
  ["Usage", <Usage />, "/usage", () => fireEvent.change(screen.getByLabelText("Search businesses"), { target: { value: "a" } }), "Clear filters", "Search businesses"],
  ["Usage scope", <Usage />, `/usage?business=${business.id}`, () => {}, "Show all businesses", "Search businesses"],
  ["Integrations", <Integrations />, "/integrations", () => fireEvent.change(screen.getByLabelText("State"), { target: { value: "down" } }), "Clear filters", "Provider"],
  ["Audit", <Audit />, "/audit", () => fireEvent.change(screen.getByLabelText("Event"), { target: { value: "booking_failed" } }), "Clear filters", "Event"],
  ["System health", <Health />, "/health", () => fireEvent.change(screen.getByLabelText("State"), { target: { value: "ok" } }), "Clear filter", "State"],
];

describe("clear actions keep keyboard focus in the filter bar", () => {
  it.each(CASES)("%s", (_name, element, entry, applyFilter, buttonName, firstControl) => {
    render(<MemoryRouter initialEntries={[entry]}>{element}</MemoryRouter>);
    applyFilter();
    const button = screen.getByRole("button", { name: buttonName });
    button.focus();
    fireEvent.click(button);
    expect(screen.queryByRole("button", { name: buttonName })).not.toBeInTheDocument();
    expect(screen.getByLabelText(firstControl)).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
  });
});
