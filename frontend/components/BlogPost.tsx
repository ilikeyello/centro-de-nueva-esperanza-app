import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Calendar, MapPin, Clock, User, ChevronDown, ChevronUp, Images, Pin, Repeat } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { PostImageCarousel } from './PostImageCarousel';

// Rich-text editors (and pasted content from Word/Docs) inject inline `color`
// on body text — e.g. a near-black `rgba(33,41,50,…)` or a dark brand color
// like `rgb(17,32,60)`. Inline colors override the theme, so in dark mode that
// text stays dark and unreadable. Strip inline colors that are either grayscale
// (the editor's default black/white/gray) OR simply dark (pasted body text),
// so the text follows the `.prose` theme color and flips with light/dark mode.
// Only bright, intentional highlight colors are left untouched.
function neutralizeDefaultTextColors(html: string): string {
  const parseRgb = (value: string): [number, number, number] | null => {
    const v = value.trim().toLowerCase();
    if (v === 'black') return [0, 0, 0];
    if (v === 'white') return [255, 255, 255];
    const hex = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
    if (hex) {
      let h = hex[1];
      if (h.length === 3) h = h.split('').map((c) => c + c).join('');
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    if (v.startsWith('rgb')) {
      const nums = v.match(/\d+(\.\d+)?/g);
      if (nums && nums.length >= 3) return [Number(nums[0]), Number(nums[1]), Number(nums[2])];
    }
    return null;
  };

  // The leading delimiter group keeps this from matching `background-color`.
  return html.replace(/(^|[;\s"'{])color\s*:\s*([^;"']+)/gi, (match, prefix: string, colorValue: string) => {
    const rgb = parseRgb(colorValue);
    if (!rgb) return match; // keep unknown / named colors
    const [r, g, b] = rgb;
    const saturation = Math.max(r, g, b) - Math.min(r, g, b);
    // Perceived luminance (0–255, Rec. 601).
    const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
    // Drop the inline color (so the theme color applies) when it's grayscale
    // OR dark — both are unreadable on the dark-mode background. Bright,
    // intentional highlight colors stay.
    return saturation < 40 || luminance < 80 ? prefix : match;
  });
}

interface BlogPostProps {
  id: number;
  titleEn: string;
  titleEs: string;
  contentEn: string;
  contentEs: string;
  imageUrl?: string | null;
  /** Full photo set. `imageUrl` is the first of these; kept for older data. */
  imageUrls?: string[] | null;
  date: string;
  author?: string;
  location?: string;
  type: 'announcement' | 'event' | 'post';
  priority?: string;
  /** Events: the date to feature (the next one that is still ahead). */
  eventDate?: string;
  /** Events: upcoming dates, soonest first. Listed in the full view. */
  dates?: Date[];
  /** Events: e.g. "Every Wed, Sun". Empty/undefined when the event doesn't repeat. */
  repeatLabel?: string;
  pinned?: boolean;
  actions?: React.ReactNode;
  /** Open the full view (e.g. when a notification points at this post). */
  forceExpanded?: boolean;
  /**
   * Controlled open/close. When given, the parent decides which card is open
   * (so opening one closes the others) and hears about taps via onExpandedChange.
   */
  expanded?: boolean;
  onExpandedChange?: (open: boolean) => void;
}

export function BlogPost({
  id,
  titleEn,
  titleEs,
  contentEn,
  contentEs,
  imageUrl,
  imageUrls,
  date,
  author,
  location,
  type,
  priority,
  eventDate,
  dates,
  repeatLabel,
  pinned = false,
  actions,
  forceExpanded = false,
  expanded: expandedProp,
  onExpandedChange,
}: BlogPostProps) {
  const { language, t } = useLanguage();
  // Posts start as a compact row (photo + title) so long lists don't need
  // much scrolling; "Read more" / "More details" opens the full post.
  const [expandedState, setExpandedState] = useState(forceExpanded);
  const isControlled = expandedProp !== undefined;
  const expanded = isControlled ? expandedProp : expandedState;
  const setExpanded = (open: boolean) => {
    if (!isControlled) setExpandedState(open);
    onExpandedChange?.(open);
  };
  const articleRef = useRef<HTMLElement>(null);
  // Text-only posts show their text, cut off at a fixed height. This tracks
  // whether anything was actually cut off, so "More details" only shows then.
  const bodyRef = useRef<HTMLDivElement>(null);
  const [clipped, setClipped] = useState(false);

  useEffect(() => {
    if (forceExpanded) setExpanded(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forceExpanded]);

  const collapse = () => {
    setExpanded(false);
    // If the top of the post is above the screen after shrinking, bring it
    // back into view so the reader doesn't lose their place.
    requestAnimationFrame(() => {
      const el = articleRef.current;
      if (el && el.getBoundingClientRect().top < 0) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  };

  const title = language === 'en' ? titleEn : titleEs;
  const content = language === 'en' ? contentEn : contentEs;

  // Posts created before galleries existed only have `imageUrl`; posts created
  // since have the full set. Fall back so both render the same way.
  const photos = (imageUrls && imageUrls.length > 0
    ? imageUrls
    : imageUrl
      ? [imageUrl]
      : []
  ).filter(Boolean);
  
  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleDateString(
      language === 'en' ? 'en-US' : 'es-ES',
      { 
        year: 'numeric', 
        month: 'long', 
        day: 'numeric',
        hour: eventDate ? '2-digit' : undefined,
        minute: eventDate ? '2-digit' : undefined,
        hour12: true
      }
    );
  };

  const formatShortDate = (dateString: string) =>
    new Date(dateString).toLocaleDateString(language === 'en' ? 'en-US' : 'es-ES', {
      weekday: eventDate ? 'short' : undefined,
      month: 'short',
      day: 'numeric',
      hour: eventDate ? 'numeric' : undefined,
      minute: eventDate ? '2-digit' : undefined,
    });

  const getTypeLabel = () => {
    if (type === 'event') {
      return t('Event', 'Evento');
    }
    if (type === 'post') {
      return t('Post', 'Publicación');
    }
    return t('Announcement', 'Anuncio');
  };

  const pinnedChip = pinned ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-[--surface-mid] px-2 py-0.5 font-medium text-[--ink-mid]">
      <Pin className="h-3 w-3" />
      {t('Pinned', 'Fijado')}
    </span>
  ) : null;

  // Events with more than one date: "Every Wed, Sun" or "3 dates".
  const extraDateCount = dates ? Math.max(0, dates.length - 1) : 0;
  const scheduleNote = repeatLabel
    ? repeatLabel
    : extraDateCount > 0
      ? t(`+${extraDateCount} more date${extraDateCount === 1 ? '' : 's'}`, `+${extraDateCount} fecha${extraDateCount === 1 ? '' : 's'} más`)
      : '';

  const formatOccurrence = (d: Date) =>
    d.toLocaleDateString(language === 'en' ? 'en-US' : 'es-ES', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });

  // Use the same hook position on every render (the compact view returns early below).
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const measure = () => setClipped(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [content, expanded, photos.length]);

  // ── Compact view ──────────────────────────────────────────────────────────
  // With a photo: a wide thumbnail with the title laid over the bottom of the
  // picture (like a video preview). Without one: the post's own text, cut off
  // at a fixed height, with "More details" when something was cut off.
  if (!expanded) {
    const when = formatShortDate(eventDate || date);
    const chips = (onPhoto: boolean) => (
      <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-xs ${onPhoto ? 'text-white/85' : 'text-[--ink-mid]'}`}>
        <span className={onPhoto
          ? 'rounded-md bg-white/20 px-2 py-0.5 font-medium backdrop-blur-sm'
          : 'rounded-md bg-[--sage-light] px-2 py-0.5 font-medium text-[--sage]'}>
          {getTypeLabel()}
        </span>
        {pinned && (
          <span className="inline-flex items-center gap-1">
            <Pin className="h-3 w-3" />
            {t('Pinned', 'Fijado')}
          </span>
        )}
        <span className="inline-flex items-center gap-1">
          {eventDate ? <Calendar className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
          {when}
        </span>
        {scheduleNote && (
          <span className="inline-flex items-center gap-1">
            <Repeat className="h-3 w-3" />
            {scheduleNote}
          </span>
        )}
      </div>
    );

    if (photos.length > 0) {
      return (
        <article ref={articleRef} className="warm-card flex h-full flex-col overflow-hidden rounded-lg scroll-mt-24">
          <button
            type="button"
            onClick={() => setExpanded(true)}
            aria-expanded={false}
            aria-label={title}
            className="relative block aspect-video w-full flex-1 bg-[--surface-mid] text-left [-webkit-tap-highlight-color:transparent]"
          >
            <img src={photos[0]} alt="" className="absolute inset-0 h-full w-full object-cover" loading="lazy" draggable={false} />
            {priority === 'urgent' && (
              <div className="absolute inset-x-0 top-0 h-1" style={{ backgroundColor: 'var(--terra)' }} />
            )}
            {photos.length > 1 && (
              <span className="absolute right-2 top-2 flex items-center gap-1 rounded-md bg-black/55 px-1.5 py-0.5 text-[11px] font-semibold text-white">
                <Images className="h-3 w-3" />
                {photos.length}
              </span>
            )}
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/55 to-transparent px-4 pb-3 pt-14">
              {chips(true)}
              <h2 className="mt-1.5 line-clamp-2 serif-heading text-xl font-bold leading-snug text-white">
                {title}
              </h2>
            </div>
          </button>
        </article>
      );
    }

    return (
      <article ref={articleRef} className="warm-card h-full overflow-hidden rounded-lg scroll-mt-24">
        {priority === 'urgent' && (
          <div className="h-1 w-full" style={{ backgroundColor: 'var(--terra)' }} />
        )}
        <div
          role="button"
          tabIndex={0}
          aria-expanded={false}
          onClick={() => setExpanded(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpanded(true); }
          }}
          className="block cursor-pointer p-4 text-left [-webkit-tap-highlight-color:transparent]"
        >
          {chips(false)}
          <h2 className="mt-2 line-clamp-2 serif-heading text-xl font-bold leading-snug text-[--ink-dark]">
            {title}
          </h2>
          <div className="relative mt-2">
            <div
              ref={bodyRef}
              className="pointer-events-none max-h-36 overflow-hidden prose max-w-none prose-p:my-1 prose-headings:text-[--sage] prose-strong:text-[--ink-dark]"
              dangerouslySetInnerHTML={{ __html: neutralizeDefaultTextColors(content) }}
            />
            {clipped && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-[--card-bg,#fff] to-transparent opacity-80" />
            )}
          </div>
          {clipped && (
            <span className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-[--sage]">
              {t('More details', 'Más detalles')}
              <ChevronDown className="h-4 w-4" />
            </span>
          )}
        </div>
      </article>
    );
  }

  // ── Full view ─────────────────────────────────────────────────────────────
  return (
    <article
      ref={articleRef}
      className="warm-card blogpost-expand mx-auto w-full max-w-3xl rounded-2xl overflow-hidden scroll-mt-24 transition-all hover:shadow-lg"
      style={{ border: "none", boxShadow: "0 4px 20px rgba(0,0,0,0.12), 0 1px 4px rgba(0,0,0,0.07)" }}
    >
      {/* Urgent accent bar */}
      {priority === 'urgent' && (
        <div className="h-1 w-full" style={{ backgroundColor: "var(--terra)" }} />
      )}

      {/* Header photo(s) — full card width, sized to the photo's own shape */}
      {photos.length > 0 && <PostImageCarousel images={photos} alt={title} />}

      {/* Content */}
      <div className="p-6 md:p-8">
        {/* Meta Information */}
        <div className="flex flex-wrap items-center gap-4 text-sm text-[--ink-mid] mb-4">
          <span className="inline-flex items-center gap-1 px-2 py-1 bg-[--sage-light] text-[--sage] rounded-full font-medium">
            {getTypeLabel()}
          </span>
          {pinnedChip}

          {eventDate && !(dates && dates.length > 1) && (
            <div className="flex items-center gap-1">
              <Calendar className="h-4 w-4" />
              <time dateTime={eventDate}>{formatDate(eventDate)}</time>
            </div>
          )}
          
          {location && (
            <div className="flex items-center gap-1">
              <MapPin className="h-4 w-4" />
              <span>{location}</span>
            </div>
          )}
          
          {type !== 'event' && (
            <div className="flex items-center gap-1">
              <Clock className="h-4 w-4" />
              <time dateTime={date}>{formatDate(date)}</time>
            </div>
          )}
        </div>
        
        {/* Title */}
        <h1 className="text-2xl md:text-3xl font-bold text-[--ink-dark] mb-4 serif-heading">
          {title}
        </h1>
        
        {/* All upcoming dates (events with several dates or a weekly repeat) */}
        {dates && dates.length > 1 && (
          <div className="mb-6 rounded-xl bg-[--surface-mid] p-4">
            <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-[--ink-dark]">
              <Calendar className="h-4 w-4 text-[--sage]" />
              {t('Dates', 'Fechas')}
              {repeatLabel && <span className="font-normal text-[--ink-mid]">· {repeatLabel}</span>}
            </p>
            <ul className="space-y-1 text-sm text-[--ink-mid]">
              {dates.slice(0, 6).map((d) => (
                <li key={d.getTime()}>
                  <time dateTime={d.toISOString()}>{formatOccurrence(d)}</time>
                </li>
              ))}
            </ul>
            {dates.length > 6 && (
              <p className="mt-2 text-xs text-[--ink-light]">
                {t('…and more dates after these', '…y más fechas después de estas')}
              </p>
            )}
          </div>
        )}

        {/* Content */}
        <div 
          className="prose prose-lg max-w-none prose-headings:font-serif prose-headings:text-[--sage] prose-a:text-[--sage] hover:prose-a:text-[--sage-mid] prose-strong:text-[--ink-dark]"
          dangerouslySetInnerHTML={{ __html: neutralizeDefaultTextColors(content) }}
        />
        
        {/* Author */}
        {author && (
          <div className="mt-6 pt-6 border-t border-[--border-color]">
            <div className="flex items-center gap-2 text-sm text-[--ink-mid]">
              <User className="h-4 w-4" />
              <span>{t('Posted by', 'Publicado por')} {author}</span>
            </div>
          </div>
        )}
        
        {/* Actions slot at the bottom */}
        {actions && (
          <div className="mt-6 pt-6 border-t border-[--border-color] flex justify-end gap-2">
            {actions}
          </div>
        )}

        <div className="mt-6 flex justify-center">
          <button
            type="button"
            onClick={collapse}
            aria-expanded={true}
            className="inline-flex items-center gap-1 rounded-full px-4 py-2 text-sm font-semibold text-[--sage] hover:bg-[--sage-light] [-webkit-tap-highlight-color:transparent]"
          >
            {t('Show less', 'Mostrar menos')}
            <ChevronUp className="h-4 w-4" />
          </button>
        </div>
      </div>
    </article>
  );
}
