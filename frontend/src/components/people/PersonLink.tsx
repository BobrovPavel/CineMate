import { AppLink } from "@/components/ui/AppLink";

import { localePath } from "@/lib/langPath";
import type { Lang } from "@/lib/locale";
import { initials } from "@/lib/movieView";
import { personPath } from "@/lib/publicPerson";
import { tmdbImage } from "@/lib/tmdbImage";

/** `name` is the English one (the address is built from it). */
export type PersonRef = { id: number; name: string; profile_path?: string | null };

/** The address of a person page in a language version (the final one: no redirect on the way). */
export function personHref(person: PersonRef, lang: Lang): string {
  return localePath(lang, personPath(person.id, person.name));
}

/** A name that leads to the person page: a plain anchor, no prefetching (see `AppLink`). */
export function PersonLink({
  person,
  lang,
  className = "text-ink underline",
  children,
}: {
  person: PersonRef;
  lang: Lang;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <AppLink href={personHref(person, lang)} className={className}>
      {children ?? person.name}
    </AppLink>
  );
}

/** Names separated by commas, each one a link. */
export function PersonLinks({ people, lang }: { people: PersonRef[]; lang: Lang }) {
  return (
    <>
      {people.map((p, i) => (
        <span key={p.id}>
          {i > 0 && ", "}
          <PersonLink person={p} lang={lang} />
        </span>
      ))}
    </>
  );
}

/** Round photo through our own domain; initials when the person has none. */
export function PersonAvatar({ person }: { person: PersonRef }) {
  return (
    <div className="mx-auto size-16 overflow-hidden rounded-full bg-surface-3">
      {person.profile_path ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={tmdbImage(person.profile_path, "w185")}
          alt=""
          width={64}
          height={64}
          loading="lazy"
          decoding="async"
          className="size-full object-cover"
        />
      ) : (
        <span
          aria-hidden="true"
          className="flex size-full items-center justify-center text-small font-semibold text-ink-2"
        >
          {initials(person.name)}
        </span>
      )}
    </div>
  );
}
