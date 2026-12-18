"use client";

import { Heart, Inbox, Plus } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { ActionStrip, type ReactionState } from "@/components/ui/ActionStrip";
import { Button, type ButtonSize, type ButtonVariant } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { EmptyState, ErrorState } from "@/components/ui/EmptyState";
import { Explanation } from "@/components/ui/Explanation";
import { IconButton } from "@/components/ui/IconButton";
import { Poster } from "@/components/ui/Poster";
import { RatingBadge } from "@/components/ui/RatingBadge";
import { SearchField } from "@/components/ui/SearchField";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Sheet } from "@/components/ui/Sheet";
import { Skeleton } from "@/components/ui/Skeleton";
import { ToastProvider, useToast } from "@/components/ui/Toast";
import { collaborativeParts } from "@/lib/explain";
import { useLocale, useT } from "@/lib/LocaleProvider";
import { ReactionQueue } from "@/lib/reactionQueue";

const VARIANTS: ButtonVariant[] = ["primary", "secondary", "outline", "ghost", "danger"];
const SIZES: ButtonSize[] = ["sm", "md", "lg"];
const POSTER = "/d5NXSklXo0qyIYkgV94XAgMIckC.jpg";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-display text-h2 font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-3">{children}</div>;
}

function Showcase() {
  const t = useT();
  const lang = useLocale();
  const toast = useToast();
  const [segment, setSegment] = useState("liked");
  const [query, setQuery] = useState("");
  const [sheet, setSheet] = useState(false);
  const [reaction, setReaction] = useState<ReactionState>({ liked: true });
  const [sent, setSent] = useState<string[]>([]);

  const queue = useMemo(
    () =>
      new ReactionQueue<string>((item, options) => {
        setSent((list) => [...list, `${item}${options.keepalive ? " (keepalive)" : ""}`]);
      }),
    [],
  );
  useEffect(() => queue.attachPageHide(window), [queue]);

  const parts = collaborativeParts(lang, 12, ["Dune", "Arrival"]);

  const hide = () => {
    queue.enqueue("hide movie 1");
    toast.show({
      message: "Скрыли «Дюна»",
      actionLabel: t("ui.undo"),
      onAction: () => queue.cancel(),
    });
  };

  return (
    <main className="mx-auto flex max-w-300 flex-col gap-10 px-4 py-8 md:px-6 xl:px-8">
      <h1 className="font-display text-h1 font-semibold">UI kit</h1>

      <Section title="Button">
        {VARIANTS.map((variant) => (
          <Row key={variant}>
            {SIZES.map((size) => (
              <Button key={size} variant={variant} size={size}>
                {variant} {size}
              </Button>
            ))}
            <Button variant={variant} icon={Plus}>
              With icon
            </Button>
            <Button variant={variant} loading>
              Loading
            </Button>
            <Button variant={variant} icon={Plus} loading>
              Loading icon
            </Button>
            <Button variant={variant} disabled>
              Disabled
            </Button>
          </Row>
        ))}
      </Section>

      <Section title="IconButton">
        <Row>
          <IconButton label={t("reaction.like")} tooltip={t("reaction.like")} icon={Heart} />
          <IconButton label={t("reaction.like")} icon={Heart} pressed />
          <IconButton label={t("reaction.like")} icon={Heart} variant="ghost" />
          <IconButton label={t("reaction.like")} icon={Heart} iconSize={28} />
          <IconButton label={t("reaction.like")} icon={Heart} disabled />
        </Row>
      </Section>

      <Section title="Chip">
        <Row>
          <Chip>Drama</Chip>
          <Chip selected>Selected</Chip>
          <Chip onClick={() => {}}>Button</Chip>
          <Chip onClick={() => {}} selected>
            Pressed
          </Chip>
        </Row>
      </Section>

      <Section title="SegmentedControl">
        <SegmentedControl
          label="Profile"
          value={segment}
          onChange={setSegment}
          segments={[
            { value: "liked", label: "Нравится" },
            { value: "disliked", label: "Не нравится" },
            { value: "watched", label: "Смотрел" },
            { value: "hidden", label: "Скрытые" },
          ]}
        />
      </Section>

      <Section title="SearchField">
        <SearchField value={query} onValueChange={setQuery} className="max-w-120" />
      </Section>

      <Section title="Poster">
        <Row>
          <div className="w-12">
            <Poster path={POSTER} title="Дюна" width={48} />
          </div>
          <div className="w-24">
            <Poster path={POSTER} title="Дюна" width={96} />
          </div>
          <div className="w-44">
            <Poster path={null} title="Фильм без постера" width={176} />
          </div>
          <div className="w-44">
            <Poster path={null} title="Сериал без постера" width={176} kind="tv" />
          </div>
          <div className="w-44">
            <Poster path={POSTER} title="Дюна" width={176} priority maxWidth={240} />
          </div>
        </Row>
      </Section>

      <Section title="RatingBadge">
        <Row>
          <RatingBadge source="КП" value={7.8} />
          <RatingBadge source="IMDb" value={5.4} />
          <RatingBadge source="TMDB" value={3.2} />
        </Row>
        <Row>
          <RatingBadge variant="tile" source="IMDb" value={8.1} votes={6070726} href="https://www.imdb.com/" />
          <RatingBadge variant="tile" source="Кинопоиск" value={6.3} votes={12345} />
          <RatingBadge variant="tile" source="TMDB" value={4.1} />
        </Row>
      </Section>

      <Section title="Explanation">
        <div className="flex max-w-120 flex-col gap-3">
          <Explanation lead={parts.lead} accent={parts.accent} detail={parts.detail} />
          <Explanation lead={t("explain.taste", { name: "Нолан" })} />
        </div>
      </Section>

      <Section title="ActionStrip">
        <div className="flex max-w-120 flex-col gap-3">
          <ActionStrip
            label="Дюна"
            state={reaction}
            onLike={() => setReaction({ liked: !reaction.liked })}
            onDislike={() => setReaction({ disliked: !reaction.disliked })}
            onWatched={() => setReaction({ ...reaction, watched: !reaction.watched })}
            onHide={hide}
          />
          <ActionStrip state={{}} onLike={() => {}} onDislike={() => {}} onWatched={() => {}} onHide={() => {}} disabled />
          <p className="text-small text-ink-2" aria-live="polite">
            Sent: {sent.length ? sent.join(", ") : "nothing yet (hide, then Undo within 5 s)"}
          </p>
        </div>
      </Section>

      <Section title="Toast">
        <Row>
          <Button onClick={() => toast.show({ message: "Сохранено" })}>Simple</Button>
          <Button
            onClick={() =>
              toast.show({
                message: "Не удалось сохранить",
                actionLabel: t("common.retry"),
              })
            }
          >
            With action
          </Button>
          <Button
            onClick={() =>
              toast.show({
                message: t("feed.toastWant"),
                link: { text: t("feed.toastWantLink"), href: "/profile?list=want" },
                actionLabel: t("ui.undo"),
              })
            }
          >
            With link
          </Button>
        </Row>
      </Section>

      <Section title="Skeleton">
        <div className="flex max-w-120 gap-3">
          <Skeleton className="aspect-[2/3] w-24" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-12 w-full" />
          </div>
        </div>
      </Section>

      <Section title="EmptyState / ErrorState">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-lg border border-line bg-surface">
            <EmptyState
              icon={Inbox}
              title="Пока пусто"
              text={t("profile.empty")}
              action={<Button variant="primary">{t("recommendations.rateMore")}</Button>}
            />
          </div>
          <div className="rounded-lg border border-line bg-surface">
            <ErrorState text={t("recommendations.loadError")} onRetry={() => {}} />
          </div>
        </div>
      </Section>

      <Section title="Sheet">
        <Row>
          <Button onClick={() => setSheet(true)}>Open</Button>
        </Row>
        <Sheet open={sheet} onClose={() => setSheet(false)} title="Sheet">
          <div className="flex flex-col gap-3">
            <p className="text-body text-ink-2">
              Esc, the scrim, the close button and a swipe down on the handle close it.
            </p>
            <SearchField value={query} onValueChange={setQuery} />
            <Button variant="primary" onClick={() => setSheet(false)}>
              OK
            </Button>
          </div>
        </Sheet>
      </Section>
    </main>
  );
}

export function UiShowcase() {
  return (
    <ToastProvider>
      <Showcase />
    </ToastProvider>
  );
}
