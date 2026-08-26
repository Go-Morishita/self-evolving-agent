import type { ComponentType } from "react";
import Clock from "./Clock";
import Notepad from "./Notepad";
import SplitBill from "./SplitBill";
import Welcome from "./Welcome";

export const panels: Record<string, ComponentType> = {
  welcome: Welcome,
  notepad: Notepad,
  clock: Clock,
  splitBill: SplitBill,
};
