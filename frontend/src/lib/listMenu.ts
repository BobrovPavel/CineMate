/** Open/close and arrow-key logic shared by the header menus (language, theme). */
export type MenuState = { open: boolean; active: number };

export type MenuAction =
  | { type: "toggle"; current: number }
  | { type: "close" }
  | { type: "key"; key: string; current: number; count: number };

export function initialMenu(): MenuState {
  return { open: false, active: 0 };
}

export function menuReducer(state: MenuState, action: MenuAction): MenuState {
  switch (action.type) {
    case "toggle":
      return state.open ? { ...state, open: false } : { open: true, active: action.current };
    case "close":
      return state.open ? { ...state, open: false } : state;
    case "key": {
      const last = action.count - 1;
      const open = (active: number) => ({ open: true, active });
      switch (action.key) {
        case "ArrowDown":
          return open(state.open ? Math.min(state.active + 1, last) : action.current);
        case "ArrowUp":
          return open(state.open ? Math.max(state.active - 1, 0) : action.current);
        case "Home":
          return state.open ? open(0) : state;
        case "End":
          return state.open ? open(last) : state;
        case "Enter":
        case " ":
          return state.open ? state : open(action.current);
        case "Escape":
        case "Tab":
          return state.open ? { ...state, open: false } : state;
        default:
          return state;
      }
    }
  }
}

/** The index chosen by Enter/Space on the active item, or null if nothing to choose. */
export function chosenIndex(state: MenuState, key: string, current: number): number | null {
  if (!state.open || (key !== "Enter" && key !== " ")) return null;
  return state.active !== current ? state.active : null;
}
