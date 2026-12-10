import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useBackend } from "../../hooks/useBackend";
import type { Announcement, Event } from "../../hooks/useBackend";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/components/ui/use-toast";
import { cn } from "@/lib/utils";
import { useLanguage } from "../../contexts/LanguageContext";
import { BlogPost } from "../BlogPost";
import { RsvpCustomFields, firstMissingRequired, type RsvpResponses } from "../RsvpCustomFields";
import { describeRepeat, isExpired, upcomingOccurrences } from "../../lib/bulletin";

const RSVP_PARTICIPANT_ID_KEY = "cne-event-participant-id";
const RSVP_EVENTS_KEY = "cne-rsvped-event-ids";
const RSVP_NAME_KEY = "cne-rsvp-name";

type FeedItem =
  | {
      kind: "announcement" | "post";
      key: string;
      pinned: boolean;
      urgent: boolean;
      posted: number;
      data: Announcement;
    }
  | {
      kind: "event";
      key: string;
      pinned: boolean;
      urgent: false;
      posted: number;
      /** When this event happens next (ms). */
      next: number;
      dates: Date[];
      data: Event;
    };

/** Order on the board: pinned, then urgent announcements, then events, then everything else. */
function compareFeed(a: FeedItem, b: FeedItem): number {
  const tier = (item: FeedItem) => (item.pinned ? 0 : item.urgent ? 1 : item.kind === "event" ? 2 : 3);
  if (tier(a) !== tier(b)) return tier(a) - tier(b);
  // Inside a group: events first (soonest date first), then newest posts.
  if (a.kind === "event" && b.kind === "event") return a.next - b.next;
  if (a.kind === "event") return -1;
  if (b.kind === "event") return 1;
  return b.posted - a.posted;
}

/** The scrollable ancestor of an element (each pager page has its own). */
function getScrollContainer(element: HTMLElement): HTMLElement | null {
  let container: HTMLElement | null = element.parentElement;
  while (container) {
    const oy = getComputedStyle(container).overflowY;
    if ((oy === "auto" || oy === "scroll") && container.scrollHeight > container.clientHeight) return container;
    container = container.parentElement;
  }
  return null;
}

export function BulletinBoard() {
  const backend = useBackend();
  const { language, t } = useLanguage();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [rsvpDialogOpen, setRsvpDialogOpen] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<Event | null>(null);
  const [rsvpParticipantId, setRsvpParticipantId] = useState<string | null>(null);
  const [rsvpedEventIds, setRsvpedEventIds] = useState<Set<number>>(() => new Set());
  const [rsvpName, setRsvpName] = useState("");
  const [rsvpResponses, setRsvpResponses] = useState<RsvpResponses>({});

  // Only one card is open at a time: opening one closes whichever was open.
  const [openKey, setOpenKey] = useState<string | null>(null);

  // Re-check every minute so expired items drop off and an event's "next date"
  // moves on without the app having to be reopened.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const { data: announcementsData } = useQuery({
    queryKey: ["announcements"],
    queryFn: () => backend.listAnnouncements({ limit: 50 }),
  });

  const { data: eventsData } = useQuery({
    queryKey: ["events"],
    queryFn: () => backend.listEvents({ upcoming: true }),
  });

  useEffect(() => {
    if (typeof window === "undefined") return;

    let storedId = window.localStorage.getItem(RSVP_PARTICIPANT_ID_KEY);
    if (!storedId) {
      storedId = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2);
      window.localStorage.setItem(RSVP_PARTICIPANT_ID_KEY, storedId);
    }
    setRsvpParticipantId(storedId);

    const storedRsvps = window.localStorage.getItem(RSVP_EVENTS_KEY);
    if (storedRsvps) {
      try {
        const parsed = JSON.parse(storedRsvps) as number[];
        setRsvpedEventIds(new Set(parsed));
      } catch (error) {
        console.error("Failed to parse RSVP data", error);
      }
    }

    const storedName = window.localStorage.getItem(RSVP_NAME_KEY);
    if (storedName) {
      setRsvpName(storedName);
    }
  }, []);

  const feed = useMemo(() => {
    const nowDate = new Date(now);
    const items: FeedItem[] = [];

    for (const a of announcementsData?.announcements ?? []) {
      if (isExpired(a.expiresAt, now)) continue;
      items.push({
        kind: a.kind === "post" ? "post" : "announcement",
        key: `${a.kind === "post" ? "post" : "announcement"}-${a.id}`,
        pinned: a.pinned,
        urgent: a.kind !== "post" && a.priority === "urgent",
        posted: new Date(a.createdAt).getTime(),
        data: a,
      });
    }

    for (const e of eventsData?.events ?? []) {
      const dates = upcomingOccurrences(e, nowDate, 12);
      if (dates.length === 0) continue;
      items.push({
        kind: "event",
        key: `event-${e.id}`,
        pinned: e.pinned,
        urgent: false,
        posted: new Date(e.createdAt).getTime(),
        next: dates[0].getTime(),
        dates,
        data: e,
      });
    }

    return items.sort(compareFeed);
  }, [announcementsData, eventsData, now]);

  // Scroll only this page's own scroll container. scrollIntoView() can also
  // scroll the app's horizontal pager while this page is sliding in.
  const scrollToItem = (element: HTMLElement) => {
    const container = getScrollContainer(element);
    if (!container) return;
    const top =
      element.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - 16;
    container.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  };

  // After a card opens, the one that was open shrinks, which can leave the new
  // card off-screen. Bring it to the top only if it isn't comfortably in view.
  const revealItem = (key: string) => {
    window.setTimeout(() => {
      const element = document.getElementById(key);
      if (!element) return;
      const container = getScrollContainer(element);
      if (!container) return;
      const rel = element.getBoundingClientRect().top - container.getBoundingClientRect().top;
      if (rel < 8 || rel > container.clientHeight * 0.6) scrollToItem(element);
    }, 80);
  };

  const handleExpandedChange = (key: string, open: boolean) => {
    if (open) {
      setOpenKey(key);
      revealItem(key);
    } else {
      setOpenKey((current) => (current === key ? null : current));
    }
  };

  // A specific item was asked for (notification, widget, Home card). While that is
  // in flight, ignore the generic "show the next event" request below.
  const focusRequestedRef = useRef(false);

  // Notification/widget links to the events list ask for "the next event"; the feed may not be loaded yet.
  useEffect(() => {
    const handleSetTab: EventListener = (event) => {
      const detail = (event as unknown as CustomEvent<string>).detail;
      if (detail !== "events") return;
      let attempts = 0;
      const go = () => {
        if (focusRequestedRef.current) return;
        const first = document.querySelector<HTMLElement>('[id^="event-"]');
        if (first) {
          setOpenKey(first.id);
          return scrollToItem(first);
        }
        if (attempts++ < 20) window.setTimeout(go, 150);
      };
      window.setTimeout(go, 400);
    };
    window.addEventListener("cne-set-news-tab", handleSetTab);
    return () => window.removeEventListener("cne-set-news-tab", handleSetTab);
  }, []);

  // Tapping a notification / widget / Home card should land on that exact item:
  // open it, scroll to it and glow it briefly.
  const [focusedItemId, setFocusedItemId] = useState<string | null>(null);
  useEffect(() => {
    const handleFocusItem: EventListener = (event) => {
      const detail = (event as CustomEvent<{ kind: string; id: string }>).detail;
      if (!detail?.id) return;
      if (detail.kind !== "announcement" && detail.kind !== "event" && detail.kind !== "post") return;

      const key = `${detail.kind}-${detail.id}`;
      focusRequestedRef.current = true;
      window.setTimeout(() => { focusRequestedRef.current = false; }, 2500);
      setFocusedItemId(key);
      setOpenKey(key);

      // The list is fetched, so the row may not be in the DOM yet. Retry on a
      // few frames rather than assuming it's already painted.
      let attempts = 0;
      const scroll = () => {
        const element = document.getElementById(key);
        if (element) {
          scrollToItem(element);
          return;
        }
        if (attempts++ < 20) window.setTimeout(scroll, 150);
      };
      window.setTimeout(scroll, 100);
    };

    window.addEventListener("cne-focus-item", handleFocusItem);
    return () => window.removeEventListener("cne-focus-item", handleFocusItem);
  }, []);

  // Let the highlight fade on its own so it reads as "here it is", not a
  // permanent selection state.
  useEffect(() => {
    if (!focusedItemId) return;
    const timer = window.setTimeout(() => setFocusedItemId(null), 3000);
    return () => window.clearTimeout(timer);
  }, [focusedItemId]);

  const ensureParticipantId = () => {
    if (rsvpParticipantId) return rsvpParticipantId;
    if (typeof window === "undefined") return null;

    let storedId = window.localStorage.getItem(RSVP_PARTICIPANT_ID_KEY);
    if (!storedId) {
      storedId = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2);
      window.localStorage.setItem(RSVP_PARTICIPANT_ID_KEY, storedId);
    }
    setRsvpParticipantId(storedId);
    return storedId;
  };

  const rsvpForEvent = useMutation({
    mutationFn: (data: {
      eventId: number;
      attendees: number;
      participantId?: string | null;
      name?: string | null;
      responses?: RsvpResponses;
    }) =>
      backend.createRsvp({
        eventId: data.eventId,
        userName: data.name,
        attendees: data.attendees,
        userId: data.participantId,
        responses: data.responses,
      }),
    onSuccess: (_, variables) => {
      setRsvpedEventIds((previous) => {
        const updated = new Set(previous);
        updated.add(variables.eventId);
        if (typeof window !== "undefined") {
          window.localStorage.setItem(RSVP_EVENTS_KEY, JSON.stringify(Array.from(updated)));
        }
        return updated;
      });

      queryClient.invalidateQueries({ queryKey: ["events"] });
      setRsvpDialogOpen(false);
      if (variables.name) {
        window.localStorage.setItem(RSVP_NAME_KEY, variables.name);
        setRsvpName(variables.name);
      }
      toast({
        title: t("Success", "Éxito"),
        description: t("RSVP submitted successfully", "RSVP enviado exitosamente"),
      });
    },
    onError: (error: Error) => {
      console.error(error);
      toast({
        title: t("Error", "Error"),
        description: error.message || t("Failed to submit RSVP", "Error al enviar RSVP"),
        variant: "destructive",
      });
    },
  });

  const handleRsvp = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedEvent) return;
    const formData = new FormData(e.currentTarget);

    const fields = selectedEvent.rsvpFields ?? [];
    const missing = firstMissingRequired(fields, rsvpResponses);
    if (missing) {
      toast({
        title: t("Missing information", "Falta información"),
        description: t(`Please answer: ${missing}`, `Por favor responde: ${missing}`),
        variant: "destructive",
      });
      return;
    }

    rsvpForEvent.mutate({
      eventId: selectedEvent.id,
      attendees: parseInt(formData.get("attendees") as string) || 1,
      participantId: ensureParticipantId(),
      name: rsvpName.trim().length > 0 ? rsvpName.trim() : null,
      responses: rsvpResponses,
    });
  };

  return (
    <div className="container mx-auto max-w-6xl space-y-8 px-4 py-8 md:px-8">
      <div className="space-y-8">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-3xl font-bold text-[--ink-dark]">
              {t("Bulletin Board", "Tablón de Anuncios")}
            </h1>
          </div>
        </div>

        {/* Pinned items, then urgent announcements, then events, then the rest.
            Phone: one list. iPad: 2 thumbnails per row, desktop: 3. An opened
            post takes the whole row so it has room to read. */}
        <div className="space-y-6 md:grid md:grid-flow-row-dense md:grid-cols-2 md:gap-6 md:space-y-0 lg:grid-cols-3">
          {feed.map((item) => {
            const isOpen = openKey === item.key;
            const wrapperClass = cn(
              "relative group scroll-mt-24 transition-shadow duration-500",
              isOpen && "md:col-span-full",
              focusedItemId === item.key && "cne-notification-focus"
            );

            if (item.kind === "event") {
              const eventItem = item.data;
              return (
                <div key={item.key} id={item.key} className={wrapperClass}>
                  <BlogPost
                    id={eventItem.id}
                    titleEn={eventItem.titleEn}
                    titleEs={eventItem.titleEs}
                    contentEn={eventItem.descriptionEn || ""}
                    contentEs={eventItem.descriptionEs || ""}
                    imageUrl={eventItem.imageUrl}
                    imageUrls={eventItem.imageUrls}
                    date={eventItem.createdAt}
                    location={eventItem.location}
                    type="event"
                    eventDate={item.dates[0].toISOString()}
                    dates={item.dates}
                    repeatLabel={describeRepeat(eventItem.repeat, language)}
                    pinned={item.pinned}
                    expanded={isOpen}
                    onExpandedChange={(open) => handleExpandedChange(item.key, open)}
                    actions={
                      <Button
                        onClick={() => {
                          setSelectedEvent(eventItem);
                          setRsvpResponses({});
                          setRsvpDialogOpen(true);
                        }}
                        disabled={rsvpedEventIds.has(eventItem.id)}
                        className={cn(
                          rsvpedEventIds.has(eventItem.id)
                            ? "bg-[--surface-mid] text-[--ink-mid] hover:bg-[--surface-mid] border-2 border-[--surface-mid]"
                            : "warm-button-primary border-2 border-[--sage]"
                        )}
                      >
                        {rsvpedEventIds.has(eventItem.id)
                          ? t("You're attending", "Ya confirmaste")
                          : t("RSVP", "Confirmar Asistencia")}
                      </Button>
                    }
                  />
                </div>
              );
            }

            const announcement = item.data;
            return (
              <div key={item.key} id={item.key} className={wrapperClass}>
                <BlogPost
                  id={announcement.id}
                  titleEn={announcement.titleEn}
                  titleEs={announcement.titleEs}
                  contentEn={announcement.contentEn}
                  contentEs={announcement.contentEs}
                  imageUrl={announcement.imageUrl}
                  imageUrls={announcement.imageUrls}
                  date={announcement.createdAt}
                  type={item.kind}
                  priority={announcement.priority}
                  pinned={item.pinned}
                  expanded={isOpen}
                  onExpandedChange={(open) => handleExpandedChange(item.key, open)}
                />
              </div>
            );
          })}
        </div>

        {feed.length === 0 && (
          <p className="text-sm text-[--ink-light]">
            {t("Nothing on the bulletin board yet.", "Aún no hay nada en el tablón.")}
          </p>
        )}

        <Dialog open={rsvpDialogOpen} onOpenChange={setRsvpDialogOpen}>
          <DialogContent className="border-[--border-color] bg-surface">
            <DialogHeader>
              <DialogTitle className="text-[--ink-dark]">
                {t("RSVP for Event", "Confirmar Asistencia al Evento")}
              </DialogTitle>
            </DialogHeader>
            <form onSubmit={handleRsvp} className="space-y-4">
              <div>
                <Label htmlFor="attendee-name" className="text-[--ink-mid]">
                  {t("Your name", "Tu nombre")}
                </Label>
                <Input
                  id="attendee-name"
                  value={rsvpName}
                  onChange={(event) => setRsvpName(event.target.value)}
                  placeholder={t("Optional", "Opcional")}
                  className="border-[--border-color] bg-[--surface-mid] text-[--ink-dark]"
                />
              </div>
              <div>
                <Label htmlFor="attendees" className="text-[--ink-mid]">
                  {t("Number of Attendees", "Número de Asistentes")}
                </Label>
                <Input
                  id="attendees"
                  name="attendees"
                  type="number"
                  min="1"
                  defaultValue="1"
                  required
                  className="border-[--border-color] bg-[--surface-mid] text-[--ink-dark]"
                />
              </div>
              <RsvpCustomFields
                fields={selectedEvent?.rsvpFields ?? []}
                values={rsvpResponses}
                onChange={(key, value) =>
                  setRsvpResponses((prev) => ({ ...prev, [key]: value }))
                }
              />
              <Button type="submit" className="w-full warm-button-primary border-2 border-[--sage] !text-white">
                {t("Confirm RSVP", "Confirmar Asistencia")}
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
