import type { WrappedGameSummary, WrappedReport } from "@t3tools/shared/wrappedReport";
import { part, plural, T, useGT, useLocale, Var } from "gt-react";
import type { CSSProperties, ReactNode } from "react";

import { useMediaQuery } from "~/hooks/useMediaQuery";

import { CrewSprite } from "../games/CrewScene";
import { useCrewTheme } from "../games/crewThemes";
import * as format from "./format";
import { Cartridge } from "./GameArt";
import {
  FAMILY_COLOR,
  useEngineLabels,
  useFamilyName,
  useGameName,
  useGenreLabels,
  useMakerTitles,
  useRoleLabels,
} from "./labels";
import { PixelScore } from "./pixelDigits";

const SLIDES = {
  shelf: { bg: "#152746", ink: "#f6f8fc", accent: "#ffbd80", seconds: 7 },
  kinds: { bg: "#ffb87a", ink: "#2a1238", accent: "#7a1f4b", seconds: 7 },
  engines: { bg: "#34276b", ink: "#f4efff", accent: "#ffdc88", seconds: 6.5 },
  topGame: { bg: "#ff7a63", ink: "#240a1c", accent: "#6b0f2a", seconds: 8 },
  playtests: { bg: "#070b14", ink: "#e2eeff", accent: "#2ee6a6", seconds: 7 },
  feedback: { bg: "#dbe9ff", ink: "#14213d", accent: "#2f56e0", seconds: 7 },
  crew: { bg: "#141d37", ink: "#f6f8fc", accent: "#2ee6a6", seconds: 8 },
  busiest: { bg: "#5a2a72", ink: "#fff0e6", accent: "#ffd27d", seconds: 7 },
  model: { bg: "#2ee6a6", ink: "#07231c", accent: "#0b1427", seconds: 6.5 },
  days: { bg: "#0d3b34", ink: "#ecfff7", accent: "#5ff0bd", seconds: 7.5 },
  hours: { bg: "#23205c", ink: "#fff4e4", accent: "#ffd27d", seconds: 7 },
  session: { bg: "#f7efdd", ink: "#2b1a10", accent: "#b8371f", seconds: 7 },
  title: { bg: "#0b1427", ink: "#f6f8fc", accent: "#2ee6a6", seconds: 8 },
  finale: { bg: "#1b2a55", ink: "#f6f8fc", accent: "#2ee6a6", seconds: 0 },
} as const;

export type SlideId = keyof typeof SLIDES;

/** The slides a report has something for, in order. */
export function slidesOf(report: WrappedReport): ReadonlyArray<SlideId> {
  const games = report.games?.count ?? 0;
  const shown: Record<SlideId, boolean> = {
    // With one game, its own slide already says its kind and engine.
    shelf: games > 1,
    kinds: games > 1 && report.genres?.some(({ genre }) => genre !== "other") === true,
    engines: games > 1 && report.engines !== undefined,
    topGame: report.topGame !== undefined,
    playtests: report.playtests !== undefined,
    feedback: report.feedback !== undefined,
    crew: report.crew !== undefined,
    busiest: report.busiest !== undefined,
    model: report.mainModel !== undefined,
    days: report.activeDays > 0,
    hours: report.hours !== undefined,
    session: report.longestSession !== undefined,
    title: report.title !== undefined,
    finale: true,
  };
  return (Object.keys(SLIDES) as SlideId[]).filter((id) => shown[id]);
}

export const slideSeconds = (id: SlideId) => SLIDES[id].seconds;

export function slideStyle(id: SlideId): CSSProperties {
  const { bg, ink, accent } = SLIDES[id];
  return { "--wr-bg": bg, "--wr-ink": ink, "--wr-accent": accent } as CSSProperties;
}

const delay = (ms: number) => ({ "--wr-delay": `${ms}ms` }) as CSSProperties;

function Slide({
  id,
  layout,
  line,
  note,
  children,
}: {
  readonly id: SlideId;
  /** Words beside the art, over it, or in the middle with it. */
  readonly layout: "split" | "stack" | "center";
  readonly line: ReactNode;
  readonly note?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div data-wr="slide" data-layout={layout} data-slide={id}>
      <div data-wr="words">
        <h2 data-wr="line">{line}</h2>
        {note ? (
          <div data-wr="note" style={delay(420)}>
            {note}
          </div>
        ) : null}
      </div>
      <div data-wr="art">{children}</div>
    </div>
  );
}

function useSince() {
  const gt = useGT();
  const locale = useLocale();
  return (day: string | undefined) =>
    day === undefined ? null : <p>{gt`Counted since ${{ month: format.month(day, locale) }}.`}</p>;
}

function Bot({ seat, pose }: { readonly seat: number; readonly pose: "working" | "done" }) {
  const mascot = useCrewTheme()?.mascot;
  return (
    <span
      data-wr="bot"
      data-mascot={mascot !== undefined}
      style={{ "--wr-seat": seat % 5 } as CSSProperties}
    >
      {mascot ? <CrewSprite mascot={mascot} pose={pose} /> : null}
    </span>
  );
}

function Shelf({
  games,
  most,
}: {
  readonly games: ReadonlyArray<WrappedGameSummary>;
  readonly most: number;
}) {
  const gt = useGT();
  const gameName = useGameName();
  const shown = games.length > most ? games.slice(0, most - 1) : games;
  const more = games.length - shown.length;
  return (
    <ul data-wr="shelf" data-count={shown.length + Math.min(more, 1)}>
      {shown.map((game, index) => (
        <li key={game.key} style={delay(160 + index * 70)}>
          <Cartridge game={game} />
          <span data-wr="name">{gameName(game)}</span>
        </li>
      ))}
      {more > 0 ? (
        <li style={delay(160 + shown.length * 70)}>
          <span data-wr="cartridge" data-more="">
            +{more}
          </span>
          <span data-wr="name">{gt({ context: "more games on the shelf" })`more`}</span>
        </li>
      ) : null}
    </ul>
  );
}

export function ShelfSlide({ report }: { readonly report: WrappedReport }) {
  const gt = useGT();
  const locale = useLocale();
  const isPhone = useMediaQuery("max-sm");
  const games = report.games!;
  return (
    <Slide
      id="shelf"
      layout="stack"
      line={gt`${plural(
        { count: games.count },
        {
          one: part`You worked on ${{ formatted: format.count(games.count, locale) }} game.`,
          other: part`You worked on ${{ formatted: format.count(games.count, locale) }} games.`,
        },
      )}`}
      note={
        report.since === undefined ? null : (
          <p>
            {gt`Your first day in Build was in ${{ month: format.month(report.since, locale) }}.`}
          </p>
        )
      }
    >
      <Shelf games={games.list} most={isPhone ? 6 : 8} />
    </Slide>
  );
}

/** Says how many games an answer comes from, when some have none. */
function useFromGames(report: WrappedReport) {
  const gt = useGT();
  const total = report.games?.count ?? 0;
  return (known: number) =>
    known === total ? null : (
      <p>
        {gt`${plural(
          { count: known },
          {
            one: part`Known for ${{ count: known }} of your ${{ total }} games.`,
            other: part`Known for ${{ count: known }} of your ${{ total }} games.`,
          },
        )}`}
      </p>
    );
}

const STICKERS = ["#7a1f4b", "#23205c", "#0a7256", "#b8371f", "#1f5575", "#5a2a72"] as const;

export function KindsSlide({ report }: { readonly report: WrappedReport }) {
  const gt = useGT();
  const labels = useGenreLabels();
  const fromGames = useFromGames(report);
  const genres = report.genres!;
  const [first, second] = genres;
  const known = genres.reduce((total, { games }) => total + games, 0);
  const hasFavorite = first!.genre !== "other" && first!.games > (second?.games ?? 0);
  return (
    <Slide
      id="kinds"
      layout="stack"
      line={
        hasFavorite ? (
          <T>This is what you make most.</T>
        ) : (
          <T>You don’t stick to one kind of game.</T>
        )
      }
      note={fromGames(known)}
    >
      <ul data-wr="stickers" data-favorite={hasFavorite}>
        {genres.map(({ genre, games }, index) => (
          <li
            key={genre}
            style={{ ...delay(160 + index * 60), background: STICKERS[index % STICKERS.length] }}
          >
            {labels[genre]}
            {genres.length > 1 && known > genres.length ? (
              <span
                aria-label={gt`${plural({ count: games }, { one: part`${{ count: games }} game`, other: part`${{ count: games }} games` })}`}
              >
                ×{games}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </Slide>
  );
}

const BLOCKS = ["#2ee6a6", "#ffb87a", "#ff82b4", "#6ea0ff", "#ffdc88", "#b9a5ff"] as const;

export function EnginesSlide({ report }: { readonly report: WrappedReport }) {
  const gt = useGT();
  const labels = useEngineLabels();
  const fromGames = useFromGames(report);
  const engines = report.engines!;
  const known = engines.reduce((total, { games }) => total + games, 0);
  const most = Math.max(...engines.map(({ games }) => games));
  return (
    <Slide
      id="engines"
      layout="split"
      line={
        engines.length === 1 ? (
          <T>One engine did it all.</T>
        ) : (
          gt`${plural(
            { count: engines.length },
            {
              one: part`${{ count: engines.length }} way to build a game.`,
              other: part`${{ count: engines.length }} ways to build a game.`,
            },
          )}`
        )
      }
      note={fromGames(known)}
    >
      <ul data-wr="towers">
        {engines.map(({ engine, games }, index) => (
          <li key={engine} style={delay(160 + index * 90)}>
            <strong>{games}</strong>
            <span
              data-wr="tower"
              style={
                {
                  "--wr-block": BLOCKS[index % BLOCKS.length],
                  "--wr-games": games,
                  "--wr-most": Math.max(3, most),
                } as CSSProperties
              }
            />
            <span data-wr="name">{labels[engine]}</span>
          </li>
        ))}
      </ul>
    </Slide>
  );
}

export function TopGameSlide({ report }: { readonly report: WrappedReport }) {
  const gt = useGT();
  const locale = useLocale();
  const gameName = useGameName();
  const genres = useGenreLabels();
  const engines = useEngineLabels();
  const since = useSince();
  const game = report.topGame!;
  const facts = [
    {
      value: game.activeDays,
      unit: gt`${plural({ count: game.activeDays }, { one: "day", other: "days" })}`,
    },
    {
      value: game.versions,
      unit: gt`${plural({ count: game.versions }, { one: "version", other: "versions" })}`,
    },
    {
      value: game.quests,
      unit: gt`${plural({ count: game.quests }, { one: "quest done", other: "quests done" })}`,
    },
  ].filter(({ value }) => value > 0);
  return (
    <Slide
      id="topGame"
      layout="split"
      line={
        <>
          <span data-wr="small">
            {report.games?.count === 1 ? (
              <T>Your year had one game in it.</T>
            ) : (
              <T>You kept coming back to this one.</T>
            )}
          </span>
          <span data-wr="clamp" data-long={gameName(game).length > 24}>
            {gameName(game)}
          </span>
        </>
      }
      note={
        <>
          {game.genre || game.engine ? (
            <p>
              {[
                game.genre && game.genre !== "other" ? genres[game.genre] : null,
                game.engine && game.engine !== "other" ? engines[game.engine] : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          ) : null}
          <dl data-wr="facts">
            {facts.map(({ value, unit }) => (
              <div key={unit}>
                <dd>{format.count(value, locale)}</dd>
                <dt>{unit}</dt>
              </div>
            ))}
          </dl>
          {game.quests > 0 ? since(report.quests?.since) : null}
        </>
      }
    >
      <span data-wr="hero">
        <Cartridge game={game} />
      </span>
    </Slide>
  );
}

export function PlaytestsSlide({ report }: { readonly report: WrappedReport }) {
  const gt = useGT();
  const locale = useLocale();
  const gameName = useGameName();
  const since = useSince();
  const { plays, minutes, mostPlayed, since: from } = report.playtests!;
  return (
    <Slide
      id="playtests"
      layout="center"
      line={<T>You played what you made.</T>}
      note={
        <>
          {mostPlayed && (report.games?.count ?? 0) > 1 ? (
            <p>
              {gt`${{ game: gameName(mostPlayed) }} got ${{ plays: format.count(mostPlayed.plays, locale) }} of them.`}
            </p>
          ) : null}
          {minutes === undefined ? null : (
            <p>
              {gt`At least ${{ time: format.roughDuration(minutes, locale) }} of play, from the playtests that keep time.`}
            </p>
          )}
          {since(from)}
        </>
      }
    >
      <PixelScore value={plays} label={format.count(plays, locale)} />
      <span data-wr="unit">
        {gt`${plural({ count: plays }, { one: "playtest", other: "playtests" })}`}
      </span>
    </Slide>
  );
}

export function FeedbackSlide({ report }: { readonly report: WrappedReport }) {
  const gt = useGT();
  const locale = useLocale();
  const since = useSince();
  const { notes, voice = 0, typed = 0, inputSince } = report.feedback!;
  const ways = [
    { id: "voice", value: voice, label: gt({ context: "feedback notes" })`said out loud` },
    { id: "typed", value: typed, label: gt({ context: "feedback notes" })`typed` },
    {
      id: "more",
      value: voice + typed === 0 ? 0 : notes - voice - typed,
      label: gt({ context: "feedback notes besides the spoken and typed ones" })`more`,
    },
  ].filter(({ value }) => value > 0);
  return (
    <Slide
      id="feedback"
      layout="split"
      line={gt`${plural(
        { count: notes },
        {
          one: part`You gave ${{ formatted: format.count(notes, locale) }} note.`,
          other: part`You gave ${{ formatted: format.count(notes, locale) }} notes.`,
        },
      )}`}
      note={
        <>
          <p>
            <T>Feedback you sent to your crew while playing.</T>
          </p>
          {ways.length > 0 ? since(inputSince) : null}
        </>
      }
    >
      <ul data-wr="bubbles">
        {ways.length === 0 ? (
          <li style={delay(180)} data-way="typed">
            <strong>{format.count(notes, locale)}</strong>
          </li>
        ) : (
          ways.map(({ id, value, label }, index) => (
            <li key={id} data-way={id} style={delay(180 + index * 160)}>
              <strong>{format.count(value, locale)}</strong>
              <span>{label}</span>
            </li>
          ))
        )}
      </ul>
    </Slide>
  );
}

export function CrewSlide({ report }: { readonly report: WrappedReport }) {
  const gt = useGT();
  const locale = useLocale();
  const roles = useRoleLabels();
  const familyName = useFamilyName();
  const crew = report.crew!;
  return (
    <Slide
      id="crew"
      layout="stack"
      line={gt`${plural(
        { count: crew.tasks },
        {
          one: part`Your crew finished ${{ formatted: format.count(crew.tasks, locale) }} task.`,
          other: part`Your crew finished ${{ formatted: format.count(crew.tasks, locale) }} tasks.`,
        },
      )}`}
      note={
        <ul data-wr="families">
          {crew.families.slice(0, 4).map(({ family, tasks }) => (
            <li key={family}>
              <i style={{ background: FAMILY_COLOR[family] }} />
              {familyName(family)} <b>{format.count(tasks, locale)}</b>
            </li>
          ))}
        </ul>
      }
    >
      <ul data-wr="room" data-of="crew">
        {crew.roles.map(({ role, tasks }, index) => (
          <li key={role} style={delay(200 + index * 90)}>
            <Bot seat={index} pose="done" />
            <strong>{format.count(tasks, locale)}</strong>
            <span data-wr="name">{roles[role]}</span>
          </li>
        ))}
      </ul>
    </Slide>
  );
}

const MOST_BOTS = 20;

export function BusiestSlide({ report }: { readonly report: WrappedReport }) {
  const gt = useGT();
  const locale = useLocale();
  const { agents, at } = report.busiest!;
  const shown = Math.min(agents, MOST_BOTS);
  return (
    <Slide
      id="busiest"
      layout="stack"
      line={gt`${plural(
        { count: agents },
        {
          one: part`${{ count: agents }} agent at once.`,
          other: part`${{ count: agents }} agents at once.`,
        },
      )}`}
      note={
        <p>
          {gt`Your busiest moment on one computer: ${{ date: format.longDate(at, locale) }}, ${{ time: format.timeOfDay(at, locale) }}.`}
        </p>
      }
    >
      <div
        data-wr="room"
        data-of="crowd"
        style={
          {
            "--wr-wide": Math.ceil(Math.sqrt(shown * 1.5)),
            "--wr-tall": Math.ceil(Math.sqrt(shown * 0.7)),
            "--wr-rows": Math.ceil(shown / Math.ceil(Math.sqrt(shown * 1.5))),
          } as CSSProperties
        }
      >
        {Array.from({ length: shown }, (_, index) => (
          <Bot key={index} seat={index} pose="working" />
        ))}
      </div>
    </Slide>
  );
}

export function ModelSlide({ report }: { readonly report: WrappedReport }) {
  const gt = useGT();
  const locale = useLocale();
  const { model, days, ranking } = report.mainModel!;
  const top = ranking.slice(0, 3);
  return (
    <Slide
      id="model"
      layout="split"
      line={
        <>
          <span data-wr="small">
            <T>Your go-to model</T>
          </span>
          <span data-wr="clamp">{model.name}</span>
        </>
      }
      note={
        <p>
          {gt`${plural(
            { count: days },
            {
              one: part`It was your most used model on ${{ formatted: format.count(days, locale) }} day.`,
              other: part`It was your most used model on ${{ formatted: format.count(days, locale) }} days.`,
            },
          )}`}
        </p>
      }
    >
      <ol data-wr="podium">
        {top.map((entry, index) => (
          <li key={entry.model.name} style={delay(200 + index * 120)}>
            <Bot seat={index} pose={index === 0 ? "done" : "working"} />
            <span data-wr="step" style={{ "--wr-share": entry.days / days } as CSSProperties}>
              <strong>{index + 1}</strong>
            </span>
            <span data-wr="name">{entry.model.name}</span>
          </li>
        ))}
      </ol>
    </Slide>
  );
}

const DAY_MS = 86_400_000;

/** Half a year as weeks of seven squares. */
function HalfYear({
  year,
  half,
  prompts,
  shade,
}: {
  readonly year: number;
  readonly half: 0 | 1;
  readonly prompts: ReadonlyMap<number, number>;
  readonly shade: (prompts: number) => number;
}) {
  const locale = useLocale();
  const first = Date.UTC(year, half * 6, 1);
  const days = Math.round((Date.UTC(year, half * 6 + 6, 1) - first) / DAY_MS);
  // Day 0 of the epoch was a Thursday, and a week here starts on Monday.
  const lead = (first / DAY_MS + 3) % 7;
  const place = (day: number) => ({ x: Math.floor((lead + day) / 7), y: (lead + day) % 7 });
  return (
    <svg viewBox="0 0 27 9" aria-hidden="true">
      {Array.from({ length: days }, (_, day) => {
        const count = prompts.get(first + day * DAY_MS) ?? 0;
        return (
          <rect
            key={day}
            {...place(day)}
            width="0.86"
            height="0.86"
            fillOpacity={count === 0 ? 0.13 : shade(count)}
          />
        );
      })}
      {Array.from({ length: 6 }, (_, index) => {
        const at = Date.UTC(year, half * 6 + index, 1);
        return (
          <text key={at} x={place((at - first) / DAY_MS + 6).x} y="8.6" fontSize="1.05">
            {format.month(new Date(at).toISOString().slice(0, 10), locale, "short")}
          </text>
        );
      })}
    </svg>
  );
}

export function DaysSlide({ report }: { readonly report: WrappedReport }) {
  const gt = useGT();
  const locale = useLocale();
  const since = useSince();
  const { activeDays, daily, prompts, year } = report;
  const byDay = new Map(daily.map((day) => [Date.parse(day.day), day.prompts]));
  const sorted = daily.map((day) => day.prompts).sort((a, b) => a - b);
  const shade = (count: number) =>
    0.4 + 0.6 * ((sorted.findLastIndex((value) => value <= count) + 1) / sorted.length);
  return (
    <Slide
      id="days"
      layout="stack"
      line={gt`${plural(
        { count: activeDays },
        {
          one: part`You made games on ${{ formatted: format.count(activeDays, locale) }} day.`,
          other: part`You made games on ${{ formatted: format.count(activeDays, locale) }} days.`,
        },
      )}`}
      note={
        <>
          <p>
            {gt`${plural(
              { count: prompts },
              {
                one: part`You sent ${{ formatted: format.count(prompts, locale) }} message along the way.`,
                other: part`You sent ${{ formatted: format.count(prompts, locale) }} messages along the way.`,
              },
            )}`}
          </p>
          {since(report.since)}
        </>
      }
    >
      <div data-wr="calendar">
        <HalfYear year={year} half={0} prompts={byDay} shade={shade} />
        <HalfYear year={year} half={1} prompts={byDay} shade={shade} />
      </div>
    </Slide>
  );
}

export function HoursSlide({ report }: { readonly report: WrappedReport }) {
  const gt = useGT();
  const locale = useLocale();
  const { busiest, prompts } = report.hours!;
  const most = Math.max(...prompts);
  return (
    <Slide
      id="hours"
      layout="stack"
      line={gt`Your favorite hour starts at ${{ time: format.hourOfDay(busiest, locale) }}.`}
      note={
        <p>
          <T>Every tower is an hour of the day. The taller it is, the more you sent.</T>
        </p>
      }
    >
      <div data-wr="skyline" aria-hidden="true">
        {Array.from(prompts, (count, hour) => (
          <span
            key={hour}
            data-busiest={hour === busiest}
            style={{ height: `${4 + (count / most) * 96}%` }}
          >
            {hour % 6 === 0 ? <i>{format.hourOfDay(hour, locale)}</i> : null}
          </span>
        ))}
      </div>
    </Slide>
  );
}

export function SessionSlide({ report }: { readonly report: WrappedReport }) {
  const gt = useGT();
  const locale = useLocale();
  const gameName = useGameName();
  const { game, startedAt, minutes, prompts } = report.longestSession!;
  const clock = `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
  return (
    <Slide
      id="session"
      layout="center"
      line={<T>Your longest session.</T>}
      note={
        <>
          <p>
            {gt`${{ game: gameName(game) }} on ${{ date: format.longDate(startedAt, locale) }}, from ${{ from: format.timeOfDay(startedAt, locale) }} to ${{ until: format.timeOfDay(startedAt + minutes * 60_000, locale) }}.`}
          </p>
          <p>
            {gt`${plural(
              { count: prompts },
              {
                one: part`${{ formatted: format.count(prompts, locale) }} message, never an hour apart.`,
                other: part`${{ formatted: format.count(prompts, locale) }} messages, never an hour apart.`,
              },
            )}`}
          </p>
        </>
      }
    >
      <PixelScore value={clock} least={5} label={format.duration(minutes, locale)} />
      <span data-wr="unit">{format.duration(minutes, locale)}</span>
    </Slide>
  );
}

export function TitleSlide({ report }: { readonly report: WrappedReport }) {
  const { name, reason } = useMakerTitles()[report.title!];
  return (
    <Slide
      id="title"
      layout="split"
      line={
        <>
          <span data-wr="small">
            <T>This year you were</T>
          </span>
          <span data-wr="clamp">{name}</span>
        </>
      }
      note={<p>{reason}</p>}
    >
      <span data-wr="medal">
        <img src="/glitchless/glitchy.webp" alt="" draggable={false} />
      </span>
    </Slide>
  );
}

/** What there is to show before a year has enough for a story. */
export function ShortStory({ report }: { readonly report: WrappedReport }) {
  const gt = useGT();
  const locale = useLocale();
  const { activeDays, games, playtests, prompts } = report;
  const facts = [
    games && {
      value: games.count,
      unit: gt`${plural({ count: games.count }, { one: "game", other: "games" })}`,
    },
    {
      value: activeDays,
      unit: gt`${plural({ count: activeDays }, { one: "day", other: "days" })}`,
    },
    {
      value: prompts,
      unit: gt`${plural({ count: prompts }, { one: "message", other: "messages" })}`,
    },
    playtests && {
      value: playtests.plays,
      unit: gt`${plural({ count: playtests.plays }, { one: "playtest", other: "playtests" })}`,
    },
  ].filter((fact) => fact !== undefined && fact.value > 0);
  return (
    <div data-wr="so-far">
      {games ? <Shelf games={games.list} most={4} /> : null}
      {facts.length > 0 ? (
        <dl data-wr="facts">
          {facts.map((fact) => (
            <div key={fact!.unit}>
              <dd>{format.count(fact!.value, locale)}</dd>
              <dt>{fact!.unit}</dt>
            </div>
          ))}
        </dl>
      ) : null}
      {report.since === undefined ? null : (
        <p>
          <T>
            Since <Var>{format.longDate(Date.parse(`${report.since}T12:00`), locale)}</Var>.
          </T>
        </p>
      )}
    </div>
  );
}
