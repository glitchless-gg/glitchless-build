import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { T, useGT } from "gt-react";
import { CheckIcon, HistoryIcon, PlayIcon, SquareSplitHorizontalIcon } from "lucide-react";
import { Fragment, useState, type ReactElement, type ReactNode } from "react";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuItemLabel,
  MenuPopup,
  MenuSearchInput,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";

export type VersionChoice = {
  id: string;
  name: string;
  detail?: string | undefined;
  current?: boolean;
  saved?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  play: () => void;
};

export function GameVersionMenu({
  choices,
  trigger,
  leave,
  compare,
  notes,
  onOpen,
}: {
  choices: readonly VersionChoice[];
  trigger: ReactElement;
  leave?: (play: () => void) => void;
  compare?: (() => void) | undefined;
  notes?: ReactNode;
  onOpen?: (() => void) | undefined;
}) {
  const gt = useGT();
  const [filter, setFilter] = useState("");
  const searchable = choices.length > 6;
  const query = searchable ? filter.trim().toLocaleLowerCase() : "";
  const visible = query
    ? choices.filter((item) =>
        [item.name, item.detail].join(" ").toLocaleLowerCase().includes(query),
      )
    : choices;
  const Items = searchable ? MenuPrimitive.List : Fragment;
  const group = (saved: boolean) => {
    const items = visible.filter((item) => !!item.saved === saved);
    if (!items.length) return null;
    return (
      <MenuGroup>
        <MenuGroupLabel>{saved ? gt`Saved builds` : gt`Game versions`}</MenuGroupLabel>
        {items.map((item) => (
          <MenuItem
            key={item.id}
            disabled={item.disabled}
            label={item.name}
            title={item.name}
            aria-current={item.current || undefined}
            onClick={() => {
              if (item.current) return;
              if (leave) leave(item.play);
              else item.play();
            }}
          >
            {item.current ? (
              <CheckIcon aria-hidden className="text-primary" />
            ) : (
              (item.icon ?? (saved ? <HistoryIcon aria-hidden /> : <PlayIcon aria-hidden />))
            )}
            <MenuItemLabel>
              <span className="block whitespace-normal wrap-anywhere first-letter:uppercase">
                {item.name}
              </span>
            </MenuItemLabel>
            {item.detail && <MenuItemDetail>{item.detail}</MenuItemDetail>}
          </MenuItem>
        ))}
      </MenuGroup>
    );
  };
  const menu = (
    <Menu
      onOpenChange={(open) => {
        if (open) onOpen?.();
        else setFilter("");
      }}
    >
      <MenuTrigger render={trigger} />
      <MenuPopup align={leave ? "start" : "end"} className="w-72">
        {searchable && (
          <MenuSearchInput
            autoFocus
            render={<MenuPrimitive.Input />}
            value={filter}
            onChange={(event) => setFilter(event.currentTarget.value)}
            placeholder={gt`Find a version`}
            aria-label={gt`Find a version`}
          />
        )}
        <Items>
          <div className="max-h-[min(20rem,50dvh)] overflow-y-auto overscroll-contain">
            {group(false)}
            {group(true)}
            {searchable && !visible.length && (
              <MenuItem disabled>
                <T>No matching versions</T>
              </MenuItem>
            )}
          </div>
          {notes}
          {!!choices.length && compare && <MenuSeparator />}
          {compare && (
            <MenuItem onClick={() => (leave ? leave(compare) : compare())}>
              <SquareSplitHorizontalIcon aria-hidden />
              <T>Compare versions</T>
            </MenuItem>
          )}
        </Items>
      </MenuPopup>
    </Menu>
  );
  return searchable ? (
    <MenuPrimitive.FilterProvider filter={null}>{menu}</MenuPrimitive.FilterProvider>
  ) : (
    menu
  );
}
