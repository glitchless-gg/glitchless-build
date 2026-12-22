import { arrayMove } from "@dnd-kit/sortable";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { keepOrder } from "../../hooks/useOrderWhileOpen";
import type { StudioGame } from "./gameActivity";

const Layout = Schema.Struct({
  order: Schema.Array(Schema.String),
  hidden: Schema.Array(Schema.String),
});
const empty: typeof Layout.Type = { order: [], hidden: [] };
export const studioLayoutKey = "glitchless-build:studio:layout";

export function useStudioLayout() {
  const [layout, save] = useLocalStorage(studioLayoutKey, empty, Layout);
  const hidden = new Set(layout.hidden);
  return {
    hidden,
    sorted: (games: readonly StudioGame[]) =>
      keepOrder(games, layout.order, (entry) => entry.game.projectKey),
    toggleHidden(key: string) {
      save((current) => ({
        ...current,
        hidden: current.hidden.includes(key)
          ? current.hidden.filter((id) => id !== key)
          : [...current.hidden, key],
      }));
    },
    move(games: readonly StudioGame[], from: number, to: number) {
      save((current) => {
        // Preserve the slots of hidden games and disconnected workspaces.
        const all = [...new Set([...current.order, ...games.map(({ game }) => game.projectKey)])];
        const visible = new Set(
          games
            .filter(({ game }) => !current.hidden.includes(game.projectKey))
            .map(({ game }) => game.projectKey),
        );
        const keys = all.filter((id) => visible.has(id));
        if (from === to || !keys[from] || !keys[to]) return current;
        const ordered = arrayMove(keys, from, to);
        const replacements = new Map(keys.map((id, index) => [id, ordered[index]!]));
        return { ...current, order: all.map((id) => replacements.get(id) ?? id) };
      });
    },
  };
}
